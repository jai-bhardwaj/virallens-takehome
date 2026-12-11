"use client";

import { BackIcon } from "./icons";

/** The first letter of an email, for the account avatar. */
export const initialOf = (email: string) => (email.trim()[0] ?? "?").toUpperCase();

/**
 * The account avatar at the right of a phone header: a 32 px circle with the initial, inside a 44 px
 * tap target, with a green ring while the account sheet it opens is up.
 */
export function AvatarButton({ email, open, onOpen }: { email: string; open: boolean; onOpen: (rect: DOMRect) => void }) {
  return (
    <button
      type="button"
      className={`btn avbtn${open ? " on" : ""}`}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={`Account and settings, ${email}`}
      onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())}
    >
      <span className="av" aria-hidden>
        {initialOf(email)}
      </span>
    </button>
  );
}

/**
 * The header of a phone tab (Files or Chat): where you are on the left (a large title at the top of a
 * tab, a smaller one with a back chevron inside a folder or for a chat), actions and the avatar on the
 * right. No sidebar toggle: on phones the tabs are the navigation.
 */
export function PhoneHeader({
  title,
  large = false,
  back,
  onBack,
  lined = false,
  children,
}: {
  title: string;
  /** The tab's own top level ("Files"): 22 px. Otherwise 17 px. */
  large?: boolean;
  /** The back button's label ("Back to Files"); no back button without it. */
  back?: string;
  onBack?: () => void;
  /** Content has scrolled under the header: a hairline separates the two, as on iOS. */
  lined?: boolean;
  /** Buttons at the right, before nothing else: the avatar goes last. */
  children?: React.ReactNode;
}) {
  return (
    <header className={`phead${back ? " hasback" : ""}${lined ? " lined" : ""}`}>
      {back && (
        <button type="button" className="btn phback" onClick={onBack} aria-label={back} title={back}>
          <BackIcon />
        </button>
      )}
      <h1 className={`ptitle ell${large ? " lg" : ""}`}>{title}</h1>
      <div className="phact">{children}</div>
    </header>
  );
}
