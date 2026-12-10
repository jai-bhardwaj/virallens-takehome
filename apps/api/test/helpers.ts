import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import type { Embedder } from "../src/embeddings.js";
import { CSRF_HEADER } from "../src/lib/security.js";
import type { AnswerModel, ModelAnswer, SourceForModel, TokenUsage } from "../src/model.js";

export type Answerer = (input: { question: string; sources: SourceForModel[] }) => ModelAnswer;

/** Tokens every FakeModel answer reports: 2,500 tokens, so 3 credits at the default 1,000 tokens per credit. */
export const FAKE_ANSWER_USAGE: TokenUsage = { inputTokens: 2000, outputTokens: 500 };
/** Tokens every FakeModel overview reports: 1 credit at the default rate. */
export const FAKE_SUMMARY_USAGE: TokenUsage = { inputTokens: 800, outputTokens: 100 };

/** A stand-in for Claude so tests are fast, free and deterministic. Reports a fixed usage per call. */
export class FakeModel implements AnswerModel {
  calls: { question: string; sources: SourceForModel[] }[] = [];
  summaries = 0;
  constructor(
    public answerer: Answerer,
    public usage: TokenUsage = FAKE_ANSWER_USAGE,
  ) {}
  async answer(input: { question: string; sources: SourceForModel[] }) {
    this.calls.push(input);
    return { ...this.answerer(input), usage: this.usage };
  }
  async summarize() {
    this.summaries += 1;
    return { text: "A test document.", usage: FAKE_SUMMARY_USAGE };
  }
}

/** The header the web client sends on every request (CSRF protection). */
export const CSRF = { [CSRF_HEADER]: "XMLHttpRequest" } as const;

type App = ReturnType<typeof makeApp>["app"];

/** A cookie-keeping client that sends the app's CSRF header, like the web client does. */
export function client(app: App) {
  return request.agent(app).set(CSRF);
}

/** A one-off request without cookies, with the CSRF header. */
export const anon = (app: App) => {
  const r = request(app);
  return {
    get: (url: string) => r.get(url).set(CSRF),
    post: (url: string) => r.post(url).set(CSRF),
    delete: (url: string) => r.delete(url).set(CSRF),
    patch: (url: string) => r.patch(url).set(CSRF),
    put: (url: string) => r.put(url).set(CSRF),
  };
};

/** Default fake: cites the first source that contains the given phrase, quoting the phrase. */
export const quoteFirstMatch =
  (phrase: string, answer: string): Answerer =>
  ({ sources }) => {
    const hit = sources.find((s) => s.text.toLowerCase().includes(phrase.toLowerCase()));
    if (!hit) return { status: "not_found", answer: "", citations: [] };
    return { status: "answered", answer: `${answer} [${hit.label}]`, citations: [{ source: hit.label, quote: phrase }] };
  };

/** Embeds every text as the same vector after a delay, to widen race windows in tests. */
export class SlowEmbedder implements Embedder {
  constructor(private ms = 50) {}
  async embed(texts: string[]) {
    await new Promise((r) => setTimeout(r, this.ms));
    return texts.map(() => Float32Array.from([1, 0, 0]));
  }
}

/** `env` overrides settings the way the environment would, e.g. { MAX_DOCUMENTS_PER_USER: "3" }. */
export function makeApp(model?: AnswerModel, embedder?: Embedder, env: Record<string, string> = {}) {
  const db = openDb(":memory:");
  const config = { ...loadConfig(env), dataDir: ":memory:" };
  const app = createApp({ db, config, model, embedder });
  return { app, db };
}

export const PASSWORD = "correct horse battery";

export async function signUp(app: App, email: string) {
  const agent = client(app);
  const res = await agent.post("/api/auth/signup").send({ email, password: PASSWORD });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

/** Deterministic bag-of-words embedder: texts sharing words get similar vectors, so hybrid search runs in tests. */
export class HashEmbedder implements Embedder {
  constructor(private dims = 64) {}
  async embed(texts: string[]) {
    return texts.map((text) => {
      const v = new Float32Array(this.dims);
      for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
        let h = 0;
        for (const ch of word) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % this.dims] += 1;
      }
      return v;
    });
  }
}
