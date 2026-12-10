/**
 * Logging that can't leak what users upload or type. Only an error's name, a
 * shortened one-line message and a few stack frames are written: never request
 * bodies, document text, questions, answers, cookies or API keys. Error objects
 * from SDKs can carry request and response details, so they are never logged whole.
 */
const MAX_MESSAGE = 200;

function describe(err: unknown): string {
  if (err instanceof Error) {
    const message = err.message.replace(/\s+/g, " ").slice(0, MAX_MESSAGE);
    const frames = (err.stack ?? "")
      .split("\n")
      .slice(1, 4)
      .map((l) => l.trim())
      .join(" | ");
    return `${err.name}: ${message}${frames ? ` [${frames}]` : ""}`;
  }
  return typeof err === "string" ? err.slice(0, MAX_MESSAGE) : "non-error value";
}

export function logError(where: string, err?: unknown) {
  console.error(err === undefined ? where : `${where}: ${describe(err)}`);
}

export function logWarn(where: string, err?: unknown) {
  console.warn(err === undefined ? where : `${where}: ${describe(err)}`);
}
