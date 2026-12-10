import type { SQLInputValue, StatementSync } from "node:sqlite";
import type { z } from "zod";
import type { DB } from "../db.js";

const cache = new WeakMap<DB, Map<string, StatementSync>>();

function statement(db: DB, sql: string): StatementSync {
  let byText = cache.get(db);
  if (!byText) {
    byText = new Map();
    cache.set(db, byText);
  }
  let stmt = byText.get(sql);
  if (!stmt) {
    stmt = db.prepare(sql);
    byText.set(sql, stmt);
  }
  return stmt;
}

/** Rows leave SQLite untyped; each query names the schema its rows must match. */
export function queryAll<S extends z.ZodType>(db: DB, schema: S, sql: string, ...params: SQLInputValue[]): z.infer<S>[] {
  return statement(db, sql)
    .all(...params)
    .map((row) => schema.parse(row));
}

export function queryOne<S extends z.ZodType>(db: DB, schema: S, sql: string, ...params: SQLInputValue[]): z.infer<S> | undefined {
  const row = statement(db, sql).get(...params);
  return row === undefined ? undefined : schema.parse(row);
}

export function run(db: DB, sql: string, ...params: SQLInputValue[]) {
  return statement(db, sql).run(...params);
}
