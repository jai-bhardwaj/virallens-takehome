import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db.js";
import { suggestFolder } from "../src/folders.js";
import { FakeModel, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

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

describe("folders", () => {
  it("creates, lists with counts, renames and recolours", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const created = await alice.post("/api/folders").send({ name: "  Legal   docs " });
    expect(created.status).toBe(201);
    expect(created.body.folder).toMatchObject({ name: "Legal docs", documentCount: 0 });
    expect(created.body.limit).toBe(20);
    const id = created.body.folder.id;

    const renamed = await alice.patch(`/api/folders/${id}`).send({ name: "Legal", color: "sage" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.folder).toMatchObject({ id, name: "Legal", color: "sage" });

    // Changing only the case of its own name is allowed.
    expect((await alice.patch(`/api/folders/${id}`).send({ name: "LEGAL" })).status).toBe(200);

    const list = await alice.get("/api/folders");
    expect(list.body.folders.map((f: { name: string }) => f.name)).toEqual(["LEGAL"]);
    expect(list.body.unfiledCount).toBe(0);
  });

  it("validates names: trimmed, 1 to 40 characters, not reserved, unique per user ignoring case", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    for (const name of ["", "   ", "x".repeat(41), "Unfiled", "all DOCUMENTS", "bad\u0007name"]) {
      const res = await alice.post("/api/folders").send({ name });
      expect(res.status, name).toBe(400);
      expect(res.body.code, name).toBe("invalid_folder_name");
    }
    expect((await alice.post("/api/folders").send({ name: "x".repeat(40) })).status).toBe(201);
    expect((await alice.post("/api/folders").send({ name: "Finance" })).status).toBe(201);

    const dup = await alice.post("/api/folders").send({ name: " finance " });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ code: "folder_name_taken" });
    expect(dup.body.error).toContain("finance");

    const other = await newFolder(alice, "People");
    const clash = await alice.patch(`/api/folders/${other}`).send({ name: "FINANCE" });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("folder_name_taken");
    expect((await alice.post("/api/folders").send({ name: "Bad", color: "purple" })).status).toBe(400);
  });

  it("stops at the folder limit and frees a slot when a folder is deleted", async () => {
    const { app } = makeApp(undefined, undefined, { MAX_FOLDERS_PER_USER: "3" });
    const alice = await signUp(app, "alice@example.com");
    const ids = [await newFolder(alice, "A"), await newFolder(alice, "B"), await newFolder(alice, "C")];
    const over = await alice.post("/api/folders").send({ name: "D" });
    expect(over.status).toBe(403);
    expect(over.body.code).toBe("folder_limit");
    expect((await alice.get("/api/folders")).body).toMatchObject({ limit: 3 });

    // The limit is per user.
    const bob = await signUp(app, "bob@example.com");
    expect((await bob.post("/api/folders").send({ name: "D" })).status).toBe(201);

    expect((await alice.delete(`/api/folders/${ids[0]}`)).status).toBe(200);
    expect((await alice.post("/api/folders").send({ name: "D" })).status).toBe(201);
  });

  it("moves a document into a folder and back to Unfiled", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const doc = await upload(alice, "msa.txt", "The notice period is 60 days.");
    const legal = await newFolder(alice, "Legal");

    const moved = await alice.put(`/api/documents/${doc}/folder`).send({ folderId: legal });
    expect(moved.status).toBe(200);
    expect(moved.body.folders[0]).toMatchObject({ id: legal, documentCount: 1 });
    expect(moved.body.unfiledCount).toBe(0);
    expect((await alice.get("/api/documents")).body.documents[0].folderId).toBe(legal);

    const back = await alice.put(`/api/documents/${doc}/folder`).send({ folderId: null });
    expect(back.body.folders[0].documentCount).toBe(0);
    expect(back.body.unfiledCount).toBe(1);
    expect((await alice.get("/api/documents")).body.documents[0].folderId).toBeNull();

    expect((await alice.put(`/api/documents/${doc}/folder`).send({ folderId: "not-a-uuid" })).status).toBe(400);
    expect((await alice.put(`/api/documents/${doc}/folder`).send({})).status).toBe(400);
    const missing = await alice.put(`/api/documents/${doc}/folder`).send({ folderId: "00000000-0000-4000-8000-000000000000" });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe("folder_not_found");
  });

  it("deleting a folder moves its documents to Unfiled and keeps them searchable", async () => {
    const model = new FakeModel(quoteFirstMatch("notice period is 60 days", "Sixty days."));
    const { app, db } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const doc = await upload(alice, "msa.txt", "The notice period is 60 days.");
    const legal = await newFolder(alice, "Legal");
    await alice.put(`/api/documents/${doc}/folder`).send({ folderId: legal });
    const chunksBefore = db.prepare("SELECT count(*) AS n FROM chunks WHERE document_id = ?").get(doc);

    const res = await alice.delete(`/api/folders/${legal}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ movedToUnfiled: 1, folders: [], unfiledCount: 1 });

    const docs = (await alice.get("/api/documents")).body.documents;
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ id: doc, folderId: null });
    expect(db.prepare("SELECT count(*) AS n FROM chunks WHERE document_id = ?").get(doc)).toEqual(chunksBefore);
    const ask = await alice.post("/api/chat").send({ question: "What is the notice period?" });
    expect(ask.body.messages[1].status).toBe("answered");
    expect((await alice.delete(`/api/folders/${legal}`)).status).toBe(404);
  });

  it("deleting a document in a folder updates the count, and deleting the account removes the folders", async () => {
    const { app, db } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const doc = await upload(alice, "msa.txt", "The notice period is 60 days.");
    const legal = await newFolder(alice, "Legal");
    await alice.put(`/api/documents/${doc}/folder`).send({ folderId: legal });
    await alice.delete(`/api/documents/${doc}`);
    expect((await alice.get("/api/folders")).body.folders[0].documentCount).toBe(0);

    const me = (await alice.get("/api/auth/me")).body.user.id;
    expect((await alice.delete("/api/auth/account")).status).toBe(200);
    expect(db.prepare("SELECT count(*) AS n FROM folders WHERE user_id = ?").get(me)).toEqual({ n: 0 });
  });
});

describe("folders between two users", () => {
  it("never shows, changes, fills or scopes with another user's folders", async () => {
    const model = new FakeModel(quoteFirstMatch("launch code is 4471", "It is 4471."));
    const { app } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const aliceDoc = await upload(alice, "secret.txt", "The launch code is 4471.");
    const aliceFolder = await newFolder(alice, "Legal");
    await alice.put(`/api/documents/${aliceDoc}/folder`).send({ folderId: aliceFolder });

    const bobDoc = await upload(bob, "groceries.txt", "Bob's grocery list: apples, bread.");
    // Same name is fine for another user.
    const bobFolder = await newFolder(bob, "legal");

    expect((await bob.get("/api/folders")).body.folders).toEqual([expect.objectContaining({ id: bobFolder, documentCount: 0 })]);
    expect((await bob.patch(`/api/folders/${aliceFolder}`).send({ name: "Mine" })).status).toBe(404);
    expect((await bob.delete(`/api/folders/${aliceFolder}`)).status).toBe(404);
    // Bob can't file his document in Alice's folder, or move Alice's document.
    expect((await bob.put(`/api/documents/${bobDoc}/folder`).send({ folderId: aliceFolder })).status).toBe(404);
    expect((await bob.put(`/api/documents/${aliceDoc}/folder`).send({ folderId: bobFolder })).status).toBe(404);
    expect((await bob.put(`/api/documents/${aliceDoc}/folder`).send({ folderId: null })).status).toBe(404);
    expect((await bob.get(`/api/documents/${aliceDoc}/folder-suggestion`)).status).toBe(404);

    // Asking with Alice's folder id is refused and leaks nothing.
    const ask = await bob.post("/api/chat").send({ question: "What is the launch code?", folderId: aliceFolder });
    expect(ask.status).toBe(404);
    expect(JSON.stringify(ask.body)).not.toContain("4471");
    for (const call of model.calls) expect(JSON.stringify(call.sources)).not.toContain("4471");

    // Alice's folder and filing are untouched.
    const aliceFolders = (await alice.get("/api/folders")).body;
    expect(aliceFolders.folders).toEqual([expect.objectContaining({ id: aliceFolder, name: "Legal", documentCount: 1 })]);
    expect((await alice.get("/api/documents")).body.documents[0].folderId).toBe(aliceFolder);
  });
});

describe("questions scoped to a folder", () => {
  it("searches only the folder's documents, refuses an empty folder, and narrows a document filter", async () => {
    const model = new FakeModel(({ sources }) => {
      const hit = sources[0];
      return hit
        ? { status: "answered", answer: `From ${hit.documentName} [${hit.label}]`, citations: [{ source: hit.label, quote: hit.text.slice(0, 20) }] }
        : { status: "not_found", answer: "", citations: [] };
    });
    const { app } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const msa = await upload(alice, "msa.txt", "Termination: either party may end the agreement with 60 days notice.");
    const nda = await upload(alice, "nda.txt", "Termination of this NDA requires 30 days notice in writing.");
    const handbook = await upload(alice, "handbook.txt", "Termination of employment requires 14 days notice from staff.");
    const legal = await newFolder(alice, "Legal");
    const empty = await newFolder(alice, "Empty");
    await alice.put(`/api/documents/${msa}/folder`).send({ folderId: legal });
    await alice.put(`/api/documents/${nda}/folder`).send({ folderId: legal });

    const res = await alice.post("/api/chat").send({ question: "What notice is needed for termination?", folderId: legal });
    expect(res.status).toBe(200);
    const sent = model.calls.at(-1)!.sources.map((s) => s.documentName);
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent)).toEqual(new Set(["msa.txt", "nda.txt"]));
    expect(res.body.messages[1].sources.every((s: { documentId: string }) => s.documentId !== handbook)).toBe(true);

    // Without a folder, the handbook is searched too.
    await alice.post("/api/chat").send({ question: "What notice is needed for termination?" });
    expect(model.calls.at(-1)!.sources.map((s) => s.documentName)).toContain("handbook.txt");

    // A document filter inside the folder narrows further; one outside it is dropped.
    await alice.post("/api/chat").send({ question: "termination notice", folderId: legal, documentIds: [nda, handbook] });
    expect(new Set(model.calls.at(-1)!.sources.map((s) => s.documentName))).toEqual(new Set(["nda.txt"]));

    const callsBefore = model.calls.length;
    const none = await alice.post("/api/chat").send({ question: "termination notice", folderId: empty });
    expect(none.status).toBe(400);
    expect(none.body.code).toBe("folder_empty");
    const outside = await alice.post("/api/chat").send({ question: "termination notice", folderId: legal, documentIds: [handbook] });
    expect(outside.status).toBe(400);
    expect(model.calls.length).toBe(callsBefore);
  });
});

describe("folder suggestions", () => {
  it("guesses from the file name first, then the opening text, and never files on its own", async () => {
    expect(suggestFolder("Northwind-MSA.pdf", "")).toEqual({ name: "Legal", reason: 'the file name says "msa"' });
    expect(suggestFolder("Q3 budget.xlsx.csv", "")).toMatchObject({ name: "Finance" });
    expect(suggestFolder("Employee Handbook 2026.docx", "")).toMatchObject({ name: "People" });
    expect(suggestFolder("notes.txt", "Invoice 42. Payment due on receipt of this invoice.")).toMatchObject({ name: "Finance" });
    // One passing mention is not enough.
    expect(suggestFolder("notes.txt", "We talked about the budget once.")).toBeNull();
    expect(suggestFolder("holiday photos.txt", "Beach, sun and sand.")).toBeNull();

    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const doc = await upload(alice, "vendor contract.txt", "Some text.");
    const first = await alice.get(`/api/documents/${doc}/folder-suggestion`);
    expect(first.body.suggestion).toMatchObject({ name: "Legal", folderId: null });
    expect((await alice.get("/api/documents")).body.documents[0].folderId).toBeNull();

    const legal = await newFolder(alice, "legal");
    expect((await alice.get(`/api/documents/${doc}/folder-suggestion`)).body.suggestion.folderId).toBe(legal);
    await alice.put(`/api/documents/${doc}/folder`).send({ folderId: legal });
    expect((await alice.get(`/api/documents/${doc}/folder-suggestion`)).body.suggestion).toBeNull();
  });
});

describe("database upgrade", () => {
  it("adds the folder column to a database made before folders existed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "folders-migrate-"));
    try {
      const old = new DatabaseSync(path.join(dir, "app.db"));
      old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE documents (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
          name_key TEXT NOT NULL, current_version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (user_id, name_key));
        INSERT INTO users VALUES ('u1', 'a@example.com', 'x', '2026-01-01');
        INSERT INTO documents VALUES ('d1', 'u1', 'a.txt', 'a', 1, '2026-01-01', '2026-01-01');`);
      old.close();
      const db = openDb(dir);
      expect(db.prepare("SELECT id, folder_id FROM documents").all()).toEqual([{ id: "d1", folder_id: null }]);
      db.close();
      openDb(dir).close(); // a second open is a no-op
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
