"use client";

import { useState } from "react";
import { formatBytes } from "@/lib/api";
import { sx } from "@/lib/sx";
import type { Usage } from "@/lib/types";
import { BackIcon, CloseIcon } from "./icons";
import { initialOf } from "./PhoneHeader";
import { ThemeSwitch } from "./ThemeSwitch";
import { Overlay } from "./ui";

const n = (x: number) => x.toLocaleString("en-US");
/** "50 MB", not "50.0 MB", for a limit. */
const bytes = (x: number) => formatBytes(x).replace(/\.0 MB$/, " MB");

/** One limit: its name, "used of limit", and a bar that fills as it is used (amber near the limit, red at it). */
function Bar({ label, value, fraction }: { label: string; value: string; fraction: number }) {
  const f = Math.max(0, Math.min(1, fraction));
  // Any use shows a sliver, so 215 KB of 200 MB does not read as an empty bar.
  return (
    <div className="ubar">
      <div className="ubar-top">
        <span>{label}</span>
        <span className="ubar-val">{value}</span>
      </div>
      <div role="meter" aria-label={label} aria-valuetext={value} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f * 100)} className="ubar-track">
        <div className={`qbar${f >= 1 ? " full" : f >= 0.9 ? " warn" : ""}`} style={{ transform: `scaleX(${f > 0 ? Math.max(f, 0.02) : 0})` }} />
      </div>
    </div>
  );
}

/** "used of limit" for every limit the account has, from the same Usage the app reads after each write. */
export function UsageBars({ usage }: { usage: Usage }) {
  const { documents: docs, storageBytes: storage, questionsToday: q, credits } = usage;
  const unlimited = credits.unlimited || credits.left === null;
  const spent = unlimited ? 0 : Math.max(0, credits.allowance - (credits.left ?? 0));
  const at = new Date(q.resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const on = new Date(credits.resetsAt).toLocaleDateString([], { month: "short", day: "numeric" });
  return (
    <>
      <div className="setcard ubars">
        <Bar label="Documents" value={`${n(docs.used)} of ${n(docs.limit)}`} fraction={docs.used / Math.max(1, docs.limit)} />
        <Bar label="Storage" value={`${bytes(storage.used)} of ${bytes(storage.limit)}`} fraction={storage.used / Math.max(1, storage.limit)} />
        <Bar label="Questions today" value={`${n(q.used)} of ${n(q.limit)}`} fraction={q.used / Math.max(1, q.limit)} />
        {unlimited ? (
          <div className="ubar-top">
            <span>AI credits</span>
            <span className="ubar-val">Unlimited</span>
          </div>
        ) : (
          <Bar label={`AI credits this ${credits.period}`} value={`${n(spent)} of ${n(credits.allowance)}`} fraction={spent / Math.max(1, credits.allowance)} />
        )}
      </div>
      <p className="setnote">
        Questions reset at {at}.{unlimited ? "" : ` ${n(credits.left ?? 0)} credits left, reset on ${on}.`}
      </p>
    </>
  );
}

/**
 * Settings: Account, Usage, Appearance (the one place to change the theme) and the Danger zone. On a
 * phone it is a full screen that slides in from the right with a back arrow; on wider screens a dialog.
 * Delete account asks first with the app's own confirm, which opens on top of this screen.
 */
export function SettingsView({
  open,
  email,
  usage,
  paused,
  onClose,
  onDeleteAccount,
}: {
  open: boolean;
  email: string;
  usage: Usage | null;
  /** A confirm is open on top: Escape and Tab belong to it. */
  paused?: boolean;
  onClose: () => void;
  onDeleteAccount: () => void;
}) {
  // The content has scrolled under the header: a hairline shows, as on the phone tabs.
  const [lined, setLined] = useState(false);
  return (
    <Overlay
      open={open}
      page
      paused={paused}
      labelledBy="set-title"
      onClose={onClose}
      panelStyle={sx(
        "width: min(92vw, 480px); max-height: min(86dvh, 760px); display: flex; flex-direction: column; overflow: hidden; background: var(--c-faf9f6); border: 1px solid var(--c-e7e4de); border-radius: 18px; box-shadow: 0 24px 60px -20px var(--a-29-28-26-0p35)",
      )}
    >
      <div className={`sethead${lined ? " lined" : ""}`}>
        <button type="button" className="btn phback pflex" onClick={onClose} aria-label="Back">
          <BackIcon />
        </button>
        <h2 id="set-title" className="settitle">
          Settings
        </h2>
        <button type="button" className="btn ib tap wide" onClick={onClose} aria-label="Close settings" title="Close (Esc)">
          <CloseIcon />
        </button>
      </div>
      <div className="setbody" onScroll={(e) => setLined(e.currentTarget.scrollTop > 0)}>
        <section aria-labelledby="set-account">
          <h3 id="set-account" className="seth">
            Account
          </h3>
          <div className="setcard setrow">
            <span className="av lg" aria-hidden>
              {initialOf(email)}
            </span>
            <div style={sx("min-width: 0; flex: 1")}>
              <div className="setlabel">Email</div>
              <div className="ell setvalue" title={email}>
                {email}
              </div>
            </div>
          </div>
        </section>
        {usage && (
          <section aria-labelledby="set-usage">
            <h3 id="set-usage" className="seth">
              Usage
            </h3>
            <UsageBars usage={usage} />
          </section>
        )}
        <section aria-labelledby="set-look">
          <h3 id="set-look" className="seth">
            Appearance
          </h3>
          <ThemeSwitch />
          <p className="setnote">System follows your device&apos;s light or dark setting.</p>
        </section>
        <section aria-labelledby="set-danger">
          <h3 id="set-danger" className="seth">
            Danger zone
          </h3>
          <div className="setcard">
            <p className="setdanger-p">Deletes your account, every document and folder, and all your chats. This can&apos;t be undone.</p>
            <button type="button" className="btn dangerbtn" onClick={onDeleteAccount}>
              Delete account and all data
            </button>
          </div>
        </section>
      </div>
    </Overlay>
  );
}
