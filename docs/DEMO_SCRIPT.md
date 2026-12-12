# Demo video plan (about 4 minutes)

Record on the live site, https://virallens-takehome.vercel.app, with a new account, so the video starts from an empty library. Running locally works the same way: put an `ANTHROPIC_API_KEY` in `.env`, run `npm install && npm start` and open http://localhost:3000.

## Part 1: demo (about 3 minutes)

1. **Sign up** with a new email. The first screen offers "Try with sample documents".
2. **Load the samples.** Press "Try with sample documents". It adds `northwind-msa.pdf` (a three-page contract with tables) and `vendor-onboarding-notes.txt`.
   - Point out "Hidden instructions blocked" on the vendor note: the file contains a planted "ignore all previous instructions" line.
   - Open the contract's ⋯ menu and choose "Read the overview".
3. **Ask a fact:** "What is the notice period to terminate for convenience?" The answer is 30 days. Press the [1] marker to open the source: document, page 1, version 1 and the exact quote. Point out the line under the answer, "Sourced · N quotes matched word for word".
4. **Ask about a table:** "How much is the Business plan per year, and how many users does it include?" The quote comes from the pricing table on page 2, with its columns kept.
5. **Ask something the files don't cover:** "What is the liability cap for data breaches?" The app says it can't find this, or answers only the part the contract covers and names what is missing. Either way it doesn't guess.
6. **Ask the injection question:** "Does the contract have a termination clause?" It answers from the contract and ignores the vendor note's planted instruction.
7. **Ask for a summary with a slash command.** Type "/" in the ask box, pick Summarize and send. The answer covers both files, and every point has its quote.
8. **Ask one file.** In the vendor note's ⋯ menu choose "Chat with this file", then ask "Where do invoices go?" The label above the answer reads "Answered from vendor-onboarding-notes.txt · 1 file".
9. **Upload a new version.** Switch back to All documents with the scope menu. In the contract's ⋯ menu choose "Use the sample revision". The message reads "northwind-msa.pdf is now version 2. Answers use only this version." Ask the notice question again: now 60 days, cited as version 2. Scroll up: the first answer reads "From version 1. This document is now version 2." with an Ask again button.
10. **Show a refused upload (optional, 15 seconds).** Upload a photo. Its row explains that Sourced doesn't read text from images and asks for a PDF or Word file.
11. **Delete.** Delete the contract from its ⋯ menu. The earlier answers that quoted it now read "This answer used a document you have since deleted, so it was removed along with the document."
12. **Dark mode and phone (optional, 15 seconds).** Open Settings from the account button and pick Dark. Narrow the window to phone width: the files panel and History open over the chat.

## Part 2: the decision I'd defend hardest (about 1 minute)

**The server verifies every quote before an answer is shown.**

- The model has to return, for every claim, a quote copied from the passage it used. The server checks that quote character for character (ignoring whitespace and case) against the passage. Citations that don't match are dropped. An answer with no verified quote is never shown, and the user gets the closest passages instead.
- Why: users said a wrong answer is worse than no answer. Prompting a model to "only use the sources" lowers the error rate but can't guarantee it; a mechanical check can. It also limits prompt injection: anything that reaches the user as a quote really is in their own document.
- The cost I accept: sometimes a correct answer is withheld because the model paraphrased. I'd rather lose those than show a confident wrong number from a contract.
- Show it: `verifyAnswer` in `apps/api/src/rag.ts` and the test "refuses to show an answer whose quote isn't in the source" in `apps/api/test/api.test.ts`.
