import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashPassword, insertUser, passwordProblem } from "../src/auth.js";
import { sanitizeFilename } from "../src/lib/filenames.js";
import { anon, client, CSRF, FakeModel, makeApp, PASSWORD, quoteFirstMatch, signUp } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");
type App = ReturnType<typeof makeApp>["app"];

/** The session token a response set, as "sid=<token>". */
function sessionCookie(res: request.Response): string {
  const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  const sid = cookies.find((c) => c.startsWith("sid="));
  if (!sid) throw new Error("no session cookie");
  return sid.split(";")[0];
}

const withCookie = (app: App, cookie: string) => ({
  get: (url: string) => request(app).get(url).set("Cookie", cookie),
  post: (url: string) => request(app).post(url).set(CSRF).set("Cookie", cookie),
});

describe("CSRF protection", () => {
  it("rejects state-changing requests without the app's header", async () => {
    const { app } = makeApp();
    const agent = await signUp(app, "a@example.com");
    const cookie = sessionCookie(await anon(app).post("/api/auth/login").send({ email: "a@example.com", password: PASSWORD }));
    const folderId = (await agent.post("/api/folders").send({ name: "Keep" })).body.folder.id as string;
    const docId = (await agent.post("/api/documents").attach("file", txt("Leave: 12 days."), "leave.txt")).body.document.id as string;
    const chatId = (await agent.post("/api/chats")).body.chat.id as string;
    const bare = request(app);
    for (const res of [
      await bare.post("/api/auth/signup").send({ email: "b@example.com", password: PASSWORD }),
      await bare.post("/api/auth/login").send({ email: "a@example.com", password: PASSWORD }),
      await bare.post("/api/chat").set("Cookie", cookie).send({ question: "hello" }),
      await bare.post("/api/documents").set("Cookie", cookie).attach("file", txt("x"), "x.txt"),
      await bare.delete("/api/chat/messages").set("Cookie", cookie),
      await bare.delete("/api/auth/account").set("Cookie", cookie),
      await bare.post("/api/auth/logout").set("Cookie", cookie),
      await bare.post("/api/folders").set("Cookie", cookie).send({ name: "Legal" }),
      await bare.patch(`/api/folders/${folderId}`).set("Cookie", cookie).send({ name: "Renamed" }),
      await bare.delete(`/api/folders/${folderId}`).set("Cookie", cookie),
      await bare.put(`/api/documents/${docId}/folder`).set("Cookie", cookie).send({ folderId }),
      await bare.post("/api/chat").set("Cookie", cookie).send({ question: "hello", folderId }),
      await bare.post("/api/chats").set("Cookie", cookie),
      await bare.patch(`/api/chats/${chatId}`).set("Cookie", cookie).send({ title: "Renamed" }),
      await bare.delete(`/api/chats/${chatId}`).set("Cookie", cookie),
      await bare.post("/api/chat").set("Cookie", cookie).send({ question: "hello", conversationId: chatId }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("csrf_failed");
    }
    // The account is still there and still signed in; reads need no header.
    expect((await bare.get("/api/auth/me").set("Cookie", cookie)).body.user.email).toBe("a@example.com");
    expect((await agent.get("/api/documents")).status).toBe(200);
    // Nothing the blocked folder requests asked for happened.
    const folders = (await agent.get("/api/folders")).body;
    expect(folders.folders.map((f: { name: string }) => f.name)).toEqual(["Keep"]);
    expect((await agent.get("/api/documents")).body.documents[0].folderId).toBeNull();
    expect((await agent.get("/api/chats")).body.chats).toMatchObject([{ id: chatId, title: "New chat" }]);
  });

  it("rejects cross-site requests by Sec-Fetch-Site or Origin, and accepts same-origin ones", async () => {
    const { app } = makeApp(undefined, undefined, { WEB_ORIGIN: "https://docs.example.com" });
    const signup = (headers: Record<string, string>, email: string) =>
      request(app).post("/api/auth/signup").set(CSRF).set(headers).send({ email, password: PASSWORD });
    expect((await signup({ "Sec-Fetch-Site": "cross-site" }, "a@example.com")).status).toBe(403);
    expect((await signup({ "Sec-Fetch-Site": "same-site" }, "a@example.com")).status).toBe(403);
    expect((await signup({ Origin: "https://evil.example" }, "a@example.com")).status).toBe(403);
    expect((await signup({ Origin: "null" }, "a@example.com")).status).toBe(403);
    expect((await signup({ "Sec-Fetch-Site": "same-origin", Origin: "https://docs.example.com" }, "a@example.com")).status).toBe(201);
    expect((await signup({ Origin: "https://docs.example.com" }, "b@example.com")).status).toBe(201);
    // Through the Next.js proxy the browser's host arrives as X-Forwarded-Host.
    expect((await signup({ Origin: "https://preview.example.net", "X-Forwarded-Host": "preview.example.net" }, "c@example.com")).status).toBe(201);
  });
});

describe("security headers", () => {
  it("sends a locked-down CSP and friends on every response, and HSTS in production", async () => {
    const { app } = makeApp();
    for (const res of [await request(app).get("/api/health"), await request(app).get("/api/nope"), await request(app).post("/api/chat")]) {
      expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
      expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["referrer-policy"]).toBe("no-referrer");
      expect(res.headers["x-powered-by"]).toBeUndefined();
      expect(res.headers["strict-transport-security"]).toBeUndefined();
    }
    const prod = makeApp(undefined, undefined, { NODE_ENV: "production" }).app;
    expect((await request(prod).get("/api/health")).headers["strict-transport-security"]).toMatch(/max-age=\d+/);
  });
});

describe("password rules", () => {
  it("refuses short, long, common and email-based passwords at sign-up", async () => {
    const { app } = makeApp(undefined, undefined, { SIGNUP_PER_IP_PER_HOUR: "100" });
    const cases: [string, RegExp][] = [
      ["nine char", /at least 10/],
      ["x".repeat(129) + "yz", /at most 128/],
      ["password123", /too common/],
      ["Qwertyuiop", /too common/],
      ["aaaaaaaaaaaa", /more than one or two/],
      ["jordan.lee-secret", /email address/],
    ];
    for (const [password, message] of cases) {
      const res = await anon(app).post("/api/auth/signup").send({ email: "jordan.lee@example.com", password });
      expect(res.status, password).toBe(400);
      expect(res.body.code, password).toBe("invalid_request");
      expect(res.body.error, password).toMatch(message);
      // The sign-up form shows the message under the field it names.
      expect(res.body.field, password).toBe("password");
    }
    const badEmail = await anon(app).post("/api/auth/signup").send({ email: "not-an-email", password: PASSWORD });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.field).toBe("email");
    expect((await anon(app).post("/api/auth/signup").send({ email: "jordan.lee@example.com", password: PASSWORD })).status).toBe(201);
    expect(passwordProblem("correct horse battery", "a@example.com")).toBeUndefined();
  });

  it("still signs in an older account whose password predates the rules", async () => {
    const { app, db } = makeApp();
    insertUser(db, "old@example.com", await hashPassword("short8ch"));
    expect((await anon(app).post("/api/auth/login").send({ email: "old@example.com", password: "short8ch" })).status).toBe(200);
  });
});

describe("sessions", () => {
  it("sets HttpOnly, SameSite=Lax cookies, Secure in production", async () => {
    const dev = makeApp().app;
    const devCookie = ([] as string[]).concat((await anon(dev).post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD })).headers["set-cookie"])[0];
    expect(devCookie).toMatch(/HttpOnly/);
    expect(devCookie).toMatch(/SameSite=Lax/);
    expect(devCookie).not.toMatch(/Secure/);
    const prod = makeApp(undefined, undefined, { NODE_ENV: "production" }).app;
    const prodCookie = ([] as string[]).concat((await anon(prod).post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD })).headers["set-cookie"])[0];
    expect(prodCookie).toMatch(/Secure/);
  });

  it("logout ends the session on the server, not just in the browser", async () => {
    const { app, db } = makeApp();
    const cookie = sessionCookie(await anon(app).post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD }));
    expect((await withCookie(app, cookie).get("/api/documents")).status).toBe(200);
    await withCookie(app, cookie).post("/api/auth/logout");
    expect((await withCookie(app, cookie).get("/api/documents")).status).toBe(401);
    expect((db.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n).toBe(0);
  });

  it("issues a new token on every sign-in and ends the one the browser had", async () => {
    const { app } = makeApp();
    const first = sessionCookie(await anon(app).post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD }));
    const second = sessionCookie(
      await request(app).post("/api/auth/login").set(CSRF).set("Cookie", first).send({ email: "a@example.com", password: PASSWORD }),
    );
    expect(second).not.toBe(first);
    expect((await withCookie(app, first).get("/api/documents")).status).toBe(401);
    expect((await withCookie(app, second).get("/api/documents")).status).toBe(200);
  });

  it("ends sessions at their absolute expiry and after the idle timeout", async () => {
    const { app, db } = makeApp(undefined, undefined, { SESSION_IDLE_HOURS: "1" });
    const a = sessionCookie(await anon(app).post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD }));
    const b = sessionCookie(await anon(app).post("/api/auth/login").send({ email: "a@example.com", password: PASSWORD }));
    expect((await withCookie(app, a).get("/api/documents")).status).toBe(200);
    expect((await withCookie(app, b).get("/api/documents")).status).toBe(200);

    const rows = db.prepare("SELECT token_hash FROM sessions ORDER BY created_at, rowid").all() as { token_hash: string }[];
    db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").run(Date.now() - 1000, rows[0].token_hash);
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").run(Date.now() - 61 * 60 * 1000, rows[1].token_hash);
    expect((await withCookie(app, a).get("/api/documents")).status).toBe(401);
    expect((await withCookie(app, b).get("/api/documents")).status).toBe(401);
  });

  it("keeps an active session alive by updating when it was last used", async () => {
    const { app, db } = makeApp(undefined, undefined, { SESSION_IDLE_HOURS: "1" });
    const a = sessionCookie(await anon(app).post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD }));
    db.prepare("UPDATE sessions SET last_seen_at = ?").run(Date.now() - 59 * 60 * 1000);
    expect((await withCookie(app, a).get("/api/documents")).status).toBe(200);
    const seen = (db.prepare("SELECT last_seen_at AS t FROM sessions").get() as { t: number }).t;
    expect(Date.now() - seen).toBeLessThan(5000);
  });

  it("keeps at most MAX_SESSIONS_PER_USER sessions, ending the oldest", async () => {
    const { app } = makeApp(undefined, undefined, { MAX_SESSIONS_PER_USER: "2" });
    const cookies = [sessionCookie(await anon(app).post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD }))];
    for (let i = 0; i < 2; i++) cookies.push(sessionCookie(await anon(app).post("/api/auth/login").send({ email: "a@example.com", password: PASSWORD })));
    const statuses = await Promise.all(cookies.map(async (c) => (await withCookie(app, c).get("/api/documents")).status));
    expect(statuses).toEqual([401, 200, 200]);
  });
});

describe("input validation", () => {
  it("rejects malformed bodies, params and query strings with 400 before doing anything", async () => {
    const model = new FakeModel(() => {
      throw new Error("must not be called");
    });
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    const bad = [
      await agent.post("/api/chat").send({ question: 42 }),
      await agent.post("/api/chat").send({ question: "hi", documentIds: ["not-a-uuid"] }),
      await agent.post("/api/chat").send({ question: "hi", admin: true }),
      await agent.post("/api/chat").send({ question: "hi", documentIds: "all" }),
      await agent.delete("/api/documents/not-a-uuid"),
      await agent.post("/api/documents/../../etc/versions").attach("file", txt("x"), "x.txt"),
      await agent.get("/api/documents?userId=someone-else"),
      await agent.get("/api/chat/messages?limit=1000000"),
      await agent.post("/api/auth/logout").send({ everywhere: true }),
      await agent.post("/api/documents").field("userId", "someone-else").attach("file", txt("x"), "x.txt"),
      await anon(app).post("/api/auth/signup").send({ email: "b@example.com", password: PASSWORD, role: "admin" }),
      await anon(app).post("/api/auth/signup").send({ email: "not-an-email", password: PASSWORD }),
      await anon(app).post("/api/auth/login").send({ email: ["a@example.com"], password: PASSWORD }),
      await anon(app).post("/api/auth/login").send({ email: "a@example.com", password: "x".repeat(300) }),
      await agent.post("/api/chat").send({ question: "hi", folderId: "not-a-uuid" }),
      await agent.post("/api/chat").send({ question: "hi", folderId: 7 }),
      await agent.post("/api/folders").send({ name: "Legal", userId: "someone-else" }),
      await agent.post("/api/folders").send({ name: ["Legal"] }),
      await agent.get("/api/folders?userId=someone-else"),
      await agent.patch("/api/folders/00000000-0000-4000-8000-000000000000").send({ name: "x", owner: "me" }),
      await agent.put("/api/documents/00000000-0000-4000-8000-000000000000/folder").send({ folderId: null, extra: 1 }),
    ];
    for (const [i, res] of bad.entries()) {
      expect([400, 404], `request ${i}`).toContain(res.status);
      if (res.status === 400) expect(res.body.code).toBe("invalid_request");
    }
    expect(bad.filter((r) => r.status === 400).length).toBeGreaterThanOrEqual(bad.length - 1);
    expect((await agent.get("/api/documents")).body.documents).toHaveLength(0);
    expect((await agent.get("/api/folders")).body.folders).toHaveLength(0);
    expect(model.calls).toHaveLength(0);
  });
});

describe("file names", () => {
  it("strips paths, control and direction characters, and caps the length", () => {
    expect(sanitizeFilename("../../etc/passwd.txt")).toBe("passwd.txt");
    expect(sanitizeFilename("C:\\Users\\me\\evil.txt")).toBe("evil.txt");
    expect(sanitizeFilename("invoice\u202Etxt.exe.pdf")).toBe("invoicetxt.exe.pdf");
    expect(sanitizeFilename('report <final>: "v2"?.md')).toBe("report _final__ _v2__.md");
    expect(sanitizeFilename("a\u0000b\nc.csv")).toBe("abc.csv");
    expect(sanitizeFilename("...hidden.txt")).toBe("hidden.txt");
    expect(sanitizeFilename(".txt")).toBe("txt");
    expect(sanitizeFilename("")).toBe("untitled");
    const long = sanitizeFilename(`${"नीति".repeat(100)}.pdf`);
    expect([...long].length).toBeLessThanOrEqual(120);
    expect(long.endsWith(".pdf")).toBe(true);
  });

  it("stores the sanitised name for uploads", async () => {
    const { app } = makeApp();
    const agent = await signUp(app, "a@example.com");
    const res = await agent.post("/api/documents").attach("file", txt("Leave: 12 days."), `..\\..\\${"x".repeat(300)}\u202E.txt`);
    expect(res.status).toBe(201);
    expect(res.body.document.name).not.toMatch(/[\\/\u202E]/);
    expect([...res.body.document.name].length).toBeLessThanOrEqual(120);
    expect(res.body.document.name.endsWith(".txt")).toBe(true);
  });
});

describe("logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("never contain document text, questions, passwords or session tokens", async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
    vi.spyOn(console, "error").mockImplementation(capture);
    vi.spyOn(console, "warn").mockImplementation(capture);
    vi.spyOn(console, "log").mockImplementation(capture);
    const model = new FakeModel(() => {
      throw new Error("upstream exploded");
    });
    const { app } = makeApp(model);
    const res = await anon(app).post("/api/auth/signup").send({ email: "a@example.com", password: "secret horse battery" });
    const token = sessionCookie(res).slice(4);
    const agent = client(app);
    await agent.post("/api/auth/login").send({ email: "a@example.com", password: "wrong horse battery" });
    await agent.post("/api/auth/login").send({ email: "a@example.com", password: "secret horse battery" });
    await agent.post("/api/documents").attach("file", txt("The vault combination is 7-31-44 for the vault."), "vault.txt");
    await agent.post("/api/chat").send({ question: "What is the vault combination?" });

    expect(lines.some((l) => l.includes("upstream exploded"))).toBe(true);
    for (const secret of ["7-31-44", "vault combination", "secret horse battery", "wrong horse battery", token]) {
      expect(lines.join("\n")).not.toContain(secret);
    }
  });
});

describe("isolation between users, route by route", () => {
  it("never lets one user read, change or spend another user's data", async () => {
    const model = new FakeModel(quoteFirstMatch("launch code is 4471", "It is 4471."));
    const { app, db } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const doc = (await alice.post("/api/documents").attach("file", txt("The launch code is 4471."), "secret.txt")).body.document;
    await alice.post("/api/chat").send({ question: "What is the launch code?" });
    // The document overview is written in the background and settles its credits when it
    // finishes, so wait until Alice's usage stops changing (a fixed 20 ms wait was flaky under load).
    let aliceUsage = (await alice.get("/api/usage")).body.usage;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const next = (await alice.get("/api/usage")).body.usage;
      if (JSON.stringify(next) === JSON.stringify(aliceUsage) && i >= 2) break;
      aliceUsage = next;
    }
    const aliceFolder = (await alice.post("/api/folders").send({ name: "Secrets" })).body.folder.id as string;
    await alice.put(`/api/documents/${doc.id}/folder`).send({ folderId: aliceFolder });
    const bobDoc = (await bob.post("/api/documents").attach("file", txt("Bob's grocery list: apples."), "groceries.txt")).body.document;
    const bobFolder = (await bob.post("/api/folders").send({ name: "Groceries" })).body.folder.id as string;
    const aliceFoldersBefore = (await alice.get("/api/folders")).body;

    // GET /auth/me and GET /usage describe the caller only.
    expect((await bob.get("/api/auth/me")).body.user.email).toBe("bob@example.com");
    const bobUsage = (await bob.get("/api/usage")).body.usage;
    expect(bobUsage.documents.used).toBe(1);
    expect(bobUsage.questionsToday.used).toBe(0);
    // GET /documents, GET /chat/messages.
    expect(JSON.stringify((await bob.get("/api/documents")).body)).not.toContain("secret.txt");
    expect((await bob.get("/api/chat/messages")).body.messages).toHaveLength(0);
    // POST /documents/:id/versions and DELETE /documents/:id on Alice's id.
    expect((await bob.post(`/api/documents/${doc.id}/versions`).attach("file", txt("hijack"), "secret.txt")).status).toBe(404);
    expect((await bob.delete(`/api/documents/${doc.id}`)).status).toBe(404);
    // POST /chat scoped to Alice's document finds nothing of hers.
    const ask = await bob.post("/api/chat").send({ question: "What is the launch code?", documentIds: [doc.id] });
    expect(JSON.stringify(ask.body)).not.toContain("4471");
    // Folder routes: Bob can't see, rename, delete, fill, empty or ask Alice's folder.
    expect(JSON.stringify((await bob.get("/api/folders")).body)).not.toContain("Secrets");
    expect((await bob.patch(`/api/folders/${aliceFolder}`).send({ name: "Mine" })).status).toBe(404);
    expect((await bob.delete(`/api/folders/${aliceFolder}`)).status).toBe(404);
    expect((await bob.put(`/api/documents/${bobDoc.id}/folder`).send({ folderId: aliceFolder })).status).toBe(404);
    expect((await bob.put(`/api/documents/${doc.id}/folder`).send({ folderId: bobFolder })).status).toBe(404);
    expect((await bob.put(`/api/documents/${doc.id}/folder`).send({ folderId: null })).status).toBe(404);
    expect((await bob.get(`/api/documents/${doc.id}/folder-suggestion`)).status).toBe(404);
    const folderAsk = await bob.post("/api/chat").send({ question: "What is the launch code?", folderId: aliceFolder });
    expect(folderAsk.status).toBe(404);
    expect(JSON.stringify(folderAsk.body)).not.toContain("4471");
    // DELETE /chat/messages, POST /auth/logout and DELETE /auth/account act on Bob only.
    await bob.delete("/api/chat/messages");
    await bob.post("/api/auth/logout");
    const bob2 = await (async () => {
      const c = client(app);
      await c.post("/api/auth/login").send({ email: "bob@example.com", password: PASSWORD });
      return c;
    })();
    expect((await bob2.delete("/api/auth/account")).status).toBe(200);

    // Alice's document, chat, credits and session are untouched.
    const docs = (await alice.get("/api/documents")).body.documents;
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ id: doc.id, currentVersion: 1, folderId: aliceFolder });
    expect((await alice.get("/api/folders")).body).toEqual(aliceFoldersBefore);
    expect((await alice.get("/api/chat/messages")).body.messages).toHaveLength(2);
    expect((await alice.get("/api/usage")).body.usage).toEqual(aliceUsage);
    expect((db.prepare("SELECT count(*) AS n FROM chunks WHERE text LIKE '%4471%'").get() as { n: number }).n).toBe(1);
    for (const call of model.calls) expect(call.sources.every((s) => s.documentName === "secret.txt")).toBe(true);

    // Every protected route refuses a request with no session.
    const nobody = anon(app);
    for (const res of [
      await nobody.get("/api/documents"),
      await nobody.get("/api/usage"),
      await nobody.get("/api/chat/messages"),
      await nobody.delete("/api/chat/messages"),
      await nobody.post("/api/chat").send({ question: "launch code" }),
      await nobody.post("/api/documents").attach("file", txt("x"), "x.txt"),
      await nobody.post(`/api/documents/${doc.id}/versions`).attach("file", txt("x"), "x.txt"),
      await nobody.delete(`/api/documents/${doc.id}`),
      await nobody.delete("/api/auth/account"),
      await nobody.get("/api/folders"),
      await nobody.post("/api/folders").send({ name: "x" }),
      await nobody.patch(`/api/folders/${aliceFolder}`).send({ name: "x" }),
      await nobody.delete(`/api/folders/${aliceFolder}`),
      await nobody.put(`/api/documents/${doc.id}/folder`).send({ folderId: null }),
      await nobody.get(`/api/documents/${doc.id}/folder-suggestion`),
      await nobody.post("/api/chat").send({ question: "launch code", folderId: aliceFolder }),
    ]) {
      expect(res.status).toBe(401);
    }
  });
});
