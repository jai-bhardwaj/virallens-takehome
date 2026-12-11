import request from "supertest";
import { describe, expect, it } from "vitest";
import { DELETED_ANSWER } from "../src/documents.js";
import { anon, FakeModel, HashEmbedder, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");
type Agent = Awaited<ReturnType<typeof signUp>>;

async function upload(agent: Agent, name: string, text: string): Promise<string> {
  const res = await agent.post("/api/documents").attach("file", txt(text), name);
  expect(res.status).toBe(201);
  return res.body.document.id as string;
}

async function newFolder(agent: Agent, name: string): Promise<string> {
  const res = await agent.post("/api/folders").send({ name });
  expect(res.status).toBe(201);
  return res.body.folder.id as string;
}

const folderOf = async (agent: Agent) =>
  new Map(((await agent.get("/api/documents")).body.documents as { id: string; folderId: string | null }[]).map((d) => [d.id, d.folderId]));

const count = (db: ReturnType<typeof makeApp>["db"], sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;

describe("moving several documents at once", () => {
  it("moves three documents into a folder in one call, and back to Unfiled in another", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const ids = [await upload(alice, "a.txt", "Alpha."), await upload(alice, "b.txt", "Bravo."), await upload(alice, "c.txt", "Charlie.")];
    const keep = await upload(alice, "d.txt", "Delta.");
    const legal = await newFolder(alice, "Legal");

    const res = await alice.post("/api/documents/move").send({ documentIds: ids, folderId: legal });
    expect(res.status).toBe(200);
    expect(new Set(res.body.moved)).toEqual(new Set(ids));
    expect(res.body.folderId).toBe(legal);
    expect(res.body.folders[0]).toMatchObject({ id: legal, documentCount: 3 });
    expect(res.body.unfiledCount).toBe(1);
    const after = await folderOf(alice);
    for (const id of ids) expect(after.get(id)).toBe(legal);
    expect(after.get(keep)).toBeNull();

    const back = await alice.post("/api/documents/move").send({ documentIds: ids, folderId: null });
    expect(back.status).toBe(200);
    expect(back.body.unfiledCount).toBe(4);
    for (const id of ids) expect((await folderOf(alice)).get(id)).toBeNull();
  });

  it("validates the list: 1 to 100 string ids, a folder id or null, nothing else", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const doc = await upload(alice, "a.txt", "Alpha.");
    const legal = await newFolder(alice, "Legal");
    const tooMany = Array.from({ length: 101 }, () => doc);
    for (const body of [
      {},
      { documentIds: [], folderId: legal },
      { documentIds: tooMany, folderId: legal },
      { documentIds: [doc, 7], folderId: legal },
      { documentIds: doc, folderId: legal },
      { documentIds: [doc] },
      { documentIds: [doc], folderId: "not-a-uuid" },
      { documentIds: [doc], folderId: legal, userId: "someone-else" },
    ]) {
      const res = await alice.post("/api/documents/move").send(body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(res.body.code).toBe("invalid_request");
    }
    expect((await folderOf(alice)).get(doc)).toBeNull();
    // 100 is allowed (repeats count once).
    expect((await alice.post("/api/documents/move").send({ documentIds: tooMany.slice(1), folderId: legal })).status).toBe(200);
  });

  it("refuses a folder that isn't the caller's, and moves nothing", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const doc = await upload(alice, "a.txt", "Alpha.");
    const bobFolder = await newFolder(bob, "Bob's");
    const res = await alice.post("/api/documents/move").send({ documentIds: [doc], folderId: bobFolder });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("folder_not_found");
    expect((await folderOf(alice)).get(doc)).toBeNull();
    expect((await bob.get("/api/folders")).body.folders[0].documentCount).toBe(0);
  });

  it("never moves another user's document, and answers the same as for an id that doesn't exist", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const mine = [await upload(alice, "a.txt", "Alpha."), await upload(alice, "b.txt", "Bravo.")];
    const bobDoc = await upload(bob, "bob.txt", "Bob's notes.");
    const bobFolder = await newFolder(bob, "Keep");
    await bob.put(`/api/documents/${bobDoc}/folder`).send({ folderId: bobFolder });
    const legal = await newFolder(alice, "Legal");

    const withBob = await alice.post("/api/documents/move").send({ documentIds: [...mine, bobDoc], folderId: legal });
    const withMissing = await alice.post("/api/documents/move").send({ documentIds: [...mine, "00000000-0000-4000-8000-000000000000"], folderId: legal });
    expect(withBob.status).toBe(200);
    expect(new Set(withBob.body.moved)).toEqual(new Set(mine));
    // Bob's id and a made-up id read exactly alike: nothing tells Alice that Bob's exists.
    expect(withBob.body.skipped).toBe(1);
    expect(withMissing.body.skipped).toBe(1);
    expect(JSON.stringify(withBob.body)).not.toContain(bobDoc);
    expect(withBob.body.folders).toEqual(withMissing.body.folders);

    // Bob's document is still in his own folder, and his folders are unchanged.
    expect((await folderOf(bob)).get(bobDoc)).toBe(bobFolder);
    expect((await bob.get("/api/folders")).body.folders).toEqual([expect.objectContaining({ id: bobFolder, documentCount: 1 })]);

    // Only another user's documents: nothing moves, still a plain answer.
    const onlyBob = await alice.post("/api/documents/move").send({ documentIds: [bobDoc], folderId: null });
    expect(onlyBob.status).toBe(200);
    expect(onlyBob.body).toMatchObject({ moved: [], skipped: 1 });
    expect((await folderOf(bob)).get(bobDoc)).toBe(bobFolder);
  });

  it("counts against the folder-changes rate limit as one change per call", async () => {
    const { app } = makeApp(undefined, undefined, { FOLDER_CHANGES_PER_MINUTE: "2" });
    const alice = await signUp(app, "alice@example.com");
    const ids = [await upload(alice, "a.txt", "Alpha."), await upload(alice, "b.txt", "Bravo.")];
    expect((await alice.post("/api/documents/move").send({ documentIds: ids, folderId: null })).status).toBe(200);
    expect((await alice.post("/api/documents/move").send({ documentIds: ids, folderId: null })).status).toBe(200);
    const third = await alice.post("/api/documents/move").send({ documentIds: ids, folderId: null });
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("rate_limited");
  });
});

describe("deleting several documents at once", () => {
  it("removes everything a single delete removes, for each document, in one call", async () => {
    const model = new FakeModel(({ sources }) => {
      // Cites every passage it is given, so one answer quotes several documents.
      const cited = sources.filter((s) => /code is/.test(s.text));
      if (!cited.length) return { status: "not_found", answer: "", citations: [] };
      return {
        status: "answered",
        answer: cited.map((s) => `See [${s.label}]`).join(" "),
        citations: cited.map((s) => ({ source: s.label, quote: s.text.match(/\w+ code is \d+/)![0] })),
      };
    });
    const { app, db } = makeApp(model, new HashEmbedder());
    const alice = await signUp(app, "alice@example.com");
    const a = await upload(alice, "secret-a.txt", "The launch code is 4471.");
    const b = await upload(alice, "secret-b.txt", "The vault code is 9026.");
    const c = await upload(alice, "secret-c.txt", "The door code is 3318.");
    const keep = await upload(alice, "lunch.txt", "Lunch is at noon.");
    // Two versions of one, so every version goes.
    await alice.post("/api/documents").attach("file", txt("The vault code is 9027."), "secret-b.txt");
    const ask = await alice.post("/api/chat").send({ question: "What is the code?" });
    expect(ask.body.messages[1].status).toBe("answered");
    const legal = await newFolder(alice, "Legal");
    await alice.post("/api/documents/move").send({ documentIds: [a, b], folderId: legal });

    for (const id of [a, b, c]) expect(count(db, "SELECT count(*) AS n FROM chunks WHERE embedding IS NOT NULL AND document_id = ?", id)).toBeGreaterThan(0);

    const res = await alice.post("/api/documents/delete").send({ documentIds: [a, b, c] });
    expect(res.status).toBe(200);
    expect(new Set(res.body.deleted)).toEqual(new Set([a, b, c]));
    expect(res.body.usage.documents.used).toBe(1);

    for (const word of ["4471", "9026", "9027", "3318", "secret-"]) {
      for (const sql of [
        "SELECT count(*) AS n FROM chunks WHERE text LIKE ?",
        "SELECT count(*) AS n FROM chunks WHERE context LIKE ?",
        "SELECT count(*) AS n FROM chunks_fts WHERE text LIKE ?",
        "SELECT count(*) AS n FROM document_versions WHERE filename LIKE ? OR summary LIKE ?",
        "SELECT count(*) AS n FROM messages WHERE role = 'assistant' AND (content LIKE ? OR sources LIKE ?)",
        "SELECT count(*) AS n FROM documents WHERE name LIKE ?",
      ]) {
        const args = Array.from({ length: sql.split("?").length - 1 }, () => `%${word}%`);
        expect(count(db, sql, ...args), `${sql} ${word}`).toBe(0);
      }
    }
    for (const id of [a, b, c]) {
      expect(count(db, "SELECT count(*) AS n FROM chunks WHERE document_id = ?", id)).toBe(0);
      expect(count(db, "SELECT count(*) AS n FROM document_versions WHERE document_id = ?", id)).toBe(0);
      expect(count(db, "SELECT count(*) AS n FROM chunks WHERE embedding IS NOT NULL AND document_id = ?", id)).toBe(0);
    }
    const history = (await alice.get("/api/chat/messages")).body.messages;
    expect(history[1]).toMatchObject({ status: "deleted", content: DELETED_ANSWER, sources: [] });
    expect((await alice.get("/api/documents")).body.documents.map((d: { id: string }) => d.id)).toEqual([keep]);
    expect((await alice.get("/api/folders")).body.folders[0].documentCount).toBe(0);
    // The kept document is still searchable.
    expect(count(db, "SELECT count(*) AS n FROM chunks_fts WHERE text LIKE '%noon%'")).toBeGreaterThan(0);
  });

  it("never deletes another user's document, and answers the same as for an id that doesn't exist", async () => {
    const model = new FakeModel(quoteFirstMatch("grocery list", "Apples."));
    const { app, db } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const mine = await upload(alice, "a.txt", "Alpha.");
    const bobDoc = await upload(bob, "groceries.txt", "Bob's grocery list: apples, bread.");
    await bob.post("/api/chat").send({ question: "grocery list" });
    const bobChunks = count(db, "SELECT count(*) AS n FROM chunks WHERE document_id = ?", bobDoc);
    const bobFts = count(db, "SELECT count(*) AS n FROM chunks_fts WHERE text LIKE '%grocery%'");

    const withBob = await alice.post("/api/documents/delete").send({ documentIds: [mine, bobDoc] });
    expect(withBob.status).toBe(200);
    expect(withBob.body).toMatchObject({ deleted: [mine], skipped: 1 });
    expect(JSON.stringify(withBob.body)).not.toContain(bobDoc);
    const onlyBob = await alice.post("/api/documents/delete").send({ documentIds: [bobDoc] });
    const missing = await alice.post("/api/documents/delete").send({ documentIds: ["00000000-0000-4000-8000-000000000000"] });
    expect(onlyBob.status).toBe(200);
    expect({ ...onlyBob.body, usage: undefined }).toEqual({ ...missing.body, usage: undefined });

    // Bob's document, its index and the answer that quoted it are all still there.
    expect((await bob.get("/api/documents")).body.documents.map((d: { id: string }) => d.id)).toEqual([bobDoc]);
    expect(count(db, "SELECT count(*) AS n FROM chunks WHERE document_id = ?", bobDoc)).toBe(bobChunks);
    expect(count(db, "SELECT count(*) AS n FROM chunks_fts WHERE text LIKE '%grocery%'")).toBe(bobFts);
    const bobHistory = (await bob.get("/api/chat/messages")).body.messages;
    expect(bobHistory[1].status).toBe("answered");
    expect(bobHistory[1].sources[0].documentId).toBe(bobDoc);
  });

  it("validates the list like a move: 1 to 100 string ids and nothing else", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const doc = await upload(alice, "a.txt", "Alpha.");
    for (const body of [{}, { documentIds: [] }, { documentIds: Array.from({ length: 101 }, () => doc) }, { documentIds: [{ id: doc }] }, { documentIds: [doc], all: true }]) {
      const res = await alice.post("/api/documents/delete").send(body);
      expect(res.status).toBe(400);
    }
    expect((await alice.get("/api/documents")).body.documents).toHaveLength(1);
  });

  it("is rate limited per user, one count per call", async () => {
    const { app } = makeApp(undefined, undefined, { FOLDER_CHANGES_PER_MINUTE: "2" });
    const alice = await signUp(app, "alice@example.com");
    const ids = [await upload(alice, "a.txt", "Alpha."), await upload(alice, "b.txt", "Bravo."), await upload(alice, "c.txt", "Charlie.")];
    expect((await alice.post("/api/documents/delete").send({ documentIds: [ids[0], ids[1]] })).status).toBe(200);
    expect((await alice.post("/api/documents/delete").send({ documentIds: ["00000000-0000-4000-8000-000000000000"] })).status).toBe(200);
    const third = await alice.post("/api/documents/delete").send({ documentIds: [ids[2]] });
    expect(third.status).toBe(429);
    expect(third.body.code).toBe("rate_limited");
    expect((await alice.get("/api/documents")).body.documents).toHaveLength(1);
    // Another user has their own count.
    const bob = await signUp(app, "bob@example.com");
    expect((await bob.post("/api/documents/delete").send({ documentIds: [ids[2]] })).status).toBe(200);
  });

  it("needs a signed-in user and the CSRF header", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const doc = await upload(alice, "a.txt", "Alpha.");
    expect((await request(app).post("/api/documents/delete").send({ documentIds: [doc] })).status).toBe(403);
    expect((await anon(app).post("/api/documents/delete").send({ documentIds: [doc] })).status).toBe(401);
    expect((await anon(app).post("/api/documents/move").send({ documentIds: [doc], folderId: null })).status).toBe(401);
    expect((await alice.get("/api/documents")).body.documents).toHaveLength(1);
  });
});
