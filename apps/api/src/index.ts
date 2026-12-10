import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { VoyageEmbedder } from "./embeddings.js";
import { ClaudeModel } from "./model.js";
import { makeReranker } from "./rerank.js";

const config = loadConfig();
const db = openDb(config.dataDir);
const model = config.anthropicApiKey ? new ClaudeModel(config.anthropicApiKey, config.anthropicModel, config.anthropicEffort, undefined, {
      timeoutMs: config.limits.modelTimeoutSeconds * 1000,
      maxTokens: config.limits.maxAnswerTokens,
      smallModel: config.anthropicSmallModel,
    }) : undefined;
const embedder = config.voyageApiKey ? new VoyageEmbedder(config.voyageApiKey, config.voyageModel, config.limits.embeddingTimeoutSeconds * 1000) : undefined;
const reranker = makeReranker(config);

const app = createApp({ db, config, model, embedder, reranker });
app.listen(config.port, config.host, () => {
  console.log(`API listening on http://${config.host}:${config.port}`);
  console.log(`  answers: ${model ? `Claude (${config.anthropicModel})` : "OFF - set ANTHROPIC_API_KEY to enable"}`);
  console.log(`  semantic search: ${embedder ? `Voyage (${config.voyageModel})` : "off (keyword search only) - set VOYAGE_API_KEY to enable"}`);
  console.log(`  rerank: ${reranker ? `Voyage (${config.rag.rerankModel})` : "off - set RERANK=on and VOYAGE_API_KEY to enable"}`);
  console.log(`  data: ${config.dataDir}`);
});
