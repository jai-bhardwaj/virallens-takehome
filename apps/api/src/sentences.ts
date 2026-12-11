/**
 * Sentence-level grounding. verifyAnswer() proves that every quote shown is really in
 * its source, but an answer can still carry sentences that cite nothing: a claim the
 * model added around its quotes. keepCitedSentences() drops those, so every sentence
 * the user reads points at a verified quote. It runs on the verified answer, where
 * every remaining marker ([1], [2]...) belongs to a verified source.
 */

const MARKER = /\[\d+\]/;
/** Words that end in a full stop without ending a sentence. */
const ABBREVIATION = /\b(?:pvt|ltd|inc|co|corp|no|nos|mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|cl|sec|art|approx|fig|p|pp|rs|re)\.$/i;
/** A list bullet or number on its own ("-", "1.", "(a)"), which belongs to the text after it. */
const BULLET_ONLY = /^\s*(?:[-*•]|\(?\d+[.)]|\(?[a-z][.)])\s*$/i;
/** Sentences that only say what the documents don't contain: they claim nothing, so they need no citation. */
const ABSENCE =
  /\b(?:(?:do|does|did)(?:n't| not)\s+(?:say|state|mention|specify|include|cover|give|list|define)|(?:is|are)(?:n't| not)\s+(?:stated|mentioned|specified|included|covered|given|listed|defined)|not (?:stated|mentioned|specified|covered) in|no (?:information|mention|details?) (?:about|on|of)|(?:says|say) nothing about|couldn't find|could not find)\b/i;

/** Splits one line into sentences, keeping citation markers that follow a full stop with their sentence. */
export function splitSentences(line: string): string[] {
  const parts = line.split(/(?<=[.!?]["'”’)]*(?:\s*\[\d+\])*)\s+(?=["“'(]?[\p{Lu}\p{N}])/u);
  const merged: string[] = [];
  for (const part of parts) {
    const prev = merged[merged.length - 1];
    if (prev !== undefined && (ABBREVIATION.test(prev) || BULLET_ONLY.test(prev) || prev.length < 4)) merged[merged.length - 1] = `${prev} ${part}`;
    else merged.push(part);
  }
  return merged;
}

export interface SentenceCheck {
  content: string;
  /** Sentences removed because they carried no verified citation. */
  dropped: string[];
  /** Sentences kept because they carry a verified citation. */
  cited: number;
}

/**
 * Keeps sentences with at least one verified marker, sentences that only say what the
 * documents leave out, and a list's lead-in line ("The fees are:") when an item under it
 * is kept. Everything else is dropped.
 */
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HEADING = /^\s*#{1,6}\s+\S/;
/**
 * What a label may draw its words from: the question and the passages the answer cites.
 * A heading, column name or lead-in that uses only those words (plus a few generic column
 * names) repeats what the user asked or what the quoted text says; any other word is the
 * model's own and makes it a claim that needs a citation.
 */
export interface LabelGround {
  question: string;
  /** The text of every cited passage, with its document name. */
  sourceText: string;
}

/** Words a column name or heading may use even when neither the question nor the sources do. */
const GENERIC_WORDS =
  "company name role title position source document file date amount total type status note notes value item detail details period page section clause summary key point term terms cost price fee pay salary annual monthly yearly gross net base start end location party parties description field meaning number count currency unit version";
const GENERIC = new Set(GENERIC_WORDS.split(" ").map(stem));
/** Small words that carry no claim on their own. */
const FILLER = new Set(
  "the and for with from into onto your our their its this that these those here there what which who whom how per are was were has have had each all any you they them his her him she one two".split(" "),
);
/** Words that turn a label into a verdict: negation, ranking and advice are never labels. */
const VERDICT =
  /\b(?:no|not|never|none|nothing|neither|nor|without|cannot|\w+n't|best|worst|better|worse|safer|safest|ideal|wins?|winner|loses?|loser|recommend\w*|should|suggest\w*|prefer\w*|pick|choose|avoid)\b/i;

/** A rough stem, so "fees" matches "fee" and "signed" matches "sign". */
function stem(word: string): string {
  let w = word.toLowerCase().replace(/'s$/, "");
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (/(?:s|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  return w;
}
/** A heading or column name is a name, not a sentence: a verb like "is" or "has" makes it a statement. */
const AUXILIARY = /\b(?:is|are|was|were|be|been|being|has|have|had|will|would|does|did|can|could|may|might|must|shall)\b/i;
function vocabulary(ground: LabelGround): Set<string> {
  const words = `${ground.question} ${ground.sourceText}`.toLowerCase().match(/[\p{L}][\p{L}'-]*/gu) ?? [];
  return new Set(words.map(stem));
}
const numbersIn = (t: string) => (t.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]+$/, "").replace(/,/g, ""));

/**
 * True when text (a heading, a column name or a lead-in) only names things: it is short,
 * holds no verdict, and every word and number in it comes from the question, the cited
 * passages or the generic column names. Anything else is a claim and needs a citation.
 */
function isLabel(text: string, maxWords: number, vocab: Set<string>, sourceNumbers: Set<string>, sentence = false): boolean {
  const t = text
    .replace(/^\s*#{1,6}\s*/, "")
    .replace(/\[\d+\]/g, " ")
    .replace(/[*_`:()|]/g, " ")
    .trim();
  if (!t) return true;
  if (VERDICT.test(t)) return false;
  // A lead-in ("The fees are:") may be a sentence; a heading or column name may not.
  if (!sentence && AUXILIARY.test(t)) return false;
  if (t.split(/\s+/).length > maxWords) return false;
  if (numbersIn(t).some((n) => !sourceNumbers.has(n))) return false;
  const words = t.toLowerCase().match(/[\p{L}][\p{L}'-]*/gu) ?? [];
  return words.every((w) => w.length < 3 || FILLER.has(w) || AUXILIARY.test(w) || GENERIC.has(stem(w)) || vocab.has(stem(w)));
}

/**
 * Marks the Markdown table rows of an answer: for each table (a run of lines with "|"
 * that has a separator row), its header and separator rows are "frame" and the rows
 * under them are "row". Other lines are left out of the map.
 */
function tableLines(lines: string[]): Map<number, "frame" | "row"> {
  const out = new Map<number, "frame" | "row">();
  for (let i = 1; i < lines.length; i++) {
    if (!TABLE_SEPARATOR.test(lines[i]) || !lines[i - 1].includes("|")) continue;
    out.set(i - 1, "frame");
    out.set(i, "frame");
    for (let j = i + 1; j < lines.length && lines[j].includes("|") && lines[j].trim(); j++) out.set(j, "row");
  }
  return out;
}

export function keepCitedSentences(content: string, ground: LabelGround): SentenceCheck {
  const vocab = vocabulary(ground);
  const sourceNumbers = new Set(numbersIn(ground.sourceText));
  const label = (text: string, maxWords: number, sentence = false) => isLabel(text, maxWords, vocab, sourceNumbers, sentence);
  /** A table header row is a label when every cell is a short name the question or the sources use. */
  const headerIsLabel = (row: string) =>
    row
      .replace(/^\s*\|/, "")
      .replace(/\|\s*$/, "")
      .split("|")
      .every((cell) => label(cell, 6));
  // A table whose column names make a claim is dropped whole: its rows can't be read safely
  // without their column names, and a headerless table invites misreading a figure.
  const lines0 = content.split("\n");
  const badTable = new Set<number>();
  for (let i = 1; i < lines0.length; i++) {
    if (!TABLE_SEPARATOR.test(lines0[i]) || !lines0[i - 1].includes("|") || headerIsLabel(lines0[i - 1])) continue;
    badTable.add(i - 1);
    badTable.add(i);
    for (let j = i + 1; j < lines0.length && lines0[j].includes("|") && lines0[j].trim(); j++) badTable.add(j);
  }
  const dropped: string[] = [];
  let cited = 0;
  const lines = content.split("\n");
  const table = tableLines(lines);
  const kept: (string | null)[] = lines.map((line, i) => {
    if (!line.trim()) return "";
    // A table row is one claim: kept whole when it cites, dropped whole when it doesn't.
    // Header and separator rows claim nothing and are decided below, by the rows under them.
    const kind = table.get(i);
    if (badTable.has(i)) {
      if (!TABLE_SEPARATOR.test(line)) dropped.push(line.trim());
      return null;
    }
    if (kind === "frame") return line;
    if (kind === "row") {
      if (MARKER.test(line)) {
        cited += 1;
        return line;
      }
      dropped.push(line.trim());
      return null;
    }
    // A heading claims nothing; it is decided below, by the lines under it.
    if (HEADING.test(line)) {
      if (label(line, 8)) return line;
      dropped.push(line.trim());
      return null;
    }
    const sentences = splitSentences(line.trim());
    const keep = sentences.filter((s) => {
      if (MARKER.test(s)) {
        cited += 1;
        return true;
      }
      if (ABSENCE.test(s)) return true;
      // A lead-in ending in ":" is decided below, by the lines that follow it.
      if (s.trim().endsWith(":") && s === sentences[sentences.length - 1] && label(s, 12, true)) return true;
      dropped.push(s);
      return false;
    });
    if (keep.length === 0) return null;
    const indent = line.match(/^\s*/)![0];
    return indent + keep.join(" ");
  });
  // A table's header and separator stay only if one of its rows was kept.
  for (const [i, kind] of table) {
    if (kind !== "frame" || kept[i] === null || TABLE_SEPARATOR.test(lines[i])) continue;
    let j = i + 1;
    while (table.get(j) === "frame") j++;
    let anyRow = false;
    for (; table.get(j) === "row"; j++) if (kept[j] !== null) anyRow = true;
    if (!anyRow) {
      for (let k = i; k < j; k++) if (table.get(k) === "frame") kept[k] = null;
    }
  }
  // A heading stays only if a kept, cited line follows before the next heading.
  for (let i = 0; i < kept.length; i++) {
    if (!kept[i] || !HEADING.test(kept[i]!)) continue;
    let supported = false;
    for (let j = i + 1; j < kept.length && !(kept[j] && HEADING.test(kept[j]!)); j++) if (kept[j] && MARKER.test(kept[j]!)) supported = true;
    if (!supported) {
      dropped.push(kept[i]!.trim());
      kept[i] = null;
    }
  }
  // A lead-in line stays only if a kept, cited line follows before the next blank line.
  for (let i = 0; i < kept.length; i++) {
    const line = kept[i];
    if (!line || !line.trim().endsWith(":") || MARKER.test(line)) continue;
    let supported = false;
    // The block it introduces may start after one blank line (a table or list under "Here are your offers:").
    // A dropped line ends the lead-in's reach: it introduced that line, not the block after it.
    let j = i + 1;
    if (kept[j] === "") j++;
    for (; j < kept.length && kept[j] !== ""; j++) if (kept[j] && MARKER.test(kept[j]!)) supported = true;
    if (!supported) {
      dropped.push(line.trim());
      kept[i] = null;
    }
  }
  const text = kept
    .filter((l): l is string => l !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { content: cited > 0 ? text : "", dropped, cited };
}

/** The sentences of an answer that cite, each with the marker numbers it cites. */
export function citedSentences(content: string): { sentence: string; markers: number[] }[] {
  return content
    .split("\n")
    .flatMap((line) => splitSentences(line.trim()))
    .filter((s) => MARKER.test(s))
    .map((sentence) => ({ sentence, markers: [...sentence.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])) }));
}

/** Removes the given sentences from the answer, keeping the rest of each line. */
export function removeSentences(content: string, remove: Set<string>): string {
  return content
    .split("\n")
    .map((line) => {
      if (!line.trim()) return line;
      const kept = splitSentences(line.trim()).filter((s) => !remove.has(s));
      return kept.length ? line.match(/^\s*/)![0] + kept.join(" ") : null;
    })
    .filter((l): l is string => l !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
