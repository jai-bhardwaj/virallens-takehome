/** An error with an HTTP status and a message safe to show the user. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public opts: { code?: string; retryAfterSeconds?: number } = {},
  ) {
    super(message);
  }
}

/** "40 seconds", "3 minutes", "2 hours": how long to wait, in words a person reads at a glance. */
export function waitText(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 90) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.ceil(s / 60);
  if (m < 90) return `${m} minutes`;
  const h = Math.ceil(m / 60);
  return `${h} hours`;
}
