// npm run eval: answer-quality eval over samples/. See "Answer quality" in the README.
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../config.js";
import { VoyageEmbedder } from "../embeddings.js";
import { ClaudeModel, type AnswerModel } from "../model.js";
import { makeReranker } from "../rerank.js";
import { ExtractiveModel } from "./extractiveModel.js";
import { runEval, summarize, type QuestionResult, type Summary } from "./harness.js";

const root = path.resolve(import.meta.dirname, "../../../..");
const samplesDir = path.join(root, "samples");
const outFile = path.join(root, "docs", "eval-results.md");
const label = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? process.env.EVAL_LABEL ?? "current";
const only = process.env.EVAL_ONLY?.split(",").map((s) => s.trim()).filter(Boolean);

const config = loadConfig(process.env);
const embedder = config.voyageApiKey
  ? new VoyageEmbedder(config.voyageApiKey, config.voyageModel, config.limits.embeddingTimeoutSeconds * 1000)
  : undefined;
const reranker = makeReranker(config);
const deps = { embedder, reranker, relevance: config.relevance, options: config.rag };

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmtRow = (mode: string, s: Summary, real: boolean) => [
  mode,
  String(s.questions),
  pct(s.retrievalHitRate),
  pct(s.citationPrecision),
  real ? pct(s.answerAccuracy) : "n/a",
  pct(s.abstentionRate),
  pct(s.falseAbstentionRate),
  String(s.wrongAnswers),
  s.avgPassagesSent.toFixed(1),
];
const HEAD = ["Model", "Questions", "Retrieval hit", "Citation precision", "Answer accuracy", "Abstention (should abstain)", "False abstention", "Wrong answers", "Passages sent"];

const md = (rows: string[][]) =>
  [`| ${HEAD.join(" | ")} |`, `|${HEAD.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

function details(results: QuestionResult[], real: boolean): string {
  const lines = ["| Id | Category | Status | Docs sent | Cited | Hit | Accurate | Wrong |", "|---|---|---|---|---|---|---|---|"];
  for (const r of results) {
    const yes = (b: boolean) => (b ? "yes" : "");
    lines.push(
      `| ${r.question.id} | ${r.question.category} | ${r.status} | ${r.sentDocs.join(", ") || "none"} | ${[...new Set(r.citedDocs)].join(", ")} | ${yes(r.retrievalHit)} | ${real ? yes(r.accurate) : "n/a"} | ${yes(r.wrong)} |`,
    );
  }
  return lines.join("\n");
}

const runs: { mode: string; real: boolean; results: QuestionResult[] }[] = [];
const modes: { mode: string; real: boolean; model: AnswerModel }[] = [{ mode: "extractive fake", real: false, model: new ExtractiveModel() }];
if (config.anthropicApiKey) {
  modes.push({
    mode: `Claude (${config.anthropicModel})`,
    real: true,
    model: new ClaudeModel(config.anthropicApiKey, config.anthropicModel, config.anthropicEffort, undefined, {
      timeoutMs: config.limits.modelTimeoutSeconds * 1000,
      maxTokens: config.limits.maxAnswerTokens,
      smallModel: config.anthropicSmallModel,
    }),
  });
}
for (const m of modes) runs.push({ mode: m.mode, real: m.real, results: await runEval({ model: m.model, deps, samplesDir, only }) });

const rows = runs.map((r) => fmtRow(r.mode, summarize(r.results), r.real));
const notes = [
  `Label: ${label}. Run at ${new Date().toISOString()}.`,
  `Search: keyword (FTS5)${embedder ? ` + vectors (${config.voyageModel})` : " only (no VOYAGE_API_KEY)"}${reranker ? `, reranked by ${config.rag.rerankModel}` : ", no reranker"}.`,
  `Flags: ${Object.entries(config.rag).filter(([k]) => !/Model$|Ms$|Candidates$/.test(k)).map(([k, v]) => `${k}=${v}`).join(", ")}.`,
  config.anthropicApiKey
    ? "Claude was called for every question that passed the gates."
    : "No ANTHROPIC_API_KEY: only the extractive fake ran, so these are retrieval-level numbers. Answer accuracy needs the real model and is n/a.",
  "Retrieval hit: every expected document was among the passages sent to the model. Citation precision: verified citations that point at an expected document. Abstention: not-in-docs, off-topic and other-user questions answered with not found or declined. False abstention: answerable questions that got no answer. Wrong answers: an answer that contains an old version's value or the planted claim, or any answer to a question that should have been declined.",
];

const out = [
  "# Eval results",
  "",
  ...notes.map((n) => `- ${n}`),
  "",
  md(rows),
  "",
  ...runs.flatMap((r) => [`## ${r.mode}`, "", details(r.results, r.real), ""]),
].join("\n");
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, out);

console.log(notes.slice(0, 4).join("\n"));
console.table(rows.map((r) => Object.fromEntries(HEAD.map((h, i) => [h, r[i]]))));
console.log(`Wrote ${path.relative(root, outFile)}`);
