// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/trail/from-marks.js — `trail --json` from the intake's session logs, the
 * compatibility layer's first command (slice B7, LD149; brief v4 lines
 * 747-749; tests 47, 64; NF25).
 *
 *   trailFromSessionFolder(dir) -> the trail model (src/trail/index.js), for
 *     render/trail-json.js, from <dir>/raw.jsonl and the files kept beside it
 *
 * The session's marks are turned back into today's event shape and run
 * through today's trail code, so rows, turns, artifacts and totals keep
 * today's fields, filled from the marks: `ts` and `source` from `observed_at`
 * and `source` (`fs-sentinel` for the Sentinel, as today), a fingerprint as
 * today's hex, `output_path` the full output kept beside the log, the diff
 * from its kept file (a kept file that is missing is lost evidence, never an
 * empty diff: the row says `diff_missing`, open question 4). `started` marks,
 * the intake's own process marks and law-gate checks have no event today and
 * are not rows. One is, from 1.3.0 (step 2.3): a file a command changed in a
 * folder no watch covered, found by Orunmila's own listings of that folder
 * (`source: 'command-stain'`), in the turn of its command. Neither the Glove
 * nor the Sentinel saw it: Protocol did, and its row says so. So is another (step 2.4): a move of a branch, HEAD or
 * a tag that git's own record holds (type `ref_move`, `source: 'git'`), in the
 * turn of the one call at work then, else the turn it was found in.
 *
 * Two things today's path cannot do, and this one does:
 *   - NF25: a turn's Sentinel writes run to the next turn's first event (the
 *     last turn's to the end of the log), so a write after the turn's last
 *     hook event is not dropped.
 *   - Every row names the Glove and the Sentinel (`witnesses`, line 749; G2b's statuses):
 *     a Glove write and a Sentinel write of the same path in one turn are both
 *     `saw`; a write the other did not see is `saw_nothing` on that side (a
 *     Glove write the Sentinel did not record is read as settle's witness() reads
 *     it, 1.2.1 sweep: out of scope in a folder skipped by design, down while the
 *     project's rows say the watch held no folder or a gap covers it); a
 *     Glove write outside the project is the Sentinel's `out_of_scope`
 *     (`outside_root`), and a read, command, tool call or network contact is
 *     the Sentinel's `out_of_scope` (`not_a_disk_event`). Never a guess why.
 */

const path = require('path');
const { buildTrail } = require('./index');
const { isIgnored } = require('../capture/fs-sentinel/ignore');
const { isRow } = require('../opon/watch/proof');
const { unheldAt } = require('../opon/watch/unheld');
const { readFileNow } = require('../store/no-wait');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hex = (fp) => (typeof fp === 'string' && /^sha256:[0-9a-f]{64}$/.test(fp) ? fp.slice(7) : null);
const DISK = new Set(['created', 'modified', 'deleted', 'renamed']);
const CHANGE_KIND = { created: 'create', modified: 'modify', deleted: 'delete', renamed: 'modify' };

function rawIntegrity(dir, raw, sessionId) {
  const { failWords, unverifiedRawMarks } = require('../verify/session');
  const failure = raw.fail;
  const unexpectedPart = failure.reason === 'not cut';
  const part = unexpectedPart ? failure.part + 1 : failure.part;
  const line = unexpectedPart ? 1 : failure.line;
  const unverified_events = [];
  for (const mark of unverifiedRawMarks(dir, part, unexpectedPart ? line : line + 1)) {
    const { rec } = mark;
    if (sessionId && rec.session_id !== sessionId) continue;
    unverified_events.push({
      part: mark.part,
      line: mark.line,
      seq: rec.seq,
      observed_at: rec.observed_at,
      source: rec.source,
      says: rec.says,
      target_kind: rec.target?.kind ?? null,
      ...(rec.target?.path === undefined ? {} : { path: rec.target.path }),
    });
  }
  return {
    status: 'incomplete',
    part,
    line,
    reason: failure.reason,
    message: failWords(raw, 'raw'),
    unverified_events,
  };
}

function keptText(dir, ref, e) {
  const h = hex(ref);
  if (!h) return;
  try {
    e.diff = readFileNow(path.join(dir, 'files', h), 'utf8');
  } catch {
    e.diff_missing = true;
  }
}

/**
 * Step 1.10 (the 1.2.0 grid sweep's note 4, CASE16): each file's one spelling for the session, by its folded key: the
 * Sentinel's (the disk's own name) where it recorded one, else the first the Glove recorded. Only a spelling that folds
 * to the key, as the intake's normaliser writes it (src/opon/intake/paths.js).
 */
function spellings(marks) {
  const disk = new Map();
  const glove = new Map();
  for (const m of marks) {
    const t = isObject(m.target) ? m.target : null;
    if (!t || (t.kind !== 'file' && t.kind !== 'dir') || typeof t.path !== 'string' || typeof t.as_written !== 'string' || !t.as_written || t.as_written.toLowerCase() !== t.path) continue;
    const into = m.source === 'sentinel' ? disk : glove;
    if (!into.has(t.path)) into.set(t.path, t.as_written);
  }
  for (const [k, v] of disk) glove.set(k, v);
  return glove;
}

/**
 * One mark as today's event, or null when today has no event for it. A file's path is its spelling from `spelled`
 * (spellings() above) where it has one, so a row names README.md, not the folded readme.md, and every row of one file
 * still carries one path, which the witnesses are matched on.
 */
function toEvent(m, dir, spelled = new Map(), turnOf = new Map()) {
  const d = isObject(m.detail) ? m.detail : {};
  const t0 = isObject(m.target) ? m.target : {};
  const t = typeof t0.path === 'string' && spelled.has(t0.path) ? { ...t0, path: spelled.get(t0.path) } : t0;
  const e = { ts: m.observed_at, session_id: m.session_id, turn_id: m.turn || null, agent: m.agent, call_id: m.cause_hint || undefined };
  if (m.sub_agent) Object.assign(e, { sub_agent_id: m.sub_agent.id, sub_agent_type: m.sub_agent.type });
  if (m.source === 'sentinel' && DISK.has(m.says) && t.kind === 'file') {
    const ev = { ts: m.observed_at, session_id: null, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: 'file_write', path: t.path, rel_path: t.path, change_kind: CHANGE_KIND[m.says], hash_before: hex(d.fingerprint_before), hash_after: hex(d.fingerprint), binary: d.no_diff === 'binary', failed: false, outside: t.outside === true };
    keptText(dir, d.diff_ref, ev);
    // UR (1.3.0): there, and its text before or after could not be read, as the standalone Sentinel's own row says it.
    if (d.entry === 'unreadable' || (m.says === 'modified' && d.fingerprint_before === null)) ev.text_unread = true;
    return ev;
  }
  if (m.source === 'process' && m.says === 'fingerprinted' && t.kind === 'file' && CHANGE_KIND[d.stained]) {
    return { ...e, turn_id: turnOf.get(m.cause_hint) || null, source: 'command-stain', type: 'file_write', path: t.path, change_kind: CHANGE_KIND[d.stained], hash: hex(d.fingerprint) || undefined, failed: false, outside: t.outside === true, ...(Array.isArray(d.at_work) ? { at_work: d.at_work } : {}) }; // 2.3
  }
  if (m.source === 'agent_claim' && m.says === 'claimed') return { ...e, type: 'turn_claim', text: d.text || '' };
  if (m.source === 'git' && isObject(d.reflog) && t.kind === 'file') return { ...e, source: 'git', type: 'ref_move', path: t.path, failed: false, reflog: d.reflog, ...(Array.isArray(d.at_work) ? { at_work: d.at_work } : {}) }; // 2.4
  if (m.source !== 'hook') return null;
  const failed = d.exit_status === 'fail';
  if (m.says === 'prompted') return { ...e, type: 'user_prompt', text: d.prompt || '' };
  if (m.says === 'ended' && t.kind === 'turn') {
    // S6a (H1, H2): how the turn ended, as the event log's turn_end carries it, so both trails name it alike.
    const ending = Object.fromEntries(['ended_by', 'error', 'error_details'].filter((k) => typeof d[k] === 'string' && d[k]).map((k) => [k, d[k]]));
    if (isObject(d.interrupt)) ending.interrupt = d.interrupt;
    return { ...e, type: 'turn_end', ...ending };
  }
  if (m.says === 'exited' && t.kind === 'command') {
    const ev = { ...e, type: 'command_run', command: t.text, exit_code: Number.isInteger(d.exit_code) ? d.exit_code : null, failed, stdout_excerpt: d.output_excerpt || '' };
    if (d.exit_status === 'blocked') ev.sandbox_blocked = true; // 1.5 (D2b, LD513): as the event log's row says it
    for (const k of ['background', 'background_end', 'interrupted']) if (d[k] === true) ev[k] = true; // BG (1.3.0): so too
    if (typeof d.wrote_since === 'string') ev.wrote_since = d.wrote_since;
    if (hex(d.output_ref)) ev.output_path = path.join(dir, 'files', hex(d.output_ref));
    return ev;
  }
  if (DISK.has(m.says) && t.kind === 'file') {
    const ev = { ...e, type: 'file_write', path: t.path, failed: false, outside: t.outside === true };
    if (hex(d.fingerprint)) ev.hash = hex(d.fingerprint);
    keptText(dir, d.diff_ref, ev);
    return ev;
  }
  if (m.says === 'read') {
    if (typeof d.harness_load === 'string') return { ...e, turn_id: null, type: 'hook_event', hook: 'InstructionsLoaded', at_turn: m.turn, fields: { file_path: t.path, load_reason: d.harness_load } }; // HL: as the event log's own row
    if (d.read_kind === 'pattern') return { ...e, type: 'file_read', path: d.pattern || '', read_kind: 'pattern', failed: false };
    const ev = { ...e, type: 'file_read', path: t.path, read_kind: d.read_kind === null || d.read_kind === undefined ? 'full' : d.read_kind, failed: false };
    if (hex(d.fingerprint)) ev.hash = hex(d.fingerprint);
    if (Number.isInteger(d.size)) ev.bytes = d.size;
    return ev;
  }
  if (m.says === 'ended' && (t.kind === 'file' || t.kind === 'dir')) {
    return { ...e, type: /^(Read|Grep|Glob|LS)$/.test(String(d.tool || '')) ? 'file_read' : 'file_write', path: t.path, failed: true };
  }
  if (m.says === 'called' || (m.says === 'ended' && t.kind === 'tool')) return { ...e, type: 'tool_call', tool_name: d.tool || t.name, input: d.tool_input, failed };
  if (m.says === 'contacted' || (m.says === 'ended' && t.kind === 'network')) return { ...e, type: 'network_call', tool_name: d.tool || null, host: t.host || null, target: t.url || t.query || '', failed };
  return null;
}

/**
 * 1.2.1 sweep (G3): the Sentinel's status for a Glove write inside the project that it did not record, read from the
 * session's own marks as settle's witness() reads them (src/opon/settle/engine.js), so the trail and the odù say one
 * thing: in a folder the Sentinel skips by design, unless a row shows that folder followed then, out of scope
 * (`excluded`); while the project's rows say the watch held no folder (WB1), or a gap of the Sentinel's or the intake's
 * covers the write, or it was in a folder the watch did not hold then (UH), `down`; otherwise `saw_nothing`. Paths compare as written (settle folds case where the file system
 * ignores it).
 */
function sentinelReader(header, marks) {
  const fwd = (p) => String(p).replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
  const root = header && typeof header.project_root === 'string' && header.project_root ? fwd(header.project_root) : null;
  const config = header && isObject(header.config) ? header.config : {};
  const exclusions = Array.isArray(config.exclusions) ? config.exclusions : [];
  const blind = [];
  const followed = [];
  const gaps = [];
  const unheld = []; // UH (1.3.0): the folders a watch did not hold, and when
  for (const m of marks) {
    const d = isObject(m.detail) ? m.detail : {};
    if (m.source === 'process' && m.says === 'gap' && typeof m.mono_ns === 'string') {
      if (!d.since && !d.root) continue; // the Glove's own gap: not the Sentinel's
      const u = unheldAt(m, { caseFolds: config.case_insensitive === true });
      if (u) unheld.push(u);
      const seen = BigInt(m.mono_ns);
      gaps.push({ from: d.since && d.since.mono_ns ? BigInt(d.since.mono_ns) : seen, to: d.until && d.until.mono_ns ? BigInt(d.until.mono_ns) : seen });
      continue;
    }
    if (!isRow(m) || typeof m.mono_ns !== 'string') continue;
    const r = fwd(d.root);
    const at = BigInt(m.mono_ns);
    if (m.says === 'exited') for (const f of followed) if (f.root === r && f.to === null) f.to = at;
    if (m.says === 'started' && d.watched_as !== 'project') followed.push({ root: r, folder: d.watched_as === 'followed', from: at, to: null });
    if (root === null || r !== root || !Number.isInteger(d.watchers)) continue;
    const open = blind.find((b) => b.to === null);
    if (d.watchers === 0 && m.says !== 'exited') {
      if (!open) blind.push({ from: at, to: null });
    } else if (open) open.to = at;
  }
  const inFollowed = (abs, t) => followed.some((f) => f.from <= t && (f.to === null || t <= f.to) && (f.folder ? path.posix.dirname(abs) === f.root : abs === f.root || abs.startsWith(f.root + '/')));
  return (rel, mono) => {
    const t = typeof mono === 'string' ? BigInt(mono) : null;
    if (isIgnored(rel, exclusions) && !(root !== null && t !== null && inFollowed(root + '/' + fwd(rel), t))) return { status: 'out_of_scope', scope: 'excluded' };
    if (t !== null && (blind.some((b) => b.from <= t && (b.to === null || b.to >= t)) || gaps.some((g) => g.from <= t && g.to >= t) || (root !== null && unheld.some((u) => u.from <= t && (u.to === null || u.to >= t) && u.covers(`${root}/${fwd(rel)}`))))) return { status: 'down' };
    return { status: 'saw_nothing' };
  };
}

function witnessesFor(rows, sentinelAt = () => ({ status: 'saw_nothing' }), monoOf = new Map()) {
  const glovePaths = new Set(rows.filter((r) => r.type === 'file_write' && r.source !== 'fs-sentinel' && r.source !== 'command-stain').map((r) => r.path));
  const diskPaths = new Set(rows.filter((r) => r.source === 'fs-sentinel').map((r) => r.path));
  for (const r of rows) {
    if (r.type === 'ref_move') r.witnesses = { glove: { status: 'saw_nothing' }, sentinel: { status: 'out_of_scope', scope: 'not_a_disk_event' }, git: { status: 'saw' } }; // 2.4
    else if (r.source === 'fs-sentinel') r.witnesses = { glove: { status: glovePaths.has(r.path) ? 'saw' : 'saw_nothing' }, sentinel: { status: 'saw' } };
    else if (r.type === 'file_write') {
      r.witnesses = { glove: { status: glovePaths.has(r.path) ? 'saw' : 'saw_nothing' }, sentinel: r.outside ? { status: 'out_of_scope', scope: 'outside_root' } : diskPaths.has(r.path) ? { status: 'saw' } : sentinelAt(r.path, monoOf.get(`${r.ts}|${r.path}`)) };
    } else r.witnesses = { glove: { status: 'saw' }, sentinel: { status: 'out_of_scope', scope: 'not_a_disk_event' } };
    delete r.outside;
  }
}

function trailFromSessionFolder(dir) {
  const { checkLog } = require('../verify/session');
  const raw = checkLog(dir, 'raw');
  const recs = raw.records.filter(({ part, line }) => part === 1 || line !== 1).map(({ rec }) => rec);
  const sessionId = recs[0]?.session_id;
  const spelled = spellings(recs.slice(1));
  const turnOf = new Map(); // 2.3: each command's turn, for what its folder's listings found
  for (const m of recs.slice(1)) if (m.source === 'hook' && m.turn && m.cause_hint && !turnOf.has(m.cause_hint)) turnOf.set(m.cause_hint, m.turn);
  const events = recs.slice(1).map((m) => toEvent(m, dir, spelled, turnOf)).filter(Boolean);
  // 1.2.1 sweep (G3): each Glove write's time on the session's own clock, and the Sentinel's state then.
  // Step 1.10: the reader takes the folded key, as before; a spelling folds to one key only, so the map back is exact.
  const keyOf = new Map([...spelled].map(([k, v]) => [v, k]));
  const readAt = sentinelReader(recs[0], recs.slice(1));
  const sentinelAt = (p, mono) => readAt(keyOf.get(p) || p, mono);
  const monoOf = new Map();
  for (const m of recs.slice(1)) if (m.source === 'hook' && DISK.has(m.says) && isObject(m.target) && m.target.kind === 'file') monoOf.set(`${m.observed_at}|${spelled.get(m.target.path) || m.target.path}`, m.mono_ns);
  const sentinel = events.filter((e) => e.source === 'fs-sentinel');
  const hook = events.filter((e) => e.source !== 'fs-sentinel');
  // Each turn's window: its first event to the next turn's first event (NF25).
  const firsts = new Map();
  for (const e of hook) if (e.turn_id && !firsts.has(e.turn_id)) firsts.set(e.turn_id, e.ts);
  // 2.4: a git move goes in the turn of the one call at work then, else the last turn begun by when it was found (one found before any turn, the first).
  const begun = [...firsts];
  for (const e of hook) {
    if (e.type !== 'ref_move') continue;
    const own = e.at_work && e.at_work.length === 1 ? turnOf.get(e.at_work[0]) : undefined;
    e.turn_id = own || (begun.filter(([, ts]) => ts <= e.ts).pop() || begun[0] || [null])[0];
  }
  const sentinelFor = (turnId, hookEvents, i, ids) => {
    const from = firsts.get(turnId);
    const to = i + 1 < ids.length ? firsts.get(ids[i + 1]) : null;
    return sentinel.filter((e) => e.ts >= from && (to === null || e.ts < to));
  };
  // The outside flag rides on each row so the witnesses can be named, then is removed.
  // B1 (Fable's check of 2.1): the marks carry no working folder, so no walk here; withWatch adds the proof's own list.
  const trail = buildTrail(sessionId || path.basename(dir), hook, sentinelFor, { walk: false });
  const byTs = new Map(events.map((e) => [`${e.ts}|${e.path || e.command || ''}`, e]));
  for (const turn of trail.turns) {
    for (const r of turn.trail) {
      const e = byTs.get(`${r.ts}|${r.path || r.command || ''}`);
      if (e && e.outside) r.outside = true;
      if (e && e.diff_missing) r.diff_missing = true;
    }
    witnessesFor(turn.trail, sentinelAt, monoOf);
  }
  if (!raw.ok) trail.raw_integrity = rawIntegrity(dir, raw, sessionId);
  return trail;
}

module.exports = { trailFromSessionFolder, toEvent };
