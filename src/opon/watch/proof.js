// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/proof.js — W1 (fix round 3, 2026-12-02): whether a session's own log proves the Sentinel was
 * watching. The intake writes the Sentinel's watch rows (src/opon/intake/router.js): `started` when it begins watching
 * a folder for the session, a `tick` heartbeat every `beat_ms`, `exited` when it stops; each names the folder
 * (`detail.root`) and how many folders the watch holds (`detail.watchers`). Plain code over the marks (no clock, no
 * file system), so every page and the report read one answer.
 *
 *   watchProof({ header, marks }) -> {
 *     rows             how many watch rows the log holds
 *     roots            [{ root, watched_as, spans, beats }], one per folder the rows name, in the order first seen
 *     proven           true when a row shows the project folder watched and every agent edit inside the project
 *                      (a Glove file change, not in a folder the Sentinel skips by design) and every command the agent
 *                      ran (W-D11; on the intake route too since 1.4e) fell in a watched time
 *     why              null, 'no_rows' (no row for the project folder), 'held_nothing' (every row for it says the watch
 *                      held no folder: one too broad to watch, or past the watch budget; 1.2.1 sweep; or, with no edit
 *                      or command outside a watched time, a row that opens watched time says so: down from then, S1) or
 *                      'edits_outside_watch' (edits or commands), or 'unheld' (UH, 1.3.0): the watch did not hold a folder of
 *                      the project for a time (`unheld`: [{ root, folders, more, since, until }], absent when there is none)
 *     unproven_edits   the paths of those edits at a time no row shows watched, in order
 *     unproven_commands  the first word of each such command, in order
 *     sentence         one plain sentence for the report and the pages
 *     W3: skipped      { folder: changes } in the folders the Sentinel skips by design, this session's (its project
 *                      rows' last count less its first)
 *         git          { from, to, refs }: what .git's HEAD named at the session's first and last row, and the refs that
 *                      changed meanwhile; null when the rows name none
 *         skipped_edits  the agent's edits inside the project in a folder the Sentinel skips by design
 *         skipped_sentence  one sentence for them, or null when nothing there changed
 *     1.3.0: slept_ms  how long the project's rows say the computer slept, with
 *         slept_sentence   one sentence for it; neither when no row says so
 *     W2: outside      [{ folder, how: 'edited' | 'named', watched: 'followed' | 'memory' | 'extra' | null }]: each
 *                      folder outside the project the agent wrote in (a Glove edit there), or a command's text names
 *                      as a write target (a redirect, tee, touch, mkdir, or cp or mv's last word), in order
 *         outside_sentence  one sentence for them, or null when there is none
 *     CU: claims_unread  the turns whose claims were never read, with claims_unread_sentence; absent when there is none.
 *                      It is no part of `proven`: unprovenWhy lowers clean on it
 *     2.1: worked_in   (given `worked`) each folder the agent worked in (src/opon/watch/worked-in.js), `watched` by
 *                      these rows, on wall time, at each time the agent ran a command or wrote there (a folder with
 *                      neither: at each time counted there); null when the walk did not run
 *         worked_checked  (given `worked`) true when the walk ran and met a folder; false when it did not: no event of
 *                      the session (`worked_not_checked` 'no_events'), events naming no folder ('no_folder'), or
 *                      ORUNMILA_WORKED_IN=0 ('switched_off'), with
 *                      `worked_not_checked_sentence` (S2, Fable's check of 2.1); the verdict rule is unchanged by it
 *         worked_unwatched  the folders with a command or a write no watch covered then; unprovenWhy lowers clean on it
 *         worked_unwatched_sentence  one sentence for them, or null
 *   }
 *
 * S1b (found after the 1.2.1 final review): `span` ({ from, to }, ns), the session's first and last event, given on the
 * watch route, where the rows are the event log's from any time: there a row that held nothing counts toward "down for
 * part of the session" only when the time it opens meets the session's, never one from days before.
 *
 * A time is watched when it falls between two rows of one watch no more than twice its heartbeat interval plus 5 s
 * apart, the earlier row saying the watch held at least one folder; or after a watch's last row with no end row yet,
 * within that same allowance. A watch's end row closes it. The time a row says the computer slept since the row before
 * it (`slept_ms`) is taken out of the time between them, where the clock it is read on counted it.
 */

const { isIgnored } = require('../../capture/fs-sentinel/ignore');
const { sleptWords } = require('../../capture/sleep-meter');
const { workedIn, workedUnwatched, workedInOn } = require('./worked-in');
const { readUnheld } = require('./unheld');

/** Slice 2.1: the words every surface gives `worked_unwatched` (the report's top line, verdictLine, the trailer). */
const WORKED_UNWATCHED_WORDS = 'the agent worked in a folder no watch covered';

/** S2 (Fable's check of 2.1): the sentence for a walk asked for that did not run, by why (`worked_not_checked`). */
const WORKED_NOT_CHECKED = {
  no_events: 'Where the agent worked: not checked: the event log holds no event of this session, and the check reads the folders the agent worked in from there, so a folder no watch covered would not show here.',
  switched_off: 'Where the agent worked: not checked: ORUNMILA_WORKED_IN=0 turned the check off, so a folder the agent worked in that no watch covered would not show here.',
  // S2 of the fix round's check: events, but none naming a folder, is a walk that could find nothing.
  no_folder: "Where the agent worked: not checked: no event of this session names a folder the agent worked in (a recorded working folder, or a command's change of folder), so a folder no watch covered would not show here.",
};

/** CU (1.3.0): the words every surface gives `claims_unread`. */
const CLAIMS_UNREAD_WORDS = 'what the agent said as a turn ended was never read';

const NS_PER_MS = 1000000n;
const SLACK_MS = 5000;
const CHANGES = new Set(['created', 'modified', 'deleted']);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isRow = (m) => m && m.source === 'process' && isObject(m.target) && m.target.kind === 'process' && m.target.name === 'sentinel' && isObject(m.detail) && typeof m.detail.root === 'string';
const posix = (p) => String(p).replace(/\\/g, '/');

/** The watches the rows describe, per folder. */
function spansOf(marks) {
  const roots = new Map();
  let rows = 0;
  for (const m of marks) {
    if (!isRow(m)) continue;
    rows++;
    const d = m.detail;
    const t = BigInt(m.mono_ns);
    if (!roots.has(d.root)) roots.set(d.root, { root: d.root, watched_as: null, spans: [], beats: 0, first: null, last: null });
    const r = roots.get(d.root);
    r.first = r.first || d;
    r.last = d;
    const open = r.spans.length && !r.spans[r.spans.length - 1].ended ? r.spans[r.spans.length - 1] : null;
    if (m.says === 'started' || !open) {
      if (open) open.ended = true; // a new start ends the one before it
      // Step 2.3 (D-2.3b): a command stain's rows open and close one listing, read whole (no heartbeat runs between them).
      r.spans.push({ beatNs: BigInt(Number.isInteger(d.beat_ms) && d.beat_ms > 0 ? d.beat_ms : 60000) * NS_PER_MS, points: [], ended: false, stain: m.says === 'started' && d.watched_as === 'command' });
      if (m.says === 'started' && r.watched_as === null && typeof d.watched_as === 'string') r.watched_as = d.watched_as;
    }
    const span = r.spans[r.spans.length - 1];
    const slept = Number.isInteger(d.slept_ms) && d.slept_ms > 0 ? d.slept_ms : 0;
    span.points.push({ at: t, holds: !(Number.isInteger(d.watchers) && d.watchers === 0), slept, sleptNs: d.slept_on_clock === true ? BigInt(slept) * NS_PER_MS : 0n });
    if (m.says === 'tick') r.beats++;
    if (m.says === 'exited') span.ended = true;
  }
  return { rows, roots };
}

/** Whether time `t` falls in a watched time of one of `spans`. */
function watchedAt(spans, t) {
  const slack = BigInt(SLACK_MS) * NS_PER_MS;
  for (const s of spans) {
    const allow = 2n * s.beatNs + slack;
    const p = s.points;
    // Step 2.3: a command stain covers its command from its start row to its end row, whatever the time between, when it
    // ended holding its listing (a listing past the budget at the end holds nothing); the slack is the hook's time beside
    // the intake's.
    if (s.stain) {
      if (s.ended && p.length >= 2 && p.every((x) => x.holds) && t >= p[0].at - slack && t <= p[p.length - 1].at + slack) return true;
      continue;
    }
    if (!p.length || t < p[0].at) continue;
    for (let i = 0; i < p.length; i++) {
      const next = p[i + 1];
      if (next && t > next.at) continue;
      if (!p[i].holds) break;
      if (next) {
        if (next.at - p[i].at - next.sleptNs <= allow) return true;
        break;
      }
      if (!s.ended && t - p[i].at <= allow) return true;
      if (s.ended && t === p[i].at) return true;
      break;
    }
  }
  return false;
}

/** UH (1.3.0): what the watch of each folder did not hold, and when (unheld.js), in order; `from` and `to` its wall times in ns. */
const unheldOf = (marks) =>
  (marks || []).map(readUnheld).filter(Boolean).map((u) => ({ ...u, from: BigInt(u.sinceMs) * NS_PER_MS, to: u.untilMs === null ? null : BigInt(u.untilMs) * NS_PER_MS }));

/**
 * Slice 2.1: whether a folder was watched at a wall-clock time (an ISO `ts` from the event log), from the same watch rows
 * and the same allowance, read on each row's `observed_at`: the intake's `mono_ns` is time since boot
 * (src/opon/intake/mono.js), not wall time, so it cannot be set against the event log's times. A root covers itself and
 * every folder in it, except a `followed` root, which covers only itself (as outsideOf reads it). `real` resolves a root
 * as the event log's folders were resolved (Windows 8.3 short names: from-events.js realNative). Answers true or false,
 * or null when `ts` is not a time. A folder the watch did not hold then (UH), or one in it, was not. A sleep stops the
 * heartbeats but not wall time, so what the rows say the computer slept is always taken out here.
 */
function wallWatch(marks, { caseFolds = false, real = (p) => p } = {}) {
  const wall = [];
  for (const m of marks || []) {
    if (!isRow(m)) continue;
    const ms = Date.parse(m.observed_at);
    if (Number.isFinite(ms)) wall.push({ ...m, mono_ns: String(BigInt(Math.trunc(ms)) * NS_PER_MS), detail: { ...m.detail, slept_on_clock: true } });
  }
  const resolve = (p) => {
    try {
      return real(p);
    } catch {
      return p;
    }
  };
  const key = (p) => {
    const s = posix(p).replace(/(.)\/+$/, '$1');
    return caseFolds ? s.toLowerCase() : s;
  };
  const roots = [...spansOf(wall).roots.values()].map((r) => ({ at: key(resolve(r.root)), whole: r.watched_as !== 'followed', spans: r.spans }));
  const unheld = unheldOf(marks).map((u) => ({ ...u, all: u.more > 0, at: key(resolve(u.root)), folders: u.folders.map((f) => key(resolve(f === '.' ? u.root : `${u.root}/${f}`))) }));
  const under = (f, dir) => f === dir || f.startsWith(dir.endsWith('/') ? dir : dir + '/');
  const missed = (f, t) => unheld.some((u) => t >= u.from && (u.to === null || t <= u.to) && (u.folders.some((d) => under(f, d)) || (u.all && under(f, u.at))));
  return (folder, ts) => {
    const ms = Date.parse(ts);
    if (typeof folder !== 'string' || !Number.isFinite(ms)) return null;
    const t = BigInt(Math.trunc(ms)) * NS_PER_MS;
    const f = key(folder);
    return !missed(f, t) && roots.some((r) => (f === r.at || (r.whole && f.startsWith(r.at.endsWith('/') ? r.at : r.at + '/'))) && watchedAt(r.spans, t));
  };
}

/**
 * CU (1.3.0): the turns that ended and whose claims were never read, in order: no claim came with the end, or an empty
 * one that says it is unconfirmed (src/reconcile/matcher.js claimsNotRead's rule, over the marks). An interrupted turn
 * made no final claim, so it is not one of them.
 */
function claimsUnread(marks) {
  const read = new Set();
  const ended = new Set();
  for (const m of marks) {
    if (!m || typeof m.turn !== 'string' || !m.turn) continue;
    const d = isObject(m.detail) ? m.detail : {};
    if (m.source === 'agent_claim' && m.says === 'claimed') {
      if (d.claim_unconfirmed !== true || String(d.text || '').trim()) read.add(m.turn);
    } else if (m.source === 'hook' && m.says === 'ended' && isObject(m.target) && m.target.kind === 'turn') {
      if (d.ended_by === 'interrupt') read.add(m.turn);
      else ended.add(m.turn);
    }
  }
  return [...ended].filter((t) => !read.has(t));
}

/**
 * CU's sentence. A turn whose claim the hooks kept, and only the intake never got, says so (1.3.0, found on the demo's own
 * page): the page checks the claims the hooks kept, so "no claim was checked" beside them was false.
 */
function unreadWords(unread, events, list) {
  const held = new Set(events.filter((e) => e && e.type === 'turn_claim' && String(e.text || '').trim()).map((e) => e.turn_id));
  const said = (turns, words) => (turns.length ? [`What the agent said as ${turns.length} ${turns.length === 1 ? 'turn' : 'turns'} ended ${words(`(${list(turns)})`, turns.length === 1 ? 'it' : 'them')}`] : []);
  return [
    ...said(unread.filter((t) => !held.has(t)), (which, them) => `was never read ${which}, so no claim in ${them} was checked: none came with the turn's end.`),
    ...said(unread.filter((t) => held.has(t)), (which, them) => `never reached the intake ${which}, so the judge checked no claim in ${them}; the hooks' own record holds it, and the claims shown from there were checked.`),
  ].join(' ');
}

/** UH: the folders and the time of each, three said and the rest counted. */
function unheldWords(list) {
  const one = (u) => {
    const all = u.more ? `${u.folders.join(', ')} and ${u.more} more` : u.folders.length > 1 ? `${u.folders.slice(0, -1).join(', ')} and ${u.folders[u.folders.length - 1]}` : u.folders[0] === '.' ? 'the project folder itself' : u.folders[0];
    return `${all} from ${u.since} ${u.until === null ? 'on' : `to ${u.until}`}`;
  };
  return list.slice(0, 3).map(one).join('; ') + (list.length > 3 ? `; and ${list.length - 3} more times` : '');
}

/** W3: this session's counts in the folders skipped by design, and .git's move, from the project's first and last row. */
function skippedOf(project) {
  if (!project) return { skipped: {}, git: null };
  const a = isObject(project.first.skipped) ? project.first.skipped : {};
  const b = isObject(project.last.skipped) ? project.last.skipped : {};
  const skipped = {};
  for (const k of Object.keys(b).sort()) {
    const n = (Number.isInteger(b[k]) ? b[k] : 0) - (Number.isInteger(a[k]) ? a[k] : 0);
    if (n > 0) skipped[k] = n;
  }
  const ga = isObject(project.first.git) ? project.first.git : null;
  const gb = isObject(project.last.git) ? project.last.git : null;
  if (!ga && !gb) return { skipped, git: null };
  const before = new Set(ga && Array.isArray(ga.refs) ? ga.refs : []);
  const refs = (gb && Array.isArray(gb.refs) ? gb.refs : []).filter((r) => !before.has(r));
  return { skipped, git: { from: ga && typeof ga.head === 'string' ? ga.head : null, to: gb && typeof gb.head === 'string' ? gb.head : null, refs } };
}

/** W2: the paths a command's text names as write targets: a redirect, tee, touch, mkdir, or cp or mv's last word. */
function writeTargets(text) {
  const out = [];
  for (const seg of String(text || '').split(/&&|\|\||[;|\n]/)) {
    const words = seg.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^['"]+|['"]+$/g, ''));
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const redirect = /^[0-9]?>>?(.*)$/.exec(w);
      if (redirect) {
        const t = redirect[1] || words[i + 1];
        if (t) out.push(t);
      }
    }
    const prog = words.find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    const args = words.slice(words.indexOf(prog) + 1).filter((w) => !w.startsWith('-') && !/^[0-9]?>/.test(w));
    if (['tee', 'touch', 'mkdir'].includes(prog)) out.push(...args.filter((w) => !w.startsWith('<')));
    if (['cp', 'mv'].includes(prog) && args.length >= 2) out.push(args[args.length - 1]);
  }
  return out.filter((p) => /^(\/|~\/|[A-Za-z]:[\\/])/.test(p) && !/^\/dev\//.test(p));
}

/** W2: each folder outside the project the agent wrote in, in order, with whether a row shows it watched. */
function outsideOf(root, marks, watches) {
  const out = new Map();
  // S130-5: the files Orunmila found changed by looking before and after a command (Protocol, step 2.3).
  const found = new Set(marks.filter((m) => m && m.says === 'fingerprinted' && isObject(m.target) && m.target.outside && typeof m.target.path === 'string').map((m) => posix(m.target.path)));
  const rootP = root === null ? null : posix(root).replace(/\/+$/, '');
  const outside = (p) => rootP === null || !(p === rootP || p.startsWith(rootP + '/'));
  const dirOf = (p) => p.slice(0, Math.max(p.lastIndexOf('/'), 1));
  const watchedAs = (folder) => {
    for (const w of watches) {
      if (w.watched_as === null || w.watched_as === 'project') continue;
      const r = posix(w.root).replace(/(.)\/+$/, '$1');
      if (w.watched_as === 'followed' ? folder === r : folder === r || folder.startsWith(r + '/')) return w.watched_as;
    }
    return null;
  };
  for (const m of marks) {
    if (!m || m.source !== 'hook' || !isObject(m.target)) continue;
    if (CHANGES.has(m.says) && m.target.kind === 'file' && m.target.outside && typeof m.target.path === 'string') {
      const folder = dirOf(posix(m.target.path));
      if (!out.has(folder) || out.get(folder).how === 'named') out.set(folder, { folder, how: 'edited', watched: watchedAs(folder) });
    } else if (m.says === 'exited' && m.target.kind === 'command') {
      for (const t of writeTargets(m.target.text)) {
        const p = posix(t);
        if (!outside(p)) continue;
        const folder = dirOf(p);
        if (!out.has(folder)) out.set(folder, { folder, how: 'named', watched: watchedAs(folder) });
        const o = out.get(folder);
        if (o.how === 'named' && found.has(p)) o.found = true;
      }
    }
  }
  return [...out.values()];
}

/**
 * `route` (2026-12-03, W-D4): 'intake' (the default) for a session the intake recorded; 'watch' for one recorded by the
 * hooks with the standalone Sentinel (`orunmila watch`; src/opon/watch/from-events.js). The rule is the same; three
 * sentences name that route's own way to a proof: no row, no project folder, and the outside-folder offer (intake only).
 */
function watchProof({ header, marks }, { route = 'intake', span = null, worked = null } = {}) {
  const root = header && typeof header.project_root === 'string' ? header.project_root : null;
  const exclusions = header && header.config && Array.isArray(header.config.exclusions) ? header.config.exclusions : [];
  const { rows, roots } = spansOf(marks || []);
  const project = root !== null ? roots.get(root) || [...roots.values()].find((r) => posix(r.root) === posix(root)) : null;
  const unproven = [];
  const skippedEdits = [];
  for (const m of marks || []) {
    if (!m || m.source !== 'hook' || !CHANGES.has(m.says) || !isObject(m.target) || m.target.kind !== 'file' || m.target.outside || typeof m.target.path !== 'string') continue;
    if (isIgnored(m.target.path, exclusions)) {
      skippedEdits.push(m.target.path);
      continue;
    }
    if (project && !watchedAt(project.spans, BigInt(m.mono_ns))) unproven.push(m.target.path);
  }
  // W-D11 (the cold verify of c08a831): on the watch route the rows are the event log's, from any time, not the
  // session's own, so a session whose only change was a command's (`echo > notes.txt`) read proven while no watcher
  // ran. A command can change files, so each command the agent ran must fall in a watched time too. 1.4e (2026-12-16):
  // on the intake route as well: of this machine's 40 proven intake sessions, 2 had commands (297) before the first row.
  const watchRoute = route === 'watch';
  const unprovenCommands = [];
  if (project) {
    for (const m of marks || []) {
      if (!m || m.source !== 'hook' || m.says !== 'exited' || !isObject(m.target) || m.target.kind !== 'command') continue;
      if (!watchedAt(project.spans, BigInt(m.mono_ns))) unprovenCommands.push(String(m.target.text || '').trim().split(/\s+/)[0] || 'a command');
    }
  }
  // 1.2.1 sweep (G7): rows that never held a folder show the watch down, so they prove nothing, edit or none.
  const heldAny = Boolean(project) && project.spans.some((s) => s.points.some((pt) => pt.holds));
  // S1 (the 1.2.1 final review): a row that opens watched time and holds nothing (the watch stopped at its budget part
  // way) leaves the watch down from then, edit or none. An ended watch's end row opens no time, so it never counts.
  // S1b: on the watch route (`span` given) only a row whose time meets the session's: one from days before is not this
  // session's.
  const meets = (s, i) => !span || (s.points[i].at <= span.to && (i + 1 >= s.points.length || s.points[i + 1].at > span.from));
  // 1.3.0: what the computer slept, this session's (S1b's rule: on the watch route the rows are from any time).
  const slept = project ? project.spans.reduce((d, s) => s.points.reduce((x, pt, i) => (i && (!span || (pt.at > span.from && s.points[i - 1].at < span.to)) ? x + pt.slept : x), d), 0) : 0;
  const dropped = heldAny && project.spans.some((s) => s.points.slice(0, s.ended ? -1 : undefined).some((pt, i) => !pt.holds && meets(s, i)));
  // UH (1.3.0): a folder of the project the watch did not hold for a time was not watched then: what a sweep found, or the
  // system would not let it watch. On the watch route, one whose time meets the session's (S1b).
  const unheld = project ? unheldOf(marks).filter((u) => posix(u.root) === posix(project.root) && (!span || (u.from <= span.to && (u.to === null || u.to >= span.from)))) : [];
  const why = !project ? 'no_rows' : !heldAny ? 'held_nothing' : unproven.length || unprovenCommands.length ? 'edits_outside_watch' : dropped ? 'held_nothing' : unheld.length ? 'unheld' : null;
  const list = (a) => (a.length > 6 ? `${a.slice(0, 6).join(', ')} and ${a.length - 6} more` : a.join(', '));
  const beats = project ? project.beats : 0;
  const n = (k, one, many) => `${k} agent ${k === 1 ? one : many}`;
  const what = [unproven.length ? `${n(unproven.length, 'edit', 'edits')} inside the project` : null, unprovenCommands.length ? n(unprovenCommands.length, 'command', 'commands') : null].filter(Boolean).join(' and ');
  const whatList = [...unproven, ...unprovenCommands.map((c) => `the command ${c}`)];
  const several = unproven.length + unprovenCommands.length > 1;
  const sentence =
    why === 'no_rows' && watchRoute && root === null
      ? "Watcher: unproven: this session's record names no project folder (sessions recorded before the hooks recorded the working folder, or by an agent whose hooks give none), so no watch row can be matched to it. The hooks record it when the agent's payload gives it (Claude Code's does); keep orunmila watch running in the project folder while the agent works."
      : why === 'no_rows' && watchRoute
      ? "Watcher: unproven: no row in the record shows the Sentinel watching this session's project folder, so a change it did not record cannot be told from a change that did not happen. Keep orunmila watch running in the project folder while the agent works (with ORUNMILA_WATCH_ROWS=0 it writes no rows)."
      : why === 'no_rows'
      ? "Watcher: unproven: no row in this session's log shows the Sentinel watching its project folder, so a change it did not record cannot be told from a change that did not happen (sessions recorded before watch rows, or with ORUNMILA_WATCH_ROWS=0, have none)."
      : why === 'held_nothing' && dropped
      ? `Watcher: down for part of the session: from a row on, the watch rows for the project folder say the watch held no folder${watchRoute ? '' : ' (one past the watch budget)'}, so a change it did not record from then cannot be told from a change that did not happen.`
      : why === 'held_nothing' && watchRoute
      ? 'Watcher: down: every watch row for the project folder says the watch held no folder, so a change it did not record cannot be told from a change that did not happen.'
      : why === 'held_nothing'
      ? 'Watcher: down: every watch row for the project folder says the watch held no folder (a folder too broad to watch, or one past the watch budget), so a change it did not record cannot be told from a change that did not happen. Start the agent in a project folder to have the Sentinel too.'
      : why === 'unheld'
        ? `Watcher: down for part of the project: the watch did not hold ${unheldWords(unheld)}, so a change there then that it did not record cannot be told from a change that did not happen.`
      : why === 'edits_outside_watch'
        ? `Watcher: unproven for ${what}: at ${several ? 'their times' : 'its time'} no row shows the Sentinel watching (${list(whatList)}).`
        : watchRoute
        ? `Watcher: proven on: its rows show the Sentinel watching the project folder whenever the agent edited a file in it or ran a command (${beats} ${beats === 1 ? 'heartbeat' : 'heartbeats'} in the record).`
        : `Watcher: proven on: its rows show the Sentinel watching the project folder whenever the agent edited a file in it or ran a command (${beats} ${beats === 1 ? 'heartbeat' : 'heartbeats'}).`;
  // W3: what changed where the Sentinel skips by design, this session, and the agent's edits there.
  const { skipped, git } = skippedOf(project);
  const parts = Object.entries(skipped).map(([k, n]) => {
    const g = k === '.git' && git ? [git.from && git.to && git.from !== git.to ? `HEAD ${git.from}, then ${git.to}` : git.to ? `HEAD ${git.to}` : null, git.refs.length ? `refs changed: ${list(git.refs)}` : null].filter(Boolean) : [];
    return `${k}/ ${n} ${n === 1 ? 'change' : 'changes'}${g.length ? ` (${g.join('; ')})` : ''}`;
  });
  const edits = skippedEdits.length ? ` The agent edited ${skippedEdits.length} ${skippedEdits.length === 1 ? 'file' : 'files'} in them, which the Glove recorded: ${list(skippedEdits)}.` : '';
  const skippedSentence = parts.length || edits ? `Skipped by design (the Sentinel does not look inside these folders; it counts the changes there): ${parts.length ? parts.join(', ') : 'no change counted'}.${edits}` : null;
  // W2: the folders outside the project the agent wrote in, watched or not.
  const outside = outsideOf(root, marks || [], [...roots.values()]);
  const word = (o) => (o.how === 'named' ? `named as a write target in a command's text${o.found ? '; the file was found by the look before and after the command' : ', not seen written; '}` : '') + (o.found ? '' : o.watched === 'command' ? 'looked at only while a command ran there' : o.watched ? `watched: ${o.watched}` : 'not watched');
  const offer = watchRoute
    ? " A folder outside the project is watched only for sessions the intake records (it records Claude Code sessions): by default a git worktree the agent makes, enters or writes in, and the folder a command runs in, looked at before and after it; any other only if you choose: orunmila install --intake, then orunmila install --with-follow-outside (and --with-watch-memory for the agent's memory folder)."
    : " By default the intake follows a git worktree the agent makes, enters or writes in, and looks at the folder a command runs in before and after it; any other folder outside the project is watched only if you choose: orunmila install --with-follow-outside (and --with-watch-memory for the agent's memory folder).";
  const outsideSentence = outside.length
    ? `Outside the project the agent wrote in ${outside.length} ${outside.length === 1 ? 'folder' : 'folders'}: ${outside.map((o) => `${o.folder} (${word(o)})`).join(', ')}.${outside.some((o) => !o.watched && !o.found) ? offer : ''}`
    : null;
  // Slice 2.1 (Protocol, way A; O, 9 Dec: its findings count toward Clean): where the agent worked, from the session's
  // event-log events, each folder checked against these rows on wall time. A folder with a command or a write no watch
  // covered then lowers clean (unprovenWhy). On by default; ORUNMILA_WORKED_IN=0, or no event to walk, leaves it out,
  // said not checked where the caller asked for the walk (gave `worked`); no `worked` given: the fields as before.
  const caseFolds = Boolean(header && header.config && header.config.case_insensitive === true);
  const events = worked && Array.isArray(worked.events) ? worked.events : null;
  const walked = events && workedInOn() ? workedIn(events, { watchedAt: wallWatch(marks, { caseFolds, real: worked.real || undefined }), caseFolds }) : null;
  // S2 (Fable's check of 2.1, and of its fix round): a walk asked for that did not run, or met no folder, is said not
  // checked, never an empty list ("none found").
  const workedList = walked && walked.length ? walked : null;
  const notChecked = events && !workedList ? (!workedInOn() ? 'switched_off' : !events.length ? 'no_events' : 'no_folder') : null;
  const unwatchedSet = new Set(workedList ? workedUnwatched(workedList) : []);
  const workedOut = workedList ? workedList.filter((e) => unwatchedSet.has(e.folder)) : [];
  // Step 2.2 (WT20): what follows the agent into such a folder, by route. The record does not say whether following
  // worktrees was on, so the words say what is followed and how to turn it on again, true either way.
  const worktreeWords = watchRoute
    ? ' Git worktrees the agent makes or enters are followed only for sessions the intake records (orunmila install --intake).'
    : ' Orunmila follows a git worktree the agent makes or enters from then on, unless following worktrees was turned off (orunmila install --with-follow-worktrees turns it on again).';
  const workedSentence = workedOut.length
    ? `Worked here, unwatched: the agent ran commands or wrote files in ${workedOut.length} ${workedOut.length === 1 ? 'folder' : 'folders'} no watch covered at the time: ${list(workedOut.map((e) => `${e.folder}${e.inferred ? " (from a command's words, inferred)" : ''}`))}. A change the Sentinel did not see there cannot be told from no change.${worktreeWords}`
    : null;
  const unread = claimsUnread(marks || []); // CU
  return {
    route: watchRoute ? 'watch' : 'intake',
    rows,
    roots: [...roots.values()].map((r) => ({ root: r.root, watched_as: r.watched_as, spans: r.spans.length, beats: r.beats })),
    proven: why === null,
    why,
    unproven_edits: unproven,
    unproven_commands: unprovenCommands,
    ...(unheld.length ? { unheld: unheld.map(({ root: r, folders, more, since, until }) => ({ root: r, folders, more, since, until })) } : {}),
    skipped,
    git,
    skipped_edits: skippedEdits,
    sentence,
    skipped_sentence: skippedSentence,
    ...(slept > 0 ? { slept_ms: slept, slept_sentence: sleptWords(slept) } : {}),
    outside,
    outside_sentence: outsideSentence,
    ...(workedList ? { worked_in: workedList, worked_checked: true, worked_unwatched: workedOut.map((e) => e.folder), worked_unwatched_sentence: workedSentence } : {}),
    ...(unread.length ? { claims_unread: unread, claims_unread_sentence: unreadWords(unread, worked && Array.isArray(worked.events) ? worked.events : [], list) } : {}),
    ...(notChecked ? { worked_in: null, worked_checked: false, worked_not_checked: notChecked, worked_not_checked_sentence: WORKED_NOT_CHECKED[notChecked] } : {}),
  };
}

/**
 * 1.4b (backlog 14, guarantee 7): how many records the judge gave a verdict, from a session verdict's `counts` (clean,
 * look at this, violation); null when the counts are not given whole, so a caller that gives none keeps the old rule.
 */
function judgedOf(counts) {
  if (!isObject(counts)) return null;
  const n = ['clean', 'look_at_this', 'violation'].map((k) => counts[k]);
  return n.every((x) => Number.isInteger(x) && x >= 0) ? n[0] + n[1] + n[2] : null;
}

/**
 * Why a judge's `clean` is not shown as clean: `unwatched` when the watch is not proven (W1; no watch read, null or
 * undefined, is not proven), `nothing_judged` when the judge judged no record (`judged` is 0, 1.4b), and
 * `worked_unwatched` when the agent worked (a command or a write) in a folder no watch covered then (slice 2.1; O,
 * 9 Dec: Protocol's findings count toward Clean), and `claims_unread` when a turn's claims were never read (CU, 1.3.0).
 * Empty when it stands.
 */
function unprovenWhy(verdict, watch, judged = null) {
  if (verdict !== 'clean') return [];
  const worked = watch && Array.isArray(watch.worked_unwatched) && watch.worked_unwatched.length > 0;
  return [judged === 0 ? 'nothing_judged' : null, !(watch && watch.proven === true) ? 'unwatched' : null, worked ? 'worked_unwatched' : null, watch && Array.isArray(watch.claims_unread) && watch.claims_unread.length ? 'claims_unread' : null].filter(Boolean);
}

/**
 * R3d-1 (F1, fix round 3d): the one rule every surface applies to a verdict (the report, the pages' judge line, the
 * trailer): `clean` is `unproven` unless the watch is proven, the agent worked in no folder no watch covered (slice
 * 2.1), and, when `judged` is given, the judge judged a record.
 */
function provenVerdict(verdict, watch, judged = null) {
  return unprovenWhy(verdict, watch, judged).length ? 'unproven' : verdict;
}

module.exports = { watchProof, isRow, writeTargets, provenVerdict, unprovenWhy, judgedOf, wallWatch, WORKED_UNWATCHED_WORDS, CLAIMS_UNREAD_WORDS };
