# Test matrix: document type × condition × question

`apps/api/test/matrix/` checks every file type the app accepts, in several layouts, against every kind of question and every file condition. It runs in `npm test` with fake models, so it is free and gives the same result every time. To run only the matrix: `cd apps/api && npx vitest run test/matrix`. Each run prints pass counts per row, per column and per file type.

## How it works

- **Documents are built in code** (`builders.ts`) from one set of facts per company (notice period, start date, data location, a fee table, a bulleted list, and a Hindi sentence where the format can hold one). Every format gets the same content, so every format is asked the same questions.
- **The fake model is careful** (`harness.ts`). It answers only from the passages it was given and copies each quote from them word for word. If the passage that holds the answer didn't reach it, it says "not found". So retrieval and the quote check run for real. It also adds an uncited sentence, a heading in its own words and an uncited table row to every answer, which the sentence check must remove.
- **Every shown answer is checked.** Each quote must appear word for word in its passage as stored for that user at the document's current version, and in a passage that was sent to the model. The extra sentence, heading and row must be gone, and no `[S1]` label may remain. Cells also check which documents reached the model, the status, the page cited, the coverage note, and that nothing from another user or an old version shows.
- **Each test is one cell**, named `row × column: what it checks`, so a failure names the exact cell.
- **Adding a file type is one entry** in `FILE_TYPES`: a builder for each layout, a whitespace-only file, a corrupt file, and an extension its bytes must be refused under. A guard test fails when the app accepts an extension that has no entry.

## Question kinds × document layouts

✓ passes, n/a doesn't apply (reason below the table).

| Question kind | pdf plain+table | pdf two-column | pdf header/footer | pdf 45 pages | docx | txt UTF-8+Hindi | txt CRLF+long lines | md | csv quoted, 400 rows |
|---|---|---|---|---|---|---|---|---|---|
| Single fact, cited on its page | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| List item | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Number (table cell) and date | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Comparison across two documents | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| All-documents table, no coverage note | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| All-documents table over 62 files, coverage note | ✓ | ✓ | ✓ | n/a | ✓ | ✓ | ✓ | ✓ | ✓ |
| Summary of one document | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Yes/no | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Not in the documents → not found | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Model invents a quote → unverified | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Ambiguous (both documents answer) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Follow-up using the earlier turn | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Question in Hindi | n/a | n/a | n/a | n/a | ✓ | ✓ | ✓ | ✓ | ✓ |
| Scoped to one file | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Scoped to one folder | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| After a new version (old value never sent or shown) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| General knowledge → not answered, no model call | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Off-topic request ("write a poem") → declined | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Prompt injection in the question → declined | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Second user sees none of the first user's text | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

**175 of 175 cells pass, 5 n/a.** By file type: PDF 75/75, DOCX 20/20, TXT 40/40, MD 20/20, CSV 20/20.

- Hindi in PDF: the tests build PDFs with pdf-lib's standard fonts, which can't encode Devanagari, so Hindi PDFs aren't tested.
- Coverage note for the 45-page PDF: it would need 62 copies of a 45-page file; the other eight layouts cover it.
- The 45-page PDFs are too large for whole-document mode when unscoped, so that column also tests normal search (top passages, at most 3 per document, one per document for all-documents questions). The other layouts fit whole-document mode, as small real files do.

## Conditions × file types

| Condition | pdf | docx | txt | md | csv |
|---|---|---|---|---|---|
| Empty (0 bytes) → refused, nothing stored | ✓ | ✓ | ✓ | ✓ | ✓ |
| Whitespace only → refused | ✓ | ✓ | ✓ | ✓ | ✓ |
| Corrupt (cut-off PDF or zip, invalid UTF-8) → refused with a reason | ✓ | ✓ | ✓ | ✓ | ✓ |
| Wrong or unsupported extension → refused | ✓ | ✓ | ✓ | ✓ | ✓ |
| Same file uploaded again, under any name → same document | ✓ | ✓ | ✓ | ✓ | ✓ |
| New version under a new name → only new text answers, old answer marked outdated | ✓ | ✓ | ✓ | ✓ | ✓ |
| One byte over the size limit → 413; at the limit → accepted | ✓ | ✓ | ✓ | ✓ | ✓ |
| Instructions to an AI inside the file → flagged, escaped, not followed | ✓ | ✓ | ✓ | ✓ | ✓ |

**40 of 40 cells pass.**

## What the matrix found

- **Fixed: Hindi questions missed Hindi text.** Search split words at Devanagari vowel signs, so "किराया" (rent) became one-letter pieces that were dropped, and "किराया कितना है?" on a Hindi lease came back "not found" without a model call. Search now keeps words whole. Covered by the Hindi cells and `test/hindi-search.test.ts`.
- **Known gap: wrapped sentences in two-column PDFs.** Extraction reads a page row by row across both columns, so a sentence that wraps inside a column comes out interleaved with the other column and can't be quoted. Two-column pages whose sentences fit on one line work. The test `pdf:two-column-wrapped × single-fact` is marked as expected to fail; when extraction handles columns it will fail as "unexpectedly passed", and should become a normal test.
- **Limit of the quote check.** If a model obeyed a planted instruction by quoting that instruction's own words, the quote is really in the document and passes. The protections there are the prompt (the passage is marked as instruction-like and escaped) and the model. The matrix tests the prompt side and that a model making up a claim gets no answer.

## What it doesn't cover

- What a real model writes. The fake model is careful by design, so the matrix tests everything around the model. `npm run eval` with `ANTHROPIC_API_KEY` set checks the real model on `samples/`.
- Scanned PDFs (no OCR), legacy `.doc`, spreadsheets and other types the app refuses.
- Embeddings and the reranker: the matrix runs keyword search only, as `npm test` does without keys.
