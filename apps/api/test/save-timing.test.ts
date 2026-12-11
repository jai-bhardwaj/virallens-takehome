import express from "express";
import type { ServerResponse } from "node:http";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { saveTiming } from "../src/lib/persist.js";
import { CSRF, makeApp, PASSWORD } from "./helpers.js";

/** Runs one request through the app and reports when the hosted demo would save the database for it. */
async function timingOf(send: (r: request.Agent) => Promise<request.Response>) {
  const { app } = makeApp();
  let timing: ReturnType<typeof saveTiming> | undefined;
  const outer = express();
  outer.use((_req, res, next) => {
    res.on("finish", () => (timing = saveTiming(res as unknown as ServerResponse, "POST")));
    next();
  });
  outer.use(app);
  const agent = request.agent(outer).set(CSRF);
  await agent.post("/api/auth/signup").send({ email: "a@example.com", password: PASSWORD });
  timing = undefined;
  await send(agent);
  return timing;
}

describe("when the hosted demo saves the database", () => {
  it("answers sign-out at once and saves after the reply, so Sign out feels instant", async () => {
    expect(await timingOf((a) => a.post("/api/auth/logout"))).toBe("after-reply");
  });

  it("still saves other writes before replying, so the next request sees them", async () => {
    expect(await timingOf((a) => a.post("/api/folders").send({ name: "Legal" }))).toBe("before-reply");
  });

  it("does not save reads", async () => {
    const res = { statusCode: 200 } as ServerResponse;
    expect(saveTiming(res, "GET")).toBe("none");
  });
});
