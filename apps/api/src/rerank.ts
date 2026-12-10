import { z } from "zod";
import type { Config } from "./config.js";

/** Scores passages against a query, most relevant first. Indexes refer to the input order. */
export interface Reranker {
  rerank(query: string, documents: string[]): Promise<{ index: number; score: number }[]>;
}

const voyageRerankSchema = z.object({ data: z.array(z.object({ index: z.number().int().min(0), relevance_score: z.number() })) });

/** Voyage AI's cross-encoder reranker (rerank-2.5), called with the same key as the embeddings. */
export class VoyageReranker implements Reranker {
  constructor(
    private apiKey: string,
    private model: string,
    private timeoutMs = 4000,
  ) {}

  async rerank(query: string, documents: string[]) {
    if (documents.length === 0) return [];
    const res = await fetch("https://api.voyageai.com/v1/rerank", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ query, documents, model: this.model, top_k: documents.length, truncation: true }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Voyage rerank failed with HTTP ${res.status}`);
    const json = voyageRerankSchema.parse(await res.json());
    return json.data
      .filter((d) => d.index < documents.length)
      .map((d) => ({ index: d.index, score: d.relevance_score }))
      .sort((a, b) => b.score - a.score);
  }
}

/** The reranker when RERANK=on and VOYAGE_API_KEY is set; otherwise none, and search keeps its fused order. */
export function makeReranker(config: Pick<Config, "voyageApiKey" | "rag">): Reranker | undefined {
  if (!config.rag.rerank || !config.voyageApiKey) return undefined;
  return new VoyageReranker(config.voyageApiKey, config.rag.rerankModel, config.rag.rerankTimeoutMs);
}
