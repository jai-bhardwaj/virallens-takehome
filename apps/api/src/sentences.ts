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
export function keepCitedSentences(content: string): SentenceCheck {
  const dropped: string[] = [];
  let cited = 0;
  const lines = content.split("\n");
  const kept: (string | null)[] = lines.map((line) => {
    if (!line.trim()) return "";
    const sentences = splitSentences(line.trim());
    const keep = sentences.filter((s) => {
      if (MARKER.test(s)) {
        cited += 1;
        return true;
      }
      if (ABSENCE.test(s)) return true;
      // A lead-in ending in ":" is decided below, by the lines that follow it.
      if (s.trim().endsWith(":") && s === sentences[sentences.length - 1]) return true;
      dropped.push(s);
      return false;
    });
    if (keep.length === 0) return null;
    const indent = line.match(/^\s*/)![0];
    return indent + keep.join(" ");
  });
  // A lead-in line stays only if a kept, cited line follows before the next blank line.
  for (let i = 0; i < kept.length; i++) {
    const line = kept[i];
    if (!line || !line.trim().endsWith(":") || MARKER.test(line)) continue;
    let supported = false;
    for (let j = i + 1; j < kept.length && kept[j] !== ""; j++) if (kept[j] && MARKER.test(kept[j]!)) supported = true;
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
