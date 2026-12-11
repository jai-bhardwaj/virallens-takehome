import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { chatMessages, listChats } from "../src/chats.js";
import { type DB, openDb } from "../src/db.js";
import { DELETED_ANSWER } from "../src/documents.js";
import { chatTitle } from "../src/lib/title.js";
import { anon, FakeModel, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");
const count = (db: DB, sql: string, ...params: string[]) => (db.prepare(sql).get(...params) as { n: number }).n;
const notFound = () => new FakeModel(() => ({ status: "not_found", answer: "", citations: [] }));
const CONTRACT = "Either party may terminate this agreement with thirty days written notice.";

describe("chat titles", () => {
  it("trims, collapses whitespace and keeps a short question whole", () => {
    expect(chatTitle("  What is the\n\n notice\tperiod?  ")).toBe("What is the notice period?");
    expect(chatTitle("a\u0000b\u0007c")).toBe("a b c");
    expect(chatTitle(" \n\t ")).toBe("New chat");
  });

  it("keeps exactly 60 characters whole and cuts a longer question on a word boundary", () => {
    const sixty = "x".repeat(50) + " abcdefghi";
    expect(sixty).toHaveLength(60);
    expect(chatTitle(sixty)).toBe(sixty);
    // The 61st character is a space: the cut lands between words and keeps all 60.
    expect(chatTitle(`${sixty} more words`)).toBe(`${sixty}…`);
    // The 60th character is inside a word: go back to the last space.
    const long = "What does the agreement say about terminating the contract early and fees";
    const title = chatTitle(long);
    expect(title).toBe("What does the agreement say about terminating the contract…");
    expect(Array.from(title).length).toBeLessThanOrEqual(61);
  });

  it("hard-cuts one word longer than 60 characters and never splits an emoji", () => {
    expect(chatTitle("y".repeat(80))).toBe(`${"y".repeat(60)}…`);
    const emoji = "😀".repeat(70);
    expect(chatTitle(emoji)).toBe(`${"😀".repeat(60)}…`);
  });
});

describe("saved chats", () => {
  it("creates, lists newest first, renames and deletes", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    expect((await alice.get("/api/chats")).body).toEqual({ chats: [], nextCursor: null, total: 0 });

    const a = await alice.post("/api/chats");
    expect(a.status).toBe(201);
    expect(a.body.chat).toMatchObject({ title: "New chat" });
    expect(Object.keys(a.body.chat).sort()).toEqual(["createdAt", "id", "title", "updatedAt"]);
    const b = (await alice.post("/api/chats").send({})).body.chat;
    expect((await alice.get("/api/chats")).body.chats.map((c: { id: string }) => c.id)).toEqual([b.id, a.body.chat.id]);

    const renamed = await alice.patch(`/api/chats/${a.body.chat.id}`).send({ title: "  Lease\n questions  " });
    expect(renamed.status).toBe(200);
    expect(renamed.body.chat).toMatchObject({ id: a.body.chat.id, title: "Lease questions", updatedAt: a.body.chat.updatedAt });
    expect((await alice.get(`/api/chats/${a.body.chat.id}/messages`)).body).toEqual({ messages: [] });

    expect((await alice.delete(`/api/chats/${b.id}`)).body).toEqual({ ok: true });
    expect((await alice.get("/api/chats")).body.chats).toEqual([renamed.body.chat]);
    expect((await alice.delete(`/api/chats/${b.id}`)).status).toBe(404);
  });

  it("validates titles, bodies and ids", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const id = (await alice.post("/api/chats")).body.chat.id;
    for (const title of ["", "   ", "x".repeat(81), 7]) {
      const res = await alice.patch(`/api/chats/${id}`).send({ title });
      expect(res.status, String(title)).toBe(400);
      expect(res.body).toMatchObject({ code: "invalid_request", field: "title" });
    }
    expect((await alice.patch(`/api/chats/${id}`).send({ title: "x".repeat(80) })).status).toBe(200);
    expect((await alice.patch(`/api/chats/${id}`).send({ title: "ok", userId: "someone" })).status).toBe(400);
    expect((await alice.post("/api/chats").send({ title: "Mine" })).status).toBe(400);
    expect((await alice.get("/api/chats?limit=1000")).status).toBe(400);
    expect((await alice.post("/api/chat").send({ question: "hi", conversationId: "not-a-uuid" })).status).toBe(400);
    // A malformed id reads as not found, like a missing one.
    for (const res of [
      await alice.get("/api/chats/not-a-uuid/messages"),
      await alice.patch("/api/chats/not-a-uuid").send({ title: "x" }),
      await alice.delete("/api/chats/not-a-uuid"),
      await alice.get("/api/chats/00000000-0000-4000-8000-000000000000/messages"),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("chat_not_found");
    }
  });

  it("keeps each user's chats to that user (404 like a missing chat)", async () => {
    const model = new FakeModel(quoteFirstMatch("launch code is 4471", "It is 4471."));
    const { app, db } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    await alice.post("/api/documents").attach("file", txt("The launch code is 4471."), "secret.txt");
    await bob.post("/api/documents").attach("file", txt("Bob's grocery list: apples."), "groceries.txt");
    const ask = await alice.post("/api/chat").send({ question: "What is the launch code?" });
    const chatId = ask.body.conversationId as string;
    const aliceBefore = (await alice.get("/api/chats")).body;

    expect((await bob.get("/api/chats")).body.chats).toEqual([]);
    const missing = await bob.get("/api/chats/00000000-0000-4000-8000-000000000000/messages");
    for (const res of [
      await bob.get(`/api/chats/${chatId}/messages`),
      await bob.patch(`/api/chats/${chatId}`).send({ title: "Mine now" }),
      await bob.delete(`/api/chats/${chatId}`),
      await bob.post("/api/chat").send({ question: "What is the launch code?", conversationId: chatId }),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(missing.body);
      expect(JSON.stringify(res.body)).not.toContain("4471");
    }
    // Bob's refused question reached neither the model nor Alice's chat, and cost him nothing.
    expect(model.calls).toHaveLength(1);
    expect((await bob.get("/api/usage")).body.usage.questionsToday.used).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM messages WHERE conversation_id = ?", chatId)).toBe(2);
    // The old single-thread routes act on Bob's chats only.
    expect((await bob.get("/api/chat/messages")).body.messages).toEqual([]);
    await bob.delete("/api/chat/messages");
    expect((await alice.get("/api/chats")).body).toEqual(aliceBefore);
    expect((await alice.get(`/api/chats/${chatId}/messages`)).body.messages[1].content).toContain("4471");

    // Every chat route needs a session.
    const nobody = anon(app);
    for (const res of [
      await nobody.get("/api/chats"),
      await nobody.post("/api/chats"),
      await nobody.patch(`/api/chats/${chatId}`).send({ title: "x" }),
      await nobody.delete(`/api/chats/${chatId}`),
      await nobody.get(`/api/chats/${chatId}/messages`),
    ]) {
      expect(res.status).toBe(401);
    }
  });

  it("starts a chat titled from the question, appends with conversationId and names a 'New chat'", async () => {
    const model = new FakeModel(quoteFirstMatch("thirty days written notice", "Thirty days."));
    const { app } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    await alice.post("/api/documents").attach("file", txt(CONTRACT), "contract.txt");

    const question = "  How much   written notice does\neither party need to give before terminating this agreement?";
    const first = await alice.post("/api/chat").send({ question });
    expect(first.status).toBe(200);
    const chatId = first.body.conversationId as string;
    expect(first.body.chat).toMatchObject({ id: chatId, title: "How much written notice does either party need to give…" });
    expect(first.body.messages).toHaveLength(2);

    // A bare follow-up in the same chat is read with the earlier question; in a new chat it has no context.
    const followUp = await alice.post("/api/chat").send({ question: "And why?", conversationId: chatId });
    expect(followUp.body.conversationId).toBe(chatId);
    expect(followUp.body.messages[1].status).toBe("answered");
    const fresh = await alice.post("/api/chat").send({ question: "And why?" });
    expect(fresh.body.conversationId).not.toBe(chatId);
    expect(fresh.body.messages[1].status).toBe("not_found");

    const messages = (await alice.get(`/api/chats/${chatId}/messages`)).body.messages;
    expect(messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(messages[2].content).toBe("And why?");

    // An empty chat made with POST /chats is named by its first question, and only then.
    const blank = (await alice.post("/api/chats")).body.chat;
    const named = await alice.post("/api/chat").send({ question: "termination notice", conversationId: blank.id });
    expect(named.body.chat).toMatchObject({ id: blank.id, title: "termination notice" });
    await alice.post("/api/chat").send({ question: "notice period again", conversationId: blank.id });
    await alice.patch(`/api/chats/${chatId}`).send({ title: "Notice" });
    await alice.post("/api/chat").send({ question: "something else", conversationId: chatId });
    const titles = Object.fromEntries((await alice.get("/api/chats")).body.chats.map((c: { id: string; title: string }) => [c.id, c.title]));
    expect(titles[blank.id]).toBe("termination notice");
    expect(titles[chatId]).toBe("Notice");
  });

  it("orders chats by last use, and the old routes read and clear only the latest", async () => {
    const { app, db } = makeApp(notFound());
    const alice = await signUp(app, "alice@example.com");
    const one = (await alice.post("/api/chat").send({ question: "one" })).body.conversationId;
    const two = (await alice.post("/api/chat").send({ question: "two" })).body.conversationId;
    expect((await alice.get("/api/chats")).body.chats.map((c: { id: string }) => c.id)).toEqual([two, one]);
    expect((await alice.get("/api/chat/messages")).body.messages[0].content).toBe("two");

    // Asking in the older chat makes it the newest.
    await alice.post("/api/chat").send({ question: "one again", conversationId: one });
    expect((await alice.get("/api/chats")).body.chats.map((c: { id: string }) => c.id)).toEqual([one, two]);
    const latest = (await alice.get("/api/chat/messages")).body.messages;
    expect(latest.map((m: { content: string; role: string }) => m.role === "user" && m.content).filter(Boolean)).toEqual(["one", "one again"]);

    expect((await alice.delete("/api/chat/messages")).body).toEqual({ ok: true });
    expect((await alice.get("/api/chats")).body.chats.map((c: { id: string }) => c.id)).toEqual([two]);
    expect(count(db, "SELECT count(*) AS n FROM messages WHERE conversation_id = ?", one)).toBe(0);
    expect((await alice.get("/api/chat/messages")).body.messages[0].content).toBe("two");
  });

  it("deleting a chat removes its messages and leaves the others", async () => {
    const { app, db } = makeApp(notFound());
    const alice = await signUp(app, "alice@example.com");
    const keep = (await alice.post("/api/chat").send({ question: "keep me" })).body.conversationId;
    const drop = (await alice.post("/api/chat").send({ question: "private question" })).body.conversationId;
    await alice.post("/api/chat").send({ question: "another private one", conversationId: drop });
    expect((await alice.delete(`/api/chats/${drop}`)).status).toBe(200);
    expect(count(db, "SELECT count(*) AS n FROM messages WHERE conversation_id = ? OR content LIKE '%private%'", drop)).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM conversations WHERE id = ?", drop)).toBe(0);
    expect((await alice.get(`/api/chats/${keep}/messages`)).body.messages).toHaveLength(2);
    expect((await alice.get(`/api/chats/${drop}/messages`)).status).toBe(404);
  });

  it("drops the answer when its chat is deleted while the model is answering", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const model = new FakeModel(quoteFirstMatch("thirty days written notice", "Thirty days."));
    const answer = model.answer.bind(model);
    model.answer = async (input) => {
      await gate;
      return answer(input);
    };
    const { app, db } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    await alice.post("/api/documents").attach("file", txt(CONTRACT), "contract.txt");
    const chat = (await alice.post("/api/chats")).body.chat.id;
    const asking = alice.post("/api/chat").send({ question: "termination notice", conversationId: chat }).then((r) => r);
    while (count(db, "SELECT count(*) AS n FROM messages WHERE conversation_id = ?", chat) === 0) await new Promise((r) => setTimeout(r, 5));
    expect((await alice.delete(`/api/chats/${chat}`)).status).toBe(200);
    release();
    const res = await asking;
    expect(res.status).toBe(404);
    expect(count(db, "SELECT count(*) AS n FROM messages")).toBe(0);
  });

  it("caps chats per user with chat_limit, for POST /chats and for a new chat from POST /chat", async () => {
    const { app } = makeApp(notFound(), undefined, { MAX_CHATS_PER_USER: "2" });
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const first = (await alice.post("/api/chats")).body.chat.id;
    await alice.post("/api/chat").send({ question: "second chat" });
    const full = await alice.post("/api/chats");
    expect(full.status).toBe(409);
    expect(full.body).toEqual({ error: expect.stringMatching(/2 saved chats/), code: "chat_limit" });
    const ask = await alice.post("/api/chat").send({ question: "third chat" });
    expect(ask.status).toBe(409);
    expect(ask.body.code).toBe("chat_limit");
    // Refused before the question was counted or a chat was made.
    expect((await alice.get("/api/usage")).body.usage.questionsToday.used).toBe(1);
    expect((await alice.get("/api/chats")).body.chats).toHaveLength(2);
    // An existing chat still takes questions, and another user has their own room.
    expect((await alice.post("/api/chat").send({ question: "still fine", conversationId: first })).status).toBe(200);
    expect((await bob.post("/api/chats")).status).toBe(201);
    await alice.delete(`/api/chats/${first}`);
    expect((await alice.post("/api/chats")).status).toBe(201);
  });

  it("redacts answers that quoted a deleted document in every chat", async () => {
    const model = new FakeModel(quoteFirstMatch("launch code is 4471", "It is 4471."));
    const { app, db } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const doc = (await alice.post("/api/documents").attach("file", txt("The launch code is 4471."), "secret.txt")).body.document.id;
    const one = (await alice.post("/api/chat").send({ question: "launch code" })).body.conversationId;
    const two = (await alice.post("/api/chat").send({ question: "the launch code please" })).body.conversationId;
    await alice.delete(`/api/documents/${doc}`);
    expect(count(db, "SELECT count(*) AS n FROM messages WHERE role = 'assistant' AND (content LIKE '%4471%' OR sources LIKE '%4471%')")).toBe(0);
    for (const id of [one, two]) {
      expect((await alice.get(`/api/chats/${id}/messages`)).body.messages[1]).toMatchObject({ status: "deleted", content: DELETED_ANSWER, sources: [] });
    }
  });

  it("deleting the account removes its chats", async () => {
    const { app, db } = makeApp(notFound());
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    await alice.post("/api/chats");
    await alice.post("/api/chat").send({ question: "hello" });
    await bob.post("/api/chat").send({ question: "bob's" });
    expect((await alice.delete("/api/auth/account")).status).toBe(200);
    expect(count(db, "SELECT count(*) AS n FROM conversations")).toBe(1);
    expect(count(db, "SELECT count(*) AS n FROM messages")).toBe(2);
    expect((await bob.get("/api/chats")).body.chats).toHaveLength(1);
  });
});

describe("database upgrade", () => {
  it("moves each user's single thread into one saved chat titled from the first question", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chats-migrate-"));
    try {
      const old = new DatabaseSync(path.join(dir, "app.db"));
      old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE messages (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL,
          content TEXT NOT NULL, status TEXT, sources TEXT NOT NULL DEFAULT '[]', doc_ids TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL);
        INSERT INTO users VALUES ('u1', 'a@example.com', 'x', '2026-01-01'), ('u2', 'b@example.com', 'x', '2026-01-01'), ('u3', 'c@example.com', 'x', '2026-01-01');
        INSERT INTO messages (id, user_id, role, content, status, created_at) VALUES
          ('m1', 'u1', 'user', '  What   is the notice period for ending the lease early and is there a fee?', NULL, '2026-01-02T10:00:00.000Z'),
          ('m2', 'u1', 'assistant', 'Thirty days.', 'answered', '2026-01-02T10:00:01.000Z'),
          ('m3', 'u1', 'user', 'And the fee?', NULL, '2026-01-03T09:00:00.000Z'),
          ('m4', 'u1', 'assistant', 'No fee.', 'answered', '2026-01-03T09:00:01.000Z'),
          ('m5', 'u2', 'user', 'Bob asks', NULL, '2026-01-04T00:00:00.000Z'),
          ('m6', 'u2', 'assistant', 'Not found.', 'not_found', '2026-01-04T00:00:01.000Z');`);
      old.close();

      const db = openDb(dir);
      const alice = listChats(db, "u1");
      expect(alice).toEqual([
        {
          id: expect.any(String),
          title: "What is the notice period for ending the lease early and is…",
          createdAt: "2026-01-02T10:00:00.000Z",
          updatedAt: "2026-01-03T09:00:01.000Z",
        },
      ]);
      expect(chatMessages(db, "u1", alice[0].id).map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4"]);
      const bob = listChats(db, "u2");
      expect(bob).toMatchObject([{ title: "Bob asks" }]);
      expect(chatMessages(db, "u2", bob[0].id).map((m) => m.id)).toEqual(["m5", "m6"]);
      // Each user's chat holds only their messages; a user with no messages gets no chat.
      expect(chatMessages(db, "u2", alice[0].id)).toEqual([]);
      expect(listChats(db, "u3")).toEqual([]);
      expect(count(db, "SELECT count(*) AS n FROM messages WHERE conversation_id IS NULL")).toBe(0);
      db.close();

      // A second open (every load of the hosted copy) changes nothing.
      const again = openDb(dir);
      expect(listChats(again, "u1")).toEqual(alice);
      expect(count(again, "SELECT count(*) AS n FROM conversations")).toBe(2);
      again.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("History with many chats", () => {
  // Seeds chats straight into the table, so the test isn't slowed by the write rate limit.
  function seed(db: DB, email: string, titles: string[]) {
    const userId = (db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: string }).id;
    const base = Date.parse("2026-12-01T00:00:00.000Z");
    titles.forEach((title, i) => {
      const at = new Date(base + i * 60_000).toISOString();
      db.prepare("INSERT INTO conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(`c${email[0]}${i}`, userId, title, at, at);
    });
  }

  it("pages 120 chats 50 at a time, newest first, with no repeats and no gaps", async () => {
    const { app, db } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    seed(db, "alice@example.com", Array.from({ length: 120 }, (_, i) => `Question ${i}`));

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = cursor ? `/api/chats?before=${encodeURIComponent(cursor)}` : "/api/chats";
      const res = await alice.get(url);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(120);
      seen.push(...res.body.chats.map((c: { title: string }) => c.title));
      cursor = res.body.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    expect(seen[0]).toBe("Question 119");
    expect(seen[119]).toBe("Question 0");
    expect((await alice.get("/api/chats?limit=10")).body.chats).toHaveLength(10);
  });

  it("searches titles on the server, case-insensitive, with % and _ taken literally", async () => {
    const { app, db } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    seed(db, "alice@example.com", ["Lease notice period", "Invoice address", "Notice for 100% refund", "under_score"]);
    const titles = async (q: string) => (await alice.get(`/api/chats?q=${encodeURIComponent(q)}`)).body;
    expect((await titles("NOTICE")).chats.map((c: { title: string }) => c.title)).toEqual(["Notice for 100% refund", "Lease notice period"]);
    expect((await titles("NOTICE")).total).toBe(2);
    expect((await titles("%")).chats.map((c: { title: string }) => c.title)).toEqual(["Notice for 100% refund"]);
    expect((await titles("_")).chats.map((c: { title: string }) => c.title)).toEqual(["under_score"]);
    expect(await titles("nothing like this")).toMatchObject({ chats: [], total: 0, nextCursor: null });
  });

  it("never lists or searches another user's chats, and rejects a bad page link", async () => {
    const { app, db } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    seed(db, "alice@example.com", ["Alice private lease"]);
    seed(db, "bob@example.com", ["Bob question"]);
    expect((await bob.get("/api/chats")).body.chats.map((c: { title: string }) => c.title)).toEqual(["Bob question"]);
    expect((await bob.get("/api/chats?q=Alice")).body).toMatchObject({ chats: [], total: 0 });
    expect((await alice.get("/api/chats?before=not-a-cursor")).status).toBe(400);
    expect((await alice.get("/api/chats?limit=1000")).status).toBe(400);
  });
});
