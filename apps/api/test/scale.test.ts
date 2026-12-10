import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { DB } from "../src/db.js";
import { ingest } from "../src/documents.js";
import type { Embedder } from "../src/embeddings.js";
import { queryAll } from "../src/lib/sql.js";
import { CANDIDATES, MAX_PER_DOCUMENT, retrieve, TOP_K } from "../src/rag.js";
import { keywordSearch } from "../src/search.js";
import { FakeModel, HashEmbedder, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");
const file = (name: string, text: string) => ({ originalname: name, buffer: txt(text), mimetype: "text/plain", size: text.length });
const pad = (i: number) => String(i).padStart(3, "0");

const KESTREL = "The Kestrel project budget is INR 9,40,000 for the year.";
const HANDBOOK_PARAGRAPH =
  "Refund window rules: the refund window opens on delivery and the refund window closes after review. " +
  "Ask the desk about the refund window before you file a refund window request. ";

/**
 * One user with 100 documents: 88 short project notes (one names the Kestrel
 * budget), 11 short store notes that mention refunds once, and one long handbook
 * whose every passage is about the refund window. A second user has 3 documents.
 */
async function seed(model?: FakeModel, embedder: Embedder = new HashEmbedder(), env: Record<string, string> = {}) {
  const { app, db } = makeApp(model, embedder, env);
  const alice = await signUp(app, "alice@example.com");
  const bob = await signUp(app, "bob@example.com");
  const aliceId: string = (await alice.get("/api/auth/me")).body.user.id;
  const bobId: string = (await bob.get("/api/auth/me")).body.user.id;
  const deps = { db, embedder };

  const ids = new Map<string, string>();
  for (let i = 1; i <= 88; i++) {
    const name = `project-${pad(i)}.txt`;
    const body =
      i === 42
        ? `Project notes 42.\n${KESTREL}\nThe weekly sync is on Monday.`
        : `Project notes ${i}.\nThe team ${i} project budget review is pending. The weekly sync is on Monday.`;
    ids.set(name, (await ingest(deps, aliceId, file(name, body))).documentId);
  }
  for (let i = 1; i <= 11; i++) {
    const name = `store-${pad(i)}.txt`;
    ids.set(name, (await ingest(deps, aliceId, file(name, `Store ${i} accepts a refund within ${i + 6} days.`))).documentId);
  }
  ids.set("handbook.txt", (await ingest(deps, aliceId, file("handbook.txt", HANDBOOK_PARAGRAPH.repeat(120)))).documentId);

  const bobIds: string[] = [];
  for (const [name, body] of [
    ["bob-budget.txt", "Bob's Kestrel budget draft is INR 1,11,111."],
    ["bob-refunds.txt", "Bob's refund window is 3 days."],
    ["bob-notes.txt", "Bob's notes: buy bread."],
  ]) bobIds.push((await ingest(deps, bobId, file(name, body))).documentId);

  return { app, db, alice, bob, aliceId, bobId, deps, ids, bobIds };
}

const chunkRows = (db: DB) =>
  queryAll(db, z.object({ id: z.string(), document_id: z.string(), embedding: z.instanceof(Uint8Array).nullable() }), "SELECT id, document_id, embedding FROM chunks ORDER BY id");
const count = (db: DB, sql: string, ...params: string[]) => (db.prepare(sql).get(...params) as { n: number }).n;

describe("a user with 100 documents", () => {
  // Retrieval is what these tests measure, so whole-document mode (which would send all
  // 100 small documents at once) is off; it has its own tests below.
  const RETRIEVAL_ONLY = { WHOLE_DOCUMENT_MODE: "off" };

  it("finds the one document that answers the question and cites it by id and name", async () => {
    const model = new FakeModel(quoteFirstMatch("Kestrel project budget is INR 9,40,000", "The Kestrel budget is INR 9,40,000."));
    const { alice, ids } = await seed(model, undefined, RETRIEVAL_ONLY);
    expect((await alice.get("/api/documents")).body.documents).toHaveLength(100);

    const answer = (await alice.post("/api/chat").send({ question: "What is the Kestrel project budget?" })).body.messages[1];
    expect(answer.status).toBe("answered");
    expect(answer.content).toBe("The Kestrel budget is INR 9,40,000. [1]");
    expect(answer.sources[0]).toMatchObject({ kind: "cited", documentId: ids.get("project-042.txt"), documentName: "project-042.txt" });

    const sent = model.calls[0].sources;
    expect(sent[0].documentName).toBe("project-042.txt");
    expect(sent.length).toBeLessThanOrEqual(TOP_K);
  });

  it("keeps one long document from crowding out the others", async () => {
    const { db, aliceId, deps, ids } = await seed();
    const handbook = ids.get("handbook.txt")!;
    const handbookChunks = new Set(
      queryAll(db, z.object({ id: z.string() }), "SELECT id FROM chunks WHERE document_id = ?", handbook).map((r) => r.id),
    );
    expect(handbookChunks.size).toBeGreaterThan(TOP_K);

    // Without the cap the handbook would fill more than its share of the top passages.
    const rawTop = keywordSearch(db, aliceId, "refund window", undefined, CANDIDATES).slice(0, TOP_K);
    expect(rawTop.filter((h) => handbookChunks.has(h.chunkId)).length).toBeGreaterThan(MAX_PER_DOCUMENT);

    const picked = await retrieve(deps, aliceId, "refund window");
    expect(picked).toHaveLength(TOP_K);
    const perDoc = new Map<string, number>();
    for (const c of picked) perDoc.set(c.documentId, (perDoc.get(c.documentId) ?? 0) + 1);
    expect(Math.max(...perDoc.values())).toBeLessThanOrEqual(MAX_PER_DOCUMENT);
    expect(perDoc.get(handbook)).toBe(MAX_PER_DOCUMENT);
    expect(perDoc.size).toBeGreaterThanOrEqual(Math.ceil(TOP_K / MAX_PER_DOCUMENT));

    // Asked about the handbook alone, the free slots go back to it.
    const scoped = await retrieve(deps, aliceId, "refund window", [handbook]);
    expect(scoped).toHaveLength(TOP_K);
    expect(scoped.every((c) => c.documentId === handbook)).toBe(true);
  });

  it("stays inside the documents the question is scoped to", async () => {
    const model = new FakeModel(() => ({ status: "not_found", answer: "", citations: [] }));
    const { alice, aliceId, deps, ids } = await seed(model, undefined, RETRIEVAL_ONLY);
    const scope = ["store-001.txt", "store-002.txt", "project-007.txt"].map((n) => ids.get(n)!);

    const picked = await retrieve(deps, aliceId, "refund window budget", scope);
    expect(picked.length).toBeGreaterThan(0);
    expect(picked.every((c) => scope.includes(c.documentId))).toBe(true);

    await alice.post("/api/chat").send({ question: "What is the Kestrel project budget?", documentIds: scope });
    expect(model.calls[0].sources.map((s) => s.documentName).sort()).toEqual(["project-007.txt"]);

    // A scope of all 100 documents is accepted.
    const all = [...ids.values()];
    expect((await alice.post("/api/chat").send({ question: "refund window", documentIds: all })).status).toBe(200);
  });

  it("never shows one user's documents to another", async () => {
    const model = new FakeModel(quoteFirstMatch("Kestrel", "Kestrel."));
    const { alice, bob, aliceId, bobId, deps, ids, bobIds } = await seed(model);

    expect((await bob.get("/api/documents")).body.documents.map((d: { name: string }) => d.name).sort()).toEqual([
      "bob-budget.txt",
      "bob-notes.txt",
      "bob-refunds.txt",
    ]);
    const bobAsk = (await bob.post("/api/chat").send({ question: "What is the Kestrel project budget?" })).body.messages[1];
    expect(JSON.stringify(bobAsk)).not.toContain("9,40,000");
    for (const call of model.calls) expect(call.sources.every((s) => s.documentName.startsWith("bob-"))).toBe(true);

    // Naming the other user's document ids finds nothing of theirs.
    expect(await retrieve(deps, bobId, "Kestrel project budget", [...ids.values()])).toEqual([]);
    expect(await retrieve(deps, aliceId, "Kestrel budget draft", bobIds)).toEqual([]);
    const aliceHits = await retrieve(deps, aliceId, "Bob's Kestrel budget draft refund bread");
    expect(aliceHits.every((c) => !bobIds.includes(c.documentId))).toBe(true);
    expect((await alice.get("/api/documents")).body.documents).toHaveLength(100);
  });

  it("replaces one version and deletes one document without touching the other 99", async () => {
    const model = new FakeModel(quoteFirstMatch("Kestrel project budget is", "See the budget."));
    const { alice, db, ids, bobIds } = await seed(model);
    const target = ids.get("project-042.txt")!;
    const doomed = ids.get("store-005.txt")!;
    const before = chunkRows(db);
    const untouched = (rows: ReturnType<typeof chunkRows>, except: string[]) => rows.filter((r) => !except.includes(r.document_id));

    const v2 = await alice
      .post(`/api/documents/${target}/versions`)
      .attach("file", txt("Project notes 42.\nThe Kestrel project budget is INR 7,00,000 for the year."), "project-042.txt");
    expect(v2.status).toBe(200);
    expect(v2.body.document).toMatchObject({ id: target, currentVersion: 2 });

    const afterReplace = chunkRows(db);
    expect(untouched(afterReplace, [target])).toEqual(untouched(before, [target]));
    expect(count(db, "SELECT count(*) AS n FROM chunks WHERE text LIKE '%9,40,000%'")).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM chunks_fts WHERE text LIKE '%9,40,000%'")).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM chunks WHERE document_id = ? AND version <> 2", target)).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM chunks WHERE document_id = ? AND embedding IS NULL", target)).toBe(0);

    const answer = (await alice.post("/api/chat").send({ question: "Kestrel project budget" })).body.messages[1];
    expect(answer.sources[0]).toMatchObject({ documentId: target, version: 2 });
    expect(JSON.stringify(model.calls.at(-1)!.sources)).not.toContain("9,40,000");

    expect((await alice.delete(`/api/documents/${doomed}`)).status).toBe(200);
    const afterDelete = chunkRows(db);
    expect(afterDelete.some((r) => r.document_id === doomed)).toBe(false);
    expect(untouched(afterDelete, [target, doomed])).toEqual(untouched(before, [target, doomed]));
    expect(count(db, "SELECT count(*) AS n FROM document_versions WHERE document_id = ?", doomed)).toBe(0);

    // Every remaining chunk has exactly one search row, and no search row is left without its chunk.
    expect(count(db, "SELECT count(*) AS n FROM chunks_fts")).toBe(afterDelete.length);
    expect(count(db, "SELECT count(*) AS n FROM chunks_fts WHERE chunk_id NOT IN (SELECT id FROM chunks)")).toBe(0);

    const docs = (await alice.get("/api/documents")).body.documents as { id: string }[];
    expect(docs).toHaveLength(99);
    expect(docs.some((d) => d.id === doomed)).toBe(false);
    expect(count(db, `SELECT count(*) AS n FROM documents WHERE id IN (${bobIds.map(() => "?").join(",")})`, ...bobIds)).toBe(3);
  });
});
