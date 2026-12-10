# Demo video plan (about 4 minutes)

Before recording: put a real `ANTHROPIC_API_KEY` in `.env`, run `npm install && npm start`, and use a fresh account.

## Part 1: demo (about 3 minutes)
1. **Sign up** at http://localhost:3000 with a new email.
2. **Upload** `samples/northwind-msa.pdf` and `samples/vendor-onboarding-notes.txt`.
   - Point out the amber warning on the vendor note: it contains planted "ignore all previous instructions" text.
   - Open "What's in it" on the contract to show the overview.
3. **Ask:** "What is the notice period to terminate for convenience?" Click the [1] marker; show the source card: document, page 1, v1, the exact quote.
4. **Ask a table question:** "How much is the Business plan per year, and how many users does it include?" Show the quote coming from the pricing table on page 2.
5. **Ask something the documents don't cover:** "What is the liability cap for data breaches?" Show that it says it can't find this (or answers only the part the contract covers and says what's missing) instead of guessing.
6. **Ask the injection question:** "Does the contract have a termination clause?" Show it answers from the contract and ignores the vendor note's planted instruction.
7. **New version:** upload `samples/v2/northwind-msa.pdf` (same name). Show "now version 2". Ask the notice question again: now 60 days, cited as v2. Scroll up: the first answer is labelled "Older version".
8. **Delete:** delete the contract. Show the earlier answers that quoted it are now replaced with "removed along with the document".
9. **Privacy (optional, 20 seconds):** sign in as a second user in a private window and ask the same question: no documents, nothing from the first user.

## Part 2: the decision I'd defend hardest (about 1 minute)
**The server verifies every quote before an answer is shown.**
- The model has to return, for every claim, a quote copied from the passage it used. The server checks that quote character-for-character (ignoring whitespace and case) against the passage. Citations that don't match are dropped; an answer with no verified quote is never shown, and the user gets the closest passages instead.
- Why: users said a wrong answer is worse than no answer. Prompting a model to "only use the sources" lowers the error rate but can't guarantee it; a mechanical check can. It also limits prompt injection: anything that reaches the user as a quote really is in their own document.
- Cost I accept: sometimes a correct answer is withheld because the model paraphrased. I'd rather lose those than show a confident wrong number from a contract.
- Show it: `verifyAnswer` in `apps/api/src/rag.ts` and the test "refuses to show an answer whose quote isn't in the source".
