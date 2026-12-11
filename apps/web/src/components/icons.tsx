/** The prototype's inline icons, path for path. All are decorative (aria-hidden). */

export function SidebarIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
      <path d="M9.5 4.5v15" />
    </svg>
  );
}

export function PlusIcon({ size = 16, width = 1.8 }: { size?: number; width?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function UploadIcon({ size = 16 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M12 16V4m0 0-4 4m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

export function FolderIcon({ size = 16, width = 1.8 }: { size?: number; width?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinejoin="round">
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

export function ChevronIcon({ size = 13 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 20 20" fill="#6E6A64">
      <path d="M5.2 7.2a1 1 0 0 1 1.4 0L10 10.6l3.4-3.4a1 1 0 1 1 1.4 1.4l-4.1 4.1a1 1 0 0 1-1.4 0L5.2 8.6a1 1 0 0 1 0-1.4Z" />
    </svg>
  );
}

export function CheckIcon({ size = 12 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 20 20" fill="currentColor">
      <path d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" />
    </svg>
  );
}

export function MoreIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="19" cy="12" r="1.7" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function SendIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5m0 0-6 6m6-6 6 6" />
    </svg>
  );
}

export function SmallPlusIcon() {
  return (
    <svg aria-hidden width="11" height="11" viewBox="0 0 20 20" fill="none" stroke="#6E6A64" strokeWidth="2" strokeLinecap="round">
      <path d="M10 4v12M4 10h12" />
    </svg>
  );
}

export type MenuIconName = "chat" | "move" | "up" | "history" | "info" | "del" | "edit" | "out" | "folder" | "newfolder" | "settings" | "copy";

/** Icons of the file menu (chat, move, up, history, info, del) plus two for the folder and account menus. */
export function MenuIcon({ name }: { name: MenuIconName }) {
  const common = { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8 } as const;
  switch (name) {
    case "copy":
      return (
        <svg {...common} strokeLinejoin="round">
          <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
          <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
        </svg>
      );
    case "chat":
      return (
        <svg {...common} strokeLinejoin="round">
          <path d="M5 5h14v10H10l-5 4z" />
        </svg>
      );
    case "move":
      return (
        <svg {...common} strokeLinejoin="round">
          <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
        </svg>
      );
    case "up":
      return (
        <svg {...common} strokeLinecap="round">
          <path d="M12 16V5m0 0-4 4m4-4 4 4M5 19h14" />
        </svg>
      );
    case "history":
      return (
        <svg {...common} strokeLinecap="round">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l3 2" />
        </svg>
      );
    case "info":
      return (
        <svg {...common} strokeLinecap="round">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 11v5" />
          <circle cx="12" cy="8" r="0.6" fill="currentColor" />
        </svg>
      );
    case "del":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
        </svg>
      );
    case "edit":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 20h4L19 9l-4-4L4 16z" />
          <path d="M13.5 6.5l4 4" />
        </svg>
      );
    case "folder":
      return (
        <svg {...common} strokeLinejoin="round" strokeLinecap="round">
          <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
          <path d="M12 16.5v-6m0 0-2.5 2.5m2.5-2.5 2.5 2.5" />
        </svg>
      );
    case "newfolder":
      return (
        <svg {...common} strokeLinejoin="round" strokeLinecap="round">
          <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
          <path d="M12 10.5v6M9 13.5h6" />
        </svg>
      );
    case "settings":
      return (
        <svg {...common} strokeLinejoin="round" strokeLinecap="round">
          <circle cx="12" cy="12" r="2.75" />
          <path d="M19.2 13.6a7.4 7.4 0 0 0 0-3.2l1.9-1.5-1.9-3.3-2.3.9a7.3 7.3 0 0 0-2.7-1.6L13.9 2.5h-3.8l-.3 2.4a7.3 7.3 0 0 0-2.7 1.6l-2.3-.9-1.9 3.3 1.9 1.5a7.4 7.4 0 0 0 0 3.2l-1.9 1.5 1.9 3.3 2.3-.9a7.3 7.3 0 0 0 2.7 1.6l.3 2.4h3.8l.3-2.4a7.3 7.3 0 0 0 2.7-1.6l2.3.9 1.9-3.3Z" />
        </svg>
      );
    case "out":
      return (
        <svg {...common} strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 5h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10" />
        </svg>
      );
  }
}

/** Show password (an open eye) and hide password (the eye struck through). */
export function EyeIcon({ off }: { off?: boolean }) {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}

export function SignOutIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H14" />
      <path d="M11 12h9m0 0-3.5-3.5M20 12l-3.5 3.5" />
    </svg>
  );
}

/** History: a clock. */
export function ClockIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

/** New chat: a page with a pen. */
export function ComposeIcon() {
  return (
    <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5.5H7a2 2 0 0 0-2 2V17a2 2 0 0 0 2 2h9.5a2 2 0 0 0 2-2v-5" />
      <path d="M17.5 4.5l2 2L13 13l-2.7.7.7-2.7z" />
    </svg>
  );
}

/** The Chat tab: a speech bubble, filled when its tab is the open one. */
export function ChatIcon({ size = 20, width = 1.8, filled = false }: { size?: number; width?: number; filled?: boolean }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={width} strokeLinejoin="round">
      <path d="M5 5h14v10H10l-5 4z" />
    </svg>
  );
}

/** The Files tab: a folder, filled when its tab is the open one. */
export function FilesTabIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

/** Back, at the left of a phone header. */
export function BackIcon() {
  return (
    <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.5 5.5 8 12l6.5 6.5" />
    </svg>
  );
}

/** A row that opens something: a small chevron at its right. */
export function ChevronRightIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.5 6 15.5 12l-6 6" />
    </svg>
  );
}

/** A folder in its own colour, two-tone like a real folder: the back a shade lighter than the front. */
export function FolderGlyph({ color, size = 24 }: { color: string; size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" style={{ flex: "none", color }}>
      <path d="M2.5 6.5a2 2 0 0 1 2-2h4.6l2 2h8.4a2 2 0 0 1 2 2v3h-19Z" fill="currentColor" opacity="0.55" />
      <path d="M2.5 9.25a1.5 1.5 0 0 1 1.5-1.5h16a1.5 1.5 0 0 1 1.5 1.5v8.25a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2Z" fill="currentColor" />
    </svg>
  );
}

/** All documents: a small stack of pages. */
export function StackIcon({ size = 24 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" style={{ flex: "none" }}>
      <path d="M8.5 3.5h8l3 3v10.5a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 7 17V5a1.5 1.5 0 0 1 1.5-1.5Z" />
      <path d="M4.5 7.5v12a1.5 1.5 0 0 0 1.5 1.5h9" strokeLinecap="round" />
    </svg>
  );
}

/** A starter question: an arrow up and to the right ("ask this"). */
export function ArrowUpRightIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7.5 16.5 16.5 7.5M9 7.5h7.5V15" />
    </svg>
  );
}

/** The colour of each file type's tag: PDF clay, Word blue, Excel and CSV sage, PowerPoint tan, HTML teal, text stone. */
const KIND_COLOR: Record<string, string> = {
  PDF: "var(--c-b5715b)",
  DOC: "var(--c-6f86a6)",
  XLS: "var(--c-7e9c74)",
  CSV: "var(--c-7e9c74)",
  PPT: "var(--c-c29466)",
  HTML: "var(--c-4f8f87)",
  MD: "var(--c-8a857d)",
  TXT: "var(--c-8a857d)",
};

/**
 * The file-type icon for every file list (phone and desktop) and the empty state: a page with a folded corner and a coloured tag with the
 * type. The tag's letters use the page colour token, so they are white on a deep tag in light mode
 * and dark on a light tag in dark mode, readable in both.
 */
export function FileTypeIcon({ kind, size = 36 }: { kind: string; size?: number }) {
  const tag = Math.round(kind.length * 4.7 + 6);
  return (
    <svg aria-hidden width={(size * 28) / 34} height={size} viewBox="0 0 28 34" style={{ flex: "none" }}>
      <path d="M5 1.5h12.5L25.5 9.5V30A2.5 2.5 0 0 1 23 32.5H5A2.5 2.5 0 0 1 2.5 30V4A2.5 2.5 0 0 1 5 1.5Z" style={{ fill: "var(--c-ffffff)", stroke: "var(--c-d9d5cd)" }} strokeWidth="1" />
      <path d="M17.5 1.5V7.5a2 2 0 0 0 2 2h6" style={{ fill: "none", stroke: "var(--c-d9d5cd)" }} strokeWidth="1" />
      <rect x="0" y="17" width={tag} height="10" rx="2.5" style={{ fill: KIND_COLOR[kind] ?? KIND_COLOR.TXT }} />
      <text x={tag / 2} y="24.4" textAnchor="middle" style={{ fill: "var(--c-ffffff)", font: "700 7px var(--font-geist-mono), ui-monospace, monospace", letterSpacing: "0.02em" }}>
        {kind}
      </text>
    </svg>
  );
}

/** The account row's chevrons: the menu opens above or below. */
export function UpDownIcon() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="#8A857D" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.5 8 10 4.5 13.5 8M6.5 12 10 15.5 13.5 12" />
    </svg>
  );
}

/** Two overlapping sheets: copy. */
export function CopyIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

/** A circular arrow: ask the same question again. */
export function RetryIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4.2h-4.2" />
    </svg>
  );
}

