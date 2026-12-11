import { describe, expect, it } from "vitest";
import { loadCreditSettings } from "../src/config.js";
import { openDb, type DB } from "../src/db.js";
import { creditStatus, currentPeriod, grantCredits, setAllowance, settle, tryReserve } from "../src/lib/credits.js";
import { ModelTimeoutError } from "../src/model.js";
import { FakeModel, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");
const NOTICE = "Either party may terminate this agreement with thirty days written notice.";
const answers = () => new FakeModel(quoteFirstMatch("thirty days written notice", "Thirty days."));
const balance = (db: DB, userId: string) => (db.prepare("SELECT balance AS n FROM credits WHERE user_id = ?").get(userId) as { n: number } | undefined)?.n;

function seedUser(db: DB, id: string, email: string) {
  db.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, 'x', 'now')").run(id, email);
  return { id, email };
}

/** One user with the notice clause uploaded. Settings come from env, like in production. */
async function setup(env: Record<string, string>, model = answers()) {
  const { app, db } = makeApp(model, undefined, { QUESTIONS_PER_MINUTE: "100", QUESTIONS_PER_IP_PER_MINUTE: "100", ...env });
  const alice = await signUp(app, "alice@example.com");
  const bob = await signUp(app, "bob@example.com");
  await alice.post("/api/documents").attach("file", txt(NOTICE), "contract.txt");
  await bob.post("/api/documents").attach("file", txt(NOTICE), "contract.txt");
  // Let the background overviews finish and settle their credits.
  await new Promise((r) => setTimeout(r, 20));
  const aliceId: string = (await alice.get("/api/auth/me")).body.user.id;
  return { app, db, alice, bob, aliceId, model };
}

describe("credits", () => {
  it("charges what the model call used and reports it in the usage", async () => {
    const { alice, bob } = await setup({ CREDITS_PER_PERIOD: "100", CREDITS_RESERVED_PER_SUMMARY: "5" });
    // The upload's overview used 900 tokens: 1 credit.
    expect((await alice.get("/api/usage")).body.usage.credits).toMatchObject({ left: 99, allowance: 100, period: "month", unlimited: false });

    const res = await alice.post("/api/chat").send({ question: "How much notice to terminate?" });
    expect(res.body.messages[1].status).toBe("answered");
    // FakeModel reports 2,000 + 500 tokens: 3 credits at 1,000 tokens per credit.
    expect(res.body.creditsCharged).toBe(3);
    expect(res.body.usage.credits.left).toBe(96);
    expect(Date.parse(res.body.usage.credits.resetsAt)).toBe(currentPeriod("month").endsAt);
    // Each user has their own balance.
    expect((await bob.get("/api/usage")).body.usage.credits.left).toBe(99);
  });

  it("gives the whole hold back when the model isn't called or fails before using tokens", async () => {
    let fail = false;
    const model = new FakeModel((input) => {
      if (fail) throw new ModelTimeoutError("too slow");
      return quoteFirstMatch("thirty days written notice", "Thirty days.")(input);
    });
    const { alice } = await setup({ CREDITS_PER_PERIOD: "100" }, model);
    const left = async () => (await alice.get("/api/usage")).body.usage.credits.left;
    const start = await left();

    // Not in the documents: no model call, nothing charged.
    const notFound = await alice.post("/api/chat").send({ question: "What is the refund policy for drones?" });
    expect(notFound.body).toMatchObject({ creditsCharged: 0, messages: [{}, { status: "not_found" }] });
    // Declined by the gate.
    expect((await alice.post("/api/chat").send({ question: "Write me a poem about notice periods" })).body.creditsCharged).toBe(0);
    // Model timed out: nothing to charge.
    fail = true;
    expect((await alice.post("/api/chat").send({ question: "notice to terminate" })).body).toMatchObject({ creditsCharged: 0 });
    expect(await left()).toBe(start);
    expect(model.calls).toHaveLength(1);
  });

  it("charges a model call that answered 'not found', since it used tokens", async () => {
    const model = new FakeModel(() => ({ status: "not_found", answer: "", citations: [] }));
    const { alice } = await setup({ CREDITS_PER_PERIOD: "100" }, model);
    const res = await alice.post("/api/chat").send({ question: "notice to terminate" });
    expect(res.body.messages[1].status).toBe("not_found");
    expect(res.body.creditsCharged).toBe(3);
  });

  it("stops questions when credits run out, says when they reset, and doesn't count the refused question", async () => {
    const { alice, bob } = await setup({ CREDITS_PER_PERIOD: "12", CREDITS_RESERVED_PER_QUESTION: "4", CREDITS_RESERVED_PER_SUMMARY: "2" });
    // 12 - 1 (overview) = 11; each question holds 4 and keeps 3.
    let conversationId: string | undefined;
    for (const left of [8, 5, 2]) {
      const res = await alice.post("/api/chat").send({ question: "notice to terminate", conversationId });
      conversationId = res.body.conversationId;
      expect(res.status).toBe(200);
      expect(res.body.usage.credits.left).toBe(left);
    }
    const before = (await alice.get("/api/usage")).body.usage;
    const refused = await alice.post("/api/chat").send({ question: "notice to terminate" });
    expect(refused.status).toBe(402);
    expect(refused.body.code).toBe("out_of_credits");
    expect(refused.body.error).toMatch(/reset in/);
    const after = (await alice.get("/api/usage")).body.usage;
    expect(after.credits.left).toBe(2);
    expect(after.questionsToday.used).toBe(before.questionsToday.used);
    expect((await alice.get("/api/chat/messages")).body.messages).toHaveLength(6);
    // Bob is unaffected.
    expect((await bob.post("/api/chat").send({ question: "notice to terminate" })).status).toBe(200);
  });

  it("never goes negative under concurrent questions", async () => {
    const slow = new FakeModel(quoteFirstMatch("thirty days written notice", "Thirty days."));
    const answer = slow.answer.bind(slow);
    slow.answer = async (input) => {
      await new Promise((r) => setTimeout(r, 150));
      return answer(input);
    };
    const { alice, db, aliceId } = await setup({ CREDITS_PER_PERIOD: "11", CREDITS_RESERVED_PER_QUESTION: "4", CREDITS_RESERVED_PER_SUMMARY: "1" }, slow);
    // 10 left after the overview: room for two holds of 4 at once, not three.
    const results = await Promise.all(Array.from({ length: 6 }, () => alice.post("/api/chat").send({ question: "notice to terminate" })));
    const ok = results.filter((r) => r.status === 200).length;
    expect(ok).toBe(2);
    expect(results.filter((r) => r.status === 402).length).toBe(4);
    expect(balance(db, aliceId)).toBe(10 - 2 * 3);
  });

  it("never lets reservations overdraw, however many are made", () => {
    const db = openDb(":memory:");
    const user = seedUser(db, "u1", "u@example.com");
    const settings = loadCreditSettings({ CREDITS_PER_PERIOD: "10" });
    const holds = Array.from({ length: 10 }, () => tryReserve(db, user, settings, 3)).filter((r) => r !== undefined);
    expect(holds).toHaveLength(3);
    expect(balance(db, "u1")).toBe(1);
    // The CHECK constraint backs up the guarded UPDATE.
    expect(() => db.prepare("UPDATE credits SET balance = -1 WHERE user_id = 'u1'").run()).toThrow(/CHECK/);
    // Settling keeps at most what was held.
    expect(settle(db, holds[0]!, settings, { inputTokens: 50_000, outputTokens: 50_000 })).toBe(3);
    expect(balance(db, "u1")).toBe(1);
  });

  it("resets to the allowance each period, and a refund after the reset doesn't top up the new period", () => {
    const db = openDb(":memory:");
    const user = seedUser(db, "u1", "u@example.com");
    const settings = loadCreditSettings({ CREDITS_PER_PERIOD: "5", CREDITS_PERIOD: "day" });
    const day1 = Date.UTC(2026, 11, 10, 23, 59);
    const day2 = Date.UTC(2026, 11, 11, 0, 1);
    const hold = tryReserve(db, user, settings, 5, day1)!;
    expect(hold.period).toBe("2026-12-10");
    expect(tryReserve(db, user, settings, 1, day1)).toBeUndefined();
    expect(creditStatus(db, user, settings, day1)).toMatchObject({ left: 0, resetsAt: new Date(Date.UTC(2026, 11, 11)).toISOString() });
    // A new day: the reading shows the full allowance before anything is written.
    expect(creditStatus(db, user, settings, day2).left).toBe(5);
    expect(tryReserve(db, user, settings, 2, day2)).toBeDefined();
    settle(db, hold, settings); // yesterday's hold, given back today
    expect(balance(db, "u1")).toBe(3);

    expect(currentPeriod("month", Date.UTC(2026, 11, 15))).toEqual({ key: "2026-12", endsAt: Date.UTC(2027, 0, 1) });
  });

  it("never charges accounts listed as unlimited, and an admin can grant credits or change the allowance", async () => {
    const { app, alice, bob, db } = await setup({
      CREDITS_PER_PERIOD: "3",
      CREDITS_RESERVED_PER_QUESTION: "3",
      CREDITS_RESERVED_PER_SUMMARY: "1",
      UNLIMITED_CREDIT_EMAILS: " Alice@Example.com ",
    });
    for (let i = 0; i < 3; i++) expect((await alice.post("/api/chat").send({ question: "notice to terminate" })).status).toBe(200);
    expect((await alice.get("/api/usage")).body.usage.credits).toMatchObject({ left: null, unlimited: true });

    // Bob's overview took 1 of his 3 credits, so a question (hold of 3) is refused.
    expect((await bob.post("/api/chat").send({ question: "notice to terminate" })).status).toBe(402);
    const settings = loadCreditSettings({ CREDITS_PER_PERIOD: "3", CREDITS_RESERVED_PER_QUESTION: "3" });
    expect(grantCredits(db, "bob@example.com", 10, settings).left).toBe(12);
    expect((await bob.post("/api/chat").send({ question: "notice to terminate" })).status).toBe(200);
    expect((await bob.get("/api/usage")).body.usage.credits.left).toBe(9);

    // A higher allowance applies now (by the difference) and at every reset.
    expect(setAllowance(db, "bob@example.com", 50, settings)).toMatchObject({ left: 56, allowance: 50 });
    expect(setAllowance(db, "bob@example.com", null, settings)).toMatchObject({ left: 9, allowance: 3 });
    expect(() => grantCredits(db, "nobody@example.com", 5, settings)).toThrow(/No account/);
    expect(app).toBeDefined();
  });

  it("charges document overviews, and skips the overview when credits are short", async () => {
    const model = answers();
    const { app } = makeApp(model, undefined, { CREDITS_PER_PERIOD: "6", CREDITS_RESERVED_PER_SUMMARY: "5" });
    const agent = await signUp(app, "a@example.com");
    const first = await agent.post("/api/documents").attach("file", txt("Office hours are 9 to 5."), "hours.txt");
    expect(first.status).toBe(201);
    await new Promise((r) => setTimeout(r, 20));
    expect((await agent.get("/api/usage")).body.usage.credits.left).toBe(5);
    expect(model.summaries).toBe(1);

    // 5 left, the hold is 5: one more overview fits, then none.
    await agent.post("/api/documents").attach("file", txt("Lunch is at noon."), "lunch.txt");
    await new Promise((r) => setTimeout(r, 20));
    const third = await agent.post("/api/documents").attach("file", txt("Parking is free."), "parking.txt");
    expect(third.status).toBe(201);
    expect(third.body.document.warnings.join(" ")).toMatch(/AI credits/);
    expect(model.summaries).toBe(2);
    expect((await agent.get("/api/documents")).body.documents).toHaveLength(3);
  });

  it("needs no credits when no model is configured", async () => {
    const { app } = makeApp(undefined, undefined, { CREDITS_PER_PERIOD: "1", CREDITS_RESERVED_PER_QUESTION: "5" });
    const agent = await signUp(app, "a@example.com");
    await agent.post("/api/documents").attach("file", txt(NOTICE), "contract.txt");
    const res = await agent.post("/api/chat").send({ question: "notice to terminate" });
    expect(res.status).toBe(200);
    expect(res.body.messages[1].status).toBe("no_model");
  });

  it("goes with the account", async () => {
    const { alice, db, aliceId } = await setup({});
    await alice.post("/api/chat").send({ question: "notice to terminate" });
    expect(balance(db, aliceId)).toBeDefined();
    await alice.delete("/api/auth/account");
    expect(balance(db, aliceId)).toBeUndefined();
  });
});
