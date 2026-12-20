import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const node = process.execPath;

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on('error', reject);
  });
}

async function waitFor(url, timeoutMs = 30000) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
      last = String(res.status);
    } catch (err) {
      last = err.message;
    }
    await delay(300);
  }
  throw new Error(`timeout waiting for ${url}: ${last}`);
}

function start(name, command, args, options) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
  return child;
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  const exited = await Promise.race([once(child, 'exit').then(() => true), delay(5000).then(() => false)]);
  if (!exited && child.exitCode === null) child.kill('SIGKILL');
}

const mongoUri = process.env.E2E_MONGO_URI;
if (!mongoUri) {
  console.error('E2E_MONGO_URI is required (CI provides MongoDB service; local runs can point to a dev MongoDB).');
  process.exit(2);
}

const aiPort = await freePort();
const serverPort = await freePort();
const ai = start('ai', node, ['e2e/mock-ai.mjs'], { cwd: root, env: { ...process.env, PORT: String(aiPort) } });
let server;
try {
  await waitFor(`http://127.0.0.1:${aiPort}/health`);
  server = start('server', node, ['src/index.js'], {
    cwd: path.join(root, 'server'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(serverPort),
      MONGO_URI: mongoUri,
      JWT_SECRET: 'e2e-jwt-secret-0123456789abcdef0123456789',
      INTERNAL_AI_SECRET: 'e2e-internal-secret-0123456789abcdef',
      AI_SERVICE_URL: `http://127.0.0.1:${aiPort}`,
      CLIENT_ORIGIN: `http://127.0.0.1:${serverPort}`,
    },
  });
  await waitFor(`http://127.0.0.1:${serverPort}/api/health`);

  const email = `e2e-${Date.now()}@example.com`;
  const register = await fetch(`http://127.0.0.1:${serverPort}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'E2E User', email, password: 'password123' }),
  });
  const registeredText = await register.text();
  assert.equal(register.status, 201, registeredText);
  const registered = JSON.parse(registeredText);
  assert.ok(registered.token, 'Expected JWT access token in register response');
  const cookie = (register.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie.includes('refresh_token='), `Expected refresh_token cookie, got: ${cookie}`);
  const authHeaders = { authorization: `Bearer ${registered.token}`, cookie };

  const create = await fetch(`http://127.0.0.1:${serverPort}/api/videos`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': `e2e-smoke-${Date.now()}`,
      ...authHeaders,
    },
    body: JSON.stringify({ youtubeUrl: 'https://www.youtube.com/watch?v=BaW_jenozKc', language: 'english' }),
  });
  const created = await create.json();
  assert.equal(create.status, 201, JSON.stringify(created));
  assert.equal(created.job.status, 'queued');

  const list = await fetch(`http://127.0.0.1:${serverPort}/api/videos?limit=10`, { headers: authHeaders });
  const listBody = await list.json();
  assert.equal(list.status, 200, JSON.stringify(listBody));
  assert.ok(listBody.jobs.some((job) => job._id === created.job._id));

  const detail = await fetch(`http://127.0.0.1:${serverPort}/api/videos/${created.job._id}`, { headers: authHeaders });
  const detailBody = await detail.json();
  assert.equal(detail.status, 200, JSON.stringify(detailBody));
  assert.equal(detailBody.job._id, created.job._id);

  console.log('E2E smoke passed');
} finally {
  await stop(server);
  await stop(ai);
}
