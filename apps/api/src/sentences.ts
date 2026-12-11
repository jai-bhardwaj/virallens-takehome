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
 * A heading, a column name or a list's lead-in carries no citation of its own, so it may
 * only repeat words the user or the documents used: it must appear, word for word, in the
 * question, in a passage cited under it, or in that passage's document name. A label the
 * model wrote in its own words ("## More leave at Beta Labs") could state a claim, so it
 * is dropped (a column name is blanked, so the cited rows under it still show).
 */
export interface LabelGround {
  question: string;
  /** The text of each cited passage (with its document name), by its marker number in the answer. */
  sources: Map<number, string>;
}

/** Plain column names that only say what kind of value a column holds. */
const GENERIC_COLUMNS = new Set(
  "company|companies|employer|organisation|organization|role|position|designation|title|name|document|documents|file|source|sources|date|amount|total|status|type|notes|note|remarks|details|item|value|period|page|section|clause|location|currency|no|# |sl no|s no|serial|sr no".split("|").map((w) => w.trim()),
);
/** Units a column name may add in brackets: "Annual CTC (INR)", "Notice (days)". */
const UNIT_WORD = "(?:inr|rs|₹|usd|\\$|sgd|eur|€|gbp|£|aed|lpa|%|days?|weeks?|months?|years?|hours?|per annum|per month|per year|monthly|annual|yearly)";
/**
 * One unit, or several joined by "or", "and" or a slash ("INR / SGD" when the letters use
 * both), or a note that the figures are copied as the documents write them ("as written",
 * "currency as stated"). None of these can carry a finding.
 */
const UNIT = new RegExp(`^(?:(?:in )?${UNIT_WORD}(?: (?:or |and )?${UNIT_WORD})*|(?:currency |figures |amounts )?as (?:written|stated|given|shown)(?: in (?:the )?(?:letters?|documents?|sources?))?)$`);

/** Lowercase words and numbers only, so "Annual CTC:" matches "annual CTC is". */
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/\[\d+\]/g, " ")
    .replace(/[^\p{L}\p{N}₹$€£%]+/gu, " ")
    .trim();
/** A label names things; a verb or modal makes it a statement ("Bonus is payable", "Tenant shall pay"). */
const LABEL_VERB = /\b(?:is|are|was|were|be|been|being|has|have|had|will|would|shall|should|must|may|might|can|could|does|did|do|paid|allows?|requires?|entitled|eligible|payable|refundable|applies|apply)\b/;
const markersOf = (t: string) => [...t.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
const levelOf = (line: string) => line.match(/^\s*(#{1,6})\s/)?.[1].length ?? 0;

/**
 * "The documents don't say Y." / "The lease doesn't mention Y." / "I couldn't find Y.":
 * kept without a citation only when its subject is the documents themselves (not a party:
 * "Acme's offer doesn't include a bonus" is a claim about Acme) and nothing is joined on.
 */
const ABSENCE_SUBJECT =
  /^\s*(?:i|(?:the|this|that|your|these|those|both|either|neither)?\s*(?:[\p{L}'-]+\s+){0,2}?(?:documents?|sources?|files?|letters?|offer letters?|lease|contract|agreement|policy|policies|passages?|text|invoices?|records?|pdf))\s*$/iu;
const ABSENCE_VERB = /\b(?:(?:do|does|did)(?:n't| not)\s+(?:say|state|mention|specify)|(?:is|are)(?:n't| not)\s+(?:stated|mentioned|specified)|(?:says|say) nothing about|couldn't find|could not find)\b/i;
function isPlainAbsence(s: string): boolean {
  const m = ABSENCE_VERB.exec(s);
  if (!m) return false;
  const before = s.slice(0, m.index);
  const after = s.slice(m.index + m[0].length).replace(/[.!]\s*$/, "");
  // Anything joined on ("and the landlord pays", "; Beta is known to...", "— so take Acme") is a second claim.
  const JOINED = /[,;:()—–]|\s-\s|\b(?:and|as|but|so|because|since|while|which|though|although|however|instead|therefore|whereas|plus|also|then|only|just|except|unlike|alone|other|others)\b|\d/i;
  // A plain list of what is missing ("tax rates, deductions or in-hand pay") may use commas.
  const listAfter = after.replace(/,\s+(?=[\p{L}])/gu, " ");
  if (JOINED.test(before) || JOINED.test(listAfter)) return false;
  return ABSENCE_SUBJECT.test(before) && after.trim().split(/\s+/).filter(Boolean).length <= 10;
}

/**
 * "To get exact in-hand pay, upload a payslip from each company." / "Upload the 2025 lease.":
 * a next step the user can take, kept without a citation. It may only name what to get and
 * what kind of file to add: no figures, no verbs that state a fact, nothing joined on.
 */
const SUGGESTION = /^\s*(?:to\s+(?:get|work\s+out|see|find|compare|calculate|check|know)\s+([^,;:()]{1,60}),\s+)?(?:upload|add|ask\s+again\s+with)\s+([^;:()]{1,90}?)\.?\s*$/i;
const STATES_A_FACT = /\b(?:is|are|was|were|has|have|had|will|would|shall|should|must|shows|says|states|pays|gives|earns|costs|which|because|since|so|but|than|better|best|more|most|less|least|higher|highest|lower|lowest)\b/i;
export function isPlainSuggestion(s: string): boolean {
  const m = SUGGESTION.exec(s);
  if (!m) return false;
  const parts = `${m[1] ?? ""} ${m[2]}`;
  return !/\d/.test(parts) && !STATES_A_FACT.test(parts) && !/\[\d+\]/.test(s);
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
  /** The question and the passages behind these markers, as one normalised text to find a label in. */
  const corpusFor = (markers: number[]) => ` ${[ground.question, ...[...new Set(markers)].map((m) => ground.sources.get(m) ?? "")].map(norm).join(" | ")} `;
  /**
   * True when text appears word for word in the corpus, is short, states nothing (no verb
   * like "is" or "shall"), and isn't the tail of a negated phrase ("no relocation bonus")
   * or the head of a conditional one ("bonus payable only if").
   */
  const quoted = (text: string, corpus: string, maxWords: number) => {
    const t = norm(text);
    if (!t || t.split(" ").length > maxWords || LABEL_VERB.test(t)) return false;
    const needle = ` ${t} `;
    for (let at = corpus.indexOf(needle); at >= 0; at = corpus.indexOf(needle, at + 1)) {
      const prev = corpus.slice(0, at).trim().split(" ").pop() ?? "";
      const next = corpus.slice(at + needle.length).trim().split(" ")[0] ?? "";
      if (/^(?:no|not|non|never|neither|nor|without|cannot)$/.test(prev)) continue;
      if (/^(?:only|unless|if|except|provided|subject)$/.test(next)) continue;
      return true;
    }
    return false;
  };
  const columnOk = (cell: string, corpus: string) => {
    const t = norm(cell);
    if (!t || GENERIC_COLUMNS.has(t) || quoted(cell, corpus, 6)) return true;
    // A quoted name with a unit in brackets: "Annual CTC (INR)", "Notice (days)".
    const m = /^(.*?)\(([^()]*)\)\s*$/.exec(cell.trim());
    return !!m && (GENERIC_COLUMNS.has(norm(m[1])) || quoted(m[1], corpus, 6)) && UNIT.test(norm(m[2]));
  };
  /** "Here are your offer letters:", "The fees are:", "Fees:" with the named part quoted. */
  const leadInOk = (line: string, corpus: string) => {
    const t = line.replace(/\*\*|__/g, "").trim().replace(/:\s*$/, "");
    const named = /^here (?:is|are) (?:all )?(?:of )?(?:the |your )?(.+)$/i.exec(t)?.[1] ?? /^(?:the |your )?(.+?) (?:is|are)$/i.exec(t)?.[1] ?? t;
    return quoted(named, corpus, 4);
  };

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
      if (isPlainAbsence(s) || isPlainSuggestion(s)) return true;
      // A lead-in ending in ":" is decided below, by the lines that follow it. It must be a
      // line of its own, so a cited sentence before it can't carry it past that check.
      if (s.trim().endsWith(":") && sentences.length === 1) return true;
      dropped.push(s);
      return false;
    });
    if (keep.length === 0) return null;
    const indent = line.match(/^\s*/)![0];
    return indent + keep.join(" ");
  });

  // Tables: header and separator stay only if a row was kept, and a column name that isn't
  // quoted from the question or those rows' passages is blanked.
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
    const corpus = corpusFor(rowMarkers);
    const cells = lines[i].replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|");
    const safe = cells.map((c) => {
      if (columnOk(c, corpus)) return c.trim();
      dropped.push(c.trim());
      return "";
    });
    kept[i] = `| ${safe.join(" | ")} |`;
  }
  // A heading reaches to the next heading of its level or higher. It stays only if cited
  // lines sit in that reach and its text is quoted from the question or their passages.
  for (let i = 0; i < kept.length; i++) {
    if (!kept[i] || !HEADING.test(kept[i]!)) continue;
    const level = levelOf(kept[i]!);
    const markers: number[] = [];
    for (let j = i + 1; j < lines.length && !(HEADING.test(lines[j]) && levelOf(lines[j]) <= level); j++) if (kept[j]) markers.push(...markersOf(kept[j]!));
    if (markers.length === 0 || !quoted(kept[i]!.replace(/^\s*#{1,6}\s*/, "").replace(/\*\*|__/g, ""), corpusFor(markers), 8)) {
      dropped.push(kept[i]!.trim());
      kept[i] = null;
    }
  }
  // A lead-in stays only if cited lines follow before the next blank line (one blank line
  // may come first, before a table or list) and the thing it names is quoted. A dropped
  // line ends its reach: it introduced that line, not what came after.
  for (let i = 0; i < kept.length; i++) {
    const line = kept[i];
    if (!line || !line.trim().endsWith(":") || MARKER.test(line) || HEADING.test(line) || table.has(i)) continue;
    const markers: number[] = [];
    let j = i + 1;
    if (kept[j] === "") j++;
    for (; j < kept.length && kept[j] !== "" && kept[j] !== null; j++) markers.push(...markersOf(kept[j]!));
    if (markers.length === 0 || !leadInOk(line, corpusFor(markers))) {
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
