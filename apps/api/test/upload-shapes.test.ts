import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkFileName, extractText } from "../src/extract/index.js";

/**
 * Found by uploading real files of every shape (Dec 12): a Hindi PDF exported by LibreOffice
 * read as wrong letters with no warning, a Windows (Latin-1) CSV stored "José" as "Jos�",
 * a Notepad "Unicode" (UTF-16) text file was refused, and pictures got the generic type message.
 */
describe("real upload shapes", () => {
  it("warns when a PDF's letters don't map to real characters, and keeps no control characters", async () => {
    const pdf = readFileSync(new URL("./files/hindi-libreoffice.pdf", import.meta.url));
    const { pages, warnings } = await extractText("hindi.pdf", pdf);
    expect(pages.map((p) => p.text).join("\n")).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    expect(warnings.join(" ")).toMatch(/Some letters in this PDF can't be read correctly/);
    expect(pages[0].text).toContain("Notice period is 60 days.");
  });

  it("gives no such warning for an ordinary PDF", async () => {
    const pdf = readFileSync(new URL("../../../samples/northwind-msa.pdf", import.meta.url));
    const { warnings } = await extractText("msa.pdf", pdf);
    expect(warnings.join(" ")).not.toMatch(/can't be read correctly/);
  });

  it("reads a Windows (Latin-1) CSV without replacement characters", async () => {
    const { pages } = await extractText("people.csv", Buffer.from("name,city\nJosé,Montréal\nRené,Zürich\n", "latin1"));
    expect(pages[0].text).toContain("José | Montréal");
    expect(pages[0].text).not.toContain("�");
  });

  it("reads a UTF-16 text file saved by Notepad, with either byte order", async () => {
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Leave policy: 24 days.", "utf16le")]);
    const be = Buffer.from(le);
    be.swap16();
    for (const data of [le, be]) {
      const { pages } = await extractText("notes.txt", data);
      expect(pages[0].text).toBe("Leave policy: 24 days.");
    }
  });

  it("still refuses a binary file named .txt", async () => {
    await expect(extractText("x.txt", Buffer.from([0x00, 0x01, 0x02, 0x41, 0x00]))).rejects.toThrow(/isn't plain text/);
  });

  it("says plainly that pictures can't be read, and what to upload instead", () => {
    for (const name of ["scan.png", "photo.JPG", "img.jpeg", "IMG_1.heic", "a.webp", "b.tiff"]) {
      expect(() => checkFileName(name)).toThrow(/Pictures can't be read yet/);
    }
  });

  it("names the save-as step for other word-processor formats", () => {
    expect(() => checkFileName("letter.odt")).toThrow(/Save it as \.docx/);
    expect(() => checkFileName("letter.rtf")).toThrow(/Save it as \.docx/);
    expect(() => checkFileName("letter.pages")).toThrow(/Save it as \.docx/);
  });
});

describe("the browser's own check", () => {
  it("tells a picture's row why it can't be read, before anything is sent", () => {
    const api = readFileSync(new URL("../../web/src/lib/api.ts", import.meta.url), "utf8");
    const page = readFileSync(new URL("../../web/src/app/page.tsx", import.meta.url), "utf8");
    expect(api).toContain("Pictures can't be read yet, because Sourced doesn't read text from images.");
    expect(page).toContain("const message = unsupportedMessage(ext);");
  });
});

describe("a refused file's row", () => {
  it("labels a picture IMG and any other unknown type FILE, never TXT", () => {
    const ui = readFileSync(new URL("../../web/src/components/ui.tsx", import.meta.url), "utf8");
    const body = ui.slice(ui.indexOf("export const fileKind"), ui.indexOf("};", ui.indexOf("export const fileKind")));
    expect(body).toContain('if (PICTURE_EXTENSIONS.includes(`.${ext}`)) return "IMG";');
    expect(body).toContain('if (ext === "txt") return "TXT";');
    expect(body).toMatch(/return "FILE";\s*$/);
  });
});

describe("the reason on a file's row can be read in full on a phone", () => {
  it("wraps a refusal reason and a file warning instead of cutting them to one line", () => {
    const sidebar = readFileSync(new URL("../../web/src/components/Sidebar.tsx", import.meta.url), "utf8");
    expect(sidebar).not.toContain('<span className="ell" title={p.failReason}');
    expect(sidebar).toContain('<span style={sx("line-height: 1.4; overflow-wrap: anywhere")}>');
    expect(sidebar).toContain("flex-direction: column; align-items: flex-start; gap: 6px; font-size: 11.5px; color: var(--c-a1402e)");
    expect(sidebar).not.toMatch(/<div key=\{w\} className="ell"/);
    expect(sidebar).toContain('<span style={sx("line-height: 1.4; overflow-wrap: anywhere")}>{w}</span>');
  });
});
