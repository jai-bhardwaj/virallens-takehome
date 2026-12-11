/**
 * Checks the working an answer shows. An answer may do sums on figures from the documents
 * ("44,00,000 + 4,40,000 = 48,40,000"), and shows its working inline. A wrong result would be a wrong answer, so every "a op b = c" in a piece of text is
 * recomputed here, and text whose working doesn't add up is not shown.
 */

/** A number as answers write them: 48,40,000 or 1,36,000.50 or 30%. Bold markers are removed first. */
const NUM = String.raw`\d[\d,]*(?:\.\d+)?%?`;
const OP = String.raw`\s*(?:[+\-−–×x*/÷]|of)\s*`;
/** A currency written before or after a figure in working: "SGD 136,000 × 64 = INR 87,04,000". */
const CUR = String.raw`(?:INR|SGD|USD|EUR|GBP|AED|HKD|Rs\.?|₹|S\$|US\$|\$|€|£)`;
const FIG = String.raw`(?:${CUR}\s*)?${NUM}(?:\s*${CUR}(?![A-Za-z]))?`;
/** One expression: figures joined by operators, then "=" and the result. */
const EXPRESSION = new RegExp(String.raw`(?<![\d.,])(${FIG}(?:${OP}${FIG})+)\s*=\s*(?:${CUR}\s*)?(${NUM})(?![\d])`, "gi");

const value = (raw: string): number => {
  const pct = raw.endsWith("%");
  const n = Number(raw.replace(/[,%]/g, ""));
  return pct ? n / 100 : n;
};

/** Evaluates numbers and operators with × and ÷ before + and −. "30% of 10,000" is 30% × 10,000. */
function evaluate(expr: string): number | undefined {
  const tokens = expr.replace(new RegExp(CUR, "gi"), " ").match(new RegExp(`${NUM}|[+\\-−–×x*/÷]|of`, "gi"));
  if (!tokens || tokens.length < 3 || tokens.length % 2 === 0) return undefined;
  const nums: number[] = [value(tokens[0])];
  const ops: string[] = [];
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i].toLowerCase();
    const n = value(tokens[i + 1]);
    if (Number.isNaN(n)) return undefined;
    if (op === "×" || op === "x" || op === "*" || op === "of") nums[nums.length - 1] *= n;
    else if (op === "/" || op === "÷") {
      if (n === 0) return undefined;
      nums[nums.length - 1] /= n;
    } else {
      ops.push(op === "+" ? "+" : "-");
      nums.push(n);
    }
  }
  return ops.reduce((acc, op, i) => (op === "+" ? acc + nums[i + 1] : acc - nums[i + 1]), nums[0]);
}

/** The expressions in `text` whose stated result is wrong (beyond rounding to the last digit shown). */
export function wrongWorking(text: string): string[] {
  const plain = text.replace(/\*\*|__/g, "");
  const wrong: string[] = [];
  for (const m of plain.matchAll(EXPRESSION)) {
    const got = evaluate(m[1]);
    const stated = value(m[2]);
    if (got === undefined || Number.isNaN(stated)) {
      wrong.push(m[0]);
      continue;
    }
    // Allow rounding to the precision the result is written in (whole numbers: 0.5; 1 decimal: 0.05).
    const decimals = m[2].replace(/%$/, "").split(".")[1]?.length ?? 0;
    const unit = m[2].endsWith("%") ? 0.01 : 1;
    const tolerance = (0.5 / 10 ** decimals) * unit + 1e-9;
    if (Math.abs(got - stated) > tolerance) wrong.push(m[0]);
  }
  return wrong;
}

export const workingAddsUp = (text: string) => wrongWorking(text).length === 0;

/** Each piece of working in a text: its operands and its stated result, as written. */
export function workings(text: string): { text: string; operands: string[]; result: string }[] {
  const plain = text.replace(/\*\*|__/g, "");
  return [...plain.matchAll(EXPRESSION)].map((m) => ({
    text: m[0],
    operands: m[1].replace(new RegExp(CUR, "gi"), " ").match(new RegExp(NUM, "g")) ?? [],
    result: m[2],
  }));
}
