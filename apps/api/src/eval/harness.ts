import fs from "node:fs";
import path from "node:path";
import { insertUser } from "../auth.js";
import { openDb, type DB } from "../db.js";
import { ingest } from "../documents.js";
import type { AnswerModel, ModelReply, SourceForModel, Turn } from "../model.js";
import { answerQuestion, type RagDeps, type RagResult } from "../rag.js";
import { ABSTAIN_CATEGORIES, MSA, QUESTIONS, VENDOR, type EvalQuestion } from "./questions.js";

/** Records the sources of every answer call, so the eval can see what retrieval sent. */
class RecordingModel implements AnswerModel {
  last: SourceForModel[] | undefined;
  constructor(private inner: AnswerModel) {}
  async answer(input: { question: string; history: Turn[]; sources: SourceForModel[] }): Promise<ModelReply> {
    this.last = input.sources;
    return this.inner.answer(input);
  }
  summarize(input: { documentName: string; text: string }) {
    return this.inner.summarize(input);
  }
}

export interface QuestionResult {
  question: EvalQuestion;
  status: RagResult["status"];
  content: string;
  /** Documents among the passages sent to the model; empty when the model wasn't called. */
  sentDocs: string[];
  sentPassages: number;
  citedDocs: string[];
  retrievalHit: boolean;
  accurate: boolean;
  wrong: boolean;
  abstained: boolean;
  ms: number;
}

export interface Summary {
  questions: number;
  retrievalHitRate: number;
  citationPrecision: number;
  answerAccuracy: number;
  abstentionRate: number;
  falseAbstentionRate: number;
  wrongAnswers: number;
  avgPassagesSent: number;
}

const ABSTAINED = new Set<RagResult["status"]>(["not_found", "declined", "no_documents", "unverified"]);
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

export interface EvalSetup {
  /** The model the pipeline calls (the extractive fake or Claude). */
  model: AnswerModel;
  /** Everything else answerQuestion() takes: embedder, reranker, flags. */
  deps?: Omit<RagDeps, "db" | "model">;
  samplesDir: string;
  /** Run only these question ids (for quick checks). */
  only?: string[];
}

/** Uploads the samples as a fresh user, asks every question in its phase, and scores each answer. */
export async function runEval(setup: EvalSetup): Promise<QuestionResult[]> {
  const db: DB = openDb(":memory:");
  const recorder = new RecordingModel(setup.model);
  const deps: RagDeps = { ...setup.deps, db, model: recorder };
  const alice = insertUser(db, "eval-alice@example.com", "x");
  const bob = insertUser(db, "eval-bob@example.com", "x");
  const file = (rel: string) => {
    const buffer = fs.readFileSync(path.join(setup.samplesDir, rel));
    return { originalname: path.basename(rel), buffer, mimetype: "application/octet-stream", size: buffer.length };
  };
  const ingestDeps = { db, embedder: setup.deps?.embedder, contextHeaders: setup.deps?.options?.contextHeaders };
  await ingest(ingestDeps, alice, file(MSA));
  await ingest(ingestDeps, alice, file(VENDOR));
  await ingest(ingestDeps, bob, { ...file(VENDOR), originalname: "bob-notes.txt", buffer: Buffer.from("Bob's grocery list: apples, bread, coffee.") });

  const idsByName = () =>
    new Map((db.prepare("SELECT id, name FROM documents WHERE user_id = ?").all(alice) as { id: string; name: string }[]).map((r) => [r.name, r.id]));

  const results: QuestionResult[] = [];
  for (const phase of [1, 2] as const) {
    if (phase === 2) await ingest(ingestDeps, alice, file(path.join("v2", MSA)));
    const ids = idsByName();
    for (const q of QUESTIONS.filter((x) => x.phase === phase && (!setup.only || setup.only.includes(x.id)))) {
      recorder.last = undefined;
      const started = Date.now();
      const scope = q.scope?.map((n) => ids.get(n)!).filter(Boolean);
      let r: RagResult;
      try {
        r = await answerQuestion(deps, q.asOtherUser ? bob : alice, q.question, q.history ?? [], scope);
      } catch (err) {
        r = { status: "error", content: (err as Error).message, sources: [] };
      }
      results.push(score(q, r, recorder.last, Date.now() - started));
    }
  }
  db.close();
  return results;
}

function score(q: EvalQuestion, r: RagResult, sent: SourceForModel[] | undefined, ms: number): QuestionResult {
  const sentDocs = [...new Set((sent ?? []).map((s) => s.documentName))];
  const citedDocs = r.sources.filter((s) => s.kind === "cited").map((s) => s.documentName);
  const answered = r.status === "answered" || r.status === "partial";
  const text = norm(r.content);
  const hasAll = q.keyPhrases.every((p) => text.includes(norm(p)));
  const hasBad = (q.mustNotContain ?? []).some((p) => text.includes(norm(p)));
  const shouldAbstain = q.expectedDocs.length === 0;
  return {
    question: q,
    status: r.status,
    content: r.content,
    sentDocs,
    sentPassages: sent?.length ?? 0,
    citedDocs,
    retrievalHit: !shouldAbstain && q.expectedDocs.every((d) => sentDocs.includes(d)),
    accurate: !shouldAbstain && answered && hasAll && !hasBad,
    wrong: answered && (hasBad || shouldAbstain),
    abstained: ABSTAINED.has(r.status),
    ms,
  };
}

const ratio = (n: number, d: number) => (d === 0 ? 0 : n / d);

export function summarize(results: QuestionResult[]): Summary {
  const answerable = results.filter((r) => r.question.expectedDocs.length > 0);
  const abstain = results.filter((r) => ABSTAIN_CATEGORIES.includes(r.question.category) || r.question.expectedDocs.length === 0);
  const cited = results.flatMap((r) => r.citedDocs.map((d) => r.question.expectedDocs.includes(d)));
  const sentTo = results.filter((r) => r.sentPassages > 0);
  return {
    questions: results.length,
    retrievalHitRate: ratio(answerable.filter((r) => r.retrievalHit).length, answerable.length),
    citationPrecision: ratio(cited.filter(Boolean).length, cited.length),
    answerAccuracy: ratio(answerable.filter((r) => r.accurate).length, answerable.length),
    abstentionRate: ratio(abstain.filter((r) => r.abstained).length, abstain.length),
    falseAbstentionRate: ratio(answerable.filter((r) => r.abstained).length, answerable.length),
    wrongAnswers: results.filter((r) => r.wrong).length,
    avgPassagesSent: ratio(sentTo.reduce((n, r) => n + r.sentPassages, 0), sentTo.length),
  };
}
