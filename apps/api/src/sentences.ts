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
/** Words and figures that make a line a claim rather than a label: amounts, rankings, outcomes, advice. */
const CLAIM_WORD =
  /\d[\d,.]{2,}|\b(?:best|worst|most|least|highest|lowest|largest|smallest|biggest|cheapest|better|worse|only|never|always|expire[sd]?|expiring|withdrawn|cancel+ed|rejected|accepted|signed|overdue|late|must|should|recommend(?:ed)?)\b/i;

/**
 * A heading, column name or lead-in counts as a label (it claims nothing) only when it is
 * short and has no amount, ranking or outcome in it. Anything else is a claim and needs a citation.
 */
function isLabel(text: string, maxWords: number): boolean {
  const t = text
    .replace(/^\s*#{1,6}\s*/, "")
    .replace(/[*_`:]/g, " ")
    .trim();
  if (!t) return true;
  return !CLAIM_WORD.test(t) && t.split(/\s+/).length <= maxWords;
}

/** A table header row is a label when every cell is a short name; a unit in brackets ("Annual CTC (INR)") is allowed. */
function isHeaderLabel(row: string): boolean {
  return row
    .replace(/^\s*\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .every((cell) => isLabel(cell.replace(/\(\s*\S+(?:\s+\S+){0,2}\s*\)\s*$/, ""), 4));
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

export function keepCitedSentences(content: string): SentenceCheck {
  const dropped: string[] = [];
  let cited = 0;
  const lines = content.split("\n");
  const table = tableLines(lines);
  const kept: (string | null)[] = lines.map((line, i) => {
    if (!line.trim()) return "";
    // A table row is one claim: kept whole when it cites, dropped whole when it doesn't.
    // Header and separator rows claim nothing and are decided below, by the rows under them.
    const kind = table.get(i);
    if (kind === "frame") {
      if (TABLE_SEPARATOR.test(line) || isHeaderLabel(line)) return line;
      // A column name that says more than a name is a claim with no citation.
      dropped.push(line.trim());
      return null;
    }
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
      if (isLabel(line, 8)) return line;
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
      if (s.trim().endsWith(":") && s === sentences[sentences.length - 1] && isLabel(s, 12)) return true;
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
  // A separator row with its header dropped would show as a row of dashes.
  for (const [i, kind] of table) if (kind === "frame" && TABLE_SEPARATOR.test(lines[i]) && kept[i - 1] === null) kept[i] = null;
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
