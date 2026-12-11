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
 * What a label may draw its words from. A heading, a column name or a lead-in that uses
 * only words from the question or from the passages cited under it (plus a few generic
 * column names) repeats what the user asked or what that quoted text says; any other word
 * is the model's own and makes it a claim that needs a citation.
 */
export interface LabelGround {
  question: string;
  /** The text of each cited passage (with its document name), by its marker number in the answer. */
  sources: Map<number, string>;
}

/** Words a column name or heading may use even when neither the question nor the sources do. */
const GENERIC_WORDS =
  "company employer organisation organization name role title designation position source document file date amount total type status note notes remarks comment value item detail details period page section clause summary key point term terms cost price fee pay salary compensation annual monthly yearly gross net base fixed variable start end location inr usd sgd eur gbp rs lpa city party parties description field meaning count currency unit version serial";
/** Small words that carry no claim on their own. */
const FILLER = new Set(
  "the and for with from into onto your our their its this that these those here there what which who whom how per each all any you they them one two of in on at to by as or".split(" "),
);
/** Words that turn a label into a verdict: negation, ranking and advice are never labels. */
const VERDICT =
  /\b(?:no(?!\.)|not|never|none|nothing|neither|nor|without|cannot|\w+n't|best|worst|better|worse|safer|safest|ideal|wins?|winner|loses?|loser|recommend\w*|should|suggest\w*|prefer\w*|pick|choose|avoid|only)\b/i;
/** A label is a name, not a sentence: a verb like "is" or "has" makes it a statement. */
const AUXILIARY = /\b(?:is|are|was|were|be|been|being|has|have|had|will|would|does|did|can|could|may|might|must|shall)\b/i;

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
const GENERIC = new Set(GENERIC_WORDS.split(" ").map(stem));
const wordsOf = (t: string) => t.toLowerCase().match(/[\p{L}][\p{L}'-]*/gu) ?? [];
const markersOf = (t: string) => [...t.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));

type LabelKind = "heading" | "column" | "lead-in";
/**
 * True when text only names what follows: short, no verdict, no verb (a lead-in may say
 * "are"), no figure (a column may name a year), and every word from the question, the
 * passages cited under it or the generic column names.
 */
function isLabel(text: string, kind: LabelKind, vocab: Set<string>): boolean {
  const t = text
    .replace(/^\s*#{1,6}\s*/, "")
    .replace(/\[\d+\]/g, " ")
    .replace(/[*_`:()|]/g, " ")
    .replace(/\bs\.\s*no\./gi, "serial")
    .trim();
  if (!t) return true;
  if (VERDICT.test(t)) return false;
  if (kind !== "lead-in" && AUXILIARY.test(t)) return false;
  const numbers = t.match(/\d[\d,.]*/g) ?? [];
  if (numbers.some((n) => !(kind === "column" && /^(?:19|20)\d\d$/.test(n)))) return false;
  if (t.split(/\s+/).length > (kind === "lead-in" ? 12 : 6)) return false;
  return wordsOf(t).every((w) => w.length < 3 || FILLER.has(w) || AUXILIARY.test(w) || GENERIC.has(stem(w)) || vocab.has(stem(w)));
}

/** "X doesn't say Y": kept without a citation only when it says nothing else. */
function isPlainAbsence(s: string, vocab: Set<string>): boolean {
  if (!ABSENCE.test(s) || /[;:]|\d/.test(s) || s.split(/\s+/).length > 20) return false;
  if (/,\s*(?:so|but|and|which|though|while|because|however|instead)\b|\b(?:so|but|however|instead|therefore)\b/i.test(s)) return false;
  if (/\b(?:best|worst|better|worse|safer|recommend\w*|should|suggest\w*|prefer\w*|known|probably|likely|usually)\b/i.test(s)) return false;
  return wordsOf(s.replace(ABSENCE, " ")).every((w) => w.length < 3 || FILLER.has(w) || AUXILIARY.test(w) || GENERIC.has(stem(w)) || vocab.has(stem(w)) || /^(?:documents?|sources?|letters?|whether|if|about|mention|anything|any)$/.test(w));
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
  const questionWords = wordsOf(ground.question).map(stem);
  /** The words a label over these markers may use: the question's and those passages'. */
  const vocabFor = (markers: number[]) => {
    const v = new Set(questionWords);
    for (const m of new Set(markers)) for (const w of wordsOf(ground.sources.get(m) ?? "")) v.add(stem(w));
    return v;
  };
  const allVocab = vocabFor([...ground.sources.keys()]);
  const dropped: string[] = [];
  let cited = 0;
  const lines = content.split("\n");
  const table = tableLines(lines);
  const kept: (string | null)[] = lines.map((line, i) => {
    if (!line.trim()) return "";
    // A table row is one claim: kept whole when it cites, dropped whole when it doesn't.
    // Header and separator rows are decided below, by the rows under them.
    const kind = table.get(i);
    if (kind === "frame") return line;
    if (kind === "row") {
      if (MARKER.test(line)) {
        cited += 1;
        return line;
      }
      dropped.push(line.trim());
      return null;
    }
    // Headings are decided below, by the cited lines under them.
    if (HEADING.test(line)) return line;
    const sentences = splitSentences(line.trim());
    const keep = sentences.filter((s) => {
      if (MARKER.test(s)) {
        cited += 1;
        return true;
      }
      if (isPlainAbsence(s, allVocab)) return true;
      // A lead-in ending in ":" is decided below, by the lines that follow it.
      if (s.trim().endsWith(":") && s === sentences[sentences.length - 1]) return true;
      dropped.push(s);
      return false;
    });
    if (keep.length === 0) return null;
    const indent = line.match(/^\s*/)![0];
    return indent + keep.join(" ");
  });

  // Tables: header and separator stay only if a row was kept. A column name that isn't a
  // plain label over those rows' passages is blanked, so the cited rows still show.
  for (const [i, kind] of table) {
    if (kind !== "frame" || TABLE_SEPARATOR.test(lines[i])) continue;
    let j = i + 1;
    while (table.get(j) === "frame") j++;
    const rowMarkers: number[] = [];
    for (; table.get(j) === "row"; j++) if (kept[j] !== null) rowMarkers.push(...markersOf(kept[j]!));
    if (rowMarkers.length === 0) {
      for (let k = i; k < j; k++) if (table.get(k) === "frame") kept[k] = null;
      continue;
    }
    const vocab = vocabFor(rowMarkers);
    const cells = lines[i].replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|");
    const safe = cells.map((c) => {
      if (isLabel(c, "column", vocab)) return c.trim();
      dropped.push(c.trim());
      return "";
    });
    kept[i] = `| ${safe.join(" | ")} |`;
  }
  // A heading stays only if cited lines follow before the next heading and it is a plain
  // label in their passages' words.
  for (let i = 0; i < kept.length; i++) {
    if (!kept[i] || !HEADING.test(kept[i]!)) continue;
    const markers: number[] = [];
    for (let j = i + 1; j < kept.length && !(kept[j] && HEADING.test(kept[j]!)); j++) if (kept[j]) markers.push(...markersOf(kept[j]!));
    if (markers.length === 0 || !isLabel(kept[i]!, "heading", vocabFor(markers))) {
      dropped.push(kept[i]!.trim());
      kept[i] = null;
    }
  }
  // A lead-in stays only if cited lines follow before the next blank line (one blank line
  // may come first, before a table or list), and it is a plain label in their passages'
  // words. A dropped line ends its reach: it introduced that line, not what came after.
  for (let i = 0; i < kept.length; i++) {
    const line = kept[i];
    if (!line || !line.trim().endsWith(":") || MARKER.test(line) || HEADING.test(line) || table.has(i)) continue;
    const markers: number[] = [];
    let j = i + 1;
    if (kept[j] === "") j++;
    for (; j < kept.length && kept[j] !== "" && kept[j] !== null; j++) markers.push(...markersOf(kept[j]!));
    if (markers.length === 0 || !isLabel(line, "lead-in", vocabFor(markers))) {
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
