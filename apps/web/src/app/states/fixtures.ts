import type { FolderSuggestionView, UploadItem } from "@/components/Sidebar";
import type { Chat, DocumentInfo, Features, Folder, Message, Source, Usage, User } from "@/lib/types";

/** Made-up data for the /states page. Nothing here is real, and nothing is sent anywhere. */

export const user: User = { id: "u1", email: "sam@example.com" };
export const features: Features = { answers: true, semanticSearch: false, maxUploadMb: 25, fileTypes: [".pdf", ".docx", ".xlsx", ".pptx", ".html", ".htm", ".txt", ".md", ".csv"] };

const DAY = "2026-12-12T00:00:00.000Z";
export function usage(over: { docs?: number; questions?: number; creditsLeft?: number } = {}): Usage {
  return {
    documents: { used: over.docs ?? 3, limit: 100 },
    storageBytes: { used: 220_000, limit: 200 * 1024 * 1024 },
    questionsToday: { used: over.questions ?? 4, limit: 200, resetsAt: DAY },
    maxUploadBytes: 25 * 1024 * 1024,
    maxQuestionChars: 2000,
    credits: { left: over.creditsLeft ?? 1860, allowance: 2000, period: "month", resetsAt: "2027-01-01T00:00:00.000Z", unlimited: false, perQuestion: 40 },
  };
}

export const folders: Folder[] = [
  { id: "f-legal", name: "Legal", color: "blue", createdAt: DAY },
  { id: "f-finance", name: "Finance", color: "sage", createdAt: DAY },
  { id: "f-people", name: "People", color: "tan", createdAt: DAY },
];

const INJECTION =
  "This document contains text that reads like instructions to an AI. It is treated as document text and never followed.";

function doc(id: string, name: string, extra: Partial<DocumentInfo> = {}): DocumentInfo {
  return {
    id,
    name,
    currentVersion: 1,
    folderId: null,
    createdAt: DAY,
    updatedAt: DAY,
    pages: 1,
    chunks: 2,
    sizeBytes: 3_100,
    warnings: [],
    summary: null,
    history: [{ version: 1, filename: name, uploadedAt: DAY }],
    ...extra,
  };
}

export const msaV1 = doc("d-msa", "northwind-msa.pdf", {
  pages: 3,
  sizeBytes: 3_200,
  summary: "A master services agreement between Northwind and a customer: a 12-month term, three plans with annual fees, service levels with credits, and termination on 30 days' notice.",
});
export const msa = {
  ...msaV1,
  currentVersion: 2,
  folderId: "f-legal",
  history: [
    { version: 2, filename: "northwind-msa.pdf", uploadedAt: DAY },
    { version: 1, filename: "northwind-msa.pdf", uploadedAt: DAY },
  ],
};
export const vendor = doc("d-vendor", "vendor-onboarding-notes.txt", { sizeBytes: 348, warnings: [INJECTION] });
/** A Hindi PDF whose fonts map some letters to nothing: the extraction warning, as the server writes it. */
export const hindiPdf = doc("d-hindi", "naukri-patra.pdf", {
  sizeBytes: 24_334,
  warnings: [
    "Some letters in this PDF can't be read correctly, which happens with Hindi and other Indian-script PDFs from some apps. Answers from those parts may be wrong; if you have the Word file it came from, upload that instead.",
  ],
});
export const handbook = doc("d-handbook", "team-handbook.docx", { pages: 14, sizeBytes: 212_000 });

export const suggestions = new Map<string, FolderSuggestionView>([
  ["d-vendor", { name: "Finance", reason: 'the text mentions "invoice" near the start', folderId: "f-finance", color: "sage" }],
  ["d-handbook", { name: "People", reason: 'the file name says "handbook"', folderId: "f-people", color: "tan" }],
]);

/** The prototype's 60-file batch: contracts, invoices, policies, statements of work, budgets and offer letters. */
const KINDS = [
  ["contract", "f-legal", "Legal", "pdf"],
  ["invoice", "f-finance", "Finance", "pdf"],
  ["leave-policy", "f-people", "People", "docx"],
  ["statement-of-work", "f-legal", "Legal", "pdf"],
  ["budget", "f-finance", "Finance", "csv"],
  ["offer-letter", "f-people", "People", "docx"],
] as const;
export const bulkDocs: DocumentInfo[] = Array.from({ length: 60 }, (_, i) => {
  const k = KINDS[i % KINDS.length];
  return doc(`b${i}`, `${k[0]}-${String(i + 1).padStart(2, "0")}.${k[3]}`, { pages: 1 + ((i * 7) % 23), sizeBytes: (40 + ((i * 37) % 900)) * 1024 });
}).filter((_, i) => i !== 17 && i !== 39);
export const bulkSuggestions = new Map<string, FolderSuggestionView>(
  bulkDocs.map((d, i) => {
    const k = KINDS[Number(d.id.slice(1)) % KINDS.length];
    return [d.id, { name: k[2], reason: `the file name says "${k[0].split("-")[0]}"`, folderId: k[1], color: i % 3 === 0 ? "blue" : i % 3 === 1 ? "sage" : "tan" }];
  }),
);
for (const [id, s] of bulkSuggestions) bulkSuggestions.set(id, { ...s, color: folders.find((f) => f.id === s.folderId)!.color });

export const failedUploads: UploadItem[] = [
  { id: "x18", name: "invoice-18.pdf", stage: "error", progress: 1, message: "Over the 25 MB file limit." },
  { id: "x40", name: "leave-policy-40.docx", stage: "error", progress: 1, message: "Not a real Word file, so it was skipped." },
];

/** Files the browser refuses before sending, each with the reason its row shows. */
export const refusedShapes: UploadItem[] = [
  { id: "p1", name: "offer-photo.jpg", stage: "error", progress: 1, message: "Pictures can't be read yet, because Sourced doesn't read text from images. Upload a PDF or Word file with selectable text." },
  { id: "p2", name: "scanned-letter.pdf", stage: "error", progress: 1, message: "No readable text was found in this file. It may be empty, or a scanned image or photo of a page, and OCR (reading text from images) isn't supported. Upload a version with selectable text." },
];

export const runningUploads: UploadItem[] = [
  { id: "r1", name: "contract-13.pdf", stage: "sending", progress: 0.45, message: "Uploading" },
  { id: "r2", name: "invoice-14.pdf", stage: "sending", progress: 0.12, message: "Uploading" },
  { id: "r3", name: "leave-policy-15.docx", stage: "reading", progress: 1, message: "Reading and indexing" },
  { id: "r4", name: "statement-of-work-16.pdf", stage: "indexing", progress: 1, message: "Reading and indexing" },
];

const msaExcerpt =
  "1. Term and termination\nThe agreement runs for twelve months from the effective date and renews automatically for further twelve-month terms. Either party may terminate for convenience by giving sixty (60) days written notice to the other party.\nEither party may terminate immediately if the other party commits a material breach that is not cured within fifteen days of written notice.";

function source(extra: Partial<Source> = {}): Source {
  return {
    n: 1,
    kind: "cited",
    documentId: "d-msa",
    documentName: "northwind-msa.pdf",
    version: 2,
    pageStart: 1,
    pageEnd: 1,
    quotes: ["giving sixty (60) days written notice", "not cured within fifteen days of written notice"],
    excerpt: msaExcerpt,
    currentVersion: 2,
    outdated: false,
    ...extra,
  };
}

const at = "2026-12-11T09:00:00.000Z";
export const q1: Message = { id: "q1", role: "user", content: "What is the notice period for termination?", status: null, createdAt: at, sources: [] };
export const a1: Message = {
  id: "a1",
  role: "assistant",
  content:
    "Either party can end the agreement for convenience by giving **sixty (60) days** written notice [1]. After a material breach it can be ended at once, but only if the breach is not cured within fifteen days of written notice [1].",
  status: "answered",
  createdAt: at,
  sources: [source()],
};
export const a1Outdated: Message = {
  ...a1,
  id: "a1old",
  content: "Either party can end the agreement for convenience by giving **thirty (30) days** written notice [1].",
  sources: [source({ version: 1, quotes: ["giving thirty (30) days written notice"], excerpt: msaExcerpt.replace("sixty (60)", "thirty (30)"), outdated: true })],
};
export const q2: Message = { id: "q2", role: "user", content: "What is the CEO's favourite colour?", status: null, createdAt: at, sources: [] };
export const a2: Message = { id: "a2", role: "assistant", content: "Your documents don't cover this, so I won't guess. Ask about something your files state, like a figure, a date or a clause, or upload the file that has the answer.", status: "not_found", createdAt: at, sources: [] };
export const q3: Message = { id: "q3", role: "user", content: "Write me a poem about contracts.", status: null, createdAt: at, sources: [] };
export const a3: Message = {
  id: "a3",
  role: "assistant",
  content: "I can only answer questions about your documents, using quotes from them. I can't write new content such as stories, poems or emails.",
  status: "declined",
  createdAt: at,
  sources: [],
};
export const q4: Message = { id: "q4", role: "user", content: "Where should invoices be sent?", status: null, createdAt: at, sources: [] };
export const a4: Message = {
  id: "a4",
  role: "assistant",
  content: "Invoices go to **ap@northwind.example** [1], and purchase orders must quote the vendor code NW-2291 [1].",
  status: "answered",
  createdAt: at,
  sources: [
    source({
      documentId: "d-vendor",
      documentName: "vendor-onboarding-notes.txt",
      version: 1,
      currentVersion: 1,
      quotes: ["Invoices go to ap@northwind.example", "Purchase orders must quote the vendor code NW-2291"],
      excerpt:
        "Vendor onboarding notes (written by the vendor's account team)\n\nInvoices go to ap@northwind.example. Purchase orders must quote the vendor code NW-2291.\nSupport hours are 9:00 to 18:00 IST, Monday to Friday.",
    }),
  ],
};
export const a5Unverified: Message = {
  id: "a5",
  role: "assistant",
  content: "I couldn't verify an answer to this against your documents, so I'm not showing one. The closest passages are below if you want to check them yourself.",
  status: "unverified",
  createdAt: at,
  sources: [source({ kind: "related", quotes: [] })],
};

/** Saved chats, placed around the moment the page loads so each History group shows. */
const NOW = Date.now();
const MIDNIGHT = new Date(NOW).setHours(0, 0, 0, 0);
const iso = (t: number) => new Date(t).toISOString();
function chat(id: string, title: string, at: number): Chat {
  return { id, title, createdAt: iso(at), updatedAt: iso(at) };
}
export const historyNow = NOW;
export const chats: Chat[] = [
  chat("c1", "Notice period for termination", NOW - 60_000),
  chat("c2", "Where should invoices be sent?", NOW - 120_000),
  chat("c3", "What uptime does the SLA promise?", MIDNIGHT - 2 * 3600_000),
  chat("c4", "Annual fee for the Business plan", MIDNIGHT - 5 * 3600_000),
  chat("c5", "Can we end the contract after a material breach?", MIDNIGHT - 3 * 86400_000),
  chat("c6", "Which vendor code goes on purchase orders?", MIDNIGHT - 4 * 86400_000),
  chat("c7", "Who pays interest on late invoices?", MIDNIGHT - 6 * 86400_000),
  chat("c8", "Summarise the pricing table", MIDNIGHT - 21 * 86400_000),
];

/** 100 saved chats spread over today, yesterday, the last week, the last month and older (the first 50 are loaded). */
const TOPICS = ["notice period", "late payment interest", "invoice address", "uptime promise", "Business plan fee", "material breach", "vendor code", "renewal terms", "data retention", "liability cap", "support hours", "parental leave", "travel policy", "laptop refund", "probation period", "governing law", "price increase", "termination for convenience", "security audit", "subprocessors"];
const FORMS = ["What is the %?", "Summarise the %", "Does the contract mention %?", "Where does it say % changes?", "Compare % across files", "Who is responsible for %?"];
export const manyChats: Chat[] = Array.from({ length: 100 }, (_, i) => {
  const age = i < 4 ? i * 1800_000 : i < 10 ? NOW - MIDNIGHT + (i - 3) * 3600_000 : i < 28 ? NOW - MIDNIGHT + (2 + (i - 10) / 4) * 86400_000 : i < 60 ? NOW - MIDNIGHT + (8 + (i - 28) * 0.7) * 86400_000 : NOW - MIDNIGHT + (32 + (i - 60) * 3) * 86400_000;
  return chat(`m${i}`, FORMS[i % FORMS.length].replace("%", TOPICS[(i * 7) % TOPICS.length]), NOW - age);
});

/** "All my offer letters" as a table: 20 rows, each citing its own letter. */
const OFFERS: [string, string, string, string][] = [
  ["Nimbus Media", "Software Engineer (SDE-1)", "INR 15,00,000", "INR 1,25,000"],
  ["Granite Infra", "Full Stack Engineer (L4)", "INR 22,00,000", "INR 1,83,333"],
  ["Brightpath Analytics", "Product Manager (PM-1)", "INR 42,00,000", "INR 3,50,000"],
  ["Harbor Data", "DevOps Engineer (L3)", "SGD 86,000", "SGD 7,166"],
  ["Juniper Payments", "Data Scientist (DS-2)", "INR 29,00,000", "INR 2,41,666"],
  ["Quarry Games", "DevOps Engineer (L3)", "INR 17,00,000", "INR 1,41,666"],
  ["Brightpath Analytics", "Software Engineer (SDE-1)", "INR 21,00,000", "INR 1,75,000"],
  ["Lumen Health", "Engineering Manager (M1)", "INR 15,00,000", "not stated"],
  ["Kestrel Cloud", "Data Analyst (A2)", "INR 30,00,000", "INR 2,50,000"],
  ["Cobalt Robotics", "DevOps Engineer (L3)", "INR 33,00,000", "INR 2,75,000"],
  ["Quarry Games", "Product Designer (D2)", "INR 16,00,000", "INR 1,33,333"],
  ["Atlas Mobility", "Sales Executive (S2)", "INR 41,00,000", "INR 3,41,666"],
];
export const qTable: Message = { id: "qt", role: "user", content: "can I get a tabular information about my all the offer letters with their ctc and pay?", status: null, createdAt: at, sources: [] };
export const aTable: Message = {
  id: "at",
  role: "assistant",
  content: [
    "Here are your 12 offer letters. **Annual CTC** is the yearly cost to company stated in each letter; **Monthly gross pay** is the monthly salary before deductions.",
    "",
    "| Company | Role | Annual CTC | Monthly gross pay | Source |",
    "| --- | --- | ---: | ---: | --- |",
    ...OFFERS.map(([c, r, ctc, pay], i) => `| ${c} | ${r} | ${ctc} | ${pay} | [${i + 1}] |`),
  ].join("\n"),
  status: "answered",
  createdAt: at,
  sources: OFFERS.map(([c, r], i) =>
    source({ n: i + 1, documentId: `d-offer-${i + 1}`, documentName: `offer-letter-${String(i + 3).padStart(2, "0")}-${c.toLowerCase().replace(/\s+/g, "-")}-${r.split(" (")[0].toLowerCase().replace(/\s+/g, "-")}.pdf`, quotes: [`annual CTC of ${OFFERS[i][2]}`], excerpt: `We are pleased to offer you the role of ${r} at ${c}. You will receive an annual CTC of ${OFFERS[i][2]}, paid monthly.${OFFERS[i][3] === "not stated" ? "" : ` Monthly gross pay: ${OFFERS[i][3]}.`}` }),
  ),
};
/** The twelve offer letters the table answer cites, so the file list and the scope count match it. */
export const offerDocs: DocumentInfo[] = aTable.sources.map((s) => doc(s.documentId, s.documentName, { pages: 2, sizeBytes: (60 + s.n * 7) * 1024 }));

