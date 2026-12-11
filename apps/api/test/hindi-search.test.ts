import { describe, expect, it } from "vitest";
import { queryTerms } from "../src/search.js";
import { FakeModel, makeApp, quoteFirstMatch, signUp } from "./helpers.js";

/**
 * Devanagari vowel signs and viramas are combining marks, not letters. Splitting words at
 * them turned "किराया" (rent) into one-letter pieces that search then dropped, so a Hindi
 * question about a Hindi document could come back "not found" without a model call.
 */
describe("Hindi search", () => {
  it("keeps Devanagari words whole and drops Hindi question words", () => {
    expect(queryTerms("किराया कितना है?")).toEqual(["किराया"]);
    expect(queryTerms("भुगतान कब तक करना है?")).toEqual(["भुगतान"]);
    expect(queryTerms("मासिक किराया क्या है")).toEqual(["मासिक", "किराया"]);
  });

  it("answers a Hindi question about a Hindi document", async () => {
    const model = new FakeModel(quoteFirstMatch("किराया 15,000 रुपये प्रति माह है", "किराया 15,000 रुपये प्रति माह है।"));
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    await agent.post("/api/documents").attach("file", Buffer.from("किरायानामा\n\nकिराया 15,000 रुपये प्रति माह है।\nजमा राशि दो महीने का किराया है।", "utf8"), "lease.txt");
    for (const question of ["किराया कितना है?", "मासिक किराया कितना है?"]) {
      const res = await agent.post("/api/chat").send({ question });
      expect(res.body.messages[1].status, question).toBe("answered");
      expect(res.body.messages[1].content).toContain("15,000");
    }
  });

  it("still says not found when no Hindi word of the question is in the documents", async () => {
    const model = new FakeModel(quoteFirstMatch("किराया", "किराया"));
    const { app } = makeApp(model);
    const agent = await signUp(app, "a@example.com");
    await agent.post("/api/documents").attach("file", Buffer.from("किराया 15,000 रुपये प्रति माह है।", "utf8"), "lease.txt");
    const res = await agent.post("/api/chat").send({ question: "बिजली का बिल कौन देगा?" });
    expect(res.body.messages[1].status).toBe("not_found");
    expect(model.calls).toHaveLength(0);
  });
});
