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

const { assert, fs, path, tmpDir, rmrf, it, runAll, sleep } = require('./helpers');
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

runAll('watch-budget');
