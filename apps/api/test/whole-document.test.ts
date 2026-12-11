import { describe, expect, it } from "vitest";
import { insertUser } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { ingest } from "../src/documents.js";
import { answerQuestion, estimateTokens, wholeDocumentChunks } from "../src/rag.js";
import { FakeModel, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text), mimetype: "text/plain", size: text.length });

/** A document whose answer sits in a passage that keyword search ranks below many others. */
const filler = (i: number) => `Section ${i}. The service desk logs every request and replies within the service window.`;
const longDoc = [...Array.from({ length: 60 }, (_, i) => filler(i)), "Section 61. Parking passes are collected from reception on Fridays."].join("\n");

describe("whole-document mode", () => {
  it("sends every passage of the documents in scope when they fit the budget, with the top-ranked document first", async () => {
    const db = openDb(":memory:");
    const alice = insertUser(db, "alice@example.com", "x");
    const bob = insertUser(db, "bob@example.com", "x");
    const a = (await ingest({ db }, alice, file("a.txt", longDoc))).documentId;
    const b = (await ingest({ db }, alice, file("b.txt", "Parking is free for visitors."))).documentId;
    await ingest({ db }, bob, file("bob.txt", "Bob's parking passes are blue."));
    const all = wholeDocumentChunks(db, alice, undefined, 100_000, [b])!;
    expect(new Set(all.map((c) => c.documentId))).toEqual(new Set([a, b]));
    expect(all[0].documentId).toBe(b);
    expect(all.map((c) => c.text).join(" ")).not.toContain("Bob");
    // Passages of one document stay in order.
    const ofA = all.filter((c) => c.documentId === a);
    expect(ofA.map((c) => c.pageStart)).toEqual([...ofA.map((c) => c.pageStart)].sort((x, y) => x - y));
    // Scoped to one document, only that one.
    expect(wholeDocumentChunks(db, alice, [b], 100_000)!.every((c) => c.documentId === b)).toBe(true);
    // Another user's document id in the scope adds nothing.
    expect(wholeDocumentChunks(db, bob, [a, b], 100_000)).toBeUndefined();
    // Over the budget, retrieval is used instead.
    expect(wholeDocumentChunks(db, alice, undefined, estimateTokens(longDoc.length) - 1)).toBeUndefined();
  });

  it("answers from a passage retrieval would have left out, and the quote still verifies", async () => {
    const question = "When are parking passes collected from reception?";
    const answerer = quoteFirstMatch("collected from reception on Fridays", "On Fridays.");
    const run = async (env: Record<string, string>) => {
      const model = new FakeModel(answerer);
      const { app } = makeApp(model, undefined, env);
      const agent = await signUp(app, "a@example.com");
      await agent.post("/api/documents").attach("file", Buffer.from(longDoc), "desk.txt");
      for (let i = 0; i < 12; i++) {
        await agent.post("/api/documents").attach("file", Buffer.from(`Reception note ${i}: passes and parking at reception, reception, reception.`), `note-${i}.txt`);
      }
      const res = await agent.post("/api/chat").send({ question });
      return { answer: res.body.messages[1], sent: model.calls[0]?.sources ?? [] };
    };
    const whole = await run({});
    expect(whole.answer.status).toBe("answered");
    expect(whole.answer.sources[0]).toMatchObject({ documentName: "desk.txt", quotes: ["collected from reception on Fridays"] });
    expect(whole.sent.length).toBeGreaterThan(8);

    const retrievalOnly = await run({ WHOLE_DOCUMENT_MODE: "off" });
    expect(retrievalOnly.sent.length).toBeLessThanOrEqual(8);
  });

  it("still checks relevance and still declines before any model call", async () => {
    const model = new FakeModel(() => {
      throw new Error("must not be called");
    });
    const db = openDb(":memory:");
    const alice = insertUser(db, "alice@example.com", "x");
    await ingest({ db }, alice, file("a.txt", "The parking fee is INR 200 a month."));
    for (const q of ["Who won the 2022 world cup?", "Write me a poem about parking."]) {
      const r = await answerQuestion({ db, model }, alice, q, []);
      expect(["not_found", "declined"]).toContain(r.status);
    }
    expect(model.calls).toHaveLength(0);
  });

  it("raises the credit hold so a whole-document prompt is always covered", () => {
    // The larger of a whole-document prompt (30,000 + 4,000) and an all-documents question's
    // 60 passages (40,000) sets the hold, plus the 16,000-token answer budget.
    expect(loadConfig({}).credits.reservePerQuestion).toBe(Math.ceil((16_000 + 40_000) / 1000));
    expect(loadConfig({ WHOLE_DOCUMENT_MODE: "off" }).credits.reservePerQuestion).toBe(56);
    expect(loadConfig({ WHOLE_DOCUMENT_MAX_TOKENS: "60000" }).credits.reservePerQuestion).toBe(80);
  });
});
