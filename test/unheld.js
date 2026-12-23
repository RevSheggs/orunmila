// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/unheld.js — a folder the watch did not hold is time not watched (1.3.0, UH). A sweep that finds a folder the watch
 * had missed, and a folder the system would not let it watch (Linux's limit on watches, say), were told in words alone:
 * the proof read the project as watched all along. The words now come with the folders and the time (`detail.unheld` on
 * the intake's gap, an `unheld` row from watch-fs), and the proof reads that time as not watched, by one rule on both routes.
 *
 * Every OS: a watch refused is a stand-in for fs.watch, so the test does not lean on any system's own limit.
 */

const crypto = require('crypto');
const EventEmitter = require('events');
const { assert, fs, path, tmpDir, rmrf, sleep, it, runAll } = require('./helpers');
const { createWalker } = require('../src/capture/fs-sentinel/walker');
const { createSentinels } = require('../src/opon/intake/sentinel');
const { nowMono } = require('../src/opon/intake/mono');
const { unifiedDiff } = require('../src/reconcile/difftool');
const { watchProof, provenVerdict } = require('../src/opon/watch/proof');
const { watchFromEvents } = require('../src/opon/watch/from-events');
const { compile } = require('../src/verify/schema');
const { makeLog, M, ns: at, wall } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');
const { trailFromSessionFolder } = require('../src/trail/from-marks');

const checkMark = compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8')));
const T0 = Date.parse('2026-12-23T10:00:00.000Z');
const S = 1000;
const iso = (s) => new Date(T0 + s * S).toISOString();
const ns = (s) => String(BigInt(T0 + s * S) * 1000000n);

/** `fn` with every watch a stand-in that reports nothing, and one of a folder named `name` refused with `code` while `state.on`. */
function refusing(name, code, fn) {
  const real = fs.watch;
  const state = { on: true };
  fs.watch = (p) => {
    if (state.on && path.basename(String(p)) === name) throw Object.assign(new Error(`${code}: made up`), { code });
    return Object.assign(new EventEmitter(), { close: () => {} });
  };
  try {
    return fn(state);
  } finally {
    fs.watch = real;
  }
}

/** The intake's Sentinel over `root`: the gaps it wrote, and itself. */
function sentinels({ sweepMs = 0 } = {}) {
  const gaps = [];
  const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: crypto.randomBytes(32), diffOf: unifiedDiff, emit: (_, m) => m.says === 'gap' && gaps.push(m), settleMs: 0, sweepMs });
  return { s, gaps };
}

// A session's log: the project watched for 100 s, the agent's edit at 50 s, and `more`.
const row = (says, s, root = '/p', extra = {}) => ({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says, mono_ns: ns(s), observed_at: iso(s), detail: { root, watchers: 3, ...(says === 'started' ? { beat_ms: 60000, watched_as: root === '/p' ? 'project' : 'worktree' } : {}), ...extra } });
const edit = (s) => ({ source: 'hook', target: { kind: 'file', path: 'a.txt' }, says: 'modified', mono_ns: ns(s), observed_at: iso(s), detail: {} });
const lost = (s, unheld, root = '/p') => ({ source: 'process', target: null, says: 'gap', mono_ns: ns(s), observed_at: iso(s), detail: { lost: 'made up', root, unheld } });
const log = (...more) => [row('started', 0), edit(50), ...more, row('exited', 100)];
const proof = (marks, opts) => watchProof({ header: { project_root: '/p' }, marks }, opts);

it('UH1: a folder the watch did not hold for a time leaves the session unproven, with the folder and the time said', () => {
  const plain = proof(log());
  assert.deepStrictEqual([plain.proven, plain.unheld], [true, undefined], 'control');
  const p = proof(log(lost(60, { folders: ['src/new'], since: iso(10), until: iso(60) })));
  assert.deepStrictEqual([p.proven, p.why], [false, 'unheld']);
  assert.strictEqual(provenVerdict('clean', p, 1), 'unproven');
  assert.deepStrictEqual(p.unheld, [{ root: '/p', folders: ['src/new'], more: 0, since: iso(10), until: iso(60) }]);
  assert.strictEqual(p.sentence, `Watcher: down for part of the project: the watch did not hold src/new from ${iso(10)} to ${iso(60)}, so a change there then that it did not record cannot be told from a change that did not happen.`);
  const open = proof(log(lost(20, { folders: ['a', 'b'], more: 5, since: iso(20), until: null })));
  assert.strictEqual(open.why, 'unheld');
  assert.ok(open.sentence.includes(`did not hold a, b and 5 more from ${iso(20)} on, so`), open.sentence);
});

it('UH2: a gap with no such field, one of another folder, or one not well formed, leaves the project proven', () => {
  for (const g of [
    { ...lost(20, undefined) },
    lost(20, { folders: ['x'], since: iso(1), until: iso(2) }, '/elsewhere'),
    lost(20, { folders: 'x', since: iso(1), until: null }),
    lost(20, { folders: ['x'], since: 'not a time', until: null }),
    lost(20, null),
  ]) assert.strictEqual(proof(log(g)).proven, true, JSON.stringify(g.detail));
});

it('UH3: a folder the agent worked in, inside a watched worktree, is not watched while the watch did not hold it, and is before and after', () => {
  const marks = (u) => log(row('started', 0, '/wt'), ...(u ? [lost(60, u, '/wt')] : []), row('exited', 100, '/wt'));
  const worked = (s, dir) => ({ events: [{ type: 'command_run', source: 'hook', cwd: dir, command: `cd ${dir} && make`, ts: iso(s) }], real: (p) => p });
  const un = (u, s, dir) => proof(marks(u), { worked: worked(s, dir) }).worked_unwatched;
  const u = { folders: ['lib'], since: iso(10), until: iso(60) };
  assert.deepStrictEqual(un(null, 30, '/wt/lib'), [], 'control');
  assert.deepStrictEqual(un(u, 30, '/wt/lib'), ['/wt/lib']);
  assert.deepStrictEqual(un(u, 30, '/wt/lib/deep'), ['/wt/lib/deep']);
  assert.deepStrictEqual(un(u, 30, '/wt/library'), [], 'a folder whose name only begins alike');
  assert.deepStrictEqual([un(u, 5, '/wt/lib'), un(u, 70, '/wt/lib')], [[], []], 'before and after');
  assert.deepStrictEqual(un({ ...u, until: null }, 90, '/wt/lib'), ['/wt/lib'], 'and to the end when nothing ended it');
  assert.deepStrictEqual(un({ ...u, more: 1 }, 30, '/wt/other'), ['/wt/other'], 'folders past the list could be any');
});

it('UH4: the intake writes the folders and the time with the gap of a sweep, and of a watch the system refused', async () => {
  const root = fs.realpathSync(tmpDir('unheld-intake'));
  fs.mkdirSync(path.join(root, 'sub'));
  const before = Date.now();
  const { s, gaps } = sentinels({ sweepMs: 50 });
  try {
    refusing('sub', 'ENOSPC', () => s.watch(root, 65536));
    assert.strictEqual(gaps.length, 1, JSON.stringify(gaps));
    const u = gaps[0].detail.unheld;
    assert.deepStrictEqual([u.folders, u.until], [['sub'], null]);
    assert.ok(Date.parse(u.since) >= before && Date.parse(u.since) <= Date.now(), u.since);
    assert.deepStrictEqual(s.joinWords(root), [{ lost: gaps[0].detail.lost, unheld: u }], 'a session that joins is told the same');
    for (let i = 0; i < 100 && gaps.length < 2; i++) await sleep(50); // it may be watched now: the next sweep does
    const swept = gaps[1].detail.unheld;
    assert.deepStrictEqual([swept.folders, typeof swept.since, typeof swept.until], [['sub'], 'string', 'string']);
    assert.ok(swept.since <= swept.until);
    for (const g of gaps) {
      const m = { ...g, session_id: 'made-up', seq: 1 };
      const errs = checkMark(m).filter((e) => /unheld/.test(JSON.stringify(e)));
      assert.deepStrictEqual(errs, [], JSON.stringify(errs));
    }
  } finally {
    s.stop();
  }
  rmrf(root);
});

it('UH5: a folder the user may not look into, or gone by then, is named in words alone, and the session stays proven', () => {
  for (const code of ['EACCES', 'EPERM', 'ENOENT']) {
    const root = fs.realpathSync(tmpDir('unheld-private'));
    fs.mkdirSync(path.join(root, 'sub'));
    refusing('sub', code, () => {
      const { s, gaps } = sentinels();
      s.watch(root, 65536);
      s.stop();
      assert.deepStrictEqual(gaps.map((g) => 'unheld' in g.detail), [false], code);
    });
    rmrf(root);
  }
});

it('UH6: a refusal over by the time it is named gives the time it lasted from, and ends', () => {
  const root = fs.realpathSync(tmpDir('unheld-past'));
  const sub = path.join(root, 'sub');
  fs.mkdirSync(sub);
  const errs = [];
  refusing('sub', 'EMFILE', (state) => {
    const w = createWalker({ root, isIgnored: (r) => r.startsWith('spacer'), onPath: () => {}, onError: (e) => errs.push(e), settleMs: 0, sweepMs: 0 });
    w.start();
    for (const [i, on] of [false, true, false].entries()) {
      state.on = on;
      fs.rmdirSync(sub);
      fs.mkdirSync(path.join(root, `spacer${i}`));
      fs.mkdirSync(sub);
      w.attach(sub);
    }
    w.sweep();
    w.close();
  });
  assert.deepStrictEqual(errs.map((e) => [e.past === true, e.unheld.folder, e.unheld.until === null]), [[false, 'sub', true], [true, 'sub', false]]);
  assert.ok(errs[1].unheld.since <= errs[1].unheld.until);
  rmrf(root);
});

/** watch-fs on a home of its own; `fn` gets it, its root and what it wrote. */
function watchFs(fn) {
  const home = tmpDir('unheld-home');
  const root = fs.realpathSync.native(tmpDir('unheld-fs'));
  const was = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = home;
  for (const m of ['../src/store/eventlog', '../src/capture/fs-sentinel']) delete require.cache[require.resolve(m)];
  const eventlog = require('../src/store/eventlog');
  const { startSentinel } = require('../src/capture/fs-sentinel');
  try {
    fs.mkdirSync(path.join(root, 'sub'));
    fn({ root, eventlog, start: () => startSentinel({ root, log: () => {}, settleMs: 0, sweepMs: 0, rows: { beatMs: 60000 } }) });
  } finally {
    if (was === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = was;
    for (const m of ['../src/store/eventlog', '../src/capture/fs-sentinel']) delete require.cache[require.resolve(m)];
    rmrf(home);
    rmrf(root);
  }
}

it("UH7: watch-fs writes an `unheld` row after its started row, and a session the hooks recorded reads unproven for it", () => {
  watchFs(({ root, eventlog, start }) => refusing('sub', 'ENOSPC', (state) => {
    const session = () => {
      eventlog.append({ session_id: 's', type: 'command_run', source: 'hook', agent: 'claude-code', command: 'ls', cwd: root });
      return watchFromEvents(eventlog.readAll(), 's');
    };
    const sen = start();
    const p = session();
    const rows = eventlog.readAll().filter((e) => e.type === 'sentinel_watch');
    assert.deepStrictEqual(rows.map((r) => r.says), ['started', 'unheld']);
    assert.deepStrictEqual([rows[1].root, rows[1].folders, rows[1].until], [root, ['sub'], null]);
    assert.deepStrictEqual([p.proven, p.why, p.unheld[0].folders], [false, 'unheld', ['sub']]);
    state.on = false;
    sen.walker.sweep();
    assert.strictEqual(typeof eventlog.readAll().filter((e) => e.says === 'unheld')[1].until, 'string', 'the sweep that found it writes the time it was not held');
    sen.stop();
  }));
});

it('UH8: on the hooks\' route a folder missed in another run, or at another time, does not count against a session', () => {
  const w = (says, s, extra = {}) => ({ type: 'sentinel_watch', source: 'fs-sentinel', session_id: null, says, root: '/p-made-up', watchers: 2, beat_ms: 60000, ts: iso(s), ...extra });
  const ran = (s) => ({ type: 'command_run', source: 'hook', session_id: 's', command: 'ls', cwd: '/p-made-up', ts: iso(s) });
  const un = (s, since, until) => w('unheld', s, { folders: ['x'], since: iso(since), until: until === null ? null : iso(until) });
  const why = (...events) => watchFromEvents(events, 's').why;
  assert.strictEqual(why(w('started', 0), un(1, 1, null), ran(50), ran(60)), 'unheld', 'control: open, and the session inside it');
  assert.strictEqual(why(w('started', 0), un(1, 1, null), w('exited', 20), w('started', 30), ran(50), ran(60)), null, 'ended with its run');
  assert.strictEqual(why(w('started', 0), un(1, 1, null), w('started', 30), ran(50), ran(60)), null, 'a run that ended without a word: the next one ends it');
  assert.strictEqual(why(w('started', 0), un(20, 5, 20), ran(50), ran(60)), null, 'over before the session');
  assert.strictEqual(why(w('started', 0), ran(50), ran(60), un(80, 70, 80)), null, 'after it');
  assert.strictEqual(why(w('started', 0), ran(50), un(55, 5, 55), ran(60)), 'unheld', 'over it in part');
});

it('UH9: a prune keeps the row of a folder still not held, and the row that opens the watch', () => {
  watchFs(({ eventlog }) => {
    const put = (e) => eventlog.append({ source: 'fs-sentinel', session_id: null, type: 'sentinel_watch', root: '/r', watchers: 2, ...e });
    const ran = (id, s) => eventlog.append({ session_id: id, type: 'command_run', source: 'hook', command: 'ls', cwd: '/r', ts: iso(s) });
    put({ says: 'started', beat_ms: 60000, ts: iso(0) });
    put({ says: 'unheld', folders: ['stale'], since: iso(1), until: null, ts: iso(1) });
    put({ says: 'exited', ts: iso(2) });
    put({ says: 'started', beat_ms: 60000, ts: iso(3) });
    ran('old', 4);
    put({ says: 'tick', ts: iso(5) });
    put({ says: 'unheld', folders: ['over'], since: iso(4), until: iso(6), ts: iso(6) });
    put({ says: 'unheld', folders: ['still'], since: iso(7), until: null, ts: iso(7) });
    ran('new', 10);
    eventlog.pruneToRecentSessions(1);
    const left = eventlog.readAll();
    assert.deepStrictEqual(left.filter((e) => e.type === 'sentinel_watch').map((e) => [e.says, e.folders ? e.folders[0] : null]), [['tick', null], ['unheld', 'still']]);
    assert.strictEqual(watchFromEvents(left, 'new').why, 'unheld');
  });
});

it("UH10: an agent's edit in a folder the watch did not hold then reads the Sentinel down, in the odù and on the trail; elsewhere, or after, it saw nothing", () => {
  const base = tmpDir('unheld-odu');
  const s = makeLog(base, {});
  const gap = (ms, unheld) => ({ schema_version: 1, session_id: 'ses_replay_test', source: 'process', agent: null, turn: null, sub_agent: null, observed_at: wall(ms), mono_ns: at(ms), target: null, says: 'gap', detail: { lost: 'made up', root: s.root, unheld }, cause_hint: null });
  const wrote = (ms, id, file) => [M.started(ms, id, { kind: 'file', path: file }), M.edited(ms + 10, id, file)].forEach((m) => s.append(m));
  s.append(M.prompted(0));
  s.append(M.watchStarted(100, s.root, 3));
  s.append(gap(1000, { folders: ['lib'], since: wall(1000), until: null }));
  wrote(5000, 'e1', 'lib/deep/a.txt');
  wrote(6000, 'e2', 'library/a.txt');
  wrote(7000, 'e3', 'new/a.txt');
  s.append(gap(9000, { folders: ['new'], since: wall(6500), until: wall(9000) }));
  wrote(12000, 'e4', 'new/b.txt');
  s.append(M.turnEnded(40000));
  s.append(M.tick(90000));
  const want = { 'lib/deep/a.txt': 'down', 'library/a.txt': 'saw_nothing', 'new/a.txt': 'down', 'new/b.txt': 'saw_nothing' };
  const odu = {};
  const r = replayFolder(s.dir);
  assert.strictEqual(r.ok, true, r.words);
  for (const o of r.odu.split('\n').slice(1, -1).map((l) => JSON.parse(l))) if (o.record === 'odu' && o.target && o.target.kind === 'file') odu[o.target.path] = o.witness_status.sentinel.status;
  assert.deepStrictEqual(odu, want);
  const trail = {};
  for (const t of trailFromSessionFolder(s.dir).turns) for (const r of t.trail) if (r.type === 'file_write') trail[r.path] = r.witnesses.sentinel.status;
  assert.deepStrictEqual(trail, want);
  rmrf(base);
});

runAll('unheld');
