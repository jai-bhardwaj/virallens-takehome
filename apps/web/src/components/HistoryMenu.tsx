"use client";

import { useEffect, useRef, useState } from "react";
import { useSheetDrag } from "@/lib/sheet";
import { sx } from "@/lib/sx";
import type { Chat, ChatPage } from "@/lib/types";
import { MoreIcon, PlusIcon } from "./icons";
import { ConfirmDialog, PopMenu, popPosition, type PopPos } from "./ui";

export const MAX_CHAT_TITLE = 80;

const DAY = 24 * 60 * 60 * 1000;

/** Today, Yesterday, Previous 7 days, Previous 30 days and Older, by when each chat was last used (local days). */
export function groupChats(chats: Chat[], now: number): { label: string; items: Chat[] }[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  const groups = [
    { label: "Today", from: today, items: [] as Chat[] },
    { label: "Yesterday", from: today - DAY, items: [] as Chat[] },
    { label: "Previous 7 days", from: today - 8 * DAY, items: [] as Chat[] },
    { label: "Previous 30 days", from: today - 31 * DAY, items: [] as Chat[] },
    { label: "Older", from: -Infinity, items: [] as Chat[] },
  ];
  const sorted = [...chats].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  for (const c of sorted) {
    const t = Date.parse(c.updatedAt);
    (groups.find((g) => (Number.isNaN(t) ? g.from === -Infinity : t >= g.from)) ?? groups[groups.length - 1]).items.push(c);
  }
  return groups.filter((g) => g.items.length).map(({ label, items }) => ({ label, items }));
}

/** What a fixture can open inside the dropdown, for the /states page. */
export interface HistoryInitial {
  query?: string;
  renaming?: string;
  menuFor?: { chatId: string; pos: PopPos };
  deleting?: string;
}

/**
 * The prototype's History dropdown: a dialog under the History button, right-aligned to it, that
 * scales and fades from the button's corner (a bottom sheet with a grab handle, Close and
 * drag-to-dismiss on phones). New chat, a search over titles, the chats grouped by
 * day with the open one marked, and a ⋯ menu on each: Rename (inline; Enter saves, Escape cancels)
 * and Delete… (a small confirm). Escape closes one layer at a time; AppView closes the dropdown itself.
 */
export function HistoryMenu({
  open,
  pos,
  phone,
  now,
  chats,
  activeId,
  initial,
  more = 0,
  onLoadMore,
  onSearch,
  onNewChat,
  onOpen,
  onRename,
  onDelete,
  onClose,
}: {
  open: boolean;
  /** Distance from the window's right edge and top, from the History button. */
  pos: { right: number; top: number } | null;
  phone: boolean;
  /** When the dropdown opened, for grouping by day. */
  now: number;
  chats: Chat[];
  activeId: string | null;
  initial?: HistoryInitial;
  /** Saved chats not loaded yet (they come 50 at a time). */
  more?: number;
  onLoadMore?: () => Promise<void>;
  /** Searches every saved chat's title on the server, not only the loaded ones. */
  onSearch?: (q: string, before?: string | null) => Promise<ChatPage>;
  onNewChat: () => void;
  onOpen: (chat: Chat) => void;
  onRename: (chat: Chat, title: string) => void;
  onDelete: (chat: Chat) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initial?.query ?? "");
  const [renaming, setRenaming] = useState<string | null>(initial?.renaming ?? null);
  const [draft, setDraft] = useState(() => chats.find((c) => c.id === initial?.renaming)?.title ?? "");
  const [menu, setMenu] = useState<{ chat: Chat; pos: PopPos } | null>(() => {
    const c = chats.find((x) => x.id === initial?.menuFor?.chatId);
    return c && initial?.menuFor ? { chat: c, pos: initial.menuFor.pos } : null;
  });
  const [lastMenu, setLastMenu] = useState(menu);
  const [deleting, setDeleting] = useState<Chat | null>(() => chats.find((c) => c.id === initial?.deleting) ?? null);
  const [lastDeleting, setLastDeleting] = useState(deleting);
  const panel = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLButtonElement>(null);
  useSheetDrag({ open, sheet, dim, onDismiss: onClose });
  // Chats deleted while a search result is showing, so they drop out of it straight away.
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(() => new Set());
  // The chat being renamed, read by commit: Enter, Escape and the blur that follows must save at most once.
  const renamingRef = useRef<string | null>(renaming);
  const startRename = (c: Chat) => {
    renamingRef.current = c.id;
    setDraft(c.title);
    setRenaming(c.id);
  };
  const stopRename = () => {
    renamingRef.current = null;
    setRenaming(null);
  };

  // Focus moves in when it opens: the search field on desktop, New chat on phones.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const el = panel.current;
      (el?.querySelector<HTMLElement>(phone ? "[data-hnew]" : "[data-hsearch]") ?? el?.querySelector<HTMLElement>("[data-hnew]"))?.focus();
    }, 30);
    return () => clearTimeout(t);
  }, [open, phone]);

  const term = query.trim().toLowerCase();
  // With 100s of chats only the newest pages are loaded, so a search asks the server.
  const [found, setFound] = useState<{ q: string; page: ChatPage } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => {
    if (!term || !onSearch) return;
    let live = true;
    const t = setTimeout(() => {
      onSearch(term)
        .then((page) => live && setFound({ q: term, page }))
        .catch(() => live && setFound(null));
    }, 180);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term, onSearch]);
  const searched = term && onSearch && found?.q === term ? found.page : null;
  // Until the server answers, filter what's loaded; renames and deletes made here show at once.
  const local = chats.filter((c) => !term || c.title.toLowerCase().includes(term));
  const matching = searched
    ? searched.chats.filter((c) => !deletedIds.has(c.id)).map((c) => chats.find((x) => x.id === c.id) ?? c)
    : local;
  const remaining = term ? (searched ? Math.max(0, searched.total - searched.chats.length) : 0) : more;
  const showMore = async () => {
    setLoadingMore(true);
    try {
      if (term && searched?.nextCursor && onSearch) {
        const next = await onSearch(term, searched.nextCursor);
        setFound({ q: term, page: { chats: [...searched.chats, ...next.chats], nextCursor: next.nextCursor, total: next.total } });
      } else if (!term && onLoadMore) await onLoadMore();
    } finally {
      setLoadingMore(false);
    }
  };
  const groups = groupChats(matching, now);
  // Each chat's place in the whole list, so the opening stagger runs top to bottom across groups.
  const order = new Map(groups.flatMap((g) => g.items).map((c, i) => [c.id, i]));

  const commit = () => {
    const chat = chats.find((c) => c.id === renamingRef.current);
    stopRename();
    if (!chat) return;
    const title = draft.trim().replace(/\s+/g, " ").slice(0, MAX_CHAT_TITLE);
    if (title && title !== chat.title) onRename(chat, title);
  };
  const shownMenu = menu ?? lastMenu;
  const confirmChat = deleting ?? lastDeleting;

  return (
    <>
      <button ref={dim} type="button" className={`popscrim${open ? " on" : ""}`} aria-label="Close history" tabIndex={-1} onClick={onClose} />
      <div
        ref={sheet}
        id="hist-pop"
        className={`pop hist${open ? " on" : ""}`}
        aria-hidden={!open}
        inert={!open}
        style={phone ? undefined : pos ? { left: "auto", right: pos.right, top: pos.top } : { left: -999, top: 0 }}
      >
        <div
          ref={panel}
          role="dialog"
          aria-label="Chat history"
          style={sx(
            "background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); border-radius: 14px; padding: 6px; box-shadow: 0 12px 32px -12px var(--a-29-28-26-0p28), 0 2px 6px -2px var(--a-29-28-26-0p08); display: flex; flex-direction: column",
          )}
        >
          <span className="grab" aria-hidden data-sheet-handle="" />
          <button type="button" className="btn mi" data-hnew onClick={onNewChat} style={sx("flex: none; color: var(--c-1d1c1a); font-weight: 500")}>
            <span aria-hidden style={sx("width: 16px; display: inline-flex; justify-content: center; flex: none")}>
              <PlusIcon size={15} width={1.9} />
            </span>
            <span style={sx("flex: 1")}>New chat</span>
          </button>
          {chats.length > 0 && (
            <div style={sx("flex: none; padding: 4px 3px 2px")}>
              <label style={sx("display: block")}>
                <span className="srOnly">Search chats</span>
                <input type="search" className="sbox" data-hsearch value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chats" />
              </label>
            </div>
          )}
          <nav aria-label="Past chats" style={sx("flex: 1; min-height: 0; overflow-y: auto; padding: 0 0 4px")}>
            {groups.length === 0 && (
              <p style={sx("margin: 14px 8px 0; font-size: 12.5px; line-height: 1.5; color: var(--c-6e6a64)")}>
                {chats.length ? `No chats match “${query.trim()}”.` : "No chats yet. Your questions and their sourced answers will be kept here."}
              </p>
            )}
            {groups.map((g) => (
              <div key={g.label}>
                <div style={sx("padding: 12px 9px 5px; font-size: 11.5px; font-weight: 500; color: var(--c-6e6a64)")}>{g.label}</div>
                <div style={sx("display: flex; flex-direction: column; gap: 1px")}>
                  {g.items.map((c) => {
                    const active = c.id === activeId;
                    const menuOpen = menu?.chat.id === c.id;
                    if (renaming === c.id) {
                      return (
                        <label key={c.id} style={sx("display: block")}>
                          <span className="srOnly">Chat title</span>
                          <input
                            className="renin"
                            ref={(el) => {
                              if (el && !el.dataset.focused) {
                                el.dataset.focused = "1";
                                setTimeout(() => {
                                  el.focus();
                                  el.select();
                                }, 20);
                              }
                            }}
                            value={draft}
                            maxLength={MAX_CHAT_TITLE}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                commit();
                              } else if (e.key === "Escape") {
                                // Cancels the rename only; the dropdown stays open.
                                e.preventDefault();
                                stopRename();
                              }
                            }}
                            onBlur={commit}
                          />
                        </label>
                      );
                    }
                    return (
                      <div key={c.id} className={`crow${active ? " sel" : ""}${menuOpen ? " mopen" : ""}`} style={{ ["--i" as string]: Math.min(order.get(c.id) ?? 0, 8) }}>
                        <button
                          type="button"
                          className="ell"
                          onClick={() => onOpen(c)}
                          aria-current={active ? "page" : undefined}
                          title={c.title}
                          style={sx("flex: 1; height: 34px; border: 0; padding: 0 4px 0 9px; text-align: left; font-size: 13.5px; color: var(--c-1d1c1a)")}
                        >
                          {c.title}
                        </button>
                        <button
                          type="button"
                          className="btn more tap"
                          onClick={(e) => {
                            const m = { chat: c, pos: popPosition(e.currentTarget.getBoundingClientRect()) };
                            setMenu(m);
                            setLastMenu(m);
                          }}
                          aria-label={`More actions for ${c.title}`}
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          style={sx(
                            "width: 28px; height: 28px; margin-right: 3px; flex: none; border: 0; background: transparent; border-radius: 7px; color: var(--c-4a4743); display: inline-flex; align-items: center; justify-content: center",
                          )}
                        >
                          <MoreIcon />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {remaining > 0 && (
              <button
                type="button"
                className="btn"
                disabled={loadingMore}
                onClick={() => void showMore()}
                style={sx("margin: 8px 6px 2px; width: calc(100% - 12px); height: 32px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 8px; font-size: 12px; color: var(--c-4a4743)")}
              >
                {loadingMore ? "Loading…" : `Show ${Math.min(50, remaining)} more of ${matching.length + remaining}`}
              </button>
            )}
          </nav>
          <button
            type="button"
            className="btn tap ponly"
            onClick={onClose}
            style={sx("flex: none; margin-top: 8px; width: 100%; height: 44px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 10px; font-size: 14px; color: var(--c-4a4743)")}
          >
            Close
          </button>
        </div>
      </div>
      <PopMenu
        over
        open={!!menu}
        pos={shownMenu?.pos ?? null}
        title={shownMenu?.chat.title ?? ""}
        items={
          shownMenu
            ? [
                {
                  label: "Rename",
                  icon: "edit",
                  onSelect: () => startRename(shownMenu.chat),
                },
                {
                  label: "Delete…",
                  icon: "del",
                  danger: true,
                  divider: true,
                  onSelect: () => {
                    setDeleting(shownMenu.chat);
                    setLastDeleting(shownMenu.chat);
                  },
                },
              ]
            : []
        }
        onClose={() => setMenu(null)}
      />
      <ConfirmDialog
        top
        open={!!deleting}
        request={{
          title: "Delete this chat?",
          body: `“${confirmChat?.title ?? ""}” and its answers are removed from your history. Your files are not touched.`,
          confirmLabel: "Delete chat",
          danger: true,
        }}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const c = deleting;
          setDeleting(null);
          if (c) {
            setDeletedIds((set) => new Set(set).add(c.id));
            onDelete(c);
          }
        }}
      />
    </>
  );
}
