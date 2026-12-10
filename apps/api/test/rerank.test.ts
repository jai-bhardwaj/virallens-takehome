import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { insertUser } from "../src/auth.js";
import { openDb } from "../src/db.js";
import { ingest } from "../src/documents.js";
import { retrieve } from "../src/rag.js";
import { makeReranker, VoyageReranker, type Reranker } from "../src/rerank.js";
import { FakeModel, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

const file = (name: string, text: string) => ({ originalname: name, buffer: Buffer.from(text), mimetype: "text/plain", size: text.length });

/** Ranks passages by how often they contain `word`, so the test controls the order. */
class WordReranker implements Reranker {
  seen: string[][] = [];
  constructor(private word: string) {}
  async rerank(_query: string, documents: string[]) {
    this.seen.push(documents);
    return documents
      .map((d, index) => ({ index, score: d.split(this.word).length - 1 }))
      .sort((a, b) => b.score - a.score);
  }
}

async function seed() {
  const db = openDb(":memory:");
  const alice = insertUser(db, "alice@example.com", "x");
  const bob = insertUser(db, "bob@example.com", "x");
  // Keyword search ranks "refund" first; only the last file says "zebra".
  await ingest({ db }, alice, file("a.txt", "Refund refund refund policy for returns."));
  await ingest({ db }, alice, file("b.txt", "Refund policy for orders."));
  await ingest({ db }, alice, file("c.txt", "Refund rules: zebra zebra zebra."));
  await ingest({ db }, bob, file("bob.txt", "Bob's refund zebra zebra zebra zebra."));
  return { db, alice, bob };
}

describe("reranker", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reorders the fused candidates, and only ever sees the asking user's passages", async () => {
    const { db, alice } = await seed();
    const plain = (await retrieve({ db }, alice, "refund")).map((c) => c.documentName);
    expect(plain[0]).toBe("a.txt");
    const reranker = new WordReranker("zebra");
    const reranked = (await retrieve({ db, reranker }, alice, "refund")).map((c) => c.documentName);
    expect(reranked[0]).toBe("c.txt");
    expect(reranked.sort()).toEqual(plain.sort());
    expect(reranker.seen.flat().join(" ")).not.toContain("Bob");
  });

  it("keeps the fused order when the reranker fails or takes too long", async () => {
    const { db, alice } = await seed();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const plain = (await retrieve({ db }, alice, "refund")).map((c) => c.chunkId);
    const failing: Reranker = { rerank: async () => Promise.reject(new Error("HTTP 500")) };
    expect((await retrieve({ db, reranker: failing }, alice, "refund")).map((c) => c.chunkId)).toEqual(plain);
    const hanging: Reranker = { rerank: () => new Promise(() => {}) };
    const started = Date.now();
    const slow = await retrieve({ db, reranker: hanging, options: { rerankTimeoutMs: 50 } }, alice, "refund");
    expect(slow.map((c) => c.chunkId)).toEqual(plain);
    expect(Date.now() - started).toBeLessThan(2000);
    // Indexes out of range or repeated are ignored; passages it leaves out keep their place after it.
    const odd: Reranker = { rerank: async () => [{ index: 2, score: 1 }, { index: 2, score: 1 }, { index: 99, score: 0.5 }] };
    const oddOrder = await retrieve({ db, reranker: odd }, alice, "refund");
    expect(oddOrder.map((c) => c.chunkId)).toEqual([plain[2], plain[0], plain[1]]);
  });

  it("answers through the app with the reranked order", async () => {
    const reranker = new WordReranker("zebra");
    const model = new FakeModel(quoteFirstMatch("zebra", "It says zebra."));
    const { app } = makeApp(model);
    // makeApp has no reranker argument; build the app the same way with one.
    const { createApp } = await import("../src/app.js");
    const db = openDb(":memory:");
    const withReranker = createApp({ db, config: { ...loadConfig({}), dataDir: ":memory:" }, model, reranker });
    for (const a of [app, withReranker]) {
      const agent = await signUp(a, "a@example.com");
      await agent.post("/api/documents").attach("file", Buffer.from("Refund refund policy."), "a.txt");
      await agent.post("/api/documents").attach("file", Buffer.from("Refund rules: zebra."), "c.txt");
      expect((await agent.post("/api/chat").send({ question: "refund rules" })).body.messages[1].status).toBe("answered");
    }
    expect(model.calls[1].sources[0].documentName).toBe("c.txt");
  });

  it("is on only with RERANK=on and a Voyage key, and calls Voyage's rerank API", async () => {
    expect(makeReranker(loadConfig({ VOYAGE_API_KEY: "test-key" }))).toBeUndefined();
    expect(makeReranker(loadConfig({ RERANK: "on" }))).toBeUndefined();
    const r = makeReranker(loadConfig({ RERANK: "on", VOYAGE_API_KEY: "test-key" }));
    expect(r).toBeInstanceOf(VoyageReranker);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.2 }] }), { status: 200 }),
    );
    expect(await r!.rerank("q", ["one", "two"])).toEqual([{ index: 1, score: 0.9 }, { index: 0, score: 0.2 }]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.voyageai.com/v1/rerank");
    expect(JSON.parse(String(init!.body))).toMatchObject({ query: "q", documents: ["one", "two"], model: "rerank-2.5" });
    fetchMock.mockResolvedValue(new Response("nope", { status: 429 }));
    await expect(r!.rerank("q", ["one"])).rejects.toThrow("429");
  });
});
