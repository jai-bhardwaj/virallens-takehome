# UI parity with the approved prototype

The source of truth is the approved clickable prototype, `Prototype.dc.html` (a copy is kept at
`apps/web/public/prototype/Prototype.dc.html`). This page checks the
real app against it screen by screen. A box is ticked only when the real markup, inline styles, CSS, icons
and copy were compared with the prototype's and match, apart from the differences written under it.

**How it was checked.** No browser was available while this was written, so every item was compared in code:
the prototype's `<helmet><style>` block against `apps/web/src/app/globals.css`, each element's inline style
string against the `sx("…")` strings in the components (copied verbatim where possible), its SVG paths
against `components/icons.tsx`, and its `renderVals()` copy against the strings in the components. Every
state below was server-rendered through the real components (`/states?s=…`) without errors, and its text was
read back. Look at the states in a browser before signing this off; phone states need a window under 768 px.

**Where to look.** `/states` lists every state; `/states?s=<name>` shows one. Names are given in brackets.

## 1. Sign up and sign in

- [x] Two columns: form left (max 360 px), grey demo panel right (`.wide`, hidden under 768 px). [`signup`, `login`]
- [x] Sourced mark (26 px, three bars, highlighted middle bar) and Instrument Serif wordmark at 24 px.
- [x] "Create your account" / "Welcome back" at 40 px serif, the sub line, rise delays d1 to d6.
- [x] 42 px fields and button, radius 10; "Already have an account? Sign in" / "New here? Create an account".
- [x] Phones (under 768 px) are designed phone-first: one column, top-aligned, form above the fold at 390×844
  and 360×740. Smaller mark and wordmark, a 32 px heading, one line "Every answer cites the exact passage."
  instead of the desktop sub line, no demo panel. Fields and button 48 px with 16 px text (no iOS zoom),
  safe-area padding, 100dvh; the switch link has a 44 px tap height. [`login-phone`, `signup-phone`]
- [x] Fields: `type="email"`, `inputmode="email"`, `autocomplete` email / current-password / new-password,
  `autocapitalize="none"`, no spellcheck or autocorrect, `enterkeyhint="go"`; a show/hide password button
  ("Show password" / "Hide password") over the field's right end; a focus ring on fields.
- [x] Errors: the form checks the fields itself (no browser bubbles) and shows a line under each field
  (`aria-invalid`, `aria-describedby`), focusing the first; a form-level region with `role="alert"` for
  server errors. While submitting the button is disabled and shows the in-progress label.
  [`auth-errors`, `auth-phone-error`]
- [x] Submitting: three pulsing dots and "Creating account" / "Signing in". [`signup-busy`]
- [x] Answer demo: the prototype's `demoVals(t)` on a 9.5 s loop (question, dots with "Checking every quote
  against the file", streamed text with caret, pill that turns accent, source that opens, highlight, seal).
- [x] Reduced motion: a still frame at t = 6000 ms. [`auth-still`]
- [x] Three points: Cited or nothing, Private, Latest version.

Differences:
- The password rule is the real one (10 characters, not a common password), shown as helper text under the
  field; the placeholder says "At least 10 characters" instead of the prototype's 8.
- The prototype's footnote "Prototype: any email works, nothing is sent." is left out.
- A server error shows as a small red-tinted box above the button. Server errors about one field (a
  password the rules refuse, a bad email) show under that field instead, using the `field` the API sends.
  [`login-error`]
- The prototype checks a password against 8 characters and shows its form-level error only when offline;
  the app uses the server's rules and messages.
- On success the screen plays the prototype's `leave` transition before going to the app.

## 2. App shell (NotebookLM layout)

The approved layout has three parts: a **Sources** panel on the left, the floating **chat panel** in the
middle with History in a dropdown from its header, and a **source viewer** on the right that exists only
while a source is open. Phones get **Files** and **Chat** tabs instead.

- [x] Floating chat panel: the page is the sidebar tint #F4F2EE, the Sources panel sits flush on it, and the
  chat (header, thread, composer) is a #FAF9F6 panel inset 10 px, with a 1 px #E7E4DE border, 16 px radius and
  a very soft shadow. With Sources collapsed the panel keeps a 10 px left inset. On phones it is full width
  and height with no inset, radius or shadow. [`layout`, `side-collapsed`, `shell-phone`]
- [x] Sources panel, 272 px on #F4F2EE: mark + wordmark (22 px) and the collapse button (`.ib`); "Sources"
  (13 px/600) with a mono count; a dark "Upload" and a white "Upload a folder" button side by side (34 px);
  then one scrolling area with Folders, the Files list, Show more. No chat history and no New chat here.
  [`shell`]
- [x] Folders list: All documents (outline square) and each folder with its colour dot and a mono count;
  selected row white with a hairline ring; drop target ringed in ink while dragging.
- [x] Footer (`.sfoot`): the usage meter "N of 100 documents" with mono percentage and a 3 px accent bar, a
  short inset divider (8 px in from each side), then the account row: 28 px #E7E4DE avatar with the initial,
  the email at 12.5 px and up/down chevrons; it opens the account menu (252 px, `.pop.acct`) above it.
  [`account-menu`]
- [x] Files header with "Drag to a folder" (desktop, All documents only) / "Hold to select" (phone) and a
  Select button; "Files in Legal" in a folder; "· N" past 8 files. [`folder-scope`]
- [x] Search box (`.sbox`) "Search N files" past 8 files; "Show N more of M" past 40. [`many-files`]
- [x] Collapse: the panel animates to 0 width and the chat header shows the open button. [`side-collapsed`]
- [x] Chat header: the scope chip "● All documents · N docs ▾" and its "This chat answers from" menu on the
  left [`scope-menu-top`]; on the right a "History" button (clock icon, `aria-haspopup="dialog"`,
  `aria-expanded`; accent-tinted while open) and a square New chat button. Both always show.

Differences:
- Folders are the user's own, so the list ends with a muted "+ New folder" row that opens a name field in
  place (Enter saves, Esc cancels). [`new-folder`] The prototype has three fixed folders.
- Rename and delete for a folder sit in a ⋯ button shown on the folder being viewed. [`folder-menu`]
- The account menu also has "N of M questions today", AI credits left and "Delete account and all data…"
  (real features the prototype doesn't show). [`account-menu`]
- Questions today, AI credits and storage join the footer meter only once they are 80% used, so the footer
  is the prototype's single meter until a limit is near.
- Dropping files from the desktop onto the Sources panel uploads them (outlined in accent while dragging).

## 2a. History dropdown

- [x] A `.pop.hist` dialog (320 px) right-aligned under the History button, no dim layer; a bottom sheet with a
  grab handle and Close on phones. [`history`, `history-phone`]
- [x] "New chat" first, then "Search chats" (filters titles; shown once there are chats), then the chats
  grouped Today / Yesterday / Previous 7 days / Older by when each was last used. The open chat is marked
  (#F1EEE8 with a 2 px accent edge, `aria-current="page"`). [`history-search`]
- [x] Each row has a ⋯ menu (over the dropdown, `.pop.over`): Rename, a divider, red "Delete…".
  [`history-menu`]
- [x] Rename edits the title in place (`.renin`, up to 80 characters): Enter saves, Escape cancels, leaving
  the field saves. [`history-rename`]
- [x] Delete asks "Delete this chat?" ("“title” and its answers are removed from your history. Your files are
  not touched.") above everything (`.ov.top`). [`history-delete`]
- [x] No chats: "No chats yet. Your questions and their sourced answers will be kept here." [`history-empty`]
- [x] Escape closes one layer at a time: the rename, the confirm, the row menu, then the dropdown (focus goes
  back to the History button), then the source viewer.

Behaviour with the saved-chats API: the most recent chat opens on load (an empty chat when there are none);
New chat only clears the screen, and the server makes the chat on its first question (the list then
refreshes); rename and delete update at once and roll back with a toast if the server says no; deleting the
open chat starts a new, empty one.

## 2b. Source viewer

- [x] Opens from a citation number or a source chip in an answer (the inline source card is gone); styled
  like the chat panel (radius 16, border, soft shadow, 10 px inset), 360 px inside a 370 px column.
  [`viewer`, `answer`]
- [x] Header "Source N" with an X ("Close (Esc)"); body: the source card (accent number, file name,
  "page 1 · version 2", "Exact match in the file" or "Closest passage, not an answer", the passage with a 2 px
  rule and amber marks) and the one-line note under it. A quote from an older version adds the amber note
  "This quote is from version 1. The file is now version 2, so ask again for a current answer."
  [`viewer-outdated`, `sheet-over-chat`]
- [x] 1200 px and up: a third column that pushes the chat narrower; 768 to 1199 px: slides over the chat from
  the right with a light scrim (the scrim or Escape closes it, focus moves into it); under 768 px: a sheet
  from the bottom with a grab handle and the close button, rendered at the end of `<body>`.
  [`viewer-laptop`, `viewer-phone`]

Difference: for a closest passage (not an answer) the note under the card says it came closest to the
question and nothing in it was quoted, since there are no highlighted quotes to explain.

## 3. File row

- [x] 26×30 type badge (PDF, DOC, TXT, MD, CSV) in Geist Mono 8 px.
- [x] Name in 13 px/500 with ellipsis; full name in its title ("… · chat with this file"); pressing it asks
  that file alone. [`file-scope`]
- [x] Meta line: folder dot and name, "·", then "v2 · 3 pages · 3 KB".
- [ ] "Hidden instructions blocked" amber line (was "AI instructions ignored"). Hover, keyboard focus or a tap
  opens a small popover with the explanation; it is also the line's screen-reader description. It truncates
  with an ellipsis in a narrow row. [`shell`, `tab-files`]
- [x] Suggestion: one dashed button "+ File in ● Legal", only a suggestion (the file is not shown as filed
  until it is pressed); title gives the reason.
- [x] ⋯ button at 55% opacity, full on row hover or focus; always full on phones.
- [x] Leaving rows slide out (`.row.leaving`) when deleted.

Difference: the server's other warnings (for example "Semantic search is unavailable for this document")
use the same amber line.

## 4. File menu, move sheet, delete dialog

- [x] Desktop: a 236 px popover opened beside the ⋯ button (below it when there's no room, above it near the
  bottom), no dim layer, a transparent click-catcher closes it; Esc and Tab close; arrow keys move; focus
  starts on the first item and returns to ⋯. [`file-menu`, `file-menu-unfiled`]
- [x] Title is the file name; items with the prototype's icons: "Chat with this file", "Move to a folder" or
  "Move to another folder" with the current folder as the hint, "Upload new version" with the next version as
  the hint, "v1 replaced, text deleted" (information, from v2), a divider, red "Delete…".
- [x] Phones (≤ 767 px): the same menu as a bottom sheet with a grab handle, 48 px items and Cancel.
- [x] Move sheet: "Move northwind-msa.pdf", folders with 10 px dots and "Current", Cancel; a bottom sheet on
  phones. [`move-sheet`]
- [x] Delete dialog: "Delete northwind-msa.pdf?", the prototype's sentence, Cancel and red "Delete document".
  [`delete-dialog`]

Differences:
- "Upload new version" opens the file picker for every file; the prototype only offered it for its sample.
  For the sample contract at version 1 there is also "Use the sample revision" (v2), which loads revision 2.
- "Read the overview" opens the AI-written overview and version list in a dialog. [`overview`] The prototype
  has no overviews. It is hidden when the server has no AI key and the file has no overview.
- The move sheet also has "Take out of Legal" (when the file is in a folder) and "New folder…".
- The dialogs keep focus inside while open, and the rest of the page is inert.
- A long press on a row (phones) starts select mode instead of opening the move sheet; see below.

### Select mode (not in the prototype)

- [ ] "Select" in the Files header, or a 450 ms long press on a row (phones, that row selected), starts it.
  Each row gets a checkbox (44 px tap target on phones) and a tap anywhere on the row toggles it; Shift-click
  selects a range on desktop; "Select all" covers the files in the current folder or search. The ⋯ button,
  suggestions and dragging are off. [`select-mode`, `select-mode-phone`]
- [ ] A bar floats over the bottom of the list: "N selected", Cancel, "Move to folder" (the move sheet, titled
  "Move 3 documents", with New folder…) and red "Delete" (the usual confirm: "Delete 3 documents?"). The list
  is padded so its last row scrolls clear of the bar; on phones the bar sits above the tabs. Escape leaves.
  [`select-move`, `select-delete`]
- [ ] After a move, the toast says where they went and has Undo; after a delete, a plain toast. [`select-toast`]

## 5. Upload

- [x] Each file is a row with a 2 px progress bar: "Uploading · 45%", then "Reading and indexing", and the 16 px
  logo loader where the ⋯ button will be. [`upload-single`, `upload-reading`]
- [x] A new version shows its progress on the file's own row. [`upload-version`]
- [x] Failed rows: "Not uploaded", the reason in red, and Remove. [`upload-failed`]
- [x] Batch panel: "Uploading 60 files", mono "12 of 60", accent bar, "4 at a time · each file is read,
  indexed and checked" (plus "· N failed"). [`batch-running`]
- [x] Finished: "58 of 60 ready", "2 failed" (or "All done"), "File 58 by suggestion" and "Done".
  [`batch-done`]
- [x] Over the document limit: "N not uploaded: the limit is 100 documents." [`batch-skipped`]
- [x] Toasts: "vendor-onboarding-notes.txt is ready." with "Chat with this file" / "Keep All documents";
  "… is now version 2. Answers use only this version."; "Samples are ready. File them into folders, or just
  ask."; "Filed 58 files into 3 folders." with Undo. [`toast`, `toast-undo`]

Differences:
- The batch panel appears for three or more files at once; one or two files just show their rows. The
  prototype only shows it for its 60-file demo.
- Uploads now really run four at a time (they were one at a time); each is still one request, so the
  server's per-file limits and retries are unchanged.

## 6. Empty state

- [x] No documents: "Ask your documents anything." (44 px serif) and the sub line. [`empty-new`]
- [x] Three step cards (01 Upload, 02 Ask, 03 See the source) with ticks; the next step ringed in ink; done
  steps grey with an accent tick. They go once all three are done.
- [x] Chips: "Try with sample documents", "Upload your own", and a third.
- [x] With documents: "What would you like to know?" and the prototype's four starter questions (shown when
  the sample contract is there, as in the prototype). [`empty-docs`]

Difference: the third chip is "Upload a folder" instead of "Try 60 files at once", which was a prototype-only
demo of fake files.

## 7. Chat

- [x] User bubble (#EFECE6, radius 18).
- [x] Stage line before text: the 16 px logo loader and a shimmering "Searching your documents" → "Reading the best passages"
  → "Checking every quote against the file" (0.8 s and 1.5 s; the last stays until the answer). [`thinking`]
- [x] Answer text at 15 px/1.7, revealed with a caret; pills never appear half-typed. [`streaming`]
- [x] "● Answered from all documents · 3 docs" (or "the Legal folder · 1 doc", or a file · "1 file").
- [x] Citation pills (accent when their source is open), the seal "Sourced · N quotes matched word for word"
  (glows on the first one), source chips "1 northwind-msa.pdf · page 1". [`answer-first`]
- [x] Sources open in the source viewer (section 2b); the citation pill and the chip of the open source turn
  accent. [`answer`]
- [x] Not found: grey dot and "Your documents don't cover this, so I won't guess.", followed by what to ask or upload instead [`not-found`]
- [x] Declined (off-topic): same style with the server's message. [`declined`]
- [x] "Now asking vendor-onboarding-notes.txt" divider when the scope changes mid-chat. [`divider`]
- [x] Older version: amber "From version 1. This document is now version 2." with Ask again. [`outdated`]
- [x] First-run toasts: "Your first sourced answer…" and "That's the whole loop: upload, ask, check the source."
- [x] The thread scrolls to the newest message.

Differences:
- "Answered from …" is remembered in this browser for answers asked here (the server doesn't store an
  answer's scope); older answers from another browser show without that line.
- States the prototype doesn't have keep the same look: a partial answer gets an amber seal; unverified, no
  model and error answers show their message with a dot (amber or red) and "Closest passages" chips that open
  the viewer tagged "Closest passage, not an answer". [`unverified`]
- The "Copy" button on answers is gone (the prototype has none).

## 8. Composer

- [x] White box, radius 22, soft shadow; textarea at 15 px; placeholders "Ask about your documents" /
  "Upload a document first, then ask".
- [x] Round "+" upload button; "Asking ● All documents · 3 docs ▾" chip ("Asking" and the count hidden on
  phones) with the "Ask within" menu above it. [`scope-menu-composer`]
- [x] Menu: All documents, Folders, One file; "Find a file or folder" past 8 files; "One file · 8 of 58, type
  to find more"; ✓ on the current scope, counts otherwise. [`many-files`]
- [x] Send button 34 px, ink when there is a question, #C9C4BB otherwise. [`composer-typed`]
- [x] Steps strip above the composer while a chat is going and steps are left.
- [x] Footnote "Answers come only from your documents, and every quote is checked against the file."

Differences:
- On phones the textarea is 16 px so iOS doesn't zoom into it.
- Limits show as a one-line notice above the composer, in the prototype's amber notice style: daily cap,
  credits used, rate limit, an empty folder (with "Ask all documents"). [`notice-daily-cap`,
  `notice-credits`, `notice-error`]
- Near the question length limit, the footnote adds "N of 2000 characters".
- The composer's bottom padding includes the safe area on desktop and is 12 px on phones, where the tab bar
  takes the safe area.

## 9. Toasts, dialogs, sheets, phone

- [x] One toast at a time at the top centre (14 px from the top, 10 px on phones), dark, with light primary and
  muted secondary actions; 3.4 s, or 7 s with actions.
- [x] Dialogs and sheets use the prototype's `.ov` layer (dim #1D1C1A at 28%, spring in); `.ov.sheet` is a
  bottom sheet on phones.
- [x] Phones (under 768 px): no drawer. A bottom tab bar (56 px plus the safe area) with "Files" and "Chat"
  (icon and label; the active tab in ink #1D1C1A, the other muted). Files shows the Sources panel full width,
  Chat shows the chat. It opens on Chat when there are documents, on Files otherwise; choosing a file to chat
  with goes to Chat, starting a batch upload goes to Files; the composer's + still uploads.
  [`phone-tabs`, `tab-files`, `tab-chat`]
- [x] 44 px tap targets on phones (`.tap`, `.chip`), safe-area padding, 100dvh.

Differences:
- An error toast carries a small red dot and stays 6 s.
- The Sources panel's slide-in animation runs on desktop only, as in the prototype's phone rules.

## 10. Loading and launch

- [x] The prototype's launch state: the 48 px logo loader centred, "Opening your documents" under it, while
  the session, documents and chats load. [`launch`]
- [x] The loader: the Sourced mark with its cream highlight gliding down the three lines (1.2 s) while they
  breathe; with reduced motion only a slow opacity pulse. Pixel-snapped drawings for 16/32 px and 24/48 px
  (`components/LogoLoader.tsx`). It is also the thinking indicator and the indexing indicator on file rows.
  [`loader`, `thinking`, `upload-reading`]
- [x] A failed launch shows the mark, the reason and "Try again" in the same place. [`launch-error`]

## 11. Credits and daily questions

- [x] In the account menu as information rows ("4 of 50 questions today", "1860 AI credits left"). In the
  footer, under the documents meter in the same style, once 80% used: "45 of 50 questions today" and
  "1990 of 2000 AI credits this month", each with a mono percentage and a 3 px bar; amber from 90%, red when
  full. Storage gets its own meter from 80%. Reset times are in each meter's title. [`notice-daily-cap`,
  `notice-credits`]

## Other states

- [x] Demo mode (no AI key): an amber note at the top of the chat. [`demo-mode`]
