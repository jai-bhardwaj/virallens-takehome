import type { NextFunction, Request, Response } from "express";
import type { Config } from "../config.js";
import { HttpError } from "./errors.js";

/**
 * Response headers for a JSON API that is never meant to be rendered, framed or
 * embedded. The web app (Next.js) sets its own page headers in next.config.ts.
 */
export function securityHeaders(config: Pick<Config, "production" | "cookieSecure">) {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    res.setHeader("Cache-Control", "no-store");
    // HSTS only means something over HTTPS; production runs behind HTTPS.
    if (config.production || config.cookieSecure) res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    next();
  };
}

/** The header the web client sends on every request. Browsers can't add it to a cross-site request without a CORS preflight, which this API never grants. */
export const CSRF_HEADER = "x-requested-with";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const hostOf = (value: string | undefined) => {
  if (!value) return undefined;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return undefined;
  }
};

/**
 * CSRF protection for cookie-authenticated, state-changing requests. Three checks:
 *
 * 1. The custom header (X-Requested-With) must be present. A plain HTML form or
 *    a cross-site fetch can't add it without a CORS preflight, and the API
 *    answers no preflight, so a forged request from another site never carries it.
 * 2. Sec-Fetch-Site, when the browser sends it (all current browsers do), must say
 *    the request came from the same origin, or was typed by the user ("none").
 * 3. Origin, when sent without Sec-Fetch-Site (older browsers), must be the
 *    host the request was sent to (Host or X-Forwarded-Host, set by the Next.js
 *    proxy) or one of WEB_ORIGIN.
 *
 * Requests from non-browser clients (tests, curl) send neither Sec-Fetch-Site nor
 * Origin, and only need the header. The session cookie is also SameSite=Lax.
 */
export function csrfGuard(config: Pick<Config, "allowedOrigins">) {
  const allowedHosts = new Set(config.allowedOrigins.map((o) => hostOf(o)).filter((h): h is string => !!h));
  const reject = () =>
    new HttpError(403, "This request was blocked because it didn't come from the app. Reload the page and try again.", { code: "csrf_failed" });
  return (req: Request, _res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const marker = req.get(CSRF_HEADER);
    if (!marker || marker.length > 64) throw reject();

    const site = req.get("sec-fetch-site");
    if (site) {
      if (site !== "same-origin" && site !== "none") throw reject();
      return next();
    }
    const origin = req.get("origin");
    if (origin) {
      const host = hostOf(origin);
      const forwarded = req.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
      const ok = !!host && (host === req.get("host")?.toLowerCase() || host === forwarded || allowedHosts.has(host));
      if (!ok) throw reject();
    }
    next();
  };
}
