import { ApiError } from "./ApiError.js";
import { limits } from "../config/resourceLimits.js";
import { validateVideoSource } from "./videoSource.js";

function invalid(message) { throw new ApiError(400, message, "INVALID_REQUEST"); }
function object(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Request must be an object.");
  if (Object.keys(value).some(key => !keys.includes(key))) invalid("Request contains unsupported fields.");
  return value;
}
function string(value, field, max, min = 1, trim = true) {
  if (typeof value !== "string" || value.length > max) invalid(`${field} must be a string of ${min}-${max} characters.`);
  const result = trim ? value.trim() : value;
  if (result.length < min) invalid(`${field} must be a string of ${min}-${max} characters.`);
  return result;
}
export function jobId(value) {
  if (typeof value !== "string" || !/^[a-fA-F0-9]{24}$/.test(value)) invalid("Invalid job ID.");
  return value.toLowerCase();
}
export function authInput(body, registration = false) {
  object(body, registration ? ["name", "email", "password"] : ["email", "password"]);
  const email = string(body.email, "email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) invalid("Provide a valid email address.");
  const password = string(body.password, "password", 72, registration ? 6 : 1, false);
  if (Buffer.byteLength(password, "utf8") > 72) invalid("Password must not exceed 72 UTF-8 bytes.");
  return { email, password, ...(registration ? { name: string(body.name, "name", 100) } : {}) };
}
function newPassword(value, field = "password") {
  const password = string(value, field, 72, 6, false);
  if (Buffer.byteLength(password, "utf8") > 72) invalid("Password must not exceed 72 UTF-8 bytes.");
  return password;
}
export function forgotPasswordInput(body) {
  object(body, ["email"]);
  const email = string(body.email, "email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) invalid("Provide a valid email address.");
  return { email };
}
export function resetPasswordInput(body) {
  object(body, ["token", "password"]);
  const token = string(body.token, "token", 256, 16, true);
  return { token, password: newPassword(body.password) };
}
export function changePasswordInput(body) {
  object(body, ["currentPassword", "newPassword"]);
  const currentPassword = string(body.currentPassword, "currentPassword", 72, 1, false);
  if (Buffer.byteLength(currentPassword, "utf8") > 72) invalid("Password must not exceed 72 UTF-8 bytes.");
  return { currentPassword, newPassword: newPassword(body.newPassword, "newPassword") };
}
export function sourceInput(body, file) {
  object(body, ["youtubeUrl", "language"]);
  const language = body.language === undefined ? "english" : body.language;
  if (!["english", "hinglish"].includes(language)) invalid("Unsupported language.");
  return { ...validateVideoSource(body, file), language };
}
export function questionInput(body) {
  object(body, ["question"]);
  return string(body.question, "question", limits.questionChars);
}
const stages = ["downloading_audio", "transcribing", "transcript_ready", "generating_title", "summarizing", "summary_ready", "extracting_insights", "insights_ready", "indexing_transcript"];
const textLimits = { title: 300, transcript: 1000000, summary: 100000, action_items: 100000, key_decisions: 100000, open_questions: 100000, error: 2000 };
function insightItems(value, kind) {
  if (!Array.isArray(value) || value.length > 20) invalid("Invalid structured insights.");
  return value.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) invalid("Invalid structured insights.");
    const allowed = kind === "action" ? ["text", "owner", "deadline", "evidenceSegmentIds"] : ["text", "evidenceSegmentIds"];
    if (Object.keys(item).some(key => !allowed.includes(key))) invalid("Invalid structured insights.");
    const text = string(item.text, "insight.text", 400, 1, true);
    const evidence = Array.isArray(item.evidenceSegmentIds) ? item.evidenceSegmentIds : [];
    if (evidence.length > 5 || evidence.some(id => typeof id !== "string" || !id || id.length > 120)) invalid("Invalid structured insights.");
    const base = { text, evidenceSegmentIds: evidence };
    if (kind !== "action") return base;
    const owner = item.owner === null || item.owner === undefined ? null : string(item.owner, "insight.owner", 120, 1, true);
    const deadline = item.deadline === null || item.deadline === undefined ? null : string(item.deadline, "insight.deadline", 120, 1, true);
    return { ...base, owner, deadline };
  });
}
export function progressInput(body) {
  object(body, ["job_id", "status", "stage", "percent", "data"]);
  const id = jobId(body.job_id);
  if (!["processing", "completed", "failed"].includes(body.status)) invalid("Invalid progress status.");
  const validStage = body.status === "processing" ? stages.includes(body.stage) : body.stage === (body.status === "failed" ? "error" : "completed");
  if (!validStage) invalid("Invalid progress stage for status.");
  if (!Number.isInteger(body.percent) || body.percent < 0 || body.percent > 100 || (body.status === "completed" && body.percent !== 100)) invalid("Invalid progress percentage.");
  const data = object(body.data === undefined ? {} : body.data, [...Object.keys(textLimits), "duration_seconds", "action_items_structured", "key_decisions_structured", "open_questions_structured"]);
  for (const [key, max] of Object.entries(textLimits)) if (Object.hasOwn(data, key)) string(data[key], key, max, 0, false);
  if (Object.hasOwn(data, "action_items_structured")) data.action_items_structured = insightItems(data.action_items_structured, "action");
  if (Object.hasOwn(data, "key_decisions_structured")) data.key_decisions_structured = insightItems(data.key_decisions_structured, "decision");
  if (Object.hasOwn(data, "open_questions_structured")) data.open_questions_structured = insightItems(data.open_questions_structured, "question");
  if (Object.hasOwn(data, "duration_seconds") && (!Number.isFinite(data.duration_seconds) || data.duration_seconds <= 0 || data.duration_seconds > limits.mediaSeconds)) invalid("Invalid media duration.");
  return { ...body, job_id: id, data };
}
export function aiResponse(data, expectedJobId) {
  try {
    if (expectedJobId) {
      object(data, ["status", "job_id"]);
      if (data.status !== "accepted" || data.job_id !== expectedJobId) invalid("Invalid acceptance.");
    } else {
      object(data, ["answer", "citations"]);
      string(data.answer, "answer", 50000);
      if (Object.hasOwn(data, "citations") && !Array.isArray(data.citations)) invalid("Invalid citations.");
    }
  } catch { throw new ApiError(502, "AI service returned an invalid response.", "AI_INVALID_RESPONSE"); }
  return data;
}

// R3 callbacks reference the authoritative MongoDB snapshot, never carry results.
export function callbackInput(body) {
  object(body, ["job_id", "attempt_id", "sequence"]);
  const id = jobId(body.job_id);
  if (typeof body.attempt_id !== "string" || !/^[a-f0-9]{32}$/.test(body.attempt_id)) invalid("Invalid callback attempt ID.");
  if (!Number.isSafeInteger(body.sequence) || body.sequence < 1) invalid("Invalid callback sequence.");
  return { ...body, job_id: id };
}
