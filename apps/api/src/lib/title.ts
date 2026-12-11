/** What a conversation is called until its first question names it. */
export const NEW_CHAT_TITLE = "New chat";
/** A title made from a question is cut to this many characters (before the "…"). */
export const AUTO_TITLE_CHARS = 60;

/** Trims and makes each run of whitespace or control characters one space. */
export function cleanTitleText(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/gu, " ")
    .trim();
}

/**
 * A conversation's title from its first question: trimmed, runs of whitespace (and any
 * control character) made one space, and cut at 60 characters on a word boundary with
 * "…" added when cut. Plain text: the question is user input and stays untrusted, so the
 * web shows it as a text node. Counts code points, so an emoji is never split in half.
 */
export function chatTitle(question: string): string {
  const clean = cleanTitleText(question);
  const chars = Array.from(clean);
  if (chars.length === 0) return NEW_CHAT_TITLE;
  if (chars.length <= AUTO_TITLE_CHARS) return clean;
  const head = chars.slice(0, AUTO_TITLE_CHARS).join("");
  // The cut lands between two words when the next character is a space; otherwise go back
  // to the last space, unless the first word alone is longer than the limit.
  const lastSpace = head.lastIndexOf(" ");
  const cut = chars[AUTO_TITLE_CHARS] === " " || lastSpace <= 0 ? head : head.slice(0, lastSpace);
  return `${cut.trimEnd()}…`;
}
