import { z } from "zod";
import type { Limits } from "../config.js";
import type { DB } from "../db.js";
import { queryOne, run } from "./sql.js";

/**
 * Failed sign-ins are counted per account (by email, whether or not it exists, so
 * the answer doesn't reveal which emails have accounts) and per IP. Past a
 * threshold, each further failure locks that key for twice as long as the last,
 * from LOGIN_LOCKOUT_BASE_SECONDS up to LOGIN_LOCKOUT_MAX_MINUTES. A failure count
 * is forgotten an hour after its last failure; a successful sign-in clears the account's count.
 */
const FORGET_AFTER_MS = 60 * 60 * 1000;
const rowSchema = z.object({ failures: z.number(), last_failure_at: z.number(), locked_until: z.number() });

export const accountKey = (email: string) => `acct:${email}`;
export const ipLoginKey = (ip: string) => `ip:${ip}`;

/** Seconds until every given key is unlocked; 0 when none is locked. */
export function lockedFor(db: DB, keys: string[], nowMs = Date.now()): number {
  let wait = 0;
  for (const key of keys) {
    const row = queryOne(db, rowSchema, "SELECT failures, last_failure_at, locked_until FROM login_failures WHERE key = ?", key);
    if (row && row.locked_until > nowMs) wait = Math.max(wait, Math.ceil((row.locked_until - nowMs) / 1000));
  }
  return wait;
}

/** Records one failure for the key. Returns seconds locked as a result (0 if not locked). */
export function recordFailure(db: DB, key: string, threshold: number, limits: Limits, nowMs = Date.now()): number {
  const row = queryOne(db, rowSchema, "SELECT failures, last_failure_at, locked_until FROM login_failures WHERE key = ?", key);
  const failures = row && nowMs - row.last_failure_at < FORGET_AFTER_MS ? row.failures + 1 : 1;
  let lockedUntil = 0;
  if (failures >= threshold) {
    const lockMs = Math.min(limits.loginLockoutBaseSeconds * 1000 * 2 ** (failures - threshold), limits.loginLockoutMaxMinutes * 60_000);
    lockedUntil = nowMs + lockMs;
  }
  run(
    db,
    `INSERT INTO login_failures (key, failures, last_failure_at, locked_until) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, last_failure_at = excluded.last_failure_at, locked_until = excluded.locked_until`,
    key,
    failures,
    nowMs,
    lockedUntil,
  );
  if (Math.random() < 0.01) run(db, "DELETE FROM login_failures WHERE last_failure_at < ? AND locked_until < ?", nowMs - FORGET_AFTER_MS, nowMs);
  return lockedUntil ? Math.ceil((lockedUntil - nowMs) / 1000) : 0;
}

export function clearFailures(db: DB, key: string) {
  run(db, "DELETE FROM login_failures WHERE key = ?", key);
}
