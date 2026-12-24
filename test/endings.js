// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/endings.js: Protocol 1.3.0, step 2.5 (the dye): how a program Orunmila did not start ended (O, 23 Dec: "is this
 * in our purview? if yes, find a way"), read as an ordinary user (src/opon/watch/endings.js). Seen red first.
 *
 *   EN1  real programs that are nobody's child here: exit 0, exit 7, a kill, each told as it was; where this system does
 *        not say (Linux before 6.15), null, never a guess
 *   EN2  a program already gone, or a helper that cannot run, is null, and stop() ends the helper
 *   EN3  each system's perl helper, read by perl itself with its warnings on, has none: on Linux it lost the program it
 *        held as soon as it had opened it, so every ending read null there, and no Mac could show it (GitHub, 23 Dec)
 */

const { assert, fs, os, it, runAll } = require('./helpers');
const { spawn, spawnSync } = require('child_process');
const { watchEndings, linuxTells, HELPERS } = require('../src/opon/watch/endings');
const osm = os || require('os');
const WIN = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A program started by another program, so it is not this one's child. Its number. The one that started it stays until it
 * ends, as an agent's shell does: Linux says how a program ended once its parent has taken note of it, and inside the
 * mutation gate one whose parent has gone is given to a launcher that never does.
 */
async function other(code) {
  const mid = `const c=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(code)}],{stdio:'ignore',windowsHide:true});console.log(c.pid)`;
  const m = spawn(process.execPath, ['-e', mid], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  return Number(await new Promise((r) => m.stdout.once('data', r)));
}
const tells = process.platform === 'darwin' || WIN || linuxTells(osm.release());

it('EN1: exit 0, exit 7 and a kill are told as they were, or null where this system does not say', async () => {
  const ok = await other('setTimeout(()=>process.exit(0),9000)');
  const seven = await other('setTimeout(()=>process.exit(7),9000)');
  const killed = await other('setTimeout(()=>{},60000)');
  const got = new Map();
  const w = watchEndings([ok, seven, killed], (pid, how) => got.set(pid, how));
  try {
    await sleep(8000); // time for the helper to start and hold each of them, on a loaded machine too
    process.kill(killed, 'SIGKILL');
    for (let i = 0; i < 200 && got.size < 3; i++) await sleep(50);
  } finally {
    w.stop();
  }
  const all = [got.get(ok), got.get(seven), got.get(killed)];
  if (tells) assert.deepStrictEqual(all, [{ code: 0 }, { code: 7 }, WIN ? { code: 1 } : { signal: 'SIGKILL' }]);
  else assert.deepStrictEqual(all, [null, null, null]);
});

it('EN2: a program already gone, or a helper that cannot run, is null; stop() ends the helper', async () => {
  const gone = spawn(process.execPath, ['-e', '0']);
  await new Promise((r) => gone.on('exit', r));
  const got = [];
  const w = watchEndings([gone.pid], (pid, how) => got.push([pid, how]));
  for (let i = 0; i < 200 && !got.length; i++) await sleep(50);
  w.stop();
  assert.deepStrictEqual(got, [[gone.pid, null]]);
  const none = [];
  watchEndings([1, 2], (pid, how) => none.push([pid, how]), { platform: 'aix' });
  await sleep(20);
  assert.deepStrictEqual(none, [[1, null], [2, null]]);
  const long = await other('setTimeout(()=>{},20000)');
  const late = [];
  const v = watchEndings([long], (pid, how) => late.push([pid, how]));
  await sleep(300);
  v.stop();
  await sleep(300);
  process.kill(long, 'SIGKILL');
  await sleep(500);
  assert.deepStrictEqual(late, []);
});

it("EN3: the helpers for macOS and Linux raise none of perl's own warnings", () => {
  if (!fs.existsSync('/usr/bin/perl')) return;
  for (const [name, text] of Object.entries(HELPERS)) {
    const r = spawnSync('/usr/bin/perl', ['-wc', '-e', text], { encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.stderr.trim()], [0, '-e syntax OK'], name);
  }
});

runAll('endings');
