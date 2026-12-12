import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';

// Use isolated temp DB for tests
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'togetherspace-test-'));
process.env.DATA_DIR = tmpDir;
process.env.DB_PATH = path.join(tmpDir, 'test.db');

const { createApp } = await import('../index.js');
const { setupWebSocket } = await import('../ws.js');

let server;
let wss;
let baseUrl;
let wsUrl;

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  wss = setupWebSocket(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
});

test.after(async () => {
  wss?.close();
  server?.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function api(pathName, options = {}) {
  const res = await fetch(`${baseUrl}${pathName}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('full 2-user auth, private notebook, invite, and real-time WebSocket sync', async () => {
  // 1. Signup User A & User B
  const signupA = await api('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', password: 'password123' }),
  });
  assert.equal(signupA.status, 201);
  assert.ok(signupA.data.user.user_code.startsWith('TS-'));
  const tokenA = signupA.data.token;

  const signupB = await api('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'Bob', email: 'bob@example.com', password: 'password123' }),
  });
  assert.equal(signupB.status, 201);
  const tokenB = signupB.data.token;

  // 2. User A creates a notebook
  const createNb = await api('/api/notebooks', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ title: 'Our Sketchbook', cover_color: '#81B29A', paper_style: 'dotted' }),
  });
  assert.equal(createNb.status, 201);
  const notebookId = createNb.data.notebook.id;

  // 3. Unauthorized User B cannot access User A's private notebook
  const unauthRead = await api(`/api/notebooks/${notebookId}`, {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(unauthRead.status, 403);

  // 4. User A invites User B
  const invRes = await api('/api/invites', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ notebook_id: notebookId, invitee_email: 'bob@example.com' }),
  });
  assert.equal(invRes.status, 201);
  const inviteCode = invRes.data.invitation.invite_code;

  // 5. User B sees pending invite & accepts it
  const pendingB = await api('/api/invites/pending', {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(pendingB.status, 200);
  assert.equal(pendingB.data.invitations.length, 1);

  const acceptRes = await api(`/api/invites/${inviteCode}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.notebookId, notebookId);

  // 6. Real-time WebSocket sync between Alice and Bob
  const wsA = new WebSocket(`${wsUrl}?token=${encodeURIComponent(tokenA)}`);
  const wsB = new WebSocket(`${wsUrl}?token=${encodeURIComponent(tokenB)}`);

  await Promise.all([
    new Promise((res) => wsA.on('open', res)),
    new Promise((res) => wsB.on('open', res)),
  ]);

  wsA.send(JSON.stringify({ type: 'notebook:join', notebookId }));
  wsB.send(JSON.stringify({ type: 'notebook:join', notebookId }));

  // Wait briefly for room joins to process
  await new Promise((res) => setTimeout(res, 100));

  const receivedByB = new Promise((resolve) => {
    wsB.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'element:added') {
        resolve(msg);
      }
    });
  });

  const testElement = {
    id: 'el_test_stroke_1',
    notebook_id: notebookId,
    type: 'stroke',
    data: {
      points: [{ x: 10, y: 20 }, { x: 40, y: 60 }],
      color: '#1C1917',
      strokeWidth: 3,
    },
    z_index: 0,
    created_by: signupA.data.user.id,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  wsA.send(JSON.stringify({ type: 'element:add', notebookId, element: testElement }));

  const syncedMsg = await receivedByB;
  assert.equal(syncedMsg.element.id, 'el_test_stroke_1');
  assert.equal(syncedMsg.element.data.points.length, 2);

  // 7. Verify persistence in SQLite via REST API
  const nbState = await api(`/api/notebooks/${notebookId}`, {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(nbState.status, 200);
  assert.equal(nbState.data.elements.length, 1);
  assert.equal(nbState.data.elements[0].id, 'el_test_stroke_1');

  wsA.close();
  wsB.close();
});
