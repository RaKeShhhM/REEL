import assert from "node:assert/strict";
import test from "node:test";
import { buildChatHistory, loadRecentChatHistory } from "../src/utils/chatHistory.js";
import { limits } from "../src/config/resourceLimits.js";

test("chat history is bounded, normalized and chronologically ordered", async () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    question: `  Question ${index}  `,
    answer: `  Answer ${index}  `,
    sequence: index,
  }));
  const model = {
    find(filter) {
      assert.deepEqual(filter, { job: "job-id", user: "user-id" });
      return {
        sort(spec) { assert.deepEqual(spec, { sequence: -1, _id: -1 }); return this; },
        limit(value) { assert.equal(value, limits.chatHistoryTurns); return this; },
        select(fields) { assert.equal(fields, "question answer sequence"); return this; },
        lean: async () => rows.slice(-limits.chatHistoryTurns).reverse(),
      };
    },
  };
  const history = await loadRecentChatHistory(model, "job-id", "user-id");
  assert.equal(history.length, limits.chatHistoryTurns);
  assert.deepEqual(history[0], { question: "Question 6", answer: "Answer 6" });
  assert.deepEqual(history.at(-1), { question: "Question 11", answer: "Answer 11" });

  const long = buildChatHistory([{ question: "q", answer: "x".repeat(30000) }]);
  assert.equal(long[0].answer.length, limits.chatHistoryAnswerChars);
  assert.deepEqual(buildChatHistory([{ question: "   ", answer: "ok" }]), []);
});
