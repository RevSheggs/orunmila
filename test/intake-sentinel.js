// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/intake-sentinel.js — the Sentinel inside the intake (slice B4, LD145;
 * brief v4 station 1, lines 345-351; N2, N3, NF11, NF14, NF21). Real fs.watch
 * on throwaway folders; made-up file contents only.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, sleep, awaitWatching, slash, notOnWindows, intakeAnswers } = require('./helpers');
const crypto = require('crypto');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog, verifySession } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');

const SRC = path.join(__dirname, '..', 'src');
const KEY = crypto.randomBytes(32);
const sha = (buf) => 'sha256:' + crypto.createHash('sha256').update(buf).digest('hex');

function setup({ releaseMs, sentinelMaxPending, sentinelDebounceMs, watchRows } = {}) {
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const router = createRouter({
    home,
    clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }),
    checkSender: () => true,
    codeRoot: SRC,
    orunmilaVersion: '0.0.0-test',
    installKey: KEY,
    hookSettingsFor: () => [],
    sentinel: true,
    releaseMs,
    sentinelMaxPending,
    sentinelDebounceMs,
    watchRows,
  });
  const dirOf = (id) => path.join(home, 'sessions', id);
  const marks = (id) => checkLog(dirOf(id), 'raw').records.map((r) => r.rec).slice(1);
  const sentinelMarks = (id) => marks(id).filter((m) => m.source === 'sentinel');
  const done = () => {
    router.stop('test over');
    rmrf(home);
    rmrf(root);
  };
  return { home, root, router, dirOf, marks, sentinelMarks, done };
}

const open = (t, id) => t.router.payload({ session_id: id, hook_event_name: 'SessionStart', cwd: t.root }, { channel: 'command' });

it("Q12 (a) (LD212, LD289): with extra folders named (ORUNMILA_WATCH_EXTRA, off by default), the Sentinel watches each for every held session: a write there is a sentinel mark with the file's absolute path, outside the project; with none named, it is not seen", async () => {
  for (const on of [true, false]) {
    const extra = fs.realpathSync(tmpDir());
    const home = fs.realpathSync(tmpDir());
    const root = fs.realpathSync(tmpDir());
    const missing = path.join(extra, 'no-such-folder');
    const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: KEY, hookSettingsFor: () => [], sentinel: true, watchExtra: on ? [extra, missing] : [] });
    if (on) assert.ok(fs.readFileSync(path.join(home, 'intake', 'errors.jsonl'), 'utf8').includes('no-such-folder'), 'a folder that is not there is named in the error log, not watched');
    const marks = () => checkLog(path.join(home, 'sessions', 'sx'), 'raw').records.map((r) => r.rec).slice(1).filter((m) => m.source === 'sentinel');
    try {
      router.payload({ session_id: 'sx', hook_event_name: 'SessionStart', cwd: root }, { channel: 'command' });
      assert.deepStrictEqual(router.watching(), on ? [extra, root].sort() : [root]);
      const outside = (p) => marks().some((m) => m.target.path === slash(p) && m.target.outside === true); // recorded with `/` on every OS
      if (on) {
        assert.ok(await awaitWatching(extra, outside), 'a write in the extra folder became a sentinel mark naming its absolute path, outside');
        const m = marks().find((x) => x.target.outside);
        assert.strictEqual(m.detail.root, extra, 'the mark names the folder watched');
      } else {
        fs.writeFileSync(path.join(extra, 'not-watched.txt'), 'x');
        await sleep(600);
        assert.deepStrictEqual(marks().filter((x) => x.target.outside), [], 'off: nothing outside the project is watched');
      }
    } finally {
      router.stop('test over');
      rmrf(home);
      rmrf(root);
      rmrf(extra);
    }
  }
});

async function until(cond, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (cond()) return true;
  return cond();
}

/** Wait until the session's watcher delivers, with probe files under `dir`. */
async function watching(t, id, dir = t.root) {
  const ok = await awaitWatching(dir, (p) => t.sentinelMarks(id).some((m) => m.target.path === path.relative(t.root, p).split(path.sep).join('/')));
  assert.ok(ok, 'the watcher delivered a probe write');
}

it('B4: a write under the root becomes a sentinel mark naming its root, with fingerprints, line counts and its diff kept whole', async () => {
  const t = setup();
  try {
    open(t, 's1');
    await watching(t, 's1');
    const p = path.join(t.root, 'a.txt');
    fs.writeFileSync(p, 'one\ntwo\n');
    assert.ok(await until(() => t.sentinelMarks('s1').some((m) => m.target.path === 'a.txt')), 'created mark');
    const c = t.sentinelMarks('s1').find((m) => m.target.path === 'a.txt');
    assert.strictEqual(c.says, 'created');
    assert.strictEqual(c.turn, null);
    assert.strictEqual(c.agent, null);
    assert.strictEqual(c.detail.root, t.root);
    assert.strictEqual(c.detail.fingerprint, sha(Buffer.from('one\ntwo\n')));
    assert.ok(!('fingerprint_before' in c.detail), 'a created mark leaves fingerprint_before out (line 265)');
    assert.strictEqual(c.detail.lines_added, 2);
    fs.writeFileSync(p, 'one\nTWO\nthree\n');
    assert.ok(await until(() => t.sentinelMarks('s1').some((m) => m.target.path === 'a.txt' && m.says === 'modified')), 'modified mark');
    const m = t.sentinelMarks('s1').find((x) => x.target.path === 'a.txt' && x.says === 'modified');
    assert.strictEqual(m.detail.fingerprint_before, c.detail.fingerprint);
    assert.strictEqual(m.detail.lines_added, 2);
    assert.strictEqual(m.detail.lines_removed, 1);
    const diff = fs.readFileSync(path.join(t.dirOf('s1'), 'files', m.detail.diff_ref.slice(7)), 'utf8');
    assert.ok(diff.includes('+TWO') && diff.includes('+three') && diff.includes('-two'), diff);
    fs.rmSync(p);
    assert.ok(await until(() => t.sentinelMarks('s1').some((x) => x.target.path === 'a.txt' && x.says === 'deleted')), 'deleted mark');
    assert.strictEqual(verifySession(t.dirOf('s1')).ok, true, verifySession(t.dirOf('s1')).words);
  } finally {
    t.done();
  }
});

it("B4 (N3): a write in the project's .orunmila/ is seen; node_modules stays out and the header lists it", async () => {
  const t = setup();
  try {
    fs.mkdirSync(path.join(t.root, '.orunmila'));
    fs.mkdirSync(path.join(t.root, 'node_modules'));
    open(t, 's1');
    await watching(t, 's1');
    await watching(t, 's1', path.join(t.root, '.orunmila'));
    fs.writeFileSync(path.join(t.root, 'node_modules', 'x.js'), 'x');
    fs.writeFileSync(path.join(t.root, '.orunmila', 'byproducts'), 'dist/\n');
    assert.ok(await until(() => t.sentinelMarks('s1').some((m) => m.target.path === '.orunmila/byproducts')), '.orunmila/ is watched');
    await sleep(400);
    assert.ok(!t.sentinelMarks('s1').some((m) => m.target.path.startsWith('node_modules')), 'node_modules is not watched');
    const header = checkLog(t.dirOf('s1'), 'raw').records[0].rec;
    assert.ok(header.config.exclusions.includes('node_modules/'), 'what the Sentinel does not watch is in the header');
    assert.ok(!header.config.exclusions.includes('.orunmila/'), '.orunmila/ is not excluded');
  } finally {
    t.done();
  }
});

it('B4 (N2): a folder the Sentinel cannot watch is a gap mark naming it, never only printed', async () => {
  if (process.getuid && process.getuid() === 0) return; // root reads a 000 folder
  if (notOnWindows('intake-sentinel B4 (N2): chmod 000 cannot shut a folder on Windows')) return;
  const t = setup();
  const shut = path.join(t.root, 'shut');
  fs.mkdirSync(shut);
  fs.chmodSync(shut, 0o000);
  try {
    open(t, 's1');
    assert.ok(await until(() => t.marks('s1').some((m) => m.says === 'gap' && m.source === 'process')), 'a gap mark');
    const g = t.marks('s1').find((m) => m.says === 'gap');
    assert.ok(g.detail.lost.includes(shut), g.detail.lost);
    assert.strictEqual(g.detail.root, t.root);
  } finally {
    fs.chmodSync(shut, 0o755);
    t.done();
  }
});

it("B4: two sessions on one root share one watcher, and a write reaches both logs; the watcher stops with its last session", async () => {
  const t = setup({ releaseMs: 0 });
  try {
    open(t, 's1');
    open(t, 's2');
    assert.deepStrictEqual(t.router.watching(), [t.root]);
    await watching(t, 's1');
    fs.writeFileSync(path.join(t.root, 'b.txt'), 'b');
    assert.ok(await until(() => ['s1', 's2'].every((id) => t.sentinelMarks(id).some((m) => m.target.path === 'b.txt'))), 'both logs');
    t.router.poll(); // releaseMs 0: both sessions are released
    assert.deepStrictEqual(t.router.held(), []);
    assert.deepStrictEqual(t.router.watching(), []);
  } finally {
    t.done();
  }
});

it('B4: a file over the diff size limit is marked no_diff too_large, its diff never cut short', async () => {
  const t = setup();
  try {
    open(t, 's1');
    await watching(t, 's1');
    const limit = checkLog(t.dirOf('s1'), 'raw').records[0].rec.config.diff_size_limit_bytes;
    fs.writeFileSync(path.join(t.root, 'big.txt'), 'x'.repeat(limit + 1));
    assert.ok(await until(() => t.sentinelMarks('s1').some((m) => m.target.path === 'big.txt')), 'big mark');
    const m = t.sentinelMarks('s1').find((x) => x.target.path === 'big.txt');
    assert.strictEqual(m.detail.no_diff, 'too_large');
    assert.ok(!('diff_ref' in m.detail));
    assert.strictEqual(m.detail.size, limit + 1);
  } finally {
    t.done();
  }
});

it('B4: without the sentinel option the router watches nothing (the unit tests and old callers)', () => {
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  try {
    const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: 't', installKey: KEY, hookSettingsFor: () => [] });
    router.payload({ session_id: 's1', hook_event_name: 'SessionStart', cwd: root }, { channel: 'command' });
    assert.deepStrictEqual(router.watching(), []);
    router.stop('over');
  } finally {
    rmrf(home);
    rmrf(root);
  }
});

it('B4 CLI: intake run watches a session\'s root, so a write there reaches its log as a sentinel mark', async () => {
  const { spawn } = require('child_process');
  const net = require('net');
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const env = { ...process.env, ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0' };
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), 'intake', 'run'], { env, stdio: 'ignore' });
  const paths = require('../src/opon/intake/server').intakePaths(home); // W3e, W4b: a named pipe on Windows, its name read at use
  try {
    assert.ok(await intakeAnswers(home), 'the intake listens');
    await new Promise((resolve, reject) => {
      const c = net.createConnection(paths.sock,() => c.end(JSON.stringify({ op: 'payload', payload: { session_id: 'cli1', hook_event_name: 'SessionStart', cwd: root } }) + '\n'));
      c.on('close', resolve);
      c.on('error', reject);
    });
    const raw = path.join(home, 'sessions', 'cli1', 'raw.jsonl');
    assert.ok(await until(() => fs.existsSync(raw)), 'the session log is made');
    const seen = () => checkLog(path.join(home, 'sessions', 'cli1'), 'raw').records.some((r) => r.rec.source === 'sentinel');
    assert.ok(await awaitWatching(root, seen), 'a write under the root reached the log');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    rmrf(home);
    rmrf(root);
  }
});

// T32 (test 32, LD374): a Sentinel flooded past its limit drops what comes after it, and says so in one gap; the
// closeout's rescan (K2, test/closeout.js) is what finds a dropped change. The limit is 20,000 unless set (WB5; no limit
// before 1.2.1), so a flood of 20 is within it.
// R3c-1 (R3-D32): each wait is on a condition the Sentinel reports (health: nothing pending, not dropping), never a fixed
// sleep, so an operating system that delivers the flood late, under load, does not fail the test; the debounce (2 s) is
// longer than the gap between two batches of one flood's events, so a flood delivered in parts is still one flood.
it('test 32: a Sentinel flooded past its limit (ORUNMILA_SENTINEL_MAX_PENDING) drops what comes after it and writes one gap naming the loss, then recovers; with the default limit (20,000 since 1.2.1, WB5) a flood within it is a mark for every change', async () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  for (const cap of [3, undefined]) {
    const root = fs.realpathSync(tmpDir());
    const out = [];
    const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: KEY, diffOf: unifiedDiff, emit: (r, m) => out.push(m), debounceMs: 2000, maxPending: cap });
    const drained = () => {
      const h = s.health(root);
      return h.pending === 0 && h.dropping === false;
    };
    const files = () => out.filter((m) => m.source === 'sentinel' && /^f[0-9]+\.txt$/.test(m.target.path)).length; // awaitWatching's probes left out
    const gaps = () => out.filter((m) => m.says === 'gap');
    try {
      s.watch(root, 1 << 20);
      assert.ok(await awaitWatching(root, () => out.some((m) => m.source === 'sentinel'), { everyMs: 2500, deadlineMs: 15000 }), 'the watch is live');
      assert.ok(await until(drained, 15000), 'the probes drained: ' + JSON.stringify(s.health(root)));
      out.length = 0;
      for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), `v${i}\n`);
      if (cap) {
        assert.ok(await until(() => gaps().length > 0 && drained(), 15000), 'the flood was named and drained: ' + JSON.stringify(s.health(root)));
        assert.strictEqual(gaps().length, 1, JSON.stringify(gaps()));
        assert.ok(/dropped/.test(gaps()[0].detail.lost) && gaps()[0].detail.root === root, JSON.stringify(gaps()[0]));
        assert.ok(files() <= cap, `${files()} marks for 20 changes`);
        out.length = 0;
        fs.writeFileSync(path.join(root, 'after.txt'), 'later\n');
        assert.ok(await until(() => out.some((m) => m.source === 'sentinel' && m.target.path === 'after.txt') && drained(), 15000), 'once the flood drained, changes are read again');
        out.length = 0;
        for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(root, `g${i}.txt`), `w${i}\n`);
        assert.ok(await until(() => gaps().length > 0 && drained(), 15000), 'the second flood was named and drained');
        assert.strictEqual(gaps().length, 1, 'a second flood is named again');
      } else {
        assert.ok(await until(() => files() === 20 && drained(), 15000), `${files()} marks for 20 changes: ` + JSON.stringify(s.health(root)));
        assert.strictEqual(gaps().length, 0);
      }
    } finally {
      s.stop();
      rmrf(root);
    }
  }
});

it("test 32 at the router (T32, LD374): with sentinelMaxPending, a flood's gap is in the session's log, which verifies intact", async () => {
  const t = setup({ sentinelMaxPending: 3 });
  try {
    open(t, 'fl1');
    assert.ok(await awaitWatching(t.root, () => t.sentinelMarks('fl1').length > 0), 'the watch is live');
    const drained = () => {
      const h = t.router.watchHealth(t.root);
      return h.watchers > 0 && h.pending === 0 && h.dropping === false;
    };
    assert.ok(await until(drained, 8000), 'the probes drained');
    for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(t.root, `f${i}.txt`), `v${i}\n`);
    const gaps = () => t.marks('fl1').filter((m) => m.says === 'gap' && m.detail.root === t.root && /dropped/.test(m.detail.lost));
    assert.ok(await until(() => gaps().length > 0 && drained(), 8000), 'the flood was named and drained');
    assert.strictEqual(gaps().length, 1, JSON.stringify(t.marks('fl1').map((m) => m.says)));
    assert.strictEqual(verifySession(t.dirOf('fl1')).ok, true);
  } finally {
    t.done();
  }
});

it('R3c-1: health(root) says how many folders the watch holds, how many paths wait, whether a flood is being dropped, and how many path events reached it; a root not watched reads all zero', async () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const root = fs.realpathSync(tmpDir());
  const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: KEY, diffOf: () => '', emit: () => {}, debounceMs: 50 });
  try {
    assert.deepStrictEqual(s.health(root), { watchers: 0, pending: 0, dropping: false, raw: 0 }, 'not watched');
    s.watch(root, 1 << 20);
    assert.deepStrictEqual(Object.keys(s.health(root)).sort(), ['dropping', 'pending', 'raw', 'watchers']);
    assert.ok(await awaitWatching(root, () => s.health(root).raw > 0), 'a write reached the Sentinel as a path event');
    assert.ok(await until(() => s.health(root).pending === 0), 'and drained');
  } finally {
    s.stop();
    rmrf(root);
  }
});

// SG1 (the Sentinel stop-gap experiment, 2026-12-07, research/sentinel-stop-gap-2026-12-07/; O: "When the intake is
// stopped, a write from its last split second is dropped. It should be recorded first."): close() cleared every path
// still waiting out its debounce without recording it. A stop now records each one first, and the router does it before
// each session's watch row says the watch exited; the server lets file events already queued reach the Sentinel first.
it('SG1: a Sentinel stopped with a change still in its debounce records the change first', async () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  const root = fs.realpathSync(tmpDir());
  const out = [];
  const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: KEY, diffOf: unifiedDiff, emit: (r, m) => out.push(m), debounceMs: 2000 });
  try {
    s.watch(root, 1 << 20);
    assert.ok(await awaitWatching(root, () => s.health(root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    assert.ok(await until(() => s.health(root).pending === 0, 15000), 'the probes drained');
    out.length = 0;
    fs.writeFileSync(path.join(root, 'last.txt'), 'last\n');
    assert.ok(await until(() => s.health(root).pending > 0, 15000), 'the change is waiting out its debounce');
    s.stop();
    const m = out.find((x) => x.source === 'sentinel' && x.target.path === 'last.txt');
    assert.ok(m, 'recorded at the stop: ' + JSON.stringify(out));
    assert.strictEqual(m.says, 'created');
    assert.strictEqual(m.detail.fingerprint, sha(Buffer.from('last\n')));
    assert.deepStrictEqual(s.roots(), [], 'and the watch closed');
  } finally {
    s.stop();
    rmrf(root);
  }
});

it("SG1: the router's stop records a pending change in the session's log before the watch row says the watch exited", async () => {
  const t = setup({ sentinelDebounceMs: 2000, watchRows: true });
  try {
    open(t, 'sg1');
    assert.ok(await awaitWatching(t.root, () => t.router.watchHealth(t.root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    assert.ok(await until(() => t.router.watchHealth(t.root).pending === 0, 15000), 'the probes drained');
    fs.writeFileSync(path.join(t.root, 'last.txt'), 'last\n');
    assert.ok(await until(() => t.router.watchHealth(t.root).pending > 0, 15000), 'the change is waiting out its debounce');
    t.router.stop('stopped right after a write');
    const ms = t.marks('sg1');
    const at = ms.findIndex((m) => m.source === 'sentinel' && m.target.path === 'last.txt');
    const exited = ms.findIndex((m) => m.target && m.target.kind === 'process' && m.target.name === 'sentinel' && m.says === 'exited');
    assert.ok(at >= 0, 'recorded: ' + JSON.stringify(ms.map((m) => [m.source, m.says, m.target && m.target.path])));
    assert.ok(exited > at, `before the watch exited (${at}, ${exited})`);
    assert.strictEqual(verifySession(t.dirOf('sg1')).ok, true);
  } finally {
    rmrf(t.home);
    rmrf(t.root);
  }
});

it("SG1: the intake server's stop lets a file event already queued reach the Sentinel, so a write made just before the stop is recorded", async () => {
  const { createServer } = require('../src/opon/intake/server');
  const t = setup({ watchRows: true });
  const server = createServer({ home: t.home, router: t.router, stopSettleMs: 1000 });
  try {
    const started = await server.start();
    assert.strictEqual(started.ok, true, JSON.stringify(started));
    open(t, 'sg1s');
    assert.ok(await awaitWatching(t.root, () => t.router.watchHealth(t.root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    assert.ok(await until(() => t.router.watchHealth(t.root).pending === 0, 15000), 'the probes drained');
    fs.writeFileSync(path.join(t.root, 'last.txt'), 'last\n');
    await server.stop('stopped in the same moment as a write'); // the same tick: the file event is still queued
    const ms = t.marks('sg1s');
    const at = ms.findIndex((m) => m.source === 'sentinel' && m.target.path === 'last.txt');
    const exited = ms.findIndex((m) => m.target && m.target.kind === 'process' && m.target.name === 'sentinel' && m.says === 'exited');
    assert.ok(at >= 0 && exited > at, `recorded before the watch exited (${at}, ${exited})`);
  } finally {
    await server.stop('test over');
    rmrf(t.home);
    rmrf(t.root);
  }
});

// SG2 end to end (the experiment's 5 s run, research/sentinel-stop-gap-2026-12-07/starve.js): the intake's own thread
// blocked right after a write, its heartbeat due during the block and run before the file event is delivered. Before,
// the write's odù sealed with the Sentinel at saw_nothing (R11) and the late Sentinel mark opened an unexplained one (R6).
it("SG2: a write whose Sentinel mark the intake could only deliver after a 5 s stall of its own thread is one odù, both witnesses saw it; the stall is still named at the closeout", async () => {
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: KEY, hookSettingsFor: () => [], sentinel: true, baseline: true, judge: true, watchRows: true }); // the judge: BB5a names the stall
  const send = (p) => router.payload({ session_id: 'sg2', cwd: root, transcript_path: path.join(home, 't.jsonl'), ...p }, { channel: 'command' });
  const pollFor = async (ms, every = 100) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) router.poll();
  };
  try {
    send({ hook_event_name: 'SessionStart', source: 'startup' });
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'write x.txt' });
    assert.ok(await awaitWatching(root, () => router.watchHealth(root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    await pollFor(2000); // the probes' marks settle and seal
    const header = checkLog(path.join(home, 'sessions', 'sg2'), 'raw').records[0].rec;
    assert.strictEqual(header.config.stall_hold, true, 'the header says the stall rule applies');
    const file = path.join(root, 'x.txt');
    const call = { tool_name: 'Write', tool_input: { file_path: file, content: 'hello\n' }, tool_use_id: 'toolu_sg2_1' };
    send({ hook_event_name: 'PreToolUse', ...call });
    fs.writeFileSync(file, 'hello\n');
    send({ hook_event_name: 'PostToolUse', ...call, tool_response: { success: true } });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000); // the intake's own thread, busy
    router.poll(); // the heartbeat due during the block runs before the file event is delivered
    await pollFor(2000);
    send({ hook_event_name: 'Stop' });
    send({ hook_event_name: 'SessionEnd', reason: 'exit' });
    await pollFor(6000, 200); // the lag grace, then the closeout
    const dir = path.join(home, 'sessions', 'sg2');
    const odus = fs.readFileSync(path.join(dir, 'odu.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((o) => o.record === 'odu' && o.target && o.target.kind === 'file' && o.target.path === 'x.txt');
    assert.deepStrictEqual(odus.map((o) => [o.witness_status.glove.status, o.witness_status.sentinel.status, o.attribution, o.conflicts.map((c) => c.kind)]), [['saw', 'saw', 'explained', []]]);
    const raw = checkLog(dir, 'raw').records.map((r) => r.rec);
    assert.ok(raw.some((m) => m.says === 'gap' && m.detail && /^no record for [0-9]+ ms while the intake held this session/.test(m.detail.lost)), 'the closeout still names the stall');
    assert.strictEqual(verifySession(dir).ok, true, verifySession(dir).words);
  } finally {
    router.stop('test over');
    rmrf(home);
    rmrf(root);
  }
});

// SG2c (the close-out cold verify of 61122f6, 2026-12-07): the same stall, but a hook's payload is the first thing the
// intake handles after it, before its heartbeat runs. Before, that mark moved time across the hole and sealed the write's
// odù (the stall rule needs the intake's own tick), so the one write split in two again (R11, R6).
it("SG2c: when a hook's payload is the first thing the intake handles after a 5 s stall of its own thread, the tick it owed comes first, and the write is still one odù", async () => {
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: KEY, hookSettingsFor: () => [], sentinel: true, baseline: true, judge: true, watchRows: true });
  const send = (p) => router.payload({ session_id: 'sg2c', cwd: root, transcript_path: path.join(home, 't.jsonl'), ...p }, { channel: 'command' });
  const pollFor = async (ms, every = 100) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) router.poll();
  };
  try {
    send({ hook_event_name: 'SessionStart', source: 'startup' });
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'write x.txt' });
    assert.ok(await awaitWatching(root, () => router.watchHealth(root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    await pollFor(2000);
    const file = path.join(root, 'x.txt');
    const call = { tool_name: 'Write', tool_input: { file_path: file, content: 'hello\n' }, tool_use_id: 'toolu_sg2c_1' };
    send({ hook_event_name: 'PreToolUse', ...call });
    fs.writeFileSync(file, 'hello\n');
    send({ hook_event_name: 'PostToolUse', ...call, tool_response: { success: true } });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000); // the intake's own thread, busy
    send({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'true' }, tool_use_id: 'toolu_sg2c_2' }); // before any heartbeat
    await pollFor(2000);
    send({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'true' }, tool_use_id: 'toolu_sg2c_2', tool_response: { stdout: '', stderr: '', interrupted: false } });
    send({ hook_event_name: 'Stop' });
    send({ hook_event_name: 'SessionEnd', reason: 'exit' });
    await pollFor(6000, 200);
    const dir = path.join(home, 'sessions', 'sg2c');
    const raw = checkLog(dir, 'raw').records.map((r) => r.rec);
    const bash = raw.findIndex((m) => m.cause_hint === 'toolu_sg2c_2');
    assert.ok(bash > 0 && raw[bash - 1].says === 'tick' && raw[bash - 1].source === 'process' && !raw[bash - 1].target, 'the owed tick is written before the hook\'s mark: ' + JSON.stringify(raw.slice(Math.max(0, bash - 2), bash + 1).map((m) => [m.source, m.says])));
    const odus = fs.readFileSync(path.join(dir, 'odu.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((o) => o.record === 'odu' && o.target && o.target.kind === 'file' && o.target.path === 'x.txt');
    assert.deepStrictEqual(odus.map((o) => [o.witness_status.glove.status, o.witness_status.sentinel.status, o.attribution, o.conflicts.map((c) => c.kind)]), [['saw', 'saw', 'explained', []]]);
    assert.ok(raw.some((m) => m.says === 'gap' && m.detail && /^no record for [0-9]+ ms while the intake held this session/.test(m.detail.lost)), 'the closeout still names the stall');
    assert.strictEqual(verifySession(dir).ok, true, verifySession(dir).words);
  } finally {
    router.stop('test over');
    rmrf(home);
    rmrf(root);
  }
});

it('RN-F01: a replaced watched directory captures later edits with both Sentinel entry points', async () => {
  const { startSentinel } = require('../src/capture/fs-sentinel');
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const { readAll } = require('../src/store/eventlog');
  for (const mode of ['standalone', 'intake']) {
    const base = tmpDir();
    const previous = process.env.ORUNMILA_HOME;
    process.env.ORUNMILA_HOME = path.join(base, 'home');
    const root = path.join(base, 'project');
    const dir = path.join(root, 'src');
    const file = path.join(dir, 'value.txt');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, 'original\n');
    const marks = [];
    const s = mode === 'standalone' ? startSentinel({ root, log: () => {} }) : createSentinels({
      clock: () => ({ wall: new Date().toISOString(), mono: String(process.hrtime.bigint()) }),
      key: Buffer.alloc(32, 1), diffOf: require('../src/reconcile/difftool').unifiedDiff, emit: (_root, mark) => marks.push(mark),
    });
    if (mode === 'intake') s.watch(root, 1024 * 1024);
    const rel = 'src/value.txt';
    const observations = () => mode === 'standalone'
      ? readAll().filter((e) => e.type === 'file_write' && slash(e.rel_path) === rel)
        .map((e) => ({ kind: e.change_kind, hash: e.hash_after }))
      : marks.filter((m) => m.source === 'sentinel' && m.target?.path === rel)
        .map((m) => ({ kind: m.says === 'deleted' ? 'delete' : 'write', hash: m.detail.fingerprint?.slice(7) }));
    async function observed(after, predicate, stage) {
      for (let i = 0; i < 160; i++) {
        const index = observations().findIndex((row, index) => index > after && predicate(row));
        if (index >= 0) return index;
        await sleep(25);
      }
      assert.fail(`${mode}: expected ${stage} for ${rel}`);
    }
    const writes = (bytes) => {
      const expected = require('crypto').createHash('sha256').update(bytes).digest('hex');
      return (row) => row.hash === expected;
    };
    try {
      // RNF01b: the first edit waits until the watch delivers events, as every other Sentinel test here does; fs.watch can
      // return before the OS delivers them, and under load the edit was lost (2 of 3 loaded runs).
      const probeRel = (p) => slash(path.relative(root, p));
      const probeSeen = (p) => (mode === 'standalone' ? readAll().some((e) => e.type === 'file_write' && slash(e.rel_path) === probeRel(p)) : marks.some((m) => m.source === 'sentinel' && m.target?.path === probeRel(p)));
      assert.ok(await awaitWatching(dir, probeSeen, { everyMs: 300, deadlineMs: 15000 }), `${mode}: the watch is live`);
      fs.writeFileSync(file, 'normal edit\n');
      const initial = await observed(-1, writes('normal edit\n'), 'initial edit');
      fs.rmSync(dir, { recursive: true });
      const removed = await observed(initial, (row) => row.kind === 'delete', 'deletion');
      fs.mkdirSync(dir);
      fs.writeFileSync(file, 'recreated\n');
      const recreated = await observed(removed, writes('recreated\n'), 'recreated content');
      fs.writeFileSync(file, 'later edit\n');
      await observed(recreated, writes('later edit\n'), 'edit after reattachment');
    } finally {
      s.stop();
      if (previous === undefined) delete process.env.ORUNMILA_HOME;
      else process.env.ORUNMILA_HOME = previous;
      rmrf(base);
    }
  }
});


it('RN-F01: a parent deletion notification leaves the child watcher time to report its file', () => {
  const { EventEmitter } = require('events');
  const { createWalker } = require('../src/capture/fs-sentinel/walker');
  const root = tmpDir();
  const dir = path.join(root, 'src');
  const file = path.join(dir, 'value.txt');
  const calls = new Map();
  const seen = [];
  const originalWatch = fs.watch;
  const originalStat = fs.statSync;
  fs.mkdirSync(dir);
  fs.writeFileSync(file, 'first');
  // Model immediate reuse of a directory's device and inode.
  fs.statSync = (entry, ...options) => {
    const stat = originalStat(entry, ...options);
    if (entry === dir) Object.assign(stat, { dev: 1, ino: 1, birthtimeMs: 1 });
    return stat;
  };
  fs.watch = (dir, _options, callback) => {
    const watcher = new EventEmitter();
    let closed = false;
    watcher.close = () => { closed = true; watcher.emit('close'); };
    calls.set(dir, (name) => { if (!closed) callback('rename', name); });
    return watcher;
  };
  const walker = createWalker({ root, isIgnored: () => false, onPath: (p) => seen.push(p), onError: (err) => { throw err; } });
  try {
    assert.deepStrictEqual(walker.start(), [file]);
    const oldChild = calls.get(dir);
    fs.rmSync(dir, { recursive: true });
    calls.get(root)('src');
    calls.get(dir)('value.txt');
    assert.deepStrictEqual(seen, [dir, file], 'a queued child deletion must still reach the hash store');
    fs.mkdirSync(dir);
    fs.writeFileSync(file, 'recreated');
    calls.get(root)('src');
    assert.notStrictEqual(calls.get(dir), oldChild, 'a reported deletion invalidates even a recycled directory identity');
    oldChild('value.txt');
    assert.deepStrictEqual(seen, [dir, file, file], 'the old watcher retires after reattachment');
    calls.get(dir)('value.txt');
    assert.deepStrictEqual(seen, [dir, file, file, file], 'the new watcher reports the next file event');
  } finally {
    walker.close();
    fs.watch = originalWatch;
    fs.statSync = originalStat;
    rmrf(root);
  }
});

// RN-F01w (the 1.2.0 release's first Windows run, 2026-12-09: RN-F01 failed on all six Windows jobs, "standalone:
// expected deletion"): on Windows a watched folder's own watch can end, when the folder is removed, before it reports the
// files in it; only the parent's "src" arrives. Each Sentinel then records the deletion of every file it held under the
// vanished folder. Modelled here with a watch that never reports the child, so it runs on every OS.
it('RN-F01w: a removed folder whose own watch reports nothing still records each file it held as deleted, in both Sentinels', async () => {
  const { EventEmitter } = require('events');
  const { startSentinel } = require('../src/capture/fs-sentinel');
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const { readAll } = require('../src/store/eventlog');
  const originalWatch = fs.watch;
  for (const mode of ['standalone', 'intake']) {
    const base = tmpDir();
    const previous = process.env.ORUNMILA_HOME;
    process.env.ORUNMILA_HOME = path.join(base, 'home');
    fs.mkdirSync(path.join(base, 'project'));
    const root = fs.realpathSync(path.join(base, 'project'));
    const dir = path.join(root, 'src');
    fs.mkdirSync(path.join(dir, 'deep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'value.txt'), 'original\n');
    fs.writeFileSync(path.join(dir, 'deep', 'more.txt'), 'more\n');
    fs.writeFileSync(path.join(root, 'srcfile.txt'), 'a neighbour whose name starts the same\n');
    const calls = new Map();
    fs.watch = (d, _options, callback) => {
      const watcher = new EventEmitter();
      watcher.close = () => watcher.emit('close');
      calls.set(d, (name) => callback('rename', name));
      return watcher;
    };
    const marks = [];
    let s;
    try {
      s = mode === 'standalone' ? startSentinel({ root, log: () => {} }) : createSentinels({
        clock: () => ({ wall: new Date().toISOString(), mono: String(process.hrtime.bigint()) }),
        key: Buffer.alloc(32, 1), diffOf: require('../src/reconcile/difftool').unifiedDiff, emit: (_root, mark) => marks.push(mark),
      });
      if (mode === 'intake') s.watch(root, 1024 * 1024);
      fs.rmSync(dir, { recursive: true });
      calls.get(root)('src'); // the only event: the folder's own watch reports nothing
      await sleep(400);
      const deleted = mode === 'standalone'
        ? readAll().filter((e) => e.type === 'file_write' && e.change_kind === 'delete').map((e) => slash(e.rel_path))
        : marks.filter((m) => m.source === 'sentinel' && m.says === 'deleted').map((m) => m.target.path);
      assert.deepStrictEqual(deleted.sort(), ['src/deep/more.txt', 'src/value.txt'], `${mode}: each file the folder held, and nothing beside it`);
    } finally {
      if (s) s.stop();
      fs.watch = originalWatch;
      if (previous === undefined) delete process.env.ORUNMILA_HOME;
      else process.env.ORUNMILA_HOME = previous;
      rmrf(base);
    }
  }
});

// SG1b, SG2b (Fable's cold check of e7105d7, 2026-12-07): a session's release flushes too, a change that cannot be
// recorded at the stop is named and the stop goes on, two stops share one, and the stall rule needs the intake's own tick.
it("SG1b: a session's release records a change still in its debounce in that session's log, before its watch row exits and its release note", async () => {
  const t = setup({ releaseMs: 2000, sentinelDebounceMs: 30000, watchRows: true });
  try {
    open(t, 'sg1r');
    assert.ok(await awaitWatching(t.root, () => t.router.watchHealth(t.root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    // the probes wait out the long debounce too: write the change, then let the release come
    fs.writeFileSync(path.join(t.root, 'last.txt'), 'last\n');
    assert.ok(await until(() => t.router.watchHealth(t.root).pending > 0, 15000), 'the change is waiting out its debounce');
    await sleep(2100);
    t.router.poll(); // quiet past releaseMs: released
    const ms = t.marks('sg1r');
    const at = ms.findIndex((m) => m.source === 'sentinel' && m.target.path === 'last.txt');
    const exited = ms.findIndex((m) => m.target && m.target.kind === 'process' && m.target.name === 'sentinel' && m.says === 'exited');
    const note = ms.findIndex((m) => m.target && m.target.kind === 'process' && m.target.name === 'intake' && m.says === 'exited');
    assert.ok(at >= 0, 'recorded: ' + JSON.stringify(ms.map((m) => [m.source, m.says, m.target && (m.target.path || m.target.name)])));
    assert.ok(exited > at && note > exited, `before the watch exited and the release note (${at}, ${exited}, ${note})`);
    assert.deepStrictEqual(t.router.watching(), [], 'and the watch closed');
  } finally {
    t.done();
  }
});

it('SG1b: a change that cannot be recorded at the stop is named in a gap, and every other waiting change is still recorded', async () => {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  const root = fs.realpathSync(tmpDir());
  const out = [];
  const diffOf = (a, b, rel) => {
    if (rel === 'bad.txt') throw new Error('made-up failure');
    return unifiedDiff(a, b, rel);
  };
  const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: KEY, diffOf, emit: (r, m) => out.push(m), debounceMs: 30000 });
  try {
    fs.writeFileSync(path.join(root, 'bad.txt'), 'one\n');
    fs.writeFileSync(path.join(root, 'good.txt'), 'one\n');
    s.watch(root, 1 << 20);
    assert.ok(await awaitWatching(root, () => s.health(root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    s.stop(); // the probes, recorded
    out.length = 0;
    s.watch(root, 1 << 20);
    const both = () => {
      // written until the watch reports them: a watch just begun may not deliver yet (macOS), which is not what this test is about
      for (const f of ['bad.txt', 'good.txt']) fs.writeFileSync(path.join(root, f), 'two\n');
      return s.health(root).pending >= 2;
    };
    assert.ok(await until(both, 15000), 'both wait out their debounce');
    s.stop();
    const gap = out.find((m) => m.says === 'gap');
    assert.ok(gap && gap.detail.lost.startsWith('a change to bad.txt still waiting when the watch ended: it could not be recorded (made-up failure)'), JSON.stringify(out));
    assert.ok(out.some((m) => m.source === 'sentinel' && m.target.path === 'good.txt' && m.says === 'modified'), 'the other change is recorded: ' + JSON.stringify(out));
    assert.deepStrictEqual(s.roots(), [], 'and the watch closed');
  } finally {
    s.stop();
    rmrf(root);
  }
});

it("SG1b: a second stop while the first waits out its settle shares it: one closing note, the same answer; the heartbeat goes on through the wait", async () => {
  const { createServer } = require('../src/opon/intake/server');
  const t = setup({});
  const server = createServer({ home: t.home, router: t.router, stopSettleMs: 1200, pollMs: 10 });
  try {
    assert.strictEqual((await server.start()).ok, true);
    open(t, 'sg1d');
    t.router.payload({ session_id: 'sg1d', hook_event_name: 'UserPromptSubmit', prompt: 'hold me', cwd: t.root }, { channel: 'command' }); // a mark written: the session is held
    const [a, b] = await Promise.all([server.stop('first'), server.stop('second')]);
    assert.ok(a && a === b, 'the same answer: ' + JSON.stringify([a, b]));
    const notes = t.marks('sg1d').filter((m) => m.target && m.target.kind === 'process' && m.target.name === 'intake' && m.says === 'exited');
    assert.deepStrictEqual(notes.map((m) => m.detail.reason), ['first'], 'one closing note, the first stop\'s reason');
    const ticks = t.marks('sg1d').filter((m) => m.source === 'process' && m.says === 'tick' && !m.target);
    assert.ok(ticks.length >= 1, 'the session ticked while the stop waited (its prompt was the last mark before it)');
    assert.strictEqual(await server.stop('third'), null, 'once stopped, a stop finds nothing to stop');
  } finally {
    await server.stop('test over');
    rmrf(t.home);
    rmrf(t.root);
  }
});

// SG1c (the close-out cold verify of 61122f6): a second stop during the settle wait was shared, its signal dropped, so a
// stop no one asked for (TE2) that came while an asked stop settled left no intake_stop tampered mark.
it("SG1c: a stop by a signal that comes while an asked stop waits out its settle is still recorded: the tampered mark names the signal, before the one closing note", async () => {
  const { createServer } = require('../src/opon/intake/server');
  const t = setup({});
  const server = createServer({ home: t.home, router: t.router, stopSettleMs: 800, pollMs: 10 });
  try {
    assert.strictEqual((await server.start()).ok, true);
    open(t, 'sg1c');
    t.router.payload({ session_id: 'sg1c', hook_event_name: 'UserPromptSubmit', prompt: 'hold me', cwd: t.root }, { channel: 'command' });
    await Promise.all([server.stop('asked'), server.stop('stopped by SIGTERM', { signal: 'SIGTERM' })]);
    const ms = t.marks('sg1c');
    const stop = ms.findIndex((m) => m.says === 'tampered' && m.detail.what === 'intake_stop');
    const note = ms.findIndex((m) => m.target && m.target.kind === 'process' && m.target.name === 'intake' && m.says === 'exited');
    assert.ok(stop >= 0, 'the signal is recorded: ' + JSON.stringify(ms.map((m) => [m.says, m.detail && m.detail.what])));
    assert.strictEqual(ms[stop].detail.signal, 'SIGTERM');
    assert.ok(note > stop, 'before the closing note');
    assert.deepStrictEqual(ms.filter((m) => m.says === 'exited' && m.target && m.target.name === 'intake').map((m) => m.detail.reason), ['asked'], 'one closing note, the first stop\'s reason');
  } finally {
    await server.stop('test over');
    rmrf(t.home);
    rmrf(t.root);
  }
});

runAll('intake-sentinel');
