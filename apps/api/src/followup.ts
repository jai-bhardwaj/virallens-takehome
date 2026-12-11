import type { Turn } from "./model.js";

/**
 * Follow-up questions ("and for Starter?", "which days?", "is it renewable?") only make
 * sense with the turn before them. Search runs on a standalone version of the question;
 * the question shown and sent to the model is always the user's own words.
 */

/** Words that open a follow-up: "and", "what about", "same for". */
const CONNECTIVE = /^(?:(?:and|or|but|also|so|then|plus)\b[\s,]*)?(?:(?:what|how) about\b|same (?:for|with)\b|and\b|or\b|but\b|also\b|plus\b)[\s,]*/i;
/** Words that point back at something named earlier. */
const ANAPHOR = /\b(?:it|its|it's|that|this|they|them|their|those|these|there|the same|he|she|his|her)\b/i;
/**
 * A question that picks among things named earlier, with no subject of its own: "Which will
 * give me the most in hand?", "Which one pays better?", "Who offers the highest bonus?".
 * "Which law governs disputes?" names its own subject, so it is not one.
 */
const SELECTOR = /^\s*(?:(?:so|then|ok(?:ay)?|and|now)[\s,]+)?(?:which|who)\s+(?:one|ones|of them|of these|of those|among them|will|would|should|is|are|pays?|gives?|has|have|offers?|comes?)\b/i;

/**
 * A message that hands over a figure for the previous answer to use: "Use 1 SGD = 64 INR",
 * "Assume rent of INR 40,000 a month in Bengaluru".
 */
const GIVES_FIGURE = /^\s*(?:(?:ok(?:ay)?|now|then|and|so)[\s,]+)?(?:use|using|take|assume|assuming|consider|convert|with a rate)\b/i;

export interface FollowUp {
  /** The user's previous question, when there is one. */
  previous?: string;
  /** The question reads as depending on the previous turn. */
  isFollowUp: boolean;
  /** It says so explicitly (opens with "and", "what about", or points back with "it", "those"). */
  cue: boolean;
}

export function detectFollowUp(question: string, history: Turn[]): FollowUp {
  const previous = [...history].reverse().find((t) => t.role === "user")?.content;
  if (!previous) return { isFollowUp: false, cue: false };
  const q = question.trim();
  const words = q.split(/\s+/).length;
  const connective = CONNECTIVE.test(q) && q.replace(CONNECTIVE, "").length < q.length;
  const cue = connective || (ANAPHOR.test(q) && words <= 12) || (SELECTOR.test(q) && words <= 16) || (GIVES_FIGURE.test(q) && words <= 20);
  return { previous, isFollowUp: cue || words <= 6, cue };
}

/**
 * The deterministic rewrite: the follow-up without its opening connective, then the
 * previous question, so search matches passages that hold both ("Starter" and "annual
 * fee"). Keyword search ORs the terms, so the order only matters for reading.
 */
export function ruleRewrite(question: string, previous: string): string {
  const stripped = question.trim().replace(CONNECTIVE, "").replace(/[?.!]+$/, "").trim();
  return `${stripped || question.trim()}\n${previous.trim()}`;
}
