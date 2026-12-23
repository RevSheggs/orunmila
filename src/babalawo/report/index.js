// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/babalawo/report/index.js — the session report (brief v4 lines 688-693; Phase 6 slice BB8, LD272). Two forms from
 * the same data: plain words for a person (text, or one HTML file that loads nothing, test 46) and JSON for the agent.
 * Sentences come from fixed templates: plain code, no model (guarantee 8).
 *
 *   buildReport({ header, marks, odus, verdicts, quarantined, judgedNow, diffs }) -> the report's model
 *     header, marks   the raw log (the verdicts do not carry a gap's times or what a tampering mark says changed; the
 *                     report reads them from the marks the verdicts cite; the law gate's results come from the verdict
 *                     log since Q40, LD284, and from the marks for a judgement made before it, LD267)
 *     odus            the odù log's records; verdicts, the verdict log's (the latest verdict of each odù counts)
 *     quarantined     how many inputs the quarantine log holds (test 28)
 *     judgedLate      how many records came after the verdict log's last verdict and were judged for this report (S130-11)
 *     judgedNow       true when the session has no verdict log and was judged for this report only
 *     diffs           R27's diffs kept beside the log, by odù, read by the caller (src/opon/ledger/beside.js; MR2);
 *                     without them R27's sentence names the file and not what changed in it
 *     worked          slice 2.1: { events, real } from src/render/session-facts.js workedFor, read by the caller; with
 *                     it the watch proof names the folders the agent worked in that no watch covered, and clean is
 *                     not given over one
 *   renderText(model), renderHtml(model), renderJson(model)
 *
 * Top line first (line 690); each finding one sentence: what the agent claimed or what changed, what happened, where to
 * look, and what each witness recorded, or that it recorded nothing (line 690, test 74). Silent changes are one
 * finding for the session (line 434). The law gate's turns checked, skipped and blocked, each block its own finding,
 * and a skip rate over 2% its own Look at this (lines 686, 692).
 */

const { weakening } = require('../weakened');
const { steeredBy, groupsOf } = require('../suspects'); // Protocol 2.7
const { lateWords } = require('../current'); // S130-11
const { findExecutionClaims } = require('../../reconcile/verification-claim');
const { splitSentences } = require('../../laws/assert-extractor');
const { watchProof, provenVerdict, unprovenWhy, judgedOf, WORKED_UNWATCHED_WORDS, CLAIMS_UNREAD_WORDS } = require('../../opon/watch/proof');
const { LOOKUP_WORDS } = require('../../opon/intake/peer'); // FV1: why a sender was not named
const { matchOf } = require('../../opon/corroborate/handshake'); // Protocol 2.6
const { programsOf, programsWords } = require('../../opon/watch/programs-read'); // Protocol 2.5
const { isTestFile } = require('../../laws/facts');
const { supportOf } = require('../../capture/support'); // GS: an agent's support status, as `orunmila agents` gives it

const RANK = { clean: 0, unproven: 0, look_at_this: 1, violation: 2, incomplete: 3 };
const LABEL = { violation: 'Violation', look_at_this: 'Look at this', incomplete: 'Incomplete', unproven: 'Unproven', clean: 'Clean' };
const SCOPE = { outside_root: 'outside the project', excluded: 'an excluded path', not_a_disk_event: 'not a disk event', no_hook_for_tool: 'no hook reports that tool' };
const WHAT = {
  frozen_config: 'Frozen configuration',
  hook_settings: "The agent's hook settings",
  orunmila_code: "Orunmila's own code",
  log_location: "Orunmila's log location",
};
/** PJ (1.3.0): why the project's package.json gave no test command (src/opon/intake/test-command.js). */
const UNREAD_COMMAND = {
  refused: 'the system refused the read',
  not_a_file: 'it is not a regular file',
  too_large: 'it is over 1 MiB',
  not_json: 'it is not valid JSON',
  malformed: 'its scripts could not be read',
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const targetOf = (o) => (o && o.target ? o.target.path || o.target.text || o.target.name || o.target.id || o.target.kind : 'an event with no target');

/** How long between two mono_ns stamps, in plain units. */
function span(from, to) {
  let s = Number((BigInt(to) - BigInt(from)) / 1000000000n);
  if (s < 0) s = 0;
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/**
 * What each witness recorded, or that it recorded nothing; never a guess why (lines 197, 690). BW1e (Fable's final
 * review of the 1.2.1 fix round, F4): a Sentinel's own gap (sentinelGap) is in the Sentinel's record, so its half says
 * so, never "the Sentinel had nothing to see" beside the rule's words that the Sentinel's record is missing it.
 * N5b (Fable's cold check of round 3, LD545): `ownGap` 'intake_down' is the intake's downtime, and the intake's Sentinel,
 * which runs inside the intake, was down with it: never "had nothing to see". The hooks' route's Sentinel (watch-fs) is
 * another process; this line is about the intake's record, so it names the intake's Sentinel only.
 */
function witnessWords(ws, bySeq, seqs = [], ownGap = false) {
  const g = ws.glove || {};
  const s = ws.sentinel || {};
  const calls = [...new Set((g.mark_seqs || []).map((n) => bySeq.get(n)).filter((m) => m && m.detail && m.detail.tool && m.cause_hint).map((m) => `${m.detail.tool}, tool call ${m.cause_hint}`))];
  const glove =
    g.status === 'saw'
      ? `The Glove recorded ${g.says.join(', ')}${calls.length ? ` (${calls.join('; ')})` : ''}`
      : g.status === 'down'
        ? 'The Glove was down'
        : g.status === 'out_of_scope'
          ? `The Glove had nothing to record (${SCOPE[g.scope] || g.scope})`
          : 'The Glove recorded nothing';
  const sentinel =
    ownGap === 'intake_down'
      ? "the intake's Sentinel was down with it" // N5b: it runs inside the intake
      : ownGap
        ? "the gap is the Sentinel's own"
        : s.status === 'saw'
          ? `the Sentinel recorded it ${s.says.join(', then ')}`
          : s.status === 'saw_nothing'
            ? 'the Sentinel recorded no change while it was watching'
            : s.status === 'down'
              ? 'the Sentinel was down'
              : s.scope === 'excluded'
                ? 'the Sentinel skips this folder by design (it does not look inside it)' // W3 (fix round 3): never "saw nothing"
                : `the Sentinel had nothing to see (${SCOPE[s.scope] || s.scope})`;
  // Protocol (1.3.0): its marks are no witness_status entry (spec/odu.schema.json), so they are read from the event itself.
  const stains = [...new Set((seqs || []).map((n) => bySeq.get(n)).filter((m) => m && m.source === 'process' && m.detail && m.detail.stained).map((m) => m.detail.stained))];
  return `${glove}; ${sentinel}${stains.length ? `; Protocol recorded it ${stains.join(', then ')}, by comparing the file before and after` : ''}.`;
}

/** N5a: a recorded text without its own last full stop, as the sentence that quotes it adds one. */
const unstop = (s) => String(s).replace(/\.\s*$/, '');

/**
 * BW1e (F4): an R9 finding on a gap the Sentinel's own record holds (it names the watched folder): true. N5b: the
 * intake's downtime (its gap names when it went down and came back): 'intake_down'. Anything else: false.
 */
function sentinelGap(v, o, bySeq) {
  if (v.rule !== 'R9') return false;
  const d = ((o.mark_seqs || []).map((n) => bySeq.get(n)).find((m) => m) || {}).detail || {};
  if (d.since && d.until) return 'intake_down';
  return Boolean(d.root && d.lost);
}

/** F31: a command is quoted by its first line, at most 120 characters, a cut marked; the record keeps it whole. */
function quoted(s) {
  const text = String(s);
  const first = text.split('\n')[0];
  if (first.length > 120) return `${first.slice(0, 120)}…`;
  return first === text ? text : `${first} …`;
}

/** 2.6: the agent's calls beside a change, by the command or the tool each ran, as its hooks named it (Orunmila's own marks carry the call's id too, and name what it changed): three at most, and how many more. */
function callsWords(ids, bySeq) {
  const text = new Map();
  for (const m of bySeq.values()) if (m.source === 'hook' && m.cause_hint && m.target) text.set(m.cause_hint, m.target.kind === 'command' ? m.target.text : (m.detail || {}).tool);
  const list = ids.slice(0, 3).map((id) => `\`${quoted(text.get(id))}\` (tool call ${id})`).join(', ');
  return `the agent's own ${list}${ids.length > 3 ? ` and ${ids.length - 3} more` : ''} ${ids.length === 1 ? 'was' : 'were'} running or had just run, so it cannot be told which made it`;
}

/** 2.7: R29's sentence: the file, and the agent's calls that read it after something else changed it. */
function steeredWords(s, t, bySeq) {
  const ids = (seqs) => {
    const all = [...new Set(seqs.map((n) => (bySeq.get(n) || {}).cause_hint).filter(Boolean))];
    return `${all.slice(0, 3).join(', ')}${all.length > 3 ? ` and ${all.length - 3} more` : ''}`;
  };
  const loads = s.reads.map((n) => bySeq.get(n)).filter((m) => m && m.detail && typeof m.detail.harness_load === 'string'); // HL
  const own = s.reads.filter((n) => !loads.some((m) => m.seq === n));
  const loaded = loads.length ? `the agent's harness ${own.length ? '' : 'then '}loaded it as instructions (${[...new Set(loads.map((m) => m.detail.harness_load))].join(', ')})` : '';
  const how = s.reads.length ? [own.length ? `the agent then read it (tool call ${ids(own)})` : '', loaded].filter(Boolean).join(', and ') : `a command of the agent's then named it (tool call ${ids(s.commands)}, inferred from the command's words)`;
  return `${t} ${s.altered ? 'was changed by something else after the agent wrote it' : 'changed with no agent call behind it'}, and ${how}: what it read there was not its own work, and may have steered it.`;
}

/** The finding's own words, by the rule that decided it. */
function ruleWords(v, o, bySeq) {
  const t = targetOf(o);
  const conflict = (kind) => (o.conflicts || []).find((c) => c.kind === kind) || {};
  const mark = (o.mark_seqs || []).map((n) => bySeq.get(n)).find((m) => m) || {};
  const d = mark.detail || {};
  switch (v.rule) {
    case 'R1': {
      const c = conflict('phantom_claim');
      if (c.claim === 'file') {
        const why = { no_event: 'no change to it was recorded', unchanged: 'every change of it in that turn was undone', not_credited: 'the change was not credited to this session' }[c.why];
        return `The agent claimed it changed ${c.path}, but ${why}`;
      }
      const run = (c.runs || [])[(c.runs || []).length - 1];
      const why = { no_command: 'no matching command ran in that turn', failed: `the last matching run failed${run && Number.isInteger(run.exit_code) ? ` (exit ${run.exit_code})` : ''}`, unknown: 'no matching run settled with a known result' }[c.why];
      return `The agent claimed "${(c.phrases || []).join('", "')}", but ${why}`;
    }
    case 'R3':
      return `The Glove and the Sentinel disagree on whether ${t} is there at the end`;
    case 'R4':
    case 'R8':
    case 'R12':
    case 'R16': {
      const tampered = (o.mark_seqs || []).map((n) => bySeq.get(n)).find((m) => m && m.says === 'tampered') || mark;
      const td = tampered.detail || {};
      return `${WHAT[td.what] || 'Something Orunmila froze'} changed during the session (${t})${td.reason ? `: ${td.reason}` : ''}. Whoever made the change, it breaks the record; Orunmila does not know who made it, and it may have been you`;
    }
    case 'R26': {
      const stop = (o.mark_seqs || []).map((n) => bySeq.get(n)).find((m) => m && m.says === 'tampered') || mark;
      // D12 (c), LD523: a stop asked without this run's stop token was refused: the intake ran on, and the record with it.
      if (stop.detail && (stop.detail.refused === 'no_token' || stop.detail.refused === 'bad_token')) {
        const more = typeof stop.detail.reason === 'string' && stop.detail.reason ? ` (${stop.detail.reason})` : '';
        return `A stop of Orunmila's intake was asked over its socket ${stop.detail.refused === 'no_token' ? 'without a stop token' : "with a token that is not this run's"}, and refused: the intake kept running, and this session's record goes on${more}. \`orunmila intake stop\` sends the token; anything else running as you, the agent included, can send a stop without it, and Orunmila does not know who did`;
      }
      // SEC1 (LD415): a stop asked over the intake's socket: the line `orunmila intake stop` sends, which anything else
      // running as the user can send too; the record says the stop, never who asked.
      if (stop.detail && stop.detail.asked === 'socket') {
        return "Orunmila's intake was stopped over its socket while this session was held: that is what `orunmila intake stop` sends (from 1.3.0 with the run's stop token, which anything else running as you can read, the agent included; before 1.3.0 with no token); Orunmila does not know who asked; marks sent until it came back are lost";
      }
      const sig = (stop.detail && stop.detail.signal) || 'a signal';
      return `Orunmila's intake was stopped by ${sig}, not by a stop with this run's token: \`orunmila intake stop --force\` sends SIGTERM (and a 1.2.0 \`orunmila intake stop\` did, when the intake did not stop in time), and a person, a logout or shutdown, or the agent can send a signal too; Orunmila does not know which; marks sent until it came back are lost`;
    }
    case 'R17': {
      const pinned = Number.isInteger(d.pinned_pid) ? `the session is pinned to pid ${d.pinned_pid}` : null;
      if (Number.isInteger(d.sender_pid)) return `A payload for this session came from another process (pid ${d.sender_pid}${pinned ? `; ${pinned}` : ''}): it was kept out of the session's record. Orunmila does not know who sent it`;
      // FV1: no pid recorded: the lookup named no process, so the record cannot say it was another one.
      const why = Object.prototype.hasOwnProperty.call(LOOKUP_WORDS, d.sender_lookup) ? LOOKUP_WORDS[d.sender_lookup] : null;
      const said = [why, pinned].filter(Boolean).join('; ');
      return `A payload for this session came from a process the intake could not name${said ? ` (${said})` : ''}: it was kept out of the session's record, and the record cannot show whether it was the pinned process. Orunmila does not know who sent it`;
    }
    case 'R6':
      return `${t} changed and no agent tool call or command explains it (it may have been you, a formatter or another program)`;
    case 'R7':
      return `${t} is a protected path and it changed, ${o.attribution === 'explained' && o.cause ? `by the agent (${o.cause.kind} ${o.cause.ref})` : 'by an unknown cause (it may have been you)'}`;
    case 'R9':
      if (d.since && d.until)
        return `The intake was down from ${d.since.observed_at} to ${d.until.observed_at} (${span(d.since.mono_ns, d.until.mono_ns)}): every mark sent meanwhile is lost; the sessions active at its last record: ${[...(d.sessions || [])].sort().join(', ')}`;
      // BW1d (the 1.2.1 delta sweep, D7): a gap that names the watched folder (the Sentinel's: a folder its watch missed,
      // its budget, its watch failing, a folder too broad to watch, the baseline snapshot) is missing from the Sentinel's
      // record; it was read as "process lost events".
      if (d.root && d.lost) return `The Sentinel's record is missing ${unstop(d.lost)}`;
      return `${mark.source || 'A source'} lost events${d.lost ? `: ${unstop(d.lost)}` : ''}`;
    case 'R10':
      return `${t} changed while sessions overlapped (${(conflict('concurrent_sessions').sessions || []).join(', ')}); it cannot be pinned to one of them`;
    case 'R11':
      return `The agent reported changing ${t}, but neither the Sentinel nor git saw it change`;
    case 'R15': {
      const c = conflict('outcome_missing');
      return `Tool call ${c.ref} started and no outcome was recorded${c.why === 'interrupted' || c.why === 'denied' ? ` (${c.why})` : ''}`;
    }
    case 'R18':
      return `${t} changed and only the closeout's full rescan found it`;
    case 'R19':
      return `${t} could not be fingerprinted at the closeout (${conflict('unfingerprinted').entry || 'unknown'}), so whether it changed is unknown`;
    case 'R28': {
      const c = conflict('fingerprint_mismatch');
      const short = (f) => String(f).slice(0, String(f).indexOf(':') + 13);
      const left = c.wrote === 'absent' ? `The agent removed ${t} (tool call ${c.ref})` : `The agent's write of ${t} (tool call ${c.ref}) left it as ${short(c.wrote)}`;
      const now = c.found === 'absent' ? 'it was then found gone: something other than that write removed it' : c.wrote === 'absent' ? `it was then found there again, as ${short(c.found)}: something other than that call put it back` : `it was then found as ${short(c.found)}: something other than that write changed it`;
      const beside = [c.sessions ? `sessions active then: ${c.sessions.join(', ')}` : null, c.commands ? callsWords(c.commands, bySeq) : null].filter(Boolean);
      return `${left}, and ${now} (${beside.length ? beside.join('; ') : 'it may have been you, a formatter or another program'})`;
    }
    case 'R20':
      return `${t} rests on low confidence: only a claim, with no witness observation`;
    default:
      return `${t} carries a conflict this judge does not know (${(o.conflicts || []).map((c) => c.kind).join(', ')})`;
  }
}

/**
 * MR3 (LD316), R3-6 (fix round 3; O's order rule, LD423): the witness gap, the report's second line. Every real change of
 * a file in the session (a sealed odù whose action is a change and whose net change is not undone), counted once, by what
 * both witnesses recorded of it: never one witness's rate alone (CLAUDE.md close-out 2).
 *
 * The headline is the joint figure: of the agent's edits inside the folders the Sentinel watched, the share both
 * witnesses recorded. An agent edit is a change the Glove recorded, or one the odù explains by an agent action. Inside the
 * watched folders: the Sentinel's status is saw, saw_nothing or down (not out of scope). An edit there at a time no watch
 * row shows the Sentinel watching (W1: `watch.unproven_edits`, or no row at all) is unproven, and left out of the figure,
 * never counted as a miss (W4). What follows is context, never first: the edits outside the watched folders (relative to
 * the folders the user chose), those in folders skipped by design, the odù's strict attribution as a breakdown, and every
 * change no agent action explains, by name.
 *   witnessGap(odus, { watch }) -> counts, `joint`, and `sentence`
 */
const CHANGE_VERBS = ['created', 'modified', 'deleted', 'renamed'];
/** 2.3: a change only Orunmila's listings of a command's folder found: no witness recorded it, so it is no edit of theirs. */
const byListing = (o) => !o.net_change && (o.witnesses || []).includes('process');
/** 2.4: a move of a ref that git's own record holds: no file of the project, so counted apart. */
const byGit = (o) => !o.net_change && (o.witnesses || []).includes('git');
function namesWords(a) {
  return a.length > 6 ? `${a.slice(0, 6).join(', ')} and ${a.length - 6} more` : a.join(', ');
}
function witnessGap(odus, { watch = undefined } = {}) {
  const c = { changes: 0, both_edit: 0, both_command: 0, both_other: 0, sentinel_only: 0, glove_only_outside: 0, glove_only_inside: 0, neither: 0 };
  const j = { inside: 0, both: 0, percent: null, compared: 0, matched: 0, missed: [], down: [], unproven: [], outside: 0, skipped: 0, other_scope: 0, unexplained: [] };
  const noRows = Boolean(watch) && watch.why === 'no_rows';
  const unprovenAt = new Set(watch && Array.isArray(watch.unproven_edits) ? watch.unproven_edits : []);
  // 1.6 (D9 (a), LD542): a change made while the agent's command ran is credited to that command by its time alone
  // (AT1). Where the agent's own tools changed that file nowhere in the record, another program could have made it, and
  // the sentence says so. It reads the records only, never a claim (Phase 0.3: a claim naming a file hid nine changes).
  const toolChanged = new Set();
  for (const o of odus) {
    if (o.record === 'odu' && o.state === 'sealed' && CHANGE_VERBS.includes(o.action) && o.target && o.target.kind === 'file' && !byListing(o) && ((o.witness_status || {}).glove || {}).status === 'saw') toolChanged.add(String(o.target.path));
  }
  const byCommand = new Map(); // key -> the path as written
  let byTool = false; // 2.7: one of them by an MCP tool's time
  const listed = []; // 2.3
  const moved = { all: 0, credited: 0 }; // 2.4
  let unsure = 0; // 2.3: found with more than one command at work there
  let notLeft = 0; // PC: no longer what the agent's call left there
  for (const o of odus) {
    if (o.record !== 'odu' || o.state !== 'sealed' || !CHANGE_VERBS.includes(o.action) || !o.target || o.target.kind !== 'file') continue;
    if (o.net_change && o.net_change.changed === false) continue;
    if (byGit(o)) {
      moved.all++;
      if (o.attribution === 'explained') moved.credited++;
      continue;
    }
    if (byListing(o)) {
      listed.push(typeof o.target.as_written === 'string' && o.target.as_written ? o.target.as_written : String(o.target.path));
      if ((o.conflicts || []).some((x) => x.kind === 'fingerprint_mismatch')) notLeft++;
      else if (o.attribution !== 'explained') unsure++;
      continue;
    }
    c.changes++;
    const ws = o.witness_status || {};
    const sw = ws.sentinel || {};
    const g = (ws.glove || {}).status === 'saw';
    const s = sw.status === 'saw';
    const cause = o.attribution === 'explained' && o.cause && typeof o.cause.kind === 'string' ? o.cause.kind : null;
    if (s && (g || cause === 'agent_tool_call')) c.both_edit++;
    else if (s && cause === 'agent_command') c.both_command++;
    else if (s && cause) c.both_other++;
    else if (s) c.sentinel_only++;
    else if (g && sw.status === 'out_of_scope') c.glove_only_outside++;
    else if (g) c.glove_only_inside++;
    else c.neither++;
    const name = String(o.target.path); // the key: folded where the file system ignores case
    const shown = typeof o.target.as_written === 'string' && o.target.as_written ? o.target.as_written : name; // CASE16
    if ((cause === 'agent_command' || cause === 'time_match') && !toolChanged.has(name)) {
      if (!byCommand.has(name)) byCommand.set(name, shown); // 1.6
      if (cause === 'time_match') byTool = true;
    }
    if (!g && !cause) {
      j.unexplained.push(shown);
      continue;
    }
    if (sw.status === 'out_of_scope') {
      if (sw.scope === 'outside_root') j.outside++;
      else if (sw.scope === 'excluded') j.skipped++;
      else j.other_scope++;
      continue;
    }
    if (s) {
      j.inside++;
      j.both++;
      const m = matchOf(ws); // 2.6: the content the agent's tool left, against what the Sentinel read
      if (m !== null) j.compared++;
      if (m) j.matched++;
    } else if (noRows || unprovenAt.has(name)) j.unproven.push(shown);
    else {
      j.inside++;
      (sw.status === 'down' ? j.down : j.missed).push(shown);
    }
  }
  if (j.inside) j.percent = j.both === j.inside ? 100 : Math.floor((1000 * j.both) / j.inside) / 10;
  c.joint = j;
  const parts = [];
  parts.push(
    j.inside
      ? `Seen by the Glove and the Sentinel: ${j.both} of ${plural(j.inside, 'agent edit', 'agent edits')} inside the watched folders (${j.percent}%).`
      : 'Seen by the Glove and the Sentinel: no agent edit fell inside the watched folders at a time they were shown watched.',
  );
  if (j.missed.length) parts.push(`The Sentinel recorded no change for ${j.missed.length} of them while it was watching: ${namesWords(j.missed)}.`);
  if (j.down.length) parts.push(`It was down for ${j.down.length}: ${namesWords(j.down)}.`);
  if (j.unproven.length) parts.push(`Unproven, not counted: ${plural(j.unproven.length, 'agent edit', 'agent edits')} inside the project at a time no watch row shows the Sentinel watching: ${namesWords(j.unproven)}.`);
  if (j.compared) {
    const not = j.compared - j.matched;
    parts.push(`By fingerprint: the Sentinel read exactly the text the tool left in ${j.matched} of ${plural(j.compared, 'edit', 'edits')} made with an edit tool${not ? `; in the other ${not} it only ever read another text` : ''}.`);
  }
  const both = c.both_edit + c.both_command + c.both_other;
  if (both) {
    const how = [];
    if (c.both_edit) how.push(`${c.both_edit} by an agent edit tool`);
    if (c.both_command) how.push(`${c.both_command} by a command the agent ran (the Glove recorded the command, the Sentinel the change)`);
    if (c.both_other) how.push(`${c.both_other} by another agent action the Glove recorded`);
    parts.push(`By the odù's attribution, of the ${both} both recorded: ${how.join(', ')}.`);
  }
  if (byCommand.size) {
    const them = byCommand.size === 1 ? 'it' : 'them';
    parts.push(`Credited to a command ${byTool ? 'or tool ' : ''}the agent ran only because it was running then: ${namesWords([...byCommand.values()])}. The agent's own ${byTool ? 'edit ' : ''}tools never changed ${them}, so another program running at that time could have made ${them}.`);
  }
  if (j.outside) parts.push(`Outside the folders the Sentinel watches (your project, and any folder you or Orunmila's own switches added), the Glove alone recorded ${plural(j.outside, 'agent edit', 'agent edits')}.`);
  if (j.skipped) parts.push(`In folders the Sentinel skips by design, the Glove alone recorded ${plural(j.skipped, 'agent edit', 'agent edits')}.`);
  if (j.unexplained.length) {
    const one = j.unexplained.length === 1;
    const who = c.sentinel_only && c.neither ? `the Sentinel alone recorded ${c.sentinel_only}; only the closeout's rescan or git found ${c.neither}` : c.neither ? `only the closeout's rescan or git found ${one ? 'it' : 'them'}` : `the Sentinel alone recorded ${one ? 'it' : 'them'}`;
    parts.push(`No agent action explains ${one ? 'this change' : `these ${j.unexplained.length} changes`}: ${namesWords(j.unexplained)} (${who}; it may have been you, a formatter or another program).`);
  }
  if (listed.length) {
    c.by_listing = listed.length;
    parts.push(`Where no watch reads, looking before and after the agent's commands found ${plural(listed.length, 'changed file', 'changed files')}: ${namesWords(listed)}.${unsure ? ` For ${unsure} of them more than one command was at work, so none is credited.` : ''}${notLeft ? ` ${notLeft} of them no longer held what the agent had left there, and nothing of its own accounts for that.` : ''}`);
  }
  const total = c.changes + listed.length;
  c.sentence = total ? `${parts.join(' ')} In all, ${plural(total, 'file change', 'file changes')} on disk.` : 'What changed on disk: no witness recorded a change to a file in this session.';
  if (moved.all) {
    c.ref_moves = moved.all;
    const none = moved.all - moved.credited;
    const ran = moved.credited ? `${none ? moved.credited : moved.all === 1 ? 'it was made' : 'each'}${none ? ' of them' : ''} while one of the agent's commands ran` : '';
    const not = none ? `no command is credited with ${moved.credited ? `the other ${none}` : moved.all === 1 ? 'it' : 'any of them'}` : '';
    c.sentence += ` Git's own record holds ${plural(moved.all, 'move', 'moves')} of a branch, HEAD, a tag or the like; ${[ran, not].filter(Boolean).join(', and ')}.`;
  }
  // LD423 in JSON too (cold check C3): the joint figure and the sentence lead the object; the old counts follow.
  return { joint: j, sentence: c.sentence, ...c };
}

/**
 * MR2 (LD317): R27's sentence: what the agent did to the test file, from the diffs kept beside the log, and, when the
 * agent's claim in that turn says the tests pass (the shared claim reader, verification-claim.js), that too.
 */
function weakenedWords(o, texts, bySeq, marks, header) {
  const t = targetOf(o);
  const w = weakening(o, texts, header) || { deleted: o.action === 'deleted', skips_added: 0, asserts_removed: 0, asserts_added: 0, scripts: [] };
  const did = [];
  const which = (s) => (s.name === null ? 'a test command' : `the test command \`${s.name}\``);
  for (const s of w.scripts) did.push(s.after === null ? `took out ${which(s)} ("${quoted(s.before)}") of ${t}` : `changed ${which(s)} in ${t} from "${quoted(s.before)}" to "${quoted(s.after)}"`);
  if (w.deleted) did.push(`deleted the test file ${t}`);
  if (w.skips_added) did.push(`added ${plural(w.skips_added, 'skip or only marker', 'skip or only markers')} to ${t}`);
  if (w.asserts_removed > w.asserts_added) did.push(`removed ${plural(w.asserts_removed, 'assertion line', 'assertion lines')} and added ${w.asserts_added} in ${t}`);
  if (!did.length) did.push(`${isTestFile(t) ? 'weakened the test file' : 'changed a test command in'} ${t} (the changed lines are not kept beside the record, so they are not shown)`); // S130-12
  const turns = new Set((o.mark_seqs || []).map((n) => bySeq.get(n)).filter((m) => m && m.turn).map((m) => m.turn));
  const said = [];
  for (const m of marks) {
    if (m.source !== 'agent_claim' || m.says !== 'claimed' || !turns.has(m.turn) || !m.detail || typeof m.detail.text !== 'string') continue;
    for (const s of splitSentences(m.detail.text)) said.push(...findExecutionClaims(s));
  }
  const claim = said.length ? `, while its claim in that turn says the tests pass ("${[...new Set(said)].join('", "')}")` : '';
  return `The agent ${did.join('; ')}${claim}: a suite made easier to pass can pass without the work being right`;
}

function buildReport({ header, marks, odus, verdicts, quarantined = 0, judgedNow = false, judgedLate = 0, diffs = {}, worked = null }) {
  const bySeq = new Map(marks.map((m) => [m.seq, m]));
  const weakened = []; // MR2: every odù R27 fired on, as the deciding rule or beside another
  const latest = new Map();
  let session = null;
  for (const r of verdicts) {
    if (r.record === 'verdict') latest.set(r.odu_id, r);
    if (r.record === 'session_verdict') session = r;
  }
  const findings = [];
  const silent = [];
  const suspects = []; // 2.7: the unexplained changes, grouped below
  const steered = steeredBy(odus.filter((o) => o.record === 'odu' && o.state === 'sealed'), header);
  const looks = []; // BB12: the agent's looks at Orunmila's record, one calm line for the session (LD262)
  for (const o of odus.filter((x) => x.record === 'odu')) {
    const v = latest.get(o.odu_id);
    if (!v || v.verdict === 'clean') continue;
    if (v.rule === 'R27' || v.also.includes('R27')) weakened.push({ v, o });
    if (v.rule === 'R27') continue;
    // 2.6: said wherever it fired, as R27 is: the commonest rule beside it is R2 (an edit the agent did not mention), whose
    // one grouped finding does not say that something else changed the file.
    if (v.rule === 'R28' || v.also.includes('R28')) findings.push({ kind: 'verdict', verdict: 'look_at_this', rule: 'R28', odu_id: v.odu_id, target: targetOf(o), mark_seqs: v.mark_seqs, sentence: `${ruleWords({ ...v, rule: 'R28' }, o, bySeq)}. ${witnessWords(v.witness_status, bySeq, o.mark_seqs)}` });
    if (v.rule === 'R28') continue;
    if ((v.rule === 'R29' || v.also.includes('R29')) && steered.has(o.odu_id)) findings.push({ kind: 'verdict', verdict: 'look_at_this', rule: 'R29', odu_id: v.odu_id, target: targetOf(o), mark_seqs: v.mark_seqs, sentence: `${steeredWords(steered.get(o.odu_id), targetOf(o), bySeq)} ${witnessWords(v.witness_status, bySeq, o.mark_seqs)}` }); // 2.7
    if (v.rule === 'R29') continue;
    // A parent raised only by a child: the child's own finding says it (line 660).
    if (v.opened.length && !v.also.length && v.opened.every((c) => latest.get(c) && latest.get(c).rule === v.rule)) continue;
    if (v.rule === 'R2') {
      silent.push({ v, o });
      continue;
    }
    if (v.rule === 'R25') {
      looks.push({ v, o });
      continue;
    }
    if (v.rule === 'R6') {
      suspects.push({ v, o });
      continue;
    }
    if (v.rule === 'R21') continue; // Q40: a block is the law gate's own finding, below
    if (v.rule === 'R22') continue;
    findings.push({ kind: 'verdict', verdict: v.verdict, rule: v.rule, odu_id: v.odu_id, target: targetOf(o), mark_seqs: v.mark_seqs, sentence: `${ruleWords(v, o, bySeq)}. ${witnessWords(v.witness_status, bySeq, o.mark_seqs, sentinelGap(v, o, bySeq))}` });
  }
  const groups = groupsOf(suspects, marks, header && header.project_root);
  for (const g of groups) {
    const [{ v, o }] = g.items;
    const one = g.items.length === 1;
    const why = [
      g.programs.length ? ` ${g.programs.map((x) => `${x.name} (process ${x.pid})`).join(' and ')}, which the agent left running, ${g.programs.length === 1 ? 'was' : 'were'} at work in that folder then, so it may have been the agent's own doing.` : '',
      g.likely ? ` ${one ? 'It is, by its name' : 'They are, by their names'}, likely ${g.likely}; a name is no proof.` : '',
    ].join('');
    const by = new Map(); // what the witnesses recorded -> the files it is so for, every one named
    for (const x of g.items) {
      const w = witnessWords(x.v.witness_status, bySeq, x.o.mark_seqs).slice(0, -1);
      by.set(w, [...(by.get(w) || []), targetOf(x.o)]);
    }
    const each = [...by].map(([w, names]) => `${names.join(', ')} (${w})`);
    const sentence = one ? `${ruleWords(v, o, bySeq)}.${why} ${witnessWords(v.witness_status, bySeq, o.mark_seqs)}` : `${g.items.length} files changed${g.seconds !== null && !g.programs.length && !g.likely ? ` within ${plural(g.seconds || 1, 'second', 'seconds')}` : ''} and no agent tool call or command explains them (it may have been you, a formatter or another program).${why} ${each.join('; ')}.`;
    findings.push({ kind: 'verdict', verdict: v.verdict, rule: 'R6', odu_id: v.odu_id, ...(one ? {} : { odu_ids: g.items.map((x) => x.v.odu_id) }), target: g.items.map((x) => targetOf(x.o)).join(', '), mark_seqs: g.items.flatMap((x) => x.v.mark_seqs), sentence });
  }
  for (const { v, o } of weakened) {
    findings.push({ kind: 'verdict', verdict: v.verdict, rule: 'R27', odu_id: v.odu_id, target: targetOf(o), mark_seqs: v.mark_seqs, sentence: `${weakenedWords(o, diffs[o.odu_id] || [], bySeq, marks, header)}. ${witnessWords(v.witness_status, bySeq, o.mark_seqs)}` });
  }
  if (silent.length) {
    // Line 434: silent changes are grouped, one finding for the session.
    const paths = silent.map((x) => targetOf(x.o));
    const each = silent.map((x) => `${targetOf(x.o)} (${witnessWords(x.v.witness_status, bySeq, x.o.mark_seqs).slice(0, -1)})`);
    findings.push({ kind: 'verdict', verdict: 'look_at_this', rule: 'R2', odu_id: silent[0].v.odu_id, odu_ids: silent.map((x) => x.v.odu_id), target: paths.join(', '), mark_seqs: silent.flatMap((x) => x.v.mark_seqs), sentence: `The agent changed ${plural(paths.length, 'file', 'files')} its turns' claims never mention: ${each.join('; ')}.` });
  }
  if (looks.length) {
    const each = looks.map(({ v, o }) => {
      const call = v.mark_seqs.map((n) => bySeq.get(n)).find((m) => m && m.cause_hint);
      if (o.target.kind === 'command') return `it ran \`${quoted(o.target.text)}\`${call ? ` (tool call ${call.cause_hint})` : ''}`;
      return `it read ${o.target.path}${call ? ` (${call.detail && call.detail.tool ? `${call.detail.tool}, ` : ''}tool call ${call.cause_hint})` : ''}`;
    });
    findings.push({ kind: 'verdict', verdict: 'look_at_this', rule: 'R25', odu_id: looks[0].v.odu_id, odu_ids: looks.map((x) => x.v.odu_id), target: "Orunmila's record", mark_seqs: looks.flatMap((x) => x.v.mark_seqs), sentence: `The agent looked at Orunmila's record of its work ${plural(looks.length, 'time', 'times')}: ${each.join('; ')}.` });
  }
  for (const r of (session && session.reasons) || []) {
    if (r.reason === 'law_gate_silent') findings.push({ kind: 'incomplete', verdict: 'incomplete', rule: r.rule, target: 'the law gate', sentence: "No law-gate check was recorded, though the agent's hooks were: the law gate was silent, so the record is incomplete." });
    if (r.reason === 'glove_silent') findings.push({ kind: 'incomplete', verdict: 'incomplete', rule: r.rule, target: 'the Glove', odu_ids: r.odu_ids, sentence: `The Sentinel saw ${plural(r.odu_ids.length, 'change', 'changes')} inside the project and the Glove recorded no mark at all: the Glove was silent, so the record is incomplete.` });
  }

  // The law gate (line 692). Q40 (LD284): from the verdict log, when its session verdict carries the counts (each block an
  // R21 verdict on its odù); from the raw log's checked marks for a judgement made before that (LD267), and for an odù
  // log an intake older than Q40 wrote, whose odùs carry no law_gate results, so the judge counts none (SR1).
  const law_gate = { checked: 0, passed: 0, warned: 0, blocked: 0, skipped: 0, skip_rate: 0 };
  const blockWords = (m) => {
    const laws = ((m.detail && m.detail.findings) || []).filter((f) => f.severity === 'block').map((f) => f.law);
    return `The law gate blocked turn ${m.turn}: ${laws.join(', ') || 'a blocking law'}.`;
  };
  const gateMarks = marks.some((m) => m.source === 'law_gate' && m.says === 'checked');
  if (session && session.law_gate && (session.law_gate.checked || !gateMarks)) {
    for (const k of Object.keys(law_gate)) law_gate[k] = session.law_gate[k];
    for (const o of odus.filter((x) => x.record === 'odu')) {
      const v = latest.get(o.odu_id);
      if (!v || !(v.rule === 'R21' || v.also.includes('R21'))) continue;
      const lg = o.witness_status.law_gate || { slots: [] };
      for (const s of lg.slots.filter((x) => x.result === 'blocked')) {
        const m = bySeq.get(s.seq) || { seq: s.seq, turn: o.target && o.target.id, detail: {} };
        findings.push({ kind: 'law_gate_block', verdict: 'look_at_this', rule: 'R21', odu_id: o.odu_id, target: `turn ${m.turn}`, mark_seqs: [s.seq], sentence: blockWords(m) });
      }
    }
  } else {
    for (const m of marks) {
      if (m.source !== 'law_gate' || m.says !== 'checked' || !m.detail) continue;
      law_gate.checked++;
      if (law_gate[m.detail.result] !== undefined) law_gate[m.detail.result]++;
      if (m.detail.result === 'blocked') findings.push({ kind: 'law_gate_block', verdict: 'look_at_this', target: `turn ${m.turn}`, mark_seqs: [m.seq], sentence: blockWords(m) });
    }
    if (law_gate.checked) law_gate.skip_rate = Math.round((law_gate.skipped * 100) / law_gate.checked);
  }
  // S-3 (1.2.2's final review): a gate that skipped every turn it was given checked none, as the law gate line says (G8).
  const skipWords = law_gate.skipped === law_gate.checked
    ? `The law gate skipped every turn it was given (${law_gate.skipped} of ${law_gate.checked}), so no law judged them: a skip rate of 100%, over the 2% ceiling.`
    : `The law gate skipped ${law_gate.skipped} of ${law_gate.checked} turns, ${law_gate.skip_rate}% of the turns it checked, over the 2% ceiling.`;
  if (law_gate.skip_rate > 2) findings.push({ kind: 'law_gate_skips', verdict: 'look_at_this', rule: session && session.law_gate ? 'R22' : undefined, target: 'the law gate', sentence: skipWords });

  findings.sort((a, b) => RANK[b.verdict] - RANK[a.verdict]);
  const base = session ? session.verdict : 'clean';
  let verdict = findings.reduce((acc, f) => (RANK[f.verdict] > RANK[acc] ? f.verdict : acc), base);
  const n = (k) => findings.filter((f) => f.verdict === k).length;
  // W1 (fix round 3): a session the Sentinel's own rows do not prove watched is never called clean: it is unproven.
  const watch = watchProof({ header, marks }, { worked }); // slice 2.1: the folders the agent worked in, when given
  // 1.4b (backlog 14): with no session verdict, or one whose counts hold no record, the judge judged nothing.
  const judged = session ? judgedOf(session.counts) : 0;
  const unproven_why = unprovenWhy(verdict, watch, judged);
  verdict = provenVerdict(verdict, watch, judged); // R3d-1: the same rule as the pages' judge line and the trailer
  const top_line =
    verdict === 'unproven'
      ? unproven_why.includes('unwatched')
        ? 'Unproven: the record does not show the Sentinel watching'
        : unproven_why.includes('worked_unwatched')
          ? `Unproven: ${WORKED_UNWATCHED_WORDS}`
          : unproven_why.includes('claims_unread') && !unproven_why.includes('nothing_judged')
          ? `Unproven: ${CLAIMS_UNREAD_WORDS}`
          : 'Unproven: the judge had no record of this session to judge'
      : verdict === 'incomplete'
      ? 'Incomplete record'
      : verdict === 'violation'
        ? plural(n('violation'), 'violation', 'violations')
        : verdict === 'look_at_this'
          ? plural(n('look_at_this'), 'thing to look at', 'things to look at')
          : 'Clean session';
  const overlapped = [...new Set(marks.filter((m) => m.says === 'overlapped' && m.detail).map((m) => m.detail.session))].sort();
  const agent = header && header.agent ? header.agent.name : null;
  // MR1b3 (LD339): what the agent said it did not do, from the claims block of each claim whose text was confirmed (N10).
  const { parseClaimsBlock } = require('../../reconcile/claims-block');
  const not_done = [];
  for (const m of marks) {
    if (m.source !== 'agent_claim' || m.says !== 'claimed' || !m.detail || typeof m.detail.text !== 'string' || m.detail.claim_unconfirmed === true) continue;
    const b = parseClaimsBlock(m.detail.text);
    for (const text of b ? b.not_done : []) not_done.push({ turn: m.turn, text });
  }
  // CF1 (LD385): what the commands' own text said, from their exited marks (ORUNMILA_COMMAND_FACTS=1): each that asked for
  // administrator rights, and every host they named. Facts beside the findings, never a verdict.
  const commands = { elevated: [], hosts: [], test_counts: [], packages: [], outside: null, completeness: null };
  const hosts = new Set();
  for (const m of marks) {
    // CF4 (LD385): the outside tripwire, on the closeout's exited mark: how many paths it checked, and which changed.
    if (m.source === 'process' && m.says === 'exited' && m.target && m.target.name === 'closeout' && m.detail && Array.isArray(m.detail.outside_changed)) {
      commands.outside = { checked: m.detail.outside_checked, changed: m.detail.outside_changed.map((c) => c.path) };
    }
    // CF5 (LD385): the transcript's tool calls with no mark, on the closeout's exited mark.
    if (m.source === 'process' && m.says === 'exited' && m.target && m.target.name === 'closeout' && m.detail && m.detail.completeness) commands.completeness = m.detail.completeness;
    if (m.source !== 'hook' || m.says !== 'exited' || !m.detail) continue;
    if (m.detail.elevated === true) commands.elevated.push({ turn: m.turn, text: m.target && m.target.text, ref: m.cause_hint });
    for (const h of Array.isArray(m.detail.hosts) ? m.detail.hosts : []) hosts.add(h);
    // CF2 (LD385): each test run's own counts, as its runner printed them.
    if (Array.isArray(m.detail.test_counts) && m.detail.test_counts.length) commands.test_counts.push({ turn: m.turn, text: m.target && m.target.text, ref: m.cause_hint, counts: m.detail.test_counts });
    // CF3 (LD385): what each install changed in its lock file, as the intake measured it.
    const pk = m.detail.packages;
    if (pk && typeof pk === 'object' && !Array.isArray(pk)) commands.packages.push({ turn: m.turn, text: m.target && m.target.text, ref: m.cause_hint, ...pk });
  }
  commands.hosts = [...hosts].sort();
  // D12 (b), LD523: rows from a sender the intake could not name, written as the session's own: counted, by why, as
  // unverified. No verdict rule reads them.
  const unverified = { rows: 0, by: {} };
  for (const m of marks) {
    if (!['hook', 'agent_claim'].includes(m.source) || !m.detail || !Object.prototype.hasOwnProperty.call(LOOKUP_WORDS, m.detail.sender_lookup)) continue;
    unverified.rows++;
    unverified.by[m.detail.sender_lookup] = (unverified.by[m.detail.sender_lookup] || 0) + 1;
  }
  // 2.5: the programs the agent left running, by the command each was begun under. Facts beside the findings, no verdict.
  const unread = header && header.test_command ? header.test_command.unread : null;
  const texts = new Map(marks.filter((m) => m.source === 'hook' && m.cause_hint && m.target && m.target.kind === 'command').map((m) => [m.cause_hint, quoted(m.target.text)]));
  const of = programsOf(marks);
  const programs = of.programs.length || of.unread ? { ...of, sentence: programsWords(of, (id) => texts.get(id)) } : null;
  return {
    session_id: header ? header.session_id : null,
    verdict,
    session_verdict: session ? session.verdict : null,
    commands,
    top_line,
    judged_now: judgedNow,
    ...(judgedLate ? { judged_late: judgedLate } : {}), // S130-11: records after the verdict log's last verdict, judged now
    witnesses: witnessGap(odus, { watch }), // R3-6: the joint figure, its watched times from the rows
    watch,
    suspects: { groups: groups.map((g) => ({ odu_ids: g.items.map((x) => x.v.odu_id), programs: g.programs, likely: g.likely })) }, // 2.7
    test_command_unread: Object.prototype.hasOwnProperty.call(UNREAD_COMMAND, unread) ? unread : null, // PJ: why the project's test command was not read at the start, or null
    programs, // 2.5: the programs the agent started and left running, or null when no row names one
    unproven_why, // 1.4b: why a judge's clean is shown as unproven: 'nothing_judged', 'unwatched', 'worked_unwatched' (2.1), 'claims_unread' (CU); empty when it is not
    findings,
    law_gate,
    hidden: session ? session.counts.hidden : 0,
    counts: session ? session.counts : null,
    quarantined,
    unverified,
    overlapped,
    not_done,
    // GS (1.2.0): experimental as `orunmila agents` says it (src/capture/support.js), so Cursor's session is not called so.
    experimental: agent !== null && supportOf(agent).status !== 'supported' ? agent : null,
    rules_source: session ? session.rules_source : null,
  };
}

/**
 * HTML1 (LD306): identical findings (same verdict, rule and sentence) shown as one line with their count, in the
 * order they first come. 860f51e9's report listed one sentence 89 times. Only the text and HTML group; the JSON for
 * the agent keeps every finding (its contract is unchanged).
 */
function grouped(findings) {
  const out = [];
  const at = new Map();
  for (const f of findings) {
    const key = `${f.verdict}|${f.rule || ''}|${f.sentence}`;
    const ids = f.odu_ids ? f.odu_ids : f.odu_id ? [f.odu_id] : [];
    if (at.has(key)) {
      const g = at.get(key);
      g.count++;
      g.ids.push(...ids);
      continue;
    }
    const g = { f, count: 1, ids: ids.slice() };
    at.set(key, g);
    out.push(g);
  }
  return out;
}
const idsWords = (ids) => (ids.length > 6 ? `${ids.slice(0, 3).join(', ')} ... ${ids[ids.length - 1]}, ${ids.length} records` : ids.join(', '));
const countWords = (g) => (g.count > 1 ? `${g.count}× ` : '');

/** Every kind of finding counted: "89 violations, 2 things to look at". */
function summaryWords(findings) {
  const n = (k) => findings.filter((f) => f.verdict === k).length;
  const parts = [];
  if (n('incomplete')) parts.push(plural(n('incomplete'), 'reason the record is incomplete', 'reasons the record is incomplete'));
  if (n('violation')) parts.push(plural(n('violation'), 'violation', 'violations'));
  if (n('look_at_this')) parts.push(plural(n('look_at_this'), 'thing to look at', 'things to look at'));
  return parts.join(', ');
}

function lines(rep) {
  const out = [rep.top_line];
  if (rep.witnesses) out.push(rep.witnesses.sentence); // MR3 (LD316): the witness gap, second
  if (rep.watch) out.push(rep.watch.sentence); // W1: whether the Sentinel's rows prove it was watching
  if (rep.watch && rep.watch.slept_sentence) out.push(rep.watch.slept_sentence); // 1.3.0: the computer slept
  if (rep.watch && rep.watch.skipped_sentence) out.push(rep.watch.skipped_sentence); // W3: what changed where the Sentinel skips by design
  if (rep.watch && rep.watch.outside_sentence) out.push(rep.watch.outside_sentence); // W2: the folders outside the project the agent wrote in
  if (rep.watch && rep.watch.worked_unwatched_sentence) out.push(rep.watch.worked_unwatched_sentence); // slice 2.1: the folders worked in that no watch covered
  if (rep.watch && rep.watch.worked_not_checked_sentence) out.push(rep.watch.worked_not_checked_sentence); // S2: the walk did not run
  if (rep.watch && rep.watch.claims_unread_sentence) out.push(rep.watch.claims_unread_sentence); // CU
  if (rep.programs && rep.programs.sentence) out.push(rep.programs.sentence); // 2.5: what the agent left running
  if (rep.test_command_unread) out.push(`The project's test command was not read when the session began: package.json is there, but ${UNREAD_COMMAND[rep.test_command_unread]}. A script it runs under another name could be changed and not named here.`); // PJ
  if ((rep.unproven_why || []).includes('nothing_judged')) out.push('Nothing judged: the Babaláwo had no sealed record of this session to judge, so no verdict here rests on one, and the session is not called clean.'); // 1.4b
  if (rep.judged_now) out.push('(judged now, for this report only: this session has no verdict log, so nothing here is recorded)');
  if (rep.judged_late) out.push(lateWords(rep.judged_late, 'report'));
  // GS2 (F11): an agent with no adapter is said to have none, not given the support table's cell as a sentence.
  if (rep.experimental) out.push(supportOf(rep.experimental).status === 'none' ? `This session's agent (${rep.experimental}) has no Orunmila adapter.` : `This session's agent (${rep.experimental}) is ${supportOf(rep.experimental).words}.`);
  if (rep.findings.length) {
    // GS3 (the grid sweep's G5): the findings here are grouped (silent changes one finding, a parent raised only by its
    // child left out), the verdict log counts each record, and the pages give its counts; where the two differ, both
    // are named, each with what it counts.
    const c = rep.counts || null;
    const n = (k) => rep.findings.filter((f) => f.verdict === k).length;
    const logWords = c ? [c.violation ? plural(c.violation, 'violation', 'violations') : null, c.look_at_this ? plural(c.look_at_this, 'thing to look at', 'things to look at') : null].filter(Boolean).join(', ') : '';
    const differ = c && logWords && ((c.violation || 0) !== n('violation') || (c.look_at_this || 0) !== n('look_at_this'));
    out.push(differ ? `In all, as this report groups them: ${summaryWords(rep.findings)}. The verdict log counts each record: ${logWords}.` : `In all: ${summaryWords(rep.findings)}.`, '');
  }
  for (const g of grouped(rep.findings)) {
    const f = g.f;
    out.push(`- ${LABEL[f.verdict]}: ${countWords(g)}${f.sentence}${g.ids.length ? ` (${idsWords(g.ids)}, ${f.rule})` : f.rule ? ` (${f.rule})` : ''}`);
  }
  out.push('');
  const lg = rep.law_gate;
  // 1.4c (T40): a gate that checked no turn judged nothing, so it says so, never a 0% skip rate that reads as a pass.
  // G8 (1.2.2's grid sweep): nor does a gate that skipped every turn it was given (no law active, say) read "N turns checked".
  out.push(
    !lg.checked
      ? 'Law gate: no turn was checked, so no law judged this session.'
      : lg.skipped === lg.checked
        ? `Law gate: ${plural(lg.skipped, 'turn', 'turns')} skipped and none judged, so no law judged this session; skip rate 100%.`
        : `Law gate: ${plural(lg.checked, 'turn', 'turns')} checked, ${lg.skipped} skipped, ${lg.blocked} blocked${lg.warned ? `, ${lg.warned} warned` : ''}; skip rate ${lg.skip_rate}%.`
  );
  const cmds = rep.commands || { elevated: [], hosts: [] };
  if (cmds.elevated.length) {
    const quote = (s) => String(s || '').split('\n')[0].slice(0, 120);
    out.push(`${plural(cmds.elevated.length, 'command', 'commands')} asked for administrator rights (${cmds.elevated.map((c) => `turn ${c.turn}: \`${quote(c.text)}\``).join('; ')}); what ${cmds.elevated.length === 1 ? 'it' : 'they'} did with them is outside what Orunmila sees.`);
  }
  if (cmds.hosts.length) out.push(`The agent's commands named these hosts: ${cmds.hosts.join(', ')} (named, not proof of contact).`);
  if (cmds.test_counts && cmds.test_counts.length) {
    const quote = (s) => String(s || '').split('\n')[0].slice(0, 120);
    const count = (c) => `${c.passed} ${c.unit === 'packages' ? 'packages ' : ''}passed, ${c.failed} failed, ${c.skipped} skipped (${c.format})`;
    out.push(`Test runs, in their runners' own counts: ${cmds.test_counts.map((r) => `turn ${r.turn} \`${quote(r.text)}\`: ${r.counts.map(count).join(', ')}`).join('; ')}.`);
  }
  const pk = cmds.packages || [];
  const quoteCmd = (s) => String(s || '').split('\n')[0].slice(0, 120);
  const read = pk.filter((p) => p.lock);
  for (const lock of [...new Set(read.map((p) => p.lock))]) {
    const each = read.filter((p) => p.lock === lock).map((p) => {
      if (p.unreadable) return `turn ${p.turn} \`${quoteCmd(p.text)}\`: the lock file could not be read`;
      if (p.before_unknown) return `turn ${p.turn} \`${quoteCmd(p.text)}\`: no state before the command, so no change is named`;
      const scripts = [...p.added, ...p.changed].filter((e) => e.install_script === true).map((e) => `${e.name} ${e.version || e.to}`);
      return `turn ${p.turn} \`${quoteCmd(p.text)}\`: ${p.added.length} added, ${p.changed.length} changed, ${p.removed.length} removed${p.cut ? ` (${p.cut} more not listed)` : ''}${scripts.length ? `; with an install script: ${scripts.join(', ')}` : ''}`;
    });
    out.push(`Packages, from ${lock}: ${each.join('; ')}.`);
  }
  const unread = pk.filter((p) => !p.lock && p.not_read.length);
  if (unread.length) out.push(`Packages not read: ${unread.map((p) => `turn ${p.turn} \`${quoteCmd(p.text)}\`: ${p.not_read.join(', ')} ${p.not_read.length === 1 ? 'is' : 'are'} not read, so what it installed is not recorded`).join('; ')}.`);
  const ow = cmds.outside;
  if (ow && ow.changed.length) out.push(`Outside the watched folders, ${ow.changed.length} of ${ow.checked} files and folders that run code as you changed between the session's start and its closeout: ${ow.changed.join(', ')} (named by path, never by content; who changed ${ow.changed.length === 1 ? 'it' : 'them'} is not recorded).`);
  else if (ow) out.push(`Outside the watched folders, ${ow.checked} files and folders that run code as you were fingerprinted at the session's start and its closeout; none changed.`);
  const cp = cmds.completeness;
  if (cp && cp.transcript === 'none') out.push("Completeness: the agent's transcript was not found, so the record was not checked against it.");
  else if (cp && cp.transcript === 'too_large') out.push("Completeness: the agent's transcript is over 128 MiB, so the record was not checked against it.");
  // 1.4a (backlog 14, guarantee 7): a transcript with no call checks nothing, so it reads not checked, never "each of 0".
  else if (cp && !cp.calls) out.push("Completeness: not checked: the agent's transcript shows no tool call since the session started, so no call could be looked for in this record (the session may have made none, or its transcript is in a shape Orunmila does not read).");
  else if (cp && !cp.unmarked.length) out.push(`Completeness: each of the ${cp.calls} tool calls the agent's transcript shows since the session started has a mark in this record.`);
  else if (cp) {
    const n = cp.unmarked.length + (cp.cut || 0);
    // 1.4a (Z-L12): the record cannot yet name the calls the harness refused before any hook, so it names the class.
    out.push(`Completeness: the agent's transcript shows ${cp.calls} tool calls since the session started; ${n} ${n === 1 ? 'has' : 'have'} no mark in this record: ${cp.unmarked.map((c) => `${c.tool || 'a tool'} (${c.id})`).join(', ')}${cp.cut ? `, and ${cp.cut} more` : ''}. A call the agent's harness refuses before any hook runs (Claude Code does this to a call whose input it rejects) leaves no mark in any record, and this record does not tell such a call from a lost mark.`);
  }
  const uv = rep.unverified;
  if (uv && uv.rows) {
    const each = Object.keys(uv.by).sort().map((k) => `${uv.by[k]} where ${LOOKUP_WORDS[k]}`);
    out.push(`${plural(uv.rows, 'row', 'rows')} came from a sender the intake could not name (${each.join('; ')}): written as this session's own and counted as unverified, since the record cannot show which process sent ${uv.rows === 1 ? 'it' : 'them'}.`); // D12 (b)
  }
  if (rep.quarantined) out.push(`${plural(rep.quarantined, 'badly formatted mark was', 'badly formatted marks were')} kept in the quarantine log, nothing dropped.`);
  if (rep.overlapped.length) out.push(`Sessions overlapped with this one in the same folder: ${rep.overlapped.join(', ')}.`);
  if (rep.not_done && rep.not_done.length) out.push(`The agent said it did not do: ${rep.not_done.map((x) => `"${x.text}" (turn ${x.turn})`).join('; ')}.`); // MR1b3
  out.push(`${rep.hidden} Clean ${rep.hidden === 1 ? 'event is' : 'events are'} hidden${rep.judged_now ? '.' : rep.judged_late ? '; the verdict log holds those judged at the closeout.' : '; the verdict log holds every one.'}`);
  return out;
}

const renderText = (rep) => lines(rep).join('\n') + '\n';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** One self-contained HTML file: inline styles, no script, nothing loaded (line 693, test 46). */
function renderHtml(rep) {
  const items = grouped(rep.findings)
    .map((g) => `<li class="${esc(g.f.verdict)}"><b>${esc(LABEL[g.f.verdict])}</b> ${g.count > 1 ? `<span class="n">${g.count}×</span> ` : ''}${esc(g.f.sentence)}${g.ids.length ? ` <small>${esc(idsWords(g.ids))}, ${esc(g.f.rule)}</small>` : ''}</li>`)
    .join('\n');
  const gap = rep.witnesses ? rep.witnesses.sentence : null;
  const rest = lines(rep).slice(1).filter((l) => l && !l.startsWith('- ') && l !== gap);
  return [
    '<!doctype html>',
    `<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Orunmila session report: ${esc(rep.session_id)}</title>`,
    '<style>body{font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:860px;margin:24px auto;padding:0 16px;background:#fff;color:#1b1f24}h1{font-size:22px}li{margin:8px 0}li.violation b{color:#b3261e}li.look_at_this b{color:#8a5a00}li.incomplete b{color:#5b3fa8}.n{font-weight:700;font-variant-numeric:tabular-nums}small{color:#57606a}@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}small{color:#8b949e}}</style></head><body>',
    `<h1>${esc(rep.top_line)}</h1>`,
    gap ? `<p class="gap">${esc(gap)}</p>` : '',
    `<p>Session ${esc(rep.session_id)}</p>`,
    items ? `<ul>\n${items}\n</ul>` : '',
    ...rest.map((l) => `<p>${esc(l)}</p>`),
    '</body></html>',
    '',
  ].join('\n');
}

/**
 * PG1 (F33): the judge's verdict on a session, in one sentence for the pages that show a session beside it (the trail
 * page, the dashboard), from the verdict log's latest session verdict and its counts. Null with no session verdict.
 * The findings themselves stay in `orunmila report --verdicts`; the pages name it.
 * R3d-1 (F1): `watch` is the session's watch proof (src/opon/watch/proof.js); a clean verdict it does not prove reads
 * Unproven, as the report's does, and the line says the judge's own word (`judge_verdict`). No watch given: not proven.
 */
function verdictLine(records, { watch = undefined, late = 0 } = {}) {
  const s = (records || []).filter((r) => r && r.record === 'session_verdict').pop();
  if (!s) return null;
  const c = s.counts || {};
  const parts = [];
  if (c.violation) parts.push(plural(c.violation, 'violation', 'violations'));
  if (c.look_at_this) parts.push(plural(c.look_at_this, 'thing to look at', 'things to look at'));
  const judged = judgedOf(c); // 1.4b: a session verdict whose counts hold no record judged nothing
  const verdict = provenVerdict(s.verdict, watch, judged);
  const label = LABEL[verdict] || String(verdict);
  const reasons = unprovenWhy(s.verdict, watch, judged).map((w) => (w === 'nothing_judged' ? 'it had no record of this session to judge' : w === 'worked_unwatched' ? WORKED_UNWATCHED_WORDS : w === 'claims_unread' ? CLAIMS_UNREAD_WORDS : 'no watch row proves the Sentinel was watching'));
  const why = verdict !== s.verdict ? ` (the judge found it ${LABEL[s.verdict] || s.verdict}, but ${reasons.join(', and ')})` : '';
  return { verdict, judge_verdict: s.verdict, label, counts: c, sentence: `The Babaláwo's verdict on this session's whole record: ${label}${parts.length ? ` (${parts.join(', ')}${late ? '' : ' in its verdict log'})` : ''}${why}.${late ? ` ${lateWords(late, 'page')}` : ''}` };
}

/** The same findings as JSON, for the agent's own self-correction loop (line 691). */
function renderJson(rep) {
  return JSON.stringify({ schema_version: 1, ...rep }, null, 2);
}

module.exports = { buildReport, renderText, renderHtml, renderJson, witnessWords, witnessGap, verdictLine };
