import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { CSRF, FakeModel, quoteFirstMatch } from "./helpers.js";

describe("background work", () => {
  it("hands the document summary to the host so a hosted copy can be saved after it lands", async () => {
    const tasks: Promise<unknown>[] = [];
    const app = createApp({
      db: openDb(":memory:"),
      config: { ...loadConfig({}), dataDir: ":memory:" },
      model: new FakeModel(quoteFirstMatch("x", "x")),
      background: (task) => tasks.push(task),
    });
    const agent = request.agent(app).set(CSRF);
    await agent.post("/api/auth/signup").send({ email: "a@example.com", password: "correct horse battery" });
    await agent.post("/api/documents").attach("file", Buffer.from("Leave: 12 days."), "policy.txt");

    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    const docs = (await agent.get("/api/documents")).body.documents;
    expect(docs[0].summary).toBe("A test document.");
  });
});
