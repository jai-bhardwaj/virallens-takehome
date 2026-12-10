import type { AnswerModel, ModelReply, SourceForModel, Turn } from "../model.js";
import { subjectTerms } from "../search.js";

/** A rough stem, so "terminate" and "termination" count as the same word. */
const stem = (w: string) => w.toLowerCase().slice(0, 5);

/**
 * A deterministic stand-in for Claude used by `npm run eval` without an API key.
 * It answers by copying the source lines that share the most words with the question,
 * citing them exactly, so the rest of the pipeline (quote check, sentence check,
 * sources shown) runs for real. It reads no meaning: its answers say nothing about
 * answer quality, only about which passages retrieval put in front of the model.
 */
export class ExtractiveModel implements AnswerModel {
  async answer(input: { question: string; history: Turn[]; sources: SourceForModel[] }): Promise<ModelReply> {
    const terms = new Set(subjectTerms(input.question).map(stem));
    if (terms.size === 0) return { status: "not_found", answer: "", citations: [] };
    const lines = input.sources.flatMap((s) =>
      s.text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length >= 3)
        .map((line) => ({ label: s.label, line, words: new Set((line.match(/[\p{L}\p{N}]+/gu) ?? []).map(stem)) })),
    );
    // Greedy cover: take the line matching the most question words not yet covered, up to three lines.
    const covered = new Set<string>();
    const picked: typeof lines = [];
    for (let i = 0; i < 3; i++) {
      let best: (typeof lines)[number] | undefined;
      let bestHits = 0;
      for (const l of lines) {
        if (picked.includes(l)) continue;
        const hits = [...terms].filter((t) => !covered.has(t) && l.words.has(t)).length;
        if (hits > bestHits) {
          best = l;
          bestHits = hits;
        }
      }
      if (!best) break;
      picked.push(best);
      for (const t of terms) if (best.words.has(t)) covered.add(t);
    }
    if (picked.length === 0) return { status: "not_found", answer: "", citations: [] };
    return {
      status: "answered",
      answer: picked.map((p) => `${p.line} [${p.label}]`).join(" "),
      citations: picked.map((p) => ({ source: p.label, quote: p.line })),
      usage: { inputTokens: 0, outputTokens: 0 },
    };
  }

  async summarize() {
    return { text: "", usage: { inputTokens: 0, outputTokens: 0 } };
  }
}
