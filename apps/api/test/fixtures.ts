import { PDFDocument, StandardFonts } from "pdf-lib";
import JSZip from "jszip";

/** Builds a small PDF with a heading, a paragraph and a 3-column table on page 2. */
export async function makeTablePdf(opts: { price?: string } = {}): Promise<Buffer> {
  const price = opts.price ?? "1,200";
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);

  const p1 = pdf.addPage([595, 842]);
  p1.drawText("Acme Service Agreement", { x: 50, y: 780, size: 18, font });
  p1.drawText("Either party may terminate this agreement with thirty days written notice.", { x: 50, y: 740, size: 11, font });

  const p2 = pdf.addPage([595, 842]);
  p2.drawText("Pricing schedule", { x: 50, y: 780, size: 14, font });
  const rows = [
    ["Plan", "Monthly fee", "Support hours"],
    ["Basic", "INR 499", "Email only"],
    ["Premium", `INR ${price}`, "24x7 phone"],
  ];
  rows.forEach((row, i) => {
    const y = 740 - i * 20;
    row.forEach((cell, j) => p2.drawText(cell, { x: 50 + j * 170, y, size: 11, font }));
  });
  return Buffer.from(await pdf.save());
}

/** A one-page PDF with a drawn box and no text layer, like a scanned page. */
export async function makeBlankPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  page.drawRectangle({ x: 50, y: 50, width: 495, height: 742, borderWidth: 2 });
  return Buffer.from(await pdf.save());
}

/**
 * A PDF that needs a password to open: a standard security handler whose check values
 * don't match the empty password. Written by hand because pdf-lib can't encrypt.
 */
export function makeEncryptedPdf(): Buffer {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
    `<< /Filter /Standard /V 1 /R 2 /O <${"ab".repeat(32)}> /U <${"cd".repeat(32)}> /P -4 >>`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<${"01".repeat(16)}> <${"01".repeat(16)}>] >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/**
 * The start of an OLE compound file, the container of old .doc/.xls/.ppt files and of
 * password-protected .docx/.xlsx/.pptx (which hold an "EncryptedPackage" stream).
 */
export function makeCompoundFile(opts: { encrypted: boolean }): Buffer {
  const header = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header);
  const name = Buffer.from(opts.encrypted ? "EncryptedPackage" : "WordDocument", "utf16le");
  return Buffer.concat([header, name, Buffer.alloc(64)]);
}

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

/**
 * A cell: a string (shared), { inline } (an inline string), a number, a boolean, null for a gap,
 * or { serial, format }: a stored number shown with a number format (a built-in id or a code).
 */
export type XlsxCell = string | number | boolean | null | { inline: string } | { rich: string[] } | { serial: number; format: number | string };
export interface XlsxSheet {
  name: string;
  rows: XlsxCell[][];
  /** Row numbers to write, when rows should skip numbers (an empty row in between). Defaults to 1, 2, 3… */
  rowNumbers?: number[];
}

const colName = (i: number) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** Builds a real .xlsx (a zip of SpreadsheetML parts) with shared strings, inline strings, numbers and booleans. */
export async function makeXlsx(sheets: XlsxSheet[]): Promise<Buffer> {
  const zip = new JSZip();
  const shared: string[] = [];
  const sharedXml: string[] = [];
  const sharedIndex = (key: string, xml: string) => {
    let i = shared.indexOf(key);
    if (i === -1) {
      i = shared.push(key) - 1;
      sharedXml.push(xml);
    }
    return i;
  };
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
  );
  // Cell styles: index 0 is the default; each distinct format gets its own xf.
  const formats: (number | string)[] = [];
  const styleIndex = (format: number | string) => (formats.includes(format) ? formats.indexOf(format) : formats.push(format) - 1) + 1;
  sheets.forEach((sheet, s) => {
    const rows = sheet.rows
      .map((row, r) => {
        const rn = sheet.rowNumbers?.[r] ?? r + 1;
        const cells = row
          .map((cell, c) => {
            const ref = `${colName(c)}${rn}`;
            if (cell === null) return "";
            if (typeof cell === "number") return `<c r="${ref}"><v>${cell}</v></c>`;
            if (typeof cell === "boolean") return `<c r="${ref}" t="b"><v>${cell ? 1 : 0}</v></c>`;
            if (typeof cell === "string") return `<c r="${ref}" t="s"><v>${sharedIndex(cell, `<si><t xml:space="preserve">${xmlEscape(cell)}</t></si>`)}</v></c>`;
            if ("serial" in cell) return `<c r="${ref}" s="${styleIndex(cell.format)}"><v>${cell.serial}</v></c>`;
            if ("inline" in cell) return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(cell.inline)}</t></is></c>`;
            // Rich text: several runs, plus a phonetic hint that must not be read as text.
            const runs = cell.rich.map((t) => `<r><rPr><b/></rPr><t xml:space="preserve">${xmlEscape(t)}</t></r>`).join("");
            return `<c r="${ref}" t="s"><v>${sharedIndex(cell.rich.join(""), `<si>${runs}<rPh sb="0" eb="1"><t>PHONETIC</t></rPh></si>`)}</v></c>`;
          })
          .join("");
        return `<row r="${rn}">${cells}</row>`;
      })
      .join("");
    zip.file(`xl/worksheets/sheet${s + 1}.xml`, `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${NS_MAIN}"><sheetData>${rows}</sheetData></worksheet>`);
  });
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${sheets
      .map((sh, i) => `<sheet name="${xmlEscape(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("")}</sheets></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${NS_PKG_REL}">${sheets
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join("")}<Relationship Id="rIdS" Type="${NS_REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rIdT" Type="${NS_REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  const custom = formats.map((f, i) => (typeof f === "string" ? `<numFmt numFmtId="${164 + i}" formatCode="${xmlEscape(f)}"/>` : "")).join("");
  const xfs = formats.map((f, i) => `<xf numFmtId="${typeof f === "string" ? 164 + i : f}" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>`).join("");
  zip.file(
    "xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="${NS_MAIN}"><numFmts count="1"><numFmt numFmtId="163" formatCode="General"/>${custom}</numFmts><cellXfs count="${formats.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>${xfs}</cellXfs></styleSheet>`,
  );
  zip.file("xl/sharedStrings.xml", `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${NS_MAIN}" count="${shared.length}" uniqueCount="${shared.length}">${sharedXml.join("")}</sst>`);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

export interface PptxSlide {
  /** Each entry is one text box; "\n" inside an entry is a line break within a paragraph. */
  texts?: string[];
  table?: string[][];
  notes?: string;
}

const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const para = (text: string) =>
  `<a:p><a:pPr/>${text
    .split("\n")
    .map((t) => `<a:r><a:rPr lang="en-US"/><a:t>${xmlEscape(t)}</a:t></a:r>`)
    .join("<a:br/>")}</a:p>`;
const shape = (body: string, ph?: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Box"/><p:cNvSpPr/><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ""}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${body}</p:txBody></p:sp>`;

/**
 * Builds a real .pptx. Slide files are numbered in reverse so the deck order must come from
 * presentation.xml, as in decks where slides were reordered.
 */
export async function makePptx(slides: PptxSlide[]): Promise<Buffer> {
  const zip = new JSZip();
  const fileNo = (i: number) => slides.length - i;
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
  );
  slides.forEach((slide, i) => {
    const n = fileNo(i);
    const boxes = (slide.texts ?? []).map((t) => shape(para(t)));
    if (slide.table) {
      const rows = slide.table.map((row) => `<a:tr h="370840">${row.map((c) => `<a:tc><a:txBody><a:bodyPr/>${para(c)}</a:txBody></a:tc>`).join("")}</a:tr>`).join("");
      boxes.push(
        `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><a:graphic><a:graphicData><a:tbl><a:tblPr/><a:tblGrid/>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
      );
    }
    // Every slide has a slide-number placeholder; its "‹#›" is not content.
    boxes.push(shape(`<a:p><a:fld id="{1}" type="slidenum"><a:t>‹#›</a:t></a:fld></a:p>`, "sldNum"));
    zip.file(`ppt/slides/slide${n}.xml`, `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:a="${NS_A}" xmlns:p="${NS_P}" xmlns:r="${NS_REL}"><p:cSld><p:spTree>${boxes.join("")}</p:spTree></p:cSld></p:sld>`);
    const rels = slide.notes !== undefined ? `<Relationship Id="rId2" Type="${NS_REL}/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/>` : "";
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${NS_REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>${rels}</Relationships>`);
    if (slide.notes !== undefined) {
      zip.file(
        `ppt/notesSlides/notesSlide${n}.xml`,
        `<?xml version="1.0" encoding="UTF-8"?><p:notes xmlns:a="${NS_A}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${shape("", "sldImg")}${shape(
          slide.notes.split("\n\n").map(para).join(""),
          "body",
        )}${shape(`<a:p><a:fld id="{2}" type="slidenum"><a:t>${i + 1}</a:t></a:fld></a:p>`, "sldNum")}</p:spTree></p:cSld></p:notes>`,
      );
    }
  });
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:a="${NS_A}" xmlns:p="${NS_P}" xmlns:r="${NS_REL}"><p:sldIdLst>${slides
      .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`)
      .join("")}</p:sldIdLst></p:presentation>`,
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${NS_PKG_REL}">${slides
      .map((_, i) => `<Relationship Id="rId${i + 10}" Type="${NS_REL}/slide" Target="slides/slide${fileNo(i)}.xml"/>`)
      .join("")}</Relationships>`,
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
