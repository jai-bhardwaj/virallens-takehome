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
- **Tests:** `npm test` (31 tests: auth, privacy between users, citations and quote checks, versions, delete, PDF/Word/CSV parsing, the Claude request shape).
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

Secrets live only in `.env`, which is git-ignored.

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
             wide gaps become " | " so table rows               ─► top 8 passages, only this user's,
             keep their columns                                     only current versions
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
| "I often upload a newer version of a document. I can't have answers coming from the old one." | Uploading a file with the same name (case and `_ - .` ignored), or using "Upload new version" on a document, creates the next version and deletes the previous version's text, index entries and embeddings in the same transaction. Search also filters to current versions. Old answers stay in the chat but are labelled "Older version: the document is now v2". Uploading the identical file again is rejected. |
| "My files are long PDFs full of tables, not neat text." | PDF text is rebuilt line by line from glyph positions, so table rows keep their columns ("Business \| INR 1,45,000 \| 25"). Chunks never split a row, and when a chunk starts inside a table its header row is repeated at the top so numbers keep their column names. Chunks never span pages, so citations name one page. Scanned pages with no text layer are detected and reported. Up to 1,000 pages per PDF. |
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
- **Background job queue.** Upload processing runs in the request. Fine for files up to 25 MB on one server; a queue is the first thing to add for big batches.
- **Docker image.** `npm install && npm start` is the one command, and there's a hosted demo on Vercel. A container wasn't needed on top of those.
- **Large uploads on the hosted demo.** Vercel limits function request bodies to 4.5 MB, so the hosted demo caps uploads at 4 MB. Uploading straight to Blob storage from the browser would lift that; locally the limit is 25 MB.

## Biggest risks

1. **Retrieval misses the right passage.** If the right clause isn't in the top 8, the answer is "not found" or partial even though the document has it. Verification stops wrong answers, not missed ones. Mitigations: hybrid search with Voyage, a re-ranker, and a test set of real questions per document type.
2. **Table extraction from messy PDFs.** Column detection uses spacing. Multi-line cells, merged cells and rotated tables can still come out scrambled, and a scrambled row can make a number sit next to the wrong label. The quote check confirms the words exist, not that the table was read correctly.
3. **Prompt injection from documents.** The model is told to treat passages as data, passages are escaped, and obvious injections are flagged, but no defence here is complete. The quote check limits the damage: injected text can only surface as a quote that really is in the user's own document.
4. **Data handling with a model provider.** Passages are sent to Anthropic (and to Voyage if enabled). For contracts and policies, customers will ask about retention and data residency; this needs a clear policy and possibly a zero-retention agreement before real customer data goes in.
5. **Scale and abuse.** In-memory rate limits and a single SQLite file are right for a first version and wrong for many concurrent users. Large uploads are processed synchronously.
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
  src/documents.ts    ingest, versions, delete
  test/               API, unit and Claude contract tests
apps/web            Next.js + Tailwind UI
samples/            demo documents
docs/AI_SETUP.md    how AI tools were used, prompts, one place the AI was wrong
CLAUDE.md           the instructions file used with Claude Code
```

## API

All routes are under `/api` and use the session cookie.

| Method | Path | |
|---|---|---|
| POST | `/auth/signup`, `/auth/login`, `/auth/logout` | `{ email, password }` |
| GET | `/auth/me` | current user and which features are on |
| DELETE | `/auth/account` | delete the account and all its data |
| GET | `/documents` | list with versions, warnings, overview |
| POST | `/documents` | multipart `file`; same name becomes a new version |
| POST | `/documents/:id/versions` | multipart `file`; replace this document |
| DELETE | `/documents/:id` | delete document and everything derived from it |
| GET / DELETE | `/chat/messages` | history / clear |
| POST | `/chat` | `{ question, documentIds? }` |
