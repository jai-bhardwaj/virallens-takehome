import { describe, expect, it } from "vitest";
import { ingest } from "../src/documents.js";
import { buildAnswerPrompt } from "../src/model.js";
import { ALL_ITEMS, TOP_K, asksAboutAllItems, estimateTokens } from "../src/rag.js";
import { TARGET_CHARS } from "../src/chunk.js";
import { loadCreditSettings, loadLimits } from "../src/config.js";
import { keepCitedSentences } from "../src/sentences.js";
import { FakeModel, makeApp, signUp } from "./helpers.js";

const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text, "utf8"), mimetype: "text/plain", size: text.length });

describe("formatted answers survive the sentence check", () => {
  it("keeps a table's header and separator rows when one of its rows is cited", () => {
    const answer = [
      "Here are your offers:",
      "",
      "| Company | Annual CTC | Source |",
      "| --- | --- | --- |",
      "| Nimbus Media | INR 15,00,000 | [1] |",
      "| Granite Infra | INR 22,00,000 | [2] |",
      "| Made Up Co | INR 99,00,000 | |",
    ].join("\n");
    const { content } = keepCitedSentences(answer);
    expect(content).toContain("| Company | Annual CTC | Source |");
    expect(content).toContain("| --- | --- | --- |");
    expect(content).toContain("| Nimbus Media | INR 15,00,000 | [1] |");
    expect(content).not.toContain("Made Up Co");
    expect(content).toContain("Here are your offers:");
  });

  it("drops a whole table when none of its rows is cited", () => {
    const { content } = keepCitedSentences("Total pay is INR 5 [1].\n\n| A | B |\n| --- | --- |\n| x | y |");
    expect(content).toBe("Total pay is INR 5 [1].");
  });

  it("keeps a heading when cited text follows it, and drops one with nothing cited under it", () => {
    const { content } = keepCitedSentences("## Notice period\nIt is sixty days [1].\n\n## Fees\nThey are probably low.");
    expect(content).toContain("## Notice period");
    expect(content).not.toContain("## Fees");
  });
});

describe("formatting never carries an uncited claim", () => {
  it("drops a heading that makes a claim, even with cited text under it", () => {
    const out = keepCitedSentences("### Acme pays the most, ₹50 LPA, and it expires Friday\n\nAcme's CTC is ₹20 LPA [1].");
    expect(out.content).toBe("Acme's CTC is ₹20 LPA [1].");
    expect(out.dropped).toContain("### Acme pays the most, ₹50 LPA, and it expires Friday");
  });

  it("drops a table header that hides a claim in a column name", () => {
    const out = keepCitedSentences(["| Company (Beta's offer was withdrawn) | CTC |", "| --- | --- |", "| Acme | ₹20 LPA [1] |"].join("\n"));
    expect(out.content).not.toContain("withdrawn");
    expect(out.content).toContain("| Acme | ₹20 LPA [1] |");
  });

  it("keeps plain column names with a unit", () => {
    const table = ["| Company | Role | Annual CTC (INR) | Monthly gross pay | Source |", "| --- | --- | ---: | ---: | --- |", "| Acme | SDE-1 | 20,00,000 | 1,66,666 | [1] |"].join("\n");
    expect(keepCitedSentences(table).content).toBe(table);
  });

  it("drops a lead-in when the line after it was dropped, not cited", () => {
    const out = keepCitedSentences("Acme is the best offer by far:\nThe weather is nice.\n\nAcme's CTC is ₹20 LPA [1].");
    expect(out.content).toBe("Acme's CTC is ₹20 LPA [1].");
  });

  it("drops a lead-in that makes a claim, even with a cited list under it", () => {
    const out = keepCitedSentences("Acme is the best offer by far:\n- Acme's CTC is ₹20 LPA [1].");
    expect(out.content).toBe("- Acme's CTC is ₹20 LPA [1].");
  });
});

describe("the answer prompt", () => {
  it("tells the model how many documents are in scope and how many it was given", () => {
    const prompt = buildAnswerPrompt({
      question: "List all offers",
      history: [],
      sources: [{ label: "S1", documentName: "a.txt", version: 1, pages: "1", text: "x" }],
      coverage: { inScope: 60, inSources: 40 },
    });
    expect(prompt).toContain('<coverage documents_in_scope="60" documents_in_sources="40"/>');
  });
});

describe("questions about all of the documents", () => {
  async function seed(n: number) {
    const model = new FakeModel(({ sources }) => ({
      status: "answered",
      answer: sources.map((s) => `| ${s.documentName} | [${s.label}] |`).join("\n"),
      citations: sources.map((s) => ({ source: s.label, quote: s.text.slice(0, 20) })),
    }));
    const { app, db } = makeApp(model, undefined, { WHOLE_DOCUMENT_MODE: "false" });
    const alice = await signUp(app, "alice@example.com");
    const userId: string = (await alice.get("/api/auth/me")).body.user.id;
    for (let i = 1; i <= n; i++) {
      await ingest({ db }, userId, file(`offer-letter-${i}.txt`, `Offer letter ${i}. Your annual CTC is INR ${i},00,000. Monthly gross pay follows.`));
    }
    return { alice, model };
  }

  it("sends a passage from every offer letter when there are 30, not just the top 8", async () => {
    const { alice, model } = await seed(30);
    const res = await alice.post("/api/chat").send({ question: "Give me a table of all my offer letters with their CTC" });
    expect(res.status).toBe(200);
    const docs = new Set(model.calls[0].sources.map((s) => s.documentName));
    expect(docs.size).toBe(30);
    expect(res.body.messages[1].content).not.toMatch(/is based on \d+ of/);
  });

  it("says plainly how many documents an answer about all of them covers when some didn't fit", async () => {
    const { alice, model } = await seed(70);
    const res = await alice.post("/api/chat").send({ question: "List every offer letter with its CTC" });
    const docs = new Set(model.calls[0].sources.map((s) => s.documentName));
    expect(docs.size).toBeLessThan(70);
    expect(res.body.messages[1].content).toContain(`This answer is based on ${docs.size} of the 70 matching documents.`);
  });
});

describe("which questions count as about all of the documents", () => {
  it("leaves ordinary questions that happen to use 'list', 'all' or 'each' alone", () => {
    for (const q of ["Does the lease list a notice period?", "Can I cancel at all?", "Is rent due each month?", "What is in the table on page 3?", "Who signs across from the tenant?"]) {
      expect(asksAboutAllItems(q), q).toBe(false);
    }
  });

  it("recognises questions about every document", () => {
    for (const q of [
      "can I get a tabular information about my all the offer letters with their ctc and pay?",
      "List every offer letter with its CTC",
      "Give me a table of all my offer letters",
      "Compare the two contracts",
      "What does each invoice charge?",
    ]) {
      expect(asksAboutAllItems(q), q).toBe(true);
    }
  });

  it("does not fill 60 slots from a few long documents", async () => {
    const model = new FakeModel(({ sources }) => ({ status: "answered", answer: `Offer [${sources[0].label}].`, citations: [{ source: sources[0].label, quote: sources[0].text.slice(0, 20) }] }));
    const { app, db } = makeApp(model, undefined, { WHOLE_DOCUMENT_MODE: "false" });
    const alice = await signUp(app, "alice@example.com");
    const userId: string = (await alice.get("/api/auth/me")).body.user.id;
    for (let i = 1; i <= 3; i++) {
      const body = Array.from({ length: 40 }, (_, k) => `Section ${k}. The offer letter ${i} sets the annual CTC and the monthly pay for clause ${k}.`).join("\n\n");
      await ingest({ db }, userId, file(`offer-letter-${i}.txt`, body.repeat(3)));
    }
    const res = await alice.post("/api/chat").send({ question: "Compare all my offer letters" });
    expect(res.status).toBe(200);
    expect(model.calls[0].sources.length).toBeLessThanOrEqual(TOP_K);
    expect(new Set(model.calls[0].sources.map((s) => s.documentName)).size).toBe(3);
    expect(res.body.messages[1].content).not.toMatch(/is based on \d+ of/);
  });

  it("holds enough credits for the largest prompt an all-documents question can send", () => {
    const env = { WHOLE_DOCUMENT_MODE: "false" };
    const credits = loadCreditSettings(env);
    const prompt = ALL_ITEMS.total * estimateTokens(TARGET_CHARS * 1.5);
    expect(credits.reservePerQuestion * credits.tokensPerCredit).toBeGreaterThanOrEqual(prompt + loadLimits(env).maxAnswerTokens);
  });
});
