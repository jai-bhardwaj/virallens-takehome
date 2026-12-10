import { z } from "zod";
import type { CreditSettings } from "../config.js";
import type { DB } from "../db.js";
import type { TokenUsage } from "../model.js";
import { HttpError, waitText } from "./errors.js";
import { queryOne, run } from "./sql.js";

/**
 * AI credits bound what one account can spend on the model.
 *
 * Every user gets CREDITS_PER_PERIOD credits at the start of each period (UTC
 * day or calendar month). One credit pays for TOKENS_PER_CREDIT model tokens,
 * input and output together. Before a model call the app reserves the most that
 * call can cost; afterwards it keeps what the call actually used (from the API's
 * usage numbers) and gives the rest back. When the model isn't called (the
 * question was declined, nothing relevant was found, or the call failed before
 * using tokens) the whole reservation is given back.
 *
 * The balance only ever changes through single UPDATE statements guarded by
 * `balance >= amount`, inside BEGIN IMMEDIATE transactions, and a CHECK
 * constraint rejects a negative balance, so concurrent requests can't spend the
 * same credits twice or push a balance below zero.
 */

export interface Reservation {
  userId: string;
  /** The period the credits were taken from; a refund after a reset doesn't top up the new period. */
  period: string;
  amount: number;
  unlimited: boolean;
}

export interface CreditStatus {
  /** Credits left this period; null for an unlimited account. */
  left: number | null;
  /** Credits given at the start of each period. */
  allowance: number;
  period: CreditSettings["period"];
  /** When the balance is next reset to the allowance (ISO time, UTC). */
  resetsAt: string;
  unlimited: boolean;
  /** Credits held while a question is answered; asking needs at least this many. */
  perQuestion: number;
}

export interface CreditUser {
  id: string;
  email: string;
}

const rowSchema = z.object({ period: z.string(), balance: z.number(), allowance_override: z.number().nullable() });

/** The current period's key and when it ends. */
export function currentPeriod(period: CreditSettings["period"], nowMs = Date.now()): { key: string; endsAt: number } {
  const d = new Date(nowMs);
  if (period === "day") {
    return { key: d.toISOString().slice(0, 10), endsAt: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) };
  }
  return { key: d.toISOString().slice(0, 7), endsAt: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) };
}

export const isUnlimited = (email: string, settings: CreditSettings) => settings.unlimitedEmails.has(email.trim().toLowerCase());

/** Credits a model call that used `usage` costs, rounded up. */
export const creditsFor = (usage: TokenUsage, settings: CreditSettings) =>
  Math.ceil((Math.max(0, usage.inputTokens) + Math.max(0, usage.outputTokens)) / settings.tokensPerCredit);

function immediate<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Creates the user's row, or resets it to the allowance when a new period has started. */
function ensurePeriod(db: DB, userId: string, settings: CreditSettings, key: string) {
  run(
    db,
    `INSERT INTO credits (user_id, period, balance) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       period = excluded.period,
       balance = COALESCE(credits.allowance_override, ?),
       spent_tokens = 0
     WHERE credits.period <> excluded.period`,
    userId,
    key,
    settings.perPeriod,
    settings.perPeriod,
  );
}

/** Where the user stands, without writing anything (GET requests on the hosted demo aren't saved). */
export function creditStatus(db: DB, user: CreditUser, settings: CreditSettings, nowMs = Date.now()): CreditStatus {
  const { key, endsAt } = currentPeriod(settings.period, nowMs);
  const row = queryOne(db, rowSchema, "SELECT period, balance, allowance_override FROM credits WHERE user_id = ?", user.id);
  const allowance = row?.allowance_override ?? settings.perPeriod;
  const unlimited = isUnlimited(user.email, settings);
  return {
    left: unlimited ? null : row && row.period === key ? row.balance : allowance,
    allowance,
    period: settings.period,
    resetsAt: new Date(endsAt).toISOString(),
    unlimited,
    perQuestion: settings.reservePerQuestion,
  };
}

export function outOfCreditsError(status: CreditStatus, nowMs = Date.now()): HttpError {
  const wait = Math.max(1, Math.ceil((Date.parse(status.resetsAt) - nowMs) / 1000));
  return new HttpError(
    402,
    `You've used your AI credits for this ${status.period}. They reset in ${waitText(wait)}. Your documents are still here and searchable.`,
    { code: "out_of_credits" },
  );
}

/**
 * Takes `amount` credits from the user's balance for the current period, or
 * returns undefined when the balance is too low. Unlimited accounts always succeed and take nothing.
 */
export function tryReserve(db: DB, user: CreditUser, settings: CreditSettings, amount: number, nowMs = Date.now()): Reservation | undefined {
  const { key } = currentPeriod(settings.period, nowMs);
  if (isUnlimited(user.email, settings)) return { userId: user.id, period: key, amount: 0, unlimited: true };
  const cost = Math.max(0, Math.ceil(amount));
  const taken = immediate(db, () => {
    ensurePeriod(db, user.id, settings, key);
    return run(db, "UPDATE credits SET balance = balance - ? WHERE user_id = ? AND period = ? AND balance >= ?", cost, user.id, key, cost).changes;
  });
  return Number(taken) === 1 ? { userId: user.id, period: key, amount: cost, unlimited: false } : undefined;
}

/** Like tryReserve, but answers 402 out_of_credits when the balance is too low. */
export function reserve(db: DB, user: CreditUser, settings: CreditSettings, amount: number, nowMs = Date.now()): Reservation {
  const r = tryReserve(db, user, settings, amount, nowMs);
  if (!r) throw outOfCreditsError(creditStatus(db, user, settings, nowMs), nowMs);
  return r;
}

/**
 * Keeps what the call used (never more than was reserved) and gives the rest
 * back. Pass no usage when the model wasn't called: the whole reservation is
 * returned. Returns the credits charged.
 */
export function settle(db: DB, r: Reservation, settings: CreditSettings, usage?: TokenUsage): number {
  const tokens = usage ? Math.max(0, usage.inputTokens) + Math.max(0, usage.outputTokens) : 0;
  if (r.unlimited) {
    if (tokens) run(db, "UPDATE credits SET spent_tokens = spent_tokens + ? WHERE user_id = ?", tokens, r.userId);
    return 0;
  }
  const charged = usage ? Math.min(r.amount, creditsFor(usage, settings)) : 0;
  const refund = r.amount - charged;
  // Only the period the credits came from is refunded; after a reset the new allowance stands.
  run(db, "UPDATE credits SET balance = balance + ?, spent_tokens = spent_tokens + ? WHERE user_id = ? AND period = ?", refund, tokens, r.userId, r.period);
  return charged;
}

/** A user's credits as one object, for code that shouldn't know about settings or the database. */
export interface CreditAccount {
  tryReserve(amount: number): Reservation | undefined;
  settle(r: Reservation, usage?: TokenUsage): number;
  settings: CreditSettings;
}

export function creditAccount(db: DB, user: CreditUser, settings: CreditSettings): CreditAccount {
  return {
    settings,
    tryReserve: (amount) => tryReserve(db, user, settings, amount),
    settle: (r, usage) => settle(db, r, settings, usage),
  };
}

const userSchema = z.object({ id: z.string(), email: z.string() });

/** Admin: adds credits to a user's balance for the current period (they don't carry over to the next). */
export function grantCredits(db: DB, email: string, amount: number, settings: CreditSettings, nowMs = Date.now()): CreditStatus {
  const user = queryOne(db, userSchema, "SELECT id, email FROM users WHERE email = ?", email.trim().toLowerCase());
  if (!user) throw new Error(`No account with the email ${email}.`);
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("Grant a whole number of credits greater than 0.");
  const { key } = currentPeriod(settings.period, nowMs);
  immediate(db, () => {
    ensurePeriod(db, user.id, settings, key);
    run(db, "UPDATE credits SET balance = balance + ? WHERE user_id = ?", amount, user.id);
  });
  return creditStatus(db, user, settings, nowMs);
}

/**
 * Admin: sets the credits a user gets each period (null goes back to
 * CREDITS_PER_PERIOD). The current balance moves by the same difference, so the
 * change applies now and at every later reset.
 */
export function setAllowance(db: DB, email: string, allowance: number | null, settings: CreditSettings, nowMs = Date.now()): CreditStatus {
  const user = queryOne(db, userSchema, "SELECT id, email FROM users WHERE email = ?", email.trim().toLowerCase());
  if (!user) throw new Error(`No account with the email ${email}.`);
  if (allowance !== null && (!Number.isInteger(allowance) || allowance < 0)) throw new Error("The allowance must be a whole number, 0 or more.");
  const { key } = currentPeriod(settings.period, nowMs);
  immediate(db, () => {
    ensurePeriod(db, user.id, settings, key);
    const row = queryOne(db, rowSchema, "SELECT period, balance, allowance_override FROM credits WHERE user_id = ?", user.id)!;
    const before = row.allowance_override ?? settings.perPeriod;
    const after = allowance ?? settings.perPeriod;
    run(
      db,
      "UPDATE credits SET allowance_override = ?, balance = MAX(0, balance + ?) WHERE user_id = ?",
      allowance,
      after - before,
      user.id,
    );
  });
  return creditStatus(db, user, settings, nowMs);
}
