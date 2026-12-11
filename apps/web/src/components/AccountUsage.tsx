"use client";

import type { Usage } from "@/lib/types";
import { MONO, sx } from "@/lib/sx";

function Row({ label, value, fraction }: { label: string; value: string; fraction: number }) {
  const f = Math.max(0, Math.min(1, fraction));
  return (
    <div>
      <div style={sx("display: flex; justify-content: space-between; align-items: baseline; gap: 12px; font-size: 12.5px")}>
        <span style={sx("color: var(--c-4a4743)")}>{label}</span>
        <span style={{ font: `500 11.5px ${MONO}`, color: "var(--c-1d1c1a)", whiteSpace: "nowrap" }}>{value}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuetext={value}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(f * 100)}
        style={sx("margin-top: 6px; height: 3px; background: var(--c-e7e4de); border-radius: 3px; overflow: hidden")}
      >
        <div className={`qbar${f >= 1 ? " full" : f >= 0.9 ? " warn" : ""}`} style={{ transform: `scaleX(${f})` }} />
      </div>
    </div>
  );
}

/** The account menu's usage card, as in the prototype: one labelled bar per limit, instead of three icon rows. */
export function AccountUsage({ usage }: { usage: Usage }) {
  const { documents: docs, questionsToday: q, credits } = usage;
  const n = (x: number) => x.toLocaleString("en-US");
  const unlimited = credits.unlimited || credits.left === null;
  const left = credits.left ?? 0;
  return (
    <div className="acctusage" style={sx("margin: 2px 4px 8px; padding: 12px; border: 1px solid var(--c-efece6); background: var(--c-faf9f6); border-radius: 12px; display: flex; flex-direction: column; gap: 12px")}>
      <Row label="Documents" value={`${n(docs.used)} of ${n(docs.limit)}`} fraction={docs.used / Math.max(1, docs.limit)} />
      <Row label="Questions today" value={`${n(q.used)} of ${n(q.limit)}`} fraction={q.used / Math.max(1, q.limit)} />
      {unlimited ? (
        <div style={sx("display: flex; justify-content: space-between; font-size: 12.5px")}>
          <span style={sx("color: var(--c-4a4743)")}>AI credits</span>
          <span style={{ font: `500 11.5px ${MONO}`, color: "var(--c-1d1c1a)" }}>Unlimited</span>
        </div>
      ) : (
        // The bar fills as credits are spent, like the other two, so a full bar always means "at the limit".
        <Row label="AI credits left" value={`${n(left)} of ${n(credits.allowance)}`} fraction={(credits.allowance - left) / Math.max(1, credits.allowance)} />
      )}
    </div>
  );
}
