import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { chunkPages } from "../src/chunk.js";
import { extractText, ExtractionError, SUPPORTED_EXTENSIONS } from "../src/extract/index.js";
import { serialToDate } from "../src/extract/xlsx.js";
import { makeBlankPdf, makeCompoundFile, makeEncryptedPdf, makePptx, makeTablePdf, makeXlsx } from "./fixtures.js";
import { FakeModel, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");
const NO_TEXT = /no readable text.*scanned image.*OCR/is;

/** The error extractText throws for a file, so each case can check its message and code. */
async function failure(name: string, data: Buffer): Promise<ExtractionError> {
  try {
    await extractText(name, data);
  } catch (err) {
    if (err instanceof ExtractionError) return err;
    throw err;
  }
  throw new Error(`${name} was accepted`);
}

const pricingWorkbook = () =>
  makeXlsx([
    {
      name: "Pricing",
      rows: [
        ["Plan", "Monthly fee", "Support", "Annual"],
        ["Basic", 499, "Email only", false],
        [],
        ["Premium", 1200, { inline: "24x7 phone & chat" }, true],
        [{ rich: ["Enter", "prise"] }, 0.075, null, 3.14159],
      ],
      rowNumbers: [1, 2, 3, 5, 9],
    },
    { name: "Empty", rows: [] },
    {
      name: "R&D notes",
      rows: [
        ["Owner", "Due", "Kick-off", "Budget", "Stand-up", "Note"],
        // A date, a date and time, a currency-formatted number, a time, and a date typed as text.
        ["Asha", { serial: 46112, format: 14 }, { serial: 46112.5, format: "yyyy\\-mm\\-dd hh:mm" }, { serial: 1200.5, format: "#,##0.00" }, { serial: 0.375, format: 20 }, "2026-03-31"],
      ],
    },
  ]);

const deck = () =>
  makePptx([
    { texts: ["Q3 Business Review", "Prepared for the board"] },
    { texts: ["Agenda", "Revenue\nHiring"], notes: "Keep this slide under two minutes." },
    {
      texts: ["Pricing"],
      table: [
        ["Plan", "Monthly fee"],
        ["Premium", "INR 1,200"],
      ],
      notes: "Premium includes 24x7 phone support.\n\nMention the discount only if asked.",
    },
    { texts: [] },
    { texts: ["Thank you"] },
  ]);

describe("Excel workbooks (.xlsx)", () => {
  it("reads each sheet as its own page, named, with rows as 'a | b | c' lines", async () => {
    const { pages, warnings } = await extractText("pricing.xlsx", await pricingWorkbook());
    expect(warnings).toEqual([]);
    // Sheet 2 is empty, so it has no page, and sheet 3 keeps its tab position.
    expect(pages.map((p) => p.page)).toEqual([1, 3]);
    expect(pages[0].text).toBe(
      [
        "Sheet: Pricing",
        "Plan | Monthly fee | Support | Annual",
        "Basic | 499 | Email only | FALSE",
        "Premium | 1200 | 24x7 phone & chat | TRUE",
        "Enterprise | 0.075 |  | 3.14159",
      ].join("\n"),
    );
    expect(pages[1].text).toBe(
      "Sheet: R&D notes\nOwner | Due | Kick-off | Budget | Stand-up | Note\nAsha | 2026-03-31 | 2026-03-31 12:00 | 1200.5 | 09:00 | 2026-03-31",
    );
  });

  it("reads stored day counts as Excel does, in both date systems", () => {
    expect(serialToDate(1, "date", false)).toBe("1900-01-01");
    expect(serialToDate(59, "date", false)).toBe("1900-02-28");
    expect(serialToDate(61, "date", false)).toBe("1900-03-01");
    expect(serialToDate(46096, "date", false)).toBe("2026-03-15");
    expect(serialToDate(0, "date", true)).toBe("1904-01-01");
    expect(serialToDate(46096.75, "datetime", false)).toBe("2026-03-15 18:00");
    expect(serialToDate(0.5000115740740741, "time", false)).toBe("12:00:01");
    expect(serialToDate(-1, "date", false)).toBeUndefined();
  });

  it("keeps a row's header on a chunk that starts mid-table", async () => {
    const rows = [["Item", "Price"], ...Array.from({ length: 120 }, (_, i) => [`Widget number ${i}`, 1000 + i])];
    const { pages } = await extractText("items.xlsx", await makeXlsx([{ name: "Items", rows }]));
    const chunks = chunkPages(pages);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[1].text.startsWith("Item | Price\n")).toBe(true);
  });

  it("caps very large sheets and says so", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`Row ${i}`, i]);
    const { pages, warnings } = await extractText("big.xlsx", await makeXlsx([{ name: "Data", rows }]), { maxSpreadsheetRows: 10 });
    expect(pages[0].text.split("\n")).toHaveLength(11); // the sheet name and 10 rows
    expect(warnings.join(" ")).toMatch(/first 10 rows/);
  });

  it("rejects a workbook with no cell text", async () => {
    const err = await failure("blank.xlsx", await makeXlsx([{ name: "Sheet1", rows: [] }, { name: "Sheet2", rows: [[null, null]] }]));
    expect(err.code).toBe("no_text");
    expect(err.message).toMatch(NO_TEXT);
  });
});

describe("PowerPoint decks (.pptx)", () => {
  it("reads slides in deck order, numbers them, and marks speaker notes", async () => {
    const { pages } = await extractText("review.pptx", await deck());
    // Slide 4 has no text, so it has no page; the others keep their slide numbers.
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3, 5]);
    expect(pages[0].text).toBe("Slide 1\nQ3 Business Review\nPrepared for the board");
    expect(pages[1].text).toBe("Slide 2\nAgenda\nRevenue\nHiring\nSpeaker notes: Keep this slide under two minutes.");
    expect(pages[2].text).toBe(
      [
        "Slide 3",
        "Pricing",
        "Plan | Monthly fee",
        "Premium | INR 1,200",
        "Speaker notes: Premium includes 24x7 phone support.",
        "Mention the discount only if asked.",
      ].join("\n"),
    );
    expect(pages[3].text).toBe("Slide 5\nThank you");
    // Slide-number placeholders ("‹#›", or the number on the notes page) are not content.
    expect(pages.map((p) => p.text).join("\n")).not.toMatch(/‹#›/);
  });

  it("rejects a deck with no text on any slide", async () => {
    const err = await failure("pictures.pptx", await makePptx([{ texts: [] }, { texts: [""] }]));
    expect(err.code).toBe("no_text");
    expect(err.message).toMatch(NO_TEXT);
  });

  it("refuses decks over the page cap", async () => {
    const err = await extractText("long.pptx", await makePptx([{ texts: ["a"] }, { texts: ["b"] }, { texts: ["c"] }]), { maxPdfPages: 2 }).catch((e) => e);
    expect(err).toBeInstanceOf(ExtractionError);
    expect(err.code).toBe("too_many_pages");
    expect(err.message).toMatch(/3 slides; the limit is 2/);
  });
});

describe("web pages (.html, .htm)", () => {
  const page = `<!DOCTYPE html>
<html><head><title>Leave policy &ndash; 2026</title>
<style>body { color: red } .x::after { content: "STYLE TEXT" }</style>
<script>document.write("SCRIPT TEXT"); fetch("https://example.com/steal")</script>
</head>
<body onload="alert('ONLOAD')">
<!-- a comment that must not show -->
<noscript>NOSCRIPT TEXT</noscript>
<h1>Annual   leave</h1>
<p>Staff get <b>24 days</b>
   of paid leave &amp; 10 sick days.</p>
<ul><li>Carry over up to 5 days</li><li>Ask your manager&nbsp;first</li></ul>
<table>
  <tr><th>Grade</th><th>Days</th></tr>
  <tr><td><p>Associate</p></td><td>24</td></tr>
  <tr><td>Manager<td>28
</table>
<p>Prices in &#8377; and &#x20AC;; a literal &amp;lt;tag&amp;gt; stays text &mdash; really.</p>
<pre>line one
line two</pre>
<template><p>TEMPLATE TEXT</p></template>
</body></html>`;

  it("keeps headings, paragraphs, list items and table rows as lines and drops scripts", async () => {
    const { pages } = await extractText("policy.html", txt(page));
    expect(pages).toHaveLength(1);
    expect(pages[0].text).toBe(
      [
        "Leave policy – 2026",
        "Annual leave",
        "Staff get 24 days of paid leave & 10 sick days.",
        "- Carry over up to 5 days",
        "- Ask your manager first",
        "Grade | Days",
        "Associate | 24",
        "Manager | 28",
        "Prices in ₹ and €; a literal &lt;tag&gt; stays text — really.",
        "line one",
        "line two",
      ].join("\n"),
    );
    for (const hidden of ["STYLE TEXT", "SCRIPT TEXT", "ONLOAD", "NOSCRIPT", "comment", "TEMPLATE", "example.com"]) {
      expect(pages[0].text).not.toContain(hidden);
    }
  });

  it("reads .htm the same way and honours a declared legacy charset", async () => {
    const head = Buffer.from('<html><head><meta charset="windows-1252"></head><body><p>Fee: ', "latin1");
    // In windows-1252, 0x80 is the euro sign, 0x96 an en dash and 0xe9 "é"; none of them is valid UTF-8 on its own.
    const body = Buffer.concat([head, Buffer.from([0x80]), Buffer.from(" 40 ", "latin1"), Buffer.from([0x96]), Buffer.from(" caf\xe9</p></body></html>", "latin1")]);
    const { pages } = await extractText("fees.htm", body);
    expect(pages[0].text).toBe("Fee: € 40 – café");
  });

  it("never lets a stray or self-closing element hide the rest of the page", async () => {
    const html = "<html><head><title>Memo</title><meta charset=utf-8><body><embed src=movie.swf><p>After embed</p><svg/><p>After svg</p><button>Go</button><p>After button</p><iframe src=x><p>End</p>";
    const { pages } = await extractText("memo.html", txt(html));
    expect(pages[0].text).toBe("Memo\nAfter embed\nAfter svg\nAfter button\nEnd");
  });

  it("rejects a page with no visible text", async () => {
    const err = await failure("blank.html", txt("<html><head><script>var a = 'hidden';</script></head><body><div> </div><img src=x></body></html>"));
    expect(err.code).toBe("no_text");
    expect(err.message).toMatch(NO_TEXT);
  });
});

describe("files with no readable text", () => {
  it("rejects a scanned-style PDF, whitespace-only text, Markdown and CSV, and an empty Word document, all the same way", async () => {
    const doc = new JSZip();
    doc.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
    doc.file("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    doc.file("word/document.xml", '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>');
    const emptyDocx = await doc.generateAsync({ type: "nodebuffer" });

    const cases: [string, Buffer][] = [
      ["scan.pdf", await makeBlankPdf()],
      ["blank.txt", txt("  \n\t\n  ")],
      ["blank.md", txt("\n\n")],
      ["blank.csv", txt("\n \n")],
      ["blank.docx", emptyDocx],
    ];
    for (const [name, data] of cases) {
      const err = await failure(name, data);
      expect(err.code, name).toBe("no_text");
      expect(err.message, name).toMatch(NO_TEXT);
    }
  });

  it("still says a zero-byte file is empty", async () => {
    for (const name of ["a.pdf", "a.xlsx", "a.pptx", "a.html", "a.txt"]) {
      expect((await failure(name, Buffer.alloc(0))).message, name).toBe("This file is empty.");
    }
  });
});

describe("damaged, protected and misnamed files", () => {
  it("says a PDF is password-protected", async () => {
    const err = await failure("locked.pdf", makeEncryptedPdf());
    expect(err.code).toBe("encrypted");
    expect(err.message).toBe("This PDF is password-protected. Remove the password and upload it again.");
  });

  it("says a password-protected Office file is protected, and an old binary one is an old format", async () => {
    const locked = makeCompoundFile({ encrypted: true });
    const cases: [string, string][] = [
      ["budget.xlsx", "This Excel workbook is password-protected. Remove the password in Excel and upload it again."],
      ["deck.pptx", "This PowerPoint deck is password-protected. Remove the password in PowerPoint and upload it again."],
      ["memo.docx", "This Word document is password-protected. Remove the password in Word and upload it again."],
    ];
    for (const [name, message] of cases) {
      const err = await failure(name, locked);
      expect(err.code, name).toBe("encrypted");
      expect(err.message, name).toBe(message);
    }
    const old = await failure("budget.xlsx", makeCompoundFile({ encrypted: false }));
    expect(old.code).toBe("file_type");
    expect(old.message).toBe("This file is named .xlsx but is in an older Office format (like .xls). Save it as .xlsx and upload it again.");
  });

  it("names the older Office formats it can't read", async () => {
    const cases: [string, string][] = [
      ["memo.doc", "Older Word files (.doc) aren't supported. Save it as .docx and upload it again."],
      ["budget.xls", "Older Excel files (.xls) aren't supported. Save it as .xlsx and upload it again."],
      ["deck.ppt", "Older PowerPoint files (.ppt) aren't supported. Save it as .pptx and upload it again."],
    ];
    for (const [name, message] of cases) {
      const err = await failure(name, makeCompoundFile({ encrypted: false }));
      expect(err.code, name).toBe("file_type");
      expect(err.message, name).toBe(message);
    }
  });

  it("says a damaged zip can't be read, naming the type", async () => {
    const xlsx = await pricingWorkbook();
    const pptx = await deck();
    const cases: [string, Buffer, RegExp][] = [
      // A real file cut short, as by an interrupted download: the zip directory at the end is missing.
      ["cut.xlsx", xlsx.subarray(0, xlsx.length - 100), /could not be read as an Excel workbook \(\.xlsx\)\. It may be damaged/],
      ["cut.pptx", pptx.subarray(0, pptx.length - 100), /could not be read as a PowerPoint deck \(\.pptx\)\. It may be damaged/],
      // The right header and part name, but no zip structure at all.
      ["junk.xlsx", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), txt("xl/workbook.xml garbage garbage")]), /could not be read as an Excel workbook/],
      ["junk.docx", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), txt("word/document.xml garbage")]), /could not be read as a Word document/],
      ["junk.pdf", txt("%PDF-1.7\nthis is not really a pdf body"), /could not be read as a PDF\. It may be damaged/],
    ];
    for (const [name, data, message] of cases) {
      const err = await failure(name, data);
      expect(err.code, name).toBe("unreadable");
      expect(err.message, name).toMatch(message);
    }
  });

  it("says a workbook whose compressed data is corrupt can't be read, wherever the damage is", async () => {
    const xlsx = await makeXlsx([{ name: "A", rows: [["hello world", 1], ["more text here", 2]] }]);
    for (const at of [0.3, 0.5, 0.7]) {
      const broken = Buffer.from(xlsx);
      const i = Math.floor(broken.length * at);
      broken.fill(0xff, i, i + 20);
      const err = await failure("broken.xlsx", broken);
      expect(err.code, String(at)).toBe("unreadable");
      expect(err.message, String(at)).toMatch(/could not be read as an Excel workbook/);
    }
  });

  it("stops reading a part that unpacks to far more than its file size (a zip bomb)", async () => {
    const zip = await JSZip.loadAsync(await makeXlsx([{ name: "A", rows: [["x"]] }]));
    zip.file("xl/sharedStrings.xml", Buffer.alloc(70 * 1024 * 1024, 0x20));
    const bomb = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    expect(bomb.length).toBeLessThan(200 * 1024);
    const err = await failure("bomb.xlsx", bomb);
    expect(err.message).toBe("This file is too large to read once unpacked. Split it into smaller files.");
  });

  it("says when a file's content doesn't match its extension, and what it looks like", async () => {
    const xlsx = await pricingWorkbook();
    const pptx = await deck();
    const cases: [string, Buffer, string][] = [
      ["contract.pdf", txt("This is plain text, not a PDF."), "This file is named .pdf but isn't a PDF (it looks like plain text)."],
      ["notes.docx", txt("Meeting notes as plain text."), "This file is named .docx but isn't a Word document (it looks like plain text)."],
      ["sheet.xlsx", txt("a,b,c\n1,2,3"), "This file is named .xlsx but isn't an Excel workbook (it looks like plain text)."],
      ["deck.pptx", await makeTablePdf(), "This file is named .pptx but isn't a PowerPoint deck (it looks like a PDF)."],
      ["report.pdf", xlsx, "This file is named .pdf but isn't a PDF (it looks like an Excel workbook, .xlsx)."],
      ["numbers.xlsx", pptx, "This file is named .xlsx but isn't an Excel workbook (it looks like a PowerPoint deck, .pptx)."],
      ["page.html", xlsx, "This file is named .html but looks like an Excel workbook, .xlsx."],
      ["page.htm", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "This file is named .htm but looks like a PNG image."],
    ];
    for (const [name, data, message] of cases) {
      const err = await failure(name, data);
      expect(err.code, name).toBe("file_type");
      expect(err.message, name).toBe(message);
    }
  });

  it("still accepts a text file that mentions a PDF marker after its first line", async () => {
    const { pages } = await extractText("notes.md", txt("# File formats\nA PDF starts with %PDF- and a version number."));
    expect(pages[0].text).toContain("%PDF-");
  });

  it("lists every supported type when the type isn't one", async () => {
    expect(SUPPORTED_EXTENSIONS).toEqual([".pdf", ".docx", ".xlsx", ".pptx", ".html", ".htm", ".txt", ".md", ".csv"]);
    const err = await failure("photo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(err.code).toBe("file_type");
    expect(err.message).toBe("Unsupported file type. Upload a PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), HTML, text, Markdown or CSV file.");
  });
});

describe("uploading the new types through the API", () => {
  it("answers from a spreadsheet cell with a verified quote and the sheet number", async () => {
    const model = new FakeModel(quoteFirstMatch("Premium | 1200", "Premium costs 1200 a month."));
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    const up = await agent.post("/api/documents").attach("file", await pricingWorkbook(), "pricing.xlsx");
    expect(up.status).toBe(201);

    const answer = (await agent.post("/api/chat").send({ question: "How much is the Premium plan monthly fee?" })).body.messages[1];
    expect(answer.status).toBe("answered");
    expect(answer.content).toBe("Premium costs 1200 a month. [1]");
    expect(answer.sources[0]).toMatchObject({ kind: "cited", documentName: "pricing.xlsx", pageStart: 1, pageEnd: 1, quotes: ["Premium | 1200"] });
    // The sheet name and header row travel with the row the model sees.
    const seen = model.calls[0].sources.find((s) => s.text.includes("Premium | 1200"));
    expect(seen?.text).toContain("Sheet: Pricing\nPlan | Monthly fee | Support | Annual");
    // A document's page count is its sheet count, even with an empty sheet in the middle.
    expect((await agent.get("/api/documents")).body.documents[0].pages).toBe(3);
  });

  it("answers from a slide and from its speaker notes, citing the slide number", async () => {
    const model = new FakeModel(quoteFirstMatch("Premium includes 24x7 phone support", "Premium includes phone support at any hour."));
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    expect((await agent.post("/api/documents").attach("file", await deck(), "review.pptx")).status).toBe(201);

    const answer = (await agent.post("/api/chat").send({ question: "What support does Premium include?" })).body.messages[1];
    expect(answer.status).toBe("answered");
    expect(answer.sources[0]).toMatchObject({ kind: "cited", documentName: "review.pptx", pageStart: 3, pageEnd: 3 });
    expect((await agent.get("/api/documents")).body.documents[0].pages).toBe(5);

    model.answerer = quoteFirstMatch("Premium | INR 1,200", "Premium is INR 1,200.");
    const fromTable = (await agent.post("/api/chat").send({ question: "Premium monthly fee" })).body.messages[1];
    expect(fromTable.status).toBe("answered");
    expect(fromTable.sources[0]).toMatchObject({ pageStart: 3, quotes: ["Premium | INR 1,200"] });
  });

  it("answers from a web page and never shows its script text", async () => {
    const model = new FakeModel(quoteFirstMatch("24 days of paid leave", "Staff get 24 days of paid leave."));
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    const html = "<html><head><script>var secret = 'SCRIPT TEXT'</script></head><body><h1>Leave</h1><p>Staff get 24 days of paid leave.</p></body></html>";
    expect((await agent.post("/api/documents").attach("file", txt(html), "leave.html")).status).toBe(201);
    const answer = (await agent.post("/api/chat").send({ question: "How many days of paid leave?" })).body.messages[1];
    expect(answer.status).toBe("answered");
    expect(answer.sources[0]).toMatchObject({ documentName: "leave.html", pageStart: 1 });
    expect(JSON.stringify(model.calls)).not.toContain("SCRIPT TEXT");
  });

  it("reports each refusal as a 422 with its code and message, and stores nothing", async () => {
    const { app } = makeApp();
    const agent = await signUp(app, "a@example.com");
    const cases: [string, Buffer, string, RegExp][] = [
      ["scan.pdf", await makeBlankPdf(), "no_text", NO_TEXT],
      ["blank.xlsx", await makeXlsx([{ name: "Sheet1", rows: [] }]), "no_text", NO_TEXT],
      ["blank.pptx", await makePptx([{ texts: [] }]), "no_text", NO_TEXT],
      ["blank.html", txt("<html><body><script>x()</script></body></html>"), "no_text", NO_TEXT],
      ["locked.pdf", makeEncryptedPdf(), "encrypted", /password-protected/],
      ["locked.xlsx", makeCompoundFile({ encrypted: true }), "encrypted", /password-protected/],
      ["cut.xlsx", (await pricingWorkbook()).subarray(0, -100), "unreadable", /may be damaged/],
      ["notes.docx", txt("plain text"), "file_type", /isn't a Word document/],
      ["fake.pdf", txt("plain text"), "file_type", /isn't a PDF/],
      ["old.xls", makeCompoundFile({ encrypted: false }), "file_type", /Save it as \.xlsx/],
    ];
    for (const [name, data, code, message] of cases) {
      const res = await agent.post("/api/documents").attach("file", data, name);
      expect(res.status, name).toBe(422);
      expect(res.body.code, name).toBe(code);
      expect(res.body.error, name).toMatch(message);
    }
    expect((await agent.get("/api/documents")).body.documents).toHaveLength(0);
  });

  it("tells the web client every supported type, and names them when there's nothing to search", async () => {
    const { app } = makeApp();
    const agent = await signUp(app, "a@example.com");
    expect((await agent.get("/api/auth/me")).body.features.fileTypes).toEqual(SUPPORTED_EXTENSIONS);
    const answer = (await agent.post("/api/chat").send({ question: "What is the notice period?" })).body.messages[1];
    expect(answer.status).toBe("no_documents");
    expect(answer.content).toBe(
      "You haven't uploaded any documents yet. Upload a PDF, Word, Excel, PowerPoint, HTML, text, Markdown or CSV file and ask again.",
    );
  });

  it("keeps one user's spreadsheet away from another user", async () => {
    const model = new FakeModel(quoteFirstMatch("Premium | 1200", "Premium costs 1200."));
    const { app } = makeApp(model);
    const alice = await signUp(app, "alice@example.com");
    const bob = await signUp(app, "bob@example.com");
    const up = await alice.post("/api/documents").attach("file", await pricingWorkbook(), "pricing.xlsx");
    const docId = up.body.document.id;
    await bob.post("/api/documents").attach("file", await makeXlsx([{ name: "Groceries", rows: [["Apples", 3]] }]), "groceries.xlsx");

    expect((await bob.get("/api/documents")).body.documents.map((d: { name: string }) => d.name)).toEqual(["groceries.xlsx"]);
    expect((await bob.delete(`/api/documents/${docId}`)).status).toBe(404);
    const calls = model.calls.length;
    const bobAsk = (await bob.post("/api/chat").send({ question: "Premium monthly fee" })).body.messages[1];
    expect(bobAsk.status).not.toBe("answered");
    expect(JSON.stringify(model.calls.slice(calls))).not.toContain("Premium");
    const scoped = await bob.post("/api/chat").send({ question: "Premium monthly fee", documentIds: [docId] });
    expect(JSON.stringify(scoped.body)).not.toContain("1200");

    const aliceAsk = (await alice.post("/api/chat").send({ question: "Premium monthly fee" })).body.messages[1];
    expect(aliceAsk.status).toBe("answered");
  });
});
