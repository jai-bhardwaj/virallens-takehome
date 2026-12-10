import request from "supertest";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/rag.js";
import { FakeModel, makeApp, signUp, SlowEmbedder } from "./helpers.js";

const txt = (s: string) => Buffer.from(s, "utf8");

describe("pre-landing review regressions", () => {
  it("two uploads of the same file name at once become v1 and v2, not a server error", async () => {
    const { app } = makeApp(undefined, new SlowEmbedder());
    const agent = await signUp(app, "a@example.com");
    const [a, b] = await Promise.all([
      agent.post("/api/documents").attach("file", txt("Leave: 12 days."), "policy.txt"),
      agent.post("/api/documents").attach("file", txt("Leave: 15 days."), "policy.txt"),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const docs = (await agent.get("/api/documents")).body.documents;
    expect(docs).toHaveLength(1);
    expect(docs[0].currentVersion).toBe(2);
  });

  it("a new version uploaded while the document is being deleted doesn't fail with a server error", async () => {
    const { app } = makeApp(undefined, new SlowEmbedder());
    const agent = await signUp(app, "a@example.com");
    const up = await agent.post("/api/documents").attach("file", txt("v1 text"), "notes.txt");
    const id = up.body.document.id;
    const [upload, del] = await Promise.all([
      agent.post(`/api/documents/${id}/versions`).attach("file", txt("v2 text"), "notes.txt"),
      agent.delete(`/api/documents/${id}`),
    ]);
    expect(del.status).toBe(200);
    expect([200, 404]).toContain(upload.status);
  });

  it("two sign-ups with the same email at once give one account and a 409, not a 500", async () => {
    const { app } = makeApp();
    const body = { email: "same@example.com", password: "correct horse battery" };
    const results = await Promise.all([request(app).post("/api/auth/signup").send(body), request(app).post("/api/auth/signup").send(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it("a malformed model answer is treated as unverified, not stored with a bogus status", async () => {
    const model = new FakeModel(
      ({ sources }) =>
        ({ status: "definitely", answer: `Yes [${sources[0].label}]`, citations: [{ source: sources[0].label, quote: "Office hours" }] }) as never,
    );
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    await agent.post("/api/documents").attach("file", txt("Office hours are 9 to 5."), "hours.txt");
    const answer = (await agent.post("/api/chat").send({ question: "office hours" })).body.messages[1];
    expect(answer.status).toBe("unverified");
    expect(answer.content).toBe(MESSAGES.unverified);
  });
});
