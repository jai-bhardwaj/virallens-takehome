import type { ServerResponse } from "node:http";

/**
 * A few error responses still change state that must survive, such as a failed
 * sign-in counting toward a lockout. The hosted entry point normally saves the
 * database only after a successful write; this flag asks it to save anyway.
 */
const SAVE_ON_ERROR = Symbol.for("ask-your-docs.saveOnError");

type Flagged = ServerResponse & { [SAVE_ON_ERROR]?: boolean };

export function markForSave(res: ServerResponse) {
  (res as Flagged)[SAVE_ON_ERROR] = true;
}

export function isMarkedForSave(res: ServerResponse): boolean {
  return (res as Flagged)[SAVE_ON_ERROR] === true;
}
