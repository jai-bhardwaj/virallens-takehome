import { describe, expect, it } from "vitest";
// The web form's checks are plain TypeScript with no React or Next imports, so they run here.
import { checkAuthFields, liveMismatch, MESSAGES, passwordRules } from "../../web/src/lib/authChecks.js";

describe("sign-up form: confirm password and the rules shown before sending", () => {
  it("asks for the password a second time and says when the two don't match", () => {
    expect(checkAuthFields("signup", "sam@company.com", "harbor lamp river", "")).toEqual({ confirm: MESSAGES.noConfirm });
    expect(checkAuthFields("signup", "sam@company.com", "harbor lamp river", "harbor lamp rivet")).toEqual({ confirm: MESSAGES.mismatch });
    expect(checkAuthFields("signup", "sam@company.com", "harbor lamp river", "harbor lamp river")).toEqual({});
  });

  it("doesn't ask for a confirmation before there is a password, and sign-in has none", () => {
    expect(checkAuthFields("signup", "sam@company.com", "", "")).toEqual({ password: MESSAGES.noPasswordSignup });
    expect(checkAuthFields("login", "sam@company.com", "anything")).toEqual({});
    expect(checkAuthFields("login", "sam@company.com", "")).toEqual({ password: MESSAGES.noPasswordLogin });
  });

  it("shows a mismatch while typing only once the second password has gone wrong", () => {
    expect(liveMismatch("harbor lamp river", "")).toBeUndefined();
    expect(liveMismatch("harbor lamp river", "harbor la")).toBeUndefined();
    expect(liveMismatch("harbor lamp river", "harbor lx")).toBe(MESSAGES.mismatch);
    expect(liveMismatch("harbor lamp river", "harbor lamp river!")).toBe(MESSAGES.mismatch);
    expect(liveMismatch("harbor lamp river", "harbor lamp river")).toBeUndefined();
  });

  it("ticks each rule as it is met", () => {
    const met = (p: string, c: string, e = "sam.rivera@company.com") => passwordRules(p, c, e).map((r) => [r.id, r.met]);
    expect(met("", "")).toEqual([["length", null], ["email", null], ["match", null]]);
    expect(met("short", "")).toEqual([["length", false], ["email", true], ["match", null]]);
    expect(met("sam.rivera2026!", "sam")).toEqual([["length", true], ["email", false], ["match", false]]);
    expect(met("harbor lamp river", "harbor lamp river")).toEqual([["length", true], ["email", true], ["match", true]]);
  });
});
