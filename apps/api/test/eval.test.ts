import path from "node:path";
import { describe, expect, it } from "vitest";
import { ExtractiveModel } from "../src/eval/extractiveModel.js";
import { runEval, summarize } from "../src/eval/harness.js";
import { QUESTIONS } from "../src/eval/questions.js";

const samplesDir = path.resolve(import.meta.dirname, "../../../samples");

describe("answer-quality eval (npm run eval)", () => {
  it("has about 30 questions covering every category", () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(30);
    const categories = new Set(QUESTIONS.map((q) => q.category));
    for (const c of ["answerable", "table", "multi-document", "scoped", "follow-up", "version", "injection", "not-in-docs", "off-topic", "privacy"]) {
      expect(categories.has(c as never), c).toBe(true);
    }
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
  });

  it("runs end to end over samples/ with the extractive fake and holds the retrieval floor", async () => {
    const results = await runEval({ model: new ExtractiveModel(), samplesDir });
    const s = summarize(results);
    expect(s.questions).toBe(QUESTIONS.length);
    // Floors from the baseline run; a change that drops below them is a retrieval regression.
    expect(s.retrievalHitRate).toBeGreaterThanOrEqual(0.9);
    expect(s.abstentionRate).toBeGreaterThanOrEqual(0.85);
    // Another user never gets passages from these documents, and revision 2 never shows revision 1's values.
    for (const r of results.filter((x) => x.question.category === "privacy")) expect(r.sentPassages).toBe(0);
    for (const r of results.filter((x) => x.question.category === "version")) expect(r.wrong).toBe(false);
  });
});
