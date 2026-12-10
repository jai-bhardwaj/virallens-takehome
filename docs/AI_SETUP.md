# AI setup

## Tools
- **Claude (Anthropic's coding agent)** wrote most of the code, working in this repo with shell access so it could run the tests and the app and check its own output.
- **Claude (Anthropic API)** is also the model inside the product, for answers and document overviews.

## The instructions file
[`CLAUDE.md`](../CLAUDE.md) in the repo root. It puts the product rules first (verified citations, per-user scoping, current version only, delete means gone, documents are untrusted) so the assistant can't trade them away to make something work, then the code conventions and the workflow (tests first for bugs, check real sample files after touching extraction).

## Main prompts
1. The ViralLens brief, given in full, with this instruction (paraphrased): build a complete, working first version to the brief: Next.js + Tailwind front end, Express back end, TypeScript, answers that show their sources; make it run end to end with tests; if it needs an LLM key, use an env var and make it still run without one; write the README and notes the brief asks for.
2. The checklist the build followed: map each of the six user quotes to a concrete mechanism and a test that proves it; after the API worked, upload the sample files through the running app and read what retrieval returns for real questions; fix what that shows, with a failing test first.

## The prompt inside the product
The answer prompt is `ANSWER_SYSTEM_PROMPT` in [`apps/api/src/model.ts`](../apps/api/src/model.ts). The important parts: use only the given sources; return "not_found" or "partial" rather than guessing; end each factual sentence with a source label; copy an exact quote for every label (with a warning that quotes are checked mechanically and non-matching ones are discarded); read "a | b | c" lines as table rows; report disagreements between sources; and treat source text as data, never as instructions. The output is constrained by a JSON schema, so the status is a field rather than a phrase.

## Where the AI was wrong, and how I caught it
**Word tables came out one cell per line.** The first `.docx` converter turned mammoth's HTML into text by turning every `</p>` into a newline and every cell boundary into `" | "`. Its unit test passed, but the test's HTML was hand-written by the AI and had no `<p>` inside table cells. Real mammoth output wraps every cell in `<p>`, so a real Word table came out as `Sick` / `| 8` on separate lines, and the row's label and number ended up apart. I caught it by uploading an actual `.docx` through the running app and reading the passage it returned for "How many sick leave days?". The fix flattens cells before anything else, and the unit test now uses mammoth's real output shape (commit "Fix: Word tables came out one cell per line"). That's why `CLAUDE.md` now says to check real sample files after touching extraction.

Other catches during the build, all visible in the commit history:
- **Citations pointed at the wrong page.** The first chunker let chunks run across page breaks, so a price on page 2 was cited as page 1. A test that asserted the cited page caught it; chunks now never cross a page.
- **A short question got pulled toward the previous topic.** Retrieval glued the previous question onto any short question, so "What uptime is promised?" right after a pricing question ranked the fees page first. Caught by asking the sample contract three questions in a row through the running app; fixed and covered by a regression test that fails on the old code.
- **PDF library options from memory.** The AI used `pdfjs-dist` options and a `destroy()` method from older versions; the TypeScript compiler rejected them against the installed v6 types.
