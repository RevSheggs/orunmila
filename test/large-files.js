// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/large-files.js — a change to a very large file is read off the thread, by both Sentinels (LF, 1.3.0;
 * src/capture/fs-sentinel/large.js). Read on it, a file of 8 GiB held the intake for 3.7 s and `orunmila watch-fs` for
 * 7: no other change, hook or heartbeat was taken meanwhile. The limit is set low here, so small files stand for large
 * ones; the worker is the real one, but where the test must hold a reading open. Every OS alike.
 */

const { assert, fs, path, tmpDir, rmrf, sleep, it, runAll } = require('./helpers');
const crypto = require('crypto');
const { createLarge } = require('../src/capture/fs-sentinel/large');
const { createSentinels } = require('../src/opon/intake/sentinel');

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const BIG = (c) => c.repeat(5000);
const until = async (cond, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (cond()) return true;
  return cond();
};

const opened = [];
/** Each reading a test left open ended, so the next test's are not kept waiting. */
const endAll = () => { for (const r of opened.flat()) r.resolve(undefined); };

/** A reading the test lets go when it wants: `runs` holds each asked for, `let_go(i, reading)` answers one. */
function held() {
  const runs = [];
  opened.push(runs);
  return { runs, run: (job) => new Promise((resolve) => runs.push({ job, resolve })) };
}

it('LF1: a large file waits for one reading at a time; more changes meanwhile are one more reading, at the last one\'s time; a small file, or none, is the caller\'s', async () => {
  const dir = tmpDir();
  try {
    const [a, b, small] = ['a', 'b', 'small'].map((n) => path.join(dir, n));
    fs.writeFileSync(a, BIG('a')); fs.writeFileSync(b, BIG('b')); fs.writeFileSync(small, 's');
    const h = held();
    const done = [];
    const l = createLarge({ bytes: 1000, run: h.run, read: { module: 'm', fn: 'f', args: (abs) => [abs] }, done: (...x) => done.push(x) });
    assert.deepStrictEqual([l.take(small, 1), l.take(path.join(dir, 'none'), 1), l.take(dir, 1)], [false, false, false]);
    assert.strictEqual(l.take(a, 1), true);
    assert.strictEqual(l.take(b, 2), true);
    assert.ok(await until(() => h.runs.length === 1));
    await sleep(30);
    assert.strictEqual(h.runs.length, 1, 'b waits for a');
    assert.deepStrictEqual(h.runs[0].job, { module: 'm', fn: 'f', args: [a] });
    l.take(a, 3);
    fs.unlinkSync(a);
    assert.strictEqual(l.take(a, 4), true, 'gone while it is read: after that reading, never before it');
    h.runs[0].resolve('first');
    assert.ok(await until(() => h.runs.length === 2));
    h.runs[1].resolve('b');
    assert.ok(await until(() => h.runs.length === 3));
    h.runs[2].resolve(undefined);
    assert.ok(await until(() => done.length === 3));
    assert.deepStrictEqual(done, [[a, 1, 'first'], [b, 2, 'b'], [a, 4, undefined]]);
    assert.strictEqual(l.waiting(), 0);
    // A flush gives up what waits, and a reading that ends after it is not recorded a second time.
    l.take(b, 5); l.take(b, 6);
    assert.ok(await until(() => h.runs.length === 4));
    assert.deepStrictEqual(l.flush(), [[b, 6]]);
    h.runs[3].resolve('late');
    await sleep(50);
    assert.strictEqual(done.length, 3);
  } finally {
    rmrf(dir);
  }
});

it('LF2: the worker reads as the thread does; a reading it cannot give is left to the thread', async () => {
  const dir = tmpDir();
  try {
    const f = path.join(dir, '.env.big');
    fs.writeFileSync(f, BIG('K'));
    await sleep(150); // FT: past a step of the file clock, so both readings say the same of its times
    const { snapFile } = require('../src/opon/intake/sentinel');
    const got = [];
    const key = Buffer.alloc(32, 7);
    const mk = (module, fn) => createLarge({ bytes: 1000, read: { module, fn, args: (abs) => [abs, 2000, key] }, done: (abs, at, r) => got.push(r) });
    mk(require.resolve('../src/opon/intake/sentinel'), 'snapFile').take(f, 1);
    mk(require.resolve('../src/opon/intake/sentinel'), 'noSuch').take(f, 1);
    assert.ok(await until(() => got.length === 2));
    assert.deepStrictEqual(got, [snapFile(f, 2000, key), undefined]);
    assert.ok(got[0].fingerprint.startsWith('hmac-sha256:'), 'the key reaches the worker');
  } finally {
    rmrf(dir);
  }
});

/** The intake's Sentinels over a throwaway folder, driven through their own watcher. */
async function sentinels(over, fn) {
  const root = fs.realpathSync.native(tmpDir());
  const marks = [];
  let n = 0;
  const big = path.join(root, 'big.bin');
  fs.writeFileSync(big, BIG('a'));
  const s = createSentinels({ clock: () => ({ mono: String(++n), wall: new Date().toISOString() }), key: Buffer.alloc(32, 7), diffOf: () => '+x', emit: (r, m) => marks.push(m), debounceMs: 20, largeBytes: 1000, ...over });
  try {
    s.watch(root, 2000);
    let k = 0;
    const live = await until(() => { fs.writeFileSync(path.join(root, 'probe'), String(k++)); return s.health(root).raw > 0; });
    assert.ok(live, 'the watch is live');
    await fn({ s, root, big, marks: (rel) => marks.filter((m) => m.target && m.target.path === rel).map((m) => [m.says, m.detail.fingerprint, m.detail.no_diff]), raw: marks });
  } finally {
    s.stop();
    endAll();
    rmrf(root);
  }
}

it('LF3: the intake: while a large file is read, another change is recorded; then the large one, at its own time, once; its settled fingerprint is not read again', async () => {
  const h = held();
  await sentinels({ largeRun: h.run }, async ({ s, root, big, marks, raw }) => {
    fs.writeFileSync(big, BIG('b'));
    assert.ok(await until(() => h.runs.length === 1));
    assert.ok(s.health(root).pending >= 1, 'said to wait');
    fs.writeFileSync(path.join(root, 'small.txt'), 'x\n');
    assert.ok(await until(() => marks('small.txt').length === 1), 'recorded meanwhile');
    assert.deepStrictEqual(marks('big.bin'), []);
    const { job, resolve } = h.runs[0];
    await sleep(150); // as the real wait for a quiet file is: one read sooner is held as not settled (FT), and read again
    resolve(require(job.module)[job.fn](...job.args));
    assert.ok(await until(() => marks('big.bin').length === 1));
    assert.deepStrictEqual(marks('big.bin'), [['modified', `sha256:${sha(BIG('b'))}`, 'too_large']]);
    const at = (rel) => Number(raw.find((m) => m.target && m.target.path === rel).mono_ns);
    assert.ok(at('big.bin') < at('small.txt'), 'at its own time');
    assert.deepStrictEqual(s.heldLarge(root, big), { exists: true, size: 5000, fingerprint: `sha256:${sha(BIG('b'))}` });
    assert.strictEqual(s.heldLarge(root, path.join(root, 'small.txt')), null, 'a small file is read');
    fs.writeFileSync(big, BIG('c'));
    assert.strictEqual(s.heldLarge(root, big), null, 'moved since: read');
  });
});

it('LF4: the intake: a large file still being read when the watch is flushed is read then and recorded once', async () => {
  const h = held();
  await sentinels({ largeRun: h.run }, async ({ s, big, marks }) => {
    fs.writeFileSync(big, BIG('b'));
    assert.ok(await until(() => h.runs.length === 1));
    s.flush();
    assert.deepStrictEqual(marks('big.bin'), [['modified', `sha256:${sha(BIG('b'))}`, 'too_large']]);
    h.runs[0].resolve({ size: 1, fingerprint: 'sha256:late', buf: null, binary: false, big: true });
    await sleep(60);
    assert.strictEqual(marks('big.bin').length, 1);
  });
});

it('LF5: the settled fingerprint of a large file comes from what the Sentinel holds, else from the disk', () => {
  const { createLive } = require('../src/opon/intake/live');
  const { makeLog, M } = require('./helpers-opon');
  const base = tmpDir();
  try {
    for (const known of [null, { exists: true, size: 9, fingerprint: `sha256:${'9'.repeat(64)}` }]) {
      const log = makeLog(path.join(base, known ? 'k' : 'n'));
      const { checkLog } = require('../src/verify/session');
      const header = checkLog(log.dir, 'raw').records[0].rec;
      fs.writeFileSync(path.join(header.project_root, 'f.bin'), 'text\n');
      const got = [];
      const live = createLive({ key: Buffer.alloc(32, 7), clock: () => ({ mono: '9000000000', wall: new Date().toISOString() }), receive: (m) => got.push(m), error: (e) => { throw new Error(e); }, heldLarge: (root, abs) => (path.basename(abs) === 'f.bin' ? known : null) });
      const st = live.open(log.dir, header, null);
      for (const m of [M.disk(100, 'f.bin'), M.tick(5000)]) {
        log.append(m);
        live.feed(st, checkLog(log.dir, 'raw').records.pop().rec);
      }
      const f = got.filter((m) => m.says === 'fingerprinted');
      assert.deepStrictEqual(f.map((m) => m.detail.fingerprint), [known ? known.fingerprint : `sha256:${sha('text\n')}`]);
      rmrf(log.root);
    }
  } finally {
    rmrf(base);
  }
});

it('LF7: a command that made a large file is still the one it is credited to, though the reading ends seconds after the command did', async () => {
  const { createRouter } = require('../src/opon/intake/router');
  const { nowMono } = require('../src/opon/intake/mono');
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  fs.mkdirSync(root);
  const h = held();
  const router = createRouter({ home: path.join(base, 'home'), clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 7), hookSettingsFor: () => [], sentinel: true, baseline: true, judge: true, watchRows: true, sentinelLargeBytes: 1000, sentinelLargeRun: h.run });
  const send = (p) => router.payload({ session_id: 'ses_lf', cwd: root, transcript_path: path.join(base, 'none.jsonl'), ...p }, { channel: 'command' });
  const poll = async (ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) router.poll(); };
  try {
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'make it' });
    let k = 0;
    assert.ok(await until(() => { router.poll(); fs.writeFileSync(path.join(root, 'probe'), String(k++)); return router.watchHealth(root).raw > 0; }), 'the watch is live');
    await poll(2000);
    const call = { tool_name: 'Bash', tool_input: { command: 'make big' }, tool_use_id: 'c1' };
    send({ hook_event_name: 'PreToolUse', ...call });
    await poll(200);
    fs.writeFileSync(path.join(root, 'big.bin'), BIG('b'));
    await poll(300);
    send({ hook_event_name: 'PostToolUse', ...call, tool_response: { stdout: '', stderr: '', interrupted: false } });
    assert.ok(await until(() => h.runs.length === 1));
    await poll(4000);
    h.runs[0].resolve(require(h.runs[0].job.module)[h.runs[0].job.fn](...h.runs[0].job.args));
    await poll(300);
    send({ hook_event_name: 'Stop' });
    send({ hook_event_name: 'SessionEnd', reason: 'exit' });
    await poll(6000);
    const odus = fs.readFileSync(path.join(base, 'home', 'sessions', 'ses_lf', 'odu.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((o) => o.record === 'odu' && o.target && o.target.path === 'big.bin');
    assert.deepStrictEqual(odus.map((o) => [o.attribution, o.cause && o.cause.ref, o.witness_status.sentinel.status]), [['explained', 'c1', 'saw']], JSON.stringify(odus));
  } finally {
    router.stop('test');
    endAll();
    rmrf(base);
  }
});

// QW (1.3.0): each Sentinel waits for a file to be quiet before it reads it. One written again and again with no pause was
// never read until it stopped (CI, Linux, 23 Dec: LF6's probe, written every 10 ms, went 10 s unrecorded).
/** Writes `file` every few ms until `seen()`, for at most 5 s; whether it was seen while the writing went on. */
const whileWriting = (file, seen) => {
  let k = 0;
  return until(() => { fs.writeFileSync(file, `line ${k++}\n`); return seen(); }, 5000);
};
it('QW1: the intake: a file written without a pause is recorded while it is written, at its last change so far, and again at the end', async () => {
  await sentinels({ debounceMs: 400, maxWaitMs: 800 }, async ({ root, marks }) => {
    const file = path.join(root, 'busy.log');
    assert.ok(await whileWriting(file, () => marks('busy.log').length > 0), 'recorded while it is written');
    fs.writeFileSync(file, 'last\n');
    assert.ok(await until(() => marks('busy.log').slice(-1)[0][1] === `sha256:${sha('last\n')}`), 'and its end');
  });
});
it('QW2: the standalone Sentinel does so too; by default each waits a minute at most', async () => {
  const base = fs.realpathSync.native(tmpDir());
  const prev = process.env.ORUNMILA_HOME;
  const fresh = () => { for (const m of ['../src/store/eventlog', '../src/capture/fs-sentinel']) delete require.cache[require.resolve(m)]; };
  process.env.ORUNMILA_HOME = path.join(base, 'home');
  fresh();
  let s = null;
  try {
    const root = path.join(base, 'project');
    fs.mkdirSync(root);
    s = require('../src/capture/fs-sentinel').startSentinel({ root, log: () => {}, debounceMs: 400, maxWaitMs: 800 });
    const log = path.join(base, 'home', 'events.jsonl');
    const rows = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.rel_path === 'busy.log') : []);
    assert.ok(await whileWriting(path.join(root, 'busy.log'), () => rows().length > 0), 'recorded while it is written');
    const { quietIn, MAX_WAIT_MS } = require('../src/capture/fs-sentinel/quiet');
    assert.strictEqual(MAX_WAIT_MS, 60000);
    assert.deepStrictEqual([quietIn(150, undefined, 0), quietIn(150, undefined, 59800), quietIn(150, undefined, 59900), quietIn(150, undefined, 70000)], [150, 150, 100, 0]);
  } finally {
    if (s) s.stop('x');
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    fresh();
    rmrf(base);
  }
});

it('LF6: the standalone Sentinel: another change is recorded while a large file is read, and the large one at its own time; at the stop, what waits is read and recorded', async () => {
  const base = fs.realpathSync.native(tmpDir());
  const prev = process.env.ORUNMILA_HOME;
  const fresh = () => { for (const m of ['../src/store/eventlog', '../src/capture/fs-sentinel']) delete require.cache[require.resolve(m)]; };
  process.env.ORUNMILA_HOME = path.join(base, 'home');
  fresh();
  let s = null;
  try {
    const root = path.join(base, 'project');
    fs.mkdirSync(root);
    const big = path.join(root, 'big.bin');
    fs.writeFileSync(big, BIG('a'));
    const h = held();
    s = require('../src/capture/fs-sentinel').startSentinel({ root, log: () => {}, debounceMs: 20, maxWaitMs: 200, largeBytes: 1000, largeRun: h.run });
    const file = path.join(base, 'home', 'events.jsonl');
    const of = (rel) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === 'file_write' && e.rel_path === rel) : []);
    let k = 0;
    assert.ok(await until(() => { fs.writeFileSync(path.join(root, 'probe'), String(k++)); return of('probe').length > 0; }), 'the watch is live');
    fs.writeFileSync(big, BIG('b'));
    assert.ok(await until(() => h.runs.length === 1));
    fs.writeFileSync(path.join(root, 'small.txt'), 'x\n');
    assert.ok(await until(() => of('small.txt').length === 1));
    assert.strictEqual(of('big.bin').length, 0);
    h.runs[0].resolve(require(h.runs[0].job.module)[h.runs[0].job.fn](...h.runs[0].job.args));
    assert.ok(await until(() => of('big.bin').length === 1));
    assert.strictEqual(of('big.bin')[0].hash_after, sha(BIG('b')));
    assert.ok(of('big.bin')[0].ts <= of('small.txt')[0].ts, 'at its own time');
    fs.writeFileSync(big, BIG('c'));
    assert.ok(await until(() => h.runs.length === 2));
    s.stop('x');
    s = null;
    assert.deepStrictEqual(of('big.bin').map((e) => e.hash_after), [sha(BIG('b')), sha(BIG('c'))]);
  } finally {
    if (s) s.stop('x');
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    fresh();
    rmrf(base);
  }
});

runAll('large-files');
