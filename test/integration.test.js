'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { createServer } = require('../src/server');
const { computePatch } = require('../src/diff');
const { transformPatch, applyPatchToText } = require('../src/transform');

let httpServer;
let baseUrl;
const clients = [];

function connect() {
  const socket = ioClient(baseUrl, { transports: ['websocket'], forceNew: true });
  clients.push(socket);
  return new Promise((resolve, reject) => {
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function waitFor(socket, event, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for "${event}"`)), timeoutMs);
    socket.once(event, (data) => { clearTimeout(timer); resolve(data); });
  });
}

before(async () => {
  ({ httpServer } = createServer({ dataFile: null })); // in-memory for tests
  await new Promise((resolve) => httpServer.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  for (const c of clients) c.disconnect();
  await new Promise((resolve) => httpServer.close(resolve));
});

test('unit: computePatch + transformPatch basics', () => {
  assert.equal(computePatch('same', 'same'), null);
  assert.deepEqual(computePatch('hello world', 'hello brave world'), {
    start: 6, deleteCount: 0, insertText: 'brave ',
  });
  // Intervening insert before our patch shifts it right.
  const shifted = transformPatch(
    { start: 5, deleteCount: 0, insertText: '!' },
    { start: 0, deleteCount: 0, insertText: '>> ' }
  );
  assert.equal(shifted.start, 8);
  assert.equal(applyPatchToText('>> hello', shifted), '>> hello!');
});

test('two clients in the same room sync edits and see presence', async () => {
  const alice = await connect();
  const bob = await connect();

  const aliceJoin = await emitAck(alice, 'join', { roomId: 'room-a', name: 'Alice' });
  assert.equal(aliceJoin.version, 0);
  assert.equal(aliceJoin.users.length, 1);

  const presencePromise = waitFor(alice, 'presence');
  const bobJoin = await emitAck(bob, 'join', { roomId: 'room-a', name: 'Bob' });
  assert.equal(bobJoin.users.length, 2);
  assert.ok(bobJoin.user.color, 'each user gets a presence color');
  const presence = await presencePromise;
  assert.deepEqual(presence.users.map((u) => u.name).sort(), ['Alice', 'Bob']);

  // Alice types; Bob must receive the patch.
  const bobPatchPromise = waitFor(bob, 'patch');
  const ack = await emitAck(alice, 'patch', {
    baseVersion: 0,
    patch: { start: 0, deleteCount: 0, insertText: 'Hello' },
  });
  assert.equal(ack.version, 1);
  const received = await bobPatchPromise;
  assert.equal(received.version, 1);
  assert.equal(received.patch.insertText, 'Hello');

  // A late joiner receives the current snapshot, not an empty document.
  const carol = await connect();
  const carolJoin = await emitAck(carol, 'join', { roomId: 'room-a', name: 'Carol' });
  assert.equal(carolJoin.text, 'Hello');
  assert.equal(carolJoin.version, 1);
});

test('stale patch is transformed against intervening edits', async () => {
  const a = await connect();
  const b = await connect();
  await emitAck(a, 'join', { roomId: 'room-stale', name: 'A' });
  await emitAck(b, 'join', { roomId: 'room-stale', name: 'B' });

  // Seed document "hello" (version 1). Both clients now at version 1.
  await emitAck(a, 'patch', { baseVersion: 0, patch: { start: 0, deleteCount: 0, insertText: 'hello' } });

  // A prepends ">> " (version 2). B has not processed it yet and appends
  // "!" against stale baseVersion 1 at offset 5. The server must shift
  // B's offset by 3 so the result is ">> hello!", not ">> he!llo".
  await emitAck(a, 'patch', { baseVersion: 1, patch: { start: 0, deleteCount: 0, insertText: '>> ' } });
  const bAck = await emitAck(b, 'patch', {
    baseVersion: 1,
    patch: { start: 5, deleteCount: 0, insertText: '!' },
  });
  assert.equal(bAck.version, 3);
  assert.equal(bAck.patch.start, 8, 'server transformed the stale offset');

  const checker = await connect();
  const snap = await emitAck(checker, 'join', { roomId: 'room-stale', name: 'Checker' });
  assert.equal(snap.text, '>> hello!');
  assert.equal(snap.version, 3);
});

test('room isolation: edits do not leak to other rooms', async () => {
  const insider = await connect();
  const outsider = await connect();
  await emitAck(insider, 'join', { roomId: 'room-x', name: 'Insider' });
  const outsiderJoin = await emitAck(outsider, 'join', { roomId: 'room-y', name: 'Outsider' });
  assert.equal(outsiderJoin.text, '');

  let leaked = false;
  outsider.on('patch', () => { leaked = true; });
  await emitAck(insider, 'patch', {
    baseVersion: 0,
    patch: { start: 0, deleteCount: 0, insertText: 'secret' },
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(leaked, false, 'outsider in another room received no patch');
});
