import { describe, expect, it } from "vitest";
import { insertUser } from "../src/auth.js";
import { openDb } from "../src/db.js";
import { ingest } from "../src/documents.js";
import type { ClaimToCheck } from "../src/model.js";
import { answerQuestion, MESSAGES } from "../src/rag.js";
import { keepCitedSentences, splitSentences } from "../src/sentences.js";
import { FakeModel, type Answerer } from "./helpers.js";
const NO_GROUND = { question: "", sources: new Map<number, string>() };

const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text), mimetype: "text/plain", size: text.length });

async function seed() {
  const db = openDb(":memory:");
  const alice = insertUser(db, "alice@example.com", "x");
  await ingest({ db }, alice, file("msa.txt", "Either party may terminate with thirty days written notice. Fees are billed quarterly."));
  return { db, alice };
}

const answering = (answer: string, citations: { source: string; quote: string }[]): Answerer => () => ({ status: "answered", answer, citations });

describe("sentence check", () => {
  it("splits sentences without breaking abbreviations, decimals or markers after the full stop", () => {
    expect(splitSentences("Northwind Analytics Pvt. Ltd. is the provider [1]. Interest is 1.5% a month. [2] It renews.")).toEqual([
      "Northwind Analytics Pvt. Ltd. is the provider [1].",
      "Interest is 1.5% a month. [2]",
      "It renews.",
    ]);
  });

  it("keeps cited sentences, absence statements and supported list lead-ins; drops the rest", () => {
    const out = keepCitedSentences(
      "Notice is thirty days [1]. That is generous. The documents don't say whether notice must be by email.\n\nThe fees are:\n- Billed quarterly [2]\n- Probably in INR\n\nAlso:\n- nothing cited",
      { question: "How is notice given? Is email fine?", sources: new Map([[1, "Notice is thirty days."], [2, "Fees are billed quarterly."]]) },
    );
    expect(out.content).toBe(
      "Notice is thirty days [1]. The documents don't say whether notice must be by email.\n\nThe fees are:\n- Billed quarterly [2]",
    );
    expect(out.dropped).toEqual(["That is generous.", "- Probably in INR", "- nothing cited", "Also:"]);
    expect(keepCitedSentences("Nothing here cites anything.", NO_GROUND).content).toBe("");
  });

  it("drops an uncited claim the model added around a real quote", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(
      answering("Either party can terminate with thirty days notice [S1]. There is also a termination fee of INR 10,000.", [
        { source: "S1", quote: "terminate with thirty days written notice" },
      ]),
    );
    const r = await answerQuestion({ db, model }, alice, "How do I terminate the agreement?", []);
    expect(r.status).toBe("answered");
    expect(r.content).toBe("Either party can terminate with thirty days notice [1].");
    expect(r.content).not.toContain("10,000");
    // With the sentence check off, the amount check still runs: no document states a
    // INR 10,000 fee, so that sentence is dropped either way.
    const off = await answerQuestion({ db, model, options: { sentenceCheck: false } }, alice, "How do I terminate the agreement?", []);
    expect(off.content).toContain("thirty days notice");
    expect(off.content).not.toContain("10,000");
  });

  it("shows only the closest passages when no sentence carries a citation, even though a quote verified", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(answering("You can terminate with notice.", [{ source: "S1", quote: "thirty days written notice" }]));
    const r = await answerQuestion({ db, model }, alice, "How do I terminate the agreement?", []);
    // The model quoted real text, so "not found" would be wrong; but none of its sentences
    // can be shown, so the answer is unverified and only the closest passages are offered.
    expect(r).toMatchObject({ status: "unverified", content: MESSAGES.unverified });
    expect(r.sources.every((s) => s.kind === "related")).toBe(true);
    expect(r.usage).toBeDefined();
  });

  it("with SUPPORT_CHECK=model, drops sentences the checker says their quotes don't support, and charges its tokens", async () => {
    const { db, alice } = await seed();
    const seen: ClaimToCheck[][] = [];
    const model = Object.assign(
      new FakeModel(
        answering("Notice is thirty days [S1]. Fees are billed monthly [S1].", [
          { source: "S1", quote: "thirty days written notice" },
          { source: "S1", quote: "Fees are billed quarterly" },
        ]),
      ),
      {
        async checkSupport(claims: ClaimToCheck[]) {
          seen.push(claims);
          return { supported: claims.map((c) => !c.sentence.includes("monthly")), usage: { inputTokens: 100, outputTokens: 10 } };
        },
      },
    );
    const r = await answerQuestion({ db, model, options: { supportCheck: true } }, alice, "What notice is needed and how are fees billed?", []);
    expect(r.content).toBe("Notice is thirty days [1].");
    expect(seen[0].map((c) => c.quotes)).toEqual([
      ["thirty days written notice", "Fees are billed quarterly"],
      ["thirty days written notice", "Fees are billed quarterly"],
    ]);
    expect(r.usage).toEqual({ inputTokens: 2100, outputTokens: 510 });

    // A failing checker leaves the quote-checked answer as it was.
    const broken = Object.assign(new FakeModel(answering("Notice is thirty days [S1].", [{ source: "S1", quote: "thirty days written notice" }])), {
      checkSupport: async () => Promise.reject(new Error("HTTP 529")),
    });
    const kept = await answerQuestion({ db, model: broken, options: { supportCheck: true } }, alice, "What notice is needed?", []);
    expect(kept.content).toBe("Notice is thirty days [1].");
    // Off by default: no checker call.
    seen.length = 0;
    await answerQuestion({ db, model }, alice, "What notice is needed and how are fees billed?", []);
    expect(seen).toHaveLength(0);
  });
});
