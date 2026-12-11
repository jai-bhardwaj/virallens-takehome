"use client";

import { sx } from "@/lib/sx";
import { LogoLoader } from "./LogoLoader";
import { Logo } from "./ui";

/**
 * The prototype's launch state: the 48 px loader and "Opening your documents", centred on the page,
 * while the session, documents and chats load. If the server can't be reached, the same spot says so
 * and offers Try again.
 */
export function LaunchScreen({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div
      className="launch"
      role={error ? "alert" : "status"}
      aria-live="polite"
      style={sx(
        "min-height: 640px; height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; padding: 0 24px 6vh; background: var(--c-faf9f6); color: var(--c-1d1c1a); font-size: 14px",
      )}
    >
      {error ? (
        <>
          <Logo size={26} />
          <p className="rise d2" style={sx("margin: 0; max-width: 420px; text-align: center; color: var(--c-4a4743); line-height: 1.6")}>
            {error}
          </p>
          {onRetry && (
            <button
              type="button"
              className="btn tap rise d3"
              onClick={onRetry}
              style={sx("height: 36px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 10px; padding: 0 14px; font-size: 13px; color: var(--c-1d1c1a)")}
            >
              Try again
            </button>
          )}
        </>
      ) : (
        <>
          <LogoLoader size={48} />
          <p className="rise d2" style={sx("margin: 0; font-size: 13.5px; color: var(--c-6e6a64)")}>
            Opening your documents
          </p>
        </>
      )}
    </div>
  );
}
