// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/programs-read.js: Protocol 1.3.0, step 2.5 (the dye): the rows of the programs the agent started, read
 * back from a session's marks (src/opon/intake/dye.js writes them). Plain code over the marks.
 *
 *   isProgramsRow(m)   whether a mark is one of those rows. Told by Orunmila's own name on it, `programs`: a program of the
 *                      user's is only ever a name inside a row's list
 *   programsOf(marks) -> { programs: [{ name, pid, parent, folder, ports, before, calls, ended, how }], more, unread }: each
 *                      program told of, in order, `ended` true when a later row says it is gone, `how` { code } or { signal } where it says; `more`, how many the rows
 *                      did not name; `told` and `gone` the times of those rows; `unread`, why they could not be listed, or null
 *   programsWords(of, commandText) -> the report's sentence, or null when there is nothing to say
 */

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isProgramsRow = (m) => Boolean(m) && m.source === 'process' && isObject(m.target) && m.target.kind === 'process' && m.target.name === 'programs';
const NAMED = 6;
const UNREAD = { no_tool: 'this system has no tool Orunmila reads them with', timed_out: 'the listing timed out', failed: 'the listing failed', no_agent: 'which process the agent is was not known' };

function programsOf(marks) {
  const programs = [];
  const running = new Map(); // process number -> the last program told of under it and not gone
  let more = 0;
  let unread = null;
  for (const m of marks || []) {
    if (!isProgramsRow(m) || !isObject(m.detail)) continue;
    if (typeof m.detail.unread === 'string') unread = m.detail.unread;
    if (m.says === 'started' && Number.isInteger(m.detail.more)) more += m.detail.more;
    for (const x of Array.isArray(m.detail.programs) ? m.detail.programs : []) {
      const was = running.get(x.pid);
      if (m.says === 'exited') {
        if (was) [was.ended, was.gone] = [true, m.mono_ns];
        if (was && isObject(x.ended)) was.how = x.ended;
        running.delete(x.pid);
      } else if (m.says === 'tick' && was) was.ports = x.ports;
      else {
        const one = { name: x.name, pid: x.pid, parent: x.parent, folder: x.folder, ports: x.ports, before: x.before === true, calls: x.calls || [], ended: false, told: m.mono_ns, gone: null };
        programs.push(one);
        running.set(x.pid, one);
      }
    }
  }
  return { programs, more, unread };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const endWords = (how) => (!how ? 'since ended (how is not known)' : how.signal ? `since stopped by a signal (${how.signal}), sent by whom is not known` : how.code === 0 ? 'since ended normally (code 0)' : `since ended with code ${how.code}`);
function programsWords(of, commandText) {
  const parts = [];
  const left = of.programs.filter((x) => !x.before);
  const ports = (x) => (x.ports && x.ports.length ? `, listening on port ${x.ports.join(', ')}` : '');
  const each = (x) => {
    const begun = [...new Set(x.calls.map(commandText).filter(Boolean))].map((t) => `\`${t}\``);
    return `${x.name} (process ${x.pid})${x.folder ? ` in ${x.folder}` : ''}${begun.length ? `, begun while ${begun.slice(0, 2).join(' or ')}${begun.length > 2 ? ` or ${begun.length - 2} more` : ''} ran` : ''}${ports(x)}, ${x.ended ? endWords(x.how) : 'not seen to end'}`;
  };
  const list = (xs) => `${xs.slice(0, NAMED).map(each).join('; ')}${xs.length > NAMED ? `; and ${xs.length - NAMED} more` : ''}`;
  if (left.length) parts.push(`The agent left ${plural(left.length + of.more, 'program', 'programs')} running after the command that began ${left.length + of.more === 1 ? 'it' : 'them'}: ${list(left)}.`);
  if (of.unread) parts.push(`The programs the agent started could not all be listed (${UNREAD[of.unread] || of.unread}), so one it left running may not be named.`);
  return parts.length ? parts.join(' ') : null;
}

module.exports = { isProgramsRow, programsOf, programsWords };
