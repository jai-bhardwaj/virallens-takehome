import { z } from "zod";
import type { Config } from "./config.js";
import type { DB } from "./db.js";
import { storageUsed } from "./documents.js";
import { creditStatus, type CreditUser } from "./lib/credits.js";
import { HttpError, waitText } from "./lib/errors.js";
import { queryOne, run } from "./lib/sql.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

export const utcDay = (nowMs = Date.now()) => new Date(nowMs).toISOString().slice(0, 10);
const nextUtcMidnight = (nowMs = Date.now()) => Math.floor(nowMs / DAY_MS) * DAY_MS + DAY_MS;

export function questionsToday(db: DB, userId: string, nowMs = Date.now()): number {
  return (
    queryOne(db, z.object({ questions: z.number() }), "SELECT questions FROM daily_usage WHERE user_id = ? AND day = ?", userId, utcDay(nowMs))
      ?.questions ?? 0
  );
}

/**
 * Counts one question toward the user's daily cap, or throws 429 when the cap is
 * reached. The count lives apart from the chat, so clearing the chat doesn't reset it.
 */
export function countQuestion(db: DB, userId: string, perDay: number, nowMs = Date.now()) {
  const asked = questionsToday(db, userId, nowMs);
  if (asked >= perDay) {
    const wait = Math.ceil((nextUtcMidnight(nowMs) - nowMs) / 1000);
    throw new HttpError(
      429,
      `You've asked ${asked} questions today, the daily limit. You can ask again in ${waitText(wait)} (at midnight UTC).`,
      { code: "daily_question_limit", retryAfterSeconds: wait },
    );
  }
  run(
    db,
    `INSERT INTO daily_usage (user_id, day, questions) VALUES (?, ?, 1)
     ON CONFLICT(user_id, day) DO UPDATE SET questions = daily_usage.questions + 1`,
    userId,
    utcDay(nowMs),
  );
  // Days before yesterday are never read again.
  run(db, "DELETE FROM daily_usage WHERE user_id = ? AND day < ?", userId, utcDay(nowMs - DAY_MS));
}

/** What the user has used against each limit, for the usage meters in the UI. */
export function getUsage(db: DB, user: CreditUser, config: Config, nowMs = Date.now()) {
  const { limits } = config;
  const userId = user.id;
  const used = storageUsed(db, userId);
  return {
    documents: { used: used.documents, limit: limits.maxDocumentsPerUser },
    storageBytes: { used: used.bytes, limit: limits.maxStorageMbPerUser * MB },
    questionsToday: { used: questionsToday(db, userId, nowMs), limit: limits.questionsPerDay, resetsAt: new Date(nextUtcMidnight(nowMs)).toISOString() },
    maxUploadBytes: config.maxUploadMb * MB,
    maxQuestionChars: limits.maxQuestionChars,
    credits: creditStatus(db, user, config.credits, nowMs),
  };
}
export type Usage = ReturnType<typeof getUsage>;
