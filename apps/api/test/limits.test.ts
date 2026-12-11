import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { loadLimits } from "../src/config.js";
import { openDb, type DB } from "../src/db.js";
import { PRUNED_ANSWER } from "../src/documents.js";
import { checkFileType, ExtractionError } from "../src/extract/index.js";
import { accountKey, lockedFor, recordFailure } from "../src/lib/loginGuard.js";
import { hit } from "../src/lib/rateLimit.js";
import { ClaudeModel, ModelTimeoutError } from "../src/model.js";
import { MESSAGES } from "../src/rag.js";
import { countQuestion, questionsToday } from "../src/usage.js";
import { makeTablePdf } from "./fixtures.js";
import { anon, FakeModel, makeApp, PASSWORD, quoteFirstMatch, signUp, SlowEmbedder } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");
const count = (db: DB, sql: string, ...params: string[]) => (db.prepare(sql).get(...params) as { n: number }).n;
const notFound = () => new FakeModel(() => ({ status: "not_found", answer: "", citations: [] }));

/** Every 429 says when to come back, in the header and the body. */
function expectRetryAfter(res: request.Response, code: string) {
  expect(res.status).toBe(429);
  expect(res.body.code).toBe(code);
  const header = Number(res.headers["retry-after"]);
  expect(header).toBeGreaterThan(0);
  expect(res.body.retryAfterSeconds).toBe(header);
  expect(res.body.error).toMatch(/(try|ask) again in/i);
}

describe("document count limit", () => {
  it("stops new documents at the cap, still allows new versions, and counts each user separately", async () => {
    const { app } = makeApp(undefined, undefined, { MAX_DOCUMENTS_PER_USER: "3" });
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    for (const n of [1, 2, 3]) expect((await alice.post("/api/documents").attach("file", txt(`Note ${n}.`), `note-${n}.txt`)).status).toBe(201);

    const fourth = await alice.post("/api/documents").attach("file", txt("Note 4."), "note-4.txt");
    expect(fourth.status).toBe(403);
    expect(fourth.body.code).toBe("document_limit");
    expect((await alice.get("/api/documents")).body.documents).toHaveLength(3);

    // A new version of an existing document doesn't add a document.
    expect((await alice.post("/api/documents").attach("file", txt("Note 1, revised."), "note-1.txt")).status).toBe(200);

    expect((await alice.get("/api/usage")).body.usage.documents).toEqual({ used: 3, limit: 3 });
    expect((await bob.get("/api/usage")).body.usage.documents).toEqual({ used: 0, limit: 3 });
    expect((await bob.post("/api/documents").attach("file", txt("Bob's note."), "bob.txt")).status).toBe(201);
  });
});

describe("storage quota", () => {
  it("counts the current file of each document and frees space when a version is replaced", async () => {
    // 0.0002 MB is about 210 bytes, so a few short files fill it.
    const { app } = makeApp(undefined, undefined, { MAX_STORAGE_MB_PER_USER: "0.0002" });
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const big = "a".repeat(150);
    expect((await alice.post("/api/documents").attach("file", txt(big), "one.txt")).status).toBe(201);

    const over = await alice.post("/api/documents").attach("file", txt("b".repeat(100)), "two.txt");
    expect(over.status).toBe(403);
    expect(over.body.code).toBe("storage_quota");

    // Replacing the 150-byte file with a 180-byte one needs only 30 more bytes.
    expect((await alice.post("/api/documents").attach("file", txt("c".repeat(180)), "one.txt")).status).toBe(200);
    expect((await alice.get("/api/usage")).body.usage.storageBytes.used).toBe(180);

    expect((await bob.post("/api/documents").attach("file", txt("d".repeat(200)), "bob.txt")).status).toBe(201);
  });
});

describe("file size and type", () => {
  it("rejects a file over the per-file size cap with a clear message", async () => {
    const { app } = makeApp(undefined, undefined, { MAX_UPLOAD_MB: "0.001" });
    const agent = await signUp(app, "a@example.com");
    const res = await agent.post("/api/documents").attach("file", txt("x".repeat(2000)), "big.txt");
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("file_too_large");
    expect(res.body.error).toMatch(/larger than/);
  });

  it("checks the bytes, not the name", async () => {
    const { app } = makeApp();
    const agent = await signUp(app, "a@example.com");
    const zipWithoutWord = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), txt("xl/workbook.xml")]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    const cases: [Buffer, string][] = [
      [txt("This is plain text, not a PDF."), "contract.pdf"],
      [zipWithoutWord, "report.docx"],
      [png, "notes.txt"],
      [Buffer.from("text\u0000with a NUL byte", "utf8"), "data.csv"],
      [await makeTablePdf(), "renamed.md"],
      [txt("#!/bin/sh"), "script.sh"],
    ];
    for (const [data, name] of cases) {
      const res = await agent.post("/api/documents").attach("file", data, name);
      expect(res.status, name).toBe(422);
      expect(res.body.code, name).toBe("file_type");
    }
    expect((await agent.post("/api/documents").attach("file", await makeTablePdf(), "real.pdf")).status).toBe(201);
    expect((await agent.get("/api/documents")).body.documents).toHaveLength(1);
  });

  it("accepts a .docx only when the zip holds a Word document", () => {
    const docxLike = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), txt("....word/document.xml....")]);
    expect(() => checkFileType("a.docx", docxLike)).not.toThrow();
    expect(() => checkFileType("a.docx", txt("PK but not a zip"))).toThrow(ExtractionError);
    expect(() => checkFileType("a.pdf", Buffer.concat([txt("\n\n"), txt("%PDF-1.7")]))).not.toThrow();
  });

  it("refuses PDFs over the page cap", async () => {
    const { app } = makeApp(undefined, undefined, { MAX_PDF_PAGES: "1" });
    const agent = await signUp(app, "a@example.com");
    const res = await agent.post("/api/documents").attach("file", await makeTablePdf(), "two-pages.pdf");
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("too_many_pages");
  });
});

describe("versions kept per document", () => {
  it("deletes versions past the limit with every answer that quoted them", async () => {
    const model = new FakeModel(({ sources }) => {
      const hit = sources.find((s) => /Fee code/.test(s.text));
      if (!hit) return { status: "not_found", answer: "", citations: [] };
      const quote = /Fee code \w+/.exec(hit.text)![0];
      return { status: "answered", answer: `${quote}. [${hit.label}]`, citations: [{ source: hit.label, quote }] };
    });
    const { app, db } = makeApp(model, undefined, { MAX_VERSIONS_PER_DOCUMENT: "2" });
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    for (const v of ["ALPHA", "BRAVO", "CHARLIE"]) await bob.post("/api/documents").attach("file", txt(`Fee code ${v}.`), "fees.txt");

    const v1 = await alice.post("/api/documents").attach("file", txt("Fee code ALPHA."), "fees.txt");
    const docId = v1.body.document.id;
    const firstAsk = (await alice.post("/api/chat").send({ question: "fee code" })).body;
    expect(firstAsk.messages[1].content).toContain("ALPHA");
    const conversationId = firstAsk.conversationId;
    await alice.post("/api/documents").attach("file", txt("Fee code BRAVO."), "fees.txt");
    expect((await alice.post("/api/chat").send({ question: "fee code", conversationId })).body.messages[1].content).toContain("BRAVO");
    const v3 = await alice.post("/api/documents").attach("file", txt("Fee code CHARLIE."), "fees.txt");
    expect(v3.body.document.history.map((h: { version: number }) => h.version)).toEqual([3, 2]);

    // Version 1 is gone, and so is the answer that quoted it. The answer from v2 stays, marked as older.
    const aliceId = (await alice.get("/api/auth/me")).body.user.id;
    expect(count(db, "SELECT count(*) AS n FROM document_versions WHERE document_id = ? AND version = 1", docId)).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM messages WHERE user_id = ? AND (content LIKE '%ALPHA%' OR sources LIKE '%ALPHA%')", aliceId)).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM chunks WHERE user_id = ? AND text LIKE '%ALPHA%'", aliceId)).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM chunks_fts WHERE user_id = ? AND text LIKE '%ALPHA%'", aliceId)).toBe(0);
    const history = (await alice.get("/api/chat/messages")).body.messages;
    expect(history[1]).toMatchObject({ status: "deleted", content: PRUNED_ANSWER, sources: [] });
    expect(history[3].sources[0]).toMatchObject({ version: 2, outdated: true });

    // Bob's own versions of a file with the same name follow their own count.
    const bobDoc = (await bob.get("/api/documents")).body.documents[0];
    expect(bobDoc.history.map((h: { version: number }) => h.version)).toEqual([3, 2]);
    expect(count(db, "SELECT count(*) AS n FROM document_versions WHERE document_id = ?", bobDoc.id)).toBe(2);
  });
});

describe("idempotent uploads", () => {
  it("returns the existing document for a file the user already has, under any name", async () => {
    const { app } = makeApp();
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const first = await alice.post("/api/documents").attach("file", txt("Leave: 12 days."), "leave.txt");
    const again = await alice.post("/api/documents").attach("file", txt("Leave: 12 days."), "leave (1).txt");
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ duplicate: true, document: { id: first.body.document.id, name: "leave.txt", currentVersion: 1 } });
    expect((await alice.get("/api/documents")).body.documents).toHaveLength(1);

    // An explicit replace with the same file adds no version; a different file does.
    const sameReplace = await alice.post(`/api/documents/${first.body.document.id}/versions`).attach("file", txt("Leave: 12 days."), "leave.txt");
    expect(sameReplace.body).toMatchObject({ duplicate: true, document: { currentVersion: 1 } });
    const realReplace = await alice.post(`/api/documents/${first.body.document.id}/versions`).attach("file", txt("Leave: 15 days."), "leave.txt");
    expect(realReplace.body).toMatchObject({ duplicate: false, replaced: true, document: { currentVersion: 2 } });

    // Another user with the same file gets a document of their own.
    const bobUp = await bob.post("/api/documents").attach("file", txt("Leave: 12 days."), "leave.txt");
    expect(bobUp.status).toBe(201);
    expect(bobUp.body.document.id).not.toBe(first.body.document.id);
  });

  it("two identical uploads at once make one document", async () => {
    const { app } = makeApp(undefined, new SlowEmbedder());
    const agent = await signUp(app, "a@example.com");
    const results = await Promise.all([
      agent.post("/api/documents").attach("file", txt("Same bytes."), "a.txt"),
      agent.post("/api/documents").attach("file", txt("Same bytes."), "b.txt"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect((await agent.get("/api/documents")).body.documents).toHaveLength(1);
  });
});

describe("rate limits", () => {
  it("limits questions per user and per IP with 429 and Retry-After", async () => {
    const { app } = makeApp(notFound(), undefined, { QUESTIONS_PER_MINUTE: "2", QUESTIONS_PER_IP_PER_MINUTE: "4" });
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    for (let i = 0; i < 2; i++) expect((await alice.post("/api/chat").send({ question: `q${i}` })).status).toBe(200);
    expectRetryAfter(await alice.post("/api/chat").send({ question: "one more" }), "rate_limited");

    // Bob has his own per-user count, but shares the IP count with Alice (same test client address).
    expect((await bob.post("/api/chat").send({ question: "hello" })).status).toBe(200);
    expectRetryAfter(await bob.post("/api/chat").send({ question: "hello again" }), "rate_limited");
  });

  it("limits uploads per user", async () => {
    const { app } = makeApp(undefined, undefined, { UPLOADS_PER_MINUTE: "2" });
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    for (const n of [1, 2]) expect((await alice.post("/api/documents").attach("file", txt(`n${n}`), `n${n}.txt`)).status).toBe(201);
    expectRetryAfter(await alice.post("/api/documents").attach("file", txt("n3"), "n3.txt"), "rate_limited");
    expect((await bob.post("/api/documents").attach("file", txt("b1"), "b1.txt")).status).toBe(201);
  });

  it("limits sign-ups and sign-in attempts per IP", async () => {
    const { app } = makeApp(undefined, undefined, { SIGNUP_PER_IP_PER_HOUR: "2", LOGIN_PER_IP_PER_MINUTE: "2" });
    await signUp(app, "a@example.com");
    await signUp(app, "b@example.com");
    expectRetryAfter(await anon(app).post("/api/auth/signup").send({ email: "c@example.com", password: PASSWORD }), "rate_limited");

    for (let i = 0; i < 2; i++) expect((await anon(app).post("/api/auth/login").send({ email: "a@example.com", password: PASSWORD })).status).toBe(200);
    expectRetryAfter(await anon(app).post("/api/auth/login").send({ email: "a@example.com", password: PASSWORD }), "rate_limited");
  });

  it("starts a fresh window once the old one ends", () => {
    const db = openDb(":memory:");
    expect(hit(db, "t:user:1", 60_000, 1, 0).allowed).toBe(true);
    expect(hit(db, "t:user:1", 60_000, 1, 1_000)).toMatchObject({ allowed: false, retryAfterSeconds: 59 });
    expect(hit(db, "t:user:2", 60_000, 1, 1_000).allowed).toBe(true);
    expect(hit(db, "t:user:1", 60_000, 1, 60_000).allowed).toBe(true);
  });
});

describe("sign-in lockout", () => {
  it("locks an account after repeated failures, even for the right password, without touching other accounts", async () => {
    const { app } = makeApp(undefined, undefined, { LOGIN_LOCKOUT_AFTER: "3" });
    await signUp(app, "alice@example.com");
    await signUp(app, "bob@example.com");
    const login = (email: string, password: string) => anon(app).post("/api/auth/login").send({ email, password });

    expect((await login("alice@example.com", "wrong password 1")).status).toBe(401);
    expect((await login("alice@example.com", "wrong password 2")).status).toBe(401);
    const third = await login("alice@example.com", "wrong password 3");
    expectRetryAfter(third, "login_locked");
    expect(Number(third.headers["retry-after"])).toBe(30);
    expect(third.body.error).toMatch(/Too many failed sign-in attempts/);

    expectRetryAfter(await login("alice@example.com", PASSWORD), "login_locked");
    expect((await login("bob@example.com", PASSWORD)).status).toBe(200);
  });

  it("a successful sign-in clears the account's failures", async () => {
    const { app } = makeApp(undefined, undefined, { LOGIN_LOCKOUT_AFTER: "3" });
    await signUp(app, "alice@example.com");
    const login = (password: string) => anon(app).post("/api/auth/login").send({ email: "alice@example.com", password });
    await login("wrong 1 wrong");
    await login("wrong 2 wrong");
    expect((await login(PASSWORD)).status).toBe(200);
    expect((await login("wrong 3 wrong")).status).toBe(401);
    expect((await login("wrong 4 wrong")).status).toBe(401);
  });

  it("locks an IP that fails across many accounts", async () => {
    const { app } = makeApp(undefined, undefined, { LOGIN_LOCKOUT_AFTER: "10", LOGIN_IP_LOCKOUT_AFTER: "3" });
    await signUp(app, "alice@example.com");
    for (const n of [1, 2]) expect((await anon(app).post("/api/auth/login").send({ email: `nobody${n}@example.com`, password: "guess guess" })).status).toBe(401);
    expectRetryAfter(await anon(app).post("/api/auth/login").send({ email: "nobody3@example.com", password: "guess guess" }), "login_locked");
    expectRetryAfter(await anon(app).post("/api/auth/login").send({ email: "alice@example.com", password: PASSWORD }), "login_locked");
  });

  it("doubles the lock with each further failure up to the maximum", () => {
    const db = openDb(":memory:");
    const limits = loadLimits({ LOGIN_LOCKOUT_BASE_SECONDS: "30", LOGIN_LOCKOUT_MAX_MINUTES: "2" });
    const key = accountKey("a@example.com");
    const t = 1_000_000;
    expect(recordFailure(db, key, 3, limits, t)).toBe(0);
    expect(recordFailure(db, key, 3, limits, t + 1)).toBe(0);
    expect(recordFailure(db, key, 3, limits, t + 2)).toBe(30);
    expect(recordFailure(db, key, 3, limits, t + 3)).toBe(60);
    expect(recordFailure(db, key, 3, limits, t + 4)).toBe(120);
    expect(recordFailure(db, key, 3, limits, t + 5)).toBe(120);
    expect(lockedFor(db, [key], t + 5 + 119_000)).toBeGreaterThan(0);
    expect(lockedFor(db, [key], t + 5 + 120_000)).toBe(0);
    // An hour after the last failure, the count starts over.
    expect(recordFailure(db, key, 3, limits, t + 5 + 60 * 60 * 1000)).toBe(0);
  });
});

describe("daily question cap", () => {
  it("stops questions at the cap until midnight UTC, per user, and clearing the chat doesn't reset it", async () => {
    const { app } = makeApp(notFound(), undefined, { QUESTIONS_PER_DAY: "2" });
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const { conversationId } = (await alice.post("/api/chat").send({ question: "one" })).body;
    const second = await alice.post("/api/chat").send({ question: "two", conversationId });
    expect(second.body.usage.questionsToday).toMatchObject({ used: 2, limit: 2 });
    await alice.delete("/api/chat/messages");
    const third = await alice.post("/api/chat").send({ question: "three" });
    expectRetryAfter(third, "daily_question_limit");
    expect(Number(third.headers["retry-after"])).toBeLessThanOrEqual(24 * 60 * 60);
    expect((await alice.get("/api/chat/messages")).body.messages).toHaveLength(0);

    expect((await bob.post("/api/chat").send({ question: "hello" })).status).toBe(200);
    expect((await bob.get("/api/usage")).body.usage.questionsToday.used).toBe(1);
  });

  it("starts a new count each UTC day", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES ('u1', 'u@example.com', 'x', 'now')").run();
    const day1 = Date.UTC(2026, 11, 10, 23, 0);
    countQuestion(db, "u1", 1, day1);
    expect(() => countQuestion(db, "u1", 1, day1 + 1000)).toThrow(/daily limit/);
    expect(() => countQuestion(db, "u1", 1, Date.UTC(2026, 11, 11, 0, 1))).not.toThrow();
    expect(questionsToday(db, "u1", Date.UTC(2026, 11, 11, 0, 2))).toBe(1);
  });
});

describe("request size and question length", () => {
  it("rejects a question over the length limit without counting it", async () => {
    const { app } = makeApp(notFound(), undefined, { MAX_QUESTION_CHARS: "50" });
    const agent = await signUp(app, "a@example.com");
    const res = await agent.post("/api/chat").send({ question: "x".repeat(51) });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("question_too_long");
    expect(res.body.error).toMatch(/up to 50 characters/);
    expect((await agent.get("/api/usage")).body.usage.questionsToday.used).toBe(0);
  });

  it("rejects JSON bodies over the size limit", async () => {
    const { app } = makeApp(notFound(), undefined, { JSON_BODY_LIMIT_KB: "1" });
    const agent = await signUp(app, "a@example.com");
    const res = await agent.post("/api/chat").send({ question: "hi", padding: "x".repeat(4000) });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("body_too_large");
  });
});

describe("model timeout", () => {
  it("shows a friendly message and the closest passages when the model is too slow", async () => {
    const model = new FakeModel(() => {
      throw new ModelTimeoutError("too slow");
    });
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    await agent.post("/api/documents").attach("file", txt("Office hours are 9 to 5."), "hours.txt");
    const answer = (await agent.post("/api/chat").send({ question: "office hours" })).body.messages[1];
    expect(answer).toMatchObject({ status: "unverified", content: MESSAGES.timeout });
    expect(answer.sources[0].kind).toBe("related");
  });

  it("stops a Claude call that runs past the timeout, retries included", async () => {
    // A local server that never answers stands in for a stuck API call.
    const server = http.createServer(() => {});
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const model = new ClaudeModel("test-key", "claude-opus-5-5", "medium", baseURL, { timeoutMs: 300 });
      const started = Date.now();
      await expect(
        model.answer({ question: "q", history: [], sources: [{ label: "S1", documentName: "d", version: 1, pages: "1", text: "t" }] }),
      ).rejects.toBeInstanceOf(ModelTimeoutError);
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe("usage", () => {
  it("reports each user's own usage and is gone with the account", async () => {
    const { app, db } = makeApp(notFound());
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    await alice.post("/api/documents").attach("file", txt("12345"), "a.txt");
    await alice.post("/api/documents").attach("file", txt("1234567890"), "b.txt");
    await alice.post("/api/chat").send({ question: "hello" });

    const usage = (await alice.get("/api/usage")).body.usage;
    expect(usage).toMatchObject({ documents: { used: 2, limit: 100 }, storageBytes: { used: 15 }, questionsToday: { used: 1, limit: 200 } });
    expect((await alice.get("/api/auth/me")).body.usage.documents.used).toBe(2);
    expect((await bob.get("/api/usage")).body.usage).toMatchObject({ documents: { used: 0 }, storageBytes: { used: 0 }, questionsToday: { used: 0 } });
    expect((await anon(app).get("/api/usage")).status).toBe(401);

    const aliceId = (await alice.get("/api/auth/me")).body.user.id;
    await alice.delete("/api/auth/account");
    expect(count(db, "SELECT count(*) AS n FROM daily_usage WHERE user_id = ?", aliceId)).toBe(0);
    expect(count(db, "SELECT count(*) AS n FROM rate_limits WHERE key LIKE '%' || ?", aliceId)).toBe(0);
  });
});
