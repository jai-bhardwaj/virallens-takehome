import { requireText, type Extraction } from "./types.js";

/**
 * Named entities beyond XML's five that real pages use for text. An unknown name is left as
 * written rather than guessed, so the extracted text never says something the page doesn't.
 */
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", bull: "•", middot: "·", prime: "′", Prime: "″",
  copy: "©", reg: "®", trade: "™", deg: "°", plusmn: "±", times: "×", divide: "÷", minus: "−",
  frac12: "½", frac14: "¼", frac34: "¾", sup1: "¹", sup2: "²", sup3: "³", micro: "µ", para: "¶", sect: "§",
  euro: "€", pound: "£", yen: "¥", cent: "¢", curren: "¤", permil: "‰", larr: "←", rarr: "→", uarr: "↑", darr: "↓",
  le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞", check: "✓", dagger: "†", Dagger: "‡", shy: "",
  zwj: "", zwnj: "", lrm: "", rlm: "", iexcl: "¡", iquest: "¿", ordf: "ª", ordm: "º", not: "¬", macr: "¯",
  aacute: "á", Aacute: "Á", eacute: "é", Eacute: "É", iacute: "í", Iacute: "Í", oacute: "ó", Oacute: "Ó",
  uacute: "ú", Uacute: "Ú", agrave: "à", egrave: "è", ograve: "ò", auml: "ä", Auml: "Ä", euml: "ë", ouml: "ö",
  Ouml: "Ö", uuml: "ü", Uuml: "Ü", szlig: "ß", ccedil: "ç", Ccedil: "Ç", ntilde: "ñ", Ntilde: "Ñ",
  acirc: "â", ecirc: "ê", icirc: "î", ocirc: "ô", ucirc: "û", aring: "å", Aring: "Å", aelig: "æ", oslash: "ø",
};

/** Characters a numeric reference may not produce: NUL, surrogates, past Unicode. Windows-1252 0x80-0x9f are remapped, as browsers do. */
const WIN1252: Record<number, string> = { 0x80: "€", 0x82: "‚", 0x84: "„", 0x85: "…", 0x8a: "Š", 0x8c: "Œ", 0x8e: "Ž", 0x91: "‘", 0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—", 0x99: "™", 0x9a: "š", 0x9c: "œ", 0x9e: "ž", 0x9f: "Ÿ" };
function fromCode(n: number): string {
  if (WIN1252[n]) return WIN1252[n];
  if (n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return "�";
  return String.fromCodePoint(n);
}

/** Decodes entities in one pass, so the page's own text "&amp;lt;" stays "&lt;". */
export function decodeEntities(s: string): string {
  return s.replace(/&(?:([A-Za-z][A-Za-z0-9]*)|#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6}));/g, (m, named: string | undefined, dec: string | undefined, hex: string | undefined) =>
    named !== undefined ? (NAMED[named] ?? m) : fromCode(dec !== undefined ? Number(dec) : parseInt(hex ?? "", 16)),
  );
}

/**
 * Elements whose content is never page text, removed with everything inside them. Scripts and
 * styles run to the end of the file when unclosed, as browsers read them; the others need their
 * closing tag, so a stray or self-closing one ("<svg/>") never swallows the page after it.
 */
const RAW_TEXT = ["script", "style"];
const DROPPED = ["noscript", "template", "svg", "math", "iframe", "object", "canvas", "select", "textarea", "button"];
/** Elements that start a new line. */
const BLOCKS =
  "address|article|aside|blockquote|body|caption|center|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|html|legend|li|main|nav|ol|p|pre|section|summary|table|tbody|tfoot|thead|title|ul";

/**
 * Turns an HTML page into plain lines: the title, then headings, paragraphs, list items
 * ("- item") and table rows ("a | b | c"), each on its own line. Scripts, styles and other
 * non-text elements are removed with their content, every tag is dropped, and entities are
 * decoded once at the end. Nothing is fetched, run or rendered.
 */
export function pageToText(html: string): string {
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  let s = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, " ")
    .replace(/<![^>]*>|<\?[^>]*>/g, " ");
  for (const tag of RAW_TEXT) s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?(?:</${tag}\\s*>|$)`, "gi"), " ");
  for (const tag of DROPPED) s = s.replace(new RegExp(`<${tag}\\b[^>]*(?<!/)>[\\s\\S]*?</${tag}\\s*>`, "gi"), " ");
  // </head> may be left out; the head then ends where the body starts. The title was read above.
  s = s.replace(/<head\b[^>]*>[\s\S]*?(?:<\/head\s*>|(?=<body\b))/gi, " ");
  // Anything left of these (a self-closing <svg/>, an unclosed <button>) is just a tag; it goes with the rest.

  // Line breaks inside <pre> are content; everywhere else white space is one space.
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_m, inner: string) => `<pre>${inner.replace(/\r?\n/g, "<br>")}</pre>`);
  s = `<title>${title}</title>${s}`.replace(/\s+/g, " ");

  // Table rows: cells joined with " | " on one line, also when </td> or </tr> is left out.
  s = s.replace(/<tr\b[^>]*>([\s\S]*?)(?:<\/tr\s*>|(?=<tr\b|<\/(?:table|tbody|thead|tfoot)\s*>))/gi, (_m, row: string) => {
    const cells = row
      .split(/<t[dh]\b[^>]*>/i)
      .slice(1)
      .map((cell) => cell.replace(/<\/t[dh]\s*>[\s\S]*$/i, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
    return cells.some(Boolean) ? `\n${cells.join(" | ")}\n` : "\n";
  });

  s = s
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(new RegExp(`</?(?:${BLOCKS})\\b[^>]*>`, "gi"), "\n")
    .replace(/<[^>]*>/g, "");

  return decodeEntities(s)
    .split("\n")
    .map((l) => l.replace(/[\s ]+/g, " ").trim())
    .filter((l) => l.length > 0 && l !== "-")
    .join("\n");
}

/** Reads the charset a page declares in its first 1 KB, if any: <meta charset> or http-equiv content. */
function declaredCharset(data: Buffer): string | undefined {
  const head = data.subarray(0, 1024).toString("latin1");
  return /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_.:-]+)/i.exec(head)?.[1]?.toLowerCase();
}

/**
 * Decodes a page's bytes: a UTF-8 BOM or no declaration means UTF-8 (checked by `decodeUtf8`);
 * a declared legacy charset (e.g. windows-1252) is honoured when the runtime knows it.
 */
export function decodeHtml(data: Buffer, decodeUtf8: (data: Buffer) => string): string {
  const hasBom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  const charset = hasBom ? undefined : declaredCharset(data);
  if (charset && charset !== "utf-8" && charset !== "utf8") {
    try {
      return new TextDecoder(charset).decode(data).replace(/\r\n?/g, "\n");
    } catch {
      // An unknown label: read it as UTF-8, which also catches text that isn't.
    }
  }
  return decodeUtf8(data);
}

export function extractHtml(data: Buffer, decodeUtf8: (data: Buffer) => string): Extraction {
  return requireText({ pages: [{ page: 1, text: pageToText(decodeHtml(data, decodeUtf8)) }], warnings: [] });
}
