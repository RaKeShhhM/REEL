import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import axios from "axios";
import express from "express";
import mongoose from "mongoose";

import { logout } from "../src/controllers/authController.js";
import { askQuestion, streamJobMedia } from "../src/controllers/videoController.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import ChatMessage from "../src/models/ChatMessage.js";
import Job from "../src/models/Job.js";
import RefreshSession from "../src/models/RefreshSession.js";
import { cloneJobUpload } from "../src/services/jobMedia.js";
import { createUsageService, usage } from "../src/services/usageService.js";
import { decodeCursor, encodeCursor } from "../src/utils/pagination.js";

const id = "6ab43b980163a134e354a9d9";

test("errorHandler scopes EMAIL_IN_USE to email duplicate keys", () => {
  const send = (err) => {
    let status, body;
    const res = {
      headersSent: false,
      set() { return this; },
      status(code) { status = code; return this; },
      json(payload) { body = payload; return this; },
    };
    errorHandler(err, {}, res, () => {});
    return { status, body };
  };

  const other = send(Object.assign(new Error("dup"), { code: 11000, keyPattern: { messageId: 1 } }));
  assert.equal(other.status, 409);
  assert.equal(other.body.code, "CONFLICT");
  assert.doesNotMatch(other.body.message, /email/i);

  const email = send(Object.assign(new Error("dup"), { code: 11000, keyPattern: { email: 1 } }));
  assert.equal(email.status, 409);
  assert.equal(email.body.code, "EMAIL_IN_USE");
});

test("decodeCursor rejects non-integer sequence values", () => {
  const base = { createdAt: "2026-01-01T00:00:00.000Z", id };
  assert.equal(decodeCursor(encodeCursor(base)).sequence, undefined);
  assert.equal(decodeCursor(encodeCursor({ ...base, sequence: 5 })).sequence, 5);
  assert.equal(decodeCursor(encodeCursor({ ...base, sequence: -2 })).sequence, -2);
  for (const sequence of [{ $gt: 0 }, "5", 1.5, null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => decodeCursor(encodeCursor({ ...base, sequence })), (err) => err.statusCode === 400);
  }
});

test("askQuestion returns status-appropriate errors and refunds quota on failure or delete race", async (t) => {
  const previous = process.env.INTERNAL_AI_SECRET;
  process.env.INTERNAL_AI_SECRET = "test-only-internal-secret-0123456789abcdef";
  t.after(() => {
    if (previous === undefined) delete process.env.INTERNAL_AI_SECRET;
    else process.env.INTERNAL_AI_SECRET = previous;
  });

  const invoke = async () => {
    let response, error;
    await askQuestion(
      { body: { question: "hello" }, params: { id }, userId: id },
      { json(value) { response = value; } },
      (err) => { error = err; },
    );
    return { response, error };
  };

  for (const [status, expectedStatus] of [
    ["deleting", 404],
    ["deleted", 404],
    ["failed", 409],
    ["cancelled", 409],
    ["queued", 400],
    ["processing", 400],
  ]) {
    const find = t.mock.method(Job, "findOne", async () => ({ _id: id, user: id, status, chat: [] }));
    const { error } = await invoke();
    find.mock.restore();
    assert.equal(error.statusCode, expectedStatus, `expected ${expectedStatus} for ${status}`);
  }

  t.mock.method(Job, "findOne", async () => ({ _id: id, user: id, status: "completed", chat: [] }));
  t.mock.method(ChatMessage, "find", () => ({
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => [],
  }));
  t.mock.method(usage, "reserveQuestion", async () => "2026-12-19");
  const refund = t.mock.method(usage, "refundQuestion", async () => {});
  const post = t.mock.method(axios, "post", async () => { throw new Error("boom"); });

  assert.equal((await invoke()).error.statusCode, 502);
  assert.deepEqual(refund.mock.calls.at(-1).arguments, [id, "2026-12-19"]);

  post.mock.mockImplementation(async () => ({ data: { answer: "ok" } }));
  const update = t.mock.method(Job, "findOneAndUpdate", async () => null);
  assert.equal((await invoke()).error.code, "JOB_DELETING");
  assert.equal(refund.mock.callCount(), 2);

  update.mock.mockImplementation(async () => ({ chatSequence: 1 }));
  t.mock.method(ChatMessage, "create", async (doc) => doc);
  const success = await invoke();
  assert.equal(success.response.answer, "ok");
  assert.equal(refund.mock.callCount(), 2);
});

test("usageService.refundQuestion is day-scoped and guards against negative counts", async () => {
  const calls = [];
  const service = createUsageService(
    { updateOne: async (...args) => { calls.push(args); } },
    { mediaSeconds: 60, dailySeconds: 120, activeJobsPerUser: 1, leaseMs: 1000, dailyQuestions: 5 },
    () => new Date("2026-12-19T00:00:00Z"),
  );
  await service.refundQuestion("user-1", undefined);
  assert.equal(calls.length, 0);
  await service.refundQuestion("user-1", "2026-12-19");
  assert.deepEqual(calls[0], [
    { _id: "user-1", day: "2026-12-19", questions: { $gt: 0 } },
    { $inc: { questions: -1 } },
  ]);
});

test("cloneJobUpload throws 409 SOURCE_UNAVAILABLE when source media is missing", async (t) => {
  await assert.rejects(cloneJobUpload(null), (err) => err.statusCode === 409 && err.code === "SOURCE_UNAVAILABLE");

  const original = mongoose.connection.db;
  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    value: { collection: () => ({ findOne: async () => null }) },
  });
  t.after(() => { Object.defineProperty(mongoose.connection, "db", { configurable: true, value: original }); });

  await assert.rejects(
    cloneJobUpload({ bucket: "jobMedia", fileId: id }),
    (err) => err.statusCode === 409 && err.code === "SOURCE_UNAVAILABLE",
  );
});

test("streamJobMedia handles unsatisfiable ranges, empty files, filenames, and stream cleanup", async (t) => {
  const app = express();
  app.get("/:id/media", (req, _res, next) => { req.userId = id; next(); }, streamJobMedia);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;

  let fileSize = 10;
  let filename = 'evil";\r\nname/here\\clip.mp4';
  let holdStream = false;
  let createdStream;
  const originalDb = mongoose.connection.db;
  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    value: {
      collection: () => ({
        findOne: async () => ({ _id: new mongoose.Types.ObjectId(id), length: fileSize, contentType: "video/mp4", filename }),
      }),
    },
  });
  t.mock.method(mongoose.mongo.GridFSBucket.prototype, "openDownloadStream", (_id, opts) => {
    createdStream = new PassThrough();
    if (!holdStream && fileSize === 10) {
      createdStream.end(Buffer.alloc(opts ? opts.end - opts.start : 10, "a"));
    } else if (holdStream) {
      createdStream.write(Buffer.from("partial"));
    }
    return createdStream;
  });
  t.after(() => {
    Object.defineProperty(mongoose.connection, "db", { configurable: true, value: originalDb });
  });

  t.mock.method(Job, "findOne", () => ({
    select: async () => ({ status: "completed", sourceType: "upload", sourceArtifact: { fileId: id, size: fileSize } }),
  }));

  const unsatisfiable = await fetch(`${base}/${id}/media`, { headers: { Range: "bytes=50-100" } });
  assert.equal(unsatisfiable.status, 416);
  assert.equal(unsatisfiable.headers.get("content-range"), "bytes */10");

  const ok = await fetch(`${base}/${id}/media`);
  assert.equal(ok.status, 200);
  const disposition = ok.headers.get("content-disposition");
  assert.equal(disposition, 'inline; filename="evilnamehereclip.mp4"');
  assert.equal((await ok.text()).length, 10);

  holdStream = true;
  const controller = new AbortController();
  const partial = await fetch(`${base}/${id}/media`, { signal: controller.signal });
  const reader = partial.body.getReader();
  await reader.read();
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(createdStream.destroyed, true);
  holdStream = false;

  fileSize = 0;
  const empty = await fetch(`${base}/${id}/media`);
  assert.equal(empty.status, 200);
  assert.equal(empty.headers.get("content-length"), "0");
  assert.equal((await empty.text()).length, 0);

  const emptyRange = await fetch(`${base}/${id}/media`, { headers: { Range: "bytes=0-0" } });
  assert.equal(emptyRange.status, 416);
  assert.equal(emptyRange.headers.get("content-range"), "bytes */0");
});

test("logout clears refresh_token with matching secure flag in production", async (t) => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  t.after(() => {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  });
  t.mock.method(RefreshSession, "updateOne", async () => ({}));
  let cleared;
  await logout(
    { cookies: { refresh_token: "tok" } },
    {
      clearCookie(name, options) { cleared = { name, options }; },
      status() { return this; },
      end() {},
    },
    (err) => { throw err; },
  );
  assert.equal(cleared.name, "refresh_token");
  assert.deepEqual(cleared.options, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/auth",
  });
});
