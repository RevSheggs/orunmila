// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/corroborate/handshake.js: Protocol 1.3.0, step 2.6, the fingerprint handshake (D2a, approved by O 2026-12-16,
 * LD513). Plain code: no clock, no file.
 *
 * The hook fingerprints a file as the agent's own tool left it. Whatever is found in that file afterwards, in the same
 * window, must be a content one of the agent's writes left, or have been made by work of the agent's own that was going
 * on. Anything else is another program's change, which the record would otherwise credit to the agent's write, as the two
 * fall in one record.
 *
 *   A state is a fingerprint, 'absent' (no file there), or null: not known, and never compared.
 *
 *   differs({ writes, reads, atWork, commandsAt, othersBetween }) -> null when all of it is the agent's, else
 *       { ref, wrote, found, marks, who, commands, others }
 *     writes  the agent's writes of the file: { ref: the call, seq, at, start (null: not recorded), before, after }
 *     reads   what was found in it: { seq, at, by, state, who: 'sentinel', 'process' or 'hook', since, call }: `at` when it was
 *             seen to change, `by` when the reading was in the log (the Sentinel reads a file a moment after the event that
 *             tells of it); `since` true for a reading that does not say when the change was made (the settling fingerprint,
 *             the agent's own read), so it covers all the time since the write; `call` the call whose look it is
 *     atWork(from, to, except)    a tool call of the agent's that may write was at work on the file at any time between the two
 *                                 (each end included), other than those in `except`: the write's own, and the look's
 *     commandsAt(from, to, by)    { during, beside }: the agent's commands and MCP tools that ran at any time between `from` and
 *                                 `to`, and those beside it, which may have made the change and may not: just ended, begun
 *                                 before `by`, left running in the background, or begun at a time not recorded
 *     othersBetween(from, to)     the other sessions active then
 *     The hook's own look before each later write is a reading too: with the agent's own reads, the one witness a file
 *     outside every watched folder has. The answer names the last reading that differs and the write before it; `marks`
 *     holds that write's mark and each differing reading's, in the record's order; `commands` and `others` are what else was
 *     active, so the reader can weigh them. A command that ran as the change was made accounts for it by itself, as station
 *     5 credits it, but not while another session was active too; one beside it accounts for nothing (a dev server left
 *     running would hide every later change) and is named.
 *
 *   runsUnseen(mark) -> whether the mark's call may change files that no mark of its own names: a command, an MCP tool, a
 *             Monitor. Any other tool either names the file it writes or changes none
 *
 *   mayWrite(mark)   -> false for a mark of a call that only reads its file
 *
 *   matchOf(witness_status) -> true when the Sentinel read, before or after some change, the content the agent's last write
 *             left; false when it read the file and never that content; null when there is nothing to compare
 */

const { getAdapter } = require('../../capture/agents');

const known = (s) => typeof s === 'string';
const CHANGES = new Set(['created', 'modified', 'deleted']);
const early = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.seq - b.seq);

const toolOf = (m) => (m.detail && typeof m.detail === 'object' && typeof m.detail.tool === 'string' ? m.detail.tool : null);
const runsUnseen = (m) => Boolean(m.target) && (m.target.kind === 'command' || /^(?:mcp__|Monitor$)/i.test(toolOf(m) || ''));
function mayWrite(m) {
  const agent = getAdapter(m.agent);
  return m.says !== 'read' && !(agent && toolOf(m) !== null && agent.classifyTool(toolOf(m)) === 'read');
}

function differs({ writes, reads, atWork, commandsAt, othersBetween }) {
  const own = [...writes].sort(early);
  const left = new Set(own.map((w) => w.after).filter(known));
  const looks = own.filter((w) => w.start !== null).map((w) => ({ seq: w.seq, at: w.start, by: w.start, state: w.before, who: 'hook', since: true, call: w.ref }));
  let last = null;
  const marks = [];
  const who = new Set();
  for (const r of [...reads, ...looks].sort(early)) {
    if (!known(r.state) || left.has(r.state)) continue;
    const w = own.filter((x) => x.at <= r.at && x.ref !== r.call).pop(); // none: a change before the agent's write, or its own look
    if (!w || !known(w.after)) continue;
    const from = r.since ? w.at : r.at;
    if (atWork(from, r.by, [w.ref, r.call])) continue;
    const { during, beside } = commandsAt(from, r.at, r.by);
    const others = othersBetween(from, r.at);
    if (during.length && !others.length) continue; // the agent's own command made it
    last = { ref: w.ref, wrote: w.after, found: r.state, commands: [...during, ...beside], others, write: w.seq };
    marks.push(r.seq);
    who.add(r.who);
  }
  if (!last) return null;
  const { write, ...rest } = last;
  return { ...rest, marks: [...new Set([write, ...marks])].sort((a, b) => a - b), who: [...who] };
}

function matchOf(ws) {
  const [g, s] = [ws.glove || {}, ws.sentinel || {}];
  const states = (w) => (w.slots || []).map((x, i) => ({ says: (w.says || [])[i], before: x.fingerprint_before, after: (w.says || [])[i] === 'deleted' ? 'absent' : x.fingerprint })).filter((x) => CHANGES.has(x.says));
  const wrote = states(g).filter((x) => known(x.after)).pop();
  const seen = states(s).filter((x) => known(x.after));
  if (!wrote || !seen.length) return null;
  return seen.some((x) => x.after === wrote.after || x.before === wrote.after);
}

module.exports = { differs, matchOf, runsUnseen, mayWrite };
