// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/router.js — the intake's router (Phase 1 slice B1d; brief v4
 * station 1; design D-I 4.3): raw Claude Code hook payloads in, marks into
 * each session's log. One per intake process; it holds each session's state
 * in memory and owns no socket or timer (the server does, slice B1e).
 *
 *   createRouter({ home, clock, checkSender, codeRoot, orunmilaVersion,
 *                  installKey, hookSettingsFor?, lawPacksFor?, config?,
 *                  diff?, tickMs?, releaseMs?, sentinel?, baseline?, judge?,
 *                  peerBusy?, vcsMarks? })
 *       vcsMarks (VC1, LD372; test 60): a git or gh command's exited mark
 *       carries detail.vcs, as today's capture derives it; off unless given
 *       (the intake gives it on unless ORUNMILA_VCS_MARKS=0: DF1, LD395)
 *       transcriptMaxBytes (S5a): the most of a transcript read for an
 *       interrupted turn's text; the closeout count's cap (128 MiB) unless given
 *       sentinelMaxPending (T32, LD374; test 32): the Sentinel's limit on paths
 *       waiting at once, past which a flood is dropped and named in a gap
 *       (WB5: 20,000 unless given)
 *       sentinelBudget (WB2, WB3; step 1.1 of the 2026-12-16 plan): the
 *       Sentinel's watch budget, { folders, files, textBytes, intakeFolders,
 *       intakeFiles, intakeTextBytes } (sentinel.js BUDGET where not given);
 *       a session folder whose watch goes past it gets a watch row with
 *       `watchers` 0 at once, so replay reads the Sentinel as down there
 *       judge (BB6, with baseline): the rules file's text in each new
 *       session's header, and the verdict log written at its closeout;
 *       true for the default judge, or a judge's name (BB11)
 *       peerBusy (AT1b, LD330, with baseline): the `overlapped` marks note
 *       whether the peer they name is working (live.js), so a change while
 *       every peer is idle is read as with no peer
 *   router.payload(payload, { channel, pid, monoNs } = {})
 *       -> { ok, results: [the log's answer per mark], reason? }
 *       In order: the session's log is made at first contact, with its header
 *       (configuration frozen then, line 343), in <home>/sessions/<id>/, outside
 *       the project (line 348), or reopened if it exists; the payload gets its
 *       turn (with `baseline: true`, slice N1b, LD170, the baseline snapshot of
 *       the root is taken first, skipping the header's config.exclusions, and
 *       kept beside the log as baseline.jsonl, its fingerprint in the header's
 *       `baseline`; off by default, as the live path is, LD166; with it too,
 *       slice L1c, LD200, the session's live Ọpọ́n, src/opon/intake/live.js:
 *       every mark its log writes goes through stations 2-6, each settled
 *       change of a file gets its `fingerprinted` mark, and each sealed odù
 *       goes to odu.jsonl beside the raw log; and, a lag grace after the
 *       session's end, the closeout, slice K5, LD208, provisional: the sweep's
 *       marks with a rescan mark for each file that differs from the baseline,
 *       and, F9 (LD234), the unknown shape naming the entry for one the walk
 *       could not fingerprint where the session last knew a regular file or
 *       nothing, a path under such an entry never read as gone);
 *       a write's file facts are measured, before at PreToolUse and after
 *       at PostToolUse, and a read's at PostToolUse (the whole file at hook time,
 *       test 55); the adapter translates (A8); paths are normalised (line 345);
 *       each mark goes through the engine (seq, pin, stamp) with its kept files
 *       (LD124). An adapter reject is quarantined with its reason; a payload
 *       with no session, or one unsafe as a folder name (NF3), goes to
 *       <home>/intake/errors.jsonl (LD124). SessionStart opens the session and
 *       writes no mark.
 *   router.poll()       the engine's ticks (returned: how many), then releases
 *                       each session with no payload for releaseMs (LD123); with
 *                       `judge`, one not swept since its last prompt is closed out
 *                       first (LD286)
 *   router.resume({ also }?)
 *                       after a restart, before any payload: reopens the
 *                       sessions held at the last write of held.json and gives
 *                       each a gap for the downtime (test 84), `also` added to
 *                       its lost text (LD132); the engine's answer
 *   router.stop(reason, { signal }?)
 *                       the engine's planned stop (LD56); with `signal`, a stop no one
 *                       asked for: a tampered mark (intake_stop) before each closing note (TE2)
 *   router.error(reason, payload)
 *                       a line to <home>/intake/errors.jsonl, redacted (LD124);
 *                       the server's unreadable lines and squats (LD132)
 *   router.gap(lost)    a gap in every held session, naming what was lost and
 *                       the sessions held (the HTTP port's squat, LD139)
 *   router.held()       the ids of the sessions held, sorted
 *   watchExtra          Q12 (a) (LD289): extra folders the Sentinel watches for every
 *                       held session (none by default); a mark there names its file's
 *                       absolute path (outside the project); one that holds the
 *                       project, or lies inside it, is skipped; the ones a session's
 *                       Sentinel watches are in its header, config.watch_extra (Q42)
 *   watchRows, watchBeatMs
 *                       W1 (fix round 3, R3-D17; off unless given, the intake's ORUNMILA_WATCH_ROWS, on unless 0):
 *                       the Sentinel's own rows in each session's log, one per folder it watches for that session
 *                       (its project, and each extra folder), on the target { kind: process, name: sentinel }:
 *                       `started` when the watch begins (before the session's first mark of that payload), a
 *                       `tick` heartbeat every watchBeatMs (60 s by default) while it lasts, each naming how many
 *                       folders the watch holds open, and `exited` when it stops: after the session's end mark, before
 *                       the intake's release note, or before the closing note of a stop. A session resumed after its
 *                       end, released, or reopened after a restart gets a new `started`. No rows after the end.
 *   followOutside, watchMemory
 *                       W2 (fix round 3; LD416 item 15; each off unless the user chose it: orunmila install
 *                       --with-follow-outside, --with-watch-memory): the Sentinel follows the agent. Inside the project,
 *                       the agent's write into a folder the Sentinel skips by design starts a watch of that folder (its
 *                       own files, not what is under it), always. Outside it, with followOutside, the folder of each
 *                       file the agent writes is watched the same way, unless it is too broad (tooBroad: the file
 *                       system's root, the home folder or above it, the project or above it); with watchMemory, the
 *                       agent's memory folder (`memory/` beside the session's transcript) is watched whole from the
 *                       session's first payload, or from the agent's first write in it. Each such watch has its own
 *                       rows (watched_as followed or memory), and a change there is a Sentinel mark on its path (an
 *                       outside one absolute, as an extra folder's)
 *   followWorktrees     Protocol 1.3.0, step 2.2 (the worktree stain; research/protocol-plan-2026-12-16/slice-2.2-plan.md;
 *                       on unless the user turned it off: ORUNMILA_FOLLOW_WORKTREES=0, orunmila install
 *                       --without-follow-worktrees; O, 9 Dec): a git worktree a command of the session enters is followed
 *                       at that command's PreToolUse, and one it made at its PostToolUse (or PostToolUseFailure), read
 *                       from git's own files (worktrees.js; no git program started): the lists of the command's own
 *                       repository and the project's, before the command and after it. One made while no command of the
 *                       session ran is followed when a command enters it. Watched whole (`depth: 'tree'`), resolved to
 *                       its real path (realpathSync.native), with rows of watched_as worktree, joined as the project's
 *                       watch is (F5: a watch past its budget is named to each session that joins it), past every guard
 *                       (followVerdict: step 1.1's refusals and too broad, each named in a gap; not inside the project
 *                       unless under a folder skipped by design; not inside a tree already followed). A folder-only watch
 *                       inside it ends as it begins, so a change is one mark. Removed (no longer a live entry of its
 *                       repository's list, read at each command's end and at each watch beat): its waiting changes are
 *                       recorded, an exited row says "the worktree was removed", and it is unwatched, at the first poll
 *                       a second or more after the removal was found (so the deletions reach the watch first). Released,
 *                       or the intake restarted: followed again when the session returns, from the log after a restart
 *                       (a started row of watched_as worktree with no removal after it), if it is still a live worktree
 *   router.watching()   the folders the Sentinel watches, sorted (slice
 *                       B4, LD145): with `sentinel: true`, each session's root
 *                       is watched from its first payload until it is released,
 *                       and its `sentinel` marks and watch gaps go into every
 *                       session of that root (src/opon/intake/sentinel.js); the
 *                       header's config.exclusions is then what it does not watch
 *
 * Law-gate checks (slice B5, LD146; test 61): a payload with hook_event_name
 * `OrunmilaLawCheck` and the gate's `check` (src/laws/gate.js onCheck, sent by
 * the gate hook with ORUNMILA_GATE_MARKS=1) is one `law_gate` `checked` mark on
 * the session's latest turn, open or just closed by its Stop (the two Stop
 * hooks run in either order); it never opens a turn. With no turn yet it is
 * quarantined with the adapter's reason.
 *
 * Turns (test 63; D-Q2): a turn opens at the first payload after the previous
 * turn's Stop, or at the session's first: a prompt, or, for a continuation, a
 * tool call or a Stop. A prompt while a turn is open joins it (a prompt sent
 * mid-turn). Stop closes the turn, and so do StopFailure and Interrupt, which
 * Claude Code sends in its place when an API error ends the turn or someone
 * stops it (S5a; an Interrupt's claim is read from the transcript, by the
 * closeout count's rule and cap, transcriptMaxBytes, at the payload's arrival;
 * over the cap, a gap names the text lost); SessionEnd has none. Ids are t1,
 * t2, ... per session, recovered from the log when it is reopened.
 *
 * File facts: a file on the redaction list (`.env`, `.env.*`) is fingerprinted
 * with the install key and never diffed (line 249, test 54); a binary file has
 * no_diff binary; one over the header's diff_size_limit_bytes, no_diff
 * too_large (test 62); a changed text file whose diff comes back empty (no diff
 * program, NF30) gets a gap mark naming what was lost (N1). A write with no
 * PreToolUse has an unknown before-state. `.env` values for redaction are read
 * when the log is made or reopened, held in memory only (A6).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { createIntake } = require('./engine');
const { createSessionLog, openSessionLog } = require('../ledger/session-log');
const { checkLog } = require('../../verify/session');
const { buildHeader, DEFAULT_CONFIG } = require('./header');
const { translatePayload } = require('./adapters/claude-code');
const { translateCheck } = require('./adapters/law-gate');
const { normalisePath, isCaseInsensitive, sessionFolderName } = require('./paths');
const { readEnvEntries } = require('./leak-check');
const { fingerprint, fingerprintHash, onRedactionList, redactText } = require('./redact');
const { readRegular, regularBytes, readRange } = require('./regular-file');
const { unifiedDiff } = require('../../reconcile/difftool');
const { looksBinary } = require('../../capture/fs-sentinel/hasher');
const { getAdapter } = require('../../capture/agents');
const { LOADS } = require('../../capture/claude-events');
const { createSentinels, BUDGET } = require('./sentinel');
const { refusedRoot } = require('./root-guard');
const { createTamperWatch } = require('./tamper');
const { snapshot, baselineMap } = require('../net/baseline');
const { createLive } = require('./live');
const { prepareOffThread } = require('./start-worker');
const { canonicalize } = require('../../verify/canonical');
const { installManager, readLock, lockChange } = require('../../capture/package-lock');
const { tripwirePaths, tripwireFingerprints, tripwireChanges } = require('../../capture/outside-tripwire');
const { readTranscriptCalls, readTranscriptText, transcriptReplies, completeness, MAX_BYTES: TRANSCRIPT_MAX_BYTES } = require('../../capture/completeness');
const { turnAssistantTextOf } = require('../../capture/transcript');
const { homeForms, readRedactList } = require('../../render/redact');
const { ALWAYS_IGNORE, isIgnored, effectiveIgnore } = require('../../capture/fs-sentinel/ignore');
const { commonDirOf, listWorktrees, followVerdict } = require('./worktrees');
const { leadingTarget, resolveFolder, words } = require('../watch/worked-in');
const { appendFileNow, readFileNow, chunksNow, saysGone } = require('../../store/no-wait');
const { runsUnseen } = require('../corroborate/handshake');
const { leavesWorkRunning } = require('./overlap');
const { refusedBy } = require('../../capture/fs-sentinel/unread');
const { createDye } = require('./dye');
const { programsOf } = require('../watch/programs-read');

/**
 * W2 (fix round 3): a folder too broad for the Sentinel to follow: the file system's root (a drive's on Windows), the
 * home folder or one above it, the project or one above it. Watching one would read every file in it at the start.
 * #22: on a file system that ignores case (`caseInsensitive`, the session's own probe), paths are compared folded, so
 * the home folder or the project written in another case is still found.
 */
function tooBroad(dir, { root, home, caseInsensitive = false }) {
  const fold = (p) => (caseInsensitive ? path.resolve(p).toLowerCase() : path.resolve(p));
  const r = fold(dir);
  const holds = (outer, inner) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  if (path.parse(r).root === r) return true;
  if (home && holds(r, fold(home))) return true;
  if (root && holds(r, fold(root))) return true;
  return false;
}
const crypto = require('crypto');
const { sleptDetail } = require('../../capture/sleep-meter');

const CC = getAdapter('claude-code');
const RELEASE_MS = 30 * 60 * 1000;
const NS_PER_MS = 1000000n;
const TURN = /^t([1-9][0-9]*)$/;
const ERROR_TEXT = 4000;
/** Step 2.2: the exited row's reason for a worktree git removed, and for a folder-only watch a followed worktree took in. */
const WORKTREE_REMOVED = 'the worktree was removed';
const INSIDE_WORKTREE = 'inside a worktree now followed whole';
/** Step 2.2: a removal is acted on this long after it is found, so the deletions reach the watch first (the walker's settle). */
const WORKTREE_SETTLE_MS = 1000;
/** Step 2.2: the most commands whose worktree lists wait for their end at once (one whose end never came is dropped first). */
const WORKTREE_PENDING = 64;
// Step 2.3 (the command stain): the most files it lists in a command's folder (twice a command, on the intake's
// thread), the most changes it records for one command, and the commands it holds a listing for at once.
const STAIN_FILES = 20000;
const STAIN_MARKS = 1000;
const STAIN_PENDING = 64;
// The places beside a command's folder (stainBeside): the most files listed in one, and the most names read from its words.
const STAIN_BESIDE_FILES = 2000;
const LEFT_FILES = 200; // PC: how many files outside every watch Protocol keeps the agent's last content of, the latest first
const STAIN_BESIDE_NAMES = 32;
const STAIN_ENDED = 'the command ended';
// Fable's cold check (18 Dec), finding 6: a command whose end never came is listed again when the turn, the session, the
// intake or its place among those waiting ends, its row saying which.
const STAIN_TURN = "the turn ended before the command's end came: listed again then";
const STAIN_SESSION = 'the session ended while the command ran: listed again then';
const STAIN_RELEASED = 'the intake let the session go while the command ran: listed again then';
const STAIN_STOPPED = 'the intake stopped while the command ran: listed again then';
const STAIN_EVICTED = 'more commands waited for their end at once than Protocol holds: listed again early';
// Step 2.4 (the ref stain): the most reflog files read for a repository, the most bytes read from one a time, and the
// longest message kept.
const REF_LOGS = 1000;
const REF_READ = 1024 * 1024;
const REF_MESSAGE = 200;
// A reflog line: the commit before, after, who, git's own time, and its words after a tab, which git leaves out (with the
// tab) when a move has none (update-ref; Fable's cold check, 18 Dec, finding 2). The last bytes held of each log, to see
// it rewritten where it was read to (finding 3).
const REFLOG_LINE = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) .*? (\d+) [+-]\d{4}(?:\t(.*))?$/;
const REF_TAIL = 64;
// Step 2.4 (owed item 2): the refs themselves, for a move git keeps no reflog line for. At most REF_LIST refs a read;
// packed-refs read up to PACKED_MAX bytes.
const REF_LIST = 20000;
const PACKED_MAX = 8 * 1024 * 1024;
const OBJECT_ID = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function defaultHookSettings(root) {
  return [path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json'), path.join(os.homedir(), '.claude', 'settings.json')];
}

const WROTE = new Set(['created', 'modified', 'deleted', 'renamed']);
/**
 * BG (1.3.0): `running` (call id -> { text, tool, sub_agent, blocked, wrote }) kept to the session's commands left running,
 * from its marks alone, live and on a reopen alike: begun by a launch's mark, ended by its `background_end`; `wrote` is
 * the first file the session's own tools wrote since.
 */
function noteRunning(running, m) {
  if (m.source !== 'hook' || !isObject(m.target) || !isObject(m.detail)) return;
  if (m.says === 'exited' && m.target.kind === 'command' && m.cause_hint) {
    if (m.detail.background === true) running.set(m.cause_hint, { text: m.target.text, tool: m.detail.tool, sub_agent: m.sub_agent || null, blocked: m.detail.exit_status === 'blocked', wrote: null });
    else if (m.detail.background_end === true) running.delete(m.cause_hint);
  } else if (WROTE.has(m.says) && m.target.kind === 'file' && m.detail.exit_status === 'pass') {
    for (const r of running.values()) if (r.wrote === null) r.wrote = m.target.path;
  }
}

const secondOf = (wall) => Math.floor(Date.parse(wall) / 1000);
/**
 * Step 2.4 (1.3.0): `atWork` (call id -> { from, to, turn, sub, stays }, in seconds, as git gives its times; `to` null while
 * it runs) kept to the commands and MCP tools that may have moved a ref, from the session's marks alone, live and on a
 * reopen alike. One whose end never came ends with its turn, unless it was left running or is a sub-agent's. `past`: those
 * a read of the reflogs has done with.
 */
function noteAtWork(atWork, m, past = new Map()) {
  if (m.source !== 'hook' || !isObject(m.target)) return;
  const at = secondOf(m.observed_at);
  if (m.cause_hint && runsUnseen(m)) {
    if (past.has(m.cause_hint)) return;
    const c = atWork.get(m.cause_hint) || { from: null, to: null, turn: m.turn || null, sub: Boolean(m.sub_agent), stays: false };
    if (m.says === 'started') c.from = at;
    else if (leavesWorkRunning(m)) c.stays = true;
    else c.to = at;
    atWork.set(m.cause_hint, c);
  } else if (m.says === 'ended' && m.target.kind === 'turn') {
    for (const c of atWork.values()) if (c.to === null && !c.stays && !c.sub && c.turn === (m.target.id || m.turn)) c.to = at;
  }
}
const workedAt = (c, a, b) => (c.from === null || c.from <= b) && (c.to === null || c.to >= a);

/** The turn count, whether the last turn is still open, and the tampered marks, from a session's raw log (on reopen). */
function turnsFrom(dir) {
  const recs = checkLog(dir, 'raw').records.map((r) => r.rec);
  let n = 0;
  for (const r of recs) {
    const m = typeof r.turn === 'string' && TURN.exec(r.turn);
    if (m) n = Math.max(n, Number(m[1]));
  }
  const id = `t${n}`;
  const open = n > 0 && !recs.some((r) => r.says === 'ended' && isObject(r.target) && r.target.kind === 'turn' && r.target.id === id);
  // UR: with them, each gap that names a frozen file the system refused as the session started (nameUnreadFrozen).
  const tampered = recs.filter((r) => isObject(r.detail) && ((r.says === 'tampered' && r.detail.what !== 'foreign_sender') || (r.says === 'gap' && r.detail.entry === 'unreadable')));
  // K5b (LD210 (1)): whether the session ended, and whether its closeout already ran. LD249 (LD211 (7)): both counted
  // since its last prompt, so a session resumed after its closeout (a new prompt) is swept again at its next end.
  const lastOf = (pred) => recs.reduce((at, r, i) => (pred(r) ? i : at), -1);
  const lastPrompt = lastOf((r) => r.says === 'prompted' && ['hook', 'agent_claim'].includes(r.source));
  const ended = lastOf((r) => r.says === 'ended' && isObject(r.target) && r.target.kind === 'session') > lastPrompt;
  const swept = lastOf((r) => r.says === 'exited' && r.source === 'process' && isObject(r.target) && r.target.kind === 'process' && r.target.name === 'closeout') > lastPrompt;
  // Step 1.7 (item 2): the prompts recorded, so a session reopened with one is not named as one whose prompts never came.
  const prompts = recs.filter((r) => r.says === 'prompted' && ['hook', 'agent_claim'].includes(r.source)).length;
  // Step 2.2: the worktrees the session followed and no row says were removed, to follow again after a restart.
  const worktrees = new Set();
  for (const r of recs) {
    if (r.source !== 'process' || !isObject(r.target) || r.target.kind !== 'process' || r.target.name !== 'sentinel' || !isObject(r.detail) || typeof r.detail.root !== 'string') continue;
    if (r.says === 'started' && r.detail.watched_as === 'worktree') worktrees.add(r.detail.root);
    if (r.says === 'exited' && r.detail.reason === WORKTREE_REMOVED) worktrees.delete(r.detail.root);
  }
  // BG (1.3.0): the commands left running whose end has not come, so it is known after a restart too.
  const running = new Map();
  for (const r of recs) noteRunning(running, r);
  const atWork = new Map(); // step 2.4
  for (const r of recs) noteAtWork(atWork, r);
  const programs = programsOf(recs).programs.filter((x) => !x.ended); // step 2.5: told of and not gone
  // PC: what the agent last left in each file outside the project; `sig` not known, so each is read again at the next look.
  const left = new Map();
  for (const r of recs) {
    if (!isObject(r.target) || r.target.kind !== 'file' || !r.target.outside || !isObject(r.detail)) continue;
    const by = (r.source === 'hook' && WROTE.has(r.says)) || (r.source === 'process' && r.detail.stained);
    if (!by) continue;
    const abs = path.resolve(r.target.path);
    left.delete(abs);
    const fp = r.says === 'deleted' || r.detail.exists === false ? 'absent' : r.detail.fingerprint;
    if (r.cause_hint && typeof fp === 'string') left.set(abs, { fp, ref: r.cause_hint, sig: undefined });
  }
  return { header: recs[0], n, open, tampered, ended, swept, prompts, worktrees: [...worktrees], running, atWork, programs, left };
}

/**
 * Step 2.4, T25 (PLAN.md row 2.4, backlog 17): the filter drivers the repository's own config names (local or worktree
 * scope, its includes too), as git `-c` arguments that turn each off. A filter of the user's own config (system or
 * global: git-lfs) is kept. A name git's `-c` cannot carry refuses the call: it is never run with that filter on.
 */
function repoFiltersOff(run) {
  const r = run(['config', '--show-scope', '-z', '--get-regexp', '^filter\\.']);
  if (r.error || (r.status !== 0 && r.status !== 1)) throw new Error(`git config could not list the repository's filters (${r.error ? r.error.message : `exited ${r.status}`})`);
  const names = new Set();
  const parts = r.stdout.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (parts[i] === 'system' || parts[i] === 'global') continue;
    const key = parts[i + 1].split('\n')[0];
    const last = key.lastIndexOf('.');
    if (last >= 7) names.add(key.slice(7, last)); // GSF1: a name can be empty, and `*.txt filter=` picks it
  }
  const off = [];
  for (const n of [...names].sort()) {
    if (/[=\n\r\0]/.test(n)) throw new Error(`a filter of the repository's own whose name cannot be turned off (${JSON.stringify(n.slice(0, 80))}): git status was not run`);
    for (const v of ['clean=', 'smudge=', 'process=', 'required=false']) off.push('-c', `filter.${n}.${v}`);
  }
  return off;
}

/**
 * K3 (LD217): what git lists as changed under `root`, as path (relative to the root) -> verb, or null when the
 * root is not in a git work tree. fsmonitor off and GIT_OPTIONAL_LOCKS=0, so status writes no index lock. F2
 * (LD224): with `ci` (the root's file system ignores case) each path is lower-cased, as the snapshot names its own.
 * Step 2.4, T25 (18 Dec): the one git program Orunmila starts, in a folder the agent can write, so a program the
 * repository names never runs under it (measured that day: a filter's clean command the repository's config named ran
 * under this call, as the user, outside any sandbox of the agent's). Every filter driver of the repository's own is
 * turned off (repoFiltersOff), submodules are not entered (each has config of its own), and no GIT_ variable of the
 * intake's environment is passed (GIT_DIR and the like would point git elsewhere).
 * GSF (23 Dec): nor does git fetch an object the repository lacks (a partial clone's), which runs the program its remote's
 * config or core.sshCommand names: GIT_NO_LAZY_FETCH (git 2.45 and later), and no transport allowed, for an older git.
 * It starts from Node's own folder, since Windows looks for a program where the caller stands before it reads PATH.
 */
function gitChanged(root, ci = false) {
  const env = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' };
  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;
  const run = (args, off = []) => spawnSync('git', ['-C', path.resolve(root), '-c', 'core.fsmonitor=false', ...off, ...args], { cwd: path.dirname(process.execPath), encoding: 'utf8', env, timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
  const top = run(['rev-parse', '--show-prefix']);
  if (top.error || top.status !== 0) return null;
  const prefix = top.stdout.trim();
  const st = run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all', '--', '.'], repoFiltersOff(run));
  if (st.error || st.status !== 0) throw new Error(`git status ${st.error ? st.error.message : `exited ${st.status}`}`);
  const out = new Map();
  for (const rec of st.stdout.split('\0')) {
    if (rec.length < 4 || !rec.slice(3).startsWith(prefix)) continue;
    const xy = rec.slice(0, 2);
    const rel = rec.slice(3 + prefix.length);
    out.set(ci ? rel.toLowerCase() : rel, xy[1] === 'D' ? 'deleted' : xy === '??' || xy.includes('A') ? 'created' : xy.includes('D') ? 'deleted' : 'modified'); // F8 (LD223): the work tree first, so AD is deleted
  }
  return out;
}

/**
 * A file's state at hook time: exists, and, for a regular file, its size, fingerprint and its bytes. WB4: a file over
 * `limit` (the session's diff size limit) is hashed in chunks as it is read, never held whole: its `buf` is null, with
 * `big` and `binary` (from its first chunk) in its place.
 */
function snap(abs, key, limit = Infinity) {
  let st;
  try {
    st = fs.statSync(abs);
  } catch (e) {
    return saysGone(e) ? { exists: false } : { exists: true, regular: false, unread: e.code }; // UR: refused is unknown, never "not there"
  }
  if (!st.isFile()) return { exists: true, regular: false };
  try {
    if (st.size <= limit) {
      const buf = regularBytes(abs, limit);
      if (buf !== null) return { exists: true, regular: true, buf, size: buf.length, fingerprint: fingerprint(abs, buf, key) };
    }
    const h = fingerprintHash(abs, key);
    let binary = false;
    const { size } = chunksNow(abs, (chunk, at) => {
      if (at === 0) binary = looksBinary(chunk);
      h.update(chunk);
    });
    return { exists: true, regular: true, buf: null, big: size > limit, binary, size, fingerprint: h.digest() };
  } catch (e) {
    if (typeof e.code !== 'string') throw e; // not the system's word (no install key)
    return saysGone(e) ? { exists: false } : { exists: true, regular: false, ...(refusedBy(e) ? { unread: e.code } : {}) };
  }
}

function countLines(diff) {
  let added = 0;
  let removed = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+') && !l.startsWith('+++')) added++;
    else if (l.startsWith('-') && !l.startsWith('---')) removed++;
  }
  return { added, removed };
}

/** The adapter's file facts for a write, from the state before (or none) and after. */
function writeFacts(pre, post, abs, label, limit, diffOf) {
  const f = { existsAfter: post.exists };
  if (pre) f.existedBefore = pre.exists;
  if (post.regular) {
    f.size = post.size;
    f.fingerprint = post.fingerprint;
  } else if (!post.exists) f.fingerprint = null;
  if (pre && pre.regular) f.fingerprintBefore = pre.fingerprint;
  const known = (x) => Boolean(x) && (x.regular || !x.exists); // its bytes, or its absence, are known
  if (!known(pre) || !known(post)) return f; // a state not known, or not a regular file: no diff
  if (onRedactionList(abs)) return f; // its diff would hold the values (line 249)
  // WB4: a state read in chunks has no bytes held: binary, or too large, as a whole read would have said.
  const streamed = (x) => x.regular && x.buf === null;
  if (streamed(pre) || streamed(post)) {
    const bin = (x) => (streamed(x) ? x.binary : x.regular && looksBinary(x.buf));
    if (bin(pre) || bin(post)) return { ...f, noDiff: 'binary' };
    if (pre.big || post.big) return { ...f, noDiff: 'too_large' };
    return f; // it shrank while it was read in chunks: no bytes held, so no diff
  }
  const before = pre.regular ? pre.buf : Buffer.alloc(0);
  const after = post.regular ? post.buf : Buffer.alloc(0);
  if (looksBinary(before) || looksBinary(after)) return { ...f, noDiff: 'binary' };
  // A guard only (RF1): snap() reads a file whole only within the same limit and reads a larger one in chunks (the
  // branch above), so no test reaches this line.
  if (before.length > limit || after.length > limit) return { ...f, noDiff: 'too_large' };
  if (before.equals(after)) return { ...f, linesAdded: 0, linesRemoved: 0 };
  const diff = diffOf(before.toString('utf8'), after.toString('utf8'), label);
  if (!diff) return { ...f, diffLost: true };
  const c = countLines(diff);
  return { ...f, diff, linesAdded: c.added, linesRemoved: c.removed };
}

function createRouter(o) {
  const home = o.home;
  const clock = o.clock;
  const releaseNs = BigInt(o.releaseMs === undefined ? RELEASE_MS : o.releaseMs) * NS_PER_MS;
  const hookSettingsFor = o.hookSettingsFor || defaultHookSettings;
  // SEC5 (LD415): with `lawsLock` (ORUNMILA_LAWS_LOCK, on unless 0 since R3-3) the user's own law file is named in the header too,
  // and (SEC5c, R3-4) its config.laws_lock is true, so the judge refuses a repo rules file's `R1 off` and `R7 off`.
  const lawPacksFor = o.lawPacksFor || ((root) => ({ canon: path.join(o.codeRoot, 'laws', 'packs', 'canon.json'), project: path.join(root, '.orunmila', 'laws.json'), ...(o.lawsLock === true ? { user: path.join(home, 'laws.json') } : {}) }));
  const diffOf = o.diff || unifiedDiff;
  const sessionsDir = path.join(home, 'sessions');
  const intakeDir = path.join(home, 'intake');
  const states = new Map(); // session id -> { log, root, ci, n, open, pre, last, limit }
  // 1.3.0: `sleepMeter` (sleep-meter.js; `orunmila intake run` gives it, for the clock it gives): looked at each poll, so a
  // sleep is measured from the poll before it. None given, as with a made-up clock: no sleep is told.
  const sleep = o.sleepMeter || { look: () => ({ ms: 0, clockMs: 0 }) };
  let sleptWas = null;
  // SG2c (LD470): the tick a session was owed comes before a mark that ends a hole longer than its lag grace (the stall rule's
  // own threshold, settle/engine.js), so replay sees the stall whichever record the intake handles first after it.
  // D12 (a), LD523: `pinGone`, whether a session's pinned process is gone (server.js pinGone; `orunmila intake run` gives it).
  // Without it no pinned process is ever taken as gone, so no session re-pins: as before 1.3.0.
  const engine = createIntake({ openLog: (id) => states.get(id).log, clock, checkSender: o.checkSender, pinGone: o.pinGone || (() => false), tickMs: o.tickMs, resumes: Boolean(o.judge), slept: (t) => sleep.look(t), owedMs: { ...DEFAULT_CONFIG, ...(o.config || {}) }.lag_grace_ms }); // LD286
  // The Ọpọ́n live (slice L1c, LD200), with the live path's flag only: one engine per session it starts.
  // BB6 (plan section 5): with `judge` too (the judge on: orunmila install --with-judge, or ORUNMILA_JUDGE_LIVE=1; off by default), the closeout writes the verdict log.
  // AT1b (LD330): with `peerBusy` (on unless ORUNMILA_PEER_BUSY=0, PB1), each session's log notes when a peer sharing its folder works.
  const live = o.baseline ? createLive({ key: o.installKey, clock, judge: o.judge || false, peerBusy: o.peerBusy === true, heldLarge: (root, abs) => (sentinels ? sentinels.heldLarge(root, abs) : null), receive: (m) => engine.receive(m, {}), error: (reason, payload) => error(reason, payload) }) : null;
  let heldText = null;
  // Q12 (a) (LD212, LD289): extra folders the Sentinel watches for every held session (ORUNMILA_WATCH_EXTRA; none by
  // default), by their real paths; a mark there names its file's absolute path, so it reads as outside the project.
  const extraRoots = []; // filled below, once the error log can be written
  const inside = (a, b) => a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
  /** The extra folders a session's Sentinel watches: none that holds its project or lies inside it (that would watch it twice). */
  const extrasFor = (root) => extraRoots.filter((x) => !inside(root, x) && !inside(x, root));
  // The Sentinel inside the intake (B4): its marks go to every watching session of the root.
  const sentinels = o.sentinel
    ? createSentinels({
        clock,
        key: o.installKey,
        diffOf,
        maxPending: o.sentinelMaxPending, // T32 (LD374); WB5: 20,000 unless set
        debounceMs: o.sentinelDebounceMs, // SG1's tests: a change held in its debounce; 150 ms unless set
        unreadMs: o.sentinelUnreadMs, // UR's tests: when a file it was refused is looked at again (fs-sentinel/unread.js)
        unreadEveryMs: o.sentinelUnreadEveryMs,
        largeBytes: o.sentinelLargeBytes, // LF's tests: over how many bytes a file is read in a worker (fs-sentinel/large.js)
        largeRun: o.sentinelLargeRun,
        budget: o.sentinelBudget, // WB2, WB3: the watch budget (sentinel.js BUDGET unless set)
        onBlind: (root) => blinded(root), // WB2: a watch past its budget holds nothing from now: its rows say so at once
        emit: (root, mark, keep) => {
          for (const [id, s] of [...states].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
            if (s.watched && s.root !== root && ((s.extras || []).includes(root) || (s.follows && s.follows.has(root)))) {
              // Q12 (a): a file under an extra folder, by its absolute path (normalise marks it outside).
              const abs = mark.target && mark.target.kind === 'file' ? { ...mark, target: { ...mark.target, path: path.join(root, mark.target.path) } } : mark;
              engine.receive(normalise(s, { ...abs, session_id: id }), {}, keep);
              continue;
            }
            if (s.watched && s.root === root) engine.receive(normalise(s, { ...mark, session_id: id }), {}, keep);
            // Any write in the project's .orunmila/ is tampering, at once (test 10, B3).
            const rel = mark.source === 'sentinel' && mark.target ? mark.target.path : '';
            if (s.watched && s.root === root && (rel === '.orunmila' || rel.startsWith('.orunmila/'))) {
              const t = s.tamper.saw(path.join(root, rel), mark.detail.fingerprint, mark.detail.fingerprint_before === undefined ? null : mark.detail.fingerprint_before, mark.detail.entry === 'unreadable');
              if (t) engine.receive(normalise(s, { ...t, session_id: id }), {});
            }
          }
        },
      })
    : null;
  function watchFor(s, initial = null) {
    if (!sentinels || s.watched) return;
    s.watched = true;
    // F5 (Fable's 1.2.1 check): a watch another session's start already stopped at its budget wrote its gap to the sessions
    // watching then; this session joins it watching nothing, so it is told the same, once (nameJoinedBlind, in apply).
    // BW1e (F2): so too each folder under it the watch named as one it cannot watch, and still does not hold.
    const joined = [];
    const join = (root, ...rest) => {
      const was = sentinels.joinWords(root);
      sentinels.watch(root, ...rest);
      for (const g of was) joined.push({ ...g, root });
    };
    // WB1: a folder too broad to watch is never walked; its rows say the watch held nothing, and a gap says why (apply).
    if (!s.refused) join(s.root, s.limit, initial); // SN1: `initial`, the Sentinel's first read made off the intake's thread
    s.extras = extrasFor(s.root); // Q12 (a)
    for (const x of s.extras) join(x, s.limit);
    s.joinedBlind = joined.length ? joined : null;
  }

  // W1 (fix round 3, R3-D17): the Sentinel's own rows, per folder it watches for a session (see the head comment).
  const watchRows = Boolean(sentinels) && o.watchRows === true;
  const beatMs = o.watchBeatMs === undefined ? 60000 : o.watchBeatMs;
  const beatNs = BigInt(beatMs) * NS_PER_MS;
  const watchedRoots = (s) => [[s.root, 'project'], ...(s.extras || []).map((x) => [x, 'extra']), ...(s.follows || new Map())];
  /** WT28: the roots replaced() checks for a session: every one it watches but a worktree, whose removal worktreeBeat acts on. */
  const replacedRoots = (s) => watchedRoots(s).filter(([, as]) => as !== 'worktree').map(([r]) => r);
  /** W3: a watch row's counts of what changed in the folders skipped by design, and .git's state, when there is any. */
  function summaryOf(root) {
    const s = sentinels.summary(root);
    return { ...(Object.keys(s.skipped).length ? { skipped: s.skipped } : {}), ...(s.git ? { git: s.git } : {}) };
  }
  function rowMark(id, says, detail) {
    const now = clock();
    return { schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: { kind: 'process', name: 'sentinel' }, says, detail, cause_hint: null };
  }
  // Step 2.5 (the dye): the programs each session's agent started, followed off the intake's thread's time (dye.js).
  const dye = o.dye !== true ? null : createDye({
    ...(o.dyeRead || {}),
    agentOf: (id) => engine.pinOf(id),
    emit: (id, says, detail) => {
      const now = clock();
      const shown = detail.programs.map((x) => (x.folder ? { ...x, folder: x.folder.split(path.sep).join('/') } : x));
      engine.receive({ schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: { kind: 'process', name: 'programs' }, says, detail: { ...detail, programs: shown }, cause_hint: null }, {});
    },
  });
  /** Step 2.5: this session's commands and MCP tools at work and waited for: one left running has been let go. */
  const waitedFor = (s) => [...s.atWork].filter(([, c]) => c.to === null && !c.stays).map(([k]) => k);
  function rowsStart(id, s) {
    if (!watchRows || !s.watched || s.rows || s.ended) return;
    s.rows = { beat: BigInt(clock().mono), slept: sleep.look(clock().mono) };
    for (const [root, as] of watchedRoots(s)) engine.receive(rowMark(id, 'started', { root, watched_as: as, watchers: sentinels.health(root).watchers, beat_ms: beatMs, ...summaryOf(root) }), {});
  }
  function rowsBeat(id, s, now) {
    if (!s.rows || now - s.rows.beat < beatNs) return;
    s.rows.beat = now;
    const was = s.rows.slept;
    s.rows.slept = sleep.look(now);
    for (const [root] of watchedRoots(s)) engine.receive(rowMark(id, 'tick', { root, watchers: sentinels.health(root).watchers, ...sleptDetail(s.rows.slept, was), ...summaryOf(root) }), {});
  }
  function rowsEnd(id, s, reason) {
    if (!s.rows) return;
    const slept = sleptDetail(sleep.look(clock().mono), s.rows.slept);
    s.rows = null;
    for (const [root] of watchedRoots(s)) engine.receive(rowMark(id, 'exited', { root, exit_status: 'pass', reason, watchers: sentinels.health(root).watchers, ...slept, ...summaryOf(root) }), {});
  }
  /** WB2: a watch that stopped at its budget: each session watching that folder gets a row saying it holds nothing, now. */
  function blinded(root) {
    for (const [id, s] of [...states].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      if (!s.rows || !s.watched) continue;
      if (s.wtStarting === root) continue; // step 2.2: a worktree's watch stopped as it began: its started row says so
      if (watchedRoots(s).some(([r]) => r === root)) engine.receive(rowMark(id, 'tick', { root, watchers: 0, ...summaryOf(root) }), {});
    }
  }
  function unwatchFor(s) {
    if (!sentinels || !s.watched) return;
    s.watched = false;
    sentinels.unwatch(s.root);
    for (const x of s.extras || []) sentinels.unwatch(x);
    for (const d of (s.follows || new Map()).keys()) sentinels.unwatch(d); // W2: a return starts them again as the agent writes
    s.follows = new Map();
    s.wtGone = new Map(); // step 2.2: a removal found while watched is read again when the session returns (wtKeep)
    s.wtPre = new Map();
  }

  /** W2: the agent's memory folder for a session: `memory/` beside its transcript (Claude Code's projects folder). */
  const memoryDir = (s) => (typeof s.transcriptPath === 'string' && s.transcriptPath ? path.join(path.dirname(s.transcriptPath), 'memory') : null);
  /**
   * W2: start watching `dir` for session `s` (once), with its started row when the session's rows have begun. Step 2.2:
   * never a folder inside a tree this session already follows whole (WT16: a write into a followed worktree's folder
   * would watch it twice, and one change would be two marks); a worktree (`as` worktree) is resolved with
   * realpathSync.native (on Windows a folder under %TEMP% can arrive in its 8.3 short form), joined as the project's watch
   * is (F5), and a folder-only watch inside it ends as it begins.
   */
  function follow(id, s, dir, as) {
    try {
      dir = as === 'worktree' ? fs.realpathSync.native(dir) : fs.realpathSync(dir);
    } catch {
      return; // not there: nothing to watch
    }
    s.follows = s.follows || new Map();
    if (dir === s.root || s.follows.has(dir) || (s.extras || []).includes(dir)) return;
    if ([...s.follows].some(([d, a]) => a !== 'followed' && inside(dir, d))) return; // step 2.2: watched there already
    if (s.lv && as !== 'memory') live.share(s.lv, dir); // another session working there is named, whatever its project
    if (as !== 'worktree') {
      s.follows.set(dir, as);
      sentinels.watch(dir, s.limit, null, { depth: as === 'followed' ? 'folder' : 'tree' });
      if (s.rows) engine.receive(rowMark(id, 'started', { root: dir, watched_as: as, watchers: sentinels.health(dir).watchers, beat_ms: beatMs }), {});
      return;
    }
    for (const [d, a] of [...s.follows]) {
      if (a !== 'followed' || !inside(d, dir)) continue;
      sentinels.flush([d]); // its waiting changes reach the log before its watch ends (SG1b)
      if (s.rows) engine.receive(rowMark(id, 'exited', { root: d, exit_status: 'pass', reason: INSIDE_WORKTREE, watchers: sentinels.health(d).watchers }), {});
      s.follows.delete(d);
      sentinels.unwatch(d);
    }
    s.follows.set(dir, as); // before the watch begins, so a gap it writes as it begins (past the budget) reaches this session
    s.wtIds = s.wtIds || new Map();
    s.wtIds.set(dir, gitFileId(dir)); // Fable 7: the worktree this is, so one removed and made again in its place is found
    s.wtKeep = s.wtKeep || new Set();
    s.wtKeep.add(dir);
    const was = sentinels.joinWords(dir); // F5, BW1e: a watch already stopped at its budget, or a part of it it cannot watch
    s.wtStarting = dir;
    try {
      sentinels.watch(dir, s.limit, null, { depth: 'tree' });
    } finally {
      s.wtStarting = null;
    }
    if (s.rows) engine.receive(rowMark(id, 'started', { root: dir, watched_as: as, watchers: sentinels.health(dir).watchers, beat_ms: beatMs, ...summaryOf(dir) }), {});
    for (const g of was) engine.receive(normalise(s, gapMark(id, { ...g, root: dir })), {});
  }

  const gapMark = (id, detail) => {
    const now = clock();
    return { schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: null, says: 'gap', detail, cause_hint: null };
  };
  const realNative = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return null;
    }
  };
  const folded = (s, p) => (s.ci ? p.toLowerCase() : p);
  const userHome = () => o.outsideHome || os.homedir();

  /**
   * Step 2.2: follow the worktree at `folder` for session `s`, past every guard (worktrees.js followVerdict). A refusal
   * is named in a gap, once a session: step 1.1's (the file system's root, the home folder or one above it, Orunmila's
   * record folder, the temp folder itself, a system folder), or a folder that holds the home folder. A worktree that is
   * the project or holds it is the project's own checkout, which its watch covers: nothing is said.
   */
  function followWorktree(id, s, folder) {
    const dir = realNative(folder);
    if (!dir || (s.follows && s.follows.has(dir))) return;
    const followed = [...(s.follows || new Map())].filter(([, a]) => a !== 'followed').map(([d]) => d);
    const v = followVerdict(dir, { project: s.root, followed, exclusions: s.exclusions || [], refused: (d) => refusalFor(d, s.ci), tooBroad: (d) => tooBroad(d, { root: s.root, home: userHome(), caseInsensitive: s.ci }), style: path, caseFolds: s.ci });
    if (v.follow) return follow(id, s, dir, 'worktree');
    const project = folded(s, s.root);
    const own = folded(s, dir) === project || inside(project, folded(s, dir));
    if (!(v.why === 'refused' || (v.why === 'too_broad' && !own))) return;
    s.wtNamed = s.wtNamed || new Set();
    if (s.wtNamed.has(dir)) return;
    s.wtNamed.add(dir);
    const what = v.why === 'refused' ? v.refusal.words : 'a folder that holds the home folder';
    const lost = `changes on disk under ${dir}: a git worktree this session's agent made, entered or wrote in, but it is ${what}, which the Sentinel does not follow, because that would read every file under it and hold them in memory. This session's hooks are still recorded; a change on disk there is not seen live.`;
    engine.receive(normalise(s, gapMark(id, { lost, root: dir })), {});
  }

  /** Step 2.2: the live worktrees of repository `common`, by their folders (folded where the session folds). */
  const liveSet = (s, common) => new Set(listWorktrees(common, { caseFolds: s.ci }).filter((w) => w.state === 'live').map((w) => folded(s, w.folder)));

  /** Step 2.2: whether `dir`, a folder this session follows as a worktree, is still a live entry of its repository's list. */
  function stillWorktree(s, dir) {
    const c = commonDirOf(dir, { home: userHome() });
    return Boolean(c) && liveSet(s, c.common).has(folded(s, dir));
  }

  /** Step 2.2 (Fable 7): the id of a worktree's `.git` file (git makes it anew with the worktree), or null. */
  function gitFileId(dir) {
    try {
      const st = fs.lstatSync(path.join(dir, '.git'));
      // CI run 50305187945 (WT26, Linux): git removed and made the worktree again inside one command, and its new .git
      // file had the old one's inode; its birth time (a file git writes once) tells them apart.
      return `${st.dev}:${st.ino}:${st.birthtimeMs}`;
    } catch {
      return null;
    }
  }
  /**
   * Step 2.2: each worktree this session follows that is no longer one, or is another made in its place (its `.git` file
   * another; Fable 7), is acted on a settle after now (worktreeBeat).
   */
  function noticeRemovals(s, now) {
    s.wtGone = s.wtGone || new Map();
    for (const [d, a] of s.follows || new Map()) {
      if (a !== 'worktree' || s.wtGone.has(d)) continue;
      if (!stillWorktree(s, d) || (s.wtIds && s.wtIds.get(d) !== gitFileId(d))) s.wtGone.set(d, now);
    }
  }

  /**
   * Step 2.2, at a command's hooks: its folder (its leading change of folder, read as step 2.1 reads it, resolved against
   * the payload's folder; else that folder) and the repositories whose lists are read: that folder's and the project's.
   * PreToolUse: a linked worktree the folder lies in is followed (entered), and the lists are kept by call id. Its end:
   * each worktree live now and not in the list kept is followed (made by this command), and every followed worktree is
   * checked for removal. No git program is started.
   */
  function worktreesAt(id, s, ev, callId, command, cwd) {
    const home = userHome();
    s.wtPre = s.wtPre || new Map();
    if (ev === 'PreToolUse') {
      const here = commonDirOf(commandFolder(s, command, cwd), { home });
      const lists = new Map();
      for (const c of [here && here.common, (commonDirOf(s.root, { home }) || {}).common]) if (c && !lists.has(c)) lists.set(c, liveSet(s, c));
      const top = here ? realNative(here.top) : null;
      if (top && lists.get(here.common).has(folded(s, top))) {
        followWorktree(id, s, top); // entered
        refHoldTop(s, top); // step 2.4: its HEAD log from now (Fable 5)
      }
      s.wtPre.delete(callId);
      s.wtPre.set(callId, lists);
      while (s.wtPre.size > WORKTREE_PENDING) s.wtPre.delete(s.wtPre.keys().next().value);
      return;
    }
    if (ev !== 'PostToolUse' && ev !== 'PostToolUseFailure') return;
    const lists = s.wtPre.get(callId);
    s.wtPre.delete(callId);
    for (const [c, before] of lists || new Map()) {
      for (const w of listWorktrees(c, { caseFolds: s.ci })) if (w.state === 'live' && !before.has(folded(s, w.folder))) followWorktree(id, s, w.folder); // made
    }
    noticeRemovals(s, BigInt(clock().mono));
  }

  /**
   * Step 2.2, at each poll: a removal found a settle ago or more is acted on (its waiting changes recorded, an exited row,
   * unwatched); and, once a watch beat, every followed worktree is checked for removal, so one removed outside any command
   * of this session is found too.
   */
  function worktreeBeat(id, s, now) {
    for (const [d, at] of [...(s.wtGone || new Map())]) {
      if (now - at < BigInt(WORKTREE_SETTLE_MS) * NS_PER_MS) continue;
      s.wtGone.delete(d);
      if (!s.follows || s.follows.get(d) !== 'worktree') continue;
      sentinels.gone(d); // what waits, then each file it held that is gone, reach the log before the row (macOS reports neither)
      if (s.rows) engine.receive(rowMark(id, 'exited', { root: d, exit_status: 'pass', reason: WORKTREE_REMOVED, watchers: sentinels.health(d).watchers }), {});
      s.follows.delete(d);
      s.wtKeep.delete(d);
      sentinels.unwatch(d);
      if (stillWorktree(s, d)) followWorktree(id, s, d); // Fable 7: made again in its place since: followed afresh
    }
    if (s.wtBeat !== undefined && now - s.wtBeat < beatNs) return;
    s.wtBeat = now;
    noticeRemovals(s, now);
  }

  /** Step 2.2 (Fable, below its cut): a file tool's write into a live linked worktree follows it, its HEAD log held from now. */
  function writeWorktree(id, s, abs) {
    const here = commonDirOf(path.dirname(abs), { home: userHome() });
    const top = here ? realNative(here.top) : null;
    if (!top || !liveSet(s, here.common).has(folded(s, top))) return;
    followWorktree(id, s, top);
    refHoldTop(s, top);
  }

  /**
   * Steps 2.2 and 2.3: the folder a command runs in: its leading change of folder, read as step 2.1 reads it, resolved
   * against the payload's folder; else that folder (else the project).
   */
  function commandFolder(s, command, cwd) {
    const base = typeof cwd === 'string' && cwd ? cwd : s.root;
    const target = leadingTarget(command);
    const named = target ? resolveFolder(base, target) : null;
    return named && !named.unresolved ? named.folder : base;
  }

  /** Step 2.3 (Fable 9): whether the Sentinel's watch of `root` holds a folder now (not refused, not past its budget). */
  const holding = (root) => Boolean(sentinels) && sentinels.health(root).watchers > 0;
  /**
   * Step 2.3: the folders of this session a watch covers whole now: the project's, an extra folder's, a tree it follows.
   * Each as realpathSync.native reads it, as the command's folder is read (CS26, CI run 50305187945: on Windows a project
   * under %TEMP% can be held in its 8.3 short form, and the stain listed the watched project at every command).
   */
  function stainCoveredRoots(s) {
    if (!s.watched) return [];
    return [s.root, ...(s.extras || []), ...[...(s.follows || new Map())].filter(([, a]) => a !== 'followed').map(([d]) => d)].filter((d) => s.soon || holding(d)).map((d) => realNative(d) || d);
  }
  /** Step 2.3: whether a watch of this session covers all of `dir` (Fable 9: a watch that holds nothing covers nothing). */
  function stainCovered(s, dir) {
    return stainCoveredRoots(s).some((d) => folded(s, dir) === folded(s, d) || inside(folded(s, dir), folded(s, d)));
  }

  /**
   * Step 2.3: every file, link and folder under `dir`, as its path -> its signature (a file: size, both times, file id; a
   * link: what it names, never followed, and its id; a folder: `d`), by the Sentinel's own skip rules (the default list,
   * which skips `.git`, the ref stain's (step 2.4); .gitignore), never into a folder of `skip` (one a watch covers;
   * Fable 10). `unreadable`: each folder that could not be read (Fable 11a). Null past `max`
   * entries: a listing is whole or none.
   */
  function stainList(s, dir, max, skip, ignore) {
    const files = new Map();
    const unreadable = [];
    const stack = [''];
    while (stack.length) {
      const rel = stack.pop();
      const at = rel ? path.join(dir, ...rel.split('/')) : dir;
      let entries;
      try {
        entries = fs.readdirSync(at, { withFileTypes: true });
      } catch {
        unreadable.push(at);
        continue;
      }
      for (const e of entries) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (isIgnored(r, ignore)) continue;
        const abs = path.join(dir, ...r.split('/'));
        if (e.isDirectory() && skip.has(folded(s, abs))) continue;
        if (!e.isDirectory() && !e.isFile() && !e.isSymbolicLink()) continue;
        if (files.size >= max) return null;
        if (e.isDirectory()) {
          files.set(abs, 'd');
          stack.push(r);
          continue;
        }
        try {
          const st = fs.lstatSync(abs);
          files.set(abs, st.isSymbolicLink() ? `l:${fs.readlinkSync(abs)}:${st.ino}` : `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`);
        } catch {
          /* gone between the two reads */
        }
      }
    }
    return { files, unreadable };
  }

  /** Step 2.3: one entry's signature, as stainList gives it, or null when nothing is there. */
  function stainSig(abs) {
    try {
      const st = fs.lstatSync(abs);
      if (st.isDirectory()) return 'd';
      if (st.isSymbolicLink()) return `l:${fs.readlinkSync(abs)}:${st.ino}`;
      return st.isFile() ? `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}` : null;
    } catch {
      return null;
    }
  }
  /** Step 2.3: a place as it is now: the command's own folder listed; one beside it (`beside`) as a file, a folder or nothing. */
  function stainLook(s, p) {
    if (!p.beside) return stainList(s, p.dir, p.max, p.skip, p.ignore);
    const sig = stainSig(p.dir);
    if (sig === 'd') return stainList(s, p.dir, p.max, p.skip, p.ignore);
    return { files: new Map(sig === null ? [] : [[p.dir, sig]]), unreadable: [] };
  }
  /** Step 2.3: whether a listing of place `p` would hold `abs`. */
  function stainHolds(s, p, abs) {
    const [a, d] = [folded(s, abs), folded(s, p.dir)];
    if (a === d) return true;
    return inside(a, d) && !isIgnored(path.relative(d, a), p.ignore) && ![...p.skip].some((x) => a === x || inside(a, x));
  }
  /**
   * Step 2.3: where else a command's work may land that no watch reads, each looked at before and after it as its folder is:
   *   - the build folders skipped by design (the ignore list's own, less `.git`, `node_modules` and `.orunmila`), in the
   *     command's folder and at the top of the watch that covers it;
   *   - each path outside every watch that the command's own words name (a redirect, an option's value, `~`, a glob's
   *     folder): the file, there or not; a folder, listed; where a folder is too broad to list, the file of each other
   *     word's name in it (what `cp a.js ~` makes).
   * `beside`: one past its own small budget is left out for the session with no gap, as every build and `ls /usr` would
   * otherwise read as a record with something missing. The Sentinel counts what changed in the folders it skips (W3).
   * Never one of Orunmila's own files, a device, a network share, or a name with a variable in it.
   */
  function stainBeside(s, command, cmdDir, places) {
    const max = Number.isInteger(o.stainBesideFiles) ? o.stainBesideFiles : STAIN_BESIDE_FILES;
    const over = (s.csOver = s.csOver || new Set());
    const own = [home, realNative(home)].filter(Boolean).map((h) => folded(s, h));
    const add = (dir) => {
      const p = { dir, skip: new Set(stainCoveredRoots(s).map((d) => folded(s, d))), ignore: ALWAYS_IGNORE, max, beside: true };
      if (p.skip.has(folded(s, dir)) || over.has(folded(s, dir)) || own.some((h) => folded(s, dir) === h || inside(folded(s, dir), h) || inside(h, folded(s, dir))) || places.some((q) => stainHolds(s, q, dir))) return;
      const now = stainLook(s, p);
      if (now) places.push({ ...p, ...now });
      else over.add(folded(s, dir));
    };
    const roots = stainCoveredRoots(s).filter((d) => folded(s, cmdDir) === folded(s, d) || inside(folded(s, cmdDir), folded(s, d)));
    for (const base of new Set([...roots, cmdDir])) {
      for (const e of effectiveIgnore(base)) if (e.endsWith('/') && !ALWAYS_IGNORE.includes(e)) add(path.join(base, e));
    }
    const named = [];
    for (const w of words(command)) {
      for (const [i, piece] of w.split(/\d*>>?/).entries()) {
        const value = /^(?:-|[A-Za-z_][A-Za-z0-9_]*=)/.test(piece) ? piece.slice(piece.indexOf('=') + 1) : piece;
        if (!value || value.startsWith('-') || /[$`]/.test(value) || /^(?:\\\\|\/\/)/.test(value) || named.length >= STAIN_BESIDE_NAMES) continue;
        const glob = value.search(/[*?[{]/);
        const at = glob < 0 ? value : value.slice(0, glob).replace(/[^\\/]*$/, '');
        if (at && (i > 0 || /[\\/]/.test(at) || at === '~')) named.push(at);
      }
    }
    const files = [];
    for (const n of named) {
      const got = resolveFolder(cmdDir, n);
      const abs = got && got.folder;
      if (!abs || /^\/(?:dev|proc|sys)(?:\/|$)/.test(abs)) continue;
      const root = stainCoveredRoots(s).find((d) => folded(s, abs) === folded(s, d) || inside(folded(s, abs), folded(s, d)));
      const rel = root ? path.relative(root, abs) : null;
      if (root && (!isIgnored(rel, effectiveIgnore(root)) || isIgnored(rel, ALWAYS_IGNORE))) continue; // watched, or left out by design
      if (stainSig(abs) !== 'd') files.push(abs);
      else if (!refusalFor(abs, s.ci) && !tooBroad(abs, { root: null, home: userHome(), caseInsensitive: s.ci })) add(abs);
      else for (const other of named) if (other !== n) files.push(path.join(abs, path.basename(other)));
    }
    for (const abs of files.slice(0, 2 * STAIN_BESIDE_NAMES)) add(abs);
  }

  const stainMark = (id, abs, detail, callId) => {
    const now = clock();
    return { schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: { kind: 'file', path: abs }, says: 'fingerprinted', detail, cause_hint: callId || null };
  };
  /** Step 2.3: a folder the stain does not list, named in one gap a session. */
  function stainNamed(id, s, dir, why) {
    s.csNamed = s.csNamed || new Set();
    if (s.csNamed.has(dir)) return [];
    s.csNamed.add(dir);
    const lost = `changes on disk under ${dir}: a command of this session ran there, but ${why}. This session's hooks are still recorded; a change on disk there is not fingerprinted.`;
    return [normalise(s, gapMark(id, { lost, root: dir }))];
  }

  /** Step 2.3: what to look at around a command, as it is now: its folder (`listed` when it is), and what lies beside it. */
  function stainPlaces(s, command, cwd) {
    const max = Number.isInteger(o.stainMaxFiles) ? o.stainMaxFiles : STAIN_FILES;
    const dir = realNative(commandFolder(s, command, cwd));
    const places = [];
    const named = []; // [folder, why], each named in a gap
    if (!dir) return { dir, places, named, listed: false };
    const refusal = refusalFor(dir, s.ci);
    if (stainCovered(s, dir)) {
      /* the Sentinel's: only what it skips there, and what lies outside it, is looked at (stainBeside) */
    } else if (refusal || tooBroad(dir, { root: null, home: userHome(), caseInsensitive: s.ci })) {
      named.push([dir, `it is ${refusal ? refusal.words : 'a folder that holds the home folder'}, which Protocol does not list, because that would list every file under it at every command`]);
    } else {
      const p = { dir, skip: new Set(stainCoveredRoots(s).map((d) => folded(s, d))), ignore: effectiveIgnore(dir), max }; // a folder holding Orunmila's records is refused above
      const list = stainLook(s, p);
      if (list) places.push({ ...p, ...list });
      else named.push([dir, `it holds more than ${max} files and folders, more than Protocol lists for one command`]);
    }
    const listed = places.length > 0;
    stainBeside(s, command, dir, places);
    // PC: and each file the agent left outside every watch, so one this command writes, its words not naming it, is its.
    for (const abs of (s.left || new Map()).keys()) {
      if (places.some((p) => stainHolds(s, p, abs)) || stainCovered(s, abs)) continue;
      const sig = stainSig(abs);
      places.push({ dir: abs, skip: new Set(), ignore: [], max, beside: true, files: new Map(sig === null ? [] : [[abs, sig]]), unreadable: [] });
    }
    return { dir, places, named, listed };
  }

  /**
   * CS33: a command's hook that has to wait (`asyncStart`: its session is starting, or its closeout is walking) has its
   * folder looked at now, as it arrives, and not when its turn comes, by when this command and later ones may have changed
   * it. Kept on the queued payload (`looked`): a start's places, or at an end each of those places as it is now.
   */
  function stainArrives(q, p) {
    const toolName = CC.fields.toolName(p);
    const input = CC.fields.toolInput(p) || {};
    if (o.commandStain !== true || !toolName || CC.classifyTool(toolName, input) !== 'command') return null;
    const callId = CC.fields.callId(p);
    q.looks = q.looks || new Map();
    // A session not yet begun: its project is taken as watched, as it is about to be.
    const s = q.s || (q.soon = q.soon || { root: q.f.root, ci: q.f.ci, watched: Boolean(sentinels), extras: sentinels ? extrasFor(q.f.root) : [], soon: true });
    if (p.hook_event_name === 'PreToolUse') {
      const pre = stainPlaces(s, CC.fields.command(input), p.cwd);
      q.looks.set(callId, pre.places);
      return pre;
    }
    if (p.hook_event_name !== 'PostToolUse' && p.hook_event_name !== 'PostToolUseFailure') return null;
    const held = s.csPre && s.csPre.get(callId);
    const places = q.looks.get(callId) || (held && held.places) || [];
    return { after: new Map(places.map((x) => [x.dir, stainLook(s, x)])) };
  }

  /**
   * Step 2.3 (Protocol, the command stain), at a command's hooks; the marks it returns are written after the command's
   * own. PreToolUse: the command's folder, when no watch of this session covers it, is listed (stainList), skipping each
   * folder a watch covers, and kept by call id; one too broad to list (step 1.1's
   * refusals, or a folder that holds the home folder) or past the budget is named in one gap a session. A folder that holds
   * the project is listed, the project skipped where its watch holds it (Fable 10). Its end (PostToolUse,
   * PostToolUseFailure; a background command's, its own notice or the session's end: Fable 6, BG): listed again (stainClose). Past the most commands
   * held at once, the oldest is listed again early. The build folders skipped by design, and each path outside every watch
   * that its words name, are looked at the same way (stainBeside), with no row and no gap. Not seen: a write to a path
   * outside its folder that its words do not name.
   */
  function commandStainAt(id, s, ev, callId, command, cwd, background = false, looked = null) {
    s.csPre = s.csPre || new Map();
    if (ev === 'PreToolUse') {
      s.csPre.delete(callId);
      const { dir, places, named, listed } = looked || stainPlaces(s, command, cwd);
      const out = named.flatMap(([d, why]) => stainNamed(id, s, d, why));
      if (!places.length) return out;
      s.csPre.set(callId, { places, background });
      if (listed && s.lv) live.share(s.lv, dir);
      const most = Number.isInteger(o.stainPending) && o.stainPending > 0 ? o.stainPending : STAIN_PENDING;
      while (s.csPre.size > most) {
        const [k, p] = s.csPre.entries().next().value;
        s.csPre.delete(k);
        out.push(...stainClose(id, s, k, p, STAIN_EVICTED));
      }
      // Its rows (D-2.3b): watched_as `command`, from this start to the command's end, read whole by the watch proof.
      if (s.rows && listed) out.push(rowMark(id, 'started', { root: dir, watched_as: 'command', watchers: 1, beat_ms: beatMs }));
      return out;
    }
    if (ev !== 'PostToolUse' && ev !== 'PostToolUseFailure') return [];
    const pre = s.csPre.get(callId);
    if (pre && background && ev === 'PostToolUse') pre.background = true; // BG (1.3.0): Claude Code moved it there itself
    if (!pre || (pre.background && ev === 'PostToolUse')) return []; // it runs on: listed when its end is told, or at the session's end
    s.csPre.delete(callId);
    if (looked) for (const p of pre.places) if (looked.after.has(p.dir)) p.after = looked.after.get(p.dir);
    return stainClose(id, s, callId, pre, STAIN_ENDED);
  }

  /**
   * Step 2.3: a command's folder listed again, at its end or when its end will not come (`reason`, its exited row's): each
   * file, link or empty folder made, changed or removed since its start is a `fingerprinted` mark of Orunmila's own, as
   * the stain finds it then (a link never read through), its cause the command's call id; past `stainMaxMarks`, the rest
   * are named in one gap. Never a change under a folder that could not be read at either listing: one gap says whether
   * those changed is not known (Fable 11a). A file at the top of a folder followed folder-only is the Sentinel's, not
   * recorded twice. Each other command waiting takes this listing as its start for what it covers, so a change is
   * recorded once, by the command that ended first (Fable 11b).
   */
  function stainClose(id, s, callId, held, reason) {
    for (const p of held.places) if (!p.beside && s.lv) live.share(s.lv, p.dir, false);
    return held.places.flatMap((p) => stainCloseOne(id, s, callId, p, reason));
  }
  function stainCloseOne(id, s, callId, pre, reason) {
    const max = pre.max;
    const after = pre.after !== undefined ? pre.after : stainLook(s, pre); // CS33: as it was when its end arrived
    if (!after && pre.beside) {
      (s.csOver = s.csOver || new Set()).add(folded(s, pre.dir));
      return [];
    }
    const ended = (watchers) => (s.rows && !pre.beside ? [rowMark(id, 'exited', { root: pre.dir, exit_status: watchers ? 'pass' : 'fail', reason, watchers })] : []);
    if (!after) return [...stainNamed(id, s, pre.dir, `it held more than ${max} files and folders when the command ended, more than Protocol lists for one command`), ...ended(0)];
    const shallow = new Set([...(s.follows || new Map())].filter(([d, a]) => a === 'followed' && holding(d)).map(([d]) => folded(s, d)));
    const blind = [...pre.unreadable, ...after.unreadable].map((u) => folded(s, u));
    const unknown = (k) => blind.some((u) => folded(s, k) === u || inside(folded(s, k), u));
    const sigOf = (k) => (after.files.has(k) ? after.files.get(k) : pre.files.get(k));
    const changed = [...after.files].filter(([k, sig]) => pre.files.get(k) !== sig).map(([k]) => k);
    for (const k of pre.files.keys()) if (!after.files.has(k)) changed.push(k);
    // 2.3: what happened to each, and the other commands still at work where it is: any of them may have made the change.
    const others = [...s.csPre].filter(([k]) => k !== callId).flatMap(([k, held]) => held.places.map((p) => [k, p]));
    const found = (k) => {
      const at = [...new Set(others.filter(([, p]) => stainHolds(s, p, k)).map(([c]) => c))];
      return { stained: !pre.files.has(k) ? 'created' : after.files.has(k) ? 'modified' : 'deleted', ...(at.length ? { at_work: at } : {}) };
    };
    for (const [, other] of others) {
      for (const k of changed) {
        if (!stainHolds(s, other, k)) continue;
        if (after.files.has(k)) other.files.set(k, after.files.get(k));
        else other.files.delete(k);
      }
    }
    const blindN = changed.filter(unknown).length;
    const kept = changed.filter((k) => !unknown(k) && !shallow.has(folded(s, path.dirname(k))));
    const mine = kept.filter((k) => sigOf(k) !== 'd' || !kept.some((x) => x !== k && inside(x, k))).sort(); // a folder made or removed empty
    const most = Number.isInteger(o.stainMaxMarks) ? o.stainMaxMarks : STAIN_MARKS;
    const linkNow = (abs) => {
      try {
        return fs.lstatSync(abs).isSymbolicLink();
      } catch {
        return false;
      }
    };
    const out = mine.slice(0, most).map((abs) => {
      if (!after.files.has(abs)) return normalise(s, stainMark(id, abs, { exists: false, ...found(abs) }, callId));
      // An entry that is not a regular file has no fingerprint, and says what it is (detail.entry, as the rescan's): an empty
      // folder, `other`; a link, `link`, named for itself, never read through (Fable 11c).
      if (sigOf(abs) === 'd') return normalise(s, stainMark(id, abs, { exists: true, size: null, fingerprint: null, entry: 'other', ...found(abs) }, callId));
      if (after.files.get(abs).startsWith('l:') || linkNow(abs)) return normaliseLink(s, stainMark(id, abs, { exists: true, size: null, fingerprint: null, entry: 'link', ...found(abs) }, callId));
      const n = snap(abs, o.installKey, s.limit);
      const detail = n.exists ? { exists: true, size: n.regular ? n.size : null, fingerprint: n.regular ? n.fingerprint : null, ...(n.unread ? { entry: 'unreadable' } : {}) } : { exists: false };
      return normalise(s, stainMark(id, abs, { ...detail, ...found(abs) }, callId));
    });
    const rest = mine.length - out.length;
    if (rest > 0 && !pre.beside) out.push(normalise(s, { ...gapMark(id, { lost: `${rest} more file${rest === 1 ? '' : 's'} changed under ${pre.dir} while this command ran: past the ${most} Protocol records for one command, ${rest === 1 ? 'it was' : 'they were'} not fingerprinted`, root: pre.dir }), cause_hint: callId || null }));
    if (blindN && !pre.beside) out.push(normalise(s, { ...gapMark(id, { lost: `${blindN} path${blindN === 1 ? '' : 's'} under ${pre.dir} ${blindN === 1 ? 'sits' : 'sit'} in a folder that could not be read when the command began or ended: whether ${blindN === 1 ? 'it' : 'they'} changed is not known`, root: pre.dir }), cause_hint: callId || null }));
    out.push(...ended(1));
    return out;
  }

  /** Step 2.3: a link's mark names the link, its folder normalised and its own name kept: never the file it names (paths.js resolves). */
  function normaliseLink(s, m) {
    const abs = m.target.path;
    const d = normalisePath(path.dirname(abs), { root: s.root, caseInsensitive: s.ci });
    const name = path.basename(abs);
    const own = d.outside || !s.ci ? name : name.toLowerCase();
    const target = { kind: 'file', path: d.path === '.' ? own : `${d.path}/${own}` };
    if (d.outside) target.outside = true;
    const written = d.outside ? null : d.path === '.' ? name : `${d.as_written || d.path}/${name}`;
    if (written && written !== target.path && written.toLowerCase() === target.path) target.as_written = written; // CASE16
    return { ...m, target };
  }

  /**
   * PC (Protocol 1.3.0; O, 23 Dec: "will protocol be compared?"): what the agent last left in each file no watch covers,
   * by path: `fp` (a fingerprint, or `absent`), the call that left it, and the file's size and times then (`sig`), so a
   * file nothing touched costs one stat. The Sentinel's reading is compared where it watches (2.6); here Protocol's is.
   */
  function leftKeep(s, m) {
    const abs = isObject(m.target) && m.target.kind === 'file' && typeof m.target.path === 'string' ? path.resolve(s.root, m.target.path) : null;
    if (!abs || !m.cause_hint || !isObject(m.detail)) return;
    const fp = m.says === 'deleted' || m.detail.exists === false ? 'absent' : m.detail.fingerprint;
    s.left = s.left || new Map();
    s.left.delete(abs);
    if (typeof fp !== 'string' || stainCovered(s, abs)) return;
    s.left.set(abs, { fp, ref: m.cause_hint, sig: stainSig(abs) });
    const max = Number.isInteger(o.leftMax) ? o.leftMax : LEFT_FILES;
    while (s.left.size > max) s.left.delete(s.left.keys().next().value);
  }
  /**
   * PC: each of those files looked at now, before what is about to begin: one that no longer holds what the agent left is
   * a `fingerprinted` mark of Orunmila's own naming that call (`left_by`), once, with no cause: nothing of the agent's
   * accounts for it. Passed over: a file one of its commands still at work is held for (its end tells, stainClose), one a
   * file tool of its own is writing now, one a watch covers since, and one that cannot be read.
   */
  function leftLook(id, s) {
    const out = [];
    const held = [...(s.csPre || new Map()).values()].flatMap((h) => h.places);
    for (const [abs, was] of s.left || []) {
      if (held.some((p) => stainHolds(s, p, abs)) || (s.writing && [...s.writing.values()].includes(abs))) continue;
      const sig = stainSig(abs);
      if (sig === was.sig && was.sig !== undefined) continue;
      if (stainCovered(s, abs)) {
        s.left.delete(abs);
        continue;
      }
      const n = snap(abs, o.installKey, s.limit);
      const now = !n.exists ? 'absent' : n.regular ? n.fingerprint : null;
      if (now === null) continue;
      if (now === was.fp) {
        was.sig = sig;
        continue;
      }
      s.left.delete(abs);
      const stained = now === 'absent' ? 'deleted' : was.fp === 'absent' ? 'created' : 'modified';
      out.push(normalise(s, stainMark(id, abs, { ...(n.exists ? { exists: true, size: n.size, fingerprint: now } : { exists: false }), stained, left_by: was.ref }, null)));
    }
    return out;
  }
  /** PC: a file tool of the agent's wrote `abs`: each command still at work takes it as it is now, so its end does not claim it. */
  function leftWrote(s, abs) {
    const sig = stainSig(abs);
    for (const { places } of (s.csPre || new Map()).values()) {
      for (const p of places) {
        if (!stainHolds(s, p, abs)) continue;
        if (sig === null) p.files.delete(abs);
        else p.files.set(abs, sig);
      }
    }
  }

  /** Step 2.3 (Fable 6): each command still waiting for its end listed again now, `reason` saying why (`all`: a background one too). */
  function stainPendingEnd(id, s, reason, all) {
    const out = [];
    for (const [k, p] of [...(s.csPre || new Map())]) {
      if (p.background && !all) continue;
      s.csPre.delete(k);
      out.push(...stainClose(id, s, k, p, reason));
    }
    return out;
  }

  /**
   * Step 2.4: a checkout's git folders, from its `.git`: a folder is both; a file (a linked worktree) is one `gitdir:`
   * line, its common folder named by that admin folder's `commondir`. Each is read only as a regular file of at most
   * 4 KiB, opened first and judged on that descriptor (readRegular): a FIFO or a device there never holds the intake
   * (Fable's cold check, 18 Dec, finding 1). Null when there is none to read.
   */
  function gitDirs(top) {
    const dotgit = path.join(top, '.git');
    let st;
    try {
      st = fs.lstatSync(dotgit);
    } catch {
      return null;
    }
    if (st.isDirectory()) return { gitdir: dotgit, common: dotgit };
    const text = readRegular(dotgit, 4096);
    const m = text && /^gitdir: (.+)$/m.exec(text.toString('utf8'));
    if (!m) return null;
    const gitdir = path.resolve(top, m[1].trim());
    const c = readRegular(path.join(gitdir, 'commondir'), 4096); // none: the admin folder is its own
    const named = c ? c.toString('utf8').trim() : '';
    return { gitdir, common: named ? path.resolve(gitdir, named) : gitdir };
  }
  /** Step 2.4: the branch a checkout's HEAD points at, as its ref's path in the common folder; null when HEAD is detached. */
  function headTarget(g) {
    const t = readRegular(path.join(g.gitdir, 'HEAD'), 4096);
    const m = t && /^ref: refs\/heads\/(\S.*)$/m.exec(t.toString('utf8'));
    return m ? path.join(g.common, 'refs', 'heads', ...m[1].trim().split('/')) : null;
  }
  const refRead = () => (Number.isInteger(o.refReadBytes) && o.refReadBytes > 0 ? o.refReadBytes : REF_READ);
  const refMax = () => (Number.isInteger(o.refMaxLogs) && o.refMaxLogs > 0 ? o.refMaxLogs : REF_LOGS);
  const refListMax = () => (Number.isInteger(o.refListMax) && o.refListMax > 0 ? o.refListMax : REF_LIST);
  const byKey = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  /** Step 2.4: the checkouts whose git folders the ref stain reads: the project's, and each worktree it follows. */
  function refTops(s) {
    const tops = [];
    const c = commonDirOf(s.root, { home: userHome() });
    if (c) tops.push(c.top);
    for (const [d, a] of s.follows || new Map()) if (a === 'worktree') tops.push(d);
    return tops;
  }
  /**
   * Step 2.4 (owed item 2, 18 Dec, O: "orunmila shouldnt miss anything"): the refs themselves, read from git's files with
   * no git program, for a move that leaves no reflog line: a tag (git keeps no reflog for tags by default), a ref made
   * where core.logAllRefUpdates is off, a ref file or HEAD written straight. Of each common folder its `packed-refs` (up
   * to PACKED_MAX bytes; parsed again only when its size, time or file id changed) and each loose ref under `refs/` over
   * it; of a linked worktree its own `refs/` (bisect, worktree); of each checkout its HEAD (the branch it names, or its
   * commit when detached). A loose ref is a regular file's first line, read bounded, no link followed, a `.lock` file
   * skipped; object ids only (a symbolic ref is not compared). `of`: the folder each ref was listed under, and `bases`
   * the folders listed, so a folder no longer read (a worktree no longer followed, or removed) is never taken for its refs
   * removed. `over` names a bound met (the list is then not compared). `reftable`: a repository whose refs git keeps in
   * reftable form, which neither this nor the reflogs' reader reads.
   */
  function refList(s) {
    const refs = new Map();
    const of = new Map();
    const heads = new Map();
    const bases = new Set();
    let over = null;
    let reftable = false;
    const max = refListMax();
    s.rsPacked = s.rsPacked || new Map();
    const walk = (dir, base) => {
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (refs.size > max) return;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, base);
        else if (e.isFile() && !e.name.endsWith('.lock')) {
          const r = readRange(p, 0, 160);
          const line = r ? r.buf.toString('utf8').trim() : '';
          if (OBJECT_ID.test(line)) {
            refs.set(p, line);
            of.set(p, base);
          } else {
            refs.delete(p); // a symbolic ref, or one being written: not compared
            of.delete(p);
          }
        }
      }
    };
    for (const top of refTops(s)) {
      const g = gitDirs(top);
      if (!g) continue;
      const ht = readRegular(path.join(g.gitdir, 'HEAD'), 4096);
      const hs = ht ? ht.toString('utf8').trim() : '';
      const hm = /^ref: (refs\/\S.*)$/.exec(hs);
      if (hm) heads.set(path.join(g.gitdir, 'HEAD'), { target: path.join(g.common, ...hm[1].split('/')) });
      else if (OBJECT_ID.test(hs)) heads.set(path.join(g.gitdir, 'HEAD'), { id: hs });
      if (g.gitdir !== g.common && !bases.has(g.gitdir)) {
        bases.add(g.gitdir);
        walk(path.join(g.gitdir, 'refs'), g.gitdir);
      }
      if (bases.has(g.common)) continue;
      bases.add(g.common);
      try {
        if (fs.lstatSync(path.join(g.common, 'reftable')).isDirectory()) reftable = true;
      } catch {
        /* the files form */
      }
      const packedFile = path.join(g.common, 'packed-refs');
      let st = null;
      try {
        st = fs.lstatSync(packedFile);
      } catch {
        /* none packed */
      }
      if (st && st.isFile() && st.size > PACKED_MAX) over = over || `its packed-refs file is over ${PACKED_MAX} bytes`;
      else if (st && st.isFile()) {
        const key = `${st.size}:${st.mtimeMs}:${st.ino}`;
        let hit = s.rsPacked.get(packedFile);
        if (!hit || hit.key !== key) {
          const r = readRange(packedFile, 0, PACKED_MAX);
          const got = new Map();
          for (const line of r ? r.buf.toString('utf8').split('\n') : []) {
            const m = /^(\S+) (refs\/\S+)$/.exec(line.trimEnd());
            if (!m || !OBJECT_ID.test(m[1]) || m[2].split('/').some((x) => x === '' || x === '.' || x === '..')) continue;
            got.set(path.join(g.common, ...m[2].split('/')), m[1]);
          }
          hit = { key, refs: got };
          s.rsPacked.set(packedFile, hit);
        }
        for (const [k, v] of hit.refs) {
          refs.set(k, v);
          of.set(k, g.common);
        }
      }
      walk(path.join(g.common, 'refs'), g.common);
    }
    if (refs.size > max) over = over || `more than ${max} refs`;
    return { refs, of, heads, bases, over, reftable };
  }
  /**
   * Step 2.4 (owed item 2): the refs listed again (refList) and compared with the last list. Each ref, or a checkout's
   * HEAD, that moved with no reflog line giving the move is a move: from and to its object ids (git's zero id for a ref
   * made or removed), no words, `unlogged`. `logged`: this read's moves the reflogs gave, as [ref, to, by HEAD's line];
   * each waits until its ref is there (git writes the line, then the ref) and is used once. A HEAD on one branch at both
   * lists moves with that branch, so it is not compared; one put on another branch, or detached, is. A ref under a
   * folder listed in only one of the two lists is not compared. At `init` the list is only held; past its bound it is
   * named in one gap and not compared.
   */
  function refsNow(s, gap, init, logged) {
    const list = refList(s);
    if (list.reftable && !s.rsReftable) {
      s.rsReftable = true;
      gap("git's refs here are kept in reftable form, which Orunmila does not read: a move of a ref is not seen, from its reflog or from the refs themselves");
    }
    const prev = s.rsRefs;
    const pend = s.rsPend instanceof Map ? s.rsPend : new Map();
    s.rsPend = pend;
    if (list.over) {
      if (!s.rsRefsOver) {
        s.rsRefsOver = true;
        gap(`git's refs, for a move git keeps no reflog for (a tag, by default, or a ref file written straight): ${list.over}, so they are not compared, and such a move is not seen`);
      }
      s.rsRefs = null;
      pend.clear();
      return [];
    }
    s.rsRefs = list;
    if (init || !prev) {
      pend.clear();
      return [];
    }
    for (const [k, to, byHead] of logged) {
      if (byHead && !prev.refs.has(k)) continue; // HEAD's line for a branch not listed before: that branch made is its own move
      pend.delete(k);
      pend.set(k, to);
    }
    while (pend.size > 4096) pend.delete(pend.keys().next().value);
    const moves = [];
    const move = (k, a, b) => {
      pend.delete(k);
      const any = a || b;
      if (any) moves.push({ ref: k, from: a || '0'.repeat(any.length), to: b || '0'.repeat(any.length), message: '', unlogged: true });
    };
    const given = (k, b) => {
      if (b === undefined || pend.get(k) !== b) return false;
      pend.delete(k); // a reflog line gave it
      return true;
    };
    const both = (base) => base !== undefined && prev.bases.has(base) && list.bases.has(base);
    for (const k of [...new Set([...prev.refs.keys(), ...list.refs.keys()])].sort()) {
      if (!both(list.of.get(k) || prev.of.get(k))) continue;
      const a = prev.refs.get(k);
      const b = list.refs.get(k);
      if (given(k, b) || a === b) continue;
      move(k, a, b);
    }
    const val = (h, l) => (h.id !== undefined ? h.id : l.refs.get(h.target));
    for (const [k, hb] of [...list.heads].sort(byKey)) {
      const ha = prev.heads.get(k);
      if (!ha) continue; // a checkout first listed now: held from now
      const b = val(hb, list);
      if (given(k, b) || (ha.target === hb.target && ha.id === hb.id)) continue;
      move(k, val(ha, prev), b);
    }
    return moves;
  }
  /** Step 2.4: the last list (refList) as kept for a restart (writeRefAt): each folder's refs and object ids, each HEAD, the lines waiting. */
  function refsOut(s) {
    const l = s.rsRefs;
    if (!l) return null;
    const bases = {};
    for (const b of [...l.bases].sort()) bases[b] = {};
    for (const [k, v] of [...l.refs].sort(byKey)) bases[l.of.get(k)][k] = v;
    return { bases, heads: Object.fromEntries([...l.heads].sort(byKey)), pend: Object.fromEntries([...(s.rsPend || new Map())].sort(byKey)) };
  }
  /** Step 2.4: a kept list read back at a restart (refResume): null when it is not there or not in its shape. */
  function refsIn(v) {
    const plain = (x) => x && typeof x === 'object' && !Array.isArray(x);
    if (!plain(v) || !plain(v.bases) || !plain(v.heads) || (v.pend !== undefined && !plain(v.pend))) return null;
    const list = { refs: new Map(), of: new Map(), heads: new Map(), bases: new Set(), over: null, reftable: false };
    for (const [b, refs] of Object.entries(v.bases)) {
      if (!plain(refs)) return null;
      list.bases.add(b);
      for (const [k, id] of Object.entries(refs)) {
        if (typeof id !== 'string' || !OBJECT_ID.test(id)) return null;
        list.refs.set(k, id);
        list.of.set(k, b);
      }
    }
    for (const [k, h] of Object.entries(v.heads)) {
      if (plain(h) && typeof h.target === 'string' && h.id === undefined) list.heads.set(k, { target: h.target });
      else if (plain(h) && typeof h.id === 'string' && OBJECT_ID.test(h.id) && h.target === undefined) list.heads.set(k, { id: h.id });
      else return null;
    }
    const pend = new Map();
    for (const [k, to] of Object.entries(v.pend || {})) if (typeof to === 'string' && OBJECT_ID.test(to)) pend.set(k, to);
    return { list, pend };
  }

  /**
   * Step 2.4: the reflog files the ref stain reads for session `s`, each with the ref it names and the group it is read
   * in (a checkout's HEAD, by its folder; a repository's refs, by its common folder): HEAD's of the project's checkout
   * and of each worktree it follows, and, once a common folder, every log under logs/refs, by name: branches,
   * remote-tracking refs, tags, the stash, any other (Fable's check, below its cut). At most the most logs in all, `full`
   * when there were more; a link is never followed. `onHead`: the branches a HEAD read here points at.
   */
  function refLogs(s) {
    const logs = [];
    const groups = new Set();
    const onHead = new Set();
    const max = refMax();
    let full = false;
    const tops = refTops(s);
    const commons = new Set();
    const walk = (logDir, refDir, branch, group, atTop) => {
      let entries;
      try {
        entries = fs.readdirSync(logDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        if (logs.length >= max) {
          full = true;
          return;
        }
        const b = atTop ? e.name === 'heads' : branch; // logs/refs/heads/...: a branch
        if (e.isDirectory()) walk(path.join(logDir, e.name), path.join(refDir, e.name), b, group, false);
        else if (e.isFile()) logs.push({ file: path.join(logDir, e.name), ref: path.join(refDir, e.name), head: false, branch: b, group });
      }
    };
    for (const top of tops) {
      const g = gitDirs(top);
      if (!g) continue;
      const group = `head ${top}`;
      groups.add(group);
      const target = headTarget(g);
      if (target) onHead.add(target);
      if (logs.length >= max) full = true;
      else logs.push({ file: path.join(g.gitdir, 'logs', 'HEAD'), ref: path.join(g.gitdir, 'HEAD'), head: true, branch: false, group, target, linked: g.gitdir !== g.common });
      if (commons.has(g.common)) continue;
      commons.add(g.common);
      groups.add(`refs ${g.common}`);
      walk(path.join(g.common, 'logs', 'refs'), path.join(g.common, 'refs'), false, `refs ${g.common}`, true);
    }
    return { logs, groups, onHead, full };
  }

  /** Step 2.4: the last bytes before `at` of a reflog, held to see it rewritten there (finding 3). */
  function refTail(file, at) {
    const n = Math.min(at, REF_TAIL);
    const r = readRange(file, at - n, n);
    return r ? Buffer.from(r.buf) : Buffer.alloc(0);
  }
  const tailHash = (b) => crypto.createHash('sha256').update(b).digest('hex');
  /** Step 2.4: whether the bytes before h.at are the ones held (a log restored after a restart holds their hash only). */
  const tailSame = (file, h) => (h.tail ? refTail(file, h.at).equals(h.tail) : tailHash(refTail(file, h.at)) === h.tailHash);
  /** Step 2.4: a reflog held from its end now: its id, its size, its last bytes. */
  function refHold(s, file, ref, group) {
    const r = readRange(file, 0, 0);
    if (r) s.rsAt.set(file, { at: r.size, ino: r.ino, dev: r.dev, tail: refTail(file, r.size), ref, group, seen: new Set() });
    refAtDirty = true;
  }

  // Step 2.4 at a restart (18 Dec, O: "orunmila shouldnt miss anything"): where each held session's reflogs were read to.
  const refAtFile = () => path.join(intakeDir, 'reflogs.json');
  let refAtDirty = false; // a read since the last save
  let refAtText = null;
  let refAtFailed = false;
  /**
   * Step 2.4: where each held session's reflogs were read to, kept in <home>/intake/reflogs.json, owner-only, at each
   * held-list write (each payload's end, each poll) and at the stop: of each reflog its path, its file id, how far it was
   * read and a hash of the last bytes read, never its text; of the session the second of its first read and of its last
   * read that moved; and its refs as last listed (refsOut: each ref's commit, each HEAD). A restart reads on from there
   * (refResume). A save that cannot be written removes the last one and the
   * error log says so, so a restart names a gap and never reads on from an old place (a move recorded twice). A stop with
   * no save after its last read (the intake killed between a payload's marks and its end) reads that payload's moves again.
   */
  function writeRefAt() {
    if (o.refStain !== true || !refAtDirty) return;
    refAtDirty = false;
    const held = new Set(engine.held());
    const out = {};
    for (const [id, s] of [...states].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
      if (!held.has(id) || s.ended || !s.rsAt || !Number.isInteger(s.rsSince)) continue;
      const logs = {};
      for (const [f, h] of s.rsAt) logs[f] = { at: h.at, ino: h.ino, dev: h.dev, tail_sha256: h.tail ? tailHash(h.tail) : h.tailHash, ref: h.ref, group: h.group };
      out[id] = { since: s.rsSince, read: Number.isInteger(s.rsRead) ? s.rsRead : s.rsSince, full: s.rsFull === true, logs, refs: refsOut(s) };
    }
    const text = JSON.stringify(out);
    if (text === refAtText) return;
    try {
      ensureDir(intakeDir);
      const tmp = path.join(intakeDir, `reflogs.json.${process.pid}.tmp`);
      fs.writeFileSync(tmp, text, { mode: 0o600 });
      fs.renameSync(tmp, refAtFile());
      refAtText = text;
      refAtFailed = false;
    } catch (e) {
      refAtText = null;
      refAtDirty = true; // tried again at the next save
      try {
        fs.unlinkSync(refAtFile());
      } catch {
        /* none kept */
      }
      if (!refAtFailed) error(`where git's reflogs were read to could not be kept (${e.code || e.message}): after a restart, a move git made while the intake was stopped is named in a gap, not recorded`, null);
      refAtFailed = true;
    }
  }
  /**
   * Step 2.4 at a restart: each resumed session not ended reads on from where its reflogs were read to before the stop, at
   * once, after the restart's gap and its watch's started row, so a move git made while the intake was stopped is
   * recorded (stamped now: the restart's gap names the window). Where that was cannot be read, or was not kept (a save
   * that failed, or a run before 1.3.0), one gap says so, and its reflogs are read from its next payload on.
   */
  function refResume(ids) {
    let saved = null;
    let why = 'was not kept';
    try {
      const v = JSON.parse(readFileNow(refAtFile(), 'utf8'));
      if (v && typeof v === 'object' && !Array.isArray(v)) saved = v;
      else why = `could not be read (${refAtFile()}: not a list of sessions)`;
    } catch (e) {
      if (e.code !== 'ENOENT') why = `could not be read (${refAtFile()}: ${e.code || 'not JSON'})`;
    }
    const ok = (h) => h && typeof h === 'object' && Number.isInteger(h.at) && h.at >= 0 && typeof h.tail_sha256 === 'string' && typeof h.ref === 'string' && typeof h.group === 'string';
    for (const id of ids) {
      const s = states.get(id);
      if (!s || s.ended) continue;
      const r = saved && Object.prototype.hasOwnProperty.call(saved, id) ? saved[id] : null;
      const logs = r && typeof r === 'object' && Number.isInteger(r.since) && r.logs && typeof r.logs === 'object' && !Array.isArray(r.logs) ? Object.entries(r.logs) : null;
      if (!logs || !logs.every(([, h]) => ok(h))) {
        const words = saved && r !== null ? `could not be read (${refAtFile()}: this session's entry is not in its shape)` : why;
        engine.receive(normalise(s, gapMark(id, { lost: `git's own records of how refs moved while the intake was not running: where they were read to before it stopped ${words}, so a move git made then is not recorded; they are read from this session's next payload on`, root: s.root })), {});
        continue;
      }
      const read = Number.isInteger(r.read) ? r.read : r.since;
      s.rsAt = new Map(logs.map(([f, h]) => [f, { at: h.at, ino: h.ino, dev: h.dev, tail: null, tailHash: h.tail_sha256, ref: h.ref, group: h.group, seen: new Set(), after: read }]));
      s.rsSince = r.since;
      s.rsRead = read;
      s.rsLast = read;
      s.rsFull = r.full === true;
      // Owed item 2: the refs as they stood at the last read before the stop, so a ref git keeps no reflog for that moved
      // while the intake was stopped is recorded at once, from and to; not kept (or not in its shape), a gap says so.
      const kept = refsIn(r.refs);
      s.rsRefs = kept ? kept.list : null;
      s.rsPend = kept ? kept.pend : new Map();
      if (!kept) engine.receive(normalise(s, gapMark(id, { lost: "git's refs that keep no reflog (a tag, by default, or a ref file written straight): where they stood before the intake stopped was not kept, so such a move made while it was not running is not seen", root: s.root })), {});
      s.rsReady = true;
      for (const m of refStainRead(id, s)) engine.receive(m, {});
    }
    refAtDirty = true;
  }
  /** Step 2.4 (finding 5): a worktree followed because a command entered it, not made now: its HEAD log is read from its end. */
  function refHoldTop(s, top) {
    if (o.refStain !== true || !s.rsReady || !s.rsAt) return;
    const g = gitDirs(top);
    const file = g && path.join(g.gitdir, 'logs', 'HEAD');
    if (file && !s.rsAt.has(file)) refHold(s, file, path.join(g.gitdir, 'HEAD'), `head ${top}`);
  }
  const fileThere = (f) => {
    try {
      fs.lstatSync(f);
      return true;
    } catch {
      return false;
    }
  };

  /**
   * Step 2.4 (Protocol, the ref stain): git's own reflogs read from the files git keeps, with no git program started; each
   * read as untrusted: a regular file, opened first and judged on that descriptor (readRange), read a part at a time,
   * whole lines of git's shape only, counted in bytes. `init`: each file is held from its end, so only this session's
   * moves are read. Each line appended since is a `git` mark, `modified`, naming the ref, with `detail.reflog` (D-2.4a):
   * the commit before and after and git's own words, empty when git gave none (redacted, cut to REF_MESSAGE; git's name and
   * email are never kept). Fable's cold check (18 Dec) made each of these a record, never silence:
   *   - a log first met later is read from its start (made in the session: a branch, a tag, the stash, a worktree a command
   *     made); a log git renamed (same file id: git branch -m) is read on where it was; a worktree a command entered is held
   *     from its end when it is followed (refHoldTop); past the most logs read, a log first met later is read by git's own
   *     time, from the session's start;
   *   - a log rewritten (shorter, another file, or its last bytes read changed) is named in a gap and read again from its
   *     start, this session's moves only (by git's own time, none twice);
   *   - a log removed (a branch deleted, its log removed) is named in a gap; one gone with the worktree it was read for
   *     (its follow ended) is not;
   *   - a line not in git's shape is counted in a gap; a line longer than the read limit is named and skipped; half a
   *     line waits for its end.
   * A branch's line that gives the move its HEAD's log gave, in this read or the last, for the branch that HEAD points at,
   * is not recorded twice (git writes the two one after the other); a branch made with a worktree is its own (NB); another branch's, a remote-tracking ref's, a tag's
   * and the stash's are their own moves.
   */
  function refStainRead(id, s, init = false, ending = []) {
    const out = refStainMoves(id, s, init);
    // Step 2.4 (1.3.0): a command that ended before this read, or whose end it is (`ending`), made no move a later read finds.
    s.rsLast = secondOf(clock().wall);
    for (const [k, c] of [...s.atWork]) {
      if (c.to === null && !ending.includes(k)) continue;
      s.atWork.delete(k);
      s.atWorkPast.set(k, { ...c, to: c.to === null ? s.rsLast : c.to });
    }
    while (s.atWorkPast.size > 256) s.atWorkPast.delete(s.atWorkPast.keys().next().value);
    return out;
  }

  /**
   * Step 2.4 (1.3.0): who was at work when a move was made, for its mark: `at_work`, this session's commands and MCP tools
   * running in the second git gives the move; `sessions`, the other sessions reading that same reflog (one folder, or two
   * worktrees of one repository) with one running then. A move no reflog line gave has no time, and git's can be wrong (a
   * commit's date can be set): then every one at work since the last read is named, and the move says `untimed`, unless
   * the only one of them was running in the second git gives too.
   */
  function refMakers(id, s, x) {
    const now = secondOf(clock().wall);
    const last = s.rsLast === undefined ? now : s.rsLast;
    const at = x.unlogged ? null : Number(x.time);
    const known = at !== null && at >= last && at <= now;
    const by = (c) => (known ? workedAt(c, at, at) : workedAt(c, last, now) || (at !== null && workedAt(c, at, at)));
    const mine = [...s.atWork].filter(([, c]) => by(c));
    const peers = [...states].filter(([other, t]) => other !== id && x.file && t.rsAt && t.rsAt.has(x.file) && [...t.atWork.values(), ...t.atWorkPast.values()].some(by)).map(([other]) => other).sort();
    const untimed = at !== null && !known && !(at <= now && mine.length === 1 && workedAt(mine[0][1], at, at));
    return { untimed, detail: { ...(mine.length ? { at_work: mine.map(([k]) => k) } : {}), ...(peers.length ? { sessions: peers } : {}) } };
  }

  function refStainMoves(id, s, init) {
    s.rsAt = s.rsAt || new Map();
    refAtDirty = true; // its place is kept at the next held-list write
    const { logs, groups, onHead, full } = refLogs(s);
    const gaps = [];
    const named = (ref) => (path.basename(ref) === 'HEAD' ? 'HEAD' : ref);
    const gap = (lost) => gaps.push(normalise(s, gapMark(id, { lost, root: s.root })));
    if (full && !s.rsFull) {
      s.rsFull = true;
      gap(`git's own records of how refs moved: more than ${refMax()} reflogs, so only the first ${refMax()} are read, and a move recorded in another is not seen`);
    }
    if (init) {
      s.rsSince = Math.floor(Date.parse(clock().wall) / 1000);
      for (const l of logs) refHold(s, l.file, l.ref, l.group);
      refsNow(s, gap, true, []); // owed item 2: the refs themselves, held as they are now
      return gaps;
    }
    const listed = new Set(logs.map((l) => l.file));
    const byId = new Map(); // a held log no longer listed, by its file id: a rename finds it
    for (const [f, h] of s.rsAt) if (!listed.has(f) && h.ino) byId.set(`${h.dev}:${h.ino}`, f);
    const removed = (f, ref) => {
      s.rsAt.delete(f);
      gap(`git's own record of how ${named(ref)} moved was removed (the ref deleted, or its log removed): a move after the last read is not seen`);
    };
    const heads = [];
    const branches = [];
    const limit = refRead();
    let moved = false; // a log read further: the second of this read is kept (writeRefAt)
    for (const l of logs) {
      const st = readRange(l.file, 0, 0);
      if (!st) {
        if (s.rsAt.has(l.file) && !fileThere(l.file)) removed(l.file, l.ref);
        continue;
      }
      let h = s.rsAt.get(l.file);
      let since = null; // read by git's own time: lines from the session's start only
      if (!h) {
        const was = st.ino ? byId.get(`${st.dev}:${st.ino}`) : undefined;
        if (was !== undefined) {
          h = s.rsAt.get(was); // renamed: read on where it was
          s.rsAt.delete(was);
          byId.delete(`${st.dev}:${st.ino}`);
        } else {
          h = { at: 0, tail: Buffer.alloc(0), seen: new Set() };
          if (s.rsFull) since = s.rsSince;
        }
      }
      if (h.at > 0 && (h.ino !== st.ino || h.dev !== st.dev || st.size < h.at || !tailSame(l.file, h))) {
        gap(`git's own record of how ${named(l.ref)} moved was rewritten (made shorter, replaced, or changed where it was read to): it is read again from its start, this session's moves only, and a move it lost is not seen`);
        // Read since a restart, its moves before the stop are not in `seen`: from the second of the last read that moved
        // before the stop on (a move in that very second may be recorded again; one is never dropped).
        since = h.after === undefined ? s.rsSince : Math.max(s.rsSince, h.after);
        h = { at: 0, tail: Buffer.alloc(0), seen: h.seen || new Set(), after: h.after };
      }
      let at = h.at;
      let tail = h.tail || refTail(l.file, at); // restored after a restart: the bytes its hash was checked against
      const seen = h.seen || new Set();
      let bad = 0;
      let skipping = false; // inside a line past the read limit: dropped to its end
      for (let part = 0; part < 64; part++) {
        const r = readRange(l.file, at, limit);
        if (!r || r.buf.length === 0) break;
        const nl = r.buf.lastIndexOf(0x0a);
        if (nl < 0) {
          if (r.buf.length < limit) break; // half a line, git still writing it: read when it ends
          if (!skipping) gap(`a line of git's own record of how ${named(l.ref)} moved is longer than ${limit} bytes: it was skipped, not read`);
          skipping = true;
          at += r.buf.length;
          tail = Buffer.from(Buffer.concat([tail, r.buf]).subarray(-REF_TAIL));
          continue;
        }
        const whole = r.buf.subarray(0, nl + 1);
        const from = skipping ? whole.indexOf(0x0a) + 1 : 0;
        skipping = false;
        for (const one of whole.subarray(from).toString('utf8').split('\n').slice(0, -1)) {
          const m = REFLOG_LINE.exec(one);
          if (!m) {
            bad++;
            continue;
          }
          const key = `${m[1]} ${m[2]} ${m[3]}`;
          if ((since !== null && Number(m[3]) < since) || seen.has(key)) continue;
          seen.add(key);
          (l.head ? heads : branches).push({ ...l, from: m[1], to: m[2], time: m[3], ...refWords(s, m[4] || '') });
        }
        at += nl + 1;
        tail = Buffer.from(Buffer.concat([tail, whole]).subarray(-REF_TAIL));
        if (r.buf.length < limit) break;
      }
      if (bad) gap(`${bad} line${bad === 1 ? '' : 's'} of git's own record of how ${named(l.ref)} moved ${bad === 1 ? 'was' : 'were'} not in git's shape, so not read`);
      while (seen.size > 4096) seen.delete(seen.values().next().value);
      if (at !== h.at) moved = true;
      s.rsAt.set(l.file, { at, ino: st.ino, dev: st.dev, tail, ref: l.ref, group: l.group, seen, after: h.after });
    }
    for (const [f, h] of [...s.rsAt]) {
      if (listed.has(f)) continue;
      const there = fileThere(f);
      if (there && groups.has(h.group)) continue; // past the most logs read: still there, still held
      if (!there && groups.has(h.group)) removed(f, h.ref);
      else s.rsAt.delete(f); // its worktree is no longer followed: its rows said so
    }
    const prev = s.rsPrev || { head: new Set(), branch: new Set() };
    const cur = { head: new Set(), branch: new Set() };
    const now = clock();
    if (moved) s.rsRead = Math.floor(Date.parse(now.wall) / 1000);
    const mark = (x) => {
      const by = refMakers(id, s, x);
      return normalise(s, { schema_version: 1, session_id: id, source: 'git', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: { kind: 'file', path: x.ref }, says: 'modified', detail: { reflog: { from: x.from, to: x.to, message: x.message, ...(x.unlogged ? { unlogged: true } : {}), ...(by.untimed ? { untimed: true } : {}) }, ...by.detail, ...(x.kinds && x.kinds.length ? { redactions: x.kinds } : {}) }, cause_hint: null });
    };
    const out = [];
    // NB (1.3.1): a ref made has no commit before it, and a new worktree's HEAD line has none either: the same move only
    // where git gave both the same words (a first commit, a clone), or the new branch would never be named.
    // With no words at all nothing says a linked worktree's HEAD line and its branch's are one, so each is kept; the main
    // checkout's HEAD has a line with no commit before it only when its own branch is made, so there the two are one.
    const moveKey = (ref, x) => (!/^0+$/.test(x.from) ? `${ref} ${x.from} ${x.to} ${x.time}` : x.message || !x.linked ? `${ref} ${x.from} ${x.to} ${x.time} ${x.message}` : null);
    for (const x of heads) {
      const k = x.target ? moveKey(x.target, x) : null;
      if (k && prev.branch.has(k)) continue; // its branch's line came in the last read
      if (k) cur.head.add(k);
      out.push(mark(x));
    }
    for (const x of branches) {
      const k = moveKey(x.ref, x);
      if (x.branch && onHead.has(x.ref) && (cur.head.has(k) || prev.head.has(k))) continue; // the move HEAD's log gave
      if (x.branch && k) cur.branch.add(k);
      out.push(mark(x));
    }
    // Owed item 2: each ref, or HEAD, that moved with no reflog line giving the move (refsNow), after the moves the
    // reflogs gave. HEAD's line for the branch it points at counts for that branch too (a branch with no log of its own).
    const logged = [];
    for (const x of heads) {
      logged.push([x.ref, x.to, false]);
      if (x.target) logged.push([x.target, x.to, true]);
    }
    for (const x of branches) logged.push([x.ref, x.to, false]);
    for (const x of refsNow(s, gap, false, logged)) out.push(mark(x));
    s.rsPrev = cur;
    return [...gaps, ...out];
  }

  /**
   * Step 2.4: git's own words of a move, masked with the session's patterns and `.env` values before they are cut, and cut
   * between two words: a secret, or a name the shared page masks (the home folder, a line of `.orunmila/redact`), that the
   * cut fell inside would no longer be known, so one with a space in it goes whole. A `…` says it was cut.
   */
  function refWords(s, words) {
    const { text, kinds } = s.log.mask(words);
    if (text.length <= REF_MESSAGE) return { message: text, kinds };
    let names = [userHome()];
    try {
      names = [...homeForms(userHome()), ...readRedactList(s.root)];
    } catch {
      /* the folder the intake runs in is gone, or the list cannot be read: the home folder as given, and no list */
    }
    const plain = (x) => x.replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(/\\/g, '/'); // no letter grows, so places hold
    const folded = plain(text);
    names = names.map((x) => plain(x).replace(/\/+$/, '')).filter((x) => /\s/.test(x));
    const wordEnd = (to) => Math.max(0, text.slice(0, to).search(/\s+\S*$/));
    let at = wordEnd(REF_MESSAGE - 1);
    for (let was = -1; was !== at; ) {
      was = at;
      for (const n of names) {
        const i = at ? folded.lastIndexOf(n, at - 1) : -1;
        if (i !== -1 && i + n.length > at) at = wordEnd(i);
      }
    }
    return { message: `${text.slice(0, at)} …`, kinds };
  }

  /** Step 2.4 (Fable 8): a session's last read, at its end, its release or the intake's stop; none after it until it returns. */
  function refEnd(id, s) {
    if (o.refStain !== true || !s.rsReady) return;
    for (const m of refStainRead(id, s)) engine.receive(m, {});
    s.rsReady = false;
  }

  /** Step 2.4, at each poll: once a watch beat, each session's reflogs read, so a move outside any command is seen too. */
  function refBeat(id, s, now) {
    if (s.rsBeat !== undefined && now - s.rsBeat < beatNs) return;
    s.rsBeat = now;
    for (const m of refStainRead(id, s)) engine.receive(m, {});
  }

  /** Step 2.2: a session that returns (after its release, or the intake's restart) follows again each kept worktree still live. */
  function restoreWorktrees(id, s) {
    for (const d of [...(s.wtKeep || [])]) {
      if (s.follows && s.follows.has(d)) continue;
      if (stillWorktree(s, d)) followWorktree(id, s, d);
      else s.wtKeep.delete(d);
    }
  }
  /** W2: the agent wrote `abs`: inside the project, a folder skipped by design is followed; outside it, only as chosen. */
  function followWrite(id, s, abs) {
    if (!sentinels || !s.watched) return;
    const rel = path.relative(s.root, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      if (isIgnored(rel.split(path.sep).join('/'), s.exclusions || [])) follow(id, s, path.dirname(abs), 'followed');
      return;
    }
    const mem = memoryDir(s);
    if (o.watchMemory === true && mem && (abs === mem || abs.startsWith(mem + path.sep))) return follow(id, s, mem, 'memory');
    if (o.followOutside === true && !tooBroad(path.dirname(abs), { root: s.root, home: o.outsideHome || os.homedir(), caseInsensitive: s.ci })) follow(id, s, path.dirname(abs), 'followed');
  }

  const ensureDir = (d) => fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  for (const x of o.watchExtra || []) {
    try {
      extraRoots.push(fs.realpathSync(x)); // Q12 (a)
    } catch (e) {
      error(`an extra folder to watch could not be found, so it is not watched: ${x} (${e.code || e.message})`, null);
    }
  }
  // TE1 (LD279): with `guard` (on by default since MR7; ORUNMILA_LOG_GUARD=0 turns it off), each session's raw and
  // quarantine logs are watched against Orunmila's own copy in <home>/intake/keep/<session>/, at every write and every
  // heartbeat. SEC3b (LD415): with `guardUnrestored` (on by default since R3-3; ORUNMILA_GUARD_UNRESTORED=0 turns it
  // off), a log whose copy was changed too is still marked. Both defaults: src/opon/intake/switches.js.
  const guardFor = (id) => (o.guard ? { shadowDir: path.join(intakeDir, 'keep', sessionFolderName(id)), markUnrestored: o.guardUnrestored === true } : null);

  function writeHeld() {
    writeRefAt(); // step 2.4: where each held session's reflogs were read to
    const text = JSON.stringify(engine.held());
    if (text === heldText) return;
    ensureDir(intakeDir);
    const tmp = path.join(intakeDir, `held.json.${process.pid}.tmp`);
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, path.join(intakeDir, 'held.json'));
    heldText = text;
  }

  function error(reason, payload) {
    ensureDir(intakeDir);
    const text = redactText(JSON.stringify(payload === undefined ? null : payload) || '').text.slice(0, ERROR_TEXT);
    appendFileNow(path.join(intakeDir, 'errors.jsonl'), JSON.stringify({ observed_at: clock().wall, reason, payload: text }) + '\n', { mode: 0o600 });
    return { ok: false, reason, results: [] };
  }

  /**
   * WB1 (step 1.1, the watch budget): why a session's folder is too broad to walk (root-guard.js), or null. The folder
   * comes from the payload, so it is judged before the Sentinel watches it, the baseline snapshots it, or the closeout
   * rescans it: the file system's root, the user's home folder or one above it, Orunmila's record folder or one holding
   * it, the temp folder itself, a system folder. `ci`: the folder's own case probe.
   */
  function refusalFor(root, ci) {
    const real = (p) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return p;
      }
    };
    const tmp = os.tmpdir();
    let native = root; // W-D10: on Windows, a folder given in its short 8.3 form is judged by its long form too
    if (process.platform === 'win32') {
      try {
        native = fs.realpathSync.native(root);
      } catch {
        /* not there: judged as written */
      }
    }
    return refusedRoot(root, { home: real(o.outsideHome || os.homedir()), tmp: [tmp, real(tmp)], orunmilaHome: real(home), platform: process.platform, env: process.env, caseInsensitive: ci, alsoAs: native !== root ? [native] : [] });
  }

  /** WB6: the most entries a baseline snapshot takes: the Sentinel's files budget for one folder. */
  const budgetFiles = () => ({ ...BUDGET, ...(o.sentinelBudget || {}) }).files;

  /** WB6: the gap that says a session's folder was past the budget for its baseline snapshot, once. */
  function nameBaselineOver(id, s) {
    if (!s.baselineOver || s.baselineOverNamed) return;
    s.baselineOverNamed = true;
    const now = clock();
    const lost = `the baseline snapshot of ${s.root}: it holds more than ${s.baselineOver} files, past the Sentinel's budget (ORUNMILA_SENTINEL_MAX_FILES raises it), so none was taken and the closeout does not rescan it; a change it alone would have found is not seen`;
    engine.receive(normalise(s, { schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: null, says: 'gap', detail: { lost, root: s.root }, cause_hint: null }), {});
  }

  /**
   * UR (1.3.0): each file frozen at the session's start that was there and the system refused, in a gap of its own, once:
   * the header has it as null, as a file that is not there. A restart reads these gaps (turnsFrom).
   */
  function nameUnreadFrozen(id, s) {
    const list = s.unreadFrozen || [];
    s.unreadFrozen = null;
    for (const [abs, code] of list) {
      const lost = `what ${abs} held as this session started: it is there and could not be read (${code}), so a change made to it before it is first read is not known`;
      engine.receive(normalise(s, { ...gapMark(id, { lost, root: s.root, entry: 'unreadable' }), target: { kind: 'file', path: abs } }), {});
    }
  }

  /** F5: the gap of each watch this session joined after it had stopped at its budget (BW1e: or named a folder it cannot watch), once each time its watch begins. */
  function nameJoinedBlind(id, s) {
    if (!s.joinedBlind) return;
    const gaps = s.joinedBlind;
    s.joinedBlind = null;
    for (const detail of gaps) {
      const now = clock();
      engine.receive(normalise(s, { schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: null, says: 'gap', detail, cause_hint: null }), {});
    }
  }

  /** WB1: the gap that names a refused folder, once each time the session's watch begins. */
  function nameRefusal(id, s) {
    if (!s.refused || s.refusalNamed || (!sentinels && !o.baseline)) return;
    s.refusalNamed = true;
    const now = clock();
    const lost = `changes on disk under ${s.root}: it is ${s.refused.words}, which the Sentinel does not watch, snapshot or rescan, because that would read every file under it and hold them in memory. This session's hooks are still recorded; a change on disk here is not seen live. Start the agent in a project folder to have the Sentinel too.`;
    engine.receive(normalise(s, { schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: null, says: 'gap', detail: { lost, root: s.root }, cause_hint: null }), {});
  }

  /** K5 (LD208): what the closeout needs of a session: its baseline, exclusions and lag grace (from its header). */
  const closeoutFacts = (header, baseMap) => ({ baseMap, exclusions: header.config.exclusions || [], graceNs: BigInt(header.config.lag_grace_ms) * NS_PER_MS, closeoutAt: null, tripwire: header.tripwire || null, startedAt: header.observed_at });

  /** CF4 (LD385), with commandFacts: the outside tripwire's fingerprints of the files that run code as the user. */
  function tripwireNow() {
    let home = o.outsideHome || os.homedir();
    try {
      home = fs.realpathSync(home);
    } catch {
      /* a home that is not there: its paths read as absent */
    }
    return tripwireFingerprints(tripwirePaths(home, o.outsidePlatform || process.platform, process.env), o.installKey);
  }

  /**
   * K5 (LD208; lines 445-452): the closeout, with the live flag: the sweep's started mark, a rescan mark
   * for each file that differs from the baseline (changed, new, or gone), then exited, which seals every
   * group (K1). A walk that fails is in the error log; the sweep still ends.
   */
  function sweep(id, s) {
    sweepClose(id, s, sweepOpen(id), undefined);
  }

  /** The sweep's started mark, and the mark maker its other marks use. */
  function sweepOpen(id) {
    const mark = (target, says, detail, source = 'process') => {
      const now = clock();
      return { schema_version: 1, session_id: id, source, agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target, says, detail, cause_hint: null };
    };
    const who = { kind: 'process', name: 'closeout' };
    engine.receive(mark(who, 'started', {}), {});
    return { mark, who };
  }

  /**
   * SN2 (LD295), with `asyncStart`: the closeout's rescan off the intake's thread. Its started mark is written at once;
   * the walk runs in the start worker; the session's own payloads wait in a queue meanwhile, so the sweep's marks stay
   * together, and are written after its exited mark; a walk that fails ends the sweep as one that threw (exit_status fail).
   */
  function sweepOffThread(id, s) {
    const ctx = sweepOpen(id);
    if (!s.baseMap || s.refused) return sweepClose(id, s, ctx, undefined); // F4: a refused folder is never walked
    const q = { root: s.root, limit: s.limit, queue: [], s };
    s.sweeping = q;
    const job = { root: s.root, exclusions: s.exclusions, key: o.installKey, envValues: readEnvEntries(s.root).entries.map((e) => e.value), sentinel: null };
    const done = (given) => {
      sweepClose(id, s, ctx, given);
      s.sweeping = null;
      for (const item of q.queue) apply(item.p, item.from, item);
    };
    (o.prepare || prepareOffThread)(job).then(
      (r) => done({ entries: r.baseline.text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }),
      (e) => done(e instanceof Error ? e : new Error(String(e))),
    );
  }

  /** The sweep's rescan (`given`: a walk made off the thread, or the Error it ended with; undefined: walk here), git, and exited. */
  function sweepClose(id, s, { mark, who }, given) {
    const rescanned = []; // K3: the paths the rescan marked, for git to corroborate
    let walked = 'pass'; // K7 (LD216): fail when the walk threw, so no claim is rated on a walk that did not run
    // F4 (Fable's 1.2.1 check): a folder the run refuses (WB1) is not rescanned, as its gap says, even with a baseline taken
    // before a restart (a session held from 1.2.0, which took one of any folder, or a home folder set differently).
    if (s.baseMap && !s.refused) {
      try {
        if (given instanceof Error) throw given;
        const snap = given !== undefined ? given : snapshot(s.root, { exclusions: s.exclusions, key: o.installKey, envValues: readEnvEntries(s.root).entries.map((e) => e.value) });
        // K5c (LD210 (2)): against what the session last knew of each file, else the baseline, as the engine reads a rescan.
        const known = s.lv && s.lv.on ? s.lv.opon.lastStates() : new Map();
        const last = (p) => (known.has(p) ? known.get(p) : s.baseMap.has(p) ? s.baseMap.get(p) : 'absent');
        const now = new Set();
        const hidden = []; // F9 (LD234): entries the walk could not fingerprint; nothing under them was seen
        for (const e of snap.entries) {
          now.add(e.path);
          if (typeof e.fingerprint !== 'string') {
            hidden.push(e.path);
            // F9 (LD234, Q26): where the session last knew a regular file or nothing, the change is unknown: the existing unknown shape, naming the entry.
            if (typeof last(e.path) === 'string') {
              engine.receive(mark({ kind: 'file', path: e.path }, 'fingerprinted', { exists: true, size: null, fingerprint: null, rescan: true, entry: e.kind }), {});
              rescanned.push(e.path);
            }
            continue;
          }
          if (s.baseMap.get(e.path) === e.fingerprint && last(e.path) === e.fingerprint) continue;
          engine.receive(mark({ kind: 'file', path: e.path }, 'fingerprinted', { exists: true, size: e.size, fingerprint: e.fingerprint, rescan: true }), {});
          rescanned.push(e.path);
        }
        const gone = [...new Set([...s.baseMap.keys(), ...known.keys()])].sort();
        for (const p of gone) {
          if (now.has(p) || typeof last(p) !== 'string' || last(p) === 'absent') continue;
          if (hidden.some((h) => h === '.' || p.startsWith(h + '/'))) continue; // F9: under a link or an unreadable folder: not seen, never read as gone
          engine.receive(mark({ kind: 'file', path: p }, 'fingerprinted', { exists: false, rescan: true }), {});
          rescanned.push(p);
        }
      } catch (e) {
        walked = 'fail';
        error(`the closeout's rescan of session ${id} failed: ${e.message}; the sweep ends without it`, { session_id: id });
      }
      try {
        // K3 (LD217; step 3): git, the last witness, only for a path it lists and the rescan marked.
        const changed = rescanned.length ? gitChanged(s.root, s.ci) : null;
        if (changed) for (const p of rescanned) if (changed.has(p)) engine.receive(mark({ kind: 'file', path: p }, changed.get(p), {}, 'git'), {});
      } catch (e) {
        error(`git at the closeout of session ${id} failed: ${e.message}; the sweep ends without it`, { session_id: id });
      }
    }
    if (o.judge) heartbeatGaps(id, s, mark); // BB5a, with the judge's flag only (Leopard rule 2)
    const end = { exit_status: walked };
    if (s.tripwire) {
      // CF4 (LD385): the start's paths fingerprinted again; each that changed is named, never its content.
      try {
        end.outside_checked = Object.keys(s.tripwire).length;
        end.outside_changed = tripwireChanges(s.tripwire, tripwireFingerprints(Object.keys(s.tripwire), o.installKey));
      } catch (e) {
        delete end.outside_checked;
        error(`the outside tripwire at the closeout of session ${id} failed: ${e.message}`, { session_id: id });
      }
    }
    if (o.commandFacts === true) {
      // CF5 (LD385): the transcript's tool calls since the session started that have no mark in the record.
      try {
        const marked = new Set(checkLog(path.join(sessionsDir, sessionFolderName(id)), 'raw').records.map((r) => r.rec && r.rec.cause_hint).filter(Boolean));
        end.completeness = completeness(readTranscriptCalls(s.transcriptPath, s.startedAt), marked);
      } catch (e) {
        error(`the completeness count at the closeout of session ${id} failed: ${e.message}`, { session_id: id });
      }
    }
    engine.receive(mark(who, 'exited', end), {});
  }

  /**
   * BB5a (LD277; brief v4 lines 670, 686): at the closeout, one gap mark for each hole in the session's raw log longer
   * than its lag grace while the intake held it: no record and no tick, after neither an intake closing note (a release
   * or a planned stop), the session's end, nor a gap already recorded. Its since and until are the records either
   * side, so the judge marks the record Incomplete and verify names the window. A hole a gap names is not marked again.
   */
  function heartbeatGaps(id, s, mark) {
    const recs = checkLog(path.join(sessionsDir, sessionFolderName(id)), 'raw').records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec).slice(1);
    const named = new Set(recs.filter((r) => r.says === 'gap' && isObject(r.detail) && isObject(r.detail.since)).map((r) => r.detail.since.mono_ns));
    let ended = false;
    for (let i = 0; i + 1 < recs.length; i++) {
      const [a, b] = [recs[i], recs[i + 1]];
      if (a.says === 'ended' && isObject(a.target) && a.target.kind === 'session') ended = true;
      if (a.says === 'prompted') ended = false;
      if (ended || b.says === 'gap' || named.has(a.mono_ns)) continue;
      if (a.says === 'exited' && isObject(a.target) && a.target.kind === 'process' && a.target.name === 'intake') continue;
      const ns = BigInt(b.mono_ns) - BigInt(a.mono_ns);
      // 1.3.0: the time the computer slept is no hole, where the clock counted it.
      const slept = b.says === 'tick' && isObject(b.detail) && b.detail.slept_on_clock === true && Number.isInteger(b.detail.slept_ms) ? BigInt(b.detail.slept_ms) * NS_PER_MS : 0n;
      if (ns - slept <= s.graceNs) continue;
      const lost = `no record for ${ns / NS_PER_MS} ms while the intake held this session: no tick was written, so marks sent meanwhile may have been lost (a hang, or the intake busy)`;
      engine.receive(mark(null, 'gap', { lost, since: { mono_ns: a.mono_ns, observed_at: a.observed_at }, until: { mono_ns: b.mono_ns, observed_at: b.observed_at } }), {});
    }
  }

  /** Reopen a session folder that exists (after a restart or a release), with its turns. */
  function reopen(id, dir) {
    const t = turnsFrom(dir);
    const root = t.header.project_root;
    let lv = null; // L1d: the reopened session's live Ọpọ́n, from a replay of its raw log so far
    const log = openSessionLog(dir, { envEntries: readEnvEntries(root).entries, onRecord: live ? (rec) => lv && live.feed(lv, rec) : null, guard: guardFor(id) });
    const header = log.header();
    const baseMap = live && header.baseline ? baselineMap(readFileNow(path.join(dir, 'baseline.jsonl'), 'utf8')) : null;
    if (live) {
      const marks = checkLog(dir, 'raw').records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec).slice(1);
      lv = live.resume(dir, header, baseMap, marks, log); // TE1's rest (LD285): the session log guards the odù and verdict logs too
    }
    const tamper = createTamperWatch({ header: t.header, codeRoot: o.codeRoot, lawPacks: lawPacksFor(root), prior: t.tampered, letGoMs: o.tamperLetGoMs, clock });
    const facts = closeoutFacts(header, baseMap);
    // K5b (LD210 (1)): swept before: never again; ended and not swept: a lag grace after this reopen.
    if (t.swept) facts.closeoutAt = true;
    else if (t.ended && lv) facts.closeoutAt = BigInt(clock().mono) + facts.graceNs;
    const ci = isCaseInsensitive(root);
    return { log, root, ci, refused: refusalFor(root, ci), n: t.n, left: t.left, open: t.open, ended: t.ended, prompts: t.prompts, pre: new Map(), last: BigInt(clock().mono), limit: t.header.config.diff_size_limit_bytes, tamper, lv, wtKeep: new Set(t.worktrees), running: t.running, atWork: t.atWork, atWorkPast: new Map(), programs: t.programs, ...facts };
  }

  /** A new session's header, as its first payload arrives (`at`): its root, its `.env` entries and whether it folds case. */
  function freshHeader(id, p, at = clock()) {
    if (typeof p.cwd !== 'string' || !p.cwd) throw new Error('the payload names no working folder, so the session has no project root');
    const root = fs.realpathSync(p.cwd);
    const entries = readEnvEntries(root).entries;
    const now = at;
    const ci = isCaseInsensitive(root);
    const refused = refusalFor(root, ci); // WB1
    const unreadFrozen = []; // UR: [path, code], each frozen file the system refused now
    // Q42 (LD299, LD328): the extra folders this session's Sentinel watches, as an outside mark's path is written (the real
    // path, `/` separators), so replay reads a file there it saw no change to as saw_nothing; no field when there are none.
    const extras = sentinels ? extrasFor(root).map((x) => x.split(path.sep).join('/')).sort() : [];
    const header = buildHeader({
      sessionId: id,
      root,
      caseInsensitive: ci, // Q25 (LD233): the probe the marks are folded by, in the header for replay
      agent: { name: CC.id, version: null },
      orunmilaVersion: o.orunmilaVersion,
      codeRoot: o.codeRoot,
      lawPacks: lawPacksFor(root),
      hookSettings: hookSettingsFor(root),
      // SEC5c (R3-4): with the laws lock on, the header says so, and the judge reads the repo's rules file under it.
      // SG2: the stall rule (settle/engine.js: a hole ended by the intake's own tick) applies to this session's replay; a
      // header without it replays as before.
      config: { ...(sentinels ? { ...(o.config || {}), exclusions: sentinels.ignoreFor(root), ...(extras.length ? { watch_extra: extras } : {}) } : o.config || {}), ...(o.lawsLock === true ? { laws_lock: true } : {}), stall_hold: true, protocol: true },
      observedAt: now.wall,
      monoNs: now.mono,
      envValues: entries.map((e) => e.value),
      byproducts: Boolean(o.baseline), // the live path's flag (LD166): the byproducts list in the header (A1a, LD175)
      rules: Boolean(o.judge), // the judge's flag (BB6): the rules file's text in the header (Q34)
      tripwire: o.commandFacts === true ? tripwireNow() : null, // CF4 (LD385)
      onUnread: (p, code) => unreadFrozen.some(([x]) => x === p) || unreadFrozen.push([p, code]), // the canon is a law pack and a file of the code: named once
    });
    return { root, entries, ci, header, at, refused, unreadFrozen };
  }

  /**
   * A new session's log. `prepared` (SN1, LD294): its header built when its first payload arrived and, when the start
   * worker gave one, its baseline; without them both are made here, in the intake's thread, as before.
   */
  function start(id, p, prepared = null) {
    const dir = path.join(sessionsDir, sessionFolderName(id));
    if (!prepared && fs.existsSync(path.join(dir, 'raw.jsonl'))) return reopen(id, dir);
    const { root, entries, ci, header, at: now, refused, unreadFrozen } = prepared || freshHeader(id, p);
    let baseline = null;
    let baselineOver = prepared && prepared.baselineOver ? prepared.baselineOver : null; // WB6: the worker found the folder past the budget
    if (o.baseline && !refused && !baselineOver) {
      // Station 4's baseline, at session start (brief v4 lines 385, 387): the same exclusions the header records.
      let b = null;
      try {
        b = prepared && prepared.baseline ? prepared.baseline : snapshot(root, { exclusions: header.config.exclusions, key: o.installKey, envValues: entries.map((e) => e.value), maxEntries: budgetFiles() });
      } catch (e) {
        if (!e || !e.overBudget) throw e;
        baselineOver = e.overBudget; // WB6: whole or not taken; a gap says which (apply)
      }
      if (b) {
        header.baseline = { fingerprint: b.fingerprint };
        baseline = b.text;
      }
    }
    ensureDir(sessionsDir);
    let lv = null; // the session's live Ọpọ́n (L1c): fed each mark its log writes
    const log = createSessionLog(dir, header, { envEntries: entries, baseline, onRecord: live ? (rec) => lv && live.feed(lv, rec) : null, guard: guardFor(id) });
    const baseMap = baseline === null ? null : baselineMap(baseline);
    if (live) lv = live.open(dir, log.header(), baseMap, log); // TE1's rest (LD285)
    const tamper = createTamperWatch({ header: { ...header, project_root: root }, codeRoot: o.codeRoot, lawPacks: lawPacksFor(root), unread: unreadFrozen.map(([abs]) => abs), letGoMs: o.tamperLetGoMs, clock });
    return { log, root, ci, refused, unreadFrozen, baselineOver, n: 0, open: false, prompts: 0, pre: new Map(), last: BigInt(now.mono), limit: header.config.diff_size_limit_bytes, tamper, lv, running: new Map(), atWork: new Map(), atWorkPast: new Map(), ...closeoutFacts(header, baseMap) };
  }

  function normalise(s, m) {
    if (!isObject(m.target) || !['file', 'dir'].includes(m.target.kind) || typeof m.target.path !== 'string' || !m.target.path) return m;
    const n = normalisePath(m.target.path, { root: s.root, caseInsensitive: s.ci });
    const target = { ...m.target, path: n.path };
    if (n.outside) target.outside = true;
    else delete target.outside;
    if (n.as_written) target.as_written = n.as_written; // CASE16: the spelling as written, beside the folded key
    else delete target.as_written;
    return { ...m, target };
  }

  /**
   * SN1 (LD294), with `asyncStart` (ORUNMILA_ASYNC_START=1, off by default): a new session that needs a baseline starts
   * off the intake's thread (start-worker.js), and its payloads wait in a queue meanwhile, each with the time it
   * arrived and the file facts measured then; once its log exists they are written in order. Without it, or for a
   * session whose log exists, everything happens at once, as before.
   */
  const starting = new Map(); // session id -> { f: its header etc., queue: [{ p, from, at, snap }] }
  function payload(p, from = {}) {
    const id = p && p.session_id;
    const sweeping = o.asyncStart && typeof id === 'string' && states.has(id) ? states.get(id).sweeping : null;
    if (sweeping) return enqueue(sweeping, p, from); // SN2: its sweep's marks stay together; this one follows them
    if (o.asyncStart && typeof id === 'string' && id && !states.has(id)) {
      const q = starting.get(id);
      if (q) return enqueue(q, p, from);
      let fresh = false;
      try {
        fresh = Boolean(o.baseline) && !fs.existsSync(path.join(sessionsDir, sessionFolderName(id), 'raw.jsonl'));
      } catch {
        /* an id unsafe as a folder name: apply() refuses it */
      }
      if (fresh) {
        const b = begin(id, p, from);
        if (b) return b;
      }
    }
    return apply(p, from, null);
  }

  /**
   * S5a (H1, D-S5-READ): an Interrupt carries no final text, so the turn's own text is read from its transcript, by the
   * closeout count's rule and cap (CF5, src/capture/completeness.js): a regular file only, up to transcriptMaxBytes.
   * { turnText: the text, '' or null, tooLarge }.
   */
  const there = (f) => typeof f === 'string' && f !== '' && fs.existsSync(f);
  function turnTextNow(p) {
    const r = readTranscriptText(CC.fields.transcriptPath(p), o.transcriptMaxBytes);
    return { turnText: r.transcript === 'read' ? turnAssistantTextOf(r.text) : null, tooLarge: r.transcript === 'too_large', refused: r.transcript === 'none' && there(CC.fields.transcriptPath(p)) };
  }

  /** The file a write's or read's payload names, and its state now (a queued payload's facts are its arrival's). */
  function factsNow(root, p, limit) {
    if (p.hook_event_name === 'Interrupt') return turnTextNow(p); // S5a: the transcript as it was when the payload arrived
    if (p.hook_event_name === LOADS) return typeof p.file_path === 'string' && p.file_path ? snap(path.resolve(root, p.file_path), o.installKey, limit) : null; // HL
    const toolName = CC.fields.toolName(p);
    const input = CC.fields.toolInput(p) || {};
    const kind = toolName ? CC.classifyTool(toolName, input) : null;
    const filePath = kind === 'write' || kind === 'read' ? CC.fields.filePath(input) : null;
    const ev = p.hook_event_name;
    // CF3 (LD385): an install's lock file, as it was when the payload arrived.
    if (kind === 'command' && o.commandFacts === true && installManager(CC.fields.command(input))) return { lock: readLock(root) };
    if (!filePath) return null;
    const measured = (kind === 'write' && (ev === 'PreToolUse' || ev === 'PostToolUse')) || (kind === 'read' && ev === 'PostToolUse');
    return measured ? snap(path.resolve(root, String(filePath)), o.installKey, limit) : null;
  }

  function enqueue(q, p, from) {
    q.queue.push({ p, from, at: clock(), looked: stainArrives(q, p), snap: factsNow(q.root || q.f.root, p, q.limit !== undefined ? q.limit : q.f.header.config.diff_size_limit_bytes) });
    return { ok: true, queued: true, results: [] };
  }

  function begin(id, p, from) {
    let f;
    try {
      f = freshHeader(id, p);
    } catch {
      return null; // apply() writes why to the error log
    }
    if (f.refused) return null; // WB1: no walk off the thread either; apply() starts it with no baseline
    const q = { f, queue: [] };
    starting.set(id, q);
    enqueue(q, p, from);
    const bud = { ...BUDGET, ...(o.sentinelBudget || {}) }; // WB6: the worker holds no more than the watch would
    const job = { root: f.root, exclusions: f.header.config.exclusions, key: o.installKey, envValues: f.entries.map((e) => e.value), maxEntries: bud.files, sentinel: sentinels ? { ignore: sentinels.ignoreFor(f.root), limit: f.header.config.diff_size_limit_bytes, files: bud.files, textBytes: bud.textBytes } : null };
    (o.prepare || prepareOffThread)(job).then(
      (r) => finish(id, q, r),
      (e) => {
        error(`the start of session ${id} could not run off the intake's thread (${e.message}); it ran in it`, { session_id: id });
        finish(id, q, null);
      },
    );
    return { ok: true, queued: true, results: [] };
  }

  /**
   * SN1: the earliest observation of a file wins. The worker reads the tree after the session's first payload, so an
   * agent's write answered at once may land before the worker reads that file; a queued PreToolUse measured it before
   * the write, so its state replaces the worker's entry (the session's start state). Returns the corrected baseline,
   * or null when nothing changed. Stated limit: a person's edit in that same window is read as the start state.
   */
  function earliestWins(base, f, queue) {
    const envValues = f.entries.map((e) => e.value);
    const firsts = new Map();
    for (const item of queue) {
      if (item.p.hook_event_name !== 'PreToolUse' || !item.snap) continue;
      const fp = CC.fields.filePath(CC.fields.toolInput(item.p) || {});
      if (!fp) continue;
      const n = normalisePath(path.resolve(f.root, String(fp)), { root: f.root, caseInsensitive: f.ci });
      if (n.outside) continue;
      const r = redactText(n.path, envValues);
      if (!firsts.has(r.text)) firsts.set(r.text, { snap: item.snap, kinds: r.kinds });
    }
    if (!firsts.size) return null;
    const entries = new Map(base.text.split('\n').filter(Boolean).map((l) => [JSON.parse(l).path, JSON.parse(l)]));
    let changed = false;
    for (const [rel, { snap: sn, kinds }] of firsts) {
      const was = entries.get(rel);
      if (!sn.exists) {
        if (was) changed = entries.delete(rel);
        continue;
      }
      if (!sn.regular || (was && was.fingerprint === sn.fingerprint && was.size === sn.size)) continue;
      entries.set(rel, { path: rel, size: sn.size, fingerprint: sn.fingerprint, ...(kinds.length ? { redactions: kinds } : {}) });
      changed = true;
    }
    if (!changed) return null;
    const text = [...entries.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((e) => canonicalize(e) + '\n').join('');
    return { text, fingerprint: 'sha256:' + crypto.createHash('sha256').update(text, 'utf8').digest('hex') };
  }

  function finish(id, q, r) {
    starting.delete(id);
    let s;
    try {
      const base = r ? r.baseline : null;
      s = start(id, q.queue[0].p, { ...q.f, baseline: (base && earliestWins(base, q.f, q.queue)) || base, baselineOver: r ? r.baselineOver || null : null });
    } catch (e) {
      for (const item of q.queue) error(`the session's log could not be opened: ${e.message}`, item.p);
      return;
    }
    states.set(id, s);
    if (s.lv) live.pair(s.lv);
    watchFor(s, r && r.store ? new Map(r.store) : null);
    for (const item of q.queue) apply(item.p, item.from, item);
  }

  /** One payload into its session's log; `item`, a queued payload with its arrival time and file facts (SN1). */
  function apply(p, from = {}, item = null) {
    const id = p && p.session_id;
    if (typeof id !== 'string' || !id) return error('the payload names no session, so it has no log to go to', p);
    let s = states.get(id);
    if (!s) {
      try {
        s = start(id, p);
      } catch (e) {
        return error(`the session's log could not be opened: ${e.message}`, p);
      }
      states.set(id, s);
      if (s.lv) live.pair(s.lv); // L2 (LD202): the sessions sharing its folder, named in each other's logs
    }
    s.last = BigInt(clock().mono);
    const tp = CC.fields.transcriptPath(p);
    if (typeof tp === 'string' && tp) s.transcriptPath = tp; // CF5: the transcript the closeout reads
    watchFor(s);
    if (o.followWorktrees === true && sentinels && s.wtKeep && s.wtKeep.size) restoreWorktrees(id, s); // step 2.2: a return
    nameRefusal(id, s); // WB1
    nameJoinedBlind(id, s); // F5
    nameBaselineOver(id, s); // WB6
    nameUnreadFrozen(id, s); // UR
    if (o.watchMemory === true && sentinels && memoryDir(s) && fs.existsSync(memoryDir(s))) follow(id, s, memoryDir(s), 'memory'); // W2
    // What was frozen at session start, fingerprinted again at every payload (B3, LD147).
    const tampered = s.tamper.check(p.hook_event_name === 'SessionEnd').map((m) => engine.receive(normalise(s, { ...m, session_id: id }), {}));
    const ev = p.hook_event_name;
    if (ev === 'UserPromptSubmit') s.ended = false; // LD249: a prompt after the end resumes the session
    if (ev === 'UserPromptSubmit') s.prompts++; // step 1.7 (item 2): a prompt reached the intake
    // Step 2.4: each reflog held from its end as the session begins, or returns after its end or release (a prompt): only
    // its own moves are read. Not for an ended session's late payload (Fable 8).
    if (o.refStain === true && !s.rsReady && !s.ended) {
      for (const m of refStainRead(id, s, true)) engine.receive(m, {});
      s.rsReady = true;
    }
    if (ev !== 'SessionEnd') rowsStart(id, s); // W1: the watch's started row, before this payload's marks
    if (ev === 'SessionStart') {
      writeHeld();
      return { ok: tampered.every((r) => r.ok), results: tampered };
    }
    if (ev === 'OrunmilaLawCheck') {
      const c = translateCheck({ sessionId: id, agent: CC.id, turn: s.n > 0 ? `t${s.n}` : null, observedAt: clock().wall, check: p.check });
      const results = c.mark ? [engine.receive(c.mark, from)] : c.rejects.map((r) => engine.receive({ session_id: id, adapter_reject: r.reason, payload: p }, from));
      writeHeld();
      return { ok: results.every((r) => r.ok), results };
    }
    if (s.closeoutAt === true && ev === 'UserPromptSubmit') s.closeoutAt = null; // LD249: resumed after its closeout: its next end sweeps again
    let turn = null;
    if (ev === LOADS) {
      // HL (1.3.0): it opens no turn. Before the first, nothing in this record can have changed the file: not kept.
      if (s.n === 0) {
        writeHeld();
        return { ok: true, results: tampered };
      }
      turn = `t${s.n}`;
    } else if (ev !== 'SessionEnd') {
      if (!s.open) {
        s.n++;
        s.open = true;
      }
      turn = `t${s.n}`;
    }

    // File facts for a write (before and after) or a read (the whole file at hook time).
    const toolName = CC.fields.toolName(p);
    const input = CC.fields.toolInput(p) || {};
    const kind = toolName ? CC.classifyTool(toolName, input) : null;
    const callId = CC.fields.callId(p);
    const filePath = kind === 'write' || kind === 'read' ? CC.fields.filePath(input) : null;
    const abs = filePath ? path.resolve(s.root, String(filePath)) : null;
    // Step 2.2 (the worktree stain): a worktree the command enters is followed before its marks; one it made, at its end.
    // A write of a file tool into one (Fable, below its cut) follows it before the write, as a command entering it would.
    if (o.followWorktrees === true && sentinels && s.watched && abs && kind === 'write' && ev === 'PreToolUse') writeWorktree(id, s, abs);
    if (o.followWorktrees === true && sentinels && s.watched && kind === 'command') worktreesAt(id, s, ev, callId, CC.fields.command(input), p.cwd);
    // Step 2.3 (the command stain): an unwatched folder listed at the command's start; what changed, after its marks.
    // Fable 6: at a turn's end, each command whose end never came (not one run in the background) is listed again then.
    // BG (1.3.0): a command left running; and, at Claude Code's notice, the ends of those this session holds.
    const left = kind === 'command' && ev !== 'PostToolUseFailure' && CC.fields.leftRunning(input, CC.fields.toolResponse(p));
    const ended = ev === 'UserPromptSubmit' ? CC.fields.taskEnds(p).filter((e) => s.running.has(e.call)).map((e) => ({ ...s.running.get(e.call), ...e })) : [];
    const turnEnds = ev === 'Stop' || ev === 'StopFailure' || ev === 'Interrupt';
    // PC: before what this hook tells of: a file outside every watch that no longer holds what the agent left there.
    const looks = o.commandStain === true && (turnEnds || ev === 'UserPromptSubmit' || ev === 'SessionEnd' || (ev === 'PreToolUse' && (kind === 'command' || kind === 'write')));
    const leftNow = looks ? leftLook(id, s) : [];
    if (abs && kind === 'write') {
      s.writing = s.writing || new Map();
      if (ev === 'PreToolUse') s.writing.set(callId, abs);
      else if (ev === 'PostToolUse' || ev === 'PostToolUseFailure') {
        s.writing.delete(callId);
        leftWrote(s, abs);
      }
      if (turnEnds) s.writing.clear();
    }
    const stained = o.commandStain !== true ? [] : kind === 'command' ? commandStainAt(id, s, ev, callId, CC.fields.command(input), p.cwd, left, item && item.looked) : turnEnds ? stainPendingEnd(id, s, STAIN_TURN, false) : [];
    for (const { call } of o.commandStain === true ? ended : []) {
      const pre = s.csPre && s.csPre.get(call);
      if (!pre) continue;
      s.csPre.delete(call);
      stained.push(...stainClose(id, s, call, pre, STAIN_ENDED));
    }
    // Step 2.4 (the ref stain): git's own reflogs read at each command's end; each move, after the command's marks.
    const refMoves = o.refStain === true && s.rsReady && (ended.length || (kind === 'command' && (ev === 'PostToolUse' || ev === 'PostToolUseFailure'))) ? refStainRead(id, s, false, [...(kind === 'command' && !left && ev !== 'PreToolUse' ? [callId] : []), ...ended.map((e) => e.call)]) : [];
    let file;
    const measured = () => (item ? item.snap : snap(abs, o.installKey, s.limit)); // SN1: a queued payload's file as it was when it arrived; WB4: within the session's limit
    if (abs && kind === 'write') {
      if (ev === 'PreToolUse') s.pre.set(callId, measured());
      else if (ev === 'PostToolUse') {
        file = writeFacts(s.pre.get(callId), measured(), abs, String(filePath), s.limit, diffOf);
        s.pre.delete(callId);
      } else if (ev === 'PostToolUseFailure') s.pre.delete(callId);
    } else if (abs && kind === 'read' && ev === 'PostToolUse') {
      const n = measured();
      if (n.regular) file = { size: n.size, fingerprint: n.fingerprint };
    }
    if (ev === LOADS && typeof p.file_path === 'string' && p.file_path) {
      const n = item ? item.snap : snap(path.resolve(s.root, p.file_path), o.installKey, s.limit);
      if (n && n.regular) file = { size: n.size, fingerprint: n.fingerprint };
    }
    // CF3 (LD385), with commandFacts: npm's lock file before an install command and after it; the change goes on its mark.
    let packages = null;
    const manager = kind === 'command' && o.commandFacts === true ? installManager(CC.fields.command(input)) : null;
    if (manager) {
      const lockNow = () => (item && item.snap ? item.snap.lock : readLock(s.root));
      s.lockPre = s.lockPre || new Map();
      if (ev === 'PreToolUse') s.lockPre.set(callId, lockNow());
      else if (left) { /* BG (1.3.0): still installing; compared at its end, below */ }
      else if (ev === 'PostToolUse' || ev === 'PostToolUseFailure') {
        packages = lockChange(manager, s.lockPre.has(callId) ? s.lockPre.get(callId) : undefined, lockNow(), s.root);
        s.lockPre.delete(callId);
      }
    }
    for (const e of ended) {
      if (!s.lockPre || !s.lockPre.has(e.call)) continue;
      e.packages = lockChange(installManager(e.text), s.lockPre.get(e.call), readLock(s.root), s.root);
      s.lockPre.delete(e.call);
    }

    const now = item ? item.at : clock(); // SN1: a queued payload keeps the time it arrived
    const read = ev === 'Interrupt' ? (item ? item.snap : turnTextNow(p)) : null; // S5a (H1)
    const t = translatePayload(p, { turn, observedAt: now.wall, monoNs: from.monoNs !== undefined ? from.monoNs : item ? item.at.mono : undefined, facts: o.commandFacts === true, packages, file, ended, vcs: o.vcsMarks === true, turnText: read ? read.turnText : undefined });
    const results = [];
    for (const m of leftNow) results.push(engine.receive(m, {})); // PC
    for (const { mark, keep } of t.marks) {
      const m = normalise(s, mark);
      if (o.commandStain === true && WROTE.has(m.says)) leftKeep(s, m); // PC
      noteRunning(s.running, m); // BG (1.3.0)
      noteAtWork(s.atWork, m, s.atWorkPast); // step 2.4
      results.push(engine.receive(m, from, keep));
    }
    for (const r of t.rejects) results.push(engine.receive({ session_id: id, adapter_reject: r.reason, payload: p }, from));
    if (dye && !s.ended && !s.endHeld && ev !== 'SessionEnd') {
      if (s.programs && s.programs.length) dye.restore(id, s.programs); // after a restart
      s.programs = null;
      if (kind === 'command' || turnEnds || ev === 'UserPromptSubmit') dye.ask(id, waitedFor(s));
    }
    for (const m of stained) {
      results.push(engine.receive(m, {})); // step 2.3
      if (m.detail.stained) leftKeep(s, m); // PC
    }
    for (const m of refMoves) results.push(engine.receive(m, {})); // step 2.4
    // WT28 (O, 18 Dec): a watched folder the command removed whole: each file the watch held there, deleted, after its marks.
    if (sentinels && s.watched && kind === 'command' && (ev === 'PostToolUse' || ev === 'PostToolUseFailure')) sentinels.replaced(replacedRoots(s));
    if (file && file.diffLost) {
      const gap = {
        schema_version: 1,
        session_id: id,
        source: 'process',
        agent: null,
        turn: null,
        sub_agent: null,
        observed_at: now.wall,
        target: { kind: 'file', path: String(filePath) },
        says: 'gap',
        detail: { lost: 'the diff of this change: it came back empty from a changed text file, so no diff program ran' },
        cause_hint: callId || null,
      };
      results.push(engine.receive(normalise(s, gap), {}));
    }
    if (read && (read.tooLarge || read.refused)) {
      // S5a (D-S5-READ): the interrupted turn's text was not read, so its claim is '': the record says why, never silence.
      const max = o.transcriptMaxBytes === undefined ? TRANSCRIPT_MAX_BYTES : o.transcriptMaxBytes;
      const lost = `the interrupted turn's own text: its transcript is ${read.refused ? 'there and could not be read' : `over ${max} bytes, so it was not read`}, and the turn's claim is empty`;
      results.push(engine.receive({ schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, target: null, says: 'gap', detail: { lost }, cause_hint: null }, {}));
    }
    if (abs && kind === 'write' && ev === 'PostToolUse') followWrite(id, s, abs); // W2: follow the agent
    if (ev === 'Stop' || ev === 'StopFailure' || ev === 'Interrupt') s.open = false; // S5a: each ends its turn
    // D12 (c), LD523: an end the engine held (on the command channel while the pinned process runs) ends nothing yet.
    // A prompt of its own drops the held end in the engine, so its endNow then ends nothing (endHeldNow clears this flag).
    if (ev === 'SessionEnd' && results.some((r) => r && r.endHeld)) s.endHeld = true;
    else if (ev === 'SessionEnd') endSession(id, s);
    // D12 (c): a pinned process that posts for another session has left this one's (after /clear or /resume): a held end
    // of a session pinned to it takes effect now.
    if (from.channel === 'http' && Number.isInteger(from.pid)) {
      for (const [other, t] of states) if (other !== id && t.endHeld && engine.pinOf(other) === from.pid) endHeldNow(other, t);
    }
    writeHeld();
    return { ok: t.rejects.length === 0 && results.every((r) => r.ok), results };
  }

  /**
   * Step 1.7 of the 2026-12-16 plan (backlog item 2, T14): a session that ends with no prompt recorded. Under Claude
   * Code's sandbox its HTTP hooks are dropped with nothing said while the command sender's start and end arrive, so the
   * record held no prompt and read as an empty session. Claude Code's transcript is read then, and only then, by the
   * closeout count's rule and cap: the agent's replies on the main thread since this record began mean its prompts never
   * reached the intake, and one gap says so (S5a's shape: no format change). A transcript over the cap gets a gap saying
   * it was not counted. No transcript, or no reply in it, is a session closed with no prompt: nothing is written. Once a
   * session in this run.
   */
  function nameSilence(id, s) {
    s.silenceNamed = true;
    const r = readTranscriptText(s.transcriptPath, o.transcriptMaxBytes);
    let lost = null;
    const head = "the session's prompts: none reached the intake while it held this session";
    if (r.transcript === 'too_large') {
      const max = o.transcriptMaxBytes === undefined ? TRANSCRIPT_MAX_BYTES : o.transcriptMaxBytes;
      lost = `${head}, and Claude Code's transcript is over ${max} bytes, so it was not read to count the agent's replies`;
    } else if (r.transcript === 'read') {
      const n = transcriptReplies(r.text, s.startedAt);
      if (n) lost = `${head}, yet Claude Code's transcript holds ${n} ${n === 1 ? 'reply' : 'replies'} from the agent since this record began, so its prompts, tool calls and turn ends were lost on the way (the intake was not running for them, or Claude Code dropped its HTTP hooks with nothing said: under its sandbox, behind a proxy, or outside allowedHttpHookUrls; orunmila status names the settings it can read)`;
    }
    if (!lost) return;
    const now = clock();
    engine.receive({ schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, target: null, says: 'gap', detail: { lost }, cause_hint: null }, {});
  }

  /** The session's end (LD55, W1, K5): its watch rows end, it is not ticked, and its closeout comes after a lag grace. */
  function endSession(id, s) {
    if (dye) dye.drop(id); // step 2.5: none of its rows after the end
    if (!s.prompts && !s.silenceNamed) nameSilence(id, s); // step 1.7 (item 2)
    refEnd(id, s); // step 2.4
    for (const m of stainPendingEnd(id, s, STAIN_SESSION, true)) engine.receive(m, {}); // step 2.3 (Fable 6)
    // WT29: the closeout's rescan reads the project only, so each other folder watched for this session (a worktree, one
    // it wrote in, its memory folder) gets a last look now; so does the project where no baseline was taken.
    if (sentinels && s.watched) sentinels.recheck(watchedRoots(s).filter(([, as]) => as !== 'project' || !s.baseMap).map(([r]) => r));
    rowsEnd(id, s, 'the session ended'); // W1: after the end mark; no heartbeat after it
    s.ended = true;
    if (s.lv && s.closeoutAt === null) s.closeoutAt = BigInt(clock().mono) + s.graceNs; // K5: a lag grace after the end
  }
  /** D12 (c), LD523: a held end takes effect. */
  function endHeldNow(id, s) {
    s.endHeld = false;
    if (engine.endNow(id)) endSession(id, s);
  }
  const pinGone = o.pinGone || (() => false);
  const endCheckNs = 1000n * NS_PER_MS; // a held end's pinned process is looked at once a second

  /** Step 2.5, at each poll: a look at the session's programs when one is due. */
  function dyeBeat(id, s) {
    if (s.programs && s.programs.length) dye.restore(id, s.programs); // after a restart, before any payload
    s.programs = null;
    dye.poll(id, waitedFor(s));
  }

  function poll() {
    if (o.guard) for (const s of states.values()) s.log.guard(); // TE1: a change to a log is found by the next heartbeat at the latest
    {
      // D12 (c): a held end takes effect once the session's pinned process is gone.
      const at = BigInt(clock().mono);
      for (const [id, s] of states) {
        if (!s.endHeld || (s.endCheckAt !== undefined && at - s.endCheckAt < endCheckNs)) continue;
        s.endCheckAt = at;
        const pin = engine.pinOf(id);
        if (pin === null || pinGone(pin)) endHeldNow(id, s);
      }
    }
    const ticks = engine.poll();
    const now = BigInt(clock().mono);
    // 1.3.0: a session is let go for being quiet while the computer was awake, not for a sleep.
    const slept = sleep.look(now);
    if (sleptWas !== null && slept.clockMs > sleptWas) for (const s of states.values()) s.last += BigInt(Math.floor(slept.clockMs - sleptWas)) * NS_PER_MS;
    sleptWas = slept.clockMs;
    for (const [id, s] of states) if (!s.sweeping && s.watched && s.follows && s.follows.size) worktreeBeat(id, s, now); // step 2.2
    // WT28: once a watch beat, a watched folder removed whole between commands (a worktree's removal is worktreeBeat's).
    for (const s of states.values()) {
      if (!sentinels || s.sweeping || !s.watched || (s.rtBeat !== undefined && now - s.rtBeat < beatNs)) continue;
      s.rtBeat = now;
      sentinels.replaced(replacedRoots(s));
    }
    if (dye) for (const [id, s] of states) if (!s.sweeping && !s.ended) dyeBeat(id, s); // step 2.5
    // Step 2.4: a session whose reflogs are read (Fable 8: refEnd stops that at its end, its release and the intake's stop).
    if (o.refStain === true) for (const [id, s] of states) if (!s.sweeping && s.rsReady) refBeat(id, s, now);
    for (const [id, s] of states) if (!s.sweeping) rowsBeat(id, s, now); // W1: each watch's heartbeat (SN2: never inside a sweep's marks)
    for (const [id, s] of states) {
      if (s.closeoutAt !== null && s.closeoutAt !== true && now >= s.closeoutAt) {
        s.closeoutAt = true; // once per session
        (o.asyncStart ? sweepOffThread : sweep)(id, s); // SN2: off the thread with asyncStart
      }
    }
    const ms = releaseNs / NS_PER_MS;
    const quiet = ms % 60000n === 0n ? `${ms / 60000n} minutes` : `${ms} ms`;
    const held = new Set(engine.held());
    for (const [id, s] of states) {
      if (s.sweeping) continue; // SN2: released only once its sweep has ended
      if (now - s.last < releaseNs) continue;
      // SG1b (Fable's cold check): a change still in its debounce reaches this session's log before its watch row ends
      // and it is unwatched; unwatchFor marks it unwatched first, so the Sentinel's own close would record it to no one.
      if (sentinels && s.watched) sentinels.flush(watchedRoots(s).map(([r]) => r));
      if (held.has(id)) {
        // LD286 (LD249's open point), with the judge's flag (Leopard rule 2): a session not swept since its last prompt
        // (it never ended, or resumed after its closeout and never ended again) is closed out before it is released, so
        // nothing it holds waits for ever. A later prompt resumes it, as LD249 reads.
        if (o.judge && s.lv && s.closeoutAt === null) {
          s.closeoutAt = true;
          if (o.asyncStart) {
            sweepOffThread(id, s); // SN2: the release waits for it, at a later poll
            if (s.sweeping) continue;
          } else sweep(id, s);
        }
        if (dye) dye.drop(id); // step 2.5
        refEnd(id, s); // step 2.4
        for (const m of stainPendingEnd(id, s, STAIN_RELEASED, true)) engine.receive(m, {}); // step 2.3 (Fable 6)
        rowsEnd(id, s, 'released: the intake let the session go'); // W1: before the release note
        engine.release(id, `released: no payload for ${quiet}`);
      }
      unwatchFor(s);
    }
    writeHeld();
    return ticks;
  }

  function resume(opts = {}) {
    let ids = [];
    try {
      ids = JSON.parse(readFileNow(path.join(intakeDir, 'held.json'), 'utf8'));
    } catch {
      /* no held list: nothing was held */
    }
    const entries = [];
    const failed = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      try {
        const s = reopen(id, path.join(sessionsDir, sessionFolderName(id)));
        states.set(id, s);
        entries.push({ id, log: s.log });
      } catch (e) {
        failed.push({ id, reason: e.message });
        error(`a held session could not be reopened after a restart: ${e.message}`, { session_id: id });
      }
    }
    // N1 (Fable's cold check of 52aca0a): each watch begins once the engine holds every session again, so a gap a watch
    // names as it begins (a folder it cannot watch, one past the watch budget) lands in a held session, after the
    // restart's gap. Begun before, that gap took the session on first and resume refused: the intake could not start
    // again while it held the session (in 1.2.0 for a folder it cannot watch; 1.2.1's budget widened it).
    const out = engine.resume(entries, { also: opts.also });
    for (const e of entries) watchFor(states.get(e.id)); // N1: after the engine holds them
    // W122 F1 (Fable's check of 16 Dec): a session that joined a watch another resumed session began is told now what
    // that watch named as it began, as apply does at its next payload; before, it waited for one (BW3-3).
    for (const e of entries) nameJoinedBlind(e.id, states.get(e.id));
    // Step 2.2: each worktree the log shows followed and not removed, followed again if it is still one (rows: rowsStart).
    if (o.followWorktrees === true && sentinels) for (const e of entries) restoreWorktrees(e.id, states.get(e.id));
    for (const e of entries) if (states.get(e.id).lv) live.pair(states.get(e.id).lv); // L2: after the gaps, as the engine resumes first
    for (const e of entries) rowsStart(e.id, states.get(e.id)); // W1: watched again from now, after the restart's gap
    if (o.refStain === true) refResume(entries.map((e) => e.id)); // step 2.4: a move git made while the intake was stopped
    writeHeld();
    return { ...out, failed: [...out.failed, ...failed] };
  }

  /**
   * The intake's stop (LD56). With `signal` (TE2, LD283): a stop not asked with this run's token (`orunmila intake stop
   * --force` sends one since 1.3.0), so a tampered mark (what: intake_stop, the signal) goes before the closing note in
   * every session not yet ended. With `socket` (SEC1, LD415; D12): a stop asked over the intake's socket with this run's
   * token, the line `orunmila intake stop` sends and the line anything else running as the same user, which can read the
   * token, can send; the same mark, with asked: socket in place of the signal, so the
   * record says where the witness stopped and that it was asked, never who asked.
   */
  function stop(reason, { signal, socket } = {}) {
    const held = new Set(engine.held());
    if (sentinels) sentinels.flush(); // SG1: a change still in its debounce is recorded before the watch rows end
    for (const [id, s] of states) {
      if (!held.has(id)) continue;
      if (dye) dye.drop(id); // step 2.5
      refEnd(id, s); // step 2.4
      for (const m of stainPendingEnd(id, s, STAIN_STOPPED, true)) engine.receive(m, {}); // step 2.3 (Fable 6)
      rowsEnd(id, s, 'the intake stopped'); // W1: before the closing note
    }
    writeRefAt(); // step 2.4: the last read's place, for the restart
    if (sentinels) sentinels.stop();
    const detail = signal ? { what: 'intake_stop', signal } : socket ? { what: 'intake_stop', asked: 'socket' } : null;
    const first = detail
      ? (id, now) => ({ schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: { kind: 'process', name: 'intake' }, says: 'tampered', detail, cause_hint: null })
      : undefined;
    return engine.stop(reason, { first });
  }

  /**
   * D12 (c), LD523: a stop asked over the socket without this run's token (`which`: no_token or bad_token) was refused,
   * and the intake runs on. A tampered mark (what: intake_stop, asked: socket, refused: which) in each held session not
   * ended, at most one per session per refuseMs (60 s unless given): the refusals in between are counted in the next
   * one's reason. One error-log line on the same terms, so a flood of refused lines costs a row a minute, not a row each.
   */
  const refuseNs = BigInt(o.refuseMs === undefined ? 60000 : o.refuseMs) * NS_PER_MS;
  const refusals = new Map(); // session id, or '' for the error log -> { at: mono of the last row, more: refusals since }
  const due = (key, now) => {
    const r = refusals.get(key);
    if (r && now - r.at < refuseNs) {
      r.more++;
      return null;
    }
    refusals.set(key, { at: now, more: 0 });
    return r ? r.more : 0;
  };
  function refusedStop(which) {
    const now = clock();
    const mono = BigInt(now.mono);
    const more = due('', mono);
    if (more !== null) error(`a stop of the intake was asked over its socket without ${which === 'no_token' ? 'a stop token' : 'this run\'s stop token'}, and refused: the intake runs on${more ? ` (${more} more refused since the last such line)` : ''}`, null);
    const out = [];
    for (const id of engine.held()) {
      const s = states.get(id);
      if (s && s.ended) continue;
      const m = due(id, mono);
      if (m === null) continue;
      const detail = { what: 'intake_stop', asked: 'socket', refused: which, ...(m ? { reason: `${m} more stop requests without this run's token were refused since the last such mark` } : {}) };
      out.push(engine.receive({ schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, observed_at: now.wall, mono_ns: now.mono, target: { kind: 'process', name: 'intake' }, says: 'tampered', detail, cause_hint: null }, {}));
    }
    return out;
  }

  /**
   * A gap in every held session, naming what was lost (a squat on the HTTP port, LD139). NL1: with `only`, in that one
   * held session alone (the spool's notes of its own payloads), and naming no other session.
   */
  function gap(lost, only = null) {
    const now = clock();
    const named = engine.held();
    const to = only === null ? named : named.filter((id) => id === only);
    return to.map((id) =>
      engine.receive({ schema_version: 1, session_id: id, source: 'process', agent: null, turn: null, sub_agent: null, target: null, observed_at: now.wall, says: 'gap', detail: { lost: String(lost), ...(only === null ? { sessions: named } : {}) }, cause_hint: null }, {}),
    );
  }

  const watching = () => (sentinels ? sentinels.roots() : []);

  // R3c-1: the Sentinel's health of one watched folder (sentinel.js health), so a caller can wait on its state.
  const watchHealth = (root) => (sentinels ? sentinels.health(root) : { watchers: 0, pending: 0, dropping: false, raw: 0 });

  const dyeSettled = () => (dye ? dye.settled() : Promise.resolve()); // step 2.5: every look under way has ended (the tests' wait)

  return { payload, poll, resume, stop, error, gap, refusedStop, held: engine.held, watching, watchHealth, dyeSettled };
}

module.exports = { createRouter, RELEASE_MS, gitChanged, tooBroad, snapNow: snap };
