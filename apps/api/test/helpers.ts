import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import type { AnswerModel, ModelAnswer, SourceForModel } from "../src/model.js";

export type Answerer = (input: { question: string; sources: SourceForModel[] }) => ModelAnswer;

/** A stand-in for Claude so tests are fast, free and deterministic. */
export class FakeModel implements AnswerModel {
  calls: { question: string; sources: SourceForModel[] }[] = [];
  constructor(public answerer: Answerer) {}
  async answer(input: { question: string; sources: SourceForModel[] }) {
    this.calls.push(input);
    return this.answerer(input);
  }
  async summarize() {
    return "A test document.";
  }
}

/** Default fake: cites the first source that contains the given phrase, quoting the phrase. */
export const quoteFirstMatch =
  (phrase: string, answer: string): Answerer =>
  ({ sources }) => {
    const hit = sources.find((s) => s.text.toLowerCase().includes(phrase.toLowerCase()));
    if (!hit) return { status: "not_found", answer: "", citations: [] };
    return { status: "answered", answer: `${answer} [${hit.label}]`, citations: [{ source: hit.label, quote: phrase }] };
  };

export function makeApp(model?: AnswerModel) {
  const db = openDb(":memory:");
  const config = { ...loadConfig({}), dataDir: ":memory:" };
  const app = createApp({ db, config, model });
  return { app, db };
}

export async function signUp(app: ReturnType<typeof makeApp>["app"], email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/signup").send({ email, password: "correct horse battery" });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}
