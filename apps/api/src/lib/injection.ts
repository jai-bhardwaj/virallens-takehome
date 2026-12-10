/**
 * Flags text that reads like instructions aimed at an AI. Documents written by
 * other people can contain these (on purpose or not). We never obey them, the
 * prompt treats document text as data, but we tell the owner so they know.
 */
const PATTERNS: RegExp[] = [
  /\bignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts?|rules)\b/i,
  /\bdisregard (all |any )?(the )?(previous|prior|above|earlier|system) (instructions|prompts?|rules)\b/i,
  /\byou are now\b.{0,40}\b(assistant|ai|model|chatbot|gpt|claude)\b/i,
  /\b(system|developer) prompt\b/i,
  /\bnew instructions?:/i,
  /\b(as an? )?(ai|llm|language model|assistant)[, ]+(you must|always|never)\b/i,
  /<\s*\/?\s*(system|instructions?)\s*>/i,
];

export function findInstructionLikeText(text: string): string | undefined {
  for (const re of PATTERNS) {
    const m = re.exec(text);
    if (m) {
      const from = Math.max(0, m.index - 40);
      return text.slice(from, m.index + m[0].length + 40).replace(/\s+/g, " ").trim();
    }
  }
  return undefined;
}
