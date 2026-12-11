/** Shared by the <head> script (server) and lib/theme.ts (browser); no React here, so the root layout can import it. */
export const KEY = "sourced-theme";
export const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * Plain script for <head>: the saved choice, or the device setting; a ?theme=light|dark address
 * (used by the layout check) wins for that page load only and is never saved. Static text, no input.
 */
export const THEME_INIT = `(function(){var d=document.documentElement,t;try{var q=/[?&]theme=(light|dark)\\b/.exec(location.search);t=q?q[1]:localStorage.getItem(${JSON.stringify(KEY)});if(t!=="light"&&t!=="dark")t=matchMedia(${JSON.stringify(DARK_QUERY)}).matches?"dark":"light"}catch(e){t="light"}d.dataset.theme=t})()`;

