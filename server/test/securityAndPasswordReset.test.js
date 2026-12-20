import assert from "node:assert/strict";
import { once } from "node:events";
import { access, mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import axios from "axios";
import bcrypt from "bcryptjs";
import express from "express";
import jwt from "jsonwebtoken";

import {
  changePassword,
  forgotPassword,
  login,
  logout,
  refresh,
  resetPassword,
  setPasswordResetMailer,
} from "../src/controllers/authController.js";
import { listChat } from "../src/controllers/videoController.js";
import { requireAuth } from "../src/middleware/auth.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { reconcileOrphanLocalUploads } from "../src/middleware/upload.js";
import Job from "../src/models/Job.js";
import PasswordResetToken from "../src/models/PasswordResetToken.js";
import RefreshSession from "../src/models/RefreshSession.js";
import User from "../src/models/User.js";
import internalRoutes from "../src/routes/internalRoutes.js";
import { askAiService } from "../src/services/aiService.js";
import { encodeCursor } from "../src/utils/pagination.js";

const VALID_SECRET = "0123456789abcdef0123456789abcdef";
const userId = "6ab43b980163a134e354a9d9";

test("refresh and logout handle non-string cookies without crashing", async () => {
  let refreshErr;
  await refresh({ cookies: { refresh_token: { nested: true } } }, {}, (err) => { refreshErr = err; });
  assert.equal(refreshErr.statusCode, 401);
  assert.equal(refreshErr.message, "Session expired");

  let cleared = false;
  let ended = false;
  await logout(
    { cookies: { refresh_token: { nested: true } } },
    { clearCookie() { cleared = true; }, status() { return this; }, end() { ended = true; } },
    (err) => { throw err; },
  );
  assert.equal(cleared, true);
  assert.equal(ended, true);
});

test("login returns INVALID_CREDENTIALS and runs bcrypt compare for missing users", async (t) => {
  const compareSpy = t.mock.method(bcrypt, "compare");
  t.mock.method(User, "findOne", async () => null);

  let errMissing;
  await login({ body: { email: "nobody@example.com", password: "wrong" } }, {}, (err) => { errMissing = err; });
  assert.equal(errMissing.statusCode, 401);
  assert.equal(errMissing.code, "INVALID_CREDENTIALS");
  assert.equal(errMissing.message, "Invalid email or password");
  assert.equal(compareSpy.mock.callCount(), 1);
});

test("forgotPassword is non-enumerating and invokes mailer without returning token", async (t) => {
  t.mock.method(User, "findOne", async ({ email }) => email === "sam@example.com" ? { _id: userId, email, name: "Sam" } : null);
  t.mock.method(PasswordResetToken, "updateMany", async () => ({}));
  t.mock.method(PasswordResetToken, "create", async () => ({}));

  let delivered;
  setPasswordResetMailer(async (payload) => { delivered = payload; });
  t.after(() => setPasswordResetMailer(null));

  const call = async (email) => {
    let body;
    await forgotPassword({ body: { email } }, { json(v) { body = v; } }, (err) => { throw err; });
    return body;
  };

  const unknownBody = await call("unknown@example.com");
  const knownBody = await call("sam@example.com");
  assert.deepEqual(unknownBody, knownBody);
  assert.equal("token" in knownBody, false);
  assert.equal("resetToken" in knownBody, false);
  assert.equal(delivered.email, "sam@example.com");
  assert.ok(delivered.token.length >= 32);
  assert.match(delivered.resetUrl, /\/reset-password\?token=/);
});

test("resetPassword validates token, updates password, revokes sessions, and clears cookie", async (t) => {
  const findToken = t.mock.method(PasswordResetToken, "findOneAndUpdate", async () => null);
  let badErr;
  await resetPassword(
    { body: { token: "a".repeat(32), password: "new-password-1" } },
    {},
    (err) => { badErr = err; },
  );
  assert.equal(badErr.statusCode, 400);
  assert.equal(badErr.code, "INVALID_RESET_TOKEN");

  findToken.mock.mockImplementation(async () => ({ _id: "tok1", user: userId }));
  t.mock.method(User, "findById", async () => ({ _id: userId }));
  t.mock.method(User, "hashPassword", async () => "hashed-new");
  const userUpdate = t.mock.method(User, "updateOne", async () => ({}));
  t.mock.method(PasswordResetToken, "updateMany", async () => ({}));
  const revoke = t.mock.method(RefreshSession, "updateMany", async () => ({}));

  let cleared = false;
  let body;
  await resetPassword(
    { body: { token: "b".repeat(32), password: "new-password-1" } },
    { clearCookie() { cleared = true; }, json(v) { body = v; } },
    (err) => { throw err; },
  );
  assert.equal(userUpdate.mock.calls[0].arguments[1].$set.passwordHash, "hashed-new");
  assert.equal(revoke.mock.callCount(), 1);
  assert.equal(cleared, true);
  assert.match(body.message, /reset/i);
});

test("changePassword checks current password, revokes old sessions, and issues fresh auth", async (t) => {
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = VALID_SECRET;
  t.after(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  let saved = false;
  const user = {
    _id: userId,
    passwordHash: "old-hash",
    comparePassword: async (pwd) => pwd === "correct-old",
    save: async () => { saved = true; },
    toSafeJSON: () => ({ id: userId }),
  };
  t.mock.method(User, "findById", async () => user);
  t.mock.method(User, "hashPassword", async () => "new-hash");
  const revoke = t.mock.method(RefreshSession, "updateMany", async () => ({}));
  t.mock.method(RefreshSession, "create", async () => ({}));

  let wrongErr;
  await changePassword(
    { userId, body: { currentPassword: "wrong", newPassword: "new-password-1" } },
    {},
    (err) => { wrongErr = err; },
  );
  assert.equal(wrongErr.statusCode, 401);
  assert.equal(wrongErr.code, "INVALID_CREDENTIALS");
  assert.equal(saved, false);

  let body;
  let cookieSet = false;
  await changePassword(
    { userId, body: { currentPassword: "correct-old", newPassword: "new-password-1" } },
    { cookie() { cookieSet = true; }, json(v) { body = v; } },
    (err) => { throw err; },
  );
  assert.equal(saved, true);
  assert.equal(user.passwordHash, "new-hash");
  assert.equal(revoke.mock.callCount(), 1);
  assert.equal(cookieSet, true);
  assert.ok(body.token);
});

test("listChat rejects cursors without sequence", async (t) => {
  t.mock.method(Job, "findOne", () => ({ select: async () => ({ _id: userId, user: userId, status: "completed" }) }));
  const cursor = encodeCursor({ createdAt: "2026-01-01T00:00:00.000Z", id: userId });
  let err;
  await listChat({ params: { id: userId }, query: { cursor }, userId }, {}, (e) => { err = e; });
  assert.equal(err.statusCode, 400);
  assert.equal(err.message, "Invalid chat cursor.");
});

test("reconcileOrphanLocalUploads removes only stale upload-* directories", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "reel-local-clean-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const stale = path.join(root, "upload-stale");
  const fresh = path.join(root, "upload-fresh");
  const other = path.join(root, "keep-me");
  await Promise.all([mkdir(stale), mkdir(fresh), mkdir(other)]);
  await writeFile(path.join(stale, "source.wav"), "old");
  const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000);
  await utimes(stale, twoHoursAgo, twoHoursAgo);

  const removed = await reconcileOrphanLocalUploads({ root, olderThanMs: 3600 * 1000 });
  assert.equal(removed, 1);
  await assert.rejects(access(stale));
  await access(fresh);
  await access(other);
});

test("internalRoutes authenticates before parsing JSON body", async (t) => {
  const prevSecret = process.env.INTERNAL_AI_SECRET;
  process.env.INTERNAL_AI_SECRET = VALID_SECRET;
  t.after(() => {
    if (prevSecret === undefined) delete process.env.INTERNAL_AI_SECRET;
    else process.env.INTERNAL_AI_SECRET = prevSecret;
  });

  const app = express();
  app.use("/api/internal", internalRoutes);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;

  const res = await fetch(`${base}/api/internal/jobs/progress`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Internal-Secret": "wrong" },
    body: "{not-valid-json",
  });
  assert.equal(res.status, 401);
});

test("requireAuth rejects JWTs with non-HS256 algorithms", async (t) => {
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = VALID_SECRET;
  t.after(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  const token = jwt.sign({ id: userId }, VALID_SECRET, { algorithm: "HS384" });
  let err;
  await requireAuth({ headers: { authorization: `Bearer ${token}` } }, {}, (e) => { err = e; });
  assert.equal(err.statusCode, 401);
});

test("askAiService reads AI_SERVICE_URL dynamically at call time", async (t) => {
  const prevSecret = process.env.INTERNAL_AI_SECRET;
  const prevUrl = process.env.AI_SERVICE_URL;
  process.env.INTERNAL_AI_SECRET = VALID_SECRET;
  process.env.AI_SERVICE_URL = "http://dynamic-ai.test:9001";
  t.after(() => {
    if (prevSecret === undefined) delete process.env.INTERNAL_AI_SECRET;
    else process.env.INTERNAL_AI_SECRET = prevSecret;
    if (prevUrl === undefined) delete process.env.AI_SERVICE_URL;
    else process.env.AI_SERVICE_URL = prevUrl;
  });

  const post = t.mock.method(axios, "post", async () => ({ data: { answer: "ok" } }));
  await askAiService(userId, "hello");
  assert.equal(post.mock.calls[0].arguments[0], "http://dynamic-ai.test:9001/ask");
});
