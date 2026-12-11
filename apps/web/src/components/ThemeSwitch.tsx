"use client";

import { THEME_PREFS, setThemePref, useThemePref, type ThemePref } from "@/lib/theme";
import { sx } from "@/lib/sx";

const LABEL: Record<ThemePref, string> = { light: "Light", dark: "Dark", system: "System" };

function Glyph({ pref }: { pref: ThemePref }) {
  return (
    <svg aria-hidden width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      {pref === "light" && (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </>
      )}
      {pref === "dark" && <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />}
      {pref === "system" && (
        <>
          <rect x="3" y="4.5" width="18" height="12" rx="2" />
          <path d="M8.5 20h7M12 16.5V20" />
        </>
      )}
    </svg>
  );
}

/** Appearance in the account menu: Light, Dark or System, as three menu radio items with a sliding thumb. */
export function ThemeSwitch() {
  const pref = useThemePref();
  return (
    <div role="group" aria-label="Appearance" style={sx("margin: 2px 4px 6px")}>
      <div aria-hidden style={sx("padding: 2px 5px 6px; font-size: 11.5px; font-weight: 500; color: var(--c-6e6a64)")}>
        Appearance
      </div>
      <div className="seg">
        <span className="segthumb" aria-hidden style={{ transform: `translateX(${THEME_PREFS.indexOf(pref) * 100}%)` }} />
        {THEME_PREFS.map((t) => (
          <button key={t} type="button" role="menuitemradio" aria-checked={pref === t} className="btn segbtn" onClick={() => setThemePref(t)}>
            <Glyph pref={t} />
            <span>{LABEL[t]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
