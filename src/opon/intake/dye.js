// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/dye.js: Protocol 1.3.0, step 2.5 (the dye): the programs each session's agent started, followed while
 * the session is held (src/opon/watch/programs.js reads them).
 *
 *   createDye({ agentOf, emit, list?, details?, nowMs?, ordered? })
 *     agentOf(id)        the number of the session's own agent process (its pin), or null when it is not known
 *     emit(id, says, detail)   one row for the session's log
 *     .poll(id, calls)   at each of the intake's polls: a look when one is due. `calls`: the ids of the commands and MCP
 *                        tools at work and waited for (not one left running in the background)
 *     .ask(id, calls)    a look soon: a command began or ended, or the turn ended
 *     .restore(id, programs)   after a restart: the programs the record says were still running (programs-read.js)
 *     .drop(id)          the session ended or was let go; what it was told is kept, for its return
 *     .settled()         a promise of every look now under way (the tests' wait)
 *
 * What is told, never a command line and never an environment:
 *   `started`  { programs: [{ name, pid, parent, folder, ports, before?, calls? }], more? }: `before`, there at the first
 *              look, before any command (the agent's own helpers, such as an MCP server); else `calls`, the commands at work
 *              since the look before the one that first saw it. A program is told once it is left running: there at two looks a second or more
 *              apart, the later with no command at work; or as soon as it listens on a port
 *   `tick`     the same, of a program told before that listens on another port since
 *   `exited`   { programs: [{ name, pid, ended? }], more?, exit_status: unknown }: told before, and gone; `ended`, how, where
 *              the system said ({ code } or { signal }; src/opon/watch/endings.js)
 *   `tick`     { programs: [], unread }, once a session: they could not be listed, and why (`no_agent`: the agent's own
 *              process is not known). Never a gap: neither witness missed anything by it
 *
 * A look runs off the intake's thread's time (the system's own tools, waited for), one at a time a session. While nothing
 * asks for one, the next waits twenty times what the last took, and never less than 1 s with a command at work or 5 s
 * without: at most a twentieth of the time on any system. One asked for waits five times that.
 */

const { listPrograms, familyOf, detailsOf } = require('../watch/programs');
const { watchEndings } = require('../watch/endings');

const MOST = 50; // programs named in one row
const SETTLE_MS = 1000;
const HELPERS = 16; // helpers asking how programs ended, at once: past it, one is asked about when a helper is free

function createDye({ agentOf, emit, list = listPrograms, details = detailsOf, endings = watchEndings, nowMs = () => Number(process.hrtime.bigint() / 1000000n), ordered = process.platform === 'win32', graceMs = 1000 }) {
  const sessions = new Map();
  const away = new Map(); // a session let go -> the programs it was told of, for its return
  const looks = new Set();
  let helpers = 0;
  /** How each of these ends, asked of the system while they run (endings.js); an end asks for a look, which tells it. */
  function askEnds(id, d, xs) {
    if (!xs.length || helpers >= HELPERS) return; // asked at a later look, once a helper is free
    const by = new Map(xs.map((x) => [x.pid, x]));
    for (const x of xs) Object.assign(x, { asked: true, answer: new Promise((resolve) => (x.answered = resolve)) });
    helpers++;
    let open = true;
    const done = () => {
      if (open) helpers--;
      open = false;
    };
    const w = endings([...by.keys()], (pid, how) => {
      const x = by.get(pid);
      by.delete(pid);
      if (!by.size) done();
      if (!x) return;
      x.how = how;
      x.answered();
      if (!x.told) return; // a command's own short program: nobody waits for its end
      if (!how) return;
      d.asked = true;
    });
    d.stops.push(() => {
      done();
      w.stop();
    });
  }
  const of = (id) => {
    if (!sessions.has(id)) {
      const kept = away.get(id) || null;
      away.delete(id);
      sessions.set(id, { known: new Map(), live: new Map(), kept, first: true, busy: false, asked: false, last: null, cost: 0, calls: [], since: new Set(), ran: kept !== null, named: false, stops: [] });
    }
    return sessions.get(id);
  };
  const unread = (id, d, why) => {
    if (d.named) return;
    d.named = true;
    emit(id, 'tick', { programs: [], unread: why });
  };
  const row = (id, says, programs) => {
    if (programs.length) emit(id, says, { programs: programs.slice(0, MOST), ...(programs.length > MOST ? { more: programs.length - MOST } : {}), ...(says === 'exited' ? { exit_status: 'unknown' } : {}) });
  };
  const shown = (x) => ({ name: x.name, pid: x.pid, parent: x.parent, folder: x.folder, ports: x.ports, ...(x.before ? { before: true } : x.calls.length ? { calls: x.calls } : {}) });

  async function look(id, d, agent) {
    const began = nowMs();
    const since = d.since;
    d.since = new Set(d.calls);
    const got = await list();
    // Each command at work at any time since the last look, one that began while the listing was made included (on Windows
    // it takes a second): any of them may have begun what is new.
    const during = [...new Set([...since, ...d.since])];
    if (sessions.get(id) !== d) return;
    if (!got.rows) {
      d.first = false; // what is there when it answers again is not known to have been there before
      return unread(id, d, got.why);
    }
    // After a restart: the record's own, by number and name, so one whose parent has ended is still known.
    const kept = d.kept || [];
    d.kept = null;
    const lost = [];
    for (const k of kept) {
      const r = got.rows.find((x) => x.pid === k.pid && x.name === k.name);
      if (!r) {
        lost.push({ name: k.name, pid: k.pid });
        continue;
      }
      d.known.set(`${r.pid} ${r.start}`, { pid: r.pid, group: r.group === r.pid ? r.group : null });
      d.live.set(`${r.pid} ${r.start}`, { name: r.name, pid: r.pid, parent: r.ppid, folder: k.folder || null, ports: k.ports || null, calls: k.calls || [], before: k.before === true, seen: began, told: true });
    }
    const rows = familyOf(got.rows, agent, d.known, { ordered });
    const there = new Map(rows.map((r) => [`${r.pid} ${r.start}`, r]));
    // The listing can show one gone a moment before the system's word on how it ended has come: waited for, briefly.
    const due = [...d.live].filter(([k, x]) => !there.has(k) && x.told && x.answer).map(([, x]) => x.answer);
    if (due.length) {
      let timer;
      await Promise.race([Promise.all(due), new Promise((resolve) => (timer = setTimeout(resolve, graceMs)))]);
      clearTimeout(timer);
      if (sessions.get(id) !== d) return;
    }
    for (const [k, x] of [...d.live]) {
      if (there.has(k)) continue;
      d.live.delete(k);
      if (x.told) lost.push({ name: x.name, pid: x.pid, ...(x.how ? { ended: x.how } : {}) });
    }
    for (const k of [...d.known.keys()]) if (!there.has(k) && ![...there.values()].some((r) => r.group !== null && r.group === d.known.get(k).group)) d.known.delete(k);
    for (const [k, r] of there) {
      const x = d.live.get(k);
      if (x) x.parent = r.ppid;
      else d.live.set(k, { name: r.name, pid: r.pid, parent: r.ppid, folder: null, ports: null, calls: during, before: d.first && !d.ran, seen: began, told: false });
    }
    d.first = false;
    row(id, 'exited', lost);
    if (d.live.size) {
      // Before their folders and ports are read, which takes a second on Windows: one that ends meanwhile is known too.
      askEnds(id, d, [...d.live.values()].filter((x) => !x.asked));
      const read = await details([...d.live.values()].map((x) => x.pid));
      if (sessions.get(id) !== d) return;
      const started = [];
      const more = [];
      for (const x of d.live.values()) {
        const now = read.get(x.pid) || { folder: null, ports: null };
        const opened = (now.ports || []).some((n) => !(x.ports || []).includes(n));
        const restored = x.told && x.ports === null;
        if (now.folder) x.folder = now.folder;
        if (now.ports) x.ports = now.ports;
        if (x.told) {
          if (opened && !restored) more.push(shown(x));
        } else if (x.before || opened || (!d.calls.length && began - x.seen >= SETTLE_MS)) {
          x.told = true;
          started.push(shown(x));
        }
      }
      row(id, 'started', started);
      row(id, 'tick', more);
    }
    d.last = nowMs();
    d.cost = d.last - began;
  }

  function poll(id, calls) {
    const d = of(id);
    d.calls = [...calls];
    for (const c of calls) d.since.add(c);
    if (calls.length) d.ran = true;
    if (d.busy) return;
    const wait = d.asked ? Math.max(100, 5 * d.cost) : Math.max(calls.length ? 1000 : 5000, 20 * d.cost);
    if (d.last !== null && nowMs() - d.last < wait) return;
    const agent = agentOf(id);
    if (agent === null) {
      if (d.ran) unread(id, d, 'no_agent');
      return;
    }
    d.busy = true;
    d.asked = false;
    const p = look(id, d, agent)
      .catch(() => unread(id, d, 'failed'))
      .then(() => {
        d.busy = false;
        if (d.last === null || nowMs() > d.last) d.last = nowMs();
        looks.delete(p);
      });
    looks.add(p);
  }

  function ask(id, calls) {
    const d = of(id);
    d.asked = true;
    poll(id, calls);
  }
  const restore = (id, programs) => {
    of(id).kept = programs;
    of(id).ran = true;
  };
  const drop = (id) => {
    const d = sessions.get(id);
    if (!d) return;
    sessions.delete(id);
    for (const stop of d.stops) stop();
    const told = d.kept || [...d.live.values()].filter((x) => x.told);
    if (told.length) away.set(id, told);
    while (away.size > 256) away.delete(away.keys().next().value);
  };
  const settled = () => Promise.all([...looks]);

  return { poll, ask, restore, drop, settled };
}

module.exports = { createDye, MOST };
