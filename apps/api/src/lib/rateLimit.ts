import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { DB } from "../db.js";
import { HttpError, waitText } from "./errors.js";
import { queryOne, run } from "./sql.js";

/**
 * Fixed-window counters kept in SQLite, so they survive restarts and, on the
 * hosted demo, travel with the database copy between instances. Two instances
 * that write at the same moment can still each count from the same starting
 * point, so this paces and bounds traffic; it is not an exact global limit.
 * A shared store such as Redis is the production answer (see the README).
 */
const counterSchema = z.object({ count: z.number(), reset_at: z.number() });
const sweeps = new WeakMap<DB, number>();

export interface HitResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
}

export function hit(db: DB, key: string, windowMs: number, max: number, nowMs = Date.now()): HitResult {
  const row = queryOne(
    db,
    counterSchema,
    `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= ? THEN excluded.reset_at ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
    key,
    nowMs + windowMs,
    nowMs,
    nowMs,
  )!;
  // Now and then, drop windows that have ended so the table stays small.
  const n = (sweeps.get(db) ?? 0) + 1;
  sweeps.set(db, n);
  if (n % 500 === 0) run(db, "DELETE FROM rate_limits WHERE reset_at <= ?", nowMs);
  return { allowed: row.count <= max, count: row.count, retryAfterSeconds: Math.max(1, Math.ceil((row.reset_at - nowMs) / 1000)) };
}

export interface Rule {
  /** Counter name and scope, e.g. "chat:user" or "chat:ip". */
  name: string;
  windowMs: number;
  max: number;
  /** The id to count by; return undefined to skip this rule for the request. */
  key: (req: Request) => string | undefined;
}

/**
 * Counts the request against every rule, then answers 429 with Retry-After if
 * any rule is over its limit. `what` names the action in the message, e.g. "questions".
 */
export function rateLimit(db: DB, what: string, rules: Rule[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    let wait = 0;
    for (const rule of rules) {
      const id = rule.key(req);
      if (!id) continue;
      const result = hit(db, `${rule.name}:${id}`, rule.windowMs, rule.max);
      if (!result.allowed) wait = Math.max(wait, result.retryAfterSeconds);
    }
    if (wait > 0) {
      throw new HttpError(429, `Too many ${what} in a short time. Try again in ${waitText(wait)}.`, {
        code: "rate_limited",
        retryAfterSeconds: wait,
      });
    }
    next();
  };
}

export const userKey = (req: Request) => req.user?.id;
export const ipKey = (req: Request) => req.ip ?? "unknown";
