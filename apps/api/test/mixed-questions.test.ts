import { describe, expect, it } from "vitest";
import { insertUser } from "../src/auth.js";
import { openDb } from "../src/db.js";
import { ingest } from "../src/documents.js";
import { detectFollowUp } from "../src/followup.js";
import type { ModelAnswer, SourceForModel, Turn } from "../src/model.js";
import { answerQuestion, MESSAGES } from "../src/rag.js";
import { wrongWorking } from "../src/lib/arith.js";
import { isPlainSuggestion, keepCitedSentences } from "../src/sentences.js";
import { FakeModel } from "./helpers.js";

/**
 * Questions where the documents answer part and the rest needs outside knowledge or
 * arithmetic, like "which offer gives me the most in-hand after taxes?" after a table of
 * offer letters. The documents hold the pay; tax rates are not in them.
 */
const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text), mimetype: "text/plain", size: text.length });

const LETTERS = {
  "offer-granite-infra.txt":
    "Offer of employment. Granite Infra is pleased to offer you the role of Sales Executive (S2). Fixed pay: INR 44,00,000 per annum. Annual CTC: INR 48,40,000, which includes a performance bonus of INR 4,40,000. Employer PF contribution is part of the fixed pay.",
  "offer-marigold-retail.txt":
    "Offer of employment. Marigold Retail offers you the role of HR Business Partner (H2). Fixed pay: INR 26,00,000 per annum. Annual CTC: INR 31,20,000.",
  "offer-harbor-data.txt":
    "Offer of employment. Harbor Data offers you the role of Backend Engineer (L3) in Singapore. Fixed pay: SGD 136,000 per annum. Annual CTC: SGD 136,000.",
};

async function seed() {
  const db = openDb(":memory:");
  const alice = insertUser(db, "alice@example.com", "x");
  const bob = insertUser(db, "bob@example.com", "x");
  for (const [name, text] of Object.entries(LETTERS)) await ingest({ db }, alice, file(name, text));
  // Bob has a richer offer that must never reach Alice's answer.
  await ingest({ db }, bob, file("bob-offer.txt", "Offer of employment. Fixed pay: INR 99,00,000 per annum. Annual CTC: INR 99,00,000."));
  return { db, alice };
}

const TABLE_TURNS: Turn[] = [
  { role: "user", content: "Make a table of all my offer letters with company, role, fixed pay and CTC" },
  {
    role: "assistant",
    content: "| Company | Role | Fixed pay | Annual CTC |\n| --- | --- | --- | --- |\n| Granite Infra | Sales Executive (S2) | INR 44,00,000 | INR 48,40,000 [1] |\n| Marigold Retail | HR Business Partner (H2) | INR 26,00,000 | INR 31,20,000 [2] |\n| Harbor Data | Backend Engineer (L3) | SGD 136,000 | SGD 136,000 [3] |",
  },
];

const label = (sources: SourceForModel[], doc: string) => sources.find((s) => s.documentName === doc)?.label ?? "S99";

/** What a good model does with the in-hand question: ranks by the pay the letters state, shows its working, and names what is missing and what to upload. */
const inHandAnswer = ({ sources }: { sources: SourceForModel[] }): ModelAnswer => {
  const g = label(sources, "offer-granite-infra.txt");
  const m = label(sources, "offer-marigold-retail.txt");
  const h = label(sources, "offer-harbor-data.txt");
  return {
    status: "partial",
    answer: [
      `Among the INR offers, Granite Infra pays the most fixed pay, **INR 44,00,000** a year [${g}], against INR 26,00,000 at Marigold Retail [${m}].`,
      `Granite Infra's CTC adds a performance bonus: 44,00,000 + 4,40,000 = 48,40,000 [${g}].`,
      `Harbor Data pays SGD 136,000 [${h}], which can't be compared with INR pay without an exchange rate.`,
      "Your documents don't state tax rates or in-hand pay.",
      "To get exact in-hand pay, upload a payslip or a salary breakup from each company.",
    ].join("\n\n"),
    citations: [
      { source: g, quote: "Fixed pay: INR 44,00,000 per annum" },
      { source: g, quote: "performance bonus of INR 4,40,000" },
      { source: m, quote: "Fixed pay: INR 26,00,000 per annum" },
      { source: h, quote: "Fixed pay: SGD 136,000 per annum" },
    ],
  };
};

describe("questions the documents answer only in part", () => {
  it("reads 'Which will give me most amount of in-hand after taxes' as a follow-up to the offer table", () => {
    expect(detectFollowUp("Which will give me most amount of in-hand after taxes", TABLE_TURNS)).toMatchObject({ isFollowUp: true, cue: true });
    expect(detectFollowUp("Which one pays better?", TABLE_TURNS).cue).toBe(true);
    // A question with its own subject is not pulled toward the previous turn.
    expect(detectFollowUp("Which law governs disputes between the parties under the master agreement?", TABLE_TURNS).isFollowUp).toBe(false);
  });

  it("answers the in-hand follow-up from every offer letter instead of refusing", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(inHandAnswer);
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "Which will give me most amount of in-hand after taxes", TABLE_TURNS);
    expect(model.calls).toHaveLength(1);
    const sent = model.calls[0].sources.map((s) => s.documentName).sort();
    expect(sent).toEqual(Object.keys(LETTERS).sort());
    expect(sent.some((n) => n.startsWith("bob"))).toBe(false);
    expect(r.status).toBe("partial");
    // The cited ranking and the working stay; the missing part and the next step are said plainly.
    expect(r.content).toContain("Granite Infra pays the most fixed pay");
    expect(r.content).toContain("44,00,000 + 4,40,000 = 48,40,000");
    expect(r.content).toContain("Your documents don't state tax rates or in-hand pay.");
    expect(r.content).toContain("upload a payslip or a salary breakup");
    expect(r.sources.length).toBe(3);
  });

  it("drops a tax or take-home figure the model adds from general knowledge, since no document backs it", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel((input) => {
      const a = inHandAnswer(input);
      return { ...a, answer: `${a.answer}\n\nAfter tax under the new regime that is about INR 33,70,000 a year in hand.` };
    });
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "Which will give me most amount of in-hand after taxes", TABLE_TURNS);
    expect(r.status).toBe("partial");
    expect(r.content).not.toContain("33,70,000");
    expect(r.content).toContain("Granite Infra pays the most fixed pay");
  });

  it("drops a sentence whose working is wrong", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel((input) => {
      const a = inHandAnswer(input);
      return {
        ...a,
        answer: a.answer.replace("44,00,000 + 4,40,000 = 48,40,000", "44,00,000 + 4,40,000 = 49,40,000"),
      };
    });
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "Which will give me most amount of in-hand after taxes", TABLE_TURNS);
    expect(r.status).toBe("partial");
    expect(r.content).not.toContain("49,40,000");
    expect(r.content).toContain("Granite Infra pays the most fixed pay");
  });

  it("works out sums and differences from document figures and shows the working", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(({ sources }) => {
      const g = label(sources, "offer-granite-infra.txt");
      const m = label(sources, "offer-marigold-retail.txt");
      return {
        status: "answered",
        answer: `Granite Infra's fixed pay is higher by 44,00,000 - 26,00,000 = **18,00,000** a year [${g}][${m}].`,
        citations: [
          { source: g, quote: "Fixed pay: INR 44,00,000 per annum" },
          { source: m, quote: "Fixed pay: INR 26,00,000 per annum" },
        ],
      };
    });
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "How much more fixed pay does Granite Infra offer than Marigold Retail?", []);
    expect(r.status).toBe("answered");
    expect(r.content).toContain("44,00,000 - 26,00,000 = **18,00,000**");
  });

  it("says what is missing and what to try when nothing in the documents answers", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(() => ({ status: "not_found", answer: "", citations: [] }));
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "What is the capital of Peru's tax office address?", []);
    expect(r.status).toBe("not_found");
    expect(r.content).not.toBe("I couldn't find this in your documents, so I won't guess.");
    expect(r.content).toBe(MESSAGES.notFound);
    expect(r.content).toMatch(/upload/i);
  });
});

describe("arithmetic and next-step checks", () => {
  it("recomputes the working an answer shows", () => {
    expect(wrongWorking("44,00,000 + 4,40,000 = 48,40,000")).toEqual([]);
    expect(wrongWorking("Taxable: 44,00,000 - 75,000 = 43,25,000")).toEqual([]);
    expect(wrongWorking("**18,00,000** is 44,00,000 - 26,00,000 = **18,00,000**")).toEqual([]);
    expect(wrongWorking("30% of 10,00,000 = 3,00,000")).toEqual([]);
    expect(wrongWorking("136,000 / 12 = 11,333.3")).toEqual([]);
    expect(wrongWorking("2 + 3 × 4 = 14")).toEqual([]);
    expect(wrongWorking("44,00,000 + 4,40,000 = 49,40,000")).toHaveLength(1);
    expect(wrongWorking("136,000 / 12 = 11,400")).toHaveLength(1);
    // Dates and ranges aren't sums.
    expect(wrongWorking("FY 2026-27, pages 3-4")).toEqual([]);
  });

  it("keeps a plain next step without a citation, but not one that slips in a claim", () => {
    expect(isPlainSuggestion("To get exact in-hand pay, upload a payslip or a salary breakup from each company.")).toBe(true);
    expect(isPlainSuggestion("Upload the signed lease.")).toBe(true);
    expect(isPlainSuggestion("Upload Granite's payslip, which shows the highest pay.")).toBe(false);
    expect(isPlainSuggestion("To compare, upload the 2025 lease.")).toBe(false);
    expect(isPlainSuggestion("Upload nothing because Granite pays more.")).toBe(false);
    const kept = keepCitedSentences("Granite pays INR 44,00,000 [1].\n\nUpload the payslips.\n\nGranite is the best choice.", { question: "q", sources: new Map() });
    expect(kept.content).toBe("Granite pays INR 44,00,000 [1].\n\nUpload the payslips.");
  });
});

describe("chat history sent with a question", () => {
  it("leaves out a question whose answer was refused, so asking it again still follows the last answer", async () => {
    const { answeredTurns } = await import("../src/chats.js");
    const turns = answeredTurns([
      { role: "user", content: "Can I get a table of all my offer letters with CTC and pay?", status: null },
      { role: "assistant", content: "| Company | CTC |", status: "answered" },
      { role: "user", content: "Which will give me most amount of in-hand after taxes", status: null },
      { role: "assistant", content: "I couldn't find this in your documents, so I won't guess.", status: "not_found" },
    ]);
    expect(turns).toEqual([
      { role: "user", content: "Can I get a table of all my offer letters with CTC and pay?" },
      { role: "assistant", content: "| Company | CTC |" },
    ]);
    // The retry is read as a follow-up of the table question, not of the refused one.
    expect(detectFollowUp("Which will give me most amount of in-hand after taxes", turns).previous).toContain("offer letters");
  });

  it("keeps at most the last three answered exchanges, and a partial answer counts", async () => {
    const { answeredTurns } = await import("../src/chats.js");
    const rows = Array.from({ length: 5 }, (_, i) => [
      { role: "user" as const, content: `q${i}`, status: null },
      { role: "assistant" as const, content: `a${i}`, status: i === 4 ? "partial" : "answered" },
    ]).flat();
    expect(answeredTurns(rows).map((t) => t.content)).toEqual(["q2", "a2", "q3", "a3", "q4", "a4"]);
  });
});

describe("the passage shown with a cited source", () => {
  it("shows the quoted words even when they sit past the start of a long passage", async () => {
    const { excerptFor } = await import("../src/rag.js");
    const rows = Array.from({ length: 40 }, (_, i) => `Month ${i + 1} | ${1000 + i} | ${2000 + i}`).join("\n");
    const text = `Table 231: Shipments\n${rows}\nNote 231.1: The Pune Chakan warehouse lease runs until 31 March 2031 at an annual rent of INR 3,84,50,000.\nFigures are unaudited.`;
    const shown = excerptFor(text, ["annual rent of INR 3,84,50,000"]);
    expect(shown).toContain("annual rent of INR 3,84,50,000");
    expect(shown.startsWith("…")).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(702);
    // A quote near the start keeps the start, as before.
    expect(excerptFor(text, ["Table 231"])).toBe(`${text.slice(0, 700)}…`);
    // A short passage is shown whole.
    expect(excerptFor("Fees are billed quarterly.", ["billed quarterly"])).toBe("Fees are billed quarterly.");
  });
});

describe("one long file in scope", () => {
  it("still sends the short files whole, so a table of every letter has every figure", async () => {
    const db = openDb(":memory:");
    const alice = insertUser(db, "alice@example.com", "x");
    // Each letter puts its pay on a second, separate passage, after a long first part.
    // Like the real sample letters: a benefits passage that says "pay" more often than the compensation table does.
    const filler = "Benefits: term life cover of 3x annual fixed pay, pay reviews every year, pay slips each month and paid leave. ".repeat(25);
    const companies = ["Granite Infra", "Marigold Retail", "Kestrel Cloud", "Orchid Fintech", "Saffron Foods", "Atlas Mobility"];
    for (const c of companies) {
      const pages = `${filler}\f Compensation\nFixed base salary: INR ${companies.indexOf(c) + 20},00,000. Total target annual: INR ${companies.indexOf(c) + 22},00,000.`;
      await ingest({ db }, alice, file(`offer-${c.toLowerCase().replace(/ /g, "-")}.txt`, `Offer letter from ${c}.\n${pages}`));
    }
    // A long report that mentions offers and tables, far over the whole-document budget.
    const report = Array.from({ length: 400 }, (_, i) => `Table ${i}: offer volumes by month. ${"Shipments rose in every region this quarter. ".repeat(20)}`).join("\n\n");
    await ingest({ db }, alice, file("annual-report.txt", report));
    const model = new FakeModel(() => ({ status: "not_found", answer: "x", citations: [] }));
    await answerQuestion({ db, model, options: { wholeDocument: true, wholeDocumentMaxTokens: 30_000 } }, alice, "Make a table of all my offer letters with their CTC and pay", []);
    const sent = model.calls[0].sources;
    for (const c of companies) {
      const fromLetter = sent.filter((s) => s.documentName.includes(c.toLowerCase().replace(/ /g, "-")));
      expect(fromLetter.some((s) => s.text.includes("Fixed base salary")), c).toBe(true);
    }
    // The long report is not sent whole: at most a few of its passages.
    expect(sent.filter((s) => s.documentName === "annual-report.txt").length).toBeLessThanOrEqual(3);
  });
});

describe("what's-missing lines with a list in them", () => {
  it("keeps an absence or next-step line that lists several things", async () => {
    const ground = { question: "Which will give me the most in-hand after taxes?", sources: new Map([[1, "offer.pdf | Fixed base salary: INR 44,00,000"]]) };
    const answer = [
      "Granite Infra pays the most, INR 44,00,000 [1].",
      "Your offer letters don't state tax rates, deductions or in-hand pay.",
      "To get exact in-hand pay, upload a payslip, salary breakup or tax estimate from each company.",
    ].join("\n");
    const kept = keepCitedSentences(answer, ground).content;
    expect(kept).toContain("don't state tax rates, deductions or in-hand pay.");
    expect(kept).toContain("upload a payslip, salary breakup or tax estimate");
  });

  it("still drops a line that joins a claim onto the absence", () => {
    const ground = { question: "q", sources: new Map([[1, "offer.pdf | text"]]) };
    const kept = keepCitedSentences("Pay is INR 1 [1].\nYour documents don't state tax rates, so Granite Infra is best.", ground).content;
    expect(kept).not.toContain("Granite Infra is best");
    expect(isPlainSuggestion("To get in-hand pay, upload a payslip, which shows tax.")).toBe(false);
  });
});

describe("table column names with a note in brackets", () => {
  const ground = {
    question: "can I get a tabular information about my all the offer letters with their ctc and pay?",
    sources: new Map([
      [1, "a.pdf | Fixed base salary INR 44,00,000 Total target annual pay INR 48,40,000"],
      [2, "b.pdf | Fixed base salary SGD 86,000 Total target annual pay SGD 98,900"],
    ]),
  };
  const table = (h1: string, h2: string) =>
    `| Company | ${h1} | ${h2} |\n| --- | --- | --- |\n| Granite Infra | INR 44,00,000 | INR 48,40,000 [1] |\n| Harbor Data | SGD 86,000 | SGD 98,900 [2] |`;
  it("keeps a quoted name whose bracket says the currency varies or is as written", () => {
    for (const [a, b] of [
      ["Fixed base salary (as written)", "Total target annual pay (as written)"],
      ["Fixed base salary (INR / SGD)", "Total target annual pay (INR or SGD)"],
      ["Fixed base salary (currency as stated)", "Total target annual pay (as stated)"],
    ]) {
      const kept = keepCitedSentences(table(a, b), ground).content;
      expect(kept.split("\n")[0], a).toContain(a);
      expect(kept.split("\n")[0], b).toContain(b);
    }
  });
  it("still blanks a column name that states a finding", () => {
    const kept = keepCitedSentences(table("Best offer (INR)", "Total target annual pay (highest first)"), ground).content;
    expect(kept.split("\n")[0]).not.toContain("Best offer");
    expect(kept.split("\n")[0]).not.toContain("highest");
  });
});

describe("figures the documents don't hold: exchange rates and living costs", () => {
  const RATE_TURNS: Turn[] = [
    ...TABLE_TURNS,
    { role: "user", content: "Which will give me most amount of in-hand after taxes" },
    {
      role: "assistant",
      content: "Granite Infra pays the most fixed pay, INR 44,00,000 [1].\n\nYour documents don't state an SGD to INR rate.\n\nTo compare them in INR, ask again with your SGD to INR rate.",
    },
  ];

  /** A model that converts Harbor Data's SGD pay with the rate in `rate` and shows the working. */
  const converts = (rate: string, result: string) => ({ sources }: { sources: SourceForModel[] }): ModelAnswer => {
    const g = label(sources, "offer-granite-infra.txt");
    const h = label(sources, "offer-harbor-data.txt");
    return {
      status: "partial",
      answer: [
        `Harbor Data pays the most: SGD 136,000 × ${rate} = **INR ${result}** a year (your rate) [${h}].`,
        `Granite Infra is next at INR 44,00,000 [${g}].`,
        "Your documents don't state tax rates or living costs for these cities.",
        "To compare pay across cities, upload a cost-of-living sheet or ask again with your own figures.",
      ].join("\n\n"),
      citations: [
        { source: h, quote: "Fixed pay: SGD 136,000 per annum" },
        { source: g, quote: "Fixed pay: INR 44,00,000 per annum" },
      ],
    };
  };

  it("reads a message that gives a rate as a follow-up to the last answer", () => {
    expect(detectFollowUp("Use 1 SGD = 64 INR", RATE_TURNS)).toMatchObject({ isFollowUp: true, cue: true });
    expect(detectFollowUp("Assume rent of INR 40,000 a month in Bengaluru and rank them again", RATE_TURNS).cue).toBe(true);
  });

  it("converts with the rate the user gave, showing the working", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(converts("64", "87,04,000"));
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "Use 1 SGD = 64 INR", RATE_TURNS);
    expect(r.status).toBe("partial");
    expect(r.content).toContain("SGD 136,000 × 64 = **INR 87,04,000**");
    expect(r.content).toContain("Granite Infra is next at INR 44,00,000");
    expect(r.content).toContain("Your documents don't state tax rates or living costs for these cities.");
    expect(r.content).toContain("To compare pay across cities, upload a cost-of-living sheet or ask again with your own figures.");
  });

  it("drops a conversion whose rate the user never gave, keeping the rest", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(converts("63.5", "86,36,000"));
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "Which will give me most amount of in-hand after taxes", TABLE_TURNS);
    expect(r.content).not.toContain("86,36,000");
    expect(r.content).not.toContain("63.5");
    expect(r.content).toContain("Granite Infra is next at INR 44,00,000");
  });

  it("drops a converted amount written without working", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel((input) => {
      const a = converts("64", "87,04,000")(input);
      return { ...a, answer: a.answer.replace("SGD 136,000 × 64 = **INR 87,04,000**", "SGD 136,000 (about **INR 1,02,00,000**)") };
    });
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "Use 1 SGD = 64 INR", RATE_TURNS);
    expect(r.content).not.toContain("1,02,00,000");
    expect(r.content).toContain("Granite Infra is next");
  });

  it("drops a conversion with the user's rate but wrong arithmetic", async () => {
    const { db, alice } = await seed();
    const model = new FakeModel(converts("64", "88,04,000"));
    const r = await answerQuestion({ db, model, options: { wholeDocument: false } }, alice, "Use 1 SGD = 64 INR", RATE_TURNS);
    expect(r.content).not.toContain("88,04,000");
    expect(r.content).toContain("Granite Infra is next");
  });

  it("uses a living cost the user gave and drops one the model supplied", async () => {
    const { db, alice } = await seed();
    const answer = (rent: string, result: string) =>
      new FakeModel(({ sources }) => {
        const g = label(sources, "offer-granite-infra.txt");
        return {
          status: "partial",
          answer: `After rent, Granite Infra leaves 44,00,000 - ${rent} = INR ${result} a year [${g}].`,
          citations: [{ source: g, quote: "Fixed pay: INR 44,00,000 per annum" }],
        };
      });
    const given = await answerQuestion(
      { db, model: answer("4,80,000", "39,20,000"), options: { wholeDocument: false } },
      alice,
      "Assume my rent is INR 4,80,000 a year. How much does Granite Infra leave after rent?",
      [],
    );
    expect(given.content).toContain("44,00,000 - 4,80,000 = INR 39,20,000");
    const guessed = await answerQuestion(
      { db, model: answer("3,60,000", "40,40,000"), options: { wholeDocument: false } },
      alice,
      "How much of Granite Infra's fixed pay is left after rent?",
      [],
    );
    // The model read the letters (the question is about them), and its own rent figure is dropped.
    expect(guessed.status).toBe("unverified");
    expect(guessed.content).not.toContain("40,40,000");
  });

  it("finds amounts and working that come from nowhere", async () => {
    const { ungroundedFigures } = await import("../src/lib/figures.js");
    const ground = "Fixed pay: INR 44,00,000 per annum. Fixed pay: SGD 136,000. Use 1 SGD = 64 INR. Bonus 10%.";
    expect(ungroundedFigures("Granite pays INR 44,00,000 [1].", ground)).toEqual([]);
    expect(ungroundedFigures("SGD 136,000 × 64 = INR 87,04,000 [1].", ground)).toEqual([]);
    expect(ungroundedFigures("A bonus of 10% of 44,00,000 = 4,40,000 [1], so INR 4,40,000 more.", ground)).toEqual([]);
    expect(ungroundedFigures("Monthly: 44,00,000 / 12 = 3,66,667 [1].", ground)).toEqual([]);
    expect(ungroundedFigures("Granite pays INR 44 lakh [1].", ground)).toEqual([]);
    expect(ungroundedFigures("That is about INR 87,00,000 [1].", ground)).toEqual(["INR 87,00,000"]);
    expect(ungroundedFigures("SGD 136,000 × 63.5 = INR 86,36,000 [1].", ground)).toEqual(["SGD 136,000 × 63.5 = INR 86,36,000", "INR 86,36,000"]);
    expect(ungroundedFigures("Take-home is ₹33,70,000 [1].", ground)).toEqual(["₹33,70,000"]);
    // Page numbers, dates and counts carry no currency, so they are not amounts.
    expect(ungroundedFigures("See page 231, dated 31 March 2031, 20 letters [1].", ground)).toEqual([]);
  });

  it("checks working written with currencies", () => {
    expect(wrongWorking("SGD 136,000 × 64 = INR 87,04,000")).toEqual([]);
    expect(wrongWorking("136,000 SGD x 64 = 87,04,000 INR")).toEqual([]);
    expect(wrongWorking("SGD 136,000 × 64 = INR 88,04,000")).toHaveLength(1);
  });

  it("keeps the plain next steps for a missing rate or living costs", () => {
    expect(isPlainSuggestion("To compare them in INR, ask again with your SGD to INR rate.")).toBe(true);
    expect(isPlainSuggestion("To compare pay across cities, upload a cost-of-living sheet or ask again with your own figures.")).toBe(true);
    expect(isPlainSuggestion("To compare them in INR, ask again with a rate of 64.")).toBe(false);
    const kept = keepCitedSentences("Granite pays INR 44,00,000 [1].\n\nYour documents don't state an SGD to INR rate.", { question: "q", sources: new Map() });
    expect(kept.content).toContain("Your documents don't state an SGD to INR rate.");
  });
});
