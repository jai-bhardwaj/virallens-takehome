# Ask Your Docs

Sign up, upload your own documents, and ask questions in plain language. Every answer cites the exact passage it came from, and if your documents don't say, the app tells you so instead of guessing.

Live demo: https://virallens-takehome.vercel.app (see [Hosted demo](#hosted-demo-vercel) for its limits).

Built for the ViralLens take-home: TypeScript throughout, Next.js + Tailwind CSS front end, Express back end, retrieval-augmented generation written from scratch (no LangChain, no vector-DB service, no chat template).

## Run it

You need Node.js 22.13 or newer.

```bash
cp .env.example .env        # then put your ANTHROPIC_API_KEY in .env
npm install && npm start    # builds both apps, then serves http://localhost:3000
```

That's the one command. `npm install` also installs the two apps; `npm start` builds them and runs the API on port 4000 and the web app on port 3000. Open http://localhost:3000, create an account and upload a file.

- **Development:** `npm run dev` (hot reload for both apps).
- **Tests:** `npm test` (71 tests: auth, privacy between users, citations and quote checks, versions, delete, PDF/Word/CSV parsing, the Claude request shape, a 100-document user, folders, and every limit in [Limits and abuse protection](#limits-and-abuse-protection)).
- **Sample files:** `samples/` has a three-page contract with tables (`northwind-msa.pdf`), a second revision of it under the same name (`samples/v2/northwind-msa.pdf`) and a vendor note with planted AI instructions (`vendor-onboarding-notes.txt`). Regenerate with `npm --prefix apps/api run samples`. The app's first screen has a "Try with sample documents" button that loads the same files, and then offers revision 2 to show versioning.
- **Without an API key** the app still runs: search works and you get the best-matching passages, clearly labelled as passages rather than answers.

| Setting | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Turns on written answers (Claude). |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | Model used for answers and document overviews. |
| `ANTHROPIC_EFFORT` | `medium` | `low` to `max`; trades answer depth for speed and cost. |
| `VOYAGE_API_KEY` | none | Optional semantic search with Voyage AI embeddings. Without it search is keyword-only. |
| `DATA_DIR` | `apps/api/data` | Where the SQLite database lives. |
| `MAX_UPLOAD_MB` | `25` | Per-file upload limit. |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS. |

The other limits (documents per user, storage, rate limits, the daily question cap and so on) are listed in [Limits and abuse protection](#limits-and-abuse-protection). Secrets live only in `.env`, which is git-ignored.

### Hosted demo (Vercel)

The repo deploys as two Vercel projects: `apps/web` (Next.js) and `apps/api` (Express as one Vercel Function, whose entry file `apps/api/api/index.js` loads `src/vercel.ts`). The web project's `API_URL` points at the API project, and the browser still only talks to the web app.

Vercel Functions can only write to a temporary `/tmp`, so the hosted demo keeps the SQLite file in a **private Vercel Blob**: each request checks the Blob's ETag and reloads if another instance wrote a newer copy, and each change is saved back with an ETag check so it can't overwrite a newer copy. A write gets its response only after the save, so the browser's next request reads the change even when it lands on another instance. Requests are handled one at a time per instance. That's sound for a demo used by a few people at once; production would move to Postgres. Other hosted settings: `COOKIE_SECURE=true`, `TRUST_PROXY=true`, and `MAX_UPLOAD_MB=4`, because Vercel Functions accept request bodies up to 4.5 MB. Local runs don't use any of this.

## How it works

```
Upload                                              Question
──────                                              ────────
file ─► check type by bytes, not name               question ─► keyword search (SQLite FTS5, BM25)
     ─► extract text                                         ─► + vector search (if Voyage key)
        PDF: rebuild lines from glyph positions;             ─► merge rankings (reciprocal rank fusion)
             wide gaps become " | " so table rows               ─► top 8 passages, at most 3 per document,
             keep their columns                                     only this user's, only current versions
        DOCX: tables kept as "a | b | c" rows        ─► nothing matched? "not in your documents" (no model call)
        CSV: rows as "a | b | c"                     ─► Claude, with passages labelled S1..S8 as untrusted data,
     ─► flag text that reads like AI instructions       structured JSON out: status, answer, quotes
     ─► chunk: ~1,200 chars, never splits a line,    ─► VERIFY: each cited quote must appear in that passage
        never crosses a page, repeats the table         ─► drop unverifiable citations, renumber [1] [2]…
        header when a chunk starts mid-table             ─► no verified quote left? show no answer, show
     ─► same file name? new version, old text           the closest passages instead
        deleted in the same transaction              ─► store answer + sources (doc, version, page, quote)
     ─► index (FTS5) + optional embeddings
     ─► background: Claude writes a short
        "what's in it" overview
```

**Stack.** Express 5 API with SQLite (Node's built-in `node:sqlite`, FTS5 for BM25 search), `pdfjs-dist` for PDFs, `mammoth` for Word, the Anthropic TypeScript SDK for answers. Next.js 16 App Router + Tailwind 4 for the UI. The browser only talks to Next.js, which forwards `/api/*` to Express, so the session cookie is first-party and the API needs no CORS. No native modules and no external services are required to run it.

### What early users asked for, and what the app does about it

| What users said | What the app does |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | The model must return, for every claim, a quote copied from a passage. The server checks each quote against the passage text and throws away citations that don't match. An answer with no verified quote is never shown. Instead the user gets "I couldn't verify an answer" and the closest passages. If search finds nothing relevant, the model is not called at all. Each answer lists its sources with document, version, page and the quoted words, and the [n] markers in the text jump to them. |
| "My documents are private. Nobody else should ever see them, or anything taken from them." | Every query is scoped by the signed-in user's id at the SQL level (search, chunks, documents, chat), including a check that a document filter can't reach another user's ids. Tests sign up two users and assert nothing of one reaches the other, including the passages sent to the model. Passwords are hashed with scrypt; sessions are random tokens stored only as hashes, in httpOnly, SameSite=Lax cookies. Original files are not kept after text extraction. |
| "I often upload a newer version of a document. I can't have answers coming from the old one." | Uploading a file with the same name (case and `_ - .` ignored), or using "Upload new version" on a document, creates the next version and deletes the previous version's text, index entries and embeddings in the same transaction. Search also filters to current versions. Old answers stay in the chat but are labelled "Older version: the document is now v2". The last 5 versions are listed; older ones are deleted along with any answer that quoted them. Uploading a file you already have returns the existing document instead of making a copy. |
| "My files are long PDFs full of tables, not neat text." | PDF text is rebuilt line by line from glyph positions, so table rows keep their columns ("Business \| INR 1,45,000 \| 25"). Chunks never split a row, and when a chunk starts inside a table its header row is repeated at the top so numbers keep their column names. Chunks never span pages, so citations name one page. Scanned pages with no text layer are detected and reported. Up to 1,000 pages per PDF (`MAX_PDF_PAGES`). |
| "Half my documents were written by other people. I don't always know what's in them." | Two things. Each document gets a short AI-written overview with example questions ("What's in it"). And document text is treated as untrusted: passages go to the model inside escaped `<source>` tags with an explicit rule never to follow instructions found in them, and uploads that contain instruction-like text ("ignore all previous instructions…") get a visible warning on the document. |
| "When I delete something, I expect it to be gone." | Delete removes the document, every version's text, its search index entries, embeddings and overview, and replaces any chat answer that quoted it with a note saying it was removed. SQLite runs with `secure_delete` so deleted content is overwritten on disk. "Delete account" removes everything for that user. Tests check the database directly after delete. |

## Decisions and trade-offs

1. **Verified quotes over fluent answers.** This is the decision I'd defend hardest. RAG systems usually trust the model to cite honestly; I don't. The model has to quote, and the server checks the quote mechanically. The cost: some correct answers get withheld when the model paraphrases instead of quoting, and every answer carries the overhead of quotes. For people making decisions from contracts and policies, a withheld answer with the closest passages shown is much better than a confident wrong one.
2. **Keyword search first, vectors optional.** BM25 over FTS5 is exact on what these documents are full of: clause numbers, amounts, names, dates. It needs no second API key, runs inside SQLite, and its ranking can be explained term by term. Semantic search (Voyage embeddings) is added and merged by rank fusion when a key is present, for paraphrased questions. Trade-off: without Voyage, "how do I end the contract?" can miss a clause that only says "terminate".
3. **SQLite, one process.** One file, no services to install, transactions that make "replace version" and "delete" atomic, and FTS5 built in. Trade-off: one server, and vector search is a linear scan over one user's chunks, fine for hundreds of documents per user, not for millions.
4. **Replace, don't keep, old versions.** Old version text is deleted, not hidden. That makes "answers can't come from the old one" true by construction rather than by a filter someone can forget. Trade-off: no "compare v1 and v2" feature.
5. **Don't store original files.** Only extracted text is kept. Less private data at rest and simpler deletion. Trade-off: no in-app viewer of the original PDF page; citations show the extracted passage instead.
6. **Structured output instead of free text.** Claude returns JSON (status, answer, citations) under a schema, so "not found" and "partial" are explicit states the UI can show, not phrases to parse. Server-side refusal fallback is on, and a refusal shows the closest passages rather than an error.
7. **No streaming.** Answers arrive whole after verification. Streaming would show text before its quotes are checked, which conflicts with decision 1. Trade-off: a few seconds of "Reading your documents…".

## What I chose not to build, and why

- **OCR for scanned PDFs.** Detected and reported, not solved. OCR quality on tables is its own project, and a bad OCR layer would produce confidently wrong citations.
- **Sharing, teams, roles.** The brief's users talk about privacy, not collaboration. Every query is per user; adding sharing later means adding an access check in one place (the user-id scoping).
- **Email verification, password reset, OAuth.** Needed before a public launch, but they don't change how the product answers questions. Password hashing, session handling and rate limits are in.
- **Answer streaming.** See decision 7.
- **Multiple chat threads.** One running conversation per user, with "Clear chat". Per-topic threads are UI work, not a change to how answers are grounded.
- **Background job queue.** Upload processing runs in the request, one file per request. Fine for files up to 25 MB on one server and for batches of about 100 files (see Scaling to 100+ documents); a queue is the first thing to add beyond that.
- **Docker image.** `npm install && npm start` is the one command, and there's a hosted demo on Vercel. A container wasn't needed on top of those.
- **Large uploads on the hosted demo.** Vercel limits function request bodies to 4.5 MB, so the hosted demo caps uploads at 4 MB. Uploading straight to Blob storage from the browser would lift that; locally the limit is 25 MB.

## Scaling to 100+ documents

A user with 50 to 100 documents is a normal case. `apps/api/test/scale.test.ts` seeds 100 documents for one user and 3 for another, then checks retrieval, the per-document cap, scoping, privacy between the two users, and version replace and delete.

**Uploads.** The browser sends one file per request and waits for each one before it sends the next, so a folder of 100 files becomes a queue of 100 small requests. Each request stays under Vercel's 4.5 MB body limit (the hosted demo caps files at 4 MB) and only has to extract, chunk and embed one file within the function's 120 second limit. A request that runs out of time writes nothing, so it can be sent again. Uploads are limited to 60 per minute per user. When a big batch reaches that, the server answers 429 with Retry-After, and the browser waits and carries on instead of failing the rest of the batch. On the hosted demo, an upload that loses a save race gets a 503 and the browser sends it again. The upload panel shows a running count (ready, failed, to go) above the rows for the current file and any failures. The short document overview is written after the response, at most 3 at a time, so 100 uploads don't send 100 summary requests to Claude at once.

**Retrieval.** Keyword search and vector search each return their best 50 passages, and rank fusion merges the two lists. From the merged list Claude gets at most 8 passages, and at most 3 from any one document while other documents also match, so one long handbook can't push every other document out of the answer. When only one or two documents match, or the question is scoped to one document, their next-best passages fill the free slots. Every cited source carries the document's id, name, version and pages.

**Scoping and indexes.** Every search filters by user id, and by the selected document ids when the question is scoped (up to 1,000 ids). Chunks are indexed by user and document, and by document and version, so replacing or deleting one document finds its rows directly instead of scanning every chunk in the database. The document list reads a user's documents and versions in two queries, not one per document.

**Replace and delete at this size.** Replacing a version deletes that document's old chunks, search rows and embeddings in the same transaction that inserts the new ones. Deleting a document removes its chunks, search rows, embeddings, versions, summary and the answers that quoted it. The scale test checks that the other 99 documents keep exactly the same chunks and embeddings, and that every remaining chunk has exactly one search row.

**What still gets slower as documents grow.**

- Vector search compares the question with every stored embedding of that user, in Node. At 100 documents that is a few thousand vectors and quick; at tens of thousands it becomes the slowest step of a question.
- The search table keeps chunk ids in an unindexed column, so removing one document's search rows reads the whole search table. That is fine for one SQLite file of this size, not for many users with large libraries.
- On the hosted demo, the whole SQLite file is copied to Blob storage after each write and copied back when another instance changed it, and each instance handles one request at a time. The file grows with every document (an embedding is about 4 KB per passage), so a big library makes each upload slower there. A document overview that finishes after another instance has saved is dropped; the document still works without it.

**Beyond about 1,000 documents per user, or many users.**

- Postgres with pgvector (an approximate nearest-neighbour index) and Postgres full-text search, instead of one SQLite file copied to Blob.
- Object storage for the original files, uploaded straight from the browser with a signed URL, which also removes the 4.5 MB request limit.
- A job queue with retries for extraction, embeddings and overviews, with a status per document (queued, indexing, ready, failed) instead of an upload request that stays open while the file is read.
- Rate limits in a shared store such as Redis, since the SQLite counters are only as shared as the database file (see Limits and abuse protection).
- A re-ranking step over a larger candidate set, and tags on top of folders (see [Folders](#folders)).

## Folders

Documents can be grouped into folders, and a question can be asked about one folder instead of everything.

- **In the app.** The sidebar lists All documents, each folder with its colour and count, and Unfiled. "New folder" opens a name field in place (Enter saves, Esc cancels); rename and delete are in each folder's ⋯ menu. A document moves with its Move menu (which can also make a new folder), or by dragging it onto a folder on desktop. Picking a folder filters the list and scopes the chat to it, and the composer says what is being asked ("Asking Legal · 3 files"). Files uploaded while a folder is open go into it. A new upload that looks like a contract, invoice or handbook gets a suggestion chip (Legal, Finance, People) from a fixed keyword rule on its name and opening text; nothing is filed until the user accepts.
- **Rules.** Names are trimmed, 1 to 40 characters, and unique per user ignoring case. Each account can have 20 folders (`MAX_FOLDERS_PER_USER`); at the cap the button is off with a one-line reason. Deleting a folder moves its documents to Unfiled and never deletes a document. Deleting the account removes its folders.
- **Scoping.** Every folder query and move is scoped by `user_id`, and a move checks that both the document and the folder belong to the signed-in user. A question with `folderId` is turned into that folder's document ids on the server, for the signed-in user only; another user's folder id gets a 404, and an empty folder is refused rather than treated as "all documents". Tests cover two users, duplicates, the cap, delete-moves-to-Unfiled and folder-scoped answers.
- **Why flat.** One level keeps scoping a question, and later a permission, to a single lookup: a document is in one folder or none. Nesting would need inherited scope and permission rules and a tree walk on every question, and it makes "where is this file" harder on a phone. When one document needs to be in several groups, tags are the next step; they would scope questions the same way.

## Limits and abuse protection

Every limit is set in `apps/api/src/config.ts` and can be changed with the environment variable shown. A request over a limit gets a JSON error with a short `code` the web app reads (`document_limit`, `storage_quota`, `file_too_large`, `file_type`, `rate_limited`, `login_locked`, `daily_question_limit`, `question_too_long`, `folder_limit`, `folder_name_taken`, `invalid_folder_name`, `folder_not_found`, `folder_empty`). Every 429 also has a `Retry-After` header and a message that says when to try again.

| Limit | Default | Env var | Why |
|---|---|---|---|
| Documents per user | 100 | `MAX_DOCUMENTS_PER_USER` | Keeps one account's search and storage bounded. New versions of existing documents still go through at the cap. |
| Storage per user | 200 MB | `MAX_STORAGE_MB_PER_USER` | Counts the current file of each document, so replacing a file frees the old one's space. |
| File size | 25 MB (hosted: 4 MB) | `MAX_UPLOAD_MB` | Bounds memory and parsing time per request. The hosted demo stays under Vercel's 4.5 MB request body limit. |
| PDF pages | 1,000 | `MAX_PDF_PAGES` | Bounds parsing time for one file. |
| File type | PDF, DOCX, TXT, MD, CSV | none | Checked by content: a PDF must carry the `%PDF-` marker, a .docx must be a zip that holds `word/document.xml`, text files must be UTF-8 text with no NUL bytes and not a known binary format. A .pdf that isn't a PDF is refused before any parser sees it. |
| Versions kept per document | 5 | `MAX_VERSIONS_PER_DOCUMENT` | Older version rows are deleted with their summary, any leftover passages, and every chat answer that quoted them. |
| Sign-ups per IP | 10 per hour | `SIGNUP_PER_IP_PER_HOUR` | Slows scripted account creation. |
| Sign-in attempts per IP | 20 per minute | `LOGIN_PER_IP_PER_MINUTE` | Slows password guessing from one address. |
| Failed sign-ins before lockout | 5 per account, 30 per IP | `LOGIN_LOCKOUT_AFTER`, `LOGIN_IP_LOCKOUT_AFTER` | After that, each further failure locks the account or IP for twice as long as the last: 30 s, 1 min, 2 min and so on, up to 15 min (`LOGIN_LOCKOUT_BASE_SECONDS`, `LOGIN_LOCKOUT_MAX_MINUTES`). A locked account is refused even with the right password. Counts are kept for an email whether or not it has an account, so the answer doesn't reveal which emails exist. A successful sign-in clears the account's count. |
| Uploads | 60 per minute per user, 120 per IP | `UPLOADS_PER_MINUTE`, `UPLOADS_PER_IP_PER_MINUTE` | Paces big batches; the browser waits out the 429 and carries on. |
| Questions | 10 per minute per user, 30 per IP | `QUESTIONS_PER_MINUTE`, `QUESTIONS_PER_IP_PER_MINUTE` | Each question can call Claude, so bursts cost money. |
| Questions per day | 200 per user (UTC day) | `QUESTIONS_PER_DAY` | Bounds AI cost per account. Clearing the chat doesn't reset it. |
| Question length | 2,000 characters | `MAX_QUESTION_CHARS` | Keeps prompts small and predictable. |
| Answer tokens | 16,000 | `MAX_ANSWER_TOKENS` | `max_tokens` per Claude call. Thinking counts toward it, so it sits well above the answer itself; a cut-off answer is shown as unverified, never half-shown. |
| JSON request body | 64 KB | `JSON_BODY_LIMIT_KB` | Room for a question scoped to 1,000 documents, and no more. |
| Model call | 90 s, retries included | `MODEL_TIMEOUT_SECONDS` | Stays under the hosted function's 120 s limit. A timed-out answer shows "took too long" and the closest passages. |
| Embedding call | 30 s per batch | `EMBEDDING_TIMEOUT_SECONDS` | On timeout the document or question falls back to keyword search. |
| Folders per user | 20 | `MAX_FOLDERS_PER_USER` | Keeps the sidebar and the folder picker usable; a name is 1 to 40 characters. |
| Folder changes | 120 per minute per user | `FOLDER_CHANGES_PER_MINUTE` | Creates, renames, deletes and moves are cheap, but each one is a database write. |
| Duplicate uploads | none | none | The same file uploaded twice by the same user returns the existing document (matched by a SHA-256 of the bytes, scoped to the user). A retried upload never creates a copy. "Upload new version" with a different file still makes a new version. |

`GET /api/usage` returns the signed-in user's documents, storage and questions today against their limits, and upload, delete and chat responses carry the same `usage` object. The document panel shows it as "42 of 100 documents", turns uploads off at the cap with a one-line reason, and the chat box shows the daily count and when asking opens again.

**Where the counters live.** Rate-limit windows, failed sign-ins and daily question counts are stored in SQLite, next to everything else. Locally that is exact. On the hosted demo each Vercel instance works on its own copy of the database file and saves it to Blob storage after a write, so two instances that take requests at the same moment can each count from the same starting point. The limits still pace traffic and bound cost, but they are not exact across instances, and a counter update can be lost when another instance's save wins. A production deployment would keep these counters in a shared store with atomic increments and expiry, such as Redis (for example Upstash on Vercel), and keep the same rules and messages.

## Biggest risks

1. **Retrieval misses the right passage.** If the right clause isn't in the top 8, the answer is "not found" or partial even though the document has it. Verification stops wrong answers, not missed ones. Mitigations: hybrid search with Voyage, a re-ranker, and a test set of real questions per document type.
2. **Table extraction from messy PDFs.** Column detection uses spacing. Multi-line cells, merged cells and rotated tables can still come out scrambled, and a scrambled row can make a number sit next to the wrong label. The quote check confirms the words exist, not that the table was read correctly.
3. **Prompt injection from documents.** The model is told to treat passages as data, passages are escaped, and obvious injections are flagged, but no defence here is complete. The quote check limits the damage: injected text can only surface as a quote that really is in the user's own document.
4. **Data handling with a model provider.** Passages are sent to Anthropic (and to Voyage if enabled). For contracts and policies, customers will ask about retention and data residency; this needs a clear policy and possibly a zero-retention agreement before real customer data goes in.
5. **Scale and abuse.** Rate limits, caps and lockouts are in (see Limits and abuse protection), but their counters live in the single SQLite file, which is right for a first version and wrong for many concurrent users. Large uploads are processed synchronously.
6. **Verification is per citation, not per sentence.** Each [n] is backed by a real quote, but a sentence the model writes without a marker isn't checked, and a quote proves the words exist, not that they support the claim. The prompt requires a marker on every factual sentence; a stricter version would drop unmarked sentences.
7. **Parsing hostile files.** PDF parsing runs in the API process without a time limit, so a deliberately pathological PDF could tie up the server. Parsing in a worker with a timeout is the fix.
8. **Over-trust.** Even with citations, users may read the summary sentence and skip the quote. The UI puts quotes directly under each answer for that reason.

## Project layout

```
apps/api            Express API (TypeScript)
  src/app.ts          routes: auth, documents, chat
  src/extract/        PDF (layout-aware), DOCX, TXT/MD, CSV
  src/chunk.ts        page-bounded, table-aware chunking
  src/search.ts       FTS5 keyword search, vector search, rank fusion
  src/model.ts        Claude prompt, schema and call
  src/rag.ts          retrieval, answer, quote verification
  src/documents.ts    ingest, versions, delete, per-user quotas
  src/usage.ts        daily question cap and the usage numbers
  src/folders.ts      folders, moves, folder-scoped questions, suggestions
  src/lib/            rate limits, sign-in lockout, SQL helpers
  test/               API, unit and Claude contract tests
apps/web            Next.js + Tailwind UI
  src/app/globals.css  colour and motion tokens (120/200/320/500 ms, spring, ease-out), reduced motion
  src/lib/motion.ts    the same tokens for code: exit animations, reduced motion, answer reveal
samples/            demo documents
docs/AI_SETUP.md    how AI tools were used, prompts, one place the AI was wrong
CLAUDE.md           the instructions file used with Claude Code
```

## API

All routes are under `/api` and use the session cookie.

| Method | Path | |
|---|---|---|
| POST | `/auth/signup`, `/auth/login`, `/auth/logout` | `{ email, password }` |
| GET | `/auth/me` | current user, which features are on, and usage |
| GET | `/usage` | documents, storage and questions today against their limits |
| DELETE | `/auth/account` | delete the account and all its data |
| GET | `/documents` | list with versions, warnings, overview |
| POST | `/documents` | multipart `file`; same name becomes a new version; a file you already have returns the existing document |
| POST | `/documents/:id/versions` | multipart `file`; replace this document |
| DELETE | `/documents/:id` | delete document and everything derived from it |
| GET / DELETE | `/chat/messages` | history / clear |
| POST | `/chat` | `{ question, documentIds?, folderId? }`; `folderId` asks only that folder's documents |
| GET / POST | `/folders` | list (with counts, Unfiled count and the limit) / create `{ name, color? }` |
| PATCH / DELETE | `/folders/:id` | rename or recolour `{ name?, color? }` / delete (its documents move to Unfiled) |
| PUT | `/documents/:id/folder` | `{ folderId }`, or `null` for Unfiled |
| GET | `/documents/:id/folder-suggestion` | a suggested folder for an unfiled document, or null |
