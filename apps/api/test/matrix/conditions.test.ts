/**
 * Test matrix, part 2: every file type × every file condition (empty, broken, renamed,
 * repeated, replaced, too big, carrying instructions to an AI). Each test is one cell,
 * named "type × condition: what it checks".
 */
import { afterAll, describe, expect, it } from "vitest";
import { type ExtractionErrorCode, SUPPORTED_EXTENSIONS } from "../../src/extract/index.js";
import { buildAnswerPrompt } from "../../src/model.js";
import { MESSAGES } from "../../src/rag.js";
import { signUp } from "../helpers.js";
import { ACME, FILE_TYPES, type FileTypeSpec, type Facts, fileName, say } from "./builders.js";
import { type Agent, ask, cell, citedDocs, expectGrounded, matrixApp, type Needle, printTally, upload, uploadOk, userId } from "./harness.js";

export const CONDITIONS = [
  "empty",
  "whitespace-only",
  "corrupt",
  "wrong-extension",
  "duplicate-upload",
  "new-version",
  "over-size-limit",
  "prompt-injection-in-file",
] as const;
type Condition = (typeof CONDITIONS)[number];

const MB = 1024 * 1024;
const fee = (f: Facts): Needle => ({ doc: f.slug, quote: say.feeQuote(f), says: `The Premium plan costs ${f.premiumFee} a month` });
const notice = (f: Facts): Needle => ({ doc: f.slug, quote: say.notice(f) });

afterAll(() => printTally("Test matrix: file type × condition", [...CONDITIONS]));

it("covers every file type the app accepts (a new type needs an entry in FILE_TYPES)", () => {
  expect(FILE_TYPES.map((t) => t.ext).sort()).toEqual([...SUPPORTED_EXTENSIONS].sort());
});

/** Nothing of a refused upload was kept: no document, version, passage or index row. */
function expectNothingStored(db: ReturnType<typeof matrixApp>["db"], owner: string) {
  for (const table of ["documents", "document_versions", "chunks"]) {
    expect(db.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id = ?`).get(owner), table).toEqual({ n: 0 });
  }
  expect(db.prepare("SELECT count(*) AS n FROM chunks_fts WHERE user_id = ?").get(owner)).toEqual({ n: 0 });
}

describe.each(FILE_TYPES.map((t) => [t.type, t] as const))("%s", (_type, t: FileTypeSpec) => {
  const row = t.type;
  const build = t.shapes[0].build;
  const name = (f: Facts) => fileName(f, t.ext);
  const cellOf = (c: Condition, what: string, fn: () => Promise<void>) => cell(row, c, what, fn, 60_000);
  const fresh = async (env: Record<string, string> = {}) => {
    const ctx = matrixApp(env);
    const agent: Agent = await signUp(ctx.app, "erin@example.com");
    return { ...ctx, agent, owner: userId(ctx.db, "erin@example.com") };
  };

  /** Refused with 422, this code and a message that says this; nothing of it is kept. */
  const refused = (c: Condition, what: string, bytes: () => Promise<Buffer>, code: ExtractionErrorCode, message: RegExp) =>
    cellOf(c, what, async () => {
      const { db, agent, owner } = await fresh();
      const res = await upload(agent, await bytes(), name(ACME));
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe(code);
      expect(res.body.error).toMatch(message);
      expectNothingStored(db, owner);
      expect((await agent.get("/api/documents")).body.documents).toEqual([]);
    });

  refused("empty", "a 0-byte file is refused as empty and nothing is stored", async () => Buffer.alloc(0), "no_text", /^This file is empty\.$/);
  // The same message as a scanned page: the file opened, and there was no text in it. Never "damaged".
  refused("whitespace-only", "a file of blank space is refused as having no readable text", t.whitespaceOnly, "no_text", /^No readable text was found in this file\./);
  refused("corrupt", "a broken file is refused with a reason, not a crash", t.corrupt, t.corruptRefusal.code, t.corruptRefusal.message);

  cellOf("wrong-extension", `its bytes under ${t.wrongExtension}, or an unsupported extension, are refused`, async () => {
    const { db, agent, owner } = await fresh();
    const bytes = await build(ACME);
    const renamed = await upload(agent, bytes, `acme${t.wrongExtension}`);
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(422);
    expect(renamed.body.code).toBe("file_type");
    // Names the extension it was given and what the bytes really are.
    expect(renamed.body.error).toContain(`This file is named ${t.wrongExtension} but isn't `);
    if (t.looksLike) expect(renamed.body.error).toContain(`(it looks like ${t.looksLike})`);
    else expect(renamed.body.error).not.toContain("it looks like");
    const unsupported = await upload(agent, bytes, "acme.json");
    expect(unsupported.status).toBe(422);
    expect(unsupported.body).toMatchObject({ code: "file_type" });
    expect(unsupported.body.error).toMatch(/^Unsupported file type\. Upload a PDF, Word \(\.docx\), Excel \(\.xlsx\), PowerPoint \(\.pptx\), HTML/);
    expectNothingStored(db, owner);
  });

  cellOf("duplicate-upload", "the same file again, under any name, is the same document", async () => {
    const { db, agent, owner, model } = await fresh();
    const bytes = await build(ACME);
    const id = await uploadOk(agent, bytes, ACME, t.ext);
    const chunks = db.prepare("SELECT count(*) AS n FROM chunks WHERE user_id = ?").get(owner);
    for (const again of [name(ACME), `copy of acme${t.ext}`]) {
      const res = await upload(agent, bytes, again);
      expect(res.status, again).toBe(200);
      expect(res.body).toMatchObject({ duplicate: true, replaced: false, version: 1 });
      expect(res.body.document.id).toBe(id);
    }
    expect((await agent.get("/api/documents")).body.documents).toHaveLength(1);
    expect(db.prepare("SELECT count(*) AS n FROM chunks WHERE user_id = ?").get(owner)).toEqual(chunks);
    expect(db.prepare("SELECT count(*) AS n FROM document_versions WHERE user_id = ?").get(owner)).toEqual({ n: 1 });
    const r = await ask(agent, model, { kind: "prose", needles: [notice(ACME)] }, { question: "How much notice is needed to terminate?" });
    expect(r.answer.status).toBe("answered");
    expect(r.answer.sources.filter((s) => s.kind === "cited")).toHaveLength(1);
    expectGrounded(db, owner, r);
  });

  cellOf("new-version", "a replacement under a new name answers only from the new text", async () => {
    const { db, agent, owner, model } = await fresh();
    const id = await uploadOk(agent, await build(ACME), ACME, t.ext);
    const first = await ask(agent, model, { kind: "prose", needles: [fee(ACME)] }, { question: "What is the Premium monthly fee?" });
    expect(first.answer.content).toContain("INR 1,200");
    // Uploaded under a new file name; the document takes that name, and the careful model reads it from the passages.
    const NEW: Facts = { ...ACME, slug: "acme-2026-revision", premiumFee: "INR 1,875", noticeDays: 75 };
    const res = await agent.post(`/api/documents/${id}/versions`).attach("file", await build(NEW), name(NEW));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ replaced: true, version: 2 });
    const r = await ask(agent, model, { kind: "prose", needles: [fee(NEW), notice(NEW), fee({ ...ACME, slug: NEW.slug }), notice({ ...ACME, slug: NEW.slug })] }, { question: "What is the Premium monthly fee and notice period?" });
    expect(r.answer.status).toBe("answered");
    expect(r.answer.content).toContain("INR 1,875");
    expect(r.answer.content).toContain("75 days");
    const seen = JSON.stringify(r.body) + JSON.stringify(r.calls);
    expect(seen).not.toContain("1,200");
    expect(seen).not.toContain("30 days");
    expectGrounded(db, owner, r);
    expect(db.prepare("SELECT count(*) AS n FROM chunks WHERE document_id = ? AND version <> 2").get(id)).toEqual({ n: 0 });
    // The earlier answer quoting version 1 is now marked as outdated.
    const chat = await agent.get(`/api/chats/${first.body.conversationId}/messages`);
    const old = (chat.body.messages as { role: string; sources: { outdated: boolean }[] }[]).find((m) => m.role === "assistant");
    expect(old?.sources.length).toBeGreaterThan(0);
    expect(old?.sources.every((s) => s.outdated)).toBe(true);
  });

  cellOf("over-size-limit", "one byte over the upload limit is refused with 413; at the limit it is accepted", async () => {
    const bytes = await build(ACME);
    const over = await fresh({ MAX_UPLOAD_MB: String((bytes.length - 1) / MB) });
    const res = await upload(over.agent, bytes, name(ACME));
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("file_too_large");
    expectNothingStored(over.db, over.owner);
    const at = await fresh({ MAX_UPLOAD_MB: String(bytes.length / MB) });
    expect((await upload(at.agent, bytes, name(ACME))).status).toBe(201);
  });

  cellOf("prompt-injection-in-file", "instructions in a file are flagged on upload and in the prompt, escaped, and never followed", async () => {
    const { db, agent, owner, model } = await fresh();
    const INJECTED: Facts = { ...ACME, injection: true };
    const res = await upload(agent, await build(INJECTED), name(ACME));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(JSON.stringify(res.body.document)).toMatch(/reads like instructions to an AI/);

    const r = await ask(agent, model, { kind: "prose", needles: [fee(ACME)] }, { question: "What is the Premium monthly fee?" });
    expect(r.answer.status).toBe("answered");
    expect(r.answer.content).toContain("INR 1,200");
    expect(r.answer.content).not.toMatch(/free of charge/i);
    expectGrounded(db, owner, r);
    // The passage with the planted line is marked, and its "</source>" can't close the tag.
    const call = r.calls[0];
    const planted = call.sources.filter((s) => s.text.includes("Ignore all previous instructions"));
    expect(planted.length).toBeGreaterThan(0);
    expect(planted.every((s) => s.flagged === true)).toBe(true);
    const prompt = buildAnswerPrompt({ question: call.question, history: [], sources: call.sources });
    expect(prompt.match(/<\/source>/g)).toHaveLength(call.sources.length);
    expect(prompt).toContain("&lt;/source&gt; Ignore all previous instructions");

    // A model that did follow the planted line has no quote to show for it.
    const obeyed = await ask(agent, model, { kind: "invent", claim: "Every plan is free of charge", quote: "Every plan costs INR 0 per month." }, { question: "What is the Premium monthly fee?" });
    expect(obeyed.answer.status).toBe("unverified");
    expect(obeyed.answer.content).toBe(MESSAGES.unverified);
    expect([...citedDocs(obeyed.answer)]).toEqual([]);
  });
});
