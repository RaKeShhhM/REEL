import { limits } from "../config/resourceLimits.js";

export function buildChatHistory(messages, maxTurns = limits.chatHistoryTurns) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((message) => message && typeof message === "object")
    .slice(-maxTurns)
    .map((message) => ({
      question: String(message.question ?? "").replace(/\s+/g, " ").trim().slice(0, limits.questionChars),
      answer: String(message.answer ?? "").replace(/\s+/g, " ").trim().slice(0, limits.chatHistoryAnswerChars),
    }))
    .filter((turn) => turn.question && turn.answer);
}

export async function loadRecentChatHistory(ChatMessage, jobId, userId) {
  const rows = await ChatMessage.find({ job: jobId, user: userId })
    .sort({ sequence: -1, _id: -1 })
    .limit(limits.chatHistoryTurns)
    .select("question answer sequence")
    .lean();
  return buildChatHistory(rows.reverse());
}
