import crypto from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import type { Config } from "./config.js";
import { type DB, now } from "./db.js";
import { z } from "zod";
import { newId, sha256 } from "./lib/ids.js";
import { queryOne, run } from "./lib/sql.js";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const SESSION_COOKIE = "sid";

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, keyB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// A real hash to compare against when the email doesn't exist, so login
// timing doesn't reveal which emails have accounts.
let dummyHash: Promise<string> | undefined;
export function getDummyHash() {
  dummyHash ??= hashPassword("not-a-real-password");
  return dummyHash;
}

export const userRowSchema = z.object({ id: z.string(), email: z.string(), password_hash: z.string() });
export type UserRow = z.infer<typeof userRowSchema>;
const sessionUserSchema = z.object({ id: z.string(), email: z.string() });

/**
 * Starts a new session: a fresh random token, stored only as its SHA-256. If the
 * request carried a session already (`previousToken`), that one is ended, so a
 * token planted before sign-in (session fixation) never becomes a signed-in
 * session. Past `config.maxSessionsPerUser` the user's oldest sessions end.
 */
export function createSession(db: DB, userId: string, config: Pick<Config, "sessionDays" | "maxSessionsPerUser">, previousToken?: unknown, nowMs = Date.now()): string {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = nowMs + config.sessionDays * 24 * 60 * 60 * 1000;
  if (typeof previousToken === "string" && previousToken) destroySession(db, previousToken);
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(nowMs);
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)").run(
    sha256(token),
    userId,
    expires,
    nowMs,
    nowMs,
  );
  db.prepare(
    `DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN
       (SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
  ).run(userId, userId, config.maxSessionsPerUser);
  return token;
}

export function destroySession(db: DB, token: string | undefined) {
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}

export function setSessionCookie(res: Response, token: string, config: Pick<Config, "cookieSecure" | "sessionDays">) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    maxAge: config.sessionDays * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

export function clearSessionCookie(res: Response, config: Pick<Config, "cookieSecure">) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "lax", secure: config.cookieSecure, path: "/" });
}

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string };
    }
  }
}

/** last_seen_at is written at most this often, so reads don't each cost a write. */
const TOUCH_EVERY_MS = 60_000;

/**
 * Attaches req.user when the session cookie is valid. Never trusts anything but
 * the cookie. A session is valid until its absolute expiry (SESSION_DAYS after
 * sign-in) and only while it has been used within SESSION_IDLE_HOURS.
 */
export function sessionMiddleware(db: DB, config: Pick<Config, "sessionIdleHours">) {
  const idleMs = config.sessionIdleHours * 60 * 60 * 1000;
  return (req: Request, _res: Response, next: NextFunction) => {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string" && token.length > 0 && token.length <= 256) {
      const nowMs = Date.now();
      const hash = sha256(token);
      const row = queryOne(
        db,
        sessionUserSchema,
        `SELECT users.id AS id, users.email AS email FROM sessions
         JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND sessions.last_seen_at > ?`,
        hash,
        nowMs,
        nowMs - idleMs,
      );
      if (row) {
        req.user = row;
        run(db, "UPDATE sessions SET last_seen_at = ? WHERE token_hash = ? AND last_seen_at < ?", nowMs, hash, nowMs - TOUCH_EVERY_MS);
      }
    }
    next();
  };
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: "Please sign in." });
    return;
  }
  next();
}

export function insertUser(db: DB, email: string, passwordHash: string): string {
  const id = newId();
  db.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)").run(id, email, passwordHash, now());
  return id;
}

/** Longest password accepted at sign-up. Bounds hashing work per request. */
export const MAX_PASSWORD_CHARS = 128;
export const MIN_PASSWORD_CHARS = 10;

/**
 * A short list of the most used passwords (and their common 10+ character
 * forms). A full breached-password check (e.g. k-anonymity against Have I Been
 * Pwned) would be the production version; this stops the obvious ones offline.
 */
const COMMON_PASSWORDS = new Set([
  "1234567890", "12345678910", "123456789a", "1234567890a", "0123456789", "0987654321", "1111111111", "0000000000",
  "1q2w3e4r5t", "1qaz2wsx3edc", "qwertyuiop", "qwerty12345", "qwerty123456", "qwertyuiop123", "asdfghjkl1", "asdfghjkl;",
  "zxcvbnm123", "password12", "password123", "password1234", "password12345", "password!1", "passw0rd123", "p@ssw0rd123",
  "p@ssword123", "iloveyou123", "iloveyou12", "letmein123", "welcome123", "welcome1234", "admin12345", "administrator",
  "abc1234567", "abcdefghij", "abcdef1234", "abcd123456", "changeme123", "trustno1234", "football123", "baseball123",
  "superman123", "princess123", "sunshine123", "starwars123", "dragon1234", "monkey1234", "master1234", "shadow1234",
  "michael123", "jennifer123", "computer123", "whatever123", "qazwsxedc123", "1q2w3e4r5t6y", "aa12345678", "a123456789",
  "11111111111", "123123123123", "123321123321", "987654321a", "q1w2e3r4t5", "zaq12wsxcde", "mypassword", "mypassword1",
  "mypassword123", "secret1234", "secret12345", "loveyou1234", "pokemon123", "samsung123", "google1234", "chatgpt123",
]);

/** Returns why the password isn't acceptable for a new account, or undefined if it is. */
export function passwordProblem(password: string, email: string): string | undefined {
  if ([...password].length < MIN_PASSWORD_CHARS) return `Use at least ${MIN_PASSWORD_CHARS} characters.`;
  if ([...password].length > MAX_PASSWORD_CHARS) return `Use at most ${MAX_PASSWORD_CHARS} characters.`;
  const lower = password.toLowerCase();
  const local = email.toLowerCase().split("@")[0] ?? "";
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(lower.replace(/\s+/g, ""))) {
    return "This password is too common. Choose one that's harder to guess, such as a few unrelated words.";
  }
  if (new Set(lower).size <= 2) return "Use more than one or two different characters.";
  if (lower === email.toLowerCase() || (local.length >= 4 && lower.includes(local))) return "Don't use your email address in your password.";
  return undefined;
}
