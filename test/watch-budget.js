// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/watch-budget.js — step 1.1 of the 2026-12-16 plan, the watch budget (the 10 Dec memory crash: one line on the
 * intake's command channel named `/tmp` as a session's folder, and the Sentinel read and held every file under it).
 * WB1: a session folder too broad to watch (the file system's root, the user's home folder or one above it, the temp
 * folder itself, a system folder, Orunmila's own record folder or one holding it) is never walked, snapshotted or
 * rescanned; a gap names why; the Sentinel's rows say it held nothing; replay reads the Sentinel as down there, never as
 * having seen nothing. Made-up file contents only; no test here walks the real temp folder or home folder.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, sleep, awaitWatching } = require('./helpers');
const crypto = require('crypto');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog, verifySession } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');

const SRC = path.join(__dirname, '..', 'src');
const KEY = crypto.randomBytes(32);

it('WB1: the folders too broad for a session root are refused, on POSIX paths and Windows paths alike, and a project inside one is not', () => {
  const { refusedRoot } = require('../src/opon/intake/root-guard');
  const mac = { platform: 'darwin', home: '/Users/ada', tmp: ['/var/folders/ab/cd/T', '/private/var/folders/ab/cd/T'], orunmilaHome: '/Users/ada/.orunmila', env: {} };
  const refused = (root, o) => refusedRoot(root, o);
  for (const [root, why] of [
    ['/', 'root'],
    ['/Users/ada', 'home'],
    ['/Users', 'above_home'],
    ['/USERS/ADA', 'home'], // a file system that ignores case (macOS by default)
    ['/tmp', 'temp'],
    ['/private/tmp', 'temp'],
    ['/var/tmp', 'temp'],
    ['/private/var/folders/ab/cd/T', 'temp'],
    ['/System', 'system'],
    ['/System/Library/Frameworks', 'system'],
    ['/usr', 'system'],
    ['/etc', 'system'],
    ['/dev', 'system'],
    ['/Users/ada/.orunmila', 'records'],
    ['/Users/ada/.orunmila/sessions/s1', 'records'],
  ]) {
    const r = refused(root, mac);
    assert.ok(r && r.why === why, `${root}: ${JSON.stringify(r)}`);
    assert.ok(typeof r.words === 'string' && r.words.length > 0, root);
  }
  for (const root of ['/Users/ada/code/app', '/tmp/lab-run', '/private/var/folders/ab/cd/T/orunmila-work-1', '/usr/local/src/app', '/opt/app']) assert.strictEqual(refused(root, mac), null, root);
  const linux = { platform: 'linux', home: '/home/ada', tmp: ['/tmp'], orunmilaHome: '/home/ada/.orunmila', env: {} };
  for (const [root, why] of [['/', 'root'], ['/home', 'above_home'], ['/home/ada', 'home'], ['/proc/1', 'system'], ['/sys', 'system'], ['/dev/shm', 'temp']]) {
    const r = refused(root, linux);
    assert.ok(r && r.why === why, `${root}: ${JSON.stringify(r)}`);
  }
  assert.strictEqual(refused('/HOME/ADA', linux), null, 'Linux compares case: /HOME/ADA is another folder');
  assert.strictEqual(refused('/home/ada/src/app', linux), null);
  const win = { platform: 'win32', home: 'C:\\Users\\ada', tmp: ['C:\\Users\\ada\\AppData\\Local\\Temp'], orunmilaHome: 'C:\\Users\\ada\\.orunmila', env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramData: 'C:\\ProgramData' } };
  for (const [root, why] of [
    ['C:\\', 'root'],
    ['D:\\', 'root'],
    ['\\\\server\\share\\', 'root'],
    ['C:\\Users\\ada', 'home'],
    ['c:\\users\\ada', 'home'], // #38's lower-case drive letter
    ['C:\\Users', 'above_home'],
    ['C:\\Windows', 'system'],
    ['C:\\Windows\\System32', 'system'],
    ['C:\\Program Files', 'system'],
    ['C:\\ProgramData', 'system'],
    ['C:\\Users\\ada\\AppData\\Local\\Temp', 'temp'],
  ]) {
    const r = refused(root, win);
    assert.ok(r && r.why === why, `${root}: ${JSON.stringify(r)}`);
  }
  for (const root of ['C:\\Users\\ada\\code\\app', 'C:\\Users\\ada\\AppData\\Local\\Temp\\run1', 'D:\\work\\app']) assert.strictEqual(refused(root, win), null, root);
  // W-D10: a folder named in its short 8.3 form is judged by its long form too.
  const short = refused('C:\\PROGRA~1', { ...win, alsoAs: ['C:\\Program Files'] });
  assert.ok(short && short.why === 'system', JSON.stringify(short));
});

function routerFor(home, userHome, extra = {}) {
  return createRouter({ home, clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: KEY, hookSettingsFor: () => [], sentinel: true, baseline: true, watchRows: true, outsideHome: userHome, ...extra });
}

it("WB1: a session whose folder is the user's home folder is not watched, snapshotted or rescanned: a gap names why, its rows say the watch held nothing, and an agent's edit there reads the Sentinel as down, with no conflict; a project inside the home folder is watched as before", async () => {
  for (const refusedCase of [true, false]) {
    const home = fs.realpathSync(tmpDir()); // Orunmila's own home, for the logs
    const userHome = fs.realpathSync(tmpDir()); // stands in for the user's home folder: small, made up
    fs.writeFileSync(path.join(userHome, 'notes.txt'), 'made up\n');
    const root = refusedCase ? userHome : path.join(userHome, 'project');
    if (!refusedCase) fs.mkdirSync(root);
    const router = routerFor(home, userHome);
    const id = refusedCase ? 'wb1h' : 'wb1p';
    const send = (p) => router.payload({ session_id: id, cwd: root, transcript_path: path.join(home, 't.jsonl'), ...p }, { channel: 'command' });
    const pollFor = async (ms, every = 100) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) router.poll();
    };
    try {
      send({ hook_event_name: 'SessionStart', source: 'startup' });
      send({ hook_event_name: 'UserPromptSubmit', prompt: 'write x.txt' });
      const dir = path.join(home, 'sessions', id);
      const raw = () => checkLog(dir, 'raw').records.map((r) => r.rec);
      if (refusedCase) {
        assert.deepStrictEqual(router.watching(), [], 'the home folder is not watched');
        assert.strictEqual(fs.existsSync(path.join(dir, 'baseline.jsonl')), false, 'nor snapshotted');
        assert.strictEqual(raw()[0].baseline, undefined, 'the header names no baseline');
        const gap = raw().find((m) => m.says === 'gap' && m.detail && m.detail.root === root);
        assert.ok(gap && /home folder/.test(gap.detail.lost), 'a gap names why: ' + JSON.stringify(raw().map((m) => [m.says, m.detail])));
        const started = raw().find((m) => m.says === 'started' && m.target && m.target.name === 'sentinel' && m.detail.root === root);
        assert.ok(started && started.detail.watchers === 0 && started.detail.watched_as === 'project', 'its watch row says it held nothing: ' + JSON.stringify(started));
      } else {
        assert.deepStrictEqual(router.watching(), [root], 'a project inside the home folder is watched');
        await pollFor(1000);
      }
      const file = path.join(root, 'x.txt');
      const call = { tool_name: 'Write', tool_input: { file_path: file, content: 'hello\n' }, tool_use_id: `toolu_${id}_1` };
      send({ hook_event_name: 'PreToolUse', ...call });
      fs.writeFileSync(file, 'hello\n');
      send({ hook_event_name: 'PostToolUse', ...call, tool_response: { success: true } });
      await pollFor(2500);
      send({ hook_event_name: 'Stop' });
      send({ hook_event_name: 'SessionEnd', reason: 'exit' });
      await pollFor(5000, 200);
      const odus = fs.readFileSync(path.join(dir, 'odu.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((o) => o.record === 'odu' && o.target && o.target.kind === 'file' && o.target.path === 'x.txt');
      assert.ok(odus.length >= 1, 'the edit has an odù');
      const shape = odus.map((o) => [o.witness_status.glove.status, o.witness_status.sentinel.status, o.conflicts.map((c) => c.kind)]);
      if (refusedCase) {
        assert.deepStrictEqual(shape, [['saw', 'down', []]], 'the Sentinel was down there, never "saw nothing": ' + JSON.stringify(shape));
        assert.ok(!raw().some((m) => m.source === 'process' && m.target && m.target.name === 'closeout' && m.says === 'fingerprinted'), 'no rescan');
      } else {
        assert.deepStrictEqual(shape, [['saw', 'saw', []]], JSON.stringify(shape));
      }
      assert.strictEqual(verifySession(dir).ok, true, verifySession(dir).words);
    } finally {
      router.stop('test over');
      rmrf(home);
      rmrf(userHome);
    }
  }
});

it("WB1: a session whose folder holds Orunmila's own record folder is not watched, so its own log writes can never feed its watch", () => {
  const top = fs.realpathSync(tmpDir());
  const home = path.join(top, 'orunmila-home');
  fs.mkdirSync(home);
  const userHome = fs.realpathSync(tmpDir());
  const router = routerFor(home, userHome);
  try {
    router.payload({ session_id: 'wb1r', hook_event_name: 'SessionStart', cwd: top }, { channel: 'command' });
    assert.deepStrictEqual(router.watching(), []);
    const g = checkLog(path.join(home, 'sessions', 'wb1r'), 'raw').records.map((r) => r.rec).find((m) => m.says === 'gap');
    assert.ok(g && g.detail.root === top && /record/.test(g.detail.lost), JSON.stringify(g));
  } finally {
    router.stop('test over');
    rmrf(top);
    rmrf(userHome);
  }
});

// WB2 (step 1.1): the watch budget. A folder holding more folders or files than the Sentinel's budget (per folder, and
// for every folder watched together) is not watched: its watch is stopped, it holds none of its files, one gap names the
// budget, and the router writes a row saying the watch holds nothing, so replay reads the Sentinel as down there.
const clockNow = () => ({ mono: nowMono(), wall: new Date().toISOString() });
function sentinelsFor(out, blinded, budget) {
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const { unifiedDiff } = require('../src/reconcile/difftool');
  return createSentinels({ clock: clockNow, key: KEY, diffOf: unifiedDiff, emit: (r, m) => out.push(m), budget, onBlind: (r, kind) => blinded.push([r, kind]) });
}

it("WB2: a folder holding more folders than the Sentinel's budget is not watched: one gap names the budget, its watch holds nothing, and a write there is no mark; within the budget it is watched as before", async () => {
  for (const folders of [3, 5]) {
    const root = fs.realpathSync(tmpDir());
    for (const d of ['a', 'a/b', 'c', 'c/d']) fs.mkdirSync(path.join(root, d)); // five folders with the root
    fs.writeFileSync(path.join(root, 'a', 'x.txt'), 'x\n');
    const out = [];
    const blinded = [];
    const s = sentinelsFor(out, blinded, { folders });
    try {
      s.watch(root, 1 << 20);
      if (folders === 5) {
        assert.strictEqual(s.health(root).watchers, 5, 'within the budget: every folder watched');
        assert.deepStrictEqual(blinded, []);
        assert.ok(await awaitWatching(root, () => out.some((m) => m.source === 'sentinel')), 'and its changes are marks');
        continue;
      }
      assert.strictEqual(s.health(root).watchers, 0, 'past it: the watch holds nothing');
      const gaps = out.filter((m) => m.says === 'gap');
      assert.strictEqual(gaps.length, 1, JSON.stringify(gaps));
      assert.ok(/more than 3 folders/.test(gaps[0].detail.lost) && gaps[0].detail.root === root, gaps[0].detail.lost);
      assert.deepStrictEqual(blinded, [[root, 'folders']]);
      assert.deepStrictEqual(s.roots(), [root], 'still held for its session, watching nothing');
      fs.writeFileSync(path.join(root, 'new.txt'), 'n\n');
      await sleep(600);
      assert.ok(!out.some((m) => m.source === 'sentinel'), 'no mark: ' + JSON.stringify(out));
      s.unwatch(root);
      assert.deepStrictEqual(s.roots(), []);
    } finally {
      s.stop();
      rmrf(root);
    }
  }
});

it("WB2: a folder holding more files than the budget is not watched either, and one gap names it", () => {
  const root = fs.realpathSync(tmpDir());
  for (let i = 0; i < 4; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), `${i}\n`);
  const out = [];
  const blinded = [];
  const s = sentinelsFor(out, blinded, { files: 3 });
  try {
    s.watch(root, 1 << 20);
    assert.strictEqual(s.health(root).watchers, 0);
    const gaps = out.filter((m) => m.says === 'gap');
    assert.strictEqual(gaps.length, 1, JSON.stringify(gaps));
    assert.ok(/more than 3 files/.test(gaps[0].detail.lost), gaps[0].detail.lost);
    assert.deepStrictEqual(blinded, [[root, 'files']]);
  } finally {
    s.stop();
    rmrf(root);
  }
});

it('WB2: the budget for every folder watched together: a second folder that would take the intake past it is not watched, and the first stays watched', () => {
  const a = fs.realpathSync(tmpDir());
  const b = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(a, 'one'));
  fs.mkdirSync(path.join(b, 'one'));
  fs.mkdirSync(path.join(b, 'two'));
  const out = [];
  const blinded = [];
  const s = sentinelsFor(out, blinded, { folders: 3, intakeFolders: 4 });
  try {
    s.watch(a, 1 << 20);
    s.watch(b, 1 << 20);
    assert.strictEqual(s.health(a).watchers, 2, 'the first: two folders');
    assert.strictEqual(s.health(b).watchers, 0, 'the second would make five of four');
    assert.deepStrictEqual(blinded, [[b, 'folders']]);
  } finally {
    s.stop();
    rmrf(a);
    rmrf(b);
  }
});

it("WB2: a folder made during the session that takes the watch past its budget stops the watch, and says so at once", async () => {
  const root = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(root, 'a'));
  const out = [];
  const blinded = [];
  const s = sentinelsFor(out, blinded, { folders: 2 });
  try {
    s.watch(root, 1 << 20);
    assert.strictEqual(s.health(root).watchers, 2);
    assert.ok(await awaitWatching(root, () => out.some((m) => m.source === 'sentinel')), 'the watch is live');
    fs.mkdirSync(path.join(root, 'b'));
    const ok = await (async () => {
      for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) if (blinded.length) return true;
      return false;
    })();
    assert.ok(ok, 'the new folder went past the budget');
    assert.deepStrictEqual(blinded, [[root, 'folders']]);
    assert.strictEqual(s.health(root).watchers, 0);
    assert.strictEqual(out.filter((m) => m.says === 'gap').length, 1);
  } finally {
    s.stop();
    rmrf(root);
  }
});

it("WB3: past the Sentinel's text budget it keeps no more files' text: a change to such a file is still a mark, with no diff, and a gap names the diff lost; a file whose text it kept still has its diff", async () => {
  const root = fs.realpathSync(tmpDir());
  const names = ['a.txt', 'b.txt', 'c.txt'];
  for (const n of names) fs.writeFileSync(path.join(root, n), 'one\n'); // 4 bytes each: whichever the walk reads first fits a budget of 6, the other two do not
  const out = [];
  const blinded = [];
  const s = sentinelsFor(out, blinded, { textBytes: 6 });
  try {
    s.watch(root, 1 << 20);
    const full = out.filter((m) => m.says === 'gap' && /text budget/.test(m.detail.lost));
    assert.strictEqual(full.length, 1, 'one gap says the budget is full, for the two files past it: ' + JSON.stringify(out));
    assert.ok(await awaitWatching(root, () => out.some((m) => m.source === 'sentinel')), 'the watch is live');
    out.length = 0;
    for (const n of names) fs.writeFileSync(path.join(root, n), 'one\nmore\n');
    const marks = () => out.filter((m) => m.source === 'sentinel' && names.includes(m.target.path) && m.says === 'modified');
    for (const end = Date.now() + 8000; Date.now() < end && marks().length < 3; await sleep(50));
    assert.strictEqual(marks().length, 3, JSON.stringify(out));
    const withDiff = marks().filter((m) => m.detail.lines_added === 1);
    const without = marks().filter((m) => m.detail.lines_added === null);
    assert.strictEqual(withDiff.length, 1, 'the file whose text was kept has its diff');
    assert.strictEqual(without.length, 2, 'the others have none');
    for (const m of without) {
      assert.ok(!('no_diff' in m.detail) && !('diff_ref' in m.detail), JSON.stringify(m.detail));
      assert.ok(out.some((g) => g.says === 'gap' && g.detail.lost.startsWith(`the diff of a change to ${m.target.path}:`) && /text budget/.test(g.detail.lost)), 'a gap names the diff lost: ' + JSON.stringify(out));
    }
  } finally {
    s.stop();
    rmrf(root);
  }
});

it('WB4: a file over the diff size limit is fingerprinted in chunks, never read whole, and its fingerprint is the whole file\'s', () => {
  const { snapFile } = require('../src/opon/intake/sentinel');
  const root = fs.realpathSync(tmpDir());
  const big = path.join(root, 'big.bin');
  const small = path.join(root, 'small.txt');
  const bytes = Buffer.alloc(3 * 1024 * 1024 + 17, 'a');
  fs.writeFileSync(big, bytes);
  fs.writeFileSync(small, 'small\n');
  const real = fs.readFileSync;
  const realOpen = fs.openSync;
  const realClose = fs.closeSync;
  let whole = 0;
  let opened = 0;
  let closed = 0;
  fs.readFileSync = function (p, ...rest) {
    if (typeof p === 'number') whole++; // readRegular reads a descriptor whole
    return real.call(this, p, ...rest);
  };
  fs.openSync = function (...a) {
    opened++;
    return realOpen.apply(this, a);
  };
  fs.closeSync = function (...a) {
    closed++;
    return realClose.apply(this, a);
  };
  try {
    const s = snapFile(big, 1024 * 1024, KEY);
    assert.strictEqual(whole, 0, 'never read whole');
    assert.strictEqual(s.size, bytes.length);
    assert.strictEqual(s.fingerprint, 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex'));
    assert.strictEqual(s.buf, null);
    assert.strictEqual(s.big, true);
    const t = snapFile(small, 1024 * 1024, KEY);
    assert.strictEqual(whole, 1, 'a file within the limit is read once');
    assert.strictEqual(t.buf.toString(), 'small\n');
    const env = path.join(root, '.env');
    fs.writeFileSync(env, Buffer.alloc(2 * 1024 * 1024, 'k'));
    const e = snapFile(env, 1024 * 1024, KEY);
    assert.strictEqual(e.fingerprint, 'hmac-sha256:' + crypto.createHmac('sha256', KEY).update(fs.readFileSync(env)).digest('hex'), 'a .env file over the limit keeps its keyed fingerprint');
    assert.ok(opened >= 3 && closed === opened, `every file opened is closed: ${opened} opened, ${closed} closed`);
  } finally {
    fs.readFileSync = real;
    fs.openSync = realOpen;
    fs.closeSync = realClose;
    rmrf(root);
  }
});

it('WB5: the Sentinel limits the changes waiting at once by default (20,000), so a flood can never grow its queue without end', () => {
  const { MAX_PENDING, BUDGET } = require('../src/opon/intake/sentinel');
  assert.strictEqual(MAX_PENDING, 20000);
  assert.deepStrictEqual(BUDGET, { folders: 25000, files: 250000, textBytes: 512 * 1024 * 1024, intakeFolders: 50000, intakeFiles: 500000, intakeTextBytes: 1024 * 1024 * 1024 });
});

it("WB2 at the router: when a session's watch goes past its budget, a row says at once that it holds nothing, and an agent's edit after that reads the Sentinel as down, with no conflict", async () => {
  const home = fs.realpathSync(tmpDir());
  const userHome = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(root, 'a'));
  const router = routerFor(home, userHome, { sentinelBudget: { folders: 2 } });
  const id = 'wb2r';
  const send = (p) => router.payload({ session_id: id, cwd: root, transcript_path: path.join(home, 't.jsonl'), ...p }, { channel: 'command' });
  const pollFor = async (ms, every = 100) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) router.poll();
  };
  try {
    send({ hook_event_name: 'SessionStart', source: 'startup' });
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'write x.txt' });
    assert.ok(await awaitWatching(root, () => router.watchHealth(root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    await pollFor(1500);
    fs.mkdirSync(path.join(root, 'b'));
    for (const end = Date.now() + 8000; Date.now() < end && router.watchHealth(root).watchers > 0; await sleep(50));
    assert.strictEqual(router.watchHealth(root).watchers, 0, 'past the budget');
    const dir = path.join(home, 'sessions', id);
    const raw = () => checkLog(dir, 'raw').records.map((r) => r.rec);
    const row = raw().find((m) => m.says === 'tick' && m.target && m.target.name === 'sentinel' && m.detail.watchers === 0);
    assert.ok(row && row.detail.root === root, 'a row at once: ' + JSON.stringify(raw().filter((m) => m.target && m.target.name === 'sentinel')));
    const file = path.join(root, 'x.txt');
    const call = { tool_name: 'Write', tool_input: { file_path: file, content: 'hello\n' }, tool_use_id: 'toolu_wb2r_1' };
    send({ hook_event_name: 'PreToolUse', ...call });
    fs.writeFileSync(file, 'hello\n');
    send({ hook_event_name: 'PostToolUse', ...call, tool_response: { success: true } });
    await pollFor(2500);
    send({ hook_event_name: 'Stop' });
    send({ hook_event_name: 'SessionEnd', reason: 'exit' });
    await pollFor(5000, 200);
    const odus = fs.readFileSync(path.join(dir, 'odu.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((o) => o.record === 'odu' && o.target && o.target.kind === 'file' && o.target.path === 'x.txt');
    assert.deepStrictEqual(odus.map((o) => [o.witness_status.glove.status, o.witness_status.sentinel.status, o.conflicts.map((c) => c.kind)]), [['saw', 'down', []]]);
    assert.strictEqual(verifySession(dir).ok, true, verifySession(dir).words);
  } finally {
    router.stop('test over');
    rmrf(home);
    rmrf(userHome);
    rmrf(root);
  }
});

// #14 (the research TODO, read from code): on Linux a watch ends when its folder is removed, and the Sentinel's shallow
// watch of a skipped folder (W3) was never begun again. Modelled with a stand-in watcher that goes quiet when its folder
// is removed, as Linux's does, so it runs on every OS.
it('#14: a skipped folder removed and made again (rm -rf node_modules, then an install) is watched again, and its changes are counted', () => {
  const { EventEmitter } = require('events');
  const { createSentinels } = require('../src/opon/intake/sentinel');
  const root = fs.realpathSync(tmpDir());
  const nm = path.join(root, 'node_modules');
  fs.mkdirSync(nm);
  const realWatch = fs.watch;
  const watches = []; // { dir, fire, quiet }
  fs.watch = (dir, _o, cb) => {
    const w = new EventEmitter();
    const entry = { dir: String(dir), quiet: false, fire: (name) => !entry.quiet && cb('rename', name) };
    w.close = () => {
      entry.quiet = true;
      w.emit('close');
    };
    watches.push(entry);
    return w;
  };
  const s = createSentinels({ clock: clockNow, key: KEY, diffOf: () => '', emit: () => {} });
  try {
    s.watch(root, 1 << 20);
    const on = (d) => watches.filter((x) => x.dir === d);
    assert.strictEqual(on(nm).length, 1, 'node_modules has its shallow watch');
    on(nm)[0].fire('a.js');
    assert.strictEqual(s.summary(root).skipped.node_modules, 1);
    fs.rmSync(nm, { recursive: true });
    on(nm)[0].quiet = true; // Linux: the folder's own watch ends with it
    on(root)[0].fire('node_modules');
    fs.mkdirSync(nm);
    on(root)[0].fire('node_modules');
    const live = on(nm).filter((x) => !x.quiet);
    assert.strictEqual(live.length, 1, `watched again: ${on(nm).length} watch(es) begun, ${live.length} live`);
    live[0].fire('b.js');
    assert.strictEqual(s.summary(root).skipped.node_modules, 4, 'its changes are counted again (two at the top, two inside)');
  } finally {
    s.stop();
    fs.watch = realWatch;
    rmrf(root);
  }
});

it("WB6: a folder past the files budget gets no baseline snapshot (whole or none), and a gap says so; the Sentinel's watch stops too", async () => {
  const home = fs.realpathSync(tmpDir());
  const userHome = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), `${i}\n`);
  const router = routerFor(home, userHome, { sentinelBudget: { files: 3 } });
  try {
    router.payload({ session_id: 'wb6', hook_event_name: 'SessionStart', cwd: root }, { channel: 'command' });
    const dir = path.join(home, 'sessions', 'wb6');
    const raw = checkLog(dir, 'raw').records.map((r) => r.rec);
    assert.strictEqual(fs.existsSync(path.join(dir, 'baseline.jsonl')), false, 'no snapshot');
    assert.strictEqual(raw[0].baseline, undefined);
    assert.ok(raw.some((m) => m.says === 'gap' && /^the baseline snapshot of .* more than 3 files/.test(m.detail.lost)), JSON.stringify(raw.map((m) => m.detail && m.detail.lost)));
    assert.ok(raw.some((m) => m.says === 'gap' && /more than 3 files the Sentinel could take on/.test(m.detail.lost)), 'the watch stopped too');
    assert.strictEqual(router.watchHealth(root).watchers, 0);
    assert.strictEqual(verifySession(dir).ok, true, verifySession(dir).words);
  } finally {
    router.stop('test over');
    rmrf(home);
    rmrf(userHome);
    rmrf(root);
  }
});

it("F4 (Fable's 1.2.1 check): a session held across a restart, whose folder the new run refuses, is not rescanned at its closeout, as its gap says, though its baseline is from before; on and off the intake's thread", async () => {
  for (const asyncStart of [false, true]) {
    const home = fs.realpathSync(tmpDir());
    const folder = fs.realpathSync(tmpDir()); // not the user's home in the first run; the user's home in the second
    const other = fs.realpathSync(tmpDir());
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'made up\n');
    const id = asyncStart ? 'f4async' : 'f4';
    const dir = path.join(home, 'sessions', id);
    const raw = () => checkLog(dir, 'raw').records.map((r) => r.rec);
    const walked = [];
    let router = routerFor(home, other);
    const send = (p) => router.payload({ session_id: id, cwd: folder, transcript_path: path.join(home, 't.jsonl'), ...p }, { channel: 'command' });
    try {
      send({ hook_event_name: 'SessionStart', source: 'startup' });
      send({ hook_event_name: 'UserPromptSubmit', prompt: 'x' });
      assert.ok(raw()[0].baseline, 'the premise: a baseline taken before the restart (as 1.2.0 took one of any folder)');
      router.stop('restart');
      fs.writeFileSync(path.join(folder, 'new-after-start.txt'), 'made up 2\n');
      router = routerFor(home, folder, asyncStart ? { asyncStart: true, prepare: (job) => (walked.push(job.root), Promise.reject(new Error('walked'))) } : {});
      router.resume({});
      assert.deepStrictEqual(router.watching(), [], 'refused after the restart');
      send({ hook_event_name: 'UserPromptSubmit', prompt: 'y' });
      send({ hook_event_name: 'Stop' });
      send({ hook_event_name: 'SessionEnd', reason: 'exit' });
      const closed = () => raw().some((m) => m.says === 'exited' && m.target && m.target.name === 'closeout');
      for (const end = Date.now() + 8000; Date.now() < end && !closed(); await sleep(200)) router.poll();
      const recs = raw();
      assert.ok(recs.some((m) => m.says === 'gap' && m.detail && m.detail.root === folder && /home folder/.test(m.detail.lost)), 'the refusal is named');
      assert.ok(closed(), 'the closeout ran');
      assert.deepStrictEqual(recs.filter((m) => m.says === 'fingerprinted' && m.detail && m.detail.rescan === true).map((m) => m.target.path), [], 'and rescanned nothing');
      assert.deepStrictEqual(walked, [], 'nor walked the folder off the thread');
    } finally {
      router.stop('test over');
      rmrf(home);
      rmrf(folder);
      rmrf(other);
    }
  }
});

it("F5 (Fable's 1.2.1 check): a second session in a folder whose watch already stopped at its budget gets the gap too, once, and the first gets no second one", () => {
  const home = fs.realpathSync(tmpDir());
  const userHome = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), 'made up\n');
  const router = routerFor(home, userHome, { sentinelBudget: { files: 3 }, baseline: false });
  const gaps = (id) => checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec).filter((m) => m.says === 'gap').map((m) => [m.detail.root, m.detail.lost]);
  try {
    for (const id of ['f5a', 'f5b']) {
      router.payload({ session_id: id, cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, { channel: 'command' });
      router.payload({ session_id: id, cwd: root, hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { channel: 'command' });
    }
    const [a, b] = [gaps('f5a'), gaps('f5b')];
    assert.strictEqual(a.length, 1, JSON.stringify(a));
    assert.ok(a[0][0] === root && /more than 3 files the Sentinel could take on/.test(a[0][1]), a[0][1]);
    assert.deepStrictEqual(b, a, 'the second session is told the same');
    router.payload({ session_id: 'f5b', cwd: root, hook_event_name: 'Stop' }, { channel: 'command' });
    assert.deepStrictEqual([gaps('f5a').length, gaps('f5b').length], [1, 1], 'once each, not at every payload');
    assert.strictEqual(verifySession(path.join(home, 'sessions', 'f5b')).ok, true, verifySession(path.join(home, 'sessions', 'f5b')).words);
  } finally {
    router.stop('test over');
    rmrf(home);
    rmrf(userHome);
    rmrf(root);
  }
});

it("WB6: the start worker, past the budget, hands over no baseline and no store, and says which limit it met", () => {
  const { prepare } = require('../src/opon/intake/start-worker');
  const root = fs.realpathSync(tmpDir());
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), `${i}\n`);
  try {
    const job = { root, exclusions: [], key: KEY, envValues: [], sentinel: { ignore: [], limit: 1 << 20 } };
    const past = prepare({ ...job, maxEntries: 3, sentinel: { ...job.sentinel, files: 3, textBytes: 1 << 30 } });
    assert.strictEqual(past.baseline, null);
    assert.strictEqual(past.baselineOver, 3);
    assert.strictEqual(past.store, null, 'the watch reads for itself, under its budget');
    const text = prepare({ ...job, maxEntries: 100, sentinel: { ...job.sentinel, files: 100, textBytes: 4 } });
    assert.ok(text.baseline && text.baseline.text.length > 0, 'within the files budget: a baseline');
    assert.strictEqual(text.store, null, 'past the text budget: no store');
    const within = prepare({ ...job, maxEntries: 100, sentinel: { ...job.sentinel, files: 100, textBytes: 1 << 20 } });
    assert.strictEqual(within.store.length, 5);
    assert.strictEqual(within.baselineOver, null);
  } finally {
    rmrf(root);
  }
});

it('WB2: files made during the session that take the watch past its files budget stop the watch, and say so at once', async () => {
  const root = fs.realpathSync(tmpDir());
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n');
  const out = [];
  const blinded = [];
  const s = sentinelsFor(out, blinded, { files: 3 });
  try {
    s.watch(root, 1 << 20);
    assert.strictEqual(s.health(root).watchers, 1, 'within the budget at the start');
    for (let i = 0, end = Date.now() + 10000; Date.now() < end && !blinded.length; i++) {
      fs.writeFileSync(path.join(root, `n${i}.txt`), `${i}\n`); // one new file at a time, until the watch has seen enough of them
      await sleep(150);
    }
    assert.deepStrictEqual(blinded, [[root, 'files']]);
    assert.strictEqual(s.health(root).watchers, 0);
    const gaps = out.filter((m) => m.says === 'gap');
    assert.strictEqual(gaps.length, 1, JSON.stringify(gaps));
    assert.ok(/more than 3 files/.test(gaps[0].detail.lost), gaps[0].detail.lost);
    assert.strictEqual(out.filter((m) => m.source === 'sentinel').length, 3, 'the change that went past it is still recorded, and none after it: ' + JSON.stringify(out.map((m) => m.target && m.target.path)));
  } finally {
    s.stop();
    rmrf(root);
  }
});

it("WB3: a file's text, replaced by its new text, is counted once against the budget, so changing one file again and again never fills it", async () => {
  const root = fs.realpathSync(tmpDir());
  const file = path.join(root, 'a.txt');
  fs.writeFileSync(file, 'aaaaaaaaa\n'); // 10 bytes; each new text below 11: counted once that is 11 of 24, counted twice 21 or more
  const out = [];
  const s = sentinelsFor(out, [], { textBytes: 24 });
  try {
    s.watch(root, 1 << 20);
    assert.ok(await awaitWatching(root, () => out.some((m) => m.source === 'sentinel')), 'the watch is live');
    const marks = () => out.filter((m) => m.source === 'sentinel' && m.target.path === 'a.txt' && m.says === 'modified');
    for (const [i, text] of ['bbbbbbbbbb\n', 'cccccccccc\n', 'dddddddddd\n'].entries()) {
      fs.writeFileSync(file, text);
      for (const end = Date.now() + 8000; Date.now() < end && marks().length < i + 1; await sleep(50));
      assert.strictEqual(marks().length, i + 1, JSON.stringify(out));
    }
    assert.deepStrictEqual(marks().map((m) => [m.detail.lines_added, m.detail.lines_removed]), [[1, 1], [1, 1], [1, 1]], 'each change has its diff');
    assert.ok(!out.some((m) => m.says === 'gap'), 'no gap: ' + JSON.stringify(out.filter((m) => m.says === 'gap')));
  } finally {
    s.stop();
    rmrf(root);
  }
});

it('WB4 at the router: a file over the diff size limit that an agent writes is fingerprinted in chunks by both witnesses, never read whole, and its mark says too_large', async () => {
  const home = fs.realpathSync(tmpDir());
  const userHome = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  const big = path.join(root, 'big.bin');
  const router = routerFor(home, userHome);
  const id = 'wb4r';
  const send = (p) => router.payload({ session_id: id, cwd: root, transcript_path: path.join(home, 't.jsonl'), ...p }, { channel: 'command' });
  const pollFor = async (ms, every = 100) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) router.poll();
  };
  const realOpen = fs.openSync;
  const realRead = fs.readFileSync;
  const fds = new Map();
  let whole = 0;
  fs.openSync = function (p, ...rest) {
    const fd = realOpen.call(this, p, ...rest);
    fds.set(fd, String(p));
    return fd;
  };
  fs.readFileSync = function (p, ...rest) {
    if (typeof p === 'number' && fds.get(p) === big) whole++;
    return realRead.call(this, p, ...rest);
  };
  try {
    send({ hook_event_name: 'SessionStart', source: 'startup' });
    send({ hook_event_name: 'UserPromptSubmit', prompt: 'write big.bin' });
    assert.ok(await awaitWatching(root, () => router.watchHealth(root).raw > 0, { everyMs: 300, deadlineMs: 15000 }), 'the watch is live');
    const dir = path.join(home, 'sessions', id);
    const raw = () => checkLog(dir, 'raw').records.map((r) => r.rec);
    const bytes = Buffer.alloc(raw()[0].config.diff_size_limit_bytes + 1024 * 1024 + 17, 'a'); // past the session's own limit, by more than one chunk
    const call = { tool_name: 'Write', tool_input: { file_path: big, content: 'a' }, tool_use_id: 'toolu_wb4r_1' };
    send({ hook_event_name: 'PreToolUse', ...call });
    fs.writeFileSync(big, bytes);
    send({ hook_event_name: 'PostToolUse', ...call, tool_response: { success: true } });
    const of = (src) => raw().filter((m) => m.target && m.target.path === 'big.bin' && (src === 'sentinel' ? m.source === 'sentinel' : m.source !== 'sentinel'));
    for (const end = Date.now() + 8000; Date.now() < end && !of('sentinel').length; await pollFor(100));
    const want = 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
    const glove = of('glove').filter((m) => m.detail && m.detail.fingerprint !== undefined);
    assert.strictEqual(glove.length, 1, JSON.stringify(of('glove')));
    assert.deepStrictEqual([glove[0].detail.fingerprint, glove[0].detail.size, glove[0].detail.no_diff], [want, bytes.length, 'too_large'], JSON.stringify(glove[0].detail));
    const sen = of('sentinel');
    assert.ok(sen.length >= 1, 'the Sentinel saw it');
    assert.deepStrictEqual([sen[sen.length - 1].detail.fingerprint, sen[sen.length - 1].detail.no_diff], [want, 'too_large'], JSON.stringify(sen.map((m) => m.detail)));
    assert.strictEqual(whole, 0, 'never read whole, by either witness');
  } finally {
    fs.openSync = realOpen;
    fs.readFileSync = realRead;
    router.stop('test over');
    rmrf(home);
    rmrf(userHome);
    rmrf(root);
  }
});

it('WB6: a baseline snapshot is whole or not taken: at its limit it is taken; one past it, the walk stops at once and says the limit', () => {
  const { snapshot } = require('../src/opon/net/baseline');
  const root = fs.realpathSync(tmpDir());
  const realOpen = fs.openSync;
  try {
    for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), `${i}\n`);
    assert.strictEqual(snapshot(root, { key: KEY, maxEntries: 3 }).files, 3, 'at the limit: taken');
    fs.writeFileSync(path.join(root, 'f3.txt'), '3\n');
    assert.throws(() => snapshot(root, { key: KEY, maxEntries: 3 }), (e) => e.overBudget === 3 && e.code === undefined, 'one past it, the last entry walked: not taken');
    for (let i = 4; i < 50; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), `${i}\n`);
    let opened = 0;
    fs.openSync = function (...a) {
      opened++;
      return realOpen.apply(this, a);
    };
    assert.throws(() => snapshot(root, { key: KEY, maxEntries: 3 }), (e) => e.overBudget === 3);
    fs.openSync = realOpen;
    assert.ok(opened <= 4, `the walk stopped at once: ${opened} of 50 files opened`);
  } finally {
    fs.openSync = realOpen;
    rmrf(root);
  }
});

it("WB6 off the intake's thread: the start worker is given the budget, and a folder past it starts with no baseline and the gap that says so", async () => {
  const { prepare } = require('../src/opon/intake/start-worker');
  const home = fs.realpathSync(tmpDir());
  const userHome = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), `${i}\n`);
  const jobs = [];
  const router = routerFor(home, userHome, { sentinelBudget: { files: 3 }, asyncStart: true, prepare: (job) => (jobs.push(job), Promise.resolve(prepare(job))) });
  try {
    const r = router.payload({ session_id: 'wb6a', hook_event_name: 'UserPromptSubmit', prompt: 'go', cwd: root, transcript_path: path.join(home, 't.jsonl') }, { channel: 'command' });
    assert.strictEqual(r.queued, true, JSON.stringify(r));
    assert.deepStrictEqual([jobs.length, jobs[0].maxEntries, jobs[0].sentinel.files], [1, 3, 3]);
    const dir = path.join(home, 'sessions', 'wb6a');
    for (let i = 0; i < 300 && !fs.existsSync(path.join(dir, 'raw.jsonl')); i++) await sleep(10);
    const raw = checkLog(dir, 'raw').records.map((x) => x.rec);
    assert.strictEqual(fs.existsSync(path.join(dir, 'baseline.jsonl')), false, 'no snapshot');
    assert.ok(raw.some((m) => m.says === 'gap' && /^the baseline snapshot of .* more than 3 files/.test(m.detail.lost)), JSON.stringify(raw.map((m) => m.detail && m.detail.lost)));
    assert.strictEqual(router.watchHealth(root).watchers, 0, 'the watch read the folder itself, and stopped at its budget');
    assert.strictEqual(verifySession(dir).ok, true, verifySession(dir).words);
  } finally {
    router.stop('test over');
    rmrf(home);
    rmrf(userHome);
    rmrf(root);
  }
});

it('WB2 CLI: intake run takes its budget from ORUNMILA_SENTINEL_MAX_FOLDERS, _MAX_FILES and _MAX_TEXT_MB, says it at its start, and a session past it is not watched', async () => {
  const { spawn } = require('child_process');
  const net = require('net');
  const { intakeAnswers } = require('./helpers');
  const home = fs.realpathSync(tmpDir());
  const root = fs.realpathSync(tmpDir());
  for (const d of ['a', 'b']) fs.mkdirSync(path.join(root, d)); // three folders with the root
  const env = { ...process.env, ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0', ORUNMILA_UPDATES: '0', ORUNMILA_SENTINEL_MAX_FOLDERS: '2', ORUNMILA_SENTINEL_MAX_FILES: '70', ORUNMILA_SENTINEL_MAX_TEXT_MB: '3' };
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), 'intake', 'run'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  child.stdout.on('data', (c) => (said += c));
  const paths = require('../src/opon/intake/server').intakePaths(home);
  try {
    assert.ok(await intakeAnswers(home), 'the intake listens');
    const line = 'the Sentinel watches a folder up to 2 folders, 70 files and 3 MiB of text kept for diffs';
    for (const end = Date.now() + 5000; Date.now() < end && !said.includes(line); await sleep(50));
    assert.ok(said.includes(line), said);
    await new Promise((resolve, reject) => {
      const c = net.createConnection(paths.sock, () => c.end(JSON.stringify({ op: 'payload', payload: { session_id: 'wbcli', hook_event_name: 'SessionStart', cwd: root } }) + '\n'));
      c.on('close', resolve);
      c.on('error', reject);
    });
    const dir = path.join(home, 'sessions', 'wbcli');
    const gap = () => fs.existsSync(path.join(dir, 'raw.jsonl')) && checkLog(dir, 'raw').records.some((r) => r.rec.says === 'gap' && /more than 2 folders/.test(r.rec.detail.lost));
    for (const end = Date.now() + 10000; Date.now() < end && !gap(); await sleep(100));
    assert.ok(gap(), 'the budget reached the watch');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    rmrf(home);
    rmrf(root);
  }
});

runAll('watch-budget');
