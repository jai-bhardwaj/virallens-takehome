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
  const cue = connective || (ANAPHOR.test(q) && words <= 12);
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
