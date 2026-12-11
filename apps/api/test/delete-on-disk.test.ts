import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb, type DB } from "../src/db.js";
import { client, PASSWORD } from "./helpers.js";

/**
 * "Delete means gone" has to hold for the database file itself, not just for queries:
 * the hosted demo uploads this file to Blob storage after every write. These tests read
 * the raw bytes of the file after a delete and look for words that only the deleted text had.
 */
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function fileApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ayd-delete-"));
  dirs.push(dir);
  const db = openDb(dir);
  const app = createApp({ db, config: { ...loadConfig({}), dataDir: dir } });
  return { app, db, file: path.join(dir, "app.db") };
}

const bytesOf = (db: DB, file: string) => {
  db.close();
  return fs.readFileSync(file);
};

// Words that appear nowhere else in the database, so finding one in the file means a leftover.
const SECRET = "The zanzibarquux merger with plughcorp closes on Friday.";
const filler = Array.from({ length: 40 }, (_, i) => `Ordinary line ${i} about office supplies and weekly meetings.`).join("\n");

describe("deleted text is gone from the database file", () => {
  it("after a document is deleted, none of its words remain in the file (search index included)", async () => {
    const { app, db, file } = fileApp();
    const a = client(app);
    await a.post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD });
    await a.post("/api/documents").attach("file", Buffer.from(filler), "keep.txt");
    const up = await a.post("/api/documents").attach("file", Buffer.from(`${SECRET}\n${filler}`), "secret.txt");
    expect(up.status).toBe(201);
    expect((await a.delete(`/api/documents/${up.body.document.id}`)).status).toBe(200);

    const bytes = bytesOf(db, file);
    expect(bytes.includes(Buffer.from("zanzibarquux"))).toBe(false);
    expect(bytes.includes(Buffer.from("plughcorp"))).toBe(false);
  });

  it("after a new version replaces the old one, the old version's words are gone from the file", async () => {
    const { app, db, file } = fileApp();
    const a = client(app);
    await a.post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD });
    await a.post("/api/documents").attach("file", Buffer.from(`${SECRET}\n${filler}`), "deal.txt");
    const v2 = await a.post("/api/documents").attach("file", Buffer.from(`The deal was cancelled.\n${filler}`), "deal.txt");
    expect(v2.body.replaced).toBe(true);

    const bytes = bytesOf(db, file);
    expect(bytes.includes(Buffer.from("zanzibarquux"))).toBe(false);
    expect(bytes.includes(Buffer.from("plughcorp"))).toBe(false);
  });

  it("after an account is deleted, none of its documents' words remain in the file", async () => {
    const { app, db, file } = fileApp();
    const a = client(app);
    const b = client(app);
    await a.post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD });
    await b.post("/api/auth/signup").send({ email: "b@example.com", password: PASSWORD });
    await a.post("/api/documents").attach("file", Buffer.from(`${SECRET}\n${filler}`), "secret.txt");
    await b.post("/api/documents").attach("file", Buffer.from(filler), "b.txt");
    expect((await a.delete("/api/auth/account")).status).toBe(200);

    const bytes = bytesOf(db, file);
    expect(bytes.includes(Buffer.from("zanzibarquux"))).toBe(false);
    expect(bytes.includes(Buffer.from("plughcorp"))).toBe(false);
  });

  it("an existing database file with leftovers from older deletes is cleaned when it is opened", async () => {
    const { app, db, file } = fileApp();
    const a = client(app);
    await a.post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD });
    const up = await a.post("/api/documents").attach("file", Buffer.from(`${SECRET}\n${filler}`), "secret.txt");
    // Simulate a file written by an older build: search-index deletes that left the words behind.
    db.exec("INSERT INTO chunks_fts(chunks_fts, rank) VALUES('secure-delete', 0)");
    await a.delete(`/api/documents/${up.body.document.id}`);
    db.close();
    expect(fs.readFileSync(file).includes(Buffer.from("zanzibarquux"))).toBe(true);

    const reopened = openDb(path.dirname(file));
    const bytes = bytesOf(reopened, file);
    expect(bytes.includes(Buffer.from("zanzibarquux"))).toBe(false);
  });
});
