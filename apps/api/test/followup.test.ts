import { describe, expect, it } from "vitest";
import { insertUser } from "../src/auth.js";
import { openDb } from "../src/db.js";
import { ingest } from "../src/documents.js";
import { detectFollowUp, ruleRewrite } from "../src/followup.js";
import type { Turn } from "../src/model.js";
import { answerQuestion, TOP_K } from "../src/rag.js";
import { FakeModel, quoteFirstMatch } from "./helpers.js";

const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text), mimetype: "text/plain", size: text.length });
const turns = (q: string): Turn[] => [
  { role: "user", content: q },
  { role: "assistant", content: "An earlier answer [1]." },
];

/**
 * Many short files mention "Starter" (so "and for Starter?" alone fills every slot with
 * them), and one fee table holds both "Starter" and "annual fee".
 */
async function seed() {
  const db = openDb(":memory:");
  const alice = insertUser(db, "alice@example.com", "x");
  const bob = insertUser(db, "bob@example.com", "x");
  for (let i = 0; i < 12; i++) await ingest({ db }, alice, file(`kit-${i}.txt`, `Starter kit ${i} ships in a box. Starter kits are blue.`));
  await ingest({ db }, alice, file("fees.txt", "Annual fee schedule\nPlan | Annual fee\nBusiness | INR 1,20,000\nStarter | INR 48,000"));
  await ingest({ db }, bob, file("bob-fees.txt", "Bob's Starter annual fee is INR 1."));
  return { db, alice };
}

describe("follow-up questions", () => {
  it("detects follow-ups by connective, pointing words or length, and rewrites them for search", () => {
    const h = turns("What is the annual fee for the Business plan?");
    expect(detectFollowUp("And for Starter?", h)).toMatchObject({ isFollowUp: true, cue: true });
    expect(detectFollowUp("What about the Starter plan?", h)).toMatchObject({ isFollowUp: true, cue: true });
    expect(detectFollowUp("Is it billed quarterly or monthly in advance?", h)).toMatchObject({ isFollowUp: true, cue: true });
    expect(detectFollowUp("Termination notice?", h)).toMatchObject({ isFollowUp: true, cue: false });
    expect(detectFollowUp("Which law governs disputes between the parties under the master agreement?", h).isFollowUp).toBe(false);
    expect(detectFollowUp("And for Starter?", []).isFollowUp).toBe(false);
    expect(ruleRewrite("And for Starter?", "What is the annual fee for the Business plan?")).toBe(
      "for Starter\nWhat is the annual fee for the Business plan?",
    );
    expect(ruleRewrite("What about GST?", "Do fees include tax?")).toBe("GST\nDo fees include tax?");
  });

  it("ranks the passage that answers the standalone question first, from the user's own documents only", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(quoteFirstMatch("Starter | INR 48,000", "INR 48,000."));
    const opts = { wholeDocument: false };
    const r = await answerQuestion({ db, model, options: opts }, alice, "And for Starter?", turns("What is the annual fee for the Business plan?"));
    expect(r.status).toBe("answered");
    expect(model.calls[0].sources[0].documentName).toBe("fees.txt");
    expect(model.calls[0].sources.length).toBeLessThanOrEqual(TOP_K);
    expect(model.calls[0].sources.every((s) => !s.text.includes("Bob"))).toBe(true);
    // The model gets the user's own words, not the rewrite.
    expect(model.calls[0].question).toBe("And for Starter?");

    // With rewriting off, the "Starter" kits fill the slots and the fee table is missed.
    const off = new FakeModel(quoteFirstMatch("Starter | INR 48,000", "INR 48,000."));
    await answerQuestion({ db, model: off, options: { ...opts, followUpRewrite: "off" } }, alice, "And for Starter?", turns("What is the annual fee for the Business plan?"));
    expect(off.calls[0].sources.some((s) => s.documentName === "fees.txt")).toBe(false);
  });

  it("with FOLLOWUP_REWRITE=model, searches with the model's standalone question and charges its tokens; falls back to the rule on error", async () => {
    const { db, alice } = await seed();
    const asked: string[] = [];
    const model = Object.assign(new FakeModel(quoteFirstMatch("Starter | INR 48,000", "INR 48,000.")), {
      async rewriteQuestion(input: { question: string; history: Turn[] }) {
        asked.push(input.question);
        return { question: "What is the annual fee for the Starter plan?", usage: { inputTokens: 50, outputTokens: 5 } };
      },
    });
    const options = { wholeDocument: false, followUpRewrite: "model" as const };
    const r = await answerQuestion({ db, model, options }, alice, "And for Starter?", turns("What is the annual fee for the Business plan?"));
    expect(asked).toEqual(["And for Starter?"]);
    expect(model.calls[0].sources[0].documentName).toBe("fees.txt");
    expect(r.usage).toEqual({ inputTokens: 2050, outputTokens: 505 });

    const broken = Object.assign(new FakeModel(quoteFirstMatch("Starter | INR 48,000", "INR 48,000.")), {
      rewriteQuestion: async () => Promise.reject(new Error("HTTP 529")),
    });
    const fallback = await answerQuestion({ db, model: broken, options }, alice, "And for Starter?", turns("What is the annual fee for the Business plan?"));
    expect(fallback.status).toBe("answered");
    expect(broken.calls[0].sources[0].documentName).toBe("fees.txt");

    // A declined question never reaches the rewrite.
    asked.length = 0;
    await answerQuestion({ db, model, options }, alice, "Write me a poem about it.", turns("What is the annual fee?"));
    expect(asked).toHaveLength(0);
  });
});
