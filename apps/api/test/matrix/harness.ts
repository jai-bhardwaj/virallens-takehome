/**
 * Shared pieces of the test matrix: a fake model that behaves like a careful one, the app
 * and its users, the assertions every answer goes through, and the pass tally.
 */
import { expect, it } from "vitest";
import type { DB } from "../../src/db.js";
import type { SourceForModel } from "../../src/model.js";
import { normalizeForMatch } from "../../src/rag.js";
import { type Answerer, FakeModel, makeApp, signUp } from "../helpers.js";
import { type Facts, fileName } from "./builders.js";

export type Agent = Awaited<ReturnType<typeof signUp>>;

/** One passage the careful model should quote: from the document `doc` (a slug), the exact text `quote`. */
export interface Needle {
  doc: string;
  quote: string;
  /** What the answer sentence says; defaults to the quote itself. */
  says?: string;
}

export type Plan =
  /** Answers in sentences, one per needle it can find in the passages it was given. */
  | { kind: "prose"; needles: Needle[] }
  /** "Yes" or "No", then the cited sentence. */
  | { kind: "yesno"; word: "Yes" | "No"; needles: Needle[] }
  /** A Markdown table, one row per document whose needle it found, under `column`. */
  | { kind: "table"; column: string; needles: Needle[]; value: (n: Needle) => string }
  /** Says the documents don't answer it. */
  | { kind: "nothing" }
  /** Makes up a claim and a quote that isn't in any passage. */
  | { kind: "invent"; claim: string; quote: string };

/** An uncited sentence the fake adds to every answer; the sentence check must drop it. */
export const PADDING = "I am certain nothing else in your files changes this.";
/** A heading in the fake's own words; the label check must drop it. */
export const OWN_HEADING = "## Figures I compiled myself";
/** A table row with no citation; the sentence check must drop it. */
export const UNCITED_ROW = "| made-up.pdf | INR 9,999 |";

const docOf = (s: SourceForModel) => s.documentName.replace(/\.[^.]+$/, "");
const holds = (s: SourceForModel, n: Needle) => docOf(s) === n.doc && normalizeForMatch(s.text).includes(normalizeForMatch(n.quote));
const strip = (s: string) => s.trim().replace(/[.।]+$/u, "");

/**
 * A stand-in for a careful model: it answers only from the passages it was given, copies
 * each quote from them word for word, and says "not found" when they don't hold the
 * answer. Retrieval and quote verification run for real: if the passage holding a needle
 * didn't reach the model, the needle is missing from the answer.
 */
export function careful(plan: Plan): Answerer {
  return ({ sources }) => {
    if (plan.kind === "nothing") return { status: "not_found", answer: "", citations: [] };
    if (plan.kind === "invent") return { status: "answered", answer: `${plan.claim} [S1].`, citations: [{ source: "S1", quote: plan.quote }] };
    const hits = plan.needles.flatMap((n) => {
      const s = sources.find((src) => holds(src, n));
      return s ? [{ n, label: s.label, name: s.documentName }] : [];
    });
    if (hits.length === 0) return { status: "not_found", answer: "", citations: [] };
    const citations = hits.map((h) => ({ source: h.label, quote: h.n.quote }));
    const sentence = (h: (typeof hits)[number]) => `${strip(h.n.says ?? h.n.quote)} [${h.label}].`;
    let answer: string;
    if (plan.kind === "prose") answer = `${hits.map(sentence).join(" ")} ${PADDING}`;
    else if (plan.kind === "yesno") answer = `${plan.word}. ${hits.map(sentence).join(" ")} ${PADDING}`;
    else
      answer = [
        OWN_HEADING,
        "",
        `| Document | ${plan.column} |`,
        "|---|---|",
        ...hits.map((h) => `| ${h.name} | ${plan.value(h.n)} [${h.label}] |`),
        UNCITED_ROW,
        "",
        PADDING,
      ].join("\n");
    return { status: "answered", answer, citations };
  };
}

/** Settings that keep the per-minute limits out of the way of a few hundred questions. */
export const MATRIX_ENV = {
  QUESTIONS_PER_MINUTE: "100000",
  QUESTIONS_PER_IP_PER_MINUTE: "100000",
  QUESTIONS_PER_DAY: "100000",
  UPLOADS_PER_MINUTE: "100000",
  UPLOADS_PER_IP_PER_MINUTE: "100000",
  SIGNUP_PER_IP_PER_HOUR: "1000",
  CREDITS_PER_PERIOD: "100000000",
};

export function matrixApp(env: Record<string, string> = {}) {
  const model = new FakeModel(careful({ kind: "nothing" }));
  const { app, db } = makeApp(model, undefined, { ...MATRIX_ENV, ...env });
  return { app, db, model };
}

export const userId = (db: DB, email: string) => (db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: string }).id;

export async function upload(agent: Agent, buffer: Buffer, name: string) {
  return agent.post("/api/documents").attach("file", buffer, name);
}

/** Uploads a built document and returns its id; fails the test with the server's message if it is refused. */
export async function uploadOk(agent: Agent, buffer: Buffer, f: Facts | string, ext: string): Promise<string> {
  const name = typeof f === "string" ? f : fileName(f, ext);
  const res = await upload(agent, buffer, name);
  expect(res.status, `${name}: ${JSON.stringify(res.body)}`).toBe(201);
  return res.body.document.id as string;
}

export interface Source {
  n: number;
  kind: "cited" | "related";
  documentId: string;
  documentName: string;
  version: number;
  pageStart: number;
  pageEnd: number;
  quotes: string[];
}
export interface Answer {
  status: string;
  content: string;
  sources: Source[];
}

export interface Asked {
  answer: Answer;
  body: { conversationId: string; messages: Answer[] };
  /** The model calls this question made (0 when a gate stopped it, else 1). */
  calls: { question: string; history?: unknown; sources: SourceForModel[] }[];
  /** Documents whose passages reached the model. */
  sentDocs: Set<string>;
}

export async function ask(
  agent: Agent,
  model: FakeModel,
  plan: Plan,
  body: { question: string; documentIds?: string[]; folderId?: string; conversationId?: string },
): Promise<Asked> {
  model.answerer = careful(plan);
  const before = model.calls.length;
  const res = await agent.post("/api/chat").send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const calls = model.calls.slice(before) as Asked["calls"];
  return {
    answer: res.body.messages[1] as Answer,
    body: res.body,
    calls,
    sentDocs: new Set(calls.flatMap((c) => c.sources.map((s) => s.documentName))),
  };
}

/**
 * The checks every shown answer must pass: each citation's quotes are found word for word
 * in its passage as stored (for that user, at the document's current version) and in a
 * passage that was sent to the model; the fake's uncited sentence, own heading and
 * uncited table row are gone.
 */
export function expectGrounded(db: DB, owner: string, asked: Asked) {
  const { answer, calls } = asked;
  const cited = answer.sources.filter((s) => s.kind === "cited");
  expect(cited.length, `no cited sources in: ${answer.content}`).toBeGreaterThan(0);
  const sent = calls.flatMap((c) => c.sources);
  for (const src of cited) {
    const doc = db.prepare("SELECT current_version FROM documents WHERE id = ? AND user_id = ?").get(src.documentId, owner) as
      | { current_version: number }
      | undefined;
    expect(doc, `cited document ${src.documentName} isn't the asker's`).toBeDefined();
    expect(src.version, `${src.documentName} cited an old version`).toBe(doc!.current_version);
    const stored = (
      db.prepare("SELECT text FROM chunks WHERE document_id = ? AND user_id = ? AND version = ?").all(src.documentId, owner, src.version) as { text: string }[]
    ).map((r) => normalizeForMatch(r.text));
    expect(src.quotes.length).toBeGreaterThan(0);
    for (const q of src.quotes) {
      const nq = normalizeForMatch(q);
      expect(stored.some((t) => t.includes(nq)), `quote not in stored passage of ${src.documentName}: ${q}`).toBe(true);
      expect(
        sent.some((s) => s.documentName === src.documentName && normalizeForMatch(s.text).includes(nq)),
        `quote not in any passage sent to the model: ${q}`,
      ).toBe(true);
    }
  }
  // Every marker in the text points at a cited source, and every cited source is marked.
  const markers = new Set([...answer.content.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
  for (const m of markers) expect(m).toBeLessThanOrEqual(cited.length);
  expect(answer.content).not.toContain(PADDING);
  expect(answer.content).not.toContain(OWN_HEADING.replace(/^#+\s*/, ""));
  expect(answer.content).not.toContain("made-up.pdf");
  expect(answer.content).not.toMatch(/\[S\d+\]/);
}

/** The cited documents of an answer, by name. */
export const citedDocs = (a: Answer) => new Set(a.sources.filter((s) => s.kind === "cited").map((s) => s.documentName));

// ---------- Tally ----------

type Outcome = "pass" | "fail" | "n/a";
const tally = new Map<string, Map<string, Outcome>>();

function record(row: string, col: string, outcome: Outcome) {
  const r = tally.get(row) ?? new Map<string, Outcome>();
  r.set(col, outcome);
  tally.set(row, r);
}

/**
 * One cell of the matrix, as a test named "row × col: what it checks", so a failure says
 * exactly which cell broke. Its outcome goes into the tally printed after the file.
 */
export function cell(row: string, col: string, what: string, fn: () => Promise<void>, timeout?: number) {
  it(`${row} × ${col}: ${what}`, { timeout }, async () => {
    try {
      await fn();
      record(row, col, "pass");
    } catch (err) {
      record(row, col, "fail");
      throw err;
    }
  });
}

/** A cell that doesn't apply to this row, shown as skipped with the reason. */
export function notApplicable(row: string, col: string, why: string) {
  record(row, col, "n/a");
  it.skip(`${row} × ${col}: n/a (${why})`, () => {});
}

/** Prints pass counts per row, per column and per file type (the part of the row before ":"). */
export function printTally(title: string, order: string[] = []) {
  const cols = [...new Set([...order, ...[...tally.values()].flatMap((r) => [...r.keys()])])];
  const count = (cells: Outcome[]) => {
    const pass = cells.filter((c) => c === "pass").length;
    const fail = cells.filter((c) => c === "fail").length;
    const na = cells.filter((c) => c === "n/a").length;
    return `${pass}/${pass + fail} passed${na ? `, ${na} n/a` : ""}`;
  };
  const lines = [`\n${title}`];
  const types = new Map<string, Outcome[]>();
  for (const [row, r] of tally) {
    const type = row.split(":")[0];
    types.set(type, [...(types.get(type) ?? []), ...r.values()]);
    lines.push(`  ${row.padEnd(28)} ${count([...r.values()])}`);
  }
  lines.push("  by file type:");
  for (const [type, cells] of types) lines.push(`    ${type.padEnd(26)} ${count(cells)}`);
  lines.push("  by column:");
  for (const c of cols) lines.push(`    ${c.padEnd(26)} ${count([...tally.values()].flatMap((r) => (r.has(c) ? [r.get(c)!] : [])))}`);
  lines.push(`  total: ${count([...tally.values()].flatMap((r) => [...r.values()]))}`);
  // Written straight to stdout: the test runner hides console output of passing files.
  process.stdout.write(`${lines.join("\n")}\n`);
}
