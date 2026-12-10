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
  anthropicApiKey?: string;
  anthropicModel: string;
  anthropicEffort: Effort;
  voyageApiKey?: string;
  voyageModel: string;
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
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    anthropicModel: env.ANTHROPIC_MODEL || "claude-opus-5-5",
    anthropicEffort: ["low", "medium", "high", "xhigh", "max"].includes(effort) ? effort : "medium",
    voyageApiKey: env.VOYAGE_API_KEY || undefined,
    voyageModel: env.VOYAGE_MODEL || "voyage-3.5",
  };
}
