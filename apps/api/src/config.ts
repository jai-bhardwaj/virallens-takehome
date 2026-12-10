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
  cookieSecure: boolean;
  sessionDays: number;
  maxUploadMb: number;
  limits: Limits;
  anthropicApiKey?: string;
  anthropicModel: string;
  anthropicEffort: Effort;
  voyageApiKey?: string;
  voyageModel: string;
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
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const effort = (env.ANTHROPIC_EFFORT ?? "medium") as Effort;
  return {
    port: num(env.API_PORT ?? env.PORT, 4000),
    host: env.API_HOST || "127.0.0.1",
    // Locally the only proxy is the Next.js server on loopback. Behind a platform proxy
    // that sets X-Forwarded-For itself (Vercel), set TRUST_PROXY=true.
    trustProxy: env.TRUST_PROXY === "true" ? true : "loopback",
    dataDir: path.resolve(env.DATA_DIR ?? path.join(process.cwd(), "data")),
    webOrigin: env.WEB_ORIGIN ?? "http://localhost:3000",
    cookieSecure: env.COOKIE_SECURE === "true",
    sessionDays: num(env.SESSION_DAYS, 7),
    maxUploadMb: num(env.MAX_UPLOAD_MB, 25),
    limits: loadLimits(env),
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    anthropicModel: env.ANTHROPIC_MODEL || "claude-opus-5-5",
    anthropicEffort: ["low", "medium", "high", "xhigh", "max"].includes(effort) ? effort : "medium",
    voyageApiKey: env.VOYAGE_API_KEY || undefined,
    voyageModel: env.VOYAGE_MODEL || "voyage-3.5",
  };
}
