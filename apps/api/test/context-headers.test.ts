import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { insertUser } from "../src/auth.js";
import { chunkHeadings, contextHeader, isHeading } from "../src/chunk.js";
import { openDb } from "../src/db.js";
import { ingest, reindexDocuments } from "../src/documents.js";
import { answerQuestion } from "../src/rag.js";
import { keywordSearch } from "../src/search.js";
import { FakeModel } from "./helpers.js";

const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text), mimetype: "text/plain", size: text.length });

/** A section whose later passages never repeat the heading's words. */
const handbook = [
  "## Parental leave",
  ...Array.from({ length: 30 }, (_, i) => `Rule ${i + 1}: employees give eight weeks notice and keep their benefits during the period.`),
].join("\n");

describe("contextual chunk headers", () => {
  it("recognises headings and carries the current one to every chunk under it", () => {
    for (const h of ["3. Fees", "4.2 Service levels", "Section 5 Remedies", "# Leave", "TERMINATION"]) expect(isHeading(h), h).toBe(true);
    for (const t of ["Plan | Annual fee | Users", "Fees are billed quarterly.", "1.5% per month from the due date", ""]) expect(isHeading(t), t).toBe(false);
    expect(chunkHeadings([{ text: "Intro text" }, { text: "1. Term\nRuns twelve months" }, { text: "Renews yearly" }, { text: "2. Fees\nQuarterly" }])).toEqual([
      undefined,
      "1. Term",
      "1. Term",
      "2. Fees",
    ]);
    expect(contextHeader("msa.pdf", "3. Fees")).toBe("msa.pdf · 3. Fees");
    expect(contextHeader("notes.txt", undefined)).toBe("notes.txt");
  });

  it("finds a passage by its section heading and document name, but quotes still verify only against the passage text", async () => {
    const db = openDb(":memory:");
    const alice = insertUser(db, "alice@example.com", "x");
    const bob = insertUser(db, "bob@example.com", "x");
    await ingest({ db, contextHeaders: true }, alice, file("hr-handbook.txt", handbook));
    await ingest({ db, contextHeaders: true }, bob, file("bob.txt", "## Parental leave\nBob's own leave notes."));
    const rows = db.prepare("SELECT text, context FROM chunks WHERE user_id = ? ORDER BY ordinal").all(alice) as { text: string; context: string }[];
    expect(rows.length).toBeGreaterThan(1);
    const later = rows.slice(1);
    expect(later.every((r) => !/parental/i.test(r.text))).toBe(true);
    expect(later.every((r) => r.context === "hr-handbook.txt · Parental leave")).toBe(true);
    // "parental" is only in the heading, yet every passage under it is found, and only Alice's.
    expect(keywordSearch(db, alice, "parental", undefined, 50).length).toBe(rows.length);
    expect(keywordSearch(db, alice, "handbook", undefined, 50).length).toBe(rows.length);

    // A "quote" of the header is not in any passage's text, so it never verifies.
    const model = new FakeModel(({ sources }) => ({
      status: "answered",
      answer: `It is in the handbook [${sources[0].label}].`,
      citations: [{ source: sources[0].label, quote: "hr-handbook.txt · Parental leave" }],
    }));
    const r = await answerQuestion({ db, model }, alice, "What does the parental leave section say about notice?", []);
    expect(r.status).toBe("unverified");
    // The model sees the passage text alone, never the header.
    expect(model.calls[0].sources.every((s) => !s.text.includes("·"))).toBe(true);
  });

  it("re-indexes stored documents with or without headers, for one user or all, without touching the text", async () => {
    const db = openDb(":memory:");
    const alice = insertUser(db, "alice@example.com", "x");
    const bob = insertUser(db, "bob@example.com", "x");
    await ingest({ db, contextHeaders: false }, alice, file("hr-handbook.txt", handbook));
    await ingest({ db, contextHeaders: false }, bob, file("bob-handbook.txt", handbook));
    const before = (db.prepare("SELECT id, text FROM chunks ORDER BY id").all() as { id: string; text: string }[]).map((r) => `${r.id}${r.text}`);
    const hits = (userId: string) => keywordSearch(db, userId, "parental", undefined, 50).length;
    expect(hits(alice)).toBe(1);

    expect((await reindexDocuments({ db, contextHeaders: true }, alice)).documents).toBe(1);
    expect(hits(alice)).toBeGreaterThan(1);
    expect(hits(bob)).toBe(1);
    await reindexDocuments({ db, contextHeaders: true });
    expect(hits(bob)).toBeGreaterThan(1);
    await reindexDocuments({ db, contextHeaders: false });
    expect(hits(alice)).toBe(1);
    expect((db.prepare("SELECT count(*) AS n FROM chunks WHERE context IS NOT NULL").get() as { n: number }).n).toBe(0);
    // One FTS row per chunk, and the chunk text is exactly as it was.
    expect((db.prepare("SELECT count(*) AS n FROM chunks_fts").get() as { n: number }).n).toBe(
      (db.prepare("SELECT count(*) AS n FROM chunks").get() as { n: number }).n,
    );
    expect((db.prepare("SELECT id, text FROM chunks ORDER BY id").all() as { id: string; text: string }[]).map((r) => `${r.id}${r.text}`)).toEqual(before);
  });

  it("adds the context column to a database made before it existed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "context-migrate-"));
    try {
      const old = new DatabaseSync(path.join(dir, "app.db"));
      old.exec(`CREATE TABLE chunks (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, document_id TEXT NOT NULL, version INTEGER NOT NULL,
        ordinal INTEGER NOT NULL, page_start INTEGER NOT NULL, page_end INTEGER NOT NULL, text TEXT NOT NULL, embedding BLOB);
        INSERT INTO chunks VALUES ('c1', 'u1', 'd1', 1, 0, 1, 1, 'Old passage.', NULL);`);
      old.close();
      const db = openDb(dir);
      expect(db.prepare("SELECT id, text, context FROM chunks").all()).toEqual([{ id: "c1", text: "Old passage.", context: null }]);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
