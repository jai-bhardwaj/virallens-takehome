import path from "node:path";

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Config {
  port: number;
  host: string;
  trustProxy: boolean | string;
  dataDir: string;
  webOrigin: string;
  /** Origins (scheme://host[:port]) allowed to send state-changing requests, from WEB_ORIGIN (comma-separated). */
  allowedOrigins: string[];
  /** NODE_ENV=production. Turns on HSTS and, unless COOKIE_SECURE=false, Secure cookies. */
  production: boolean;
  cookieSecure: boolean;
  /** A session ends this many days after sign-in, however active it is. */
  sessionDays: number;
  /** A session also ends after this many hours without a request. */
  sessionIdleHours: number;
  /** Signed-in sessions kept per user; signing in again past this ends the oldest. */
  maxSessionsPerUser: number;
  credits: CreditSettings;
  relevance: RelevanceSettings;
  maxUploadMb: number;
  limits: Limits;
  anthropicApiKey?: string;
  anthropicModel: string;
  anthropicEffort: Effort;
  /** The cheaper model for optional checks (support check, follow-up rewrite). */
  anthropicSmallModel: string;
  voyageApiKey?: string;
  voyageModel: string;
  /** Answer-quality switches (see "Answer quality" in the README). */
  rag: RagOptions;
}

/** Answer-quality features, each behind its own environment flag. */
export interface RagOptions {
  /** RERANK=on: rerank the fused candidates with Voyage (needs VOYAGE_API_KEY). Off by default. */
  rerank: boolean;
  rerankModel: string;
  /** How many fused candidates the reranker sees. */
  rerankCandidates: number;
  /** The reranker's time budget; past it the fused order is used. */
  rerankTimeoutMs: number;
  /**
   * WHOLE_DOCUMENT_MODE (on by default): when every document in scope fits in
   * wholeDocumentMaxTokens, send all of their passages instead of the top matches.
   */
  wholeDocument: boolean;
  wholeDocumentMaxTokens: number;
  /** SENTENCE_CHECK (on by default): drop answer sentences that carry no verified citation. */
  sentenceCheck: boolean;
  /** SUPPORT_CHECK=model (off by default): a small Claude call checks each cited sentence against its quotes. */
  supportCheck: boolean;
  /** CONTEXT_HEADERS (on by default): index chunks with "document name · section heading". */
  contextHeaders: boolean;
  /** FOLLOWUP_REWRITE: how follow-ups become standalone questions for search. "rules" by default. */
  followUpRewrite: "off" | "rules" | "model";
}

export type CreditPeriod = "day" | "month";

/** AI credits: a per-user balance that bounds model spend (see "Credits" in the README). */
export interface CreditSettings {
  /** Credits each user gets at the start of every period. */
  perPeriod: number;
  period: CreditPeriod;
  /** Model tokens (input + output) that one credit pays for. */
  tokensPerCredit: number;
  /** Held before a question's model call; the most one question can cost. */
  reservePerQuestion: number;
  /** Held before a document overview's model call; the most one overview can cost. */
  reservePerSummary: number;
  /** Lowercased emails that are never charged (admins, demo accounts). */
  unlimitedEmails: Set<string>;
}

/**
 * When retrieval counts as "found something". Below these the app answers
 * "not in your documents" without calling the model.
 */
export interface RelevanceSettings {
  /** Share of the question's search terms that must appear in the retrieved passages (0 to 1). */
  minTermCoverage: number;
  /** Or at least this many of the question's terms, for long questions. */
  minMatchedTerms: number;
  /** Or a semantic match at least this close (cosine similarity, when embeddings are on). */
  minVectorScore: number;
}

/** Every abuse and cost limit, all overridable from the environment. Counts are per user unless the name says IP. */
export interface Limits {
  maxDocumentsPerUser: number;
  maxStorageMbPerUser: number;
  maxPdfPages: number;
  maxVersionsPerDocument: number;
  signupPerIpPerHour: number;
  loginPerIpPerMinute: number;
  /** Failed sign-ins on one account before it is locked for a while. */
  loginLockoutAfter: number;
  /** Failed sign-ins from one IP (any account) before that IP is locked for a while. */
  loginIpLockoutAfter: number;
  loginLockoutBaseSeconds: number;
  loginLockoutMaxMinutes: number;
  uploadsPerMinute: number;
  uploadsPerIpPerMinute: number;
  questionsPerMinute: number;
  questionsPerIpPerMinute: number;
  questionsPerDay: number;
  maxQuestionChars: number;
  maxAnswerTokens: number;
  jsonBodyKb: number;
  modelTimeoutSeconds: number;
  embeddingTimeoutSeconds: number;
  /** Flat folders one account can make. */
  maxFoldersPerUser: number;
  /** Folder creates, renames, deletes and document moves per minute. */
  folderChangesPerMinute: number;
  /** Saved chats one account can keep. */
  maxChatsPerUser: number;
  /** Chat creates, renames and deletes per minute. */
  chatChangesPerMinute: number;
}

export function loadLimits(env: NodeJS.ProcessEnv = process.env): Limits {
  return {
    maxDocumentsPerUser: num(env.MAX_DOCUMENTS_PER_USER, 100),
    maxStorageMbPerUser: num(env.MAX_STORAGE_MB_PER_USER, 200),
    maxPdfPages: num(env.MAX_PDF_PAGES, 1000),
    maxVersionsPerDocument: num(env.MAX_VERSIONS_PER_DOCUMENT, 5),
    signupPerIpPerHour: num(env.SIGNUP_PER_IP_PER_HOUR, 10),
    loginPerIpPerMinute: num(env.LOGIN_PER_IP_PER_MINUTE, 20),
    loginLockoutAfter: num(env.LOGIN_LOCKOUT_AFTER, 5),
    loginIpLockoutAfter: num(env.LOGIN_IP_LOCKOUT_AFTER, 30),
    loginLockoutBaseSeconds: num(env.LOGIN_LOCKOUT_BASE_SECONDS, 30),
    loginLockoutMaxMinutes: num(env.LOGIN_LOCKOUT_MAX_MINUTES, 15),
    uploadsPerMinute: num(env.UPLOADS_PER_MINUTE, 60),
    uploadsPerIpPerMinute: num(env.UPLOADS_PER_IP_PER_MINUTE, 120),
    questionsPerMinute: num(env.QUESTIONS_PER_MINUTE, 10),
    questionsPerIpPerMinute: num(env.QUESTIONS_PER_IP_PER_MINUTE, 30),
    questionsPerDay: num(env.QUESTIONS_PER_DAY, 200),
    maxQuestionChars: num(env.MAX_QUESTION_CHARS, 2000),
    maxAnswerTokens: num(env.MAX_ANSWER_TOKENS, 16000),
    jsonBodyKb: num(env.JSON_BODY_LIMIT_KB, 64),
    modelTimeoutSeconds: num(env.MODEL_TIMEOUT_SECONDS, 90),
    embeddingTimeoutSeconds: num(env.EMBEDDING_TIMEOUT_SECONDS, 30),
    maxFoldersPerUser: num(env.MAX_FOLDERS_PER_USER, 20),
    folderChangesPerMinute: num(env.FOLDER_CHANGES_PER_MINUTE, 120),
    maxChatsPerUser: num(env.MAX_CHATS_PER_USER, 500),
    chatChangesPerMinute: num(env.CHAT_CHANGES_PER_MINUTE, 120),
  };
}

const flag = (value: string | undefined, fallback: boolean) =>
  value === undefined || value === "" ? fallback : ["on", "true", "1", "yes"].includes(value.trim().toLowerCase());

export function loadRagOptions(env: NodeJS.ProcessEnv = process.env): RagOptions {
  return {
    rerank: flag(env.RERANK, false),
    rerankModel: env.VOYAGE_RERANK_MODEL || "rerank-2.5",
    rerankCandidates: Math.floor(num(env.RERANK_CANDIDATES, 30)),
    rerankTimeoutMs: Math.floor(num(env.RERANK_TIMEOUT_MS, 4000)),
    wholeDocument: flag(env.WHOLE_DOCUMENT_MODE, true),
    wholeDocumentMaxTokens: Math.floor(num(env.WHOLE_DOCUMENT_MAX_TOKENS, 30_000)),
    sentenceCheck: flag(env.SENTENCE_CHECK, true),
    supportCheck: (env.SUPPORT_CHECK ?? "").trim().toLowerCase() === "model",
    contextHeaders: flag(env.CONTEXT_HEADERS, true),
    followUpRewrite: (["off", "rules", "model"] as const).find((m) => m === env.FOLLOWUP_REWRITE?.trim().toLowerCase()) ?? "rules",
  };
}

function fraction(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : fallback;
}

const originOf = (value: string): string | undefined => {
  try {
    return new URL(value.trim()).origin;
  } catch {
    return undefined;
  }
};

export function loadCreditSettings(env: NodeJS.ProcessEnv = process.env, limits = loadLimits(env)): CreditSettings {
  const tokensPerCredit = num(env.TOKENS_PER_CREDIT, 1000);
  // By default a reservation covers the largest call the app can make: a full answer
  // budget (MAX_ANSWER_TOKENS, thinking included) plus a generous allowance for the prompt.
  const worstCase = (promptTokens: number) => Math.ceil((limits.maxAnswerTokens + promptTokens) / tokensPerCredit);
  // Whole-document mode can send up to WHOLE_DOCUMENT_MAX_TOKENS of passages, plus the
  // instructions and recent turns, so the hold for a question has to cover that prompt.
  const rag = loadRagOptions(env);
  // A question about every document (rag.ts ALL_ITEMS) sends one passage from each of up to
  // 60 documents: 60 passages of up to ~1,800 characters (TARGET_CHARS plus overlap), at about
  // 3 characters a token, plus the instructions and recent turns.
  const allItemsPrompt = 60 * Math.ceil(1_800 / 3) + 4_000;
  const questionPrompt = Math.max(12_000, allItemsPrompt, rag.wholeDocument ? rag.wholeDocumentMaxTokens + 4_000 : 0);
  return {
    perPeriod: Math.floor(num(env.CREDITS_PER_PERIOD, 2000)),
    period: env.CREDITS_PERIOD === "day" ? "day" : "month",
    tokensPerCredit,
    reservePerQuestion: Math.ceil(num(env.CREDITS_RESERVED_PER_QUESTION, worstCase(questionPrompt))),
    reservePerSummary: Math.ceil(num(env.CREDITS_RESERVED_PER_SUMMARY, worstCase(8_000))),
    unlimitedEmails: new Set(
      (env.UNLIMITED_CREDIT_EMAILS ?? "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const effort = (env.ANTHROPIC_EFFORT ?? "medium") as Effort;
  const production = env.NODE_ENV === "production";
  const webOrigin = env.WEB_ORIGIN ?? "http://localhost:3000";
  const limits = loadLimits(env);
  return {
    port: num(env.API_PORT ?? env.PORT, 4000),
    host: env.API_HOST || "127.0.0.1",
    // Locally the only proxy is the Next.js server on loopback. Behind a platform proxy
    // that sets X-Forwarded-For itself (Vercel), set TRUST_PROXY=true.
    trustProxy: env.TRUST_PROXY === "true" ? true : "loopback",
    dataDir: path.resolve(env.DATA_DIR ?? path.join(process.cwd(), "data")),
    webOrigin,
    allowedOrigins: webOrigin.split(",").map(originOf).filter((o): o is string => !!o),
    production,
    // Secure cookies in production unless explicitly turned off (e.g. a plain-HTTP intranet run).
    cookieSecure: env.COOKIE_SECURE === "true" || (production && env.COOKIE_SECURE !== "false"),
    sessionDays: num(env.SESSION_DAYS, 7),
    sessionIdleHours: num(env.SESSION_IDLE_HOURS, 24),
    maxSessionsPerUser: Math.floor(num(env.MAX_SESSIONS_PER_USER, 10)),
    maxUploadMb: num(env.MAX_UPLOAD_MB, 25),
    limits,
    credits: loadCreditSettings(env, limits),
    relevance: {
      minTermCoverage: fraction(env.RELEVANCE_MIN_TERM_COVERAGE, 0.5),
      minMatchedTerms: Math.floor(num(env.RELEVANCE_MIN_MATCHED_TERMS, 3)),
      minVectorScore: fraction(env.RELEVANCE_MIN_VECTOR_SCORE, 0.5),
    },
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    anthropicModel: env.ANTHROPIC_MODEL || "claude-opus-5-5",
    anthropicSmallModel: env.ANTHROPIC_SMALL_MODEL || "claude-haiku-5-5",
    anthropicEffort: ["low", "medium", "high", "xhigh", "max"].includes(effort) ? effort : "medium",
    voyageApiKey: env.VOYAGE_API_KEY || undefined,
    voyageModel: env.VOYAGE_MODEL || "voyage-3.5",
    rag: loadRagOptions(env),
  };
}
