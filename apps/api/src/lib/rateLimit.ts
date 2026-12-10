import type { NextFunction, Request, Response } from "express";

/** Small fixed-window limiter. Enough for one process; swap for Redis when scaling out. */
export function rateLimit(opts: { windowMs: number; max: number; key: (req: Request) => string }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = opts.key(req);
    const t = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt < t) {
      hits.set(key, { count: 1, resetAt: t + opts.windowMs });
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt < t) hits.delete(k);
      return next();
    }
    entry.count += 1;
    if (entry.count > opts.max) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - t) / 1000));
      res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
      return;
    }
    next();
  };
}
