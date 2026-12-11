import path from "node:path";
import JSZip from "jszip";
import { ExtractionError } from "./types.js";

/**
 * Shared helpers for the zip-based Office formats (.xlsx, .pptx). The XML is read with a few
 * narrow regular expressions over known element names, not a general parser: nothing in the
 * file is fetched, resolved or executed, and DTDs or external entities are never expanded.
 */

/** Most bytes one part may inflate to. Stops zip bombs: a 1 MB upload can claim gigabytes. */
export const MAX_PART_BYTES = 64 * 1024 * 1024;
/** Most bytes all the parts read from one file may inflate to, together. */
export const MAX_TOTAL_BYTES = 256 * 1024 * 1024;

export interface OfficePackage {
  /** Reads a part as UTF-8 XML with element prefixes removed (see normalizeXml), or undefined when there's no such part. */
  read(name: string): Promise<string | undefined>;
}

const tooLarge = () => new ExtractionError("This file is too large to read once unpacked. Split it into smaller files.", "unreadable");

/**
 * Inflates one entry, stopping as soon as it passes MAX_PART_BYTES instead of trusting the
 * size the zip claims. jszip's stream is an old-style emitter, so it is read through events.
 */
function readCapped(entry: JSZip.JSZipObject): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const stream = entry.nodeStream("nodebuffer");
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (err?: unknown) => {
      if (done) return;
      done = true;
      if (err !== undefined) reject(err);
      else resolve(Buffer.concat(chunks));
    };
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_PART_BYTES) {
        stream.pause();
        stream.removeAllListeners("data");
        finish(tooLarge());
        return;
      }
      chunks.push(chunk);
    });
    stream.on("end", () => finish());
    stream.on("error", (err: unknown) => finish(err ?? new Error("zip stream error")));
  });
}

/** Opens the zip. `kind` names the type in messages, e.g. "an Excel workbook (.xlsx)". */
export async function openPackage(data: Buffer, kind: string): Promise<OfficePackage> {
  const damaged = () =>
    new ExtractionError(`This file could not be read as ${kind}. It may be damaged: open it, save a copy and upload that.`, "unreadable");
  let zip: JSZip;
  try {
    // No checkCRC32: it inflates every entry up front, before any size cap can apply.
    zip = await JSZip.loadAsync(data);
  } catch {
    throw damaged();
  }
  let total = 0;
  return {
    async read(name) {
      const entry = zip.file(name);
      if (!entry) return undefined;
      let bytes: Buffer;
      try {
        bytes = await readCapped(entry);
      } catch (err) {
        if (err instanceof ExtractionError) throw err;
        throw damaged();
      }
      total += bytes.length;
      if (total > MAX_TOTAL_BYTES) throw tooLarge();
      return normalizeXml(bytes.toString("utf8"));
    },
  };
}

/**
 * Makes element names prefix-free ("<x:row>" and "<row>" read the same, as tools differ in the
 * prefixes they write) and drops the fallback copies inside <mc:AlternateContent>, which would
 * otherwise repeat a shape's text. Attribute names keep their prefixes ("r:id").
 */
export function normalizeXml(xml: string): string {
  return xml
    .replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, "<$1");
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");

/**
 * Decodes XML character data in one pass (so "&amp;lt;" stays "&lt;"), then Office's own
 * "_x000D_" escapes for characters XML can't hold. Unknown entities are left as written.
 */
export function decodeXml(s: string): string {
  return s
    .replace(/&(?:([a-z]+)|#(\d+)|#x([0-9a-f]+));/gi, (m, named: string | undefined, dec: string | undefined, hex: string | undefined) =>
      named !== undefined ? (XML_ENTITIES[named] ?? m) : codePoint(dec !== undefined ? Number(dec) : parseInt(hex ?? "", 16)),
    )
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_m, hex: string) => {
      const c = parseInt(hex, 16);
      // Carriage returns and other control characters become spaces; a line is a line.
      return c < 0x20 ? " " : String.fromCharCode(c);
    });
}

/** The value of one attribute in an element's attribute text, decoded. */
export function attr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? decodeXml(m[1] ?? m[2] ?? "") : undefined;
}

/** Every element with this tag name (prefix-free, e.g. "t"): its attribute text and inner XML. */
export function* elements(xml: string, tag: string): Generator<{ attrs: string; inner: string }> {
  const t = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<${t}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</${t}>)`, "g");
  for (const m of xml.matchAll(re)) yield { attrs: m[1] ?? "", inner: m[2] ?? "" };
}

/** The text of every <t>-style element in order, joined. */
export function textOf(xml: string, tag: string): string {
  let out = "";
  for (const el of elements(xml, tag)) out += decodeXml(el.inner);
  return out;
}

/**
 * A part's relationships (its "_rels/<name>.rels" part): id to resolved part path and type.
 * Targets are resolved against the part's folder; external targets (links) are dropped.
 */
export async function relationships(pkg: OfficePackage, part: string): Promise<Map<string, { target: string; type: string }>> {
  const dir = path.posix.dirname(part);
  const xml = await pkg.read(path.posix.join(dir, "_rels", `${path.posix.basename(part)}.rels`));
  const out = new Map<string, { target: string; type: string }>();
  if (!xml) return out;
  for (const { attrs } of elements(xml, "Relationship")) {
    const id = attr(attrs, "Id");
    const target = attr(attrs, "Target");
    if (!id || !target || attr(attrs, "TargetMode") === "External") continue;
    const resolved = target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join(dir, target));
    out.set(id, { target: resolved, type: attr(attrs, "Type") ?? "" });
  }
  return out;
}
