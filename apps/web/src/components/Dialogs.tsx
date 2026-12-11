"use client";

import { useState } from "react";
import { dotStyle, FOLDER_HEX, sx } from "@/lib/sx";
import type { DocumentInfo, Folder } from "@/lib/types";
import { PlusIcon } from "./icons";
import { FolderNameField } from "./Sidebar";
import { Overlay } from "./ui";

const ITEM = "height: 42px; border: 0; background: transparent; border-radius: 10px; display: flex; align-items: center; gap: 12px; padding: 0 10px; font-size: 14px; color: var(--c-1d1c1a); text-align: left";
const CANCEL = "margin-top: 10px; width: 100%; height: 40px; border: 1px solid var(--c-e7e4de); background: var(--c-ffffff); border-radius: 10px; font-size: 13px; color: var(--c-4a4743)";

/** The prototype's move sheet: a dialog on desktop, a bottom sheet on phones. Moves one file, or several from select mode. */
export function MoveSheet({
  docs,
  open,
  folders,
  folderLimit,
  onMove,
  onCreate,
  onClose,
}: {
  docs: DocumentInfo[];
  open: boolean;
  folders: Folder[];
  folderLimit: number;
  onMove: (folderId: string | null) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [naming, setNaming] = useState(false);
  const close = () => {
    setNaming(false);
    onClose();
  };
  const doc = docs.length === 1 ? docs[0] : null;
  // The folder every file is in now, if they share one; "Take out" shows when any file is in a folder.
  const shared = docs.length > 0 && docs.every((d) => d.folderId === docs[0].folderId) ? docs[0].folderId : null;
  const current = shared ? folders.find((f) => f.id === shared) : undefined;
  const anyFiled = docs.some((d) => d.folderId);
  return (
    <Overlay
      open={open}
      sheet
      labelledBy="mv-title"
      onClose={close}
      panelStyle={sx(
        "width: min(92vw, 360px); background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); border-radius: 18px; padding: 18px; box-shadow: 0 24px 60px -20px var(--a-29-28-26-0p35)",
      )}
    >
      <span className="grab" aria-hidden data-sheet-handle="" />
      <h2 id="mv-title" className="ell" data-sheet-handle="" style={sx("margin: 0 4px; font-size: 15px; font-weight: 600")}>
        {doc ? `Move ${doc.name}` : docs.length > 1 ? `Move ${docs.length} documents` : "Move to folder"}
      </h2>
      <div style={sx("margin-top: 10px; display: flex; flex-direction: column; gap: 2px")}>
        {folders
          .filter((f) => !f.pending)
          .map((f) => (
            <button key={f.id} type="button" className="btn fold tap" onClick={() => onMove(f.id)} style={sx(ITEM)}>
              <span style={dotStyle(FOLDER_HEX[f.color], 10)} />
              <span className="ell" style={sx("flex: 1")}>
                {f.name}
              </span>
              <span style={sx("font-size: 12px; color: var(--c-6e6a64)")}>{shared === f.id ? "Current" : ""}</span>
            </button>
          ))}
        {anyFiled && (
          <button type="button" className="btn fold tap" onClick={() => onMove(null)} style={sx(ITEM)}>
            <span style={sx("width: 10px; height: 10px; flex: none; border-radius: 3px; border: 1.5px dashed var(--c-8a857d)")} />
            <span className="ell" style={sx("flex: 1; color: var(--c-4a4743)")}>
              {current ? `Take out of ${current.name}` : "Take out of their folders"}
            </span>
          </button>
        )}
        {naming ? (
          <div style={sx("padding: 4px 4px 0")}>
            <FolderNameField
              folders={folders}
              label="New folder name"
              onCancel={() => setNaming(false)}
              onSave={(name) => {
                setNaming(false);
                onCreate(name);
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            className="btn fold tap"
            disabled={folders.length >= folderLimit}
            onClick={() => setNaming(true)}
            style={{ ...sx(ITEM), color: "var(--c-6e6a64)", opacity: folders.length >= folderLimit ? 0.5 : 1 }}
          >
            <span aria-hidden style={sx("width: 10px; display: inline-flex; justify-content: center; flex: none")}>
              <PlusIcon size={12} width={2} />
            </span>
            <span style={sx("flex: 1")}>{folders.length >= folderLimit ? `Folder limit reached (${folderLimit})` : "New folder…"}</span>
          </button>
        )}
      </div>
      <button type="button" className="btn tap" onClick={close} style={sx(CANCEL)}>
        Cancel
      </button>
    </Overlay>
  );
}

/** The AI-written overview of a document, opened from its menu. */
export function OverviewDialog({ doc, open, onClose }: { doc: DocumentInfo | null; open: boolean; onClose: () => void }) {
  return (
    <Overlay
      open={open}
      sheet
      labelledBy="ovw-title"
      onClose={onClose}
      panelStyle={sx(
        "width: min(92vw, 440px); max-height: 80dvh; overflow-y: auto; background: var(--c-ffffff); border: 1px solid var(--c-e7e4de); border-radius: 18px; padding: 22px; box-shadow: 0 24px 60px -20px var(--a-29-28-26-0p35)",
      )}
    >
      <span className="grab" aria-hidden data-sheet-handle="" />
      <h2 id="ovw-title" className="ell" data-sheet-handle="" style={sx("margin: 0; font-size: 16px; font-weight: 600; letter-spacing: -0.01em")}>
        {doc?.name ?? ""}
      </h2>
      <p style={sx("margin: 10px 0 0; font-size: 13.5px; line-height: 1.6; color: var(--c-4a4743); white-space: pre-line")}>
        {doc?.summary ?? "The overview is still being written. Check back in a moment."}
      </p>
      {doc && doc.history.length > 1 && (
        <div style={sx("margin-top: 14px; font-size: 12px; color: var(--c-6e6a64); line-height: 1.6")}>
          {doc.history.map((h) => (
            <div key={h.version}>
              v{h.version} · {new Date(h.uploadedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              {h.version === doc.currentVersion ? " · current" : " · text deleted"}
            </div>
          ))}
        </div>
      )}
      <p style={sx("margin: 14px 0 0; font-size: 12px; color: var(--c-6e6a64)")}>AI-written overview. Answers always cite the text itself.</p>
      <button type="button" className="btn tap" onClick={onClose} style={sx(CANCEL)}>
        Close
      </button>
    </Overlay>
  );
}
