import { describe, expect, it } from "vitest";
import { ingest } from "../src/documents.js";
import { buildAnswerPrompt } from "../src/model.js";
import { ALL_ITEMS, TOP_K, asksAboutAllItems, estimateTokens } from "../src/rag.js";
import { TARGET_CHARS } from "../src/chunk.js";
import { loadCreditSettings, loadLimits } from "../src/config.js";
import { keepCitedSentences } from "../src/sentences.js";
import { FakeModel, makeApp, signUp } from "./helpers.js";

/** A ground for the label check: the question and each cited passage by its marker number. */
const ground = (question: string, ...passages: string[]) => ({ question, sources: new Map(passages.map((p, i) => [i + 1, p])) });
const OFFERS_GROUND = ground(
  "Give me a table of my offers with annual CTC",
  "Nimbus Media offer letter. Your annual CTC is INR 15,00,000.",
  "Granite Infra offer letter. Your annual CTC is INR 22,00,000.",
);
const NOTICE_GROUND = ground("What is the notice period?", "The notice period is sixty days.");
const ACME_GROUND = ground("What does Acme pay?", "Acme offer letter. Acme's CTC is ₹20 LPA. Beta's offer was withdrawn on 3 March 2025.");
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
    const { content } = keepCitedSentences(answer, OFFERS_GROUND);
    expect(content).toContain("| Company | Annual CTC | Source |");
    expect(content).toContain("| --- | --- | --- |");
    expect(content).toContain("| Nimbus Media | INR 15,00,000 | [1] |");
    expect(content).not.toContain("Made Up Co");
    expect(content).toContain("Here are your offers:");
  });

  it("drops a whole table when none of its rows is cited", () => {
    const { content } = keepCitedSentences("Total pay is INR 5 [1].\n\n| A | B |\n| --- | --- |\n| x | y |", OFFERS_GROUND);
    expect(content).toBe("Total pay is INR 5 [1].");
  });

  it("keeps a heading when cited text follows it, and drops one with nothing cited under it", () => {
    const { content } = keepCitedSentences("## Notice period\nIt is sixty days [1].\n\n## Fees\nThey are probably low.", NOTICE_GROUND);
    expect(content).toContain("## Notice period");
    expect(content).not.toContain("## Fees");
  });
});

describe("formatting never carries an uncited claim", () => {
  it("drops a heading that makes a claim, even with cited text under it", () => {
    const out = keepCitedSentences("### Acme pays the most, ₹50 LPA, and it expires Friday\n\nAcme's CTC is ₹20 LPA [1].", ACME_GROUND);
    expect(out.content).toBe("Acme's CTC is ₹20 LPA [1].");
    expect(out.dropped).toContain("### Acme pays the most, ₹50 LPA, and it expires Friday");
  });

  it("blanks a column name that hides a claim, and keeps the cited rows", () => {
    const out = keepCitedSentences(["| Company (Beta's offer was withdrawn) | CTC |", "| --- | --- |", "| Acme | ₹20 LPA [1] |"].join("\n"), ACME_GROUND);
    expect(out.content).toBe(["|  | CTC |", "| --- | --- |", "| Acme | ₹20 LPA [1] |"].join("\n"));
    expect(out.dropped).toContain("Company (Beta's offer was withdrawn)");
  });

  it("keeps plain column names with a unit", () => {
    const table = ["| Company | Role | Annual CTC (INR) | Monthly gross pay | Source |", "| --- | --- | ---: | ---: | --- |", "| Acme | SDE-1 | 20,00,000 | 1,66,666 | [1] |"].join("\n");
    expect(keepCitedSentences(table, ground("What is Acme's annual CTC and monthly gross pay?", "Acme offer, role SDE-1, annual CTC INR 20,00,000.")).content).toBe(table);
  });

  it("drops a lead-in when the line after it was dropped, not cited", () => {
    const out = keepCitedSentences("Acme is the best offer by far:\nThe weather is nice.\n\nAcme's CTC is ₹20 LPA [1].", ACME_GROUND);
    expect(out.content).toBe("Acme's CTC is ₹20 LPA [1].");
  });

  it("drops a lead-in that makes a claim, even with a cited list under it", () => {
    const out = keepCitedSentences("Acme is the best offer by far:\n- Acme's CTC is ₹20 LPA [1].", ACME_GROUND);
    expect(out.content).toBe("- Acme's CTC is ₹20 LPA [1].");
  });
  it("drops headings, lead-ins and column names that state, rank or advise (review pass 2)", () => {
    const cited = "Acme's CTC is ₹20 LPA [1].";
    for (const head of ["### Acme pays more than Beta", "### Notice period is 30 days", "## Recommendation: take Acme"]) {
      expect(keepCitedSentences(`${head}\n\n${cited}`, ACME_GROUND).content, head).toBe(cited);
    }
    for (const lead of ["Beta has no non-compete clause:", "**Acme is the safer pick**:"]) {
      expect(keepCitedSentences(`${lead}\n- ${cited}`, ACME_GROUND).content, lead).toBe(`- ${cited}`);
    }
    for (const header of ["| Acme wins | Beta loses |", "| CTC (Acme is best) | Company |"]) {
      const out = keepCitedSentences(`${cited}\n\n${header}\n| --- | --- |\n| Acme | ₹20 LPA [1] |`, ACME_GROUND).content;
      expect(out, header).not.toMatch(/wins|loses|best/);
      expect(out, header).toContain("| Acme | ₹20 LPA [1] |");
    }
  });

  it("keeps ordinary column names that the sources or the question use", () => {
    const leases = ground(
      "Make a table of my leases",
      "Lease for flat 4. Late fee of INR 500. Signed on 3 March 2025. Most recent revision 2. Annual CTC in INR, per annum. Notice period for the employee is 60 days. Designation: tenant. Employer: Acme. Remarks: none.",
    );
    for (const name of ["Late fee", "Signed on", "Most recent revision", "CTC 2025", "Annual CTC (in INR, per annum)", "Notice period for employee", "S. No.", "CTC (INR)", "Employer", "Designation", "Remarks", "Fixed pay"]) {
      const table = `| Document | ${name} |\n| --- | --- |\n| Lease | INR 500 [1] |`;
      expect(keepCitedSentences(table, leases).content, name).toBe(table);
    }
  });
  it("checks a heading only against the passages cited under it (review pass 3)", () => {
    const g = ground("Compare my offers", "Acme offer letter. Joining bonus of Rs. 1,00,000. CTC Rs. 18,00,000. Notice 3 months.", "Beta Labs offer letter. CTC ₹22,00,000.");
    const beta = "Beta Labs CTC is ₹22,00,000 [2].";
    expect(keepCitedSentences(`## Beta Labs joining bonus\n${beta}`, g).content).toBe(beta);
    expect(keepCitedSentences(`## Your 3 offer letters\n${beta}`, g).content).toBe(beta);
    expect(keepCitedSentences(`## Beta Labs\n${beta}`, g).content).toBe(`## Beta Labs\n${beta}`);
    const table = keepCitedSentences("| Company | CTC | Joining bonus Rs. 1,00,000 |\n| --- | --- | --- |\n| Acme | Rs. 18,00,000 | Rs. 1,00,000 [1] |", g).content;
    expect(table).not.toContain("| Joining bonus Rs");
    expect(table).toContain("| Acme | Rs. 18,00,000 | Rs. 1,00,000 [1] |");
  });

  it("keeps a 'the documents don't say' sentence only when it says nothing else", () => {
    const g = ground("Does Beta pay a bonus?", "Beta Labs offer letter. CTC ₹22,00,000.");
    const cited = "Beta Labs CTC is ₹22,00,000 [1].";
    expect(keepCitedSentences(`${cited} Beta Labs doesn't mention a bonus.`, g).content).toBe(`${cited} Beta Labs doesn't mention a bonus.`);
    for (const extra of ["Beta Labs doesn't mention a bonus, so go with Acme and negotiate hard.", "I couldn't find a bonus in Beta's letter; Beta Labs is known to pay 25% bonuses."]) {
      expect(keepCitedSentences(`${cited} ${extra}`, g).content, extra).toBe(cited);
    }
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
    for (const q of [
      "Does the lease list a notice period?",
      "Can I cancel at all?",
      "Is rent due each month?",
      "What is in the table on page 3?",
      "Who signs across from the tenant?",
      "What's in the table of contents?",
      "How does the rent compare to the market rate?",
      "comparison of base and variable pay in my offer",
      "Is rent due every month per lease?",
    ]) {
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
      "Which of my invoices are unpaid?",
      "List my invoices with their due dates",
      "How many contracts do I have?",
      "Go through every one of my contracts",
      "Summarize the documents I uploaded",
      "Show all my payslips",
      "all my salary slips with net pay",
      "Put the offers side by side",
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
