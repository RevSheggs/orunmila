// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/programs.js: Protocol 1.3.0, step 2.5 (the dye), part one: the programs the agent started, read as an ordinary
 * user (src/opon/watch/programs.js). Written before the code (23 Dec 2026) and seen red first.
 *
 *   DY1  each system's own listing read into rows: number, parent, group, start, name; a name with spaces or brackets kept
 *   DY2  the family: under the agent's process by parent, or by the group of one known before its parent ended; never
 *        another's, and never a number the system has given to a later program
 *   DY3  a real program tree on this system: found, with its folder and port, and one whose parent has ended is kept
 *   DY4  nothing but the approved facts: no command line, no environment, in what is asked for or given back
 *   DY5  a listing that cannot run or does not answer says so, and is never read as "no programs"
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, ROOT } = require('./helpers');
const { spawn } = require('child_process');
const { listPrograms, detailsOf, familyOf, psRows, linuxRow, cimRows, listenersIn } = require('../src/opon/watch/programs');

const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

it("DY1: each system's listing gives number, parent, group, start and name", () => {
  const mac = '  501   812     1   812 Tue Dec 23 04:01:02 2026     Google Chrome He\n  501   900   812   900 Tue Dec 23 04:01:03 2026     node\n    0     1     0     1 Mon Dec 22 09:00:00 2026     launchd\ngarbage\n';
  assert.deepStrictEqual(psRows(mac, 501), [
    { pid: 812, ppid: 1, group: 812, start: 'Tue Dec 23 04:01:02 2026', name: 'Google Chrome He' },
    { pid: 900, ppid: 812, group: 900, start: 'Tue Dec 23 04:01:03 2026', name: 'node' },
  ]);
  const stat = `77 (a (odd) name) S 5 77 70 0 -1 4194304 1 0 0 0 0 0 0 0 20 0 1 0 98765 1 1 18446744073709551615`;
  assert.deepStrictEqual(linuxRow(stat), { pid: 77, ppid: 5, group: 77, start: '98765', name: 'a (odd) name' });
  assert.strictEqual(linuxRow('nothing'), null);
  assert.deepStrictEqual(cimRows('12|4|639000000000000000|My App.exe\r\n13|12|639000000000000001|node.exe\r\n\r\nx|y\r\n'), [
    { pid: 12, ppid: 4, group: null, start: '639000000000000000', name: 'My App' },
    { pid: 13, ppid: 12, group: null, start: '639000000000000001', name: 'node' },
  ]);
  const tcp = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 4242 1\n   1: 0100007F:1F91 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 4243 1\n';
  assert.deepStrictEqual([...listenersIn(tcp)], [['4242', 8080]]);
});

it('DY2: the family is what the agent started, by parent or by a known group, never by a reused number', () => {
  const r = (pid, ppid, group, start = 's' + pid, name = 'p' + pid) => ({ pid, ppid, group, start, name });
  const known = new Map();
  const first = familyOf([r(1, 0, 1), r(10, 1, 10), r(20, 10, 20), r(21, 20, 20), r(30, 1, 30)], 10, known);
  assert.deepStrictEqual(first.map((x) => x.pid), [20, 21]);
  // 20 has ended; 21 and a child it made since hang from 1 now, in its group; 30 is someone else's.
  const later = familyOf([r(1, 0, 1), r(10, 1, 10), r(21, 1, 20), r(22, 1, 20), r(30, 1, 30)], 10, known);
  assert.deepStrictEqual(later.map((x) => x.pid), [21, 22]);
  // 21's number given to a later program of someone else's: another start, another group, so not ours.
  assert.deepStrictEqual(familyOf([r(1, 0, 1), r(10, 1, 10), r(21, 1, 99, 'later')], 10, known).map((x) => x.pid), []);
  const joined = new Map();
  // The agent's own group (a terminal's job) is not taken as a family: a neighbour in it stays out.
  assert.deepStrictEqual(familyOf([r(1, 0, 1), r(10, 1, 10), r(11, 1, 10), r(23, 10, 10)], 10, joined).map((x) => x.pid), [23]);
  assert.deepStrictEqual(familyOf([r(1, 0, 1), r(10, 1, 10), r(11, 1, 10), r(23, 10, 10)], 10, joined).map((x) => x.pid), [23], 'nor at the next look');
  // On Windows a parent's number may have been reused: a child older than its parent is not its child.
  assert.deepStrictEqual(familyOf([r(10, 1, null, '5'), r(24, 10, null, '4'), r(25, 10, null, '6')], 10, new Map(), { ordered: true }).map((x) => x.pid), [25]);
});

it('DY3: a real tree on this system: its programs, their folder and the port one opened; one whose parent ended is kept', async () => {
  const dir = fs.realpathSync.native(tmpDir());
  const ready = path.join(dir, 'ready');
  const leaf = `const s=require('net').createServer().listen(0,'127.0.0.1',()=>require('fs').writeFileSync(${JSON.stringify(ready)},String(s.address().port)));setTimeout(()=>{},60000)`;
  // On Windows node ends a child when its parent ends, unless it is detached: the server must outlive its parent here.
  const mid = `const c=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(leaf)}],{stdio:'ignore',detached:${WIN}});process.on('message',()=>process.exit(0));setTimeout(()=>{},60000)`;
  const kid = spawn(process.execPath, ['-e', mid], { cwd: dir, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], detached: !WIN });
  let leafPid = null;
  try {
    for (let i = 0; i < 200 && !(fs.existsSync(ready) && fs.readFileSync(ready, 'utf8')); i++) await sleep(50);
    const port = Number(fs.readFileSync(ready, 'utf8'));
    const known = new Map();
    const a = await listPrograms();
    assert.strictEqual(a.why, null);
    const mine = familyOf(a.rows, process.pid, known, { ordered: WIN });
    const child = mine.find((r) => r.pid === kid.pid);
    const grand = mine.find((r) => r.ppid === kid.pid && r.name === child.name);
    assert.ok(child && grand, JSON.stringify(mine));
    leafPid = grand.pid;
    const d = await detailsOf([child.pid, grand.pid]);
    if (!WIN) assert.deepStrictEqual([d.get(child.pid).folder, d.get(grand.pid).folder], [dir, dir]);
    else assert.strictEqual(d.get(grand.pid).folder, null); // Windows gives an ordinary user no other program's folder
    assert.deepStrictEqual([d.get(child.pid).ports, d.get(grand.pid).ports], [[], [port]]);
    kid.send('go');
    await new Promise((r) => kid.on('exit', r));
    const b = familyOf((await listPrograms()).rows, process.pid, known, { ordered: WIN });
    assert.ok(b.some((r) => r.pid === leafPid) && !b.some((r) => r.pid === kid.pid), JSON.stringify(b));
  } finally {
    for (const p of [leafPid, kid.pid]) {
      try {
        if (p) process.kill(p, 'SIGKILL');
      } catch {
        /* ended */
      }
    }
    await sleep(100);
    rmrf(dir);
  }
});

it('DY4: no command line and no environment, in what is asked of the system or given back', async () => {
  const asked = [];
  const run = (file, args) => {
    asked.push([file, ...args].join(' '));
    return Promise.resolve({ out: '', why: null });
  };
  for (const platform of ['darwin', 'win32']) {
    await listPrograms({ platform, run, uid: 501 });
    await detailsOf([1, 2], { platform, run });
  }
  assert.ok(asked.length >= 3, asked.join('\n'));
  for (const a of asked) assert.ok(!/CommandLine|command=|args=|(?:^|\s)-[a-z]*E|environ/.test(a), a);
  const src = fs.readFileSync(path.join(ROOT, 'src', 'opon', 'watch', 'programs.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  for (const word of ['cmdline', 'environ', 'CommandLine']) assert.ok(!src.includes(word), word);
  const rows = (await listPrograms()).rows;
  assert.ok(rows.length > 0);
  for (const r of rows) assert.deepStrictEqual(Object.keys(r).sort(), ['group', 'name', 'pid', 'ppid', 'start']);
});

it('DY5: a listing that cannot run, or gives nothing, says why, and its rows are null, never an empty list', async () => {
  assert.deepStrictEqual(await listPrograms({ platform: 'darwin', uid: 501, run: () => Promise.resolve({ out: '', why: 'timed_out' }) }), { rows: null, why: 'timed_out' });
  assert.deepStrictEqual(await listPrograms({ platform: 'win32', run: () => Promise.resolve({ out: '\r\n', why: null }) }), { rows: null, why: 'failed' });
  assert.deepStrictEqual(await listPrograms({ platform: 'aix' }), { rows: null, why: 'no_tool' });
});

runAll('programs');
