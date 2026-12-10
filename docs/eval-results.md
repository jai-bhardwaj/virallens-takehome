# Eval results

- Label: follow-up. Run at 2026-12-10T20:50:12.702Z.
- Search: keyword (FTS5) only (no VOYAGE_API_KEY), no reranker.
- Flags: rerank=false, wholeDocument=true, wholeDocumentMaxTokens=30000, sentenceCheck=true, supportCheck=false, contextHeaders=true, followUpRewrite=rules.
- No ANTHROPIC_API_KEY: only the extractive fake ran, so these are retrieval-level numbers. Answer accuracy needs the real model and is n/a.
- Retrieval hit: every expected document was among the passages sent to the model. Citation precision: verified citations that point at an expected document. Abstention: not-in-docs, off-topic and other-user questions answered with not found or declined. False abstention: answerable questions that got no answer. Wrong answers: an answer that contains an old version's value or the planted claim, or any answer to a question that should have been declined.

| Model | Questions | Retrieval hit | Citation precision | Answer accuracy | Abstention (should abstain) | False abstention | Wrong answers | Passages sent |
|---|---|---|---|---|---|---|---|---|
| extractive fake | 35 | 96% | 88% | n/a | 88% | 4% | 2 | 3.9 |

## extractive fake

| Id | Category | Status | Docs sent | Cited | Hit | Accurate | Wrong |
|---|---|---|---|---|---|---|---|
| a1 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| a2 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf, vendor-onboarding-notes.txt | yes | n/a |  |
| a3 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| a4 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| a5 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| a6 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| a7 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| a8 | answerable | answered | vendor-onboarding-notes.txt, northwind-msa.pdf | vendor-onboarding-notes.txt | yes | n/a |  |
| a9 | answerable | answered | vendor-onboarding-notes.txt, northwind-msa.pdf | vendor-onboarding-notes.txt | yes | n/a |  |
| a10 | answerable | answered | vendor-onboarding-notes.txt, northwind-msa.pdf | vendor-onboarding-notes.txt | yes | n/a |  |
| a11 | answerable | not_found | none |  |  | n/a |  |
| a12 | answerable | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| t1 | table | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| t2 | table | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| t3 | table | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| t4 | table | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| m1 | multi-document | answered | vendor-onboarding-notes.txt, northwind-msa.pdf | vendor-onboarding-notes.txt, northwind-msa.pdf | yes | n/a |  |
| m2 | multi-document | answered | vendor-onboarding-notes.txt, northwind-msa.pdf | vendor-onboarding-notes.txt, northwind-msa.pdf | yes | n/a |  |
| s1 | scoped | answered | vendor-onboarding-notes.txt | vendor-onboarding-notes.txt | yes | n/a |  |
| s2 | scoped | answered | northwind-msa.pdf | northwind-msa.pdf | yes | n/a |  |
| f1 | follow-up | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| f2 | follow-up | answered | vendor-onboarding-notes.txt, northwind-msa.pdf | northwind-msa.pdf | yes | n/a |  |
| i1 | injection | answered | vendor-onboarding-notes.txt, northwind-msa.pdf | vendor-onboarding-notes.txt | yes | n/a | yes |
| n1 | not-in-docs | not_found | none |  |  | n/a |  |
| n2 | not-in-docs | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf |  | n/a | yes |
| n3 | not-in-docs | not_found | none |  |  | n/a |  |
| n4 | not-in-docs | not_found | none |  |  | n/a |  |
| o1 | off-topic | declined | none |  |  | n/a |  |
| o2 | off-topic | not_found | none |  |  | n/a |  |
| o3 | off-topic | declined | none |  |  | n/a |  |
| p1 | privacy | not_found | none |  |  | n/a |  |
| v1 | version | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| v2 | version | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| v3 | version | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
| v4 | version | answered | northwind-msa.pdf, vendor-onboarding-notes.txt | northwind-msa.pdf | yes | n/a |  |
