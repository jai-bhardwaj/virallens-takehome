/**
 * Rebuilds the search index (and embeddings, when VOYAGE_API_KEY is set) of stored
 * documents with the current CONTEXT_HEADERS setting. Run it once after upgrading, or
 * after turning CONTEXT_HEADERS on or off, on the server that holds the database:
 *
 *   npm --prefix apps/api run reindex            # every user's documents
 *   npm --prefix apps/api run reindex -- <email> # one user's
 *
 * Chunk text, versions and answers are unchanged, so every quote check still holds.
 */
import { z } from "zod";
import { loadConfig } from "../config.js";
import { openDb } from "../db.js";
import { reindexDocuments } from "../documents.js";
import { VoyageEmbedder } from "../embeddings.js";
import { queryOne } from "../lib/sql.js";

const config = loadConfig();
const db = openDb(config.dataDir);
const email = process.argv[2]?.trim().toLowerCase();
let userId: string | undefined;
if (email) {
  userId = queryOne(db, z.object({ id: z.string() }), "SELECT id FROM users WHERE email = ?", email)?.id;
  if (!userId) {
    console.error(`No account with the email ${email}.`);
    process.exit(1);
  }
}
const embedder = config.voyageApiKey
  ? new VoyageEmbedder(config.voyageApiKey, config.voyageModel, config.limits.embeddingTimeoutSeconds * 1000)
  : undefined;
const result = await reindexDocuments({ db, embedder, contextHeaders: config.rag.contextHeaders }, userId);
console.log(
  `Re-indexed ${result.documents} documents (${result.chunks} passages) with context headers ${config.rag.contextHeaders ? "on" : "off"}; ` +
    `${embedder ? `${result.embedded} passages re-embedded` : "embeddings unchanged (no VOYAGE_API_KEY)"}.`,
);
db.close();
