/**
 * Every amount an answer shows must come from somewhere the user can check: the user's
 * documents, the user's own question or conversation (an exchange rate, a monthly rent),
 * or working shown in the same answer ("SGD 136,000 × 64 = INR 87,04,000"), which
 * lib/arith.ts recomputes. A rate, a tax figure or a converted amount the model knows from
 * elsewhere has none of these, so the sentence or table row that holds it is not shown.
 */
import { workings } from "./arith.js";

/** Currency words written before or after an amount. */
const CURRENCY = String.raw`(?:INR|SGD|USD|EUR|GBP|AED|HKD|JPY|AUD|CAD|CHF|CNY|Rs\.?|₹|S\$|US\$|\$|€|£)`;
const NUM = String.raw`\d[\d,]*(?:\.\d+)?`;
/** Words that scale an amount: "INR 41 lakh", "₹1.2 crore", "SGD 136k". */
const SCALE = String.raw`(?:\s*(?:lakhs?|lacs?|crores?|cr|million|mn|k|L)\b)?`;
/** An amount tagged with a currency: "INR 44,00,000", "₹44,00,000", "136,000 SGD", "INR 41 lakh". */
const AMOUNT = new RegExp(
  String.raw`(?:${CURRENCY}\s*(${NUM})(${SCALE})|(?<![\d.,])(${NUM})(${SCALE})\s*${CURRENCY}(?![A-Za-z]))`,
  "g",
);
const ANY_NUMBER = new RegExp(`${NUM}%?`, "g");
/** Numbers working may use without a source: one, months in a year, a hundred for percentages. */
const CONSTANTS = [1, 12, 100];

const scaleOf = (s: string) => {
  const w = s.trim().toLowerCase();
  if (!w) return 1;
  if (w.startsWith("lakh") || w.startsWith("lac") || w === "l") return 1e5;
  if (w.startsWith("cr")) return 1e7;
  if (w.startsWith("m")) return 1e6;
  return 1e3;
};
const valueOf = (raw: string) => Number(raw.replace(/[,%]/g, ""));
const decimalsOf = (raw: string) => raw.replace(/%$/, "").split(".")[1]?.length ?? 0;

/** Every number in a text, as values: "30%" counts as 30 and 0.3, "44,00,000" as 4400000. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.replace(/\*\*|__/g, "").matchAll(ANY_NUMBER)) {
    const v = valueOf(m[0]);
    if (Number.isNaN(v)) continue;
    out.push(v);
    if (m[0].endsWith("%")) out.push(v / 100);
  }
  return out;
}

/**
 * The amounts and working operands in `content` that come from nowhere: not in `ground`
 * (the question, the conversation and the passages the model read), and not the result of
 * working shown in the answer. Returns the text of each, for dropLinesWith().
 */
export function ungroundedFigures(content: string, ground: string): string[] {
  const plain = content.replace(/\*\*|__/g, "");
  const known = new Set(numbersIn(ground));
  const results: number[] = [];
  const found: string[] = [];
  const near = (v: number, decimals: number, pool: Iterable<number>) => {
    const tolerance = 0.5 / 10 ** decimals + 1e-9;
    for (const g of pool) if (Math.abs(g - v) <= tolerance) return true;
    return false;
  };
  const grounded = (v: number, decimals: number) => CONSTANTS.includes(v) || known.has(v) || near(v, decimals, results);

  // Working first, in order: each operand must be known or an earlier result.
  for (const w of workings(plain)) {
    const bad = w.operands.filter((op) => {
      const v = valueOf(op);
      const pct = op.endsWith("%");
      return !(grounded(v, decimalsOf(op)) || (pct && known.has(v / 100)));
    });
    if (bad.length > 0) found.push(w.text);
    else results.push(valueOf(w.result));
  }
  // Then every currency amount, wherever it stands.
  for (const m of plain.matchAll(AMOUNT)) {
    const raw = m[1] ?? m[3];
    const scale = scaleOf(m[2] ?? m[4] ?? "");
    const v = valueOf(raw) * scale;
    if (grounded(v, scale === 1 ? decimalsOf(raw) : 0)) continue;
    // "41.2 lakh" may stand for a figure written 41,20,000 or 41,23,500: allow rounding to the digits shown.
    if (scale > 1) {
      const tolerance = 0.5 * scale * 10 ** -decimalsOf(raw) + 1e-6;
      if ([...known, ...results].some((g) => Math.abs(g - v) <= tolerance)) continue;
    }
    found.push(m[0].trim());
  }
  return found;
}
