// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/unreadable.js: UR, a file that is there and cannot be read is never recorded as deleted (1.3.0; found 22 Dec
 * 2026, by running both Sentinels on a `chmod 000` file: "deleted" on each).
 *
 * A Sentinel reads a file after each event for it. A read the system refuses (no permission, another program's lock on
 * Windows, no file handle left) says nothing of the file's being there. Until it can be read it is judged by its size
 * and times (src/capture/fs-sentinel/unread.js): nothing moved, nothing recorded; its size or modified time moved, a
 * change with its text unknown, and one gap; its other times alone, the gap alone (its permissions, or a modified time
 * set back: whether its text changed is not known).
 *
 * The refusals are made here by fs.openSync and fs.statSync refusing a path, the same on every OS. UR17 makes real ones:
 * a file's mode on macOS and Linux, another program's lock on Windows.
 *
 *   UR1-UR9    the Sentinel inside the intake
 *   UR10       a folder that cannot be looked into is not gone, nor is anything in it
 *   UR11       a session's start reads the tree in another thread: what it could not read is handed over as such
 *   UR12       the judge: never Clean, and a file only locked for a time adds no finding
 *   UR13       `orunmila watch` and `watch-fs`, the same rules
 *   UR14       the hooks: an edit's file that cannot be read before or after it
 *   UR15       Protocol's listing of an unwatched folder
 *   UR16       the outside tripwire
 *   UR17       a real refusal, on this OS
 *   UR18       no file of either Sentinel asks fs.existsSync whether something is gone
 *   UR19       a watch of one folder's own files made whole keeps what it knows of a file it was refused
 *   UR20       the trail page: words for such a write, never "0 lines"
 *   UR21       thousands of refused files are looked at in turn, a bounded number at a time
 *   UR22-UR25  the tampering checks: a settings file, a law file or a file of Orunmila's own code locked for a moment is no
 *              tampering, and costs no hook's record; one refused for good is, and says so
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, sleep, awaitWatching, slash, ROOT, WINDOWS } = require('./helpers');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { createSentinels, snapFile } = require('../src/opon/intake/sentinel');
const { unifiedDiff } = require('../src/reconcile/difftool');
const { nowMono } = require('../src/opon/intake/mono');

const KEY = crypto.randomBytes(32);
const sha = (text) => 'sha256:' + crypto.createHash('sha256').update(Buffer.from(text)).digest('hex');
const real = (p) => fs.realpathSync.native(p);

// --- a path the system refuses, on every OS ----------------------------------------------------
const refused = new Map(); // path -> the code a read of it fails with
const hidden = new Map(); // path -> the code a look at it (stat) fails with
const moments = new Map(); // path -> how many more reads of it are refused before it lets go; without one it never does
const asked = new Map(); // path -> how many reads of it were refused
const openSync = fs.openSync;
const statSync = fs.statSync;
const no = (code, call, p) => Object.assign(new Error(`${code}: refused by this test, ${call} '${p}'`), { code, syscall: call, path: String(p) });
fs.openSync = function (p, flags, ...rest) {
  const code = refused.get(String(p)) || hidden.get(String(p));
  if (code && typeof flags === 'number' && (flags & 3) === fs.constants.O_RDONLY) {
    asked.set(String(p), (asked.get(String(p)) || 0) + 1);
    if (moments.has(String(p))) {
      moments.set(String(p), moments.get(String(p)) - 1);
      if (moments.get(String(p)) <= 0) for (const m of [refused, moments]) m.delete(String(p));
    }
    throw no(code, 'open', p);
  }
  return openSync.call(fs, p, flags, ...rest);
};
fs.statSync = function (p, ...rest) {
  const code = hidden.get(String(p));
  if (code) throw no(code, 'stat', p);
  return statSync.call(fs, p, ...rest);
};

async function until(cond, ms = 6000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (cond()) return true;
  return cond();
}

const UNREAD = [60, 120, 240]; // the looks, far shorter than the shipped 300, 600 and 1200 ms
const LOOKS = 60 + 120 + 240;

/** The intake's Sentinel on one throwaway folder, its marks collected. */
function watched({ files = {}, budget, unreadEveryMs = 60000, settleMs, initial = null, before = null, debounceMs = 40 } = {}) {
  const root = real(tmpDir());
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  if (before) before(root);
  const marks = [];
  const s = createSentinels({
    clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }),
    key: KEY,
    diffOf: unifiedDiff,
    emit: (r, mark, keep) => marks.push({ ...mark, keep }),
    debounceMs,
    budget,
    settleMs,
    sweepMs: 0,
    unreadMs: UNREAD,
    unreadEveryMs,
  });
  s.watch(root, 1024 * 1024, initial ? initial(root) : null);
  const at = (name) => path.join(root, name);
  const of = (name) => marks.filter((m) => m.source === 'sentinel' && m.target.path === name);
  const says = (name) => of(name).map((m) => m.says);
  const gaps = () => marks.filter((m) => m.says === 'gap').map((m) => m.detail.lost);
  const live = async () => assert.ok(await awaitWatching(root, (p) => of(path.relative(root, p)).length > 0), 'the watch never went live');
  const done = () => {
    for (const m of [refused, hidden]) m.clear();
    s.stop();
    rmrf(root);
  };
  return { root, s, marks, at, of, says, gaps, live, done };
}

// --- the Sentinel inside the intake -------------------------------------------------------------

it('UR1: a file changed and then refused to every read is recorded as changed, its text unknown, and named in one gap; it is never recorded as deleted', async () => {
  const t = watched({ files: { 'a.txt': 'one\n' } });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EACCES');
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.of('a.txt').length > 0), 'nothing was recorded');
    await sleep(LOOKS);
    assert.deepStrictEqual(t.says('a.txt'), ['modified']);
    const d = t.of('a.txt')[0].detail;
    assert.strictEqual(d.fingerprint, null, 'its text after is unknown, not absent');
    assert.strictEqual(d.entry, 'unreadable', 'and the mark says why, for a program that reads it');
    assert.strictEqual(d.fingerprint_before, sha('one\n'), 'its text before is known');
    assert.strictEqual(d.size, 8, 'its size is known without reading it');
    assert.strictEqual(d.lines_added, null);
    assert.strictEqual(d.lines_removed, null);
    assert.deepStrictEqual(t.of('a.txt')[0].keep, [], 'no diff is made up');
    assert.strictEqual(t.gaps().length, 1, JSON.stringify(t.gaps()));
    assert.ok(/a\.txt/.test(t.gaps()[0]) && /could not be read/.test(t.gaps()[0]) && /EACCES/.test(t.gaps()[0]), t.gaps()[0]);
  } finally {
    t.done();
  }
});

it('UR1b: a change that leaves the size as it was, then refused, is still a change', async () => {
  const t = watched({ files: { 'a.txt': 'one\n' } });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EACCES');
    fs.writeFileSync(t.at('a.txt'), 'two\n');
    assert.ok(await until(() => t.gaps().length > 0), 'nothing was said');
    assert.deepStrictEqual(t.says('a.txt'), ['modified']);
  } finally {
    t.done();
  }
});

it('UR1c: each later change to it, still refused, is recorded too, from an unknown text to an unknown text, with no gap more', async () => {
  const t = watched({ files: { 'a.txt': 'one\n' } });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EACCES');
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.of('a.txt').length === 1));
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\nthree\n');
    assert.ok(await until(() => t.of('a.txt').length === 2), 'its second change was not recorded');
    assert.deepStrictEqual(t.of('a.txt').map((m) => [m.says, m.detail.fingerprint_before, m.detail.fingerprint, m.detail.size]), [['modified', sha('one\n'), null, 8], ['modified', null, null, 14]]);
    assert.strictEqual(t.gaps().length, 1, JSON.stringify(t.gaps()));
  } finally {
    t.done();
  }
});

it('UR2: a file refused for a moment (a virus scanner, an editor\'s lock) is read when it lets go: one change, its text and diff whole, stamped at its event, and no gap', async () => {
  const t = watched({ files: { 'a.txt': 'one\n' } });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EBUSY');
    const wrote = Date.now();
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    await sleep(110); // past the debounce and into the looks
    assert.deepStrictEqual(t.says('a.txt'), [], 'said before the looks were over');
    refused.clear();
    assert.ok(await until(() => t.of('a.txt').length > 0), 'the change was never recorded');
    const m = t.of('a.txt')[0];
    assert.strictEqual(m.says, 'modified');
    assert.strictEqual(m.detail.fingerprint, sha('one\ntwo\n'));
    assert.strictEqual(m.detail.lines_added, 1);
    assert.ok(m.keep[0].text.includes('+two'), 'the diff is kept');
    assert.ok(Date.parse(m.observed_at) - wrote < 100, `stamped ${Date.parse(m.observed_at) - wrote} ms after the write, not at its event`);
    assert.deepStrictEqual(t.gaps(), []);
  } finally {
    t.done();
  }
});

it('UR3: a new file refused to every read is recorded as created, its text unknown; read again later, as modified from an unknown text; removed, as deleted', async () => {
  const t = watched({ unreadEveryMs: 150 });
  try {
    await t.live();
    refused.set(t.at('new.txt'), 'EBUSY');
    fs.writeFileSync(t.at('new.txt'), 'hello\n');
    assert.ok(await until(() => t.of('new.txt').length === 1), 'the new file was never recorded');
    assert.strictEqual(t.of('new.txt')[0].says, 'created');
    assert.strictEqual(t.of('new.txt')[0].detail.fingerprint, null);
    assert.ok(!('fingerprint_before' in t.of('new.txt')[0].detail), 'a created mark leaves fingerprint_before out (line 265)');
    refused.clear(); // no event comes with a lock's end: the Sentinel looks again by itself
    assert.ok(await until(() => t.of('new.txt').length === 2), 'the file was not looked at again');
    const m = t.of('new.txt')[1];
    assert.strictEqual(m.says, 'modified', 'the record already says it was created');
    assert.strictEqual(m.detail.fingerprint_before, null);
    assert.strictEqual(m.detail.fingerprint, sha('hello\n'));
    assert.strictEqual(m.detail.lines_added, null, 'against an unknown text there are no lines to count');
    fs.rmSync(t.at('new.txt'));
    assert.ok(await until(() => t.of('new.txt').length === 3), 'its removal was not recorded');
    assert.strictEqual(t.of('new.txt')[2].says, 'deleted');
    assert.strictEqual(t.gaps().length, 1, 'the file is named once');
  } finally {
    t.done();
  }
});

it('UR4: a file only locked, with neither its size nor its times moved, adds nothing to the record', async () => {
  // The walk of a folder that appeared reads its files again after settleMs: a reading with no change behind it.
  const t = watched({ settleMs: 700, unreadEveryMs: 100 });
  try {
    await t.live();
    fs.mkdirSync(t.at('d'));
    fs.writeFileSync(t.at('d/a.txt'), 'one\n');
    assert.ok(await until(() => t.says('d/a.txt').length === 1), 'the new file was never recorded');
    refused.set(t.at(path.join('d', 'a.txt')), 'EBUSY');
    let looks = 0;
    const open = fs.openSync;
    fs.openSync = function (p, ...rest) {
      if (String(p) === t.at(path.join('d', 'a.txt'))) looks++;
      return open.call(fs, p, ...rest);
    };
    try {
      assert.ok(await until(() => looks >= 5), `the second walk and the looks never came (${looks})`);
    } finally {
      fs.openSync = open;
    }
    assert.deepStrictEqual(t.says('d/a.txt'), ['created']);
    assert.deepStrictEqual(t.gaps(), []);
    refused.clear();
    await sleep(250);
    assert.deepStrictEqual(t.says('d/a.txt'), ['created'], 'read again, the same');
    fs.writeFileSync(t.at('d/a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.says('d/a.txt').length === 2), 'a later change was not recorded');
    assert.strictEqual(t.of('d/a.txt')[1].detail.fingerprint_before, sha('one\n'), 'its text before the lock was kept');
  } finally {
    t.done();
  }
});

it('UR4b: a file touched, its text as it was, then locked: still nothing, as the touch was read', async () => {
  const t = watched({ settleMs: 900, unreadEveryMs: 100 });
  const f = () => t.at(path.join('d', 'a.txt'));
  const open = fs.openSync;
  let looks = 0;
  try {
    await t.live();
    fs.mkdirSync(t.at('d'));
    fs.writeFileSync(f(), 'one\n');
    assert.ok(await until(() => t.says('d/a.txt').length === 1), 'the new file was never recorded');
    fs.openSync = function (p, ...rest) {
      if (String(p) === f()) looks++;
      return open.call(fs, p, ...rest);
    };
    fs.utimesSync(f(), new Date(), new Date(Date.now() - 60000));
    assert.ok(await until(() => looks >= 1), 'the touch was never read');
    refused.set(f(), 'EBUSY');
    looks = 0;
    assert.ok(await until(() => looks >= 5), `the second walk and the looks never came (${looks})`);
    assert.deepStrictEqual([t.says('d/a.txt'), t.gaps()], [['created'], []]);
  } finally {
    fs.openSync = open;
    t.done();
  }
});

it('UR5: a file whose permissions alone changed, now refused, is named in a gap and not recorded as changed; a modified time set back to hide a change is named the same way', async () => {
  const t = watched({ files: { 'a.txt': 'one\n', 'b.txt': 'one\n' } });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EACCES');
    fs.chmodSync(t.at('a.txt'), 0o444); // its change time moves, its size and modified time do not
    refused.set(t.at('b.txt'), 'EACCES');
    const was = fs.lstatSync(t.at('b.txt'));
    fs.writeFileSync(t.at('b.txt'), 'two\n'); // the same size
    fs.utimesSync(t.at('b.txt'), was.atime, was.mtime); // and its modified time as it was, near enough
    assert.ok(await until(() => t.gaps().join().includes('a.txt') && t.gaps().join().includes('b.txt')), JSON.stringify([t.gaps(), t.says('b.txt')]));
    assert.deepStrictEqual(t.says('a.txt'), [], 'no change is claimed for it');
    assert.ok(!t.says('b.txt').includes('deleted'));
  } finally {
    fs.chmodSync(t.at('a.txt'), 0o644);
    t.done();
  }
});

it('UR6: many files refused at once are one gap: ten named, the rest counted; each still has its own record', async () => {
  const names = Array.from({ length: 14 }, (_, i) => `f${String(i).padStart(2, '0')}.txt`);
  const t = watched({ files: Object.fromEntries(names.map((n) => [n, 'one\n'])), debounceMs: 150 });
  try {
    await t.live();
    for (const n of names) refused.set(t.at(n), 'EMFILE');
    for (const n of names) fs.writeFileSync(t.at(n), 'one\ntwo\n');
    assert.ok(await until(() => names.every((n) => t.says(n).length === 1)), JSON.stringify(names.map((n) => t.says(n))));
    await sleep(100);
    assert.ok(names.every((n) => t.says(n)[0] === 'modified'), 'none of them deleted: no file handle was left');
    const all = t.gaps();
    assert.strictEqual(all.length, 1, JSON.stringify(all));
    assert.ok(all[0].includes('14 files') && all[0].includes('and 4 more'), all[0]);
    assert.strictEqual(names.filter((n) => all[0].includes(n)).length, 10, all[0]);
  } finally {
    t.done();
  }
});

it('UR7: a flush (a release, a stop) does not wait out the looks: a file still refused then is recorded at once, and one it can read by then is recorded whole', async () => {
  const t = watched({ files: { 'a.txt': 'one\n', 'b.txt': 'one\n' } });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EBUSY');
    refused.set(t.at('b.txt'), 'EBUSY');
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    fs.writeFileSync(t.at('b.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.s.health(t.root).pending === 2 && t.s.health(t.root).raw > 0), 'the events never came');
    await sleep(60);
    assert.ok(t.s.health(t.root).pending >= 2, 'a file waiting to be read again is still waiting, by the Sentinel\'s own account'); // a late event of the folder's own may wait beside the two (an Intel Mac in CI, 23 Dec 2026)
    refused.delete(t.at('b.txt'));
    t.s.flush();
    assert.deepStrictEqual(t.says('a.txt'), ['modified']);
    assert.strictEqual(t.of('a.txt')[0].detail.fingerprint, null);
    assert.deepStrictEqual(t.says('b.txt'), ['modified']);
    assert.strictEqual(t.of('b.txt')[0].detail.fingerprint, sha('one\ntwo\n'));
    assert.strictEqual(t.gaps().length, 1);
    assert.strictEqual(t.s.health(t.root).pending, 0);
  } finally {
    t.done();
  }
});

it('UR8: a file already refused when the watch begins is held as there: nothing is said of it, and a change to it is recorded; read again unmoved it is taken as it is', async () => {
  const t = watched({
    files: { 'a.txt': 'one\n', 'b.txt': 'one\n', 'c.txt': 'one\n', 'd.txt': 'one\n' },
    before: (root) => ['a.txt', 'b.txt', 'c.txt', 'd.txt'].forEach((n) => refused.set(path.join(root, n), 'EACCES')),
    unreadEveryMs: 100,
  });
  try {
    await t.live();
    await sleep(LOOKS + 200);
    assert.deepStrictEqual(t.gaps(), [], 'nothing changed, so nothing is owed');
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.says('a.txt').length === 1), 'a change to a file it never read was not recorded');
    assert.strictEqual(t.says('a.txt')[0], 'modified', 'it was there when the watch began');
    assert.strictEqual(t.of('a.txt')[0].detail.fingerprint_before, null);
    assert.strictEqual(t.of('a.txt')[0].detail.fingerprint, null);
    assert.strictEqual(t.gaps().length, 1);
    refused.delete(t.at('b.txt'));
    await sleep(300);
    assert.deepStrictEqual(t.says('b.txt'), [], 'taken as it is');
    fs.writeFileSync(t.at('b.txt'), 'two\n');
    assert.ok(await until(() => t.says('b.txt').length === 1));
    assert.strictEqual(t.of('b.txt')[0].detail.fingerprint_before, sha('one\n'), 'its text is known from then on');
    refused.delete(t.at('c.txt'));
    fs.writeFileSync(t.at('c.txt'), 'two and more\n');
    assert.ok(await until(() => t.says('c.txt').length === 1));
    assert.strictEqual(t.says('c.txt')[0], 'modified');
    assert.strictEqual(t.of('c.txt')[0].detail.fingerprint_before, null, 'its text before was never read');
    assert.strictEqual(t.of('c.txt')[0].detail.lines_added, null);
    assert.ok(t.gaps().some((g) => g.includes('c.txt')), 'and the record says so');
    refused.delete(t.at('d.txt'));
    fs.chmodSync(t.at('d.txt'), 0o444); // readable now, and touched: whether its text changed before is not known (0o600 is no change on Windows)
    assert.ok(await until(() => t.gaps().some((g) => g.includes('d.txt'))), JSON.stringify(t.gaps()));
    assert.deepStrictEqual(t.says('d.txt'), [], 'no change is claimed for it');
    fs.chmodSync(t.at('d.txt'), 0o644);
    fs.writeFileSync(t.at('d.txt'), 'two\n');
    assert.ok(await until(() => t.says('d.txt').length === 1));
    assert.strictEqual(t.of('d.txt')[0].detail.fingerprint_before, sha('one\n'), 'held from then on');
  } finally {
    t.done();
  }
});

it('UR9: a file removed while it is refused is recorded as deleted, once, with the text it was last read with', async () => {
  const t = watched({ files: { 'a.txt': 'one\n' }, unreadEveryMs: 100 });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EACCES');
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.says('a.txt').length === 1));
    refused.clear();
    fs.rmSync(t.at('a.txt'));
    assert.ok(await until(() => t.says('a.txt').length === 2));
    await sleep(300);
    assert.deepStrictEqual(t.says('a.txt'), ['modified', 'deleted']);
    assert.strictEqual(t.of('a.txt')[1].detail.fingerprint_before, sha('one\n'));
  } finally {
    t.done();
  }
});

it('UR9b: a file refused, changed and then put back is read again as it was: the record says it changed and is back, from an unknown text', async () => {
  const t = watched({ files: { 'a.txt': 'one\n' }, unreadEveryMs: 100 });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EACCES');
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.says('a.txt').length === 1));
    fs.writeFileSync(t.at('a.txt'), 'one\n');
    refused.clear();
    assert.ok(await until(() => t.of('a.txt').some((m) => m.detail.fingerprint === sha('one\n'))), JSON.stringify(t.of('a.txt').map((m) => m.detail)));
    const last = t.of('a.txt')[t.of('a.txt').length - 1];
    assert.strictEqual(last.says, 'modified');
    assert.strictEqual(last.detail.fingerprint_before, null, 'a change from a text to the same text is none');
    fs.writeFileSync(t.at('a.txt'), 'three\n');
    assert.ok(await until(() => t.of('a.txt').some((m) => m.detail.fingerprint === sha('three\n'))));
    const next = t.of('a.txt')[t.of('a.txt').length - 1];
    assert.strictEqual(next.detail.fingerprint_before, sha('one\n'), 'and is held whole again');
    assert.strictEqual(next.detail.lines_added, 1);
  } finally {
    t.done();
  }
});

// --- gone, or only out of reach -------------------------------------------------------------------

it('UR10: a folder that cannot be looked into is not gone: neither it nor a file the watch holds there is recorded as deleted', async () => {
  // Without, and with, an event for one of its files too: such a file is recorded as deleted by the flush gone() begins with,
  // and is not in its count (a slow Mac on GitHub brought one by itself, 24 Dec 2026).
  for (const own of [false, true]) {
    const t = watched({ files: { 'd/a.txt': 'one\n', 'd/b.txt': 'one\n', 'c.txt': 'one\n' } });
    try {
      await t.live();
      for (const p of ['d', path.join('d', 'a.txt'), path.join('d', 'b.txt')]) hidden.set(t.at(p), 'EACCES');
      assert.strictEqual(t.s.gone(t.root), 0, 'the root\'s own check read a refusal as a removal');
      if (own) {
        fs.utimesSync(t.at(path.join('d', 'b.txt')), 1, 1);
        await sleep(150);
      }
      fs.renameSync(t.at('d'), t.at('d2')); // an event for `d`, whose path is refused
      await sleep(LOOKS + 300);
      assert.deepStrictEqual([t.says('d/a.txt'), t.says('d/b.txt')], [[], []]);
      hidden.clear();
      t.s.gone(t.root);
      assert.deepStrictEqual([t.says('d/a.txt'), t.says('d/b.txt')], [['deleted'], ['deleted']], `a removal is still one once the system says so, once each (an event of its own: ${own})`);
    } finally {
      t.done();
    }
  }
});

it('UR10d: a folder moved away takes with it the file in it that was never read: both its files are recorded as deleted then, not at the next look a minute later', async () => {
  const t = watched({ files: { 'd/a.txt': 'one\n', 'd/never.txt': 'one\n' }, before: (root) => refused.set(path.join(root, 'd', 'never.txt'), 'EACCES') });
  const away = real(tmpDir());
  try {
    await t.live();
    await sleep(LOOKS + 150); // past its first looks
    fs.renameSync(t.at('d'), path.join(away, 'd'));
    assert.ok(await until(() => t.says('d/a.txt').length > 0 && t.says('d/never.txt').length > 0), JSON.stringify([t.says('d/a.txt'), t.says('d/never.txt')]));
    assert.deepStrictEqual([t.says('d/a.txt'), t.says('d/never.txt')], [['deleted'], ['deleted']]);
  } finally {
    t.done();
    rmrf(away);
  }
});

it('UR10b: a watched folder that itself cannot be looked at is not "removed": nothing is said of it until the system says so; then a file never read is recorded as deleted too', async () => {
  const t = watched({ files: { 'a.txt': 'one\n', 'never.txt': 'one\n' }, before: (root) => refused.set(path.join(root, 'never.txt'), 'EACCES') });
  try {
    await t.live();
    hidden.set(t.root, 'EACCES');
    assert.deepStrictEqual(t.s.replaced([t.root]), [], 'a refusal was read as the folder\'s removal');
    assert.deepStrictEqual(t.gaps(), []);
    hidden.clear();
    assert.deepStrictEqual(t.s.replaced([t.root]), [], 'the same folder, looked at again');
    refused.clear();
    refused.set(t.at('never.txt'), 'EACCES');
    fs.rmSync(t.root, { recursive: true, force: true });
    assert.deepStrictEqual(t.s.replaced([t.root]), [t.root]);
    assert.deepStrictEqual([t.says('a.txt'), t.says('never.txt')], [['deleted'], ['deleted']], 'both held, the one never read too, with no event of the system\'s yet');
    await sleep(200);
    assert.deepStrictEqual([t.says('a.txt'), t.says('never.txt')], [['deleted'], ['deleted']], 'and once each');
    assert.strictEqual(t.of('never.txt')[0].detail.fingerprint_before, null);
  } finally {
    t.done();
  }
});

it('UR10c: `orunmila watch` and `watch-fs`: the same, for the folder it watches', async () => {
  const t = standalone({ files: { 'a.txt': 'one\n' }, rootCheckMs: 50 });
  try {
    await t.live();
    hidden.set(t.root, 'EACCES');
    await sleep(250);
    assert.ok(!t.said.some((m) => m.includes('itself was removed')), t.said.join('\n'));
    hidden.clear();
    await sleep(150);
    assert.ok(!t.said.some((m) => m.includes('itself was removed')), 'and the same folder, looked at again');
    fs.rmSync(t.root, { recursive: true, force: true });
    assert.ok(await until(() => t.said.some((m) => m.includes('itself was removed'))), 'a real removal is still said');
    assert.deepStrictEqual(t.of('a.txt').map((e) => e.change_kind), ['delete']);
  } finally {
    t.done();
  }
});

it('UR11: a session\'s start, read in another thread, hands over what it could not read as such, so the watch holds it as there', () => {
  const { prepare } = require('../src/opon/intake/start-worker');
  const root = real(tmpDir());
  try {
    fs.writeFileSync(path.join(root, 'a.txt'), 'one\n');
    fs.writeFileSync(path.join(root, 'b.txt'), 'one\n');
    refused.set(path.join(root, 'a.txt'), 'EACCES');
    const r = prepare({ root, exclusions: [], key: Array.from(KEY), envValues: [], sentinel: { ignore: [], limit: 1024 } });
    const store = new Map(r.store);
    assert.strictEqual(store.get(path.join(root, 'a.txt')).unread, 'EACCES');
    assert.strictEqual(store.get(path.join(root, 'a.txt')).size, 4);
    assert.strictEqual(store.get(path.join(root, 'b.txt')).fingerprint, sha('one\n'));
    const s = snapFile(path.join(root, 'a.txt'), 1024, KEY);
    assert.strictEqual(s.unread, 'EACCES');
    assert.strictEqual(snapFile(path.join(root, 'nothing.txt'), 1024, KEY), null, 'nothing there is still null');
    assert.strictEqual(snapFile(root, 1024, KEY), null, 'and so is a folder');
  } finally {
    refused.clear();
    rmrf(root);
  }
});

it('UR11b: the watch takes what that thread hands over: a file it could not read is there, and its first change is a change', async () => {
  const t = watched({
    files: { 'a.txt': 'one\n' },
    before: (root) => refused.set(path.join(root, 'a.txt'), 'EACCES'),
    initial: (root) => new Map([[path.join(root, 'a.txt'), { unread: 'EACCES', ...(({ size, mtimeMs, ctimeMs }) => ({ size, mtimeMs, ctimeMs }))(fs.lstatSync(path.join(root, 'a.txt'))) }]]),
  });
  try {
    await t.live();
    refused.clear();
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.says('a.txt').length === 1));
    assert.strictEqual(t.says('a.txt')[0], 'modified');
    assert.ok(t.of('a.txt')[0].detail.fingerprint_before === null || t.of('a.txt')[0].detail.fingerprint_before === sha('one\n'), 'its text before: unknown, or as a look between the two read it');
  } finally {
    t.done();
  }
});

// --- the judge -----------------------------------------------------------------------------------

/** A session through a live router with the judge on, `during` run while it is open; its closeout's verdict and findings. */
async function judged(during) {
  const { createRouter } = require('../src/opon/intake/router');
  const home = real(tmpDir());
  const root = real(tmpDir());
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\n');
  const router = createRouter({
    home,
    clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }),
    checkSender: () => true,
    codeRoot: path.join(ROOT, 'src'),
    orunmilaVersion: '0.0.0-test',
    installKey: KEY,
    hookSettingsFor: () => [],
    baseline: true,
    judge: true,
    sentinel: true,
    sentinelDebounceMs: 40,
    sentinelUnreadMs: UNREAD,
    sentinelUnreadEveryMs: 100,
    config: { quiet_window_ms: 200, lag_grace_ms: 1200 }, // over the intake's own tick of 500 ms, or each tick would be a gap
  });
  const send = (x) => router.payload({ session_id: 'ur', cwd: root, transcript_path: path.join(home, 'none.jsonl'), ...x }, { channel: 'command' });
  const dir = path.join(home, 'sessions', 'ur');
  const rows = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);
  const poll = setInterval(() => router.poll(), 40);
  try {
    send({ hook_event_name: 'SessionStart' });
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'look around' });
    assert.ok(await awaitWatching(root, (p) => rows('raw.jsonl').some((m) => m.source === 'sentinel' && m.target && m.target.path === path.basename(p))), 'the watch never went live');
    await during({ root, rows });
    send({ hook_event_name: 'Stop', last_assistant_message: 'I only looked.' });
    send({ hook_event_name: 'SessionEnd', reason: 'exit' });
    assert.ok(await until(() => fs.existsSync(path.join(dir, 'footer.json')), 15000), 'the session was never closed out');
    const verdicts = rows('verdict.jsonl');
    const odus = new Map(rows('odu.jsonl').filter((o) => o.record === 'odu').map((o) => [o.odu_id, o]));
    const onA = verdicts.filter((v) => v.record === 'verdict' && odus.get(v.odu_id) && odus.get(v.odu_id).target && odus.get(v.odu_id).target.path === 'a.txt').map((v) => v.rule);
    const session = verdicts.filter((v) => v.record === 'session_verdict').pop();
    return { session, onA, reasons: session.reasons.map((r) => r.reason), marks: rows('raw.jsonl') };
  } finally {
    clearInterval(poll);
    for (const m of [refused, hidden]) m.clear();
    router.stop('test over');
    rmrf(home);
    rmrf(root);
  }
}

it('UR12: a session whose changed file could not be read is Incomplete, never Clean, and the change is a finding; one whose file was only locked for a time has neither', async () => {
  const lost = await judged(async ({ root, rows }) => {
    refused.set(path.join(root, 'a.txt'), 'EACCES');
    fs.writeFileSync(path.join(root, 'a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => rows('raw.jsonl').some((m) => m.source === 'sentinel' && m.target.path === 'a.txt')), 'never recorded');
  });
  assert.strictEqual(lost.session.verdict, 'incomplete');
  assert.ok(lost.reasons.includes('gap'), JSON.stringify(lost.reasons));
  assert.ok(lost.onA.includes('R6'), `no finding names the file: ${JSON.stringify(lost.onA)}`);
  assert.ok(!lost.marks.some((m) => m.source === 'sentinel' && m.says === 'deleted' && m.target.path === 'a.txt'));
  const held = await judged(async ({ root }) => {
    refused.set(path.join(root, 'a.txt'), 'EBUSY');
    await sleep(LOOKS + 200);
    refused.clear();
    await sleep(200);
  });
  assert.deepStrictEqual(held.onA, []);
  assert.ok(!held.reasons.includes('gap'), JSON.stringify(held.session));
});

// --- `orunmila watch` and `orunmila watch-fs` ------------------------------------------------------

/** The standalone Sentinel on one throwaway folder with a log of its own. */
function standalone({ files = {}, before = null, unreadEveryMs = 60000, rootCheckMs } = {}) {
  const base = real(tmpDir());
  const root = path.join(base, 'project');
  fs.mkdirSync(root);
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(root, name), text);
  if (before) before(root);
  const prev = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = path.join(base, 'home');
  delete require.cache[require.resolve('../src/store/eventlog')];
  delete require.cache[require.resolve('../src/capture/fs-sentinel')];
  const { startSentinel } = require('../src/capture/fs-sentinel');
  const said = [];
  const s = startSentinel({ root, log: (m) => said.push(m), debounceMs: 40, sweepMs: 0, unreadMs: UNREAD, unreadEveryMs, rootCheckMs });
  const log = path.join(base, 'home', 'events.jsonl');
  const events = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const of = (name) => events().filter((e) => e.type === 'file_write' && e.rel_path === name);
  const live = async () => assert.ok(await awaitWatching(root, (p) => of(path.basename(p)).length > 0), 'the watch never went live');
  const done = () => {
    for (const m of [refused, hidden]) m.clear();
    s.stop();
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    delete require.cache[require.resolve('../src/store/eventlog')];
    delete require.cache[require.resolve('../src/capture/fs-sentinel')];
    rmrf(base);
  };
  return { root, s, said, at: (n) => path.join(root, n), of, live, done };
}

it('UR13: `orunmila watch` and `watch-fs`: a changed file refused to every read is a change with its text unknown, said once in its output, never a deletion', async () => {
  const t = standalone({ files: { 'a.txt': 'one\n' } });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EACCES');
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.of('a.txt').length > 0), 'nothing was recorded');
    await sleep(LOOKS);
    assert.deepStrictEqual(t.of('a.txt').map((e) => e.change_kind), ['modify']);
    const e = t.of('a.txt')[0];
    assert.strictEqual(e.hash_after, null);
    assert.strictEqual(`sha256:${e.hash_before}`, sha('one\n'));
    assert.ok(/could not be read \(EACCES\)/.test(e.diff), e.diff);
    assert.strictEqual(e.failed, false);
    assert.strictEqual(t.said.filter((m) => m.includes('a.txt') && m.includes('could not be read')).length, 1, t.said.join('\n'));
    const { translateEvents } = require('../src/opon/intake/adapters/events-v0');
    const { mark } = translateEvents([e], { sessionId: 's' }).marks[0];
    assert.strictEqual(mark.says, 'modified');
    assert.strictEqual(mark.detail.fingerprint, null);
    assert.strictEqual(mark.detail.lines_added, null, 'no lines were counted, so none is said');
    assert.strictEqual(mark.detail.entry, 'unreadable');
  } finally {
    t.done();
  }
});

it('UR13b: the same watcher: a moment\'s refusal is waited out; a new file is created, then read; one refused at the start is held as there; a stop does not wait out the looks', async () => {
  const t = standalone({ files: { 'a.txt': 'one\n', 'old.txt': 'one\n', 'b.txt': 'one\n' }, before: (root) => refused.set(path.join(root, 'old.txt'), 'EACCES'), unreadEveryMs: 100 });
  try {
    await t.live();
    refused.set(t.at('a.txt'), 'EBUSY');
    asked.clear();
    fs.writeFileSync(t.at('a.txt'), 'one\ntwo\n');
    assert.ok(await until(() => asked.get(t.at('a.txt')) > 1), 'not looked at again'); // at its event, and at the first look
    const met = Date.now();
    refused.delete(t.at('a.txt'));
    assert.ok(await until(() => t.of('a.txt').length > 0));
    assert.ok(Date.parse(t.of('a.txt')[0].ts) <= met, `stamped ${Date.parse(t.of('a.txt')[0].ts) - met} ms after the change was met: at the look that read it`);
    assert.strictEqual(`sha256:${t.of('a.txt')[0].hash_after}`, sha('one\ntwo\n'));
    assert.ok(t.of('a.txt')[0].diff.includes('+two'));
    refused.set(t.at('new.txt'), 'EBUSY');
    fs.writeFileSync(t.at('new.txt'), 'hello\n');
    assert.ok(await until(() => t.of('new.txt').length === 1));
    assert.strictEqual(t.of('new.txt')[0].change_kind, 'create');
    refused.delete(t.at('new.txt'));
    assert.ok(await until(() => t.of('new.txt').length === 2), 'it was not looked at again');
    assert.strictEqual(t.of('new.txt')[1].change_kind, 'modify');
    assert.strictEqual(t.of('new.txt')[1].hash_before, null);
    assert.ok(!/^\+hello/m.test(t.of('new.txt')[1].diff), 'a text never read is not shown as empty');
    assert.deepStrictEqual(t.of('old.txt'), []);
    refused.delete(t.at('old.txt'));
    fs.writeFileSync(t.at('old.txt'), 'one\ntwo\n');
    assert.ok(await until(() => t.of('old.txt').length === 1));
    assert.strictEqual(t.of('old.txt')[0].change_kind, 'modify', 'it was there at the start');
    assert.strictEqual(t.of('old.txt')[0].hash_before, null, 'and what it held then was never read');
    refused.set(t.at('b.txt'), 'EBUSY');
    fs.writeFileSync(t.at('b.txt'), 'one\ntwo\n');
    await sleep(90);
    t.s.stop();
    assert.deepStrictEqual(t.of('b.txt').map((e) => [e.change_kind, e.hash_after]), [['modify', null]]);
  } finally {
    t.done();
  }
});

// --- the hooks ------------------------------------------------------------------------------------

/** One edit through the hooks' own capture code, `between` run between its two hooks. */
const edited = (step) => edits([step]);

/** Edits of one file, in turn, in one session; `cut`: the edit's second hook never came. */
function edits(steps) {
  const base = real(tmpDir());
  const prev = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = path.join(base, 'home');
  const fresh = ['../src/store/eventlog', '../src/capture/turnstate', '../src/capture/core'];
  for (const m of fresh) delete require.cache[require.resolve(m)];
  try {
    const core = require('../src/capture/core');
    const adapter = require('../src/capture/agents').getAdapter('claude-code');
    const file = path.join(base, 'a.txt');
    fs.writeFileSync(file, 'one\nkeep\n');
    steps.forEach(({ before, between, cut }, i) => {
      const p = { session_id: 'ur14', cwd: base, tool_name: 'Edit', tool_use_id: `e${i}`, tool_input: { file_path: file, old_string: 'one', new_string: 'two' } };
      if (before) before(file);
      core.handlePreTool({ ...p, hook_event_name: 'PreToolUse' }, adapter);
      between(file);
      if (!cut) core.handlePostTool({ ...p, hook_event_name: 'PostToolUse', tool_response: {} }, adapter);
    });
    const log = path.join(base, 'home', 'events.jsonl');
    const out = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === 'file_write') : [];
    out.left = fs.readdirSync(path.join(base, 'home'), { recursive: true }).map(String).filter((n) => /\.(before|unread)$/.test(n));
    return out;
  } finally {
    refused.clear();
    if (prev === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = prev;
    for (const m of fresh) delete require.cache[require.resolve(m)];
    rmrf(base);
  }
}

it('UR14: an edit whose file the hook cannot read after it is recorded as an edit with its text unknown, never as a file emptied; one it could not read before it says so', () => {
  const after = edited({ between: (f) => { fs.writeFileSync(f, 'two\nkeep\n'); refused.set(f, 'EBUSY'); } });
  assert.strictEqual(after.length, 1);
  assert.ok(!/^-/m.test(after[0].diff), `the whole file is shown as removed:\n${after[0].diff}`);
  assert.ok(/could not be read \(EBUSY\)/.test(after[0].diff), after[0].diff);
  assert.strictEqual(after[0].text_unread, true);
  const before = edited({ before: (f) => refused.set(f, 'EBUSY'), between: (f) => { refused.clear(); fs.writeFileSync(f, 'two\nkeep\n'); } });
  assert.strictEqual(before[0].before_unknown, true, 'a file that could not be read is not a new one');
  const plain = edited({ between: (f) => fs.writeFileSync(f, 'two\nkeep\n') });
  assert.ok(plain[0].diff.includes('-one') && plain[0].diff.includes('+two'));
  assert.ok(!('before_unknown' in plain[0]) && !('text_unread' in plain[0]), 'an ordinary edit carries neither');
  const removed = edited({ between: (f) => fs.rmSync(f) });
  assert.ok(/^-keep/m.test(removed[0].diff), 'a file really removed is still shown as removed');
});

it('UR14c: nothing the hook noted of an edit is left behind once the edit is recorded', () => {
  for (const before of [null, (f) => refused.set(f, 'EBUSY')]) {
    const done = edits([{ before, between: (f) => { refused.clear(); fs.writeFileSync(f, 'two\nkeep\n'); } }]);
    assert.strictEqual(done.length, 1);
    assert.deepStrictEqual(done.left, [], 'a note or a copy of the file stays on disk');
  }
  const cut = edits([{ between: () => {}, cut: true }]);
  assert.strictEqual(cut.left.length, 1, 'the look finds one that is there');
});

it('UR14b: what the hook noted of one edit is never taken for the next: a refused read, or the text before an edit whose end never came', () => {
  const [first, second] = edits([
    { before: (f) => refused.set(f, 'EBUSY'), between: (f) => { refused.clear(); fs.writeFileSync(f, 'two\nkeep\n'); } },
    { between: (f) => fs.writeFileSync(f, 'three\nkeep\n') },
  ]);
  assert.strictEqual(first.before_unknown, true);
  assert.ok(!('before_unknown' in second), 'the next edit was read before and after it');
  assert.ok(second.diff.includes('-two') && second.diff.includes('+three'), second.diff);
  const [only] = edits([
    { between: (f) => fs.writeFileSync(f, 'of another time\nkeep\n'), cut: true },
    { before: (f) => refused.set(f, 'EBUSY'), between: (f) => { refused.clear(); fs.writeFileSync(f, 'two\nkeep\n'); } },
  ]);
  assert.strictEqual(only.before_unknown, true);
  assert.ok(!only.diff.includes('-one'), `its text before is the one an older edit began from:\n${only.diff}`);
});

// --- Protocol, and the outside tripwire --------------------------------------------------------------

it('UR15: the intake\'s own look at a file: a path the system refuses to look at is there with its state unknown, never "not there"', () => {
  const { snapNow } = require('../src/opon/intake/router');
  const root = real(tmpDir());
  try {
    const f = path.join(root, 'a.txt');
    fs.writeFileSync(f, 'one\n');
    assert.strictEqual(snapNow(f, KEY).fingerprint, sha('one\n'));
    hidden.set(f, 'EPERM');
    assert.deepStrictEqual(snapNow(f, KEY), { exists: true, regular: false, unread: 'EPERM' });
    hidden.clear();
    refused.set(f, 'EACCES');
    assert.deepStrictEqual(snapNow(f, KEY), { exists: true, regular: false, unread: 'EACCES' });
    assert.deepStrictEqual(snapNow(root, KEY), { exists: true, regular: false }, 'a folder is there, and is no file');
    refused.clear();
    assert.deepStrictEqual(snapNow(path.join(root, 'none.txt'), KEY), { exists: false });
    assert.deepStrictEqual(snapNow(path.join(f, 'under-a-file.txt'), KEY), { exists: false }, 'nothing can be under a file');
  } finally {
    for (const m of [refused, hidden]) m.clear();
    rmrf(root);
  }
});

it('UR16: the outside tripwire: a path it cannot look at is not a path with nothing there', () => {
  const { tripwireFingerprints } = require('../src/capture/outside-tripwire');
  const root = real(tmpDir());
  try {
    const f = path.join(root, 'settings.json');
    fs.writeFileSync(f, '{}');
    const none = path.join(root, 'none.json');
    hidden.set(f, 'EACCES');
    const got = tripwireFingerprints([f, none], KEY);
    assert.strictEqual(got[slash(none)], null);
    assert.ok(typeof got[slash(f)] === 'string', 'a refusal read as nothing there: a later look would call it new');
  } finally {
    hidden.clear();
    rmrf(root);
  }
});

// --- for real ----------------------------------------------------------------------------------------

/** The file refused by the system itself: its mode (macOS, Linux), or another program's lock (Windows). Gives the way back. */
async function refuseForReal(file) {
  if (!WINDOWS) {
    fs.chmodSync(file, 0o000);
    return async () => fs.chmodSync(file, 0o644);
  }
  const ps = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [System.IO.File]::Open('${file}', 'Open', 'ReadWrite', 'None'); $f.SetLength(0); $b = [byte[]](116,119,111,10); $f.Write($b, 0, 4); $f.Flush($true); [Console]::Out.WriteLine('held'); [Console]::In.ReadLine() | Out-Null; $f.Close()`], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  ps.stdout.on('data', (d) => {
    out += d;
  });
  assert.ok(await until(() => out.includes('held'), 30000), 'PowerShell never took the lock');
  return () => new Promise((resolve) => {
    ps.once('exit', () => resolve());
    ps.stdin.end('\n');
  });
}

it('UR17: a file the system itself refuses (its mode on macOS and Linux, another program\'s lock on Windows) is never recorded as deleted by either Sentinel', async () => {
  if (!WINDOWS && process.getuid() === 0) {
    console.log('      (not run: this user is root, whom no mode refuses)');
    return;
  }
  const t = watched({ files: { 'a.txt': 'one\n' }, unreadEveryMs: 100 });
  const u = standalone({ files: { 'a.txt': 'one\n' }, unreadEveryMs: 100 });
  try {
    await t.live();
    await u.live();
    const back = [];
    for (const x of [t, u]) back.push(await refuseForReal(x.at('a.txt')));
    await sleep(LOOKS + 500);
    assert.ok(!t.says('a.txt').includes('deleted'), JSON.stringify(t.says('a.txt')));
    assert.ok(!u.of('a.txt').some((e) => e.change_kind === 'delete'), JSON.stringify(u.of('a.txt')));
    assert.ok(t.gaps().some((g) => g.includes('a.txt')), JSON.stringify(t.gaps()));
    for (const b of back) await b();
    fs.writeFileSync(t.at('a.txt'), 'three\n');
    fs.writeFileSync(u.at('a.txt'), 'three\n');
    assert.ok(await until(() => t.of('a.txt').some((m) => m.detail.fingerprint === sha('three\n'))), 'the intake\'s Sentinel never read it again');
    assert.ok(await until(() => u.of('a.txt').some((e) => `sha256:${e.hash_after}` === sha('three\n'))), 'the standalone never read it again');
  } finally {
    t.done();
    u.done();
  }
});

it('UR18: no file of either Sentinel asks fs.existsSync whether something is gone: it answers "no" for what it may not look at', () => {
  const uses = ['src/opon/intake/sentinel.js', 'src/capture/fs-sentinel/index.js', 'src/capture/fs-sentinel/hasher.js', 'src/capture/fs-sentinel/walker.js', 'src/capture/fs-sentinel/unread.js'].filter((rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').includes('existsSync(')); // none calls it
  assert.deepStrictEqual(uses, []);
});

it('UR19: a watch of one folder\'s own files, made whole later, keeps what it knows of a file it was refused', async () => {
  const root = real(tmpDir());
  const marks = [];
  const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: KEY, diffOf: unifiedDiff, emit: (r, m) => marks.push(m), debounceMs: 40, sweepMs: 0, unreadMs: UNREAD, unreadEveryMs: 60000 });
  const says = (name) => marks.filter((m) => m.source === 'sentinel' && m.target.path === name).map((m) => m.says);
  try {
    s.watch(root, 1024, null, { depth: 'folder' });
    assert.ok(await awaitWatching(root, (p) => says(path.basename(p)).length > 0), 'the watch never went live');
    refused.set(path.join(root, 'new.txt'), 'EBUSY');
    fs.writeFileSync(path.join(root, 'new.txt'), 'hello\n');
    assert.ok(await until(() => says('new.txt').length === 1));
    s.watch(root, 1024); // asked for whole now
    refused.clear();
    fs.writeFileSync(path.join(root, 'new.txt'), 'hello again\n');
    assert.ok(await until(() => says('new.txt').length === 2));
    assert.deepStrictEqual(says('new.txt'), ['created', 'modified'], 'created twice: what it knew was dropped');
    assert.strictEqual(marks.filter((m) => m.says === 'gap' && m.detail.lost.includes('new.txt')).length, 1, 'its unknown text was said already');
  } finally {
    refused.clear();
    s.stop();
    rmrf(root);
  }
});

it('UR19b: a refused file the watch leaves out once it is whole is let go: nothing more is recorded of it', async () => {
  const root = real(tmpDir());
  const marks = [];
  const s = createSentinels({ clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), key: KEY, diffOf: unifiedDiff, emit: (r, m) => marks.push(m), debounceMs: 40, sweepMs: 0, unreadMs: UNREAD, unreadEveryMs: 100 });
  const f = path.join(root, 'skipme.txt');
  const says = (name) => marks.filter((m) => m.source === 'sentinel' && m.target.path === name).map((m) => m.says);
  try {
    fs.mkdirSync(path.join(root, '.orunmila'));
    fs.writeFileSync(path.join(root, '.orunmila', 'ignore'), 'skipme.txt\n');
    fs.writeFileSync(f, 'one\n');
    s.watch(root, 1024, null, { depth: 'folder' });
    assert.ok(await awaitWatching(root, (p) => says(path.basename(p)).length > 0), 'the watch never went live');
    refused.set(f, 'EBUSY');
    fs.writeFileSync(f, 'one\ntwo\n');
    assert.ok(await until(() => says('skipme.txt').length === 1), 'one folder\'s own files are watched whatever their names');
    s.watch(root, 1024); // asked for whole now, its ignore list with it
    refused.clear();
    await sleep(400);
    assert.deepStrictEqual(says('skipme.txt'), ['modified'], 'a file left out was still looked at');
  } finally {
    refused.clear();
    s.stop();
    rmrf(root);
  }
});

it('UR20: the trail page says such a write\'s text could not be read, never "0 lines", on both routes', () => {
  const { lineageForTurn } = require('../src/trail/lineage');
  const { renderTrailEntry } = require('../src/render/html');
  const { toEvent } = require('../src/trail/from-marks');
  const row = { type: 'file_write', source: 'fs-sentinel', path: '/p/a.txt', rel_path: 'a.txt', change_kind: 'modify', diff: 'a.txt: it is there and could not be read (EACCES), so what changed in it is not known.', text_unread: true, ts: '2026-12-22T17:00:00.000Z' };
  const mark = (says, detail) => toEvent({ source: 'sentinel', says, observed_at: row.ts, target: { kind: 'file', path: 'a.txt' }, detail }, ROOT);
  const h = sha('one\n');
  const unread = [mark('modified', { fingerprint_before: h, fingerprint: null, entry: 'unreadable' }), mark('modified', { fingerprint_before: null, fingerprint: h }), mark('created', { fingerprint: null, entry: 'unreadable' })];
  const plain = [mark('modified', { fingerprint_before: h, fingerprint: sha('two\n') }), mark('created', { fingerprint: h }), mark('deleted', { fingerprint_before: h, fingerprint: null })];
  assert.deepStrictEqual(unread.map((e) => e.text_unread), [true, true, true]);
  assert.ok(plain.every((e) => !('text_unread' in e)), 'an ordinary change, and a deletion, carry nothing new');
  for (const e of [row, ...unread]) {
    const html = renderTrailEntry(lineageForTurn([e]).trail.find((x) => x.type === 'file_write'));
    assert.ok(html.includes('its text could not be read'), html);
    assert.ok(!/\b0 lines/.test(html), html);
  }
});

it('UR21: files past their first looks are looked at in turn, at most so many at a time, and each is reached', async () => {
  const { createUnread } = require('../src/capture/fs-sentinel/unread');
  const looks = new Map();
  let inOne = 0;
  let most = 0;
  const same = { unread: 'EACCES', size: 1, mtimeMs: 1, ctimeMs: 1 };
  const u = createUnread({ read: (abs) => { looks.set(abs, (looks.get(abs) || 0) + 1); inOne++; most = Math.max(most, inOne); Promise.resolve().then(() => { inOne = 0; }); return same; }, done: () => {}, changed: () => {}, lost: () => {}, now: () => ({}), looksMs: [1], everyMs: 5, most: 2 });
  try {
    for (const n of ['a', 'b', 'c', 'd', 'e']) u.begin(n, same);
    await sleep(3);
    assert.ok(await until(() => looks.size === 5 && [...looks.values()].every((n) => n >= 3)), JSON.stringify([...looks]));
    await sleep(20);
    looks.clear();
    most = 0;
    // Until each is reached, not for a set time: a busy machine's timers ran too few turns in 40 ms (26 Dec, 1.3.0 on macOS).
    assert.ok(await until(() => looks.size === 5), 'one was never reached');
    assert.ok(most <= 2, `${most} looks at once`);
  } finally {
    u.close();
  }
  const after = looks.size && [...looks.values()].reduce((a, b) => a + b, 0);
  await sleep(20);
  assert.strictEqual([...looks.values()].reduce((a, b) => a + b, 0), after, 'no look after the close');
});

// --- what was frozen at the session's start -------------------------------------------------------------

/** A session on a router of its own, with a settings file, a law file and a code folder that the tests refuse. */
function frozen({ letGoMs = 300, sentinel = false, before = null } = {}) {
  const { createRouter } = require('../src/opon/intake/router');
  const { checkLog } = require('../src/verify/session');
  const home = real(tmpDir());
  const root = real(tmpDir());
  const code = real(tmpDir());
  const at = { settings: path.join(root, '.claude', 'settings.json'), laws: path.join(root, '.orunmila', 'laws.json'), core: path.join(code, 'core.js') };
  for (const d of [path.join(code, 'laws', 'packs'), path.dirname(at.settings), path.dirname(at.laws)]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(code, 'laws', 'packs', 'canon.json'), '{"laws":[]}');
  fs.writeFileSync(at.core, '// v1\n');
  fs.writeFileSync(at.laws, '{"laws":[]}');
  fs.writeFileSync(at.settings, '{"hooks":{}}');
  if (before) before(at);
  let router;
  const make = () => {
    router = createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: code, orunmilaVersion: 't', installKey: KEY, hookSettingsFor: () => [at.settings], sentinel, sentinelDebounceMs: 40, sentinelUnreadMs: UNREAD, tamperLetGoMs: letGoMs });
  };
  make();
  const marks = () => checkLog(path.join(home, 'sessions', 'fz'), 'raw').records.map((r) => r.rec).slice(1);
  return {
    root,
    at,
    marks,
    header: () => checkLog(path.join(home, 'sessions', 'fz'), 'raw').records[0].rec,
    send: (ev = 'UserPromptSubmit', extra = {}) => router.payload({ session_id: 'fz', hook_event_name: ev, cwd: root, prompt: 'p', ...extra }, { channel: 'command' }),
    prompts: () => marks().filter((m) => m.says === 'prompted').length,
    tampered: () => marks().filter((m) => m.says === 'tampered').map((m) => [m.detail.what, m.detail.fingerprint_before, m.detail.fingerprint, m.detail.entry]),
    reasons: () => marks().filter((m) => m.says === 'tampered').map((m) => m.detail.reason),
    gaps: () => marks().filter((m) => m.says === 'gap').map((m) => m.detail.lost),
    again: () => {
      router.stop('restart');
      make();
      router.resume();
    },
    done: () => {
      for (const m of [refused, hidden]) m.clear();
      router.stop('test over');
      for (const d of [home, root, code]) rmrf(d);
    },
  };
}

it('UR22: a settings file locked for a moment is no tampering; one refused for good is, once, and says it could not be read; read again as it was, nothing more; changed, a mark with what it was', async () => {
  const t = frozen();
  try {
    t.send();
    refused.set(t.at.settings, 'EBUSY');
    t.send();
    assert.deepStrictEqual(t.tampered(), [], 'a moment\'s lock read as the settings file removed: a false Violation');
    refused.clear();
    t.send();
    assert.deepStrictEqual(t.tampered(), []);
    await sleep(350);
    refused.set(t.at.settings, 'EACCES');
    t.send();
    assert.deepStrictEqual(t.tampered(), [], 'the time is counted from this refusal, not from one that ended');
    await sleep(350);
    t.send();
    t.send();
    const was = sha('{"hooks":{}}');
    assert.deepStrictEqual(t.tampered(), [['hook_settings', was, null, 'unreadable']]);
    assert.ok(/there and could not be read \(EACCES\)/.test(t.reasons()[0]), t.reasons()[0]);
    t.again();
    t.send();
    await sleep(350);
    t.send();
    assert.strictEqual(t.tampered().length, 1, 'a restart said it again');
    refused.clear();
    t.send();
    assert.strictEqual(t.tampered().length, 1, 'read again, and as it was');
    fs.writeFileSync(t.at.settings, '{"hooks":{"Stop":[]}}');
    t.send();
    assert.deepStrictEqual(t.tampered()[1], ['hook_settings', was, sha('{"hooks":{"Stop":[]}}'), undefined]);
    assert.strictEqual(t.prompts(), 10);
  } finally {
    t.done();
  }
});

it('UR22b: a settings file still refused at the session\'s end is said then, though no later hook comes; one removed is still said at once', async () => {
  const t = frozen({ letGoMs: 60000 });
  try {
    t.send();
    fs.rmSync(t.at.laws);
    t.send();
    assert.deepStrictEqual(t.tampered().map((x) => [x[0], x[2], x[3]]), [['frozen_config', null, undefined]], 'removed is removed');
    refused.set(t.at.settings, 'EACCES');
    t.send();
    assert.strictEqual(t.tampered().length, 1);
    t.send('SessionEnd', { reason: 'exit' });
    assert.deepStrictEqual(t.tampered()[1].slice(2), [null, 'unreadable']);
  } finally {
    t.done();
  }
});

it('UR22c: a settings file and a file of Orunmila\'s own code locked for a moment just as the session ends are waited for, and are no tampering; one changed under such a lock is', async () => {
  const t = frozen({ letGoMs: 60000 });
  try {
    t.send();
    for (const p of [t.at.settings, t.at.core]) {
      refused.set(p, 'EBUSY');
      moments.set(p, 3);
    }
    t.send('SessionEnd', { reason: 'exit' });
    assert.deepStrictEqual(t.tampered(), []);
    fs.writeFileSync(t.at.settings, '{"hooks":{"Stop":[]}}');
    refused.set(t.at.settings, 'EBUSY');
    moments.set(t.at.settings, 3);
    t.send('SessionEnd', { reason: 'exit' });
    assert.deepStrictEqual(t.tampered(), [['hook_settings', sha('{"hooks":{}}'), sha('{"hooks":{"Stop":[]}}'), undefined]], 'read once it let go');
  } finally {
    t.done();
  }
});

it('UR23: a settings file refused as the session starts is unknown, not absent: a gap names it, reading it later is no tampering, before and after a restart, and a change to it then is', () => {
  const t = frozen({ before: (at) => refused.set(at.settings, 'EBUSY') });
  try {
    t.send();
    assert.strictEqual(t.gaps().filter((g) => g.includes('settings.json') && /could not be read \(EBUSY\)/.test(g)).length, 1, JSON.stringify(t.gaps()));
    t.again();
    refused.clear();
    t.send();
    assert.deepStrictEqual(t.tampered(), [], 'its first reading was taken for a file that appeared');
    fs.writeFileSync(t.at.settings, '{"hooks":{"Stop":[]}}');
    t.send();
    assert.deepStrictEqual(t.tampered(), [['hook_settings', sha('{"hooks":{}}'), sha('{"hooks":{"Stop":[]}}'), undefined]]);
  } finally {
    t.done();
  }
  const same = frozen({ before: (at) => refused.set(at.settings, 'EBUSY') });
  try {
    same.send();
    refused.clear();
    same.send();
    assert.deepStrictEqual(same.tampered(), [], 'nor with no restart in between');
    fs.writeFileSync(same.at.settings, '{"hooks":{"Stop":[]}}');
    same.send();
    assert.deepStrictEqual(same.tampered(), [['hook_settings', sha('{"hooks":{}}'), sha('{"hooks":{"Stop":[]}}'), undefined]]);
  } finally {
    same.done();
  }
});

it('UR23b: a settings file, a law file and a file of Orunmila\'s own code held for a moment as the session starts are read when they let go: the header has them, and nothing is said', () => {
  const t = frozen({
    before: (at) => {
      for (const p of [at.settings, at.laws, at.core]) {
        refused.set(p, 'EBUSY');
        moments.set(p, 2);
      }
    },
  });
  try {
    t.send();
    assert.strictEqual(refused.size, 0, 'each was tried until it let go');
    assert.deepStrictEqual(t.gaps().filter((g) => /could not be read/.test(g)), []);
    assert.strictEqual(t.header().frozen.hook_settings[t.at.settings], sha('{"hooks":{}}'));
    t.send();
    assert.deepStrictEqual(t.tampered(), []);
  } finally {
    t.done();
  }
});

it('UR24: a file of Orunmila\'s own code refused for a moment costs no hook\'s record and is no tampering; refused since the start, the session is still recorded, and that is no change', async () => {
  const t = frozen();
  try {
    t.send();
    refused.set(t.at.core, 'EBUSY');
    assert.strictEqual(t.send().ok, true, 'the hook\'s record was lost to a lock on another file');
    refused.clear();
    t.send();
    assert.strictEqual(t.prompts(), 3);
    assert.deepStrictEqual(t.tampered(), []);
    fs.writeFileSync(t.at.core, '// v2\n');
    t.send();
    assert.strictEqual(t.tampered()[0][0], 'orunmila_code', 'a real change is still one');
  } finally {
    t.done();
  }
  const u = frozen({ before: (at) => refused.set(at.core, 'EACCES') });
  try {
    assert.strictEqual(u.send().ok, true, 'no session is recorded while one file of the code is refused');
    await sleep(350);
    u.send();
    await sleep(350);
    u.send();
    assert.strictEqual(u.prompts(), 3);
    assert.deepStrictEqual(u.tampered(), [], 'it was so from the start');
  } finally {
    u.done();
  }
});

it('UR24c: each thing the header freezes, refused as the session starts and readable later, its bytes as they were: one gap names it, and it is no tampering, with or without a restart; a change made after its first reading is', async () => {
  const more = (at) => path.join(path.dirname(at.core), 'sub', 'more.js');
  const own = (at, name) => path.join(path.dirname(at.laws), name);
  const canon = (at) => path.join(path.dirname(at.core), 'laws', 'packs', 'canon.json');
  const lists = (at) => ['rules', 'byproducts', 'ignore'].forEach((n) => fs.writeFileSync(own(at, n), '# none\n'));
  const cases = [
    ['settings', (at) => [at.settings], 'hook_settings'],
    ['the law file', (at) => [at.laws], 'frozen_config'],
    ['the rules', (at) => [own(at, 'rules')], 'frozen_config'],
    ['the byproducts', (at) => [own(at, 'byproducts')], 'frozen_config'],
    ['the ignore list', (at) => [own(at, 'ignore')], 'frozen_config'],
    ['the canon, a law pack and code both', (at) => [canon(at)], 'orunmila_code'],
    ['one file of the code', (at) => [at.core], 'orunmila_code'],
    ['two files of the code', (at) => [at.core, more(at)], 'orunmila_code'],
    ['a folder of the code', (at) => [path.dirname(more(at))], 'orunmila_code'],
  ];
  const readdirSync = fs.readdirSync;
  fs.readdirSync = function (p, ...rest) {
    if (refused.has(String(p))) throw no(refused.get(String(p)), 'scandir', p);
    return readdirSync.call(fs, p, ...rest);
  };
  try {
    for (const [name, which, what] of cases) {
      for (const restart of [false, true]) {
        const label = `${name}${restart ? ', a restart between' : ''}`;
        const t = frozen({
          letGoMs: 1,
          before: (at) => {
            lists(at);
            fs.mkdirSync(path.dirname(more(at)));
            fs.writeFileSync(more(at), '// more\n');
            for (const p of which(at)) refused.set(p, 'EBUSY');
          },
        });
        try {
          const all = which(t.at);
          t.send();
          for (const p of all) assert.strictEqual(t.gaps().filter((g) => g.includes(`what ${p} held`) && /could not be read \(EBUSY\)/.test(g)).length, 1, `${label}: ${JSON.stringify(t.gaps())}`);
          refused.set(all[0], 'EACCES'); // refused for another reason since: still only not read
          t.send();
          await sleep(5);
          t.send();
          assert.deepStrictEqual(t.tampered(), [], `${label}: refused all the while`);
          if (restart) t.again();
          for (const p of all) {
            refused.delete(p); // one at a time
            t.send();
            await sleep(5);
            t.send();
            assert.deepStrictEqual(t.tampered(), [], `${label}: its first reading was taken for a change`);
          }
          const file = fs.statSync(all[0]).isDirectory() ? more(t.at) : all[0];
          fs.writeFileSync(file, file.endsWith('.js') ? '// changed\n' : '{"changed":1}');
          t.send();
          assert.ok(t.tampered().some((x) => x[0] === what && x[1] !== null && x[2] !== null), `${label}: a change after it was read was not said: ${JSON.stringify(t.tampered())}`);
        } finally {
          t.done();
        }
      }
    }
  } finally {
    fs.readdirSync = readdirSync;
  }
});

it('UR24d: with one file of Orunmila\'s own code refused since the start, a change to another is still tampering once the code can be read, and so is that file removed', () => {
  for (const [name, act] of [['another changed', (at) => fs.writeFileSync(path.join(path.dirname(at.core), 'other.js'), '// v2\n')], ['itself removed', (at) => fs.rmSync(at.core)]]) {
    for (const restart of [false, true]) {
      const t = frozen({
        letGoMs: 60000,
        before: (at) => {
          fs.writeFileSync(path.join(path.dirname(at.core), 'other.js'), '// v1\n');
          refused.set(at.core, 'EBUSY');
        },
      });
      try {
        t.send();
        act(t.at);
        if (restart) t.again();
        refused.clear();
        t.send();
        t.send();
        assert.deepStrictEqual(t.tampered().map((x) => [x[0], x[3]]), [['orunmila_code', undefined]], `${name}${restart ? ', a restart between' : ''}`);
      } finally {
        t.done();
      }
    }
  }
});

it('UR24b: each refusal that lasts is said once, and again after the file was read in between; what it held before is kept', () => {
  const { createTamperWatch } = require('../src/opon/intake/tamper');
  const root = real(tmpDir());
  const f = path.join(root, '.orunmila', 'rules');
  const other = path.join(root, '.orunmila', 'note.txt');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, 'r1\n');
  let ns = 0n;
  const w = createTamperWatch({ header: { project_root: root, frozen: { rules: sha('r1\n') } }, letGoMs: 100, clock: () => ({ mono: String((ns += 60000000n)), wall: 't' }) });
  const said = (list) => list.map((m) => [m.detail.fingerprint_before, m.detail.fingerprint, m.detail.entry]);
  try {
    for (const round of [1, 2]) {
      refused.set(f, 'EACCES');
      assert.deepStrictEqual([said(w.check()), said(w.check()), said(w.check()), said(w.check())], [[], [], [[sha('r1\n'), null, 'unreadable']], []], `round ${round}`);
      refused.clear();
      assert.deepStrictEqual(said(w.check()), [], 'read again, and as it was');
    }
    // A file of the folder that was not frozen, by the Sentinel's marks.
    const h = [sha('a'), sha('b')];
    assert.deepStrictEqual(said([w.saw(other, null, h[0], true)]), [[h[0], null, 'unreadable']]);
    assert.strictEqual(w.saw(other, null, h[0], true), null, 'said once');
    assert.deepStrictEqual(said([w.saw(other, h[1], null)]), [[null, h[1], undefined]]);
    assert.deepStrictEqual(said([w.saw(other, null, h[1], true)]), [[h[1], null, 'unreadable']], 'and again after it was read');
  } finally {
    refused.clear();
    rmrf(root);
  }
});

it('UR24e: after a restart the gap\'s own path finds the file of the code: the code reached by a link, and the code inside a project whose names are kept folded', () => {
  const { createTamperWatch } = require('../src/opon/intake/tamper');
  const { codeFingerprint } = require('../src/opon/intake/header');
  const root = real(tmpDir());
  const code = path.join(root, 'Src');
  const link = path.join(root, 'link');
  const f = path.join(code, 'Core.js');
  fs.mkdirSync(code);
  fs.writeFileSync(f, '// v1\n');
  fs.symlinkSync(code, link, 'junction');
  const gap = (target) => ({ says: 'gap', target: { kind: 'file', ...target }, detail: { entry: 'unreadable' } });
  try {
    for (const [name, codeRoot, target] of [['by a link', link, { path: slash(f), outside: true }], ['folded', code, { path: 'src/core.js', as_written: 'Src/Core.js' }]]) {
      refused.set(path.join(codeRoot, 'Core.js'), 'EBUSY');
      const frozenAt = codeFingerprint(codeRoot, { refusals: true });
      refused.clear();
      const watch = (prior) => createTamperWatch({ header: { project_root: root, frozen: {}, orunmila: { code_fingerprint: frozenAt } }, codeRoot, prior, clock: () => ({ mono: nowMono(), wall: 't' }) });
      assert.strictEqual(watch([]).check().length, 1, `${name}: with no gap it is a change`);
      assert.deepStrictEqual(watch([gap(target)]).check(), [], name);
    }
  } finally {
    refused.clear();
    rmrf(root);
  }
});

it('UR25: a file in .orunmila/ the Sentinel is refused is tampering that says so, never a file removed', async () => {
  const t = frozen({ sentinel: true });
  try {
    t.send();
    const probe = path.join(t.root, '.orunmila');
    assert.ok(await awaitWatching(probe, (p) => t.marks().some((m) => m.source === 'sentinel' && m.target.path === `.orunmila/${path.basename(p)}`)), 'the watch never went live');
    const n = t.tampered().length;
    refused.set(t.at.laws, 'EACCES');
    fs.writeFileSync(t.at.laws, '{"laws":[1]}');
    assert.ok(await until(() => t.tampered().length > n), 'nothing was said');
    assert.deepStrictEqual(t.tampered()[n], ['frozen_config', sha('{"laws":[]}'), null, 'unreadable']);
    const s = t.marks().find((m) => m.source === 'sentinel' && m.target.path === '.orunmila/laws.json');
    assert.deepStrictEqual([s.says, s.detail.fingerprint, s.detail.entry], ['modified', null, 'unreadable']);
  } finally {
    t.done();
  }
});

// --- a file larger than Node reads whole ----------------------------------------------------------------

it('UR26: `orunmila watch` reads a file in pieces, so one larger than Node reads whole (over 2 GiB) is recorded, by its hash alone', () => {
  const { createStore } = require('../src/capture/fs-sentinel/hasher');
  const root = real(tmpDir());
  const readFileSync = fs.readFileSync;
  try {
    const f = path.join(root, 'big.bin');
    const text = 'line\n'.repeat(600000); // 3 MB, over what is kept of a file's text
    fs.writeFileSync(f, text);
    fs.readFileSync = () => { throw Object.assign(new Error('File size is greater than 2 GiB'), { code: 'ERR_FS_FILE_TOO_LARGE' }); }; // as Node says it
    const r = createStore().read(f);
    assert.deepStrictEqual([r && r.hash, r && r.size, r && r.content, r && r.binary], [sha(text).slice(7), text.length, null, false]);
  } finally {
    fs.readFileSync = readFileSync;
    rmrf(root);
  }
});

runAll('unreadable.js: UR, a file that is there and cannot be read');
