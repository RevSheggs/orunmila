// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/watch-blind.js: BW1, a folder made while its parent's new watch is not yet live is still watched (the blind
 * Sentinel of 2026-12-16; research/protocol-plan-2026-12-16).
 *
 * What happened (one user's machine, macOS, read from the dev Sentinel's log and the event log): a `git worktree add`
 * made a 493-file tree inside a watched folder. The walker saw the new folder, attached a watch to it and each folder
 * under it, and walked it once, part way through the checkout (200 files). A new watch is not live at once (NF65: on
 * macOS a write made at once is lost, never late), so nothing written after that walk was seen, and the folders made
 * after it (about 25) never got a watch: 28 agent edits there over four hours had no Sentinel row, and the watch rows said the
 * watch held 331 folders, so the proof read the time as watched.
 *
 * The loss is made here on every OS by a watch that drops what it reports in its first `DEAD_MS` (as a new macOS watch
 * did); BW1-0 shows the loss is real with the fix off, so the other tests' passes are the fix's. On Windows a folder's
 * watch also reports a change inside a folder under it, which heals the loss there; the stand-in drops that report (W121).
 *
 *   BW1-0  control: with no settle walk and no sweep, a folder made in the dead time is never watched
 *   BW1-1  the settle walk: the new folder is walked again once its watch has had time; the folder made in the dead
 *          time is watched, its early file is reported, and a later edit there is seen
 *   BW1-2  the sweep: with no settle walk, a sweep finds the folder the watch does not hold, names it (onUnwatched,
 *          with the time of the sweep before), watches it and reports its files
 *   BW1-2b with sweepMs the sweeps run on their own, and the folder is held within a few
 *   BW1-3  a sweep over a tree the watch holds whole names nothing, and never a folder skipped by design
 *   BW1-4  close() ends the settle walks and the sweeps: nothing is reported after it
 *   BW1-5  a watch that names no file rescans its folder: a folder new there is walked, so those under it are watched
 *   BW1-6  a timed sweep checks sweepSlice folders per turn of the event loop: other work runs between its slices
 *   BW2-1..3  both Sentinels sweep (by default every 60 s); the intake names a folder found in a gap, watch-fs in its log
 *   BW1-7  a folder that cannot be watched is named once, not at every sweep (the 1.2.1 delta sweep, BW1d)
 *   BW1-8  the sweep knows a held folder by device and inode, never its birth time
 *   BW1-9  a watch that fails while live is dropped: the next sweep watches its folder again and names it
 *   BW1-10 the first sweep's window opens at the start, before the first walk
 *   BW1-11 a timed sweep runs to its end on a quiet process (Fable's cold check of 86b6926)
 *   BW1-12 a folder watched after it could not be, that then cannot be again, is named again (Fable's final review, F3)
 *   BW1-13 a session that joins a watch after it named a folder it cannot watch is told too (Fable's final review, F2)
 *   BW1-14 a folder that flaps on the event path is named once between sweeps, and a refusal held back is named by the
 *          next sweep (Fable's cold check of 52aca0a, N2)
 *   BW1-15 a folder that cannot be read is named once, and listed for a session that joins (N3b)
 *   BW1-16 a folder that cannot be entered stays listed for a joiner; one replaced by a file is not (N3a, N3c)
 *   BW1-17 a refusal held back for the next sweep is named when the watch ends first: at the walker's close, and by the
 *          intake Sentinel's flush at a release or a stop (W122's own check)
 *   BW3-1, BW3-2 the intake starts again while it holds a session whose watch names a gap as it begins: a folder it
 *          cannot watch, a folder past the watch budget (N1)
 *   BW4-1, BW4-2 what changes in the first moments of a watch, in the folder it begins on (1.3.0): both Sentinels
 *   BW4-3 to BW4-6 a file written just before the watch read it, and again at once with as many letters: a system's file
 *          times move in steps, so its size and times can stay as they were (GitHub run 51523081152); both Sentinels'
 *          second look, the intake's last look, and a drive that keeps whole seconds
 *   BX-11 a listener that fails at the close leaves no watch open (Fable's F2)
 *   BW3-3 after a restart, a session that joins the watch another began is told at once what that watch named (W122 F1)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { setImmediate } = require('timers');
const { createWalker } = require('../src/capture/fs-sentinel/walker');
const { effectiveIgnore, isIgnored } = require('../src/capture/fs-sentinel/ignore');
const { awaitWatching } = require('./helpers');

let pass = 0;
let fail = 0;
function ok(name, fn) {
  try {
    fn();
    console.log(`\x1b[32mPASS\x1b[0m  ${name}`);
    pass++;
  } catch (err) {
    console.log(`\x1b[31mFAIL\x1b[0m  ${name}`);
    console.log(`      ${err.message}`);
    fail++;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond, ms = 4000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await sleep(20);
  return cond();
}

const DEAD_MS = 600;
const realWatch = fs.watch;
/**
 * W121 (the 1.2.1 CI run on Windows; Fable's cold check of 86b6926): on Windows a folder's watch also reports a change of
 * a folder under it when an entry is made inside that one, so the walker walks it again and the loss heals by itself;
 * macOS and Linux send no such report. Every watch here drops it, so the loss is made the same way on every OS.
 */
function plainWatch(p, opts, cb) {
  return realWatch.call(fs, p, opts, (ev, f) => {
    if (ev === 'change' && f) {
      try {
        if (fs.statSync(path.join(String(p), String(f))).isDirectory()) return;
      } catch {
        /* gone: reported as it came */
      }
    }
    cb(ev, f);
  });
}
/** Every watch begun from now drops what it reports in its first DEAD_MS, as a new macOS watch did (NF65). */
function deadStart() {
  fs.watch = function watch(p, opts, cb) {
    const born = Date.now();
    return plainWatch(p, opts, (ev, f) => {
      if (Date.now() - born < DEAD_MS) return;
      cb(ev, f);
    });
  };
}
const liveStart = () => {
  fs.watch = plainWatch;
};

/** A walker on a new root, live (a probe seen), with what it reports gathered. */
async function setUp(opts) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
  const ignore = effectiveIgnore(root);
  const seen = new Set();
  const found = [];
  const walker = createWalker({ root, isIgnored: (rel) => isIgnored(rel, ignore), onPath: (abs) => seen.add(abs), onError: () => {}, onUnwatched: (rels, info) => found.push({ rels, info }), ...opts });
  walker.start();
  const ready = await awaitWatching(root, (p) => seen.has(p));
  return { root, seen, found, walker, ready };
}

/** The loss of 16 Dec: folder A appears and is walked; then A/sub and A/sub/early.txt are made in A's dead time. */
async function blindFolder({ root, walker }) {
  const before = walker.watcherCount();
  deadStart();
  const a = path.join(root, 'A');
  fs.mkdirSync(a);
  const attached = await waitFor(() => walker.watcherCount() > before);
  const sub = path.join(a, 'sub');
  fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, 'early.txt'), 'early\n');
  return { a, sub, attached, before };
}

async function main() {
  liveStart(); // W121: the stand-in watch from the first walker on
  // BW1-0: the control. With the settle walk and the sweep off, the loss is real.
  {
    const t = await setUp({ settleMs: 0, sweepMs: 0 });
    const { sub, attached } = await blindFolder(t);
    await sleep(DEAD_MS + 600);
    liveStart();
    fs.writeFileSync(path.join(sub, 'later.txt'), 'later\n');
    await sleep(1200);
    const held = t.walker.watcherCount();
    t.walker.close();
    ok('BW1-0 control: with no settle walk and no sweep, a folder made in a new watch\'s dead time is never watched', () => {
      assert.ok(t.ready, 'the walker never reported a readiness probe');
      assert.ok(attached, 'the walker never attached a watch to the new folder A');
      assert.ok(!t.seen.has(path.join(sub, 'later.txt')), 'the later edit was seen: the dead time did not make the loss, so the tests below prove nothing');
      assert.strictEqual(held, 2, `expected the root and A held, not A/sub (held ${held})`);
    });
  }

  // BW1-1: the settle walk (on by default) finds the folder made in the dead time.
  {
    const t = await setUp({ settleMs: 300, sweepMs: 0 });
    const { sub, attached } = await blindFolder(t);
    await sleep(DEAD_MS + 900);
    liveStart();
    fs.writeFileSync(path.join(sub, 'later.txt'), 'later\n');
    const later = await waitFor(() => t.seen.has(path.join(sub, 'later.txt')));
    const held = t.walker.watcherCount();
    t.walker.close();
    ok('BW1-1 the settle walk: a folder made in the new watch\'s dead time is watched, its early file reported, a later edit seen', () => {
      assert.ok(t.ready && attached, 'the walker was not live, or never attached A');
      assert.ok(t.seen.has(path.join(sub, 'early.txt')), 'the file made in the dead time was never reported');
      assert.ok(later, 'the later edit in the folder made in the dead time was not seen');
      assert.strictEqual(held, 3, `expected the root, A and A/sub held (held ${held})`);
      assert.strictEqual(t.found.length, 0, 'the settle walk is not a sweep: it names nothing');
    });
  }

  // BW1-2: a sweep (run here by hand, so nothing else can attach the folder first), with no settle walk, finds the
  // folder, names it with its window, and watches it.
  {
    const startedAt = Date.now();
    const t = await setUp({ settleMs: 0, sweepMs: 0 });
    const { sub, attached } = await blindFolder(t);
    await sleep(DEAD_MS + 200);
    const sweep = () => (typeof t.walker.sweep === 'function' ? t.walker.sweep() : null); // null: a walker with no sweep
    const first = sweep();
    const second = sweep();
    liveStart();
    await sleep(DEAD_MS + 200);
    fs.writeFileSync(path.join(sub, 'later.txt'), 'later\n');
    const later = await waitFor(() => t.seen.has(path.join(sub, 'later.txt')));
    t.walker.close();
    ok('BW1-2 the sweep: a folder the watch does not hold is named, with the window it was not held in, then watched', () => {
      assert.ok(t.ready && attached, 'the walker was not live, or never attached A');
      assert.deepStrictEqual(first, [sub], `the sweep returned ${JSON.stringify(first)}`);
      assert.deepStrictEqual(second, [], 'a second sweep found the folder again: the first did not watch it');
      assert.strictEqual(t.found.length, 1, `onUnwatched was called ${t.found.length} times`);
      assert.deepStrictEqual(t.found[0].rels, ['A/sub'], `named ${JSON.stringify(t.found[0].rels)}`);
      const { since, at } = t.found[0].info;
      assert.ok(Number.isFinite(since) && since >= startedAt && since < at && at <= Date.now(), `since ${since}, at ${at}: the window opens at the start`);
      assert.ok(t.seen.has(path.join(sub, 'early.txt')), 'the file made while the folder was not held was never reported');
      assert.ok(later, 'the later edit in the found folder was not seen');
    });
  }

  // BW1-2b: with sweepMs, the sweeps run on their own: the folder is held within a few, and a later edit is seen.
  {
    const t = await setUp({ settleMs: 0, sweepMs: 250 });
    const { sub, attached } = await blindFolder(t);
    const held = await waitFor(() => t.walker.watcherCount() === 3, DEAD_MS + 3000);
    liveStart();
    await sleep(DEAD_MS + 200);
    fs.writeFileSync(path.join(sub, 'later.txt'), 'later\n');
    const later = await waitFor(() => t.seen.has(path.join(sub, 'later.txt')));
    t.walker.close();
    ok('BW1-2b the sweeps run on their own every sweepMs: the folder is held and a later edit there seen', () => {
      assert.ok(t.ready && attached, 'the walker was not live, or never attached A');
      assert.ok(held, 'no sweep watched the folder the watch did not hold');
      assert.ok(t.found.some((f) => f.rels.includes('A/sub')) || t.found.some((f) => f.rels.includes('A')), `the sweeps named ${JSON.stringify(t.found)}`);
      assert.ok(later, 'the later edit in the found folder was not seen');
    });
  }

  // BW1-3: a sweep over a tree held whole names nothing, and never a folder skipped by design.
  {
    liveStart();
    const t = await setUp({ settleMs: 0, sweepMs: 200 });
    fs.mkdirSync(path.join(t.root, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(t.root, 'kept'));
    await waitFor(() => t.walker.watcherCount() === 2);
    await sleep(900);
    t.walker.close();
    ok('BW1-3 a sweep over a tree held whole names nothing, and never a folder skipped by design', () => {
      assert.ok(t.ready, 'the walker never reported a readiness probe');
      assert.strictEqual(t.walker.watcherCount(), 0, 'close() holds nothing');
      assert.deepStrictEqual(t.found, [], `named ${JSON.stringify(t.found)}`);
    });
  }

  // BW1-4: close() ends the settle walks and the sweeps.
  {
    const t = await setUp({ settleMs: 300, sweepMs: 200 });
    const { a } = await blindFolder(t);
    t.walker.close();
    liveStart();
    const seenAt = t.seen.size;
    const foundAt = [...t.found]; // on a slow system a sweep can rightly find A before its own notice does (run 51428510340)
    await sleep(DEAD_MS + 900);
    fs.mkdirSync(path.join(a, 'after-close'));
    await sleep(500);
    ok('BW1-4 close() ends the settle walks and the sweeps: nothing is reported after it', () => {
      assert.strictEqual(t.seen.size, seenAt, 'a path was reported after close()');
      assert.deepStrictEqual(t.found, foundAt, 'a sweep named a folder after close()');
      assert.strictEqual(t.walker.watcherCount(), 0, 'close() holds nothing');
    });
  }

  // BW1-5: a watch that names no file (some systems give none) rescans its folder; a folder new there is walked, so
  // the folders already under it are watched too.
  {
    // Every watch, the root's too, names no file, so the root's own rescan is what finds B.
    fs.watch = function watch(p, opts, cb) {
      return realWatch.call(fs, p, opts, (ev) => cb(ev, null));
    };
    const t = await setUp({ settleMs: 0, sweepMs: 0 });
    const deep = path.join(t.root, 'B', 'sub', 'deep');
    fs.mkdirSync(deep, { recursive: true });
    const held = await waitFor(() => t.walker.watcherCount() === 4);
    liveStart();
    await sleep(DEAD_MS);
    fs.writeFileSync(path.join(deep, 'later.txt'), 'later\n');
    const later = await waitFor(() => t.seen.has(path.join(deep, 'later.txt')));
    t.walker.close();
    ok('BW1-5 a watch that names no file rescans: a folder new there is walked, and the folders under it watched', () => {
      assert.ok(t.ready, 'the walker never reported a readiness probe');
      assert.ok(held, 'the folders under the new folder were not watched (root, B, B/sub, B/sub/deep)');
      assert.ok(later, 'a later edit two folders under the new folder was not seen');
    });
  }

  // BW1-6: a timed sweep checks sweepSlice folders per turn of the event loop, so other work (a hook's line to the
  // intake, which must be answered within 1 s) runs between its slices, however large the tree.
  {
    liveStart();
    const t = await setUp({ settleMs: 0, sweepMs: 0, sweepSlice: 3 });
    for (let i = 0; i < 20; i++) fs.mkdirSync(path.join(t.root, `f${i}`));
    const heldAll = await waitFor(() => t.walker.watcherCount() === 21);
    let turns = 0;
    let done = false;
    const tick = () => {
      turns++;
      if (!done) setImmediate(tick);
    };
    setImmediate(tick);
    const found = typeof t.walker.sweepSoon === 'function' ? await t.walker.sweepSoon() : null;
    done = true;
    t.walker.close();
    ok('BW1-6 a timed sweep checks sweepSlice folders per turn of the event loop: other work runs between its slices', () => {
      assert.ok(t.ready && heldAll, 'the walker was not live, or did not hold the 20 folders');
      assert.deepStrictEqual(found, [], 'a tree held whole: the sweep finds nothing');
      assert.ok(turns >= 5, `a sweep of 21 folders in slices of 3 let other work run ${turns} times (at least 5 expected)`);
    });
  }

  // BW2-1: the intake's Sentinel sweeps (sweepMs), and a folder it finds unheld is named in a gap mark, with its window;
  // its file made then is recorded, and a later edit there is a mark.
  {
    liveStart();
    const crypto = require('crypto');
    const { createSentinels } = require('../src/opon/intake/sentinel');
    const { nowMono } = require('../src/opon/intake/mono');
    const { unifiedDiff } = require('../src/reconcile/difftool');
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-intake-')));
    const marks = [];
    const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: crypto.randomBytes(32), diffOf: unifiedDiff, emit: (r, m) => marks.push(m), settleMs: 0, sweepMs: 250 });
    s.watch(root, 65536);
    const saw = (rel) => marks.some((m) => m.source === 'sentinel' && m.target && m.target.path === rel);
    const ready = await awaitWatching(root, (p) => saw(path.basename(p)));
    const before = s.health(root).watchers;
    deadStart();
    fs.mkdirSync(path.join(root, 'A'));
    const attached = await waitFor(() => s.health(root).watchers > before);
    fs.mkdirSync(path.join(root, 'A', 'sub'));
    fs.writeFileSync(path.join(root, 'A', 'sub', 'early.txt'), 'early\n');
    const named = await waitFor(() => marks.some((m) => m.says === 'gap' && /A\/sub/.test(m.detail.lost)), DEAD_MS + 3000);
    liveStart();
    await sleep(DEAD_MS + 200);
    fs.writeFileSync(path.join(root, 'A', 'sub', 'later.txt'), 'later\n');
    const later = await waitFor(() => saw('A/sub/later.txt'));
    s.stop();
    const gap = marks.find((m) => m.says === 'gap' && /A\/sub/.test(m.detail.lost));
    ok('BW2-1 the intake\'s Sentinel sweeps: a folder it did not hold is named in a gap with its window, its early file recorded, a later edit seen', () => {
      assert.ok(ready && attached, 'the Sentinel was not live, or never attached A');
      assert.ok(named, `no gap named the folder the watch did not hold (gaps: ${JSON.stringify(marks.filter((m) => m.says === 'gap').map((m) => m.detail.lost))})`);
      assert.strictEqual(gap.detail.root, root, 'the gap names the folder watched');
      assert.ok(/did not hold/.test(gap.detail.lost) && /not seen live/.test(gap.detail.lost), `the gap says what was lost: ${gap.detail.lost}`);
      assert.ok(saw('A/sub/early.txt'), 'the file made while the folder was not held was not recorded');
      assert.ok(later, 'a later edit in the folder found was not a mark');
    });
  }

  // BW2-2: watch-fs (the hooks' route) sweeps too: a folder it finds unheld is said in its log, its early file and a
  // later edit there are file_write rows.
  {
    liveStart();
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-home-'));
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-fs-')));
    const prevHome = process.env.ORUNMILA_HOME;
    process.env.ORUNMILA_HOME = home;
    delete require.cache[require.resolve('../src/store/eventlog')];
    delete require.cache[require.resolve('../src/capture/fs-sentinel')];
    const eventlog = require('../src/store/eventlog');
    const { startSentinel } = require('../src/capture/fs-sentinel');
    const lines = [];
    const sen = startSentinel({ root, log: (m) => lines.push(m), settleMs: 0, sweepMs: 250 });
    const rows = () => eventlog.readAll().filter((e) => e.source === 'fs-sentinel' && e.type === 'file_write');
    const saw = (abs) => rows().some((e) => e.path === abs);
    try {
      const ready = await awaitWatching(root, saw);
      const before = sen.walker.watcherCount();
      deadStart();
      fs.mkdirSync(path.join(root, 'A'));
      const attached = await waitFor(() => sen.walker.watcherCount() > before);
      fs.mkdirSync(path.join(root, 'A', 'sub'));
      fs.writeFileSync(path.join(root, 'A', 'sub', 'early.txt'), 'early\n');
      const named = await waitFor(() => lines.some((l) => /A\/sub/.test(l) && /did not hold/.test(l)), DEAD_MS + 3000);
      liveStart();
      await sleep(DEAD_MS + 200);
      fs.writeFileSync(path.join(root, 'A', 'sub', 'later.txt'), 'later\n');
      const later = await waitFor(() => saw(path.join(root, 'A', 'sub', 'later.txt')));
      ok('BW2-2 watch-fs sweeps: a folder it did not hold is said in its log, its early file and a later edit there are rows', () => {
        assert.ok(ready && attached, 'the Sentinel was not live, or never attached A');
        assert.ok(named, `the log never named the folder the watch did not hold: ${JSON.stringify(lines.slice(-5))}`);
        assert.ok(saw(path.join(root, 'A', 'sub', 'early.txt')), 'the file made while the folder was not held has no row');
        assert.ok(later, 'a later edit in the folder found has no row');
      });
    } finally {
      liveStart();
      sen.stop();
      if (prevHome === undefined) delete process.env.ORUNMILA_HOME;
      else process.env.ORUNMILA_HOME = prevHome;
    }
  }

  // BW2-3: the sweep is on by default in both Sentinels (SWEEP_MS), so the backstop runs where it matters.
  {
    liveStart();
    const { SWEEP_MS } = require('../src/capture/fs-sentinel/walker');
    const crypto = require('crypto');
    const { createSentinels } = require('../src/opon/intake/sentinel');
    const { nowMono } = require('../src/opon/intake/mono');
    const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: crypto.randomBytes(32), diffOf: () => '', emit: () => {} });
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-home-'));
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-def-')));
    const prevHome = process.env.ORUNMILA_HOME;
    process.env.ORUNMILA_HOME = home;
    delete require.cache[require.resolve('../src/store/eventlog')];
    delete require.cache[require.resolve('../src/capture/fs-sentinel')];
    const { startSentinel } = require('../src/capture/fs-sentinel');
    const sen = startSentinel({ root, log: () => {} });
    sen.stop();
    s.stop();
    if (prevHome === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prevHome;
    ok('BW2-3 both Sentinels sweep by default, every SWEEP_MS (60 s)', () => {
      assert.strictEqual(SWEEP_MS, 60000);
      assert.strictEqual(s.sweepMs, SWEEP_MS, 'the intake\'s Sentinel');
      assert.strictEqual(sen.sweepMs, SWEEP_MS, 'watch-fs');
    });
  }

  // BW1-7 (the delta sweep, D2 and D6): a folder that cannot be watched is named once, not at every sweep.
  {
    const errs = [];
    const lockedWatch = fs.watch;
    fs.watch = function watch(p, opts, cb) {
      if (path.basename(String(p)) === 'locked') throw Object.assign(new Error(`EACCES: permission denied, watch '${p}'`), { code: 'EACCES' });
      return lockedWatch.call(fs, p, opts, cb);
    };
    let t;
    try {
      const pre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
      fs.mkdirSync(path.join(pre, 'locked'));
      const ignore = effectiveIgnore(pre);
      const found = [];
      const walker = createWalker({ root: pre, isIgnored: (rel) => isIgnored(rel, ignore), onPath: () => {}, onError: (e) => errs.push(e.message), onUnwatched: (rels) => found.push(rels), settleMs: 0, sweepMs: 0 });
      walker.start();
      t = { walker, found };
      for (let i = 0; i < 3; i++) walker.sweep();
    } finally {
      fs.watch = lockedWatch;
    }
    t.walker.close();
    const aboutLocked = errs.filter((m) => m.includes(`${path.sep}locked`));
    ok('BW1-7 a folder that cannot be watched is named once, not again at every sweep', () => {
      assert.strictEqual(aboutLocked.length, 1, `named ${aboutLocked.length} times over the start and three sweeps: ${aboutLocked.join(' | ')}`);
      assert.deepStrictEqual(t.found, [], 'a folder the walker could not watch is not one it found and now watches');
    });
  }

  // BW1-8 (D6): the sweep knows a held folder by its device and inode, never its birth time (on Linux it can read as the
  // folder's last change, where statx is missing): a held folder is never named as one the watch did not hold.
  {
    liveStart();
    const t = await setUp({ settleMs: 0, sweepMs: 0 });
    const b = path.join(t.root, 'B');
    fs.mkdirSync(b);
    const held = await waitFor(() => t.walker.watcherCount() === 2);
    const realStat = fs.statSync;
    fs.statSync = function statSync(p, ...rest) {
      const s = realStat.call(fs, p, ...rest);
      if (String(p) !== b) return s;
      return Object.assign(Object.create(Object.getPrototypeOf(s)), s, { birthtimeMs: s.birthtimeMs + 5000 });
    };
    let named;
    try {
      named = t.walker.sweep();
    } finally {
      fs.statSync = realStat;
    }
    t.walker.close();
    ok('BW1-8 a held folder whose birth time reads differently is not named by the sweep (device and inode decide)', () => {
      assert.ok(t.ready && held, 'the walker did not hold B');
      assert.deepStrictEqual(named, [], `the sweep named a held folder: ${named.join(', ')}`);
    });
  }

  // BW1-9 (D6): a watch that fails while live (Node closes it without a 'close' event) is no longer counted as held:
  // the next sweep watches the folder again and names it.
  {
    liveStart();
    const made = new Map();
    fs.watch = function watch(p, opts, cb) {
      const w = realWatch.call(fs, p, opts, cb);
      made.set(String(p), w);
      return w;
    };
    let t;
    let c;
    let held;
    try {
      t = await setUp({ settleMs: 0, sweepMs: 0 });
      c = path.join(t.root, 'C');
      fs.mkdirSync(c);
      held = await waitFor(() => t.walker.watcherCount() === 2);
    } finally {
      liveStart();
    }
    const before = t.walker.watcherCount();
    const w = made.get(c);
    if (w) w.emit('error', Object.assign(new Error('watch failed'), { code: 'EPERM' }));
    const after = t.walker.watcherCount();
    const named = t.walker.sweep();
    const again = t.walker.watcherCount();
    t.walker.close();
    ok('BW1-9 a watch that fails while live is no longer counted as held, and the next sweep watches and names its folder', () => {
      assert.ok(t.ready && held && w, 'the walker did not hold C');
      assert.strictEqual(after, before - 1, `still counted after its watch failed (${before} then ${after})`);
      assert.deepStrictEqual(named.map((d) => path.basename(d)), ['C'], `the sweep named ${named.join(', ') || 'nothing'}`);
      assert.strictEqual(again, before, 'watched again');
    });
  }

  // BW1-10 (D6): the first sweep's window opens when the walker starts, before its first walk, so a folder missed during
  // a long first walk is never given a window that starts too late.
  {
    liveStart();
    const pre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
    fs.writeFileSync(path.join(pre, 'first.txt'), 'first\n');
    fs.mkdirSync(path.join(pre, 'late'));
    const ignore = effectiveIgnore(pre);
    let slow = true;
    const found = [];
    const walker = createWalker({
      root: pre,
      isIgnored: (rel) => {
        if (slow) {
          slow = false;
          const end = Date.now() + 80;
          while (Date.now() < end) {
            /* a first walk that takes 80 ms */
          }
        }
        return isIgnored(rel, ignore);
      },
      onPath: () => {},
      onError: () => {},
      onUnwatched: (rels, info) => found.push({ rels, info }),
      settleMs: 0,
      sweepMs: 0,
    });
    // `late` cannot be watched during the first walk, so the first sweep finds it.
    fs.watch = function watch(p, opts, cb) {
      if (path.basename(String(p)) === 'late') throw Object.assign(new Error('EMFILE: too many open files, watch'), { code: 'EMFILE' });
      return realWatch.call(fs, p, opts, cb);
    };
    const t0 = Date.now();
    try {
      walker.start();
    } finally {
      liveStart();
    }
    walker.sweep();
    walker.close();
    ok('BW1-10 the first sweep\'s window opens when the walker starts, before its first walk', () => {
      assert.strictEqual(found.length, 1, `the sweep named ${found.length} sets`);
      assert.deepStrictEqual(found[0].rels, ['late'], `named ${JSON.stringify(found[0].rels)}`);
      assert.ok(found[0].info.since <= t0 + 20, `the window opened ${found[0].info.since - t0} ms after the start, after the first walk`);
    });
  }

  // BW1-11 (Fable's cold check of 86b6926): a timed sweep runs to its end on a quiet process: a slice does not wait for
  // something else to wake the event loop (an unref'd setImmediate runs only after another wake).
  {
    liveStart();
    const t = await setUp({ settleMs: 0, sweepMs: 0, sweepSlice: 3 });
    for (let i = 0; i < 20; i++) fs.mkdirSync(path.join(t.root, `q${i}`));
    const heldAll = await waitFor(() => t.walker.watcherCount() === 21);
    await sleep(200); // the folders' own events are over
    const t0 = Date.now();
    const took = await Promise.race([t.walker.sweepSoon().then(() => Date.now() - t0), sleep(2000).then(() => null)]);
    t.walker.close();
    ok('BW1-11 a timed sweep runs to its end on a quiet process: its slices do not wait for another wake', () => {
      assert.ok(t.ready && heldAll, 'the walker was not live, or did not hold the 20 folders');
      assert.ok(took !== null && took < 1000, `a sweep of 21 folders in slices of 3 took ${took === null ? 'over 2 s' : `${took} ms`}`);
    });
  }

  // BW1-12 (Fable's final review of 6f31007, F3): a folder that could not be watched, then was, then cannot be again, is
  // named again: a watch that succeeds forgets the error named for its folder.
  {
    liveStart();
    const errs = [];
    let deny = true;
    fs.watch = function watch(p, opts, cb) {
      if (deny && path.basename(String(p)) === 'locked') throw Object.assign(new Error(`EACCES: permission denied, watch '${p}'`), { code: 'EACCES' });
      return realWatch.call(fs, p, opts, cb);
    };
    const pre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
    const locked = path.join(pre, 'locked');
    fs.mkdirSync(locked);
    const ignore = effectiveIgnore(pre);
    const found = [];
    const walker = createWalker({ root: pre, isIgnored: (rel) => isIgnored(rel, ignore), onPath: () => {}, onError: (e) => errs.push(e.message), onUnwatched: (rels) => found.push(rels), settleMs: 0, sweepMs: 0 });
    const aboutLocked = () => errs.filter((m) => m.includes(`${path.sep}locked`)).length;
    const listed = () => (typeof walker.unwatchable === 'function' ? walker.unwatchable().map((e) => e.message) : null);
    let first;
    let held;
    let now;
    let gone;
    try {
      walker.start();
      walker.sweep();
      first = aboutLocked();
      deny = false;
      walker.sweep(); // it can be watched now: the sweep watches it and names it
      held = walker.watcherCount();
      fs.rmdirSync(locked);
      fs.mkdirSync(path.join(pre, 'spacer')); // so the new folder is unlikely to take the old one's inode
      fs.mkdirSync(locked);
      deny = true;
      walker.sweep();
      walker.sweep();
      now = listed(); // what a session that joins now is told (BW1-13)
      fs.rmdirSync(locked);
      gone = listed(); // a folder no longer there is not one the watch cannot take
    } finally {
      liveStart();
    }
    const named = aboutLocked();
    walker.close();
    ok('BW1-12 a folder watched after it could not be, that then cannot be watched again, is named again', () => {
      assert.strictEqual(first, 1, `named ${first} times before it could be watched`);
      assert.strictEqual(held, 2, `the sweep did not watch it once it could (held ${held})`);
      assert.ok(found.some((rels) => rels.includes('locked')), `the sweep never named it as found: ${JSON.stringify(found)}`);
      assert.strictEqual(named, 2, `named ${named} times in all: ${errs.join(' | ')}`);
      assert.ok(now && now.length === 1 && now[0].includes(`${path.sep}locked`), `the folders it cannot watch now: ${JSON.stringify(now)}`);
      assert.deepStrictEqual(gone, [], 'a removed folder is still listed as one the watch cannot take');
    });
  }

  // BW1-13 (Fable's final review of 6f31007, F2): a session that joins a watch after it named a folder it cannot watch is
  // told too, once, as a session joining a watch stopped at its budget is (F5 of the earlier check).
  {
    liveStart();
    const crypto = require('crypto');
    const { createRouter } = require('../src/opon/intake/router');
    const { checkLog, verifySession } = require('../src/verify/session');
    const { nowMono } = require('../src/opon/intake/mono');
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-home-')));
    const userHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-user-')));
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-join-')));
    fs.mkdirSync(path.join(root, 'locked'));
    fs.writeFileSync(path.join(root, 'a.txt'), 'made up\n');
    fs.watch = function watch(p, opts, cb) {
      if (path.basename(String(p)) === 'locked') throw Object.assign(new Error(`EACCES: permission denied, watch '${p}'`), { code: 'EACCES' });
      return realWatch.call(fs, p, opts, cb);
    };
    const router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: crypto.randomBytes(32), hookSettingsFor: () => [], sentinel: true, baseline: false, watchRows: true, outsideHome: userHome });
    const gaps = (id) => checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec).filter((m) => m.says === 'gap' && m.detail.lost.includes(`${path.sep}locked`)).map((m) => [m.detail.root, m.detail.lost]);
    let a;
    let b;
    let after;
    let verified;
    try {
      for (const id of ['bw13a', 'bw13b']) {
        router.payload({ session_id: id, cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, { channel: 'command' });
        router.payload({ session_id: id, cwd: root, hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { channel: 'command' });
      }
      [a, b] = [gaps('bw13a'), gaps('bw13b')];
      router.payload({ session_id: 'bw13b', cwd: root, hook_event_name: 'Stop' }, { channel: 'command' });
      after = [gaps('bw13a').length, gaps('bw13b').length];
      verified = verifySession(path.join(home, 'sessions', 'bw13b'));
    } finally {
      router.stop('test over');
      liveStart();
    }
    ok('BW1-13 a session that joins a watch after it named a folder it cannot watch is told too, once', () => {
      assert.strictEqual(a.length, 1, `the first session's gaps for the folder: ${JSON.stringify(a)}`);
      assert.strictEqual(a[0][0], root, 'the gap names the folder watched');
      assert.deepStrictEqual(b, a, 'the second session is told the same');
      assert.deepStrictEqual(after, [1, 1], 'once each, not at every payload');
      assert.strictEqual(verified.ok, true, verified.words);
    });
  }

  // A watch that refuses a folder named `locked`, as the OS does for one with no permission; every OS alike.
  const refuseLocked = () => {
    fs.watch = function watch(p, opts, cb) {
      if (path.basename(String(p)) === 'locked') throw Object.assign(new Error(`EACCES: permission denied, watch '${p}'`), { code: 'EACCES' });
      return realWatch.call(fs, p, opts, cb);
    };
  };

  // BW1-14 (Fable's cold check of 52aca0a, N2): a folder that flaps between sweeps (made again and again, its watch
  // refused every second time) is named once, not at every refusal; a refusal held back is named by the next sweep, once,
  // never dropped. Each round calls attach, as a parent's event does (handle); every watch is a stand-in with no handle
  // on a folder, so no event of the OS's own can add or merge a round (a first form of this test, driven by the OS's
  // events, missed a round on macOS), and removing a folder behaves alike on every OS.
  {
    const EventEmitter = require('events');
    let deny = false;
    let attempts = 0;
    fs.watch = function watch(p) {
      if (path.basename(String(p)) === 'flap') {
        attempts++;
        if (deny) throw Object.assign(new Error(`EACCES: permission denied, watch '${p}'`), { code: 'EACCES' });
      }
      const fake = new EventEmitter();
      fake.close = () => {};
      return fake;
    };
    const errs = [];
    let tried = 0;
    let during;
    let afterSweep;
    let afterTwo;
    const pre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
    const flap = path.join(pre, 'flap');
    const ignore = effectiveIgnore(pre);
    const walker = createWalker({ root: pre, isIgnored: (rel) => isIgnored(rel, ignore), onPath: () => {}, onError: (e) => errs.push(e.message), settleMs: 0, sweepMs: 0 });
    try {
      walker.start();
      for (let i = 0; i <= 20; i++) {
        deny = i % 2 === 0; // refused, watched, refused, ...: eleven refusals, ten watches
        const before = attempts;
        fs.mkdirSync(flap);
        walker.attach(flap);
        if (attempts > before) tried++;
        fs.rmdirSync(flap);
        fs.mkdirSync(path.join(pre, `spacer${i}`)); // so the next folder does not take this one's inode
      }
      deny = true;
      fs.mkdirSync(flap);
      walker.attach(flap);
      const aboutFlap = () => errs.filter((m) => m.includes(`${path.sep}flap`)).length;
      during = aboutFlap();
      walker.sweep();
      afterSweep = aboutFlap();
      walker.sweep();
      afterTwo = aboutFlap();
    } finally {
      liveStart();
    }
    walker.close();
    ok('BW1-14 a folder that flaps between sweeps is named once, and a refusal held back is named by the next sweep, once', () => {
      assert.strictEqual(tried, 21, `a watch was tried in ${tried} of the 21 rounds: the stand-in did not flap the folder`);
      assert.strictEqual(during, 1, `named ${during} times while it flapped, with no sweep between: ${errs.join(' | ')}`);
      assert.strictEqual(afterSweep, 2, `the sweep did not name the refusal held back (named ${afterSweep} in all)`);
      assert.strictEqual(afterTwo, 2, `a second sweep named it again (named ${afterTwo} in all)`);
    });
  }

  // BW1-15 (N3b): a folder that cannot be read is named once, not at every walk, and is listed for a session that joins
  // (the intake tells a joining session what unwatchable() gives).
  {
    refuseLocked();
    const realReaddir = fs.readdirSync;
    const errs = [];
    const pre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
    fs.mkdirSync(path.join(pre, 'locked'));
    const ignore = effectiveIgnore(pre);
    const walker = createWalker({ root: pre, isIgnored: (rel) => isIgnored(rel, ignore), onPath: () => {}, onError: (e) => errs.push(e.message), settleMs: 0, sweepMs: 0 });
    let listed;
    let readable;
    fs.readdirSync = function readdirSync(p, ...rest) {
      if (path.basename(String(p)) === 'locked') throw Object.assign(new Error(`EACCES: permission denied, scandir '${p}'`), { code: 'EACCES' });
      return realReaddir.call(fs, p, ...rest);
    };
    try {
      walker.start();
      walker.walk(pre); // a later walk of the same tree (a settle walk, a parent's event)
      listed = walker.unwatchable().map((e) => e.message);
      fs.readdirSync = realReaddir; // it can be read now (its watch is still refused)
      walker.sweep(); // the sweep lists the folder it cannot watch, so it reads it
      readable = walker.unwatchable().map((e) => e.message);
    } finally {
      fs.readdirSync = realReaddir;
      liveStart();
    }
    walker.close();
    const reads = errs.filter((m) => m.includes('cannot read') && m.includes(`${path.sep}locked`));
    ok('BW1-15 a folder that cannot be read is named once, and listed for a session that joins until it can be read', () => {
      assert.strictEqual(reads.length, 1, `named ${reads.length} times over two walks: ${reads.join(' | ')}`);
      assert.strictEqual(listed.length, 2, `listed for a joiner: ${JSON.stringify(listed)}`);
      assert.ok(listed[0].includes('cannot watch') && listed[1].includes('cannot read'), `not in the order named: ${JSON.stringify(listed)}`);
      assert.ok(readable.length === 1 && readable[0].includes('cannot watch'), `once it reads, a joiner is told only that it cannot be watched: ${JSON.stringify(readable)}`);
    });
  }

  // BW1-16 (N3a, N3c): a folder its parent lets be listed but not entered (its stat fails with EACCES, and fs.existsSync
  // reads false) is still listed for a session that joins; a folder replaced by a file of the same name is not.
  {
    refuseLocked();
    const pre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
    const locked = path.join(pre, 'locked');
    fs.mkdirSync(locked);
    const ignore = effectiveIgnore(pre);
    const walker = createWalker({ root: pre, isIgnored: (rel) => isIgnored(rel, ignore), onPath: () => {}, onError: () => {}, settleMs: 0, sweepMs: 0 });
    const realStat = fs.statSync;
    const realExists = fs.existsSync;
    let shut;
    let asFile;
    try {
      walker.start();
      fs.statSync = function statSync(p, ...rest) {
        if (String(p) === locked) throw Object.assign(new Error(`EACCES: permission denied, stat '${p}'`), { code: 'EACCES' });
        return realStat.call(fs, p, ...rest);
      };
      fs.existsSync = (p) => (String(p) === locked ? false : realExists.call(fs, p));
      try {
        shut = walker.unwatchable().length;
      } finally {
        fs.statSync = realStat;
        fs.existsSync = realExists;
      }
      fs.rmdirSync(locked);
      fs.writeFileSync(locked, 'a file now\n');
      asFile = walker.unwatchable().length;
    } finally {
      liveStart();
    }
    walker.close();
    ok('BW1-16 a folder that cannot be entered stays listed for a joiner; one replaced by a file is not', () => {
      assert.strictEqual(shut, 1, 'a folder whose stat is refused dropped off the list');
      assert.strictEqual(asFile, 0, "a file in the folder's place is still listed");
    });
  }

  // BW1-17 (W122's own check, before its commit): a refusal held back for the next sweep (N2) is named when the watch
  // ends before a sweep comes: by the walker's close (the standalone route's stop), and on the intake's route by the
  // Sentinel's flush, which the router runs at a session's release and at the intake's stop while the session still
  // watches the folder. Stand-in watches, as BW1-14; the intake half raises the parent's event through its stand-in.
  {
    const EventEmitter = require('events');
    const crypto = require('crypto');
    const { createSentinels } = require('../src/opon/intake/sentinel');
    const { nowMono } = require('../src/opon/intake/mono');
    const { unifiedDiff } = require('../src/reconcile/difftool');
    let deny = false;
    const listeners = new Map();
    fs.watch = function watch(p, opts, cb) {
      if (path.basename(String(p)) === 'flap' && deny) throw Object.assign(new Error(`EACCES: permission denied, watch '${p}'`), { code: 'EACCES' });
      listeners.set(String(p), typeof opts === 'function' ? opts : cb);
      const fake = new EventEmitter();
      fake.close = () => {};
      return fake;
    };
    // Refused, watched, refused: the second refusal comes before any sweep, so it is owed to the next one. A spacer
    // before each new folder keeps it off the last one's inode, as BW1-14's do.
    const flap = (pre, raise) => {
      ['refuse', 'watch', 'refuse'].forEach((how, i) => {
        if (i) fs.rmdirSync(path.join(pre, 'flap'));
        fs.mkdirSync(path.join(pre, `spacer${i}`));
        deny = how === 'refuse';
        fs.mkdirSync(path.join(pre, 'flap'));
        raise();
      });
    };
    const named = (msgs) => msgs.filter((m) => m.includes(`${path.sep}flap`) && m.includes('cannot watch')).length;
    let walkerHalf;
    let intakeHalf;
    try {
      const pre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-')));
      const errs = [];
      const ignore = effectiveIgnore(pre);
      const walker = createWalker({ root: pre, isIgnored: (rel) => isIgnored(rel, ignore), onPath: () => {}, onError: (e) => errs.push(e.message), settleMs: 0, sweepMs: 0 });
      walker.start();
      flap(pre, () => walker.attach(path.join(pre, 'flap')));
      const before = named(errs);
      walker.close();
      const atClose = named(errs);
      walker.close();
      walkerHalf = [before, atClose, named(errs)];
      const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-intake-')));
      const marks = [];
      const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: crypto.randomBytes(32), diffOf: unifiedDiff, emit: (r, m) => marks.push(m), settleMs: 0, sweepMs: 0 });
      s.watch(root, 65536);
      const gaps = () => marks.filter((m) => m.says === 'gap').map((m) => m.detail.lost);
      flap(root, () => listeners.get(root)('rename', 'flap'));
      const owed = named(gaps());
      s.flush([root]);
      const flushed = named(gaps());
      s.stop();
      intakeHalf = [owed, flushed, named(gaps())];
    } finally {
      liveStart();
    }
    ok("BW1-17 a refusal held back for the next sweep is named when the watch ends first: at close, and by the intake's flush", () => {
      assert.deepStrictEqual(walkerHalf, [1, 2, 2], `the walker named the folder [before its close, at it, at a second close] = ${JSON.stringify(walkerHalf)}`);
      assert.deepStrictEqual(intakeHalf, [1, 2, 2], `the intake's Sentinel named it [before its flush, at the flush, at its stop] = ${JSON.stringify(intakeHalf)}`);
    });
  }

  // BW3-1, BW3-2 (Fable's cold check of 52aca0a, N1): the intake starts again while it holds a session whose watch names
  // a gap as it begins, a folder it cannot watch (BW3-1) or a folder past the watch budget (BW3-2): before, that gap took
  // the session on before resume, which then refused, so the intake could not start while it held the session. Two
  // restarts; each writes the restart's gap and then the watch's.
  for (const [name, variant] of [['BW3-1', 'locked'], ['BW3-2', 'budget']]) {
    liveStart();
    const crypto = require('crypto');
    const { createRouter } = require('../src/opon/intake/router');
    const { checkLog, verifySession } = require('../src/verify/session');
    const { nowMono } = require('../src/opon/intake/mono');
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-home-')));
    const userHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-user-')));
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-restart-')));
    fs.writeFileSync(path.join(root, 'a.txt'), 'made up\n');
    const opts = { home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: crypto.randomBytes(32), hookSettingsFor: () => [], sentinel: true, baseline: false, watchRows: true, outsideHome: userHome };
    if (variant === 'locked') {
      fs.mkdirSync(path.join(root, 'locked'));
      refuseLocked();
    } else {
      for (let i = 0; i < 5; i++) fs.mkdirSync(path.join(root, `d${i}`));
      opts.sentinelBudget = { folders: 3 };
    }
    const id = `bw3${variant}`;
    const results = [];
    let router = createRouter(opts);
    let running = true;
    let recs;
    let verified = { ok: false, words: 'not read' };
    try {
      router.payload({ session_id: id, cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, { channel: 'command' });
      router.payload({ session_id: id, cwd: root, hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { channel: 'command' });
      router.stop('test: a planned stop');
      running = false;
      for (let i = 1; i <= 2; i++) {
        router = createRouter(opts);
        running = true;
        try {
          const r = router.resume({});
          results.push({ ok: true, gaps: r.gaps.length, failed: r.failed.length });
        } catch (e) {
          results.push({ ok: false, error: e.message });
        }
        router.stop(`test: restart ${i} over`);
        running = false;
      }
      recs = checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec);
      verified = verifySession(path.join(home, 'sessions', id));
    } finally {
      if (running) router.stop('test over');
      liveStart();
    }
    const gapsAt = recs.map((m, i) => [m, i]).filter(([m]) => m && m.says === 'gap' && m.detail);
    const restarts = gapsAt.filter(([m]) => m.detail.since && m.detail.until).map(([, i]) => i);
    const watchGaps = gapsAt.filter(([m]) => m.detail.root === root).map(([, i]) => i);
    ok(`${name} the intake starts again while it holds a session whose watch names a gap as it begins (${variant})`, () => {
      assert.deepStrictEqual(results, [{ ok: true, gaps: 1, failed: 0 }, { ok: true, gaps: 1, failed: 0 }], JSON.stringify(results));
      assert.strictEqual(restarts.length, 2, `restart gaps at ${JSON.stringify(restarts)}`);
      restarts.forEach((at, k) => {
        const next = k + 1 < restarts.length ? restarts[k + 1] : Infinity;
        assert.ok(watchGaps.some((w) => w > at && w < next), `restart ${k + 1}: no gap of the watch after the restart's gap (watch gaps at ${JSON.stringify(watchGaps)})`);
      });
      assert.strictEqual(verified.ok, true, verified.words);
    });
  }

  // BW3-3 (W122 F1, Fable's check of 16 Dec): two sessions share a folder holding a folder that cannot be watched. After
  // a restart, the first session's watch begins and names it; the second joins that watch, and was told only at its next
  // payload (resume ran watchFor but never nameJoinedBlind). Each session's record now holds the watch's gap after its
  // own restart gap, with no payload after the restart. Seen red first.
  {
    liveStart();
    const crypto = require('crypto');
    const { createRouter } = require('../src/opon/intake/router');
    const { checkLog } = require('../src/verify/session');
    const { nowMono } = require('../src/opon/intake/mono');
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-home-')));
    const userHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-user-')));
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-two-')));
    fs.writeFileSync(path.join(root, 'a.txt'), 'made up\n');
    fs.mkdirSync(path.join(root, 'locked'));
    refuseLocked();
    const opts = { home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: path.join(__dirname, '..', 'src'), orunmilaVersion: '0.0.0-test', installKey: crypto.randomBytes(32), hookSettingsFor: () => [], sentinel: true, baseline: false, watchRows: true, outsideHome: userHome };
    const ids = ['bw33a', 'bw33b'];
    let router = createRouter(opts);
    let running = true;
    const after = {};
    try {
      for (const id of ids) {
        router.payload({ session_id: id, cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, { channel: 'command' });
        router.payload({ session_id: id, cwd: root, hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { channel: 'command' });
      }
      router.stop('test: a planned stop');
      running = false;
      router = createRouter(opts);
      running = true;
      router.resume({});
      router.stop('test: restart over');
      running = false;
      for (const id of ids) {
        const recs = checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec);
        const restart = recs.findIndex((m) => m && m.says === 'gap' && m.detail && m.detail.since && m.detail.until);
        after[id] = restart < 0 ? 'no restart gap' : recs.slice(restart + 1).filter((m) => m && m.says === 'gap' && m.detail && m.detail.root === root).length;
      }
    } finally {
      if (running) router.stop('test over');
      liveStart();
    }
    ok('BW3-3 two sessions share a folder it cannot watch: after a restart each is told at once, the joiner too (W122 F1)', () => {
      for (const id of ids) assert.ok(typeof after[id] === 'number' && after[id] >= 1, `${id}: the watch's gaps after its restart gap = ${JSON.stringify(after[id])}`);
    });
  }

  // BW4-1, BW4-2 (1.3.0): the folder a watch begins on has the same dead time as one that appears later. A file changed,
  // one made (in a new folder too) and one removed right after the watch began were lost for good on macOS, though the
  // rows said the watch held. Each Sentinel looks again once its watch has had time to go live.
  for (const which of ['intake', 'watch-fs']) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-home-'));
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-first-')));
    fs.mkdirSync(path.join(root, 'sub'));
    for (const n of ['a', 'b', 'same']) fs.writeFileSync(path.join(root, 'sub', `${n}.txt`), n);
    await sleep(150); // so its next write has a time of its own on every system: BW4-3 to BW4-6 are for one that has not
    const prevHome = process.env.ORUNMILA_HOME;
    process.env.ORUNMILA_HOME = home;
    delete require.cache[require.resolve('../src/store/eventlog')];
    delete require.cache[require.resolve('../src/capture/fs-sentinel')];
    const marks = [];
    let s;
    let list;
    let late;
    deadStart();
    try {
      if (which === 'intake') {
        const { createSentinels } = require('../src/opon/intake/sentinel');
        const { nowMono } = require('../src/opon/intake/mono');
        s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: Buffer.alloc(32, 3), diffOf: () => 'd', emit: (r, m) => marks.push(m), sweepMs: 0 });
        s.watch(root, 65536);
        list = () => marks.filter((m) => m.source === 'sentinel').map((m) => `${m.says} ${m.target.path}`).sort();
      } else {
        const eventlog = require('../src/store/eventlog');
        s = require('../src/capture/fs-sentinel').startSentinel({ root, log: () => {}, sweepMs: 0 });
        const says = { create: 'created', modify: 'modified', delete: 'deleted' };
        list = () => eventlog.readAll().filter((e) => e.type === 'file_write').map((e) => `${says[e.change_kind]} ${e.rel_path}`).sort();
      }
      fs.writeFileSync(path.join(root, 'sub', 'a.txt'), 'A'); // as long as it was: told by its times alone
      fs.rmSync(path.join(root, 'sub', 'b.txt'));
      fs.mkdirSync(path.join(root, 'new'));
      fs.writeFileSync(path.join(root, 'new', 'c.txt'), 'c');
      await waitFor(() => list().length >= 3);
      await sleep(DEAD_MS + 200);
      late = list();
      fs.writeFileSync(path.join(root, 'new', 'c.txt'), 'c2'); // the folder made then is watched from the look on
      await waitFor(() => list().length >= 4);
      ok(`BW4-${which === 'intake' ? 1 : 2} (${which}): what changed in the first moments of a watch is recorded, once, a second later, and a folder made then is watched`, () => {
        assert.deepStrictEqual(late, ['created new/c.txt', 'deleted sub/b.txt', 'modified sub/a.txt']);
        assert.deepStrictEqual(list(), ['created new/c.txt', 'deleted sub/b.txt', 'modified new/c.txt', 'modified sub/a.txt']);
      });
    } finally {
      liveStart();
      s.stop();
      if (prevHome === undefined) delete process.env.ORUNMILA_HOME;
      else process.env.ORUNMILA_HOME = prevHome;
    }
  }

  // BW4-3 to BW4-6 (GitHub run 51523081152, Linux: BW4-1's edit was missed): file times move in steps (some thousandths of a
  // second on Linux, whole seconds or two on some drives), so a file written, read by the watch and written again at once
  // can keep its size and its times. The step is made here on every OS: a.txt's times stay those of its first write.
  for (const [n, which, look, whole] of [
    [3, 'intake', 'second', false],
    [4, 'watch-fs', 'second', false],
    [5, 'intake', 'last', false],
    [6, 'intake', 'second', true],
  ]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-home-'));
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-step-')));
    const prevHome = process.env.ORUNMILA_HOME;
    process.env.ORUNMILA_HOME = home;
    delete require.cache[require.resolve('../src/store/eventlog')];
    delete require.cache[require.resolve('../src/capture/fs-sentinel')];
    const a = path.join(root, 'a.txt');
    const real = { statSync: fs.statSync, fstatSync: fs.fstatSync };
    const marks = [];
    let s;
    let got;
    let list;
    fs.watch = () => Object.assign(new (require('events'))(), { close() {} }); // reports nothing: only a look can find it
    try {
      fs.writeFileSync(path.join(root, 'same.txt'), 's');
      fs.writeFileSync(a, 'a');
      const { ino } = fs.statSync(a);
      const at = whole ? Math.floor((Date.now() - 200) / 1000) * 1000 : Date.now();
      for (const k of ['statSync', 'fstatSync'])
        fs[k] = (...args) => {
          const st = real[k].apply(fs, args);
          return st && st.ino === ino ? Object.assign(st, { mtimeMs: at, ctimeMs: at }) : st;
        };
      const settleMs = look === 'last' ? 0 : 300;
      if (which === 'intake') {
        const { createSentinels } = require('../src/opon/intake/sentinel');
        const { nowMono } = require('../src/opon/intake/mono');
        s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: Buffer.alloc(32, 3), diffOf: () => 'd', emit: (r, m) => marks.push(m), settleMs, sweepMs: 0 });
        s.watch(root, 65536);
        list = () => marks.filter((m) => m.source === 'sentinel').map((m) => `${m.says} ${m.target.path}`);
      } else {
        const eventlog = require('../src/store/eventlog');
        s = require('../src/capture/fs-sentinel').startSentinel({ root, log: () => {}, settleMs, sweepMs: 0 });
        list = () => eventlog.readAll().filter((e) => e.type === 'file_write').map((e) => `${e.change_kind === 'modify' ? 'modified' : e.change_kind} ${e.rel_path}`);
      }
      fs.writeFileSync(a, 'A');
      if (look === 'last') s.recheck([root]);
      await waitFor(() => list().length >= 1, 2000);
      await sleep(300);
      got = list();
    } finally {
      Object.assign(fs, real);
      liveStart();
      s.stop();
      if (prevHome === undefined) delete process.env.ORUNMILA_HOME;
      else process.env.ORUNMILA_HOME = prevHome;
    }
    ok(`BW4-${n} (${which}): a file written again so soon that its size and times did not move is recorded by the ${look} look${whole ? ', on a drive that keeps whole seconds' : ''}`, () => assert.deepStrictEqual(got, ['modified a.txt']));
  }

  // BX-11 (Fable's F2): a listener that throws as the walker names what it held back leaves no watch open.
  {
    let open = 0;
    fs.watch = function watch(p, opts, cb) {
      const w = plainWatch(p, opts, cb);
      const close = w.close.bind(w);
      open++;
      w.close = () => {
        open--;
        close();
      };
      return w;
    };
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-close-')));
    fs.mkdirSync(path.join(root, 'locked'));
    let angry = false;
    let bad = false;
    const watch = fs.watch;
    fs.watch = function refusing(p, opts, cb) {
      if (bad && path.basename(String(p)) === 'locked') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return watch(p, opts, cb);
    };
    const w = createWalker({ root, isIgnored: () => false, onPath: () => {}, onError: () => { if (angry) throw new Error('a listener that fails'); } });
    const locked = path.join(root, 'locked');
    bad = true;
    fs.rmdirSync(locked); fs.mkdirSync(locked);
    w.start(); // refused: named
    bad = false;
    w.attach(locked);
    bad = true;
    fs.rmdirSync(locked); fs.mkdirSync(locked);
    w.attach(locked); // refused again before a sweep: held back for the close
    angry = true;
    assert.throws(() => w.close(), /a listener that fails/);
    ok('BX-11 a listener that fails at the close leaves no watch open', () => assert.strictEqual(open, 0));
    liveStart();
  }

  // BX-30 to BX-35 (Fable's F3, F4, F5): what the walker says of a folder it could not watch or read, once that has
  // changed. Every watch is a stand-in with no handle on a folder, as BW1-14's, so every OS runs it alike.
  {
    const EventEmitter = require('events');
    const crypto = require('crypto');
    const { createSentinels } = require('../src/opon/intake/sentinel');
    const { nowMono } = require('../src/opon/intake/mono');
    const { unifiedDiff } = require('../src/reconcile/difftool');
    const realReaddir = fs.readdirSync;
    const refused = new Set(); // names whose watch is refused
    const shut = new Set(); // names that cannot be read
    const listeners = new Map();
    fs.watch = function watch(p, opts, cb) {
      if (refused.has(path.basename(String(p)))) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      listeners.set(String(p), typeof opts === 'function' ? opts : cb);
      const fake = new EventEmitter();
      fake.close = () => {};
      return fake;
    };
    fs.readdirSync = function readdirSync(p, ...rest) {
      if (shut.has(path.basename(String(p)))) throw Object.assign(new Error('EACCES: permission denied, scandir'), { code: 'EACCES' });
      return realReaddir.call(fs, p, ...rest);
    };
    let spacers = 0;
    // A walker over a new folder holding `names`; remake(name, no) makes one again, its watch refused when `no`.
    const setUp = (names) => {
      const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-past-')));
      for (const n of names) fs.mkdirSync(path.join(root, n));
      const errs = [];
      const w = createWalker({ root, isIgnored: (r) => r.startsWith('spacer'), onPath: () => {}, onError: (e) => errs.push(e), settleMs: 0, sweepMs: 0 });
      const remake = (name, no) => {
        if (no) refused.add(name);
        else refused.delete(name);
        fs.rmdirSync(path.join(root, name));
        fs.mkdirSync(path.join(root, `spacer${spacers++}`)); // so the new folder is unlikely to take the old one's inode
        fs.mkdirSync(path.join(root, name));
        w.attach(path.join(root, name));
      };
      const since = (fn) => {
        errs.length = 0;
        fn();
        return errs.map((e) => [e.past === true, e.message.split(`${root}${path.sep}`).join('')]);
      };
      return { root, errs, w, remake, since };
    };
    const PAST = [[true, 'fs-sentinel: could not watch locked for a time since the last sweep: EACCES: permission denied']];
    const NOW = [[false, 'fs-sentinel: cannot watch locked: EACCES: permission denied']];
    const got = {};
    try {
      refused.add('locked');
      const a = setUp(['locked']);
      got.first = a.since(() => a.w.start());
      a.remake('locked', false);
      a.remake('locked', true); // refused again before a sweep: held back
      a.remake('locked', false); // and watched again
      got.watched = a.since(() => a.w.sweep());
      a.w.sweep(); // the sweep above named it, so one more must begin
      got.atOnce = a.since(() => a.remake('locked', true)); // a sweep has begun since it was named: named at once
      a.remake('locked', false);
      a.remake('locked', true);
      got.still = a.since(() => a.w.nameOwed());
      a.remake('locked', false);
      a.remake('locked', true);
      fs.rmdirSync(path.join(a.root, 'locked'));
      got.gone = a.since(() => a.w.nameOwed());
      a.w.close();

      const t = setUp(['locked']); // still refused: a timed sweep names what was held back
      t.w.start();
      t.remake('locked', false);
      t.remake('locked', true);
      t.errs.length = 0;
      await t.w.sweepSoon();
      got.timed = t.errs.length;
      t.w.close();

      for (const n of ['one', 'two']) refused.add(n);
      const o = setUp(['one', 'two']);
      o.w.start();
      const order = () => o.w.unwatchable().map((e) => path.basename(e.message.split(': ')[1]));
      const before = order();
      o.remake(before[0], false);
      o.w.sweep();
      o.remake(before[0], true);
      got.order = [before, order()];
      o.w.close();

      refused.clear();
      const r = setUp(['locked']);
      r.w.start();
      shut.add('locked');
      got.reads = r.since(() => {
        r.w.sweep();
        r.w.sweep();
      });
      got.readListed = r.w.unwatchable().length;
      shut.clear();
      r.w.walk(r.root); // a walk, not a sweep, reads it again
      got.readAgain = r.w.unwatchable().length;
      shut.add('locked');
      fs.rmdirSync(path.join(r.root, 'locked'));
      r.w.close();
      shut.clear();

      const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-blind-past-')));
      const marks = [];
      const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: crypto.randomBytes(32), diffOf: unifiedDiff, emit: (_, m) => marks.push(m), settleMs: 0, sweepMs: 0 });
      s.watch(root, 65536);
      [true, false, true, false].forEach((no, i) => {
        if (i) fs.rmdirSync(path.join(root, 'locked'));
        fs.mkdirSync(path.join(root, `spacer${i}`));
        if (no) refused.add('locked');
        else refused.delete('locked');
        fs.mkdirSync(path.join(root, 'locked'));
        listeners.get(root)('rename', 'locked');
      });
      s.flush([root]);
      s.stop();
      got.gaps = marks.filter((m) => m.says === 'gap' && m.detail.lost.includes(`${path.sep}locked`)).map((m) => m.detail.lost.split('; ').pop());
    } finally {
      fs.readdirSync = realReaddir;
      liveStart();
    }
    ok('BX-30 a refusal that was over before it was named says it was for a time, not that it still is', () => {
      assert.deepStrictEqual(got.first, NOW, 'control: the first refusal is named as it is');
      assert.deepStrictEqual(got.watched, PAST, 'watched again since');
      assert.deepStrictEqual(got.gone, PAST, 'gone since');
      assert.deepStrictEqual(got.still, NOW, 'one still refused is named as it is');
    });
    ok('BX-31 a sweep names a folder it holds and cannot read, once', () => {
      assert.deepStrictEqual(got.reads, [[false, 'fs-sentinel: cannot read locked: EACCES: permission denied, scandir']]);
      assert.strictEqual(got.readListed, 1, 'and a session that joins is told');
    });
    ok('BX-32 a folder a walk can read again is no longer listed', () => assert.strictEqual(got.readAgain, 0));
    ok('BX-33 a timed sweep names a refusal held back, and one that comes after a sweep is named at once', () => {
      assert.strictEqual(got.timed, 1);
      assert.deepStrictEqual(got.atOnce, NOW);
    });
    ok('BX-34 a folder named again goes to the end of the list', () => assert.deepStrictEqual(got.order[1], [got.order[0][1], got.order[0][0]]));
    ok("BX-35 the intake's gap says what was lost then, for a refusal that is over", () => {
      assert.deepStrictEqual(got.gaps, ['changes there are not recorded live', 'changes there were not recorded live then']);
    });
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
