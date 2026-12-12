import { type NextRequest, NextResponse } from "next/server";

// Sends people to the right page before anything renders, so nobody sees a page that isn't theirs:
// signed-in people who open /login or /signup go to the app, and people with no session who open the
// app go to /login. The query string is kept (for example ?theme=light).
const apiUrl = process.env.API_URL ?? "http://127.0.0.1:4000";
const SESSION_COOKIE = "sid";
const AUTH_PAGES = new Set(["/login", "/signup"]);

/** Whether the session cookie belongs to a live session. A stale cookie counts as signed out. */
async function signedIn(req: NextRequest): Promise<boolean> {
  const sid = req.cookies.get(SESSION_COOKIE)?.value;
  if (!sid) return false;
  try {
    const res = await fetch(`${apiUrl}/api/auth/me`, {
      headers: { cookie: `${SESSION_COOKIE}=${sid}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return typeof body === "object" && body !== null && "user" in body && body.user !== null;
  } catch {
    // If the check fails, show the page that was asked for; the app still checks the session itself.
    return false;
  }
}

function to(req: NextRequest, pathname: string) {
  const url = req.nextUrl.clone();
  url.pathname = pathname;
  return NextResponse.redirect(url);
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (AUTH_PAGES.has(pathname)) {
    return (await signedIn(req)) ? to(req, "/") : NextResponse.next();
  }
  // The app: no session cookie at all means signed out, so skip the app's loading screen.
  if (pathname === "/" && !req.cookies.get(SESSION_COOKIE)?.value) return to(req, "/login");
  return NextResponse.next();
}

export const config = { matcher: ["/", "/login", "/signup"] };
