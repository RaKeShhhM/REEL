import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import mongoose from "mongoose";

import { getAllowedOrigins, getRequestTimeoutMs, validateJwtSecret } from "../src/config/runtimeConfig.js";
import { closeSocket } from "../src/config/socket.js";
import { refresh } from "../src/controllers/authController.js";
import { askQuestion } from "../src/controllers/videoController.js";
import { rateLimit } from "../src/middleware/rateLimit.js";
import { createUploadMiddleware } from "../src/middleware/upload.js";
import Job from "../src/models/Job.js";
import RefreshSession from "../src/models/RefreshSession.js";
import User from "../src/models/User.js";
import authRoutes from "../src/routes/authRoutes.js";
import { storeJobUpload } from "../src/services/jobMedia.js";
import { requestLogger } from "../src/utils/logger.js";

const VALID_SECRET = "0123456789abcdef0123456789abcdef";
const id = "6ab43b980163a134e354a9d9";

test("runtimeConfig validates JWT_SECRET, CORS origins, and request timeout", () => {
  for (const bad of [undefined, "", "short", "change_this_to_a_long_random_string", "x".repeat(257)]) {
    assert.throws(() => validateJwtSecret(bad), /JWT_SECRET/);
  }
  assert.equal(validateJwtSecret(VALID_SECRET), VALID_SECRET);

  assert.equal(getAllowedOrigins(undefined), false);
  assert.equal(getAllowedOrigins("   "), false);
  assert.deepEqual(getAllowedOrigins(" http://a.test , https://b.test "), ["http://a.test", "https://b.test"]);
  assert.throws(() => getAllowedOrigins("*"), /CLIENT_ORIGIN/);
  assert.throws(() => getAllowedOrigins("http://a.test, *"), /CLIENT_ORIGIN/);

  assert.equal(getRequestTimeoutMs(undefined), 600000);
  assert.equal(getRequestTimeoutMs("300000"), 300000);
  for (const bad of ["1000", "abc", "99999999"]) {
    assert.throws(() => getRequestTimeoutMs(bad), /REQUEST_TIMEOUT_MS/);
  }
});

test("Express refuses startup with an invalid JWT_SECRET before connecting to MongoDB", () => {
  const result = spawnSync(process.execPath, ["src/index.js"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    timeout: 10000,
    env: {
      ...process.env,
      INTERNAL_AI_SECRET: VALID_SECRET,
      JWT_SECRET: "short",
      MONGO_URI: "mongodb://127.0.0.1:1/unused",
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /JWT_SECRET must/);
  assert.doesNotMatch(result.stdout, /MongoDB connected|Server listening/);
});

test("refresh rotates the session atomically and authRoutes rate-limits refresh/logout", async (t) => {
  const prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = VALID_SECRET;
  t.after(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  const revokeCall = t.mock.method(RefreshSession, "findOneAndUpdate", async () => ({ _id: "old", user: id }));
  const createdCall = t.mock.method(RefreshSession, "create", async () => ({}));
  t.mock.method(User, "findById", async () => ({ _id: id, toSafeJSON: () => ({ id }) }));

  let cookieSet, jsonBody;
  await refresh(
    { cookies: { refresh_token: "old-token" } },
    {
      cookie(name, value, options) { cookieSet = { name, value, options }; },
      json(body) { jsonBody = body; },
    },
    (err) => { throw err; },
  );

  assert.equal(revokeCall.mock.callCount(), 1);
  assert.ok(revokeCall.mock.calls[0].arguments[1].$set.revokedAt instanceof Date);
  assert.equal(createdCall.mock.callCount(), 1);
  assert.equal(cookieSet.name, "refresh_token");
  assert.notEqual(cookieSet.value, "old-token");
  assert.ok(jsonBody.token);

  for (const routePath of ["/refresh", "/logout"]) {
    const layer = authRoutes.stack.find((entry) => entry.route?.path === routePath);
    assert.ok(layer, `missing route ${routePath}`);
    assert.ok(layer.route.stack.length >= 2, `expected rateLimit middleware on ${routePath}`);
  }
});

test("rateLimit evicts least-recently-used buckets instead of locking out new keys", () => {
  const limit = rateLimit({ max: 1, windowMs: 60000, maxBuckets: 2, clock: () => 0 });
  const call = (id) => {
    let allowed = false;
    let status = 200;
    limit(
      { userId: id },
      { status(code) { status = code; return this; }, set() { return this; }, json() {} },
      () => { allowed = true; },
    );
    return { allowed, status };
  };

  assert.equal(call("a").allowed, true);
  assert.equal(call("b").allowed, true);
  assert.equal(call("c").allowed, true); // evicts "a", does not lock out "c"
  assert.equal(call("b").status, 429); // "b" was kept
  assert.equal(call("a").allowed, true); // "a" was evicted and gets a fresh bucket
});

test("requestLogger validates client-supplied X-Request-ID", (t) => {
  t.mock.method(console, "log", () => {});
  const run = (header) => {
    const req = { get: () => header, method: "GET", path: "/test" };
    const headers = {};
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      set(name, value) { headers[name] = value; },
    });
    requestLogger(req, res, () => {});
    res.emit("finish");
    return req.requestId;
  };

  assert.equal(run("req_123:abc.def"), "req_123:abc.def");
  const replaced = run("invalid id with spaces\r\n");
  assert.match(replaced, /^[0-9a-f-]{36}$/);
  assert.match(run("x".repeat(200)), /^[0-9a-f-]{36}$/);
});

test("uploadMedia skips slot reservation and temp dirs for non-multipart requests", async () => {
  const middleware = createUploadMiddleware({ maxSlots: 1 });
  let calledNext = false;
  const req = {
    userId: id,
    headers: { "content-type": "application/json" },
    is: () => false,
    once() {},
  };
  await middleware(req, { once() {} }, (err) => {
    assert.equal(err, undefined);
    calledNext = true;
  });
  assert.equal(calledNext, true);
  assert.equal(req.uploadDirectory, undefined);
  assert.equal(req.releaseUpload, undefined);
});

test("storeJobUpload reuses a provided sha256 digest", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "reel-hash-test-"));
  const filePath = path.join(dir, "sample.wav");
  await writeFile(filePath, "hello");
  t.after(() => rm(dir, { recursive: true, force: true }));

  const originalDb = mongoose.connection.db;
  Object.defineProperty(mongoose.connection, "db", {
    configurable: true,
    value: { collection: () => ({}) },
  });
  t.mock.method(mongoose.mongo.GridFSBucket.prototype, "openUploadStreamWithId", () => {
    const out = new EventEmitter();
    out.write = () => true;
    out.end = () => { queueMicrotask(() => out.emit("finish")); };
    return out;
  });
  t.after(() => { Object.defineProperty(mongoose.connection, "db", { configurable: true, value: originalDb }); });

  const artifact = await storeJobUpload({
    path: filePath,
    filename: "sample.wav",
    contentType: "audio/wav",
    sha256: "precomputed-digest",
  });
  assert.equal(artifact.sha256, "precomputed-digest");
  assert.equal(artifact.size, 5);
});

test("askQuestion projects only required fields and closeSocket is safe when uninitialized", async (t) => {
  const find = t.mock.method(Job, "findOne", async () => null);
  let error;
  await askQuestion(
    { body: { question: "hi" }, params: { id }, userId: id },
    { json() {} },
    (err) => { error = err; },
  );
  assert.equal(error.statusCode, 404);
  assert.equal(find.mock.calls[0].arguments[1], "user status indexAttempt chat");
  await closeSocket();
});
