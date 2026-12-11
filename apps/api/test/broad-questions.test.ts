import { describe, expect, it } from "vitest";
import { insertUser } from "../src/auth.js";
import { openDb } from "../src/db.js";
import { ingest } from "../src/documents.js";
import { ANSWER_SYSTEM_PROMPT, type ModelAnswer, type SourceForModel, type Turn } from "../src/model.js";
import { answerQuestion, asksBroadly } from "../src/rag.js";
import { FakeModel } from "./helpers.js";

/**
 * Sujal's bug: with 22 offer letters in scope, "what is best for me?" and "tell me short
 * summary" both came back "Your documents don't cover this". The model was never asked: neither
 * question shares a word with the letters, so search found nothing and the relevance gate called
 * them off-topic. A summary or a choice between the documents is about all of them, so it now
 * reads every document in scope, and quotes are still checked word for word.
 */
const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text), mimetype: "text/plain", size: text.length });
const CITIES = ["Bengaluru", "Pune", "Hyderabad", "Gurugram"];
const letter = (i: number) =>
  `Offer of employment. Company ${String(i).padStart(2, "0")} Pvt Ltd offers you the role of Software Engineer in ${CITIES[i % 4]}. Annual CTC: INR ${20 + i},00,000. Joining date: 1 March 2027.`;

async function seed() {
  const db = openDb(":memory:");
  const sam = insertUser(db, "sam@example.com", "x");
  const bob = insertUser(db, "bob@example.com", "x");
  const ids: string[] = [];
  for (let i = 1; i <= 22; i++) ids.push((await ingest({ db }, sam, file(`offer-letter-${String(i).padStart(2, "0")}.txt`, letter(i)))).documentId);
  // Bob's letter must never reach Sam's answer.
  await ingest({ db }, bob, file("bob-offer.txt", "Offer of employment. Annual CTC: INR 99,00,000."));
  return { db, sam, ids };
}

const ctcOf = (s: SourceForModel) => /Annual CTC: INR [\d,]+/.exec(s.text)?.[0];

/** A faithful summary: one cited line per letter. */
const summary = ({ sources }: { sources: SourceForModel[] }): ModelAnswer => ({
  status: "answered",
  answer: [`These are ${sources.length} offer letters for Software Engineer roles.`, "", ...sources.map((s) => `- ${s.documentName}: ${ctcOf(s)} [${s.label}]`)].join("\n"),
  citations: sources.map((s) => ({ source: s.label, quote: ctcOf(s)! })),
});

/** A faithful comparison: the top CTC, cited, then the one sentence on the choice. */
const best = ({ sources }: { sources: SourceForModel[] }): ModelAnswer => {
  const top = [...sources].sort((a, b) => Number(/INR (\d+)/.exec(b.text)![1]) - Number(/INR (\d+)/.exec(a.text)![1]))[0];
  return {
    status: "answered",
    answer: `${top.documentName.replace(".txt", "")} has the highest Annual CTC, **${ctcOf(top)!.replace("Annual CTC: ", "")}** [${top.label}].\n\nYour documents don't state what matters most to you.`,
    citations: [{ source: top.label, quote: ctcOf(top)! }],
  };
};

const TABLE: Turn[] = [
  { role: "user", content: "can I get a tabular information about my all the offer letters with their ctc?" },
  { role: "assistant", content: "| Company | Annual CTC |\n| --- | --- |\n| Company 01 Pvt Ltd | INR 21,00,000 [1] |" },
];

describe("broad questions about the documents are answered, not refused", () => {
  it("reads 'tell me short summary' across all 22 letters, and only the asker's", async () => {
    const { db, sam } = await seed();
    const model = new FakeModel(summary);
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, sam, "tell me short summary", TABLE);
    expect(model.calls).toHaveLength(1);
    const sent = model.calls[0].sources.map((s) => s.documentName);
    expect(new Set(sent).size).toBe(22);
    expect(sent.some((n) => n.startsWith("bob"))).toBe(false);
    expect(r.status).toBe("answered");
    expect(r.content).toContain("offer-letter-22.txt: Annual CTC: INR 42,00,000");
  });

  it("answers 'what is best for me?' as a cited comparison that leaves the choice to the user", async () => {
    const { db, sam } = await seed();
    const model = new FakeModel(best);
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, sam, "what is best for me?", TABLE);
    expect(model.calls).toHaveLength(1);
    expect(new Set(model.calls[0].sources.map((s) => s.documentName)).size).toBe(22);
    expect(r.status).toBe("answered");
    expect(r.content).toContain("offer-letter-22 has the highest Annual CTC, **INR 42,00,000**");
    expect(r.content).toContain("Your documents don't state what matters most to you.");
  });

  it("works in whole-document mode too, the app's default", async () => {
    const { db, sam } = await seed();
    for (const q of ["what is best for me?", "tell me short summary"]) {
      const model = new FakeModel(q.startsWith("what") ? best : summary);
      const r = await answerQuestion({ db, model, options: { wholeDocument: true } }, sam, q, []);
      expect(model.calls, q).toHaveLength(1);
      expect(r.status, q).toBe("answered");
    }
  });

  it("keeps to the chat's scope: a summary of two letters reads only those two", async () => {
    const { db, sam, ids } = await seed();
    const model = new FakeModel(summary);
    await answerQuestion({ db, model, options: { wholeDocument: false } }, sam, "tell me short summary", [], ids.slice(0, 2));
    expect(model.calls[0].sources.map((s) => s.documentName).sort()).toEqual(["offer-letter-01.txt", "offer-letter-02.txt"]);
  });

  it("still refuses a question the documents can't answer, without calling the model", async () => {
    const { db, sam } = await seed();
    const model = new FakeModel(summary);
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, sam, "What is the CEO's favourite colour?", []);
    expect(r.status).toBe("not_found");
    expect(model.calls).toHaveLength(0);
  });

  it("still checks every quote: a summary with an invented figure is not shown", async () => {
    const { db, sam } = await seed();
    const model = new FakeModel(({ sources }) => ({
      status: "answered",
      answer: `The best offer pays INR 55,00,000 [${sources[0].label}].`,
      citations: [{ source: sources[0].label, quote: "Annual CTC: INR 55,00,000" }],
    }));
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, sam, "what is best for me?", []);
    expect(r.status).toBe("unverified");
  });

  it("knows which questions are broad", () => {
    for (const q of ["what is best for me?", "tell me short summary", "Give me an overview", "which offer should I take?", "Should I accept Company 03?", "pros and cons", "what are these files about?"])
      expect(asksBroadly(q), q).toBe(true);
    for (const q of ["What is the notice period?", "What is the CEO's favourite colour?", "When is the joining date for Company 02?"]) expect(asksBroadly(q), q).toBe(false);
  });

  it("tells the model to summarise and to compare without picking for the user", () => {
    expect(ANSWER_SYSTEM_PROMPT).toContain("A request for a summary or overview");
    expect(ANSWER_SYSTEM_PROMPT).toContain('"Your documents don\'t state what matters most to you."');
  });
});
