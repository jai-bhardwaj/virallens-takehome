import { describe, expect, it } from "vitest";
import { chunkPages } from "../src/chunk.js";
import { itemsToLines } from "../src/extract/pdf.js";
import { htmlToText } from "../src/extract/docx.js";
import { normalizeForMatch, verifyAnswer, type RetrievedChunk } from "../src/rag.js";
import { toFtsQuery } from "../src/search.js";

describe("pdf line rebuilding", () => {
  it("joins words on a baseline and separates columns with pipes", () => {
    const lines = itemsToLines([
      { str: "INR 499", x: 220, y: 700, width: 40, height: 11 },
      { str: "Basic", x: 50, y: 700, width: 30, height: 11 },
      { str: "Email only", x: 390, y: 700.5, width: 55, height: 11 },
      { str: "Pricing", x: 50, y: 740, width: 40, height: 14 },
    ]);
    expect(lines).toEqual(["Pricing", "Basic | INR 499 | Email only"]);
  });
});

describe("chunking", () => {
  it("repeats a table's header row when a chunk starts inside the table", () => {
    const rows = Array.from({ length: 80 }, (_, i) => `Item ${i} | ${i * 10} | warehouse ${i % 3}`);
    const chunks = chunkPages([{ page: 4, text: ["Inventory", "Name | Qty | Location", ...rows].join("\n") }], 400);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks.slice(1)) expect(c.text.startsWith("Name | Qty | Location\n")).toBe(true);
    expect(chunks.every((c) => c.pageStart === 4)).toBe(true);
  });

  it("starts a new chunk at each page so citations name one page", () => {
    const chunks = chunkPages(
      [
        { page: 1, text: "a".repeat(300) },
        { page: 2, text: "b".repeat(300) },
      ],
      1200,
    );
    expect(chunks.map((c) => [c.pageStart, c.pageEnd])).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });
});

describe("docx html", () => {
  it("keeps tables as rows when mammoth wraps cells in paragraphs", () => {
    const html =
      "<p>Leave</p><table><tr><td><p>Type</p></td><td><p>Days</p></td></tr><tr><td><p>Sick</p><p>(paid)</p></td><td><p>8</p></td></tr></table>";
    expect(htmlToText(html)).toBe("Leave\nType | Days\nSick (paid) | 8");
  });

  it("keeps tables as rows", () => {
    expect(htmlToText("<p>Fees</p><table><tr><td>Plan</td><td>Fee</td></tr><tr><td>Gold</td><td>&amp; 5</td></tr></table>")).toBe(
      "Fees\nPlan | Fee\nGold | & 5",
    );
  });

  it("decodes entities once, so text that is itself an entity stays as written", () => {
    // mammoth escapes the document's own "&" as "&amp;"; a second pass turned "&#65;" into "A".
    expect(htmlToText("<p>Write &amp;#65; or &amp;amp; literally</p>")).toBe("Write &#65; or &amp; literally");
  });

  it("doesn't fail on a number that is no character", () => {
    expect(htmlToText("<p>Code &#99999999; and &amp;#99999999;</p>")).toBe("Code and &#99999999;");
  });
});

describe("search query", () => {
  it("drops stopwords and quotes terms so user text can't inject FTS syntax", () => {
    expect(toFtsQuery('What is the "notice" period? OR NEAR(')).toBe('"notice" OR "period" OR "near"');
    expect(toFtsQuery("what is the")).toBeUndefined();
  });
});

describe("quote verification", () => {
  const chunk = (text: string): RetrievedChunk => ({
    chunkId: "c", documentId: "d", documentName: "n", version: 1, pageStart: 1, pageEnd: 1, text,
  });

  it("tolerates whitespace, case, curly quotes and table pipes", () => {
    expect(normalizeForMatch("The  “Fee”\n| is")).toBe(normalizeForMatch('the "fee" is'));
  });

  it("renumbers kept citations in order of use", () => {
    const labelled = new Map([
      ["S1", chunk("Alpha is one.")],
      ["S2", chunk("Beta is two.")],
    ]);
    const out = verifyAnswer(
      {
        status: "answered",
        answer: "Beta is two [S2]. Alpha is one [S1, S2].",
        citations: [
          { source: "S2", quote: "Beta is two" },
          { source: "S1", quote: "alpha is ONE" },
        ],
      },
      labelled,
    );
    expect(out.content).toBe("Beta is two [1]. Alpha is one [2][1].");
    expect(out.sources.map((s) => s.quotes[0])).toEqual(["Beta is two", "alpha is ONE"]);
  });

  it("accepts a quote copied from the escaped prompt text, and stores it as the document says it", () => {
    // The model reads passages escaped inside <source> tags, so "Terms & Conditions" reaches it as
    // "Terms &amp; Conditions". Copying exactly what it saw must still verify against the real text.
    const labelled = new Map([["S1", chunk("All orders follow the Terms & Conditions where fees < INR 5,000.")]]);
    const out = verifyAnswer(
      {
        status: "answered",
        answer: "Orders follow the terms [S1].",
        citations: [{ source: "S1", quote: "the Terms &amp; Conditions where fees &lt; INR 5,000" }],
      },
      labelled,
    );
    expect(out.verified).toBe(true);
    expect(out.sources[0].quotes).toEqual(["the Terms & Conditions where fees < INR 5,000"]);
  });

  it("still rejects an escaped quote whose words aren't in the passage", () => {
    const labelled = new Map([["S1", chunk("All orders follow the Terms & Conditions.")]]);
    const out = verifyAnswer(
      { status: "answered", answer: "Refunds are allowed [S1].", citations: [{ source: "S1", quote: "Refunds &amp; returns" }] },
      labelled,
    );
    expect(out.verified).toBe(false);
  });
});
