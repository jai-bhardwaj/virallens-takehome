import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { ABANDONED_AFTER_MS, type UploadStore, UploadTooLarge } from "../src/uploads.js";
import { FakeModel, PASSWORD, client } from "./helpers.js";
import { makeTablePdf } from "./fixtures.js";

/** Private storage in memory: what the browser put, and what the server issued tokens for. */
class MemoryStore implements UploadStore {
  readonly prefix = "uploads/test/";
  files = new Map<string, { bytes: Buffer; at: number }>();
  tokens = new Map<string, { pathname: string; maxBytes: number; validUntil: number }>();
  async issue(pathname: string, maxBytes: number, validUntil: number) {
    const token = `token-${this.tokens.size + 1}`;
    this.tokens.set(token, { pathname, maxBytes, validUntil });
    return token;
  }
  /** What the browser does with a token: put the file, within the token's limits. */
  browserPut(token: string, pathname: string, bytes: Buffer, at = Date.now()) {
    const t = this.tokens.get(token);
    if (!t || t.pathname !== pathname || bytes.length > t.maxBytes || Date.now() > t.validUntil) throw new Error("token refused");
    if (this.files.has(pathname)) throw new Error("exists");
    this.files.set(pathname, { bytes, at });
  }
  async read(pathname: string, maxBytes: number) {
    const f = this.files.get(pathname);
    if (!f) return null;
    if (f.bytes.length > maxBytes) throw new UploadTooLarge();
    return f.bytes;
  }
  async remove(pathname: string) {
    this.files.delete(pathname);
  }
  async listOlderThan(prefix: string, before: number) {
    return [...this.files].filter(([p, f]) => p.startsWith(prefix) && f.at < before).map(([p]) => p);
  }
}

function setup(env: Record<string, string> = {}) {
  const db = openDb(":memory:");
  const config = { ...loadConfig(env), dataDir: ":memory:" };
  const store = new MemoryStore();
  const background: Promise<unknown>[] = [];
  const app = createApp({ db, config, uploads: store, model: new FakeModel(), background: (t) => background.push(t) });
  return { app, db, store, settle: () => Promise.all(background) };
}

async function signUp(app: ReturnType<typeof setup>["app"], email: string) {
  const agent = client(app);
  const res = await agent.post("/api/auth/signup").send({ email, password: PASSWORD });
  expect(res.status).toBe(201);
  return agent;
}

type Agent = Awaited<ReturnType<typeof signUp>>;

/** The whole browser flow: slot, put, then ingest. */
async function directUpload(agent: Agent, store: MemoryStore, name: string, bytes: Buffer, documentId?: string) {
  const slot = await agent.post("/api/uploads").send({ name, size: bytes.length, ...(documentId ? { documentId } : {}) });
  expect(slot.status).toBe(201);
  store.browserPut(slot.body.token, slot.body.pathname, bytes);
  const done = await agent.post("/api/documents/from-upload").send({ pathname: slot.body.pathname, name, ...(documentId ? { documentId } : {}) });
  return { slot: slot.body as { pathname: string; token: string }, done };
}

/** A long report: one table per page, with a fact only on a late page. */
async function longReport(pages: number): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let n = 1; n <= pages; n++) {
    const page = pdf.addPage([595, 842]);
    page.drawText(`Table ${n}: Shipments by month`, { x: 50, y: 780, size: 13, font });
    for (let r = 0; r < 12; r++) page.drawText(`Month ${r + 1} | ${1000 + n * 7 + r} | ${(n * 131 + r * 17) % 9000}`, { x: 50, y: 750 - r * 16, size: 10, font });
    if (n === pages - 9) page.drawText("Note: The Chakan warehouse lease runs until 31 March 2031 at an annual rent of INR 3,84,50,000.", { x: 50, y: 520, size: 10, font });
  }
  return Buffer.from(await pdf.save());
}

describe("direct uploads", () => {
  it("tells the browser to upload directly only when a store is set up", async () => {
    const { app } = setup();
    const me = await client(app).get("/api/auth/me");
    expect(me.body.features.directUpload).toBe(true);
  });

  it("ingests a file the browser put in its slot, then deletes the stored original", async () => {
    const { app, store } = setup();
    const alice = await signUp(app, "alice@example.com");
    const { slot, done } = await directUpload(alice, store, "Acme agreement.pdf", await makeTablePdf());
    expect(done.status).toBe(201);
    expect(done.body.document.name).toBe("Acme agreement.pdf");
    expect(slot.pathname.startsWith("uploads/test/")).toBe(true);
    expect(store.files.size).toBe(0);
    // Used once: the same pathname can't be ingested again.
    const again = await alice.post("/api/documents/from-upload").send({ pathname: slot.pathname, name: "Acme agreement.pdf" });
    expect(again.status).toBe(404);
  });

  it("deletes the stored original when the file can't be read too", async () => {
    const { app, store } = setup();
    const alice = await signUp(app, "alice@example.com");
    const { done } = await directUpload(alice, store, "fake.pdf", Buffer.from("this is not a pdf at all"));
    expect(done.status).toBe(422);
    expect(store.files.size).toBe(0);
  });

  it("handles a long PDF and answers from a late page", async () => {
    const { app, store, db } = setup();
    const alice = await signUp(app, "alice@example.com");
    const report = await longReport(240);
    const { done } = await directUpload(alice, store, "Statistical report.pdf", report);
    expect(done.status).toBe(201);
    expect(done.body.document.pageCount ?? done.body.document.pages).toBe(240);
    const hit = db
      .prepare("SELECT page_start FROM chunks WHERE user_id = (SELECT id FROM users WHERE email = ?) AND text LIKE '%Chakan%'")
      .get("alice@example.com") as { page_start: number } | undefined;
    expect(hit?.page_start).toBe(231);
  }, 60_000);

  it("never lets one user ingest another user's upload", async () => {
    const { app, store } = setup();
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const slot = await alice.post("/api/uploads").send({ name: "private.pdf", size: 1000 });
    store.browserPut(slot.body.token, slot.body.pathname, await makeTablePdf());
    const stolen = await bob.post("/api/documents/from-upload").send({ pathname: slot.body.pathname, name: "private.pdf" });
    expect(stolen.status).toBe(404);
    // Bob's attempt leaves Alice's file for Alice.
    expect(store.files.has(slot.body.pathname)).toBe(true);
    // A made-up path outside any user's folder is refused the same way.
    const outside = await bob.post("/api/documents/from-upload").send({ pathname: "ask-your-docs/app.db", name: "x.pdf" });
    expect(outside.status).toBe(404);
    const docs = await bob.get("/api/documents");
    expect(docs.body.documents).toHaveLength(0);
  });

  it("refuses a slot for a file over the limit or of a type it can't read", async () => {
    const { app } = setup({ MAX_UPLOAD_MB: "25" });
    const alice = await signUp(app, "alice@example.com");
    const big = await alice.post("/api/uploads").send({ name: "huge.pdf", size: 26 * 1024 * 1024 });
    expect(big.status).toBe(413);
    expect(big.body.code).toBe("file_too_large");
    const doc = await alice.post("/api/uploads").send({ name: "old.doc", size: 1000 });
    expect(doc.status).toBe(422);
    const ok = await alice.post("/api/uploads").send({ name: "big but fine.pdf", size: 24 * 1024 * 1024 });
    expect(ok.status).toBe(201);
    expect(ok.body.maxBytes).toBe(25 * 1024 * 1024);
  });

  it("refuses a stored file larger than the limit, even if the browser sent one", async () => {
    const { app, store } = setup({ MAX_UPLOAD_MB: "1" });
    const alice = await signUp(app, "alice@example.com");
    const slot = await alice.post("/api/uploads").send({ name: "a.pdf", size: 1000 });
    store.files.set(slot.body.pathname, { bytes: Buffer.alloc(2 * 1024 * 1024, 1), at: Date.now() });
    const res = await alice.post("/api/documents/from-upload").send({ pathname: slot.body.pathname, name: "a.pdf" });
    expect(res.status).toBe(413);
    expect(store.files.size).toBe(0);
  });

  it("replaces a version through a direct upload", async () => {
    const { app, store } = setup();
    const alice = await signUp(app, "alice@example.com");
    const first = await directUpload(alice, store, "Acme.pdf", await makeTablePdf());
    const id = first.done.body.document.id as string;
    const second = await directUpload(alice, store, "Acme.pdf", await makeTablePdf({ price: "1,500" }), id);
    expect(second.done.status).toBe(200);
    expect(second.done.body.replaced).toBe(true);
    expect(second.done.body.version).toBe(2);
    expect(store.files.size).toBe(0);
  });

  it("deletes uploads that were never finished, and a deleted account's pending upload", async () => {
    const { app, store, settle } = setup();
    const alice = await signUp(app, "alice@example.com");
    const old = await alice.post("/api/uploads").send({ name: "left.pdf", size: 1000 });
    store.browserPut(old.body.token, old.body.pathname, Buffer.from("%PDF-1.4"), Date.now() - ABANDONED_AFTER_MS - 1000);
    const pending = await alice.post("/api/uploads").send({ name: "pending.pdf", size: 1000 });
    store.browserPut(pending.body.token, pending.body.pathname, Buffer.from("%PDF-1.4"));
    await settle();
    expect(store.files.has(old.body.pathname)).toBe(false);
    expect(store.files.has(pending.body.pathname)).toBe(true);
    const del = await alice.delete("/api/auth/account");
    expect(del.status).toBe(200);
    await settle();
    expect(store.files.size).toBe(0);
  });
});
