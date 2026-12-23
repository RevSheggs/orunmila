// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/intake-failures.js — IF (1.3.0): what the intake does when something under it fails. A hook payload it was handed
 * and could not take is named in the session's own record, never in its error log alone; and no failure of a lookup, of the
 * router or of the error log itself ends the intake, which would leave every session it holds unrecorded. The refusals of
 * a start, and of a request that is no payload, are run here too: most had no test (23 Dec: 79 lines of server.js never ran).
 *
 * A real server on a throwaway home; the failures are made by standing in for one part (the router's method, the lookup).
 * Every OS: the socket is a named pipe on Windows, where the two cases about a socket's file are skipped by name.
 */

const http = require('http');
const net = require('net');
const { assert, fs, path, tmpDir, rmrf, sleep, it, runAll, notOnWindows } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { createServer, intakePaths, statusOf, readInstallKey } = require('../src/opon/intake/server');
const { nowMono } = require('../src/opon/intake/mono');

const SRC = path.join(__dirname, '..', 'src');
const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);

/** A home with two sessions held; `fail` changes the router's methods after them. The server is stopped at the end. */
function withIntake(opts, fn) {
  return async () => {
    const base = tmpDir('intake-failures');
    const home = path.join(base, 'h');
    const project = path.join(base, 'p');
    fs.mkdirSync(project, { recursive: true });
    const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [] });
    const say = (sid, prompt) => ({ session_id: sid, transcript_path: path.join(base, 'none.jsonl'), cwd: project, hook_event_name: 'UserPromptSubmit', prompt });
    const p = intakePaths(home);
    const t = {
      home, router, say, p,
      gaps: (sid) => lines(path.join(home, 'sessions', sid, 'raw.jsonl')).filter((m) => m.says === 'gap').map((m) => m.detail.lost),
      prompts: (sid) => lines(path.join(home, 'sessions', sid, 'raw.jsonl')).filter((m) => m.says === 'prompted').map((m) => m.detail.prompt),
      errors: () => lines(p.errors).map((e) => e.reason),
      send: (text) => new Promise((resolve) => {
        const c = net.createConnection(p.sock);
        c.on('error', () => {});
        c.on('data', () => {});
        c.on('close', resolve);
        c.on('connect', () => c.end(text));
      }),
      post: (body, method = 'POST') => new Promise((resolve) => {
        const r = http.request({ host: '127.0.0.1', port: t.server.status().http.port, method, agent: false }, (res) => res.resume().on('end', () => resolve(res.statusCode)));
        r.on('error', () => resolve('closed'));
        r.end(body);
      }),
    };
    t.server = createServer({ home, router, pollMs: 10, stopSettleMs: 0, httpPort: 0, lookups: { peerLookup: async () => ({ pid: process.pid, why: null }), holderPid: () => null }, ...opts });
    try {
      if (opts.unstarted !== true) {
        assert.strictEqual((await t.server.start()).ok, true);
        for (const sid of ['a', 'b']) router.payload(say(sid, 'first'), { channel: 'command' });
      }
      await fn(t);
    } finally {
      await t.server.stop('test over');
      rmrf(base);
    }
  };
}
const line = (payload) => JSON.stringify({ op: 'payload', payload }) + '\n';
async function until(cond) {
  for (let i = 0; i < 300 && !cond(); i++) await sleep(10);
  return cond();
}
const serving = async (t) => assert.strictEqual((await statusOf(t.p.sock)).intake, 'orunmila', 'the intake still answers');

it("IF1: a payload the router fails on is named in its own session's record, by socket and by HTTP; the other session's says nothing, and the next payload is taken", withIntake({}, async (t) => {
  const real = t.router.payload;
  t.router.payload = () => { throw new Error('made up, with sk-made-up-words'); };
  await t.send(line(t.say('a', 'lost one')));
  assert.strictEqual(await t.post(JSON.stringify(t.say('a', 'lost two'))), 200);
  t.router.payload = real;
  assert.ok(await until(() => t.gaps('a').length === 2), JSON.stringify([t.gaps('a'), t.errors()]));
  for (const g of t.gaps('a')) assert.strictEqual(g, 'a hook payload of this session (UserPromptSubmit): the intake failed while taking it, so what it told may not be in this record; the error is in intake/errors.jsonl');
  assert.deepStrictEqual(t.gaps('b'), []);
  await t.send(line(t.say('a', 'after')));
  assert.ok(await until(() => t.prompts('a').includes('after')));
}));

it('IF2: a payload too large to read is named in every held session, for whose it was is not known, and the intake goes on', withIntake({ maxLine: 2000 }, async (t) => {
  await t.send(line(t.say('a', 'x'.repeat(5000))).slice(0, 4000));
  assert.ok(await until(() => t.gaps('a').length === 1 && t.gaps('b').length === 1), JSON.stringify(t.errors()));
  assert.ok(['closed', 413].includes(await t.post(JSON.stringify(t.say('a', 'x'.repeat(5000))))));
  assert.ok(await until(() => t.gaps('a').length === 2 && t.gaps('b').length === 2));
  for (const g of [...t.gaps('a'), ...t.gaps('b')]) assert.strictEqual(g, 'a hook payload over 2000 bytes: the intake did not read it, so what it told is not in the record; whose session it was is not known');
  await serving(t);
}));

for (const [how, peerLookup] of [['throws', () => { throw new Error('made up'); }], ['is rejected', () => Promise.reject(new Error('made up'))]]) {
  it(`IF3: a sender lookup that ${how} names no sender and says so; the payload is taken, and the intake goes on`, withIntake({ lookups: { peerLookup, holderPid: () => null } }, async (t) => {
    const died = [];
    const hear = (e) => died.push(e.message);
    process.on('unhandledRejection', hear);
    try {
      assert.strictEqual(await t.post(JSON.stringify(t.say('a', 'by http'))), 200);
      assert.ok(await until(() => t.prompts('a').includes('by http')), JSON.stringify(t.errors()));
      await sleep(20);
    } finally {
      process.off('unhandledRejection', hear);
    }
    assert.deepStrictEqual(died, []);
    const m = lines(path.join(t.home, 'sessions', 'a', 'raw.jsonl')).find((x) => x.detail && x.detail.prompt === 'by http');
    assert.strictEqual(m.detail.sender_lookup, 'failed');
    await serving(t);
  }));
}

it('IF4: an error log that cannot be written (a full disk) does not end the intake', withIntake({}, async (t) => {
  let took; // an error nothing in the intake took: what would have ended it
  const ended = new Promise((_, no) => { took = (e) => no(new Error(`the intake would have ended: ${e.message}`)); });
  process.on('uncaughtException', took);
  t.router.error = () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); };
  const asked = async () => {
    await t.send('not json\n');
    await t.send('{"op":"no such thing"}\n');
    assert.strictEqual(await t.post('not json'), 400);
    assert.strictEqual(await t.post('[1]'), 400);
    assert.strictEqual(await t.post('', 'GET'), 405);
    t.router.payload = () => { throw new Error('made up'); };
    await t.send(line(t.say('a', 'x')));
    t.router.poll = () => { throw new Error('made up'); };
    await sleep(50);
    await serving(t);
  };
  try {
    await Promise.race([asked(), ended]);
  } finally {
    process.removeListener('uncaughtException', took);
  }
}));

it("IF5: a poll, a gap or a refused stop's record that fails is written down, and the intake goes on", withIntake({ onStop: () => assert.fail('no stop was allowed') }, async (t) => {
  let polls = 0;
  t.router.poll = () => { polls++; throw new Error('the poll, made up'); };
  t.router.refusedStop = () => { throw new Error('the refusal, made up'); };
  await t.send('{"op":"stop"}\n');
  t.router.gap = () => { throw new Error('the gap, made up'); };
  t.router.payload = () => { throw new Error('the payload, made up'); };
  await t.send(line(t.say('a', 'x')));
  assert.ok(await until(() => polls > 1 && ['the poll', 'the refusal', 'the gap', 'the payload'].every((w) => t.errors().some((e) => e.includes(`${w}, made up`)))), JSON.stringify([...new Set(t.errors())]));
  await serving(t);
}));

it('IF6: a last line with no newline is taken; a request that is no payload is refused and recorded', withIntake({}, async (t) => {
  await t.send(line(t.say('a', 'no newline')).trimEnd());
  assert.ok(await until(() => t.prompts('a').includes('no newline')));
  assert.deepStrictEqual([await t.post('not json'), await t.post('[1]'), await t.post('null'), await t.post('', 'GET')], [400, 400, 400, 405]);
  assert.strictEqual(t.errors().length, 4, JSON.stringify(t.errors()));
  assert.deepStrictEqual([t.gaps('a'), t.gaps('b')], [[], []], 'nothing of a session was in them');
}));

it('IF7: a start that fails says why, leaves no lock and no token, and the next one starts', withIntake({ unstarted: true }, async (t) => {
  const real = t.router.resume;
  t.router.resume = () => { throw new Error('the record could not be opened, made up'); };
  assert.deepStrictEqual(await t.server.start(), { ok: false, code: 'error', reason: 'the record could not be opened, made up' });
  assert.deepStrictEqual([fs.existsSync(t.p.lock), fs.existsSync(t.p.stopToken)], [false, false]);
  t.router.resume = real;
  assert.strictEqual((await t.server.start()).ok, true);
  assert.deepStrictEqual(await t.server.start(), { ok: false, code: 'running', reason: 'this server has already started' });
}));

it("IF8: a start refuses an address another intake answers on without the lock, and gives its own lock back", withIntake({ unstarted: true }, async (t) => {
  if (notOnWindows("IF8: an intake answering on the socket's path without the lock (the pipe's name is new at each start)")) return;
  fs.mkdirSync(t.p.dir, { recursive: true });
  const other = net.createServer((c) => c.on('data', () => c.end('{"intake":"orunmila","pid":4242}\n')));
  await new Promise((r) => other.listen(t.p.sock, r));
  try {
    const r = await t.server.start();
    assert.deepStrictEqual([r.ok, r.code], [false, 'running']);
    assert.ok(r.reason.includes('pid 4242') && r.reason.includes('without holding the lock'), r.reason);
    assert.strictEqual(fs.existsSync(t.p.lock), false);
  } finally {
    await new Promise((r) => other.close(r));
  }
}));

it('IF9: a home whose socket path is longer than the system takes is refused in words', async () => {
  if (notOnWindows('IF9: a socket path too long (a pipe is named by a fingerprint of the home)')) return;
  const home = path.join(tmpDir('intake-failures'), 'h'.repeat(120));
  const r = await createServer({ home, router: {} }).start();
  assert.deepStrictEqual([r.ok, r.code, /longer than a Unix socket's address allows/.test(r.reason)], [false, 'error', true]);
});

it('IF10: an install key of another length is refused, never replaced', () => {
  const home = tmpDir('intake-failures');
  readInstallKey(home);
  const { key } = intakePaths(home);
  fs.writeFileSync(key, 'short');
  assert.throws(() => readInstallKey(home), /holds 5 bytes, not 32: it is refused, not replaced/);
  assert.strictEqual(fs.readFileSync(key, 'utf8'), 'short');
  rmrf(home);
});

runAll('intake-failures');
