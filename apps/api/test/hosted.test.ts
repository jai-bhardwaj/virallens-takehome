import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CSRF, PASSWORD } from "./helpers.js";

/**
 * The hosted entry point (src/vercel.ts) with Vercel Blob replaced by an in-memory object
 * that keeps ETags the way Blob does: a conditional GET answers 304, and a PUT with a stale
 * ifMatch fails. Each "instance" is a fresh import of the module with its own /tmp folder.
 */
const blob = vi.hoisted(() => {
  class BlobPreconditionFailedError extends Error {}
  const store = {
    bytes: undefined as Buffer | undefined,
    etag: undefined as string | undefined,
    version: 0,
    /** Runs once, just before the next upload: another instance saving in between. */
    beforePut: undefined as (() => void) | undefined,
  };
  return { BlobPreconditionFailedError, store };
});

vi.mock("@vercel/blob", () => ({
  BlobPreconditionFailedError: blob.BlobPreconditionFailedError,
  get: async (_path: string, opts: { ifNoneMatch?: string }) => {
    const { store } = blob;
    if (!store.bytes) return null;
    if (opts.ifNoneMatch && opts.ifNoneMatch === store.etag) return { statusCode: 304 };
    return { statusCode: 200, stream: new Blob([new Uint8Array(store.bytes)]).stream(), blob: { etag: store.etag } };
  },
  put: async (_path: string, bytes: Buffer, opts: { ifMatch?: string; allowOverwrite?: boolean }) => {
    const { store } = blob;
    const hook = store.beforePut;
    store.beforePut = undefined;
    hook?.();
    if (opts.ifMatch && opts.ifMatch !== store.etag) throw new blob.BlobPreconditionFailedError("etag mismatch");
    if (!opts.ifMatch && !opts.allowOverwrite && store.bytes) throw new Error("This blob already exists");
    store.bytes = Buffer.from(bytes);
    store.version += 1;
    store.etag = `"v${store.version}"`;
    return { etag: store.etag };
  },
  del: async () => {},
  list: async () => ({ blobs: [], hasMore: false }),
}));
vi.mock("@vercel/functions", () => ({ waitUntil: () => {} }));

/** Embeddings that wait for the test to let them go, so a request can be held mid-flight. */
const gate = vi.hoisted(() => ({ started: undefined as (() => void) | undefined, release: undefined as Promise<void> | undefined }));
vi.mock("../src/embeddings.js", () => ({
  VoyageEmbedder: class {
    async embed(texts: string[]) {
      gate.started?.();
      await gate.release;
      return texts.map(() => Float32Array.from([1, 0, 0]));
    }
  },
}));

/** Claude stand-in for the hosted entry point: overviews wait for the test to let them go. */
const summaryGate = vi.hoisted(() => ({ release: undefined as Promise<void> | undefined, calls: 0 }));
vi.mock("../src/model.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/model.js")>();
  return {
    ...real,
    ClaudeModel: class {
      async answer() {
        return { status: "not_found", answer: "", citations: [], usage: { inputTokens: 0, outputTokens: 0 } };
      }
      async summarize() {
        summaryGate.calls += 1;
        await summaryGate.release;
        return { text: "A test overview.", usage: { inputTokens: 800, outputTokens: 100 } };
      }
    },
  };
});

type Instance = typeof import("../src/vercel.js");
const dirs: string[] = [];

async function instance(): Promise<Instance> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ayd-hosted-"));
  dirs.push(dir);
  vi.resetModules();
  process.env.HOSTED_DATA_DIR = dir;
  return import("../src/vercel.js");
}

const sidOf = (res: request.Response) => {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  return cookies.find((c) => c.startsWith("sid="))!.split(";")[0];
};

beforeEach(() => {
  Object.assign(blob.store, { bytes: undefined, etag: undefined, version: 0, beforePut: undefined });
  gate.started = undefined;
  gate.release = undefined;
  summaryGate.release = undefined;
  summaryGate.calls = 0;
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-token");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("VOYAGE_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.HOSTED_DATA_DIR;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("hosted demo: database copy in Blob storage", () => {
  it("a write is answered only after it is saved, so another instance reads it", async () => {
    const a = await instance();
    const b = await instance();
    const signup = await request(a.default).post("/api/auth/signup").set(CSRF).send({ email: "a@example.com", password: PASSWORD });
    expect(signup.status).toBe(201);
    const me = await request(b.default).get("/api/auth/me").set(CSRF).set("Cookie", sidOf(signup));
    expect(me.body.user?.email).toBe("a@example.com");
  });

  it("a write that loses a save race to another instance gets 503 instead of a silent success", async () => {
    const a = await instance();
    const signup = await request(a.default).post("/api/auth/signup").set(CSRF).send({ email: "a@example.com", password: PASSWORD });
    blob.store.beforePut = () => (blob.store.etag = '"someone-else"');
    const res = await request(a.default).post("/api/folders").set(CSRF).set("Cookie", sidOf(signup)).send({ name: "Legal" });
    expect(res.status).toBe(503);
  });

  it("the very first save doesn't overwrite a copy another instance created at the same moment", async () => {
    const a = await instance();
    // Another instance creates the shared copy between this instance's load (nothing there) and its upload.
    blob.store.beforePut = () => Object.assign(blob.store, { bytes: Buffer.from("someone else's copy"), etag: '"theirs"' });
    const res = await request(a.default).post("/api/auth/signup").set(CSRF).send({ email: "a@example.com", password: PASSWORD });
    expect(res.status).toBe(503);
    expect(blob.store.bytes?.toString()).toBe("someone else's copy");
  });

  it("sign-out still ends the session when its save loses a race to another instance", async () => {
    const a = await instance();
    const b = await instance();
    const signup = await request(a.default).post("/api/auth/signup").set(CSRF).send({ email: "a@example.com", password: PASSWORD });
    const sid = sidOf(signup);
    // Another instance saves between this instance's load and its upload of the sign-out.
    blob.store.beforePut = () => (blob.store.etag = '"someone-else"');
    const out = await request(a.default).post("/api/auth/logout").set(CSRF).set("Cookie", sid);
    expect(out.status).toBe(200);
    await a.whenIdle();

    const me = await request(b.default).get("/api/auth/me").set(CSRF).set("Cookie", sid);
    expect(me.body.user).toBeNull();
  });

  it("a request whose browser disconnected still finishes before the next request runs", async () => {
    vi.stubEnv("VOYAGE_API_KEY", "test-key");
    const a = await instance();
    const signup = await request(a.default).post("/api/auth/signup").set(CSRF).send({ email: "a@example.com", password: PASSWORD });
    const sid = sidOf(signup);

    let release!: () => void;
    gate.release = new Promise<void>((r) => (release = r));
    const started = new Promise<void>((r) => (gate.started = r));

    // An upload that is still embedding when its browser goes away.
    const server = http.createServer((req, res) => void a.default(req, res));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    const body = "--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"notes.txt\"\r\nContent-Type: text/plain\r\n\r\nLeave is 12 days.\r\n--x--\r\n";
    const upload = http.request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: "/api/documents",
      headers: { ...CSRF, cookie: sid, "content-type": "multipart/form-data; boundary=x", "content-length": Buffer.byteLength(body) },
    });
    upload.on("error", () => {});
    upload.end(body);
    await started;
    upload.destroy();
    await new Promise((r) => setTimeout(r, 50));

    let readDone = false;
    const read = request(server).get("/api/documents").set(CSRF).set("Cookie", sid).then((r) => {
      readDone = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 200));
    // The read waits: the upload is still running on this instance's database.
    expect(readDone).toBe(false);

    release();
    const docs = await read;
    expect(docs.body.documents.map((d: { name: string }) => d.name)).toEqual(["notes.txt"]);
    await a.whenIdle();
    server.close();
  });

  it("a document overview still being written doesn't hold up the next request, and is saved when it lands", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    const a = await instance();
    const b = await instance();
    const signup = await request(a.default).post("/api/auth/signup").set(CSRF).send({ email: "a@example.com", password: PASSWORD });
    const sid = sidOf(signup);
    let release!: () => void;
    summaryGate.release = new Promise<void>((r) => (release = r));

    const up = await request(a.default).post("/api/documents").set(CSRF).set("Cookie", sid).attach("file", Buffer.from("Leave is 12 days."), "notes.txt");
    expect(up.status).toBe(201);
    expect(summaryGate.calls).toBe(1);

    // Another request on the same instance is answered while the overview is still being written.
    const started = Date.now();
    const usage = await request(a.default).get("/api/usage").set(CSRF).set("Cookie", sid);
    expect(usage.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(1000);
    const held = usage.body.usage.credits.left;

    release();
    await a.whenIdle();
    // Saved to the shared copy: another instance sees the overview and the unused credits given back.
    const docs = await request(b.default).get("/api/documents").set(CSRF).set("Cookie", sid);
    expect(docs.body.documents[0].summary).toBe("A test overview.");
    const after = await request(b.default).get("/api/usage").set(CSRF).set("Cookie", sid);
    expect(after.body.usage.credits.left).toBeGreaterThan(held);
  });
});
