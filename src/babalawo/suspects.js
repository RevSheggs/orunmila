// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/babalawo/suspects.js: Protocol 1.3.0, step 2.7: the changes no agent call explains, read for what they may have
 * done to the agent (R29) and for who may have made them (the report's groups). Plain code over the records: no clock,
 * no file.
 *
 *   steeredBy(odus, header) -> Map(odu_id -> { altered, reads: [seq], commands: [seq] })
 *     each file something other than the agent's calls changed, which the agent then read: `reads`, its Read marks after
 *     the change; `commands`, the first marks of commands begun after it whose own words print or run the file (inferred:
 *     a program can read a file its command never names, and that is not seen here). `altered` true when the agent had
 *     written the file first and it was then found changed (a fingerprint_mismatch with no command of its own beside it).
 *     Left out: a change undone, one the agent's own work was beside and might have made, one with no record of when
 *   likelyWriter(path) -> who usually writes a file of that name, in words, or null. A name is a habit, not proof: the
 *     change stays a finding. A file that sets up or steers an agent (its settings, commands, skills, an editor's tasks)
 *     is never given one
 *   groupsOf(items, marks, root) -> [{ items, programs, likely, seconds }]: unexplained changes, one group each, by
 *     the strongest thing they share: the programs the agent left running in that folder then (step 2.5's rows), else a
 *     likely writer, else the same top folder with no more than ten seconds between one change and the next.
 *     `items` are { o, ... } in the order given
 */

const path = require('path');
const { programsOf } = require('../opon/watch/programs-read');

const CHANGES = new Set(['created', 'modified', 'deleted', 'renamed']);
const posix = (p) => String(p).replace(/\\/g, '/');
const SHOWS = new Set(['cat', 'bat', 'less', 'more', 'head', 'tail', 'sed', 'awk', 'nl', 'tac', 'jq', 'strings', 'grep', 'egrep', 'rg', 'diff', 'type', 'gc', 'get-content']);
const RUNS = new Set(['.', 'source', 'sh', 'bash', 'zsh', 'dash', 'fish', 'pwsh', 'powershell', 'cmd', 'node', 'deno', 'bun', 'tsx', 'ts-node', 'python', 'python3', 'py', 'ruby', 'perl', 'php']);

/** The files a command's own words print or run, as written, less a leading ./ and any quotes. */
function shownIn(text) {
  const out = [];
  for (const segment of String(text).split(/[;|&()\n]+/)) {
    const words = segment.replace(/\d*>>?\s*\S+/g, ' ').trim().split(/\s+/).map((w) => w.replace(/^['"`]+|['"`]+$/g, '')).filter(Boolean);
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
    if (!words.length) continue;
    const program = path.posix.basename(posix(words[0])).toLowerCase().replace(/\.exe$/, '');
    if (SHOWS.has(program) || RUNS.has(program) || words[0] === '.') out.push(...words.slice(1));
    else out.push(words[0]);
  }
  return out.map((w) => posix(w).replace(/^(?:\.\/)+/, ''));
}

function steeredBy(odus, header) {
  const root = posix((header && header.project_root) || '').replace(/(.)\/+$/, '$1');
  const folds = Boolean(header && header.config && header.config.case_insensitive === true);
  const fold = (p) => (folds ? p.toLowerCase() : p);
  const readsOf = new Map(); // path -> the seqs of its Read marks
  const commands = []; // { seq, files }
  for (const o of odus) {
    const t = o.target;
    if (!t) continue;
    const g = (o.witness_status && o.witness_status.glove) || {};
    if (t.kind === 'file') (g.says || []).forEach((v, i) => v === 'read' && readsOf.set(t.path, [...(readsOf.get(t.path) || []), g.mark_seqs[i]]));
    if (t.kind === 'command' && typeof t.text === 'string') commands.push({ seq: o.window.first_seq, files: new Set(shownIn(t.text).map(fold)) });
  }
  const out = new Map();
  for (const o of odus) {
    const t = o.target;
    if (o.state !== 'sealed' || !t || t.kind !== 'file' || !CHANGES.has(o.action) || !o.net_change) continue;
    let from = null; // the mark that shows the change; a read must come after it, or be it
    let altered = false;
    const s = (o.witness_status && o.witness_status.sentinel) || {};
    if (o.attribution === 'unexplained') {
      if (o.net_change.changed === false || (o.not_credited || []).some((x) => x.seen === 'inside' || x.seen === 'while_running')) continue;
      if (s.status === 'saw') from = s.mark_seqs[0] + 1;
    } else {
      const c = (o.conflicts || []).find((x) => x.kind === 'fingerprint_mismatch' && !x.commands);
      if (c && c.marks.length > 1) [from, altered] = [c.marks[1], true];
    }
    if (from === null) continue;
    const names = [fold(posix(t.path)), ...(t.outside ? [] : [fold(`${root}/${posix(t.path)}`)])];
    const reads = (readsOf.get(t.path) || []).filter((n) => n >= from);
    const ran = commands.filter((c) => c.seq >= from && names.some((n) => c.files.has(n))).map((c) => c.seq);
    if (reads.length || ran.length) out.set(o.odu_id, { altered, reads, commands: ran });
  }
  return out;
}

const LIKELY = [
  ["the operating system's own file", /(?:^|\/)(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i],
  ["an editor's own file", /(?:^|\/)(?:\.idea\/workspace\.xml|\.[^/]+\.sw[a-p]|\.#[^/]+|\.~lock\.[^/]+#)$/],
  ["a build tool's own file", /(?:^|\/)(?:[^/]+\.tsbuildinfo|\.eslintcache|\.stylelintcache|__pycache__\/[^/]+\.pyc)$/],
  ["Claude Code's own file", /(?:^|\/)\.claude\/scheduled_tasks\.lock$/],
];
function likelyWriter(p) {
  const hit = LIKELY.find(([, re]) => re.test(posix(p)));
  return hit ? hit[0] : null;
}

const NEAR = 10n * 1000000000n;
function groupsOf(items, marks, root) {
  const at = new Map((marks || []).map((m) => [m.seq, m]));
  const base = posix(root || '').replace(/(.)\/+$/, '$1');
  const begun = new Map();
  for (const m of marks || []) if (m.source === 'hook' && m.says === 'started' && m.cause_hint && !begun.has(m.cause_hint)) begun.set(m.cause_hint, BigInt(m.mono_ns));
  const programs = programsOf(marks)
    .programs.filter((x) => x.folder)
    .map((x) => ({ ...x, from: x.calls.map((c) => begun.get(c)).filter((v) => v !== undefined).reduce((a, b) => (b < a ? b : a), BigInt(x.told)), to: x.gone === null ? null : BigInt(x.gone), in: posix(x.folder).replace(/(.)\/+$/, '$1') }));
  const groups = [];
  for (const it of items) {
    const p = posix(it.o.target.path);
    const abs = it.o.target.outside ? p : `${base}/${p}`;
    const seen = (((it.o.witness_status || {}).sentinel || {}).mark_seqs || []).map((n) => at.get(n)).filter(Boolean).map((m) => BigInt(m.mono_ns));
    const first = seen.length ? seen[0] : null;
    const last = seen.length ? seen[seen.length - 1] : null;
    const near = first === null ? [] : programs.filter((x) => x.from <= first && (x.to === null || first <= x.to) && abs.toLowerCase().startsWith(`${x.in}/`.toLowerCase()));
    const likely = near.length ? null : likelyWriter(p);
    const key = near.length ? `program:${near.map((x) => `${x.pid}@${x.told}`).join(',')}` : likely ? `likely:${likely}` : first === null ? `none:${it.o.odu_id}` : `folder:${it.o.target.outside ? path.posix.dirname(p) : p.includes('/') ? p.split('/')[0] : ''}`;
    const timed = !near.length && !likely;
    const g = groups.find((x) => x.key === key && (!timed || (first - x.last <= NEAR && x.first - last <= NEAR)));
    if (g) {
      g.items.push(it);
      if (first !== null && (g.first === null || first < g.first)) g.first = first;
      if (last !== null && (g.last === null || last > g.last)) g.last = last;
    } else groups.push({ key, items: [it], programs: near, likely, first, last });
  }
  return groups.map((g) => ({ items: g.items, programs: g.programs.map((x) => ({ name: x.name, pid: x.pid })), likely: g.likely, seconds: g.first === null ? null : Math.ceil(Number(g.last - g.first) / 1e9) }));
}

module.exports = { steeredBy, likelyWriter, groupsOf, shownIn };
