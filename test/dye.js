// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/dye.js: Protocol 1.3.0, step 2.5 (the dye), part two: a session's programs followed over time
 * (src/opon/intake/dye.js), on made-up listings and a made-up clock, so it runs the same on every system. Written before
 * the code (23 Dec 2026) and seen red first.
 *
 *   DT1  what was there before the first command is told once, as `before`, and never as a command's
 *   DT2  a command's own short programs are not told; one still there after it is, with its folder and the command's id
 *   DT3  a port is told at once, while the command runs; one opened later, by a row of its own
 *   DT4  a told program that ends is told once; numbers used again are never taken for it
 *   DT5  a listing that fails, or an agent not known, is said once a session, never read as "no programs"
 *   DT6  looks never overlap, and cost at most a twentieth of the time while nothing asks for one
 *   DT7  a long list is cut, and its row says by how many
 *   DT11 how a told program ended is asked for while it runs, and told with its end
 *   DT12 one gone from the listing before the system said how it ended is waited for, briefly
 *   DT10 a session let go and back is told only what changed meanwhile
 *   DT9  a command that ended before any look saw what it began is still named with it
 *   DT13 a command that begins while a listing is being made is named with what that listing shows
 *   DT14 how one ends is asked as soon as it is seen; DT15 with no helper free, once one is
 *   DT8  after a restart, a program the record says was left running is still the agent's, though its parent has ended
 */

const { assert, it, runAll } = require('./helpers');
const { createDye, MOST } = require('../src/opon/intake/dye');

const AGENT = 10;
const p = (pid, ppid, name = 'p' + pid, group = pid, start = 's' + pid) => ({ pid, ppid, group, start, name });
const BASE = [p(1, 0), p(AGENT, 1, 'claude')];

/** A dye over listings the test sets, its clock moved by the test. */
function rig(opts = {}) {
  const w = { rows: BASE, why: null, details: new Map(), ms: 0, cost: 0, told: [], lists: 0, most: 0, now: 0, hold: null, asked: [], ends: new Map(), stopped: 0 };
  w.dye = createDye({
    nowMs: () => w.ms,
    agentOf: () => (opts.agent === undefined ? AGENT : opts.agent),
    list: async () => {
      w.lists++;
      w.most = Math.max(w.most, ++w.now);
      if (w.hold) await w.hold;
      w.ms += w.cost;
      w.now--;
      return w.why ? { rows: null, why: w.why } : { rows: w.rows, why: null };
    },
    details: async (pids) => new Map(pids.map((x) => [x, w.details.get(x) || { folder: '/w', ports: [] }])),
    emit: (id, says, detail) => w.told.push({ id, says, ...detail }),
    ordered: false,
    graceMs: opts.graceMs || 0,
    endings: (pids, onEnd) => {
      w.asked.push(...pids);
      for (const x of pids) w.ends.set(x, (how) => onEnd(x, how));
      return { stop: () => w.stopped++ };
    },
  });
  /** Time moved on, a poll, and the look it began finished. */
  w.at = async (ms, calls = []) => {
    w.ms = ms;
    w.dye.poll('s', calls);
    await w.dye.settled();
  };
  w.take = () => w.told.splice(0);
  return w;
}

it('DT1: what was there before the first command is told once, as before', async () => {
  const w = rig();
  w.rows = [...BASE, p(20, AGENT, 'mcp')];
  await w.at(0);
  await w.at(5000);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'started', programs: [{ name: 'mcp', pid: 20, parent: AGENT, folder: '/w', ports: [], before: true }] }]);
  await w.at(20000);
  assert.deepStrictEqual(w.take(), []);
});

it("DT2: a command's short programs are not told; one it left running is, with the command that began it", async () => {
  const w = rig();
  await w.at(0);
  w.dye.ask('s', ['c1']);
  w.rows = [...BASE, p(30, AGENT, 'zsh'), p(31, 30, 'node', 30), p(32, 30, 'sleep', 30)];
  await w.at(1000, ['c1']);
  await w.at(9000, ['c1']);
  assert.deepStrictEqual(w.take(), []); // at work, not left
  w.rows = [...BASE, p(31, 1, 'node', 30)]; // its shell has ended, and it runs on
  w.dye.ask('s', []);
  await w.at(10000);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'started', programs: [{ name: 'node', pid: 31, parent: 1, folder: '/w', ports: [], calls: ['c1'] }] }]);
  // One first seen as a turn ends (a hook's own sender) is waited for: gone at the next look, it is never told.
  w.rows = [...BASE, p(31, 1, 'node', 30), p(40, AGENT, 'hook')];
  w.dye.ask('s', []);
  await w.at(20000);
  w.rows = [...BASE, p(31, 1, 'node', 30)];
  await w.at(30000);
  assert.deepStrictEqual(w.take(), []);
});

it('DT13: a command that begins while the listing is being made is named with what the listing shows (on Windows one takes a second)', async () => {
  const w = rig();
  let answer;
  w.hold = new Promise((r) => (answer = r));
  w.details.set(30, { folder: null, ports: [3000] });
  w.dye.poll('s', []); // the first look, asked for by the prompt
  w.rows = [...BASE, p(30, AGENT, 'node')];
  w.dye.ask('s', ['c1']);
  w.dye.ask('s', []); // and c1 has ended before the listing answers
  answer();
  await w.dye.settled();
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'started', programs: [{ name: 'node', pid: 30, parent: AGENT, folder: null, ports: [3000], calls: ['c1'] }] }]);
});

it('DT3: a port is told at once, and one opened later in a row of its own', async () => {
  const w = rig();
  await w.at(0);
  w.rows = [...BASE, p(30, AGENT, 'node')];
  w.details.set(30, { folder: '/w/app', ports: [3000] });
  w.dye.ask('s', ['c1']);
  await w.at(1000, ['c1']);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'started', programs: [{ name: 'node', pid: 30, parent: AGENT, folder: '/w/app', ports: [3000], calls: ['c1'] }] }]);
  w.details.set(30, { folder: '/w/app', ports: [3000, 9229] });
  await w.at(9000, ['c1']);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'tick', programs: [{ name: 'node', pid: 30, parent: AGENT, folder: '/w/app', ports: [3000, 9229], calls: ['c1'] }] }]);
  w.details.set(30, { folder: '/w/app', ports: null }); // not read this time: nothing said of it
  await w.at(18000, ['c1']);
  assert.deepStrictEqual(w.take(), []);
  w.details.set(30, { folder: '/w/app', ports: [3000, 9229, 5000] }); // and what was known before is still known
  await w.at(27000, ['c1']);
  assert.deepStrictEqual(w.take().map((r) => [r.says, r.programs[0].ports]), [['tick', [3000, 9229, 5000]]]);
});

it('DT4: a program told is told ended once, and its number used again is another program', async () => {
  const w = rig();
  w.rows = [...BASE, p(20, AGENT, 'mcp')];
  await w.at(0);
  w.take();
  w.rows = [...BASE, p(20, 1, 'other', 99, 'later')];
  await w.at(9000);
  await w.at(18000);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'exited', programs: [{ name: 'mcp', pid: 20 }], exit_status: 'unknown' }]);
});

it('DT5: a listing that fails, or an agent not known, is said once a session', async () => {
  const w = rig();
  w.why = 'timed_out';
  await w.at(0);
  await w.at(9000);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'tick', programs: [], unread: 'timed_out' }]);
  w.why = null; // it answers again: what is there is told, never as there before
  w.rows = [...BASE, p(20, AGENT, 'x')];
  await w.at(30000);
  await w.at(40000);
  assert.deepStrictEqual(w.take().map((x) => [x.says, x.programs[0].before]), [['started', undefined]]);
  const n = rig({ agent: null });
  await n.at(0);
  assert.deepStrictEqual(n.take(), []); // not known yet, and nothing has run
  n.dye.ask('s', ['c1']);
  await n.at(1000, ['c1']);
  await n.at(9000, ['c1']);
  assert.deepStrictEqual([n.take(), n.lists], [[{ id: 's', says: 'tick', programs: [], unread: 'no_agent' }], 0]);
});

it('DT6: looks never overlap, and an unasked look waits twenty times what the last one took', async () => {
  const w = rig();
  let go;
  w.hold = new Promise((r) => (go = r));
  w.dye.poll('s', []);
  w.dye.ask('s', ['c1']);
  w.dye.ask('s', []);
  w.dye.poll('s', []);
  w.hold = null;
  go();
  await w.dye.settled();
  assert.deepStrictEqual([w.most, w.lists], [1, 1]);
  await w.at(1000);
  assert.strictEqual(w.lists, 2); // the look asked for meanwhile
  w.cost = 700;
  await w.at(10000, ['c1']);
  assert.strictEqual(w.lists, 3);
  await w.at(20000, ['c1']);
  assert.strictEqual(w.lists, 3); // 9.3 s after a look that took 0.7 s
  await w.at(24800, ['c1']);
  assert.strictEqual(w.lists, 4);
});

it('DT7: a long list is cut and its row says by how many', async () => {
  const w = rig();
  w.rows = [...BASE, ...Array.from({ length: MOST + 3 }, (_, i) => p(100 + i, AGENT))];
  await w.at(0);
  const [r] = w.take();
  assert.deepStrictEqual([r.programs.length, r.more], [MOST, 3]);
});

it('DT8: after a restart, a program the record left running is still the agent\'s', async () => {
  const w = rig();
  w.dye.restore('s', [{ name: 'node', pid: 31 }, { name: 'gone', pid: 32 }, { name: 'was', pid: 33 }]);
  w.rows = [...BASE, p(31, 1, 'node', 30), p(33, 1, 'another')];
  await w.at(0);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'exited', programs: [{ name: 'gone', pid: 32 }, { name: 'was', pid: 33 }], exit_status: 'unknown' }]);
  w.rows = BASE;
  await w.at(9000);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'exited', programs: [{ name: 'node', pid: 31 }], exit_status: 'unknown' }]);
});

it('DT9: a command that ended before any look saw what it began is still named with it', async () => {
  const w = rig();
  await w.at(0);
  w.dye.ask('s', ['c1']); // too soon after the last look: none begins
  w.rows = [...BASE, p(31, 1, 'x'), p(32, AGENT, 'server')];
  w.dye.ask('s', []);
  await w.at(5000);
  await w.at(10000);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'started', programs: [{ name: 'server', pid: 32, parent: AGENT, folder: '/w', ports: [], calls: ['c1'] }] }]);
  w.rows = [...BASE, p(32, AGENT, 'server'), p(33, AGENT, 'later')];
  await w.at(20000);
  await w.at(30000);
  assert.strictEqual(w.take()[0].programs[0].calls, undefined); // no command was at work since the look before
});

it('DT10: a session let go and back is told only what changed meanwhile', async () => {
  const w = rig();
  w.rows = [...BASE, p(20, AGENT, 'mcp'), p(21, AGENT, 'other')];
  await w.at(0);
  assert.strictEqual(w.take()[0].programs.length, 2);
  w.dye.drop('s');
  w.rows = [...BASE, p(20, AGENT, 'mcp')];
  await w.at(90000);
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'exited', programs: [{ name: 'other', pid: 21 }], exit_status: 'unknown' }]);
});

it('DT11: how a told program ended is asked for while it runs, and told with its end; not learned, it is not said', async () => {
  const w = rig();
  w.rows = [...BASE, p(20, AGENT, 'a'), p(21, AGENT, 'b'), p(22, AGENT, 'c')];
  await w.at(0);
  assert.deepStrictEqual(w.asked, [20, 21, 22]);
  w.take();
  w.ends.get(20)({ code: 7 });
  w.ends.get(21)({ signal: 'SIGKILL' });
  w.ends.get(22)(null);
  w.rows = BASE;
  await w.at(1000); // an end asks for a look: well before the five seconds an unasked one waits
  assert.deepStrictEqual(w.take(), [{ id: 's', says: 'exited', programs: [{ name: 'a', pid: 20, ended: { code: 7 } }, { name: 'b', pid: 21, ended: { signal: 'SIGKILL' } }, { name: 'c', pid: 22 }], exit_status: 'unknown' }]);
  w.dye.drop('s');
  assert.ok(w.stopped >= 1);
});

it('DT12: a program gone from the listing before the system has said how it ended is waited for, briefly, and no longer', async () => {
  const w = rig({ graceMs: 400 });
  w.rows = [...BASE, p(20, AGENT, 'a'), p(21, AGENT, 'b')];
  await w.at(0);
  w.take();
  w.rows = [...BASE, p(21, AGENT, 'b')];
  setTimeout(() => w.ends.get(20)({ code: 3 }), 50);
  await w.at(6000);
  assert.deepStrictEqual(w.take().map((r) => r.programs), [[{ name: 'a', pid: 20, ended: { code: 3 } }]]);
  w.rows = BASE; // 21's end is never answered
  await w.at(12000);
  assert.deepStrictEqual(w.take().map((r) => r.programs), [[{ name: 'b', pid: 21 }]]);
});

it('DT14: the system is asked how a program ends as soon as it is seen, before its folder and ports are read; the end of one never told asks for no look', async () => {
  const w = rig();
  await w.at(0);
  let first = null;
  w.details = { get: () => { first = first || [...w.asked]; return { folder: '/w', ports: [3000] }; } }; // reading them takes a second on Windows
  w.rows = [...BASE, p(30, AGENT, 'server')];
  w.dye.ask('s', ['c1']);
  await w.at(1000, ['c1']);
  assert.deepStrictEqual([first, w.asked, w.take().length], [[30], [30], 1]);
  w.details = new Map();
  w.rows = [...BASE, p(30, AGENT, 'server'), p(31, AGENT, 'brief')];
  await w.at(9000, ['c1']);
  assert.deepStrictEqual([w.asked, w.lists], [[30, 31], 3]);
  w.ends.get(31)({ code: 0 });
  await w.at(9500, ['c1']);
  assert.strictEqual(w.lists, 3);
});

it('DT15: with as many helpers as it may have, a program is asked about once one is free', async () => {
  const w = rig();
  await w.at(0);
  const rows = [...BASE];
  for (let i = 0; i < 17; i++) {
    rows.push(p(100 + i, AGENT));
    w.rows = [...rows];
    await w.at(10000 * (i + 1), ['c1']);
  }
  assert.deepStrictEqual([w.asked.length, w.asked.includes(116)], [16, false]);
  w.ends.get(100)({ code: 0 });
  w.rows = rows.filter((r) => r.pid !== 100);
  await w.at(200000, ['c1']);
  assert.ok(w.asked.includes(116));
});

runAll('dye');
