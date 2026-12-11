/**
 * Slash commands for the ask box. Typing "/" opens a short menu; picking a command only writes a
 * question into the ask box (or opens the "Ask within" menu). Nothing here talks to the model:
 * the question is sent through the same ask path as any typed question, so every answer is still
 * drawn only from the documents and every quote is still checked against the file.
 */
export type SlashCommand = {
  /** What is typed after the slash. */
  name: string;
  /** The label in the menu. */
  label: string;
  /** One line on what it does. */
  hint: string;
  /** The question it writes, or "scope" to open the "Ask within" menu instead. */
  action: { kind: "fill"; text: string } | { kind: "scope" };
};

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    name: "summarize",
    label: "Summarize",
    hint: "The key points, each with its quote",
    action: { kind: "fill", text: "Summarize the key points, quoting the passage for each one." },
  },
  {
    name: "compare",
    label: "Compare",
    hint: "Where the documents agree and differ",
    action: { kind: "fill", text: "Compare these documents: where do they agree, and where do they differ?" },
  },
  {
    name: "quote",
    label: "Find a quote",
    hint: "The exact passage about a topic",
    action: { kind: "fill", text: "Find the exact passage about " },
  },
  {
    name: "dates",
    label: "Dates and deadlines",
    hint: "Every date, term and notice period",
    action: { kind: "fill", text: "List every date, deadline, term and notice period, with the passage for each." },
  },
  {
    name: "within",
    label: "Ask within…",
    hint: "Pick a folder or one file to ask",
    action: { kind: "scope" },
  },
];

/**
 * The slash query in the ask box, or null when the menu should be closed: the text starts with
 * "/" and has no space or new line yet ("/co" gives "co").
 */
export function slashQuery(text: string): string | null {
  if (!text.startsWith("/")) return null;
  const q = text.slice(1);
  return /\s/.test(q) ? null : q.toLowerCase();
}

/** The commands that match a slash query, by the start of their name or of any word of their label. */
export function matchCommands(query: string): SlashCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SLASH_COMMANDS];
  return SLASH_COMMANDS.filter(
    (c) => c.name.startsWith(q) || c.label.toLowerCase().split(/[\s…]+/).some((w) => w.startsWith(q)),
  );
}
