import { z } from "zod";

const voyageResponseSchema = z.object({ data: z.array(z.object({ embedding: z.array(z.number()), index: z.number() })) });

export interface Embedder {
  embed(texts: string[], kind: "document" | "query"): Promise<Float32Array[]>;
}

/** Voyage AI embeddings (Anthropic's recommended embedding provider). Optional. */
export class VoyageEmbedder implements Embedder {
  constructor(
    private apiKey: string,
    private model: string,
    private timeoutMs = 30_000,
  ) {}

  async embed(texts: string[], kind: "document" | "query"): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += 64) {
      const batch = texts.slice(i, i + 64);
      const res = await fetch("https://api.voyageai.com/v1/embeddings", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ input: batch, model: this.model, input_type: kind }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) throw new Error(`Voyage embeddings failed with HTTP ${res.status}`);
      const json = voyageResponseSchema.parse(await res.json());
      json.data.sort((a, b) => a.index - b.index).forEach((d) => out.push(Float32Array.from(d.embedding)));
    }
    return out;
  }
}
