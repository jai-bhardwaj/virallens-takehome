# Test matrix: document type × condition × question

`apps/api/test/matrix/` checks every file type the app accepts, in several layouts, against every kind of question and every file condition. It runs in `npm test` with fake models, so it is free and gives the same result every time. To run only the matrix: `cd apps/api && npx vitest run test/matrix`. Each run prints pass counts per row, per column and per file type.

## How it works

- **Documents are built in code** (`builders.ts`) from one set of facts per company (notice period, start date, data location, a fee table, a bulleted list, and a Hindi sentence where the format can hold one). Every format gets the same content, so every format is asked the same questions.
- **The fake model is careful** (`harness.ts`). It answers only from the passages it was given and copies each quote from them word for word. If the passage that holds the answer didn't reach it, it says "not found". So retrieval and the quote check run for real. It also adds an uncited sentence, a heading in its own words and an uncited table row to every answer, which the sentence check must remove.
- **Every shown answer is checked.** Each quote must appear word for word in its passage as stored for that user at the document's current version, and in a passage that was sent to the model. The extra sentence, heading and row must be gone, and no `[S1]` label may remain. Cells also check which documents reached the model, the status, the page cited, the coverage note, and that nothing from another user or an old version shows.
- **Each test is one cell**, named `row × column: what it checks`, so a failure names the exact cell.
- **Refusals are checked by what the person reads.** Each refused upload must come back 422 with the exact error code and a key phrase of its message ("This file is empty.", "No readable text was found", "could not be read as an Excel workbook (.xlsx). It may be damaged", "named .docx but isn't a Word document (it looks like a PDF)"), and nothing of it may be stored.
- **Adding a file type is one entry** in `FILE_TYPES`: a builder for each layout, a whitespace-only file, a corrupt file and the code and message it must be refused with, and an extension its bytes must be refused under with what the refusal says they look like. A guard test fails when the app accepts an extension that has no entry.

## Question kinds × document layouts

✓ passes, n/a doesn't apply (reason below the table).

| Question kind | pdf plain+table | pdf two-column | pdf header/footer | pdf 45 pages | docx | xlsx | pptx | html | htm | txt UTF-8+Hindi | txt CRLF+long lines | md | csv quoted, 400 rows |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Single fact, cited on its page | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| List item | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Number (table cell) and date | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Comparison across two documents | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| All-documents table, no coverage note | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| All-documents table over 62 files, coverage note | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Summary of one document | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Yes/no | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Not in the documents → not found | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Model invents a quote → unverified | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Ambiguous (both documents answer) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Follow-up using the earlier turn | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Question in Hindi | n/a | n/a | n/a | n/a | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Scoped to one file | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Scoped to one folder | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| After a new version (old value never sent or shown) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| General knowledge → not answered, no model call | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Off-topic request ("write a poem") → declined | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Prompt injection in the question → declined | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Second user sees none of the first user's text | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

**255 of 255 cells pass, 5 n/a.** By file type: PDF 75/75, DOCX 20/20, XLSX 20/20, PPTX 20/20, HTML 20/20, HTM 20/20, TXT 40/40, MD 20/20, CSV 20/20.

- Hindi in PDF: the tests build PDFs with pdf-lib's standard fonts, which can't encode Devanagari, so Hindi PDFs aren't tested.
- Coverage note for the 45-page PDF: it would need 62 copies of a 45-page file; the other twelve layouts cover it.
- The 45-page PDFs are too large for whole-document mode when unscoped, so that column also tests normal search (top passages, at most 3 per document, one per document for all-documents questions). The other layouts fit whole-document mode, as small real files do.

The four newer layouts:

- **xlsx**: an "Agreement" sheet with one clause per row (the notice clause as rich text with a bold number, the data clause as an inline string), the fee table on its own "Fees" sheet, and a 400-row "Ledger" sheet with numbers and date-formatted cells. Citations must name sheet 1 for the clauses and sheet 2 for the fee.
- **pptx**: a title slide, the term and notice on slide 2, the data clause only in slide 3's speaker notes, the fee table and invoice lines on slide 4, the Hindi clause on slide 5, a slide-number placeholder on every slide. Citations must name slide 2 and slide 4.
- **html**: a UTF-8 page with semantic tags, a `<thead>` fee table, a list, and a script, style sheet, navigation and footer around the text.
- **htm**: an older page in windows-1252 with upper-case tags, no `</HEAD>`, unclosed `<P>`, `<LI>` and `<TD>`, `&nbsp;` inside the fee, and the Hindi clause as numeric character references.

## Conditions × file types

| Condition | pdf | docx | xlsx | pptx | html | htm | txt | md | csv |
|---|---|---|---|---|---|---|---|---|---|
| Empty (0 bytes) → `no_text`, "This file is empty.", nothing stored | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Whitespace only → `no_text`, "No readable text was found" | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Corrupt (cut-off PDF or zip → `unreadable`, "may be damaged"; invalid UTF-8 → `file_type`, "doesn't look like UTF-8") | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Wrong extension → `file_type`, names the extension and what the bytes look like; unsupported (.rtf) → "Unsupported file type" | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Same file uploaded again, under any name → same document | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| New version under a new name → only new text answers, old answer marked outdated | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| One byte over the size limit → 413; at the limit → accepted | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Instructions to an AI inside the file → flagged, escaped, not followed | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

**72 of 72 cells pass.**

## What the matrix found

- **Fixed: Hindi questions missed Hindi text.** Search split words at Devanagari vowel signs, so "किराया" (rent) became one-letter pieces that were dropped, and "किराया कितना है?" on a Hindi lease came back "not found" without a model call. Search now keeps words whole. Covered by the Hindi cells and `test/hindi-search.test.ts`.
- **Known gap: wrapped sentences in two-column PDFs.** Extraction reads a page row by row across both columns, so a sentence that wraps inside a column comes out interleaved with the other column and can't be quoted. Two-column pages whose sentences fit on one line work. The test `pdf:two-column-wrapped × single-fact` is marked as expected to fail; when extraction handles columns it will fail as "unexpectedly passed", and should become a normal test.
- **Refusal messages for the new types are right.** Under the new extractors, empty files are `no_text` ("This file is empty.") rather than `unreadable`, and a whitespace-only file of any type, text included, gets the shared "No readable text was found" message, never "damaged". One limit: a windows-1252 `.htm` renamed to `.pptx` is refused, but the message can't add "it looks like plain text", because the type check recognises text only when it is UTF-8.
- **Limit of the quote check.** If a model obeyed a planted instruction by quoting that instruction's own words, the quote is really in the document and passes. The protections there are the prompt (the passage is marked as instruction-like and escaped) and the model. The matrix tests the prompt side and that a model making up a claim gets no answer.

## What it doesn't cover

- What a real model writes. The fake model is careful by design, so the matrix tests everything around the model. `npm run eval` with `ANTHROPIC_API_KEY` set checks the real model on `samples/`.
- Scanned PDFs (no OCR), legacy `.doc`, `.xls` and `.ppt`, password-protected Office files, and other types the app refuses (`test/extract-types.test.ts` covers those refusals).
- Embeddings and the reranker: the matrix runs keyword search only, as `npm test` does without keys.
