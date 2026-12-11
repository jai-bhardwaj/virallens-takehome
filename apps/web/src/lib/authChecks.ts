/**
 * The sign-in and sign-up form's own checks, kept free of React and Next imports so the API's
 * test suite can run them (apps/api/test/auth-form-checks.test.ts). The server checks the
 * password again (passwordProblem in apps/api/src/auth.ts), including the common-password list.
 */

export const MIN_PASSWORD = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AuthField = "email" | "password" | "confirm";
export type FieldErrors = Partial<Record<AuthField, string>>;

export const MESSAGES = {
  noEmail: "Enter your email address.",
  badEmail: "Enter an email address like name@company.com.",
  noPasswordSignup: "Choose a password.",
  noPasswordLogin: "Enter your password.",
  shortPassword: `Use at least ${MIN_PASSWORD} characters.`,
  noConfirm: "Type your password again.",
  mismatch: "Passwords don't match.",
} as const;

/**
 * Checks before the form is sent, so a phone shows a clear line under the field instead of the
 * browser's bubble. `confirm` is the sign-up form's second password field; sign-in has none.
 */
export function checkAuthFields(mode: "login" | "signup", email: string, password: string, confirm?: string): FieldErrors {
  const out: FieldErrors = {};
  const e = email.trim();
  if (!e) out.email = MESSAGES.noEmail;
  else if (!EMAIL_RE.test(e)) out.email = MESSAGES.badEmail;
  if (!password) out.password = mode === "signup" ? MESSAGES.noPasswordSignup : MESSAGES.noPasswordLogin;
  else if (mode === "signup" && [...password].length < MIN_PASSWORD) out.password = MESSAGES.shortPassword;
  if (mode === "signup" && confirm !== undefined && password) {
    if (!confirm) out.confirm = MESSAGES.noConfirm;
    else if (confirm !== password) out.confirm = MESSAGES.mismatch;
  }
  return out;
}

/**
 * The mismatch line shown while typing in the confirm field. It waits until the second password
 * has stopped being the start of the first one, or is as long, so it doesn't flash on every key.
 */
export function liveMismatch(password: string, confirm: string): string | undefined {
  if (!confirm) return undefined;
  if (confirm === password) return undefined;
  if (confirm.length < password.length && password.startsWith(confirm)) return undefined;
  return MESSAGES.mismatch;
}

export interface PasswordRule {
  id: "length" | "email" | "match";
  label: string;
  /** null until there is something to judge. */
  met: boolean | null;
}

/** The rules shown under the sign-up password before it is sent, each ticked as it is met. */
export function passwordRules(password: string, confirm: string, email: string): PasswordRule[] {
  const local = email.trim().toLowerCase().split("@")[0] ?? "";
  const lower = password.toLowerCase();
  return [
    { id: "length", label: `At least ${MIN_PASSWORD} characters`, met: password ? [...password].length >= MIN_PASSWORD : null },
    {
      id: "email",
      label: "Not your email address",
      met: password ? !(lower === email.trim().toLowerCase() || (local.length >= 4 && lower.includes(local))) : null,
    },
    { id: "match", label: "Both passwords match", met: confirm ? confirm === password : null },
  ];
}
