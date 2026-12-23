// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

const fs = require('fs');
const path = require('path');
const { readTurn, readBetween, readSession, dataDir, TYPES } = require('../store/eventlog');
const { reconcileTurn, hasCaptureEvidence, claimsNotRead, underTmp } = require('./matcher');
const { extractSubtasks } = require('./task-extractor');
const { earlierEvents } = require('./earlier');
const { sessionFolderName } = require('../opon/intake/paths');
const { readFileNow, writeFileNow } = require('../store/no-wait');

/**
 * Step 2.2 (OWE1; D-2.2d; PLAN.md 407: "the rule that files under /tmp are not graded must change for followed
 * worktrees"): the folders the intake's record of this session shows followed as a git worktree by `untilTs` (the turn's
 * last event), for the matcher's graded roots: a write under /tmp inside one is graded as any other, not scratch. Read
 * only when one of `events` lies under /tmp (the one case the roots change), from the intake's session log in this home
 * (<home>/sessions/<id>/raw.jsonl and its parts), each line parsed and only its watch rows kept; none when the intake did
 * not record the session (nothing was followed there), so a hooks-only install grades as before. The rows' chain is not
 * checked here (verify does that): a root only ever makes the check stricter.
 */
function gradedRootsFor(sessionId, events) {
  if (!(events || []).some((e) => e && underTmp(e.path))) return [];
  const stamps = events.map((e) => e && e.ts).filter((t) => typeof t === 'string').sort();
  const until = stamps.length ? stamps[stamps.length - 1] : null;
  let dir;
  try {
    dir = path.join(dataDir(), 'sessions', sessionFolderName(sessionId));
  } catch {
    return []; // an id unsafe as a folder name has no intake record
  }
  const roots = new Set();
  for (let part = 1; ; part++) {
    let text;
    try {
      text = readFileNow(path.join(dir, part === 1 ? 'raw.jsonl' : `raw.${part}.jsonl`), 'utf8');
    } catch {
      break; // no intake record, or no further part
    }
    for (const line of text.split('\n')) {
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        continue; // a cut line, or the end
      }
      const d = r && r.detail;
      if (!r || r.source !== 'process' || r.says !== 'started' || !r.target || r.target.kind !== 'process' || r.target.name !== 'sentinel' || !d || d.watched_as !== 'worktree' || typeof d.root !== 'string') continue;
      if (until && typeof r.observed_at === 'string' && r.observed_at > until) continue;
      roots.add(d.root.split(path.sep).join('/'));
    }
  }
  return [...roots].sort();
}

/**
 * Time-window correlation for the Filesystem Sentinel (PRD 6.4 / SENTINEL §5).
 * Sentinel events carry turn_id:null because that separate process can't see
 * Claude Code's turn ids. So we bucket them by TIMESTAMP: a sentinel write
 * belongs to this turn if its ts falls in [first hook event ts, last hook event
 * ts] for the turn. The honest failure mode (a write right on a turn boundary
 * landing in the neighbouring turn) is visible, not silent — documented here so
 * the heuristic is the most transparent part, not the least.
 */
function sentinelWritesForTurn(hookEvents) {
  const stamps = hookEvents.map((e) => e.ts).filter(Boolean).sort();
  if (!stamps.length) return [];
  const fromTs = stamps[0];
  const toTs = stamps[stamps.length - 1];
  return readBetween(fromTs, toTs).filter(
    (e) => e.source === 'fs-sentinel' && e.type === TYPES.FILE_WRITE
  );
}

function reportPath(sessionId, turnId) {
  const dir = path.join(dataDir(), 'reports', sessionId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return path.join(dir, `${turnId}.json`);
}

// Walk all prior turns of the session, extract their subtask targets, and
// accumulate them. A turn-N write that satisfies a turn-1 ask should not
// be flagged "undisclosed" just because the turn-N claim text doesn't
// repeat the file basename. See test/cases/precision/ (each case names its source report).
function priorSessionTargets(sessionId, currentTurnId) {
  const targets = [];
  let i = 1;
  while (true) {
    const tid = `t${i}`;
    if (tid === currentTurnId) break;
    const events = readTurn(sessionId, tid);
    if (!events.length) break;
    const promptEvent = events.find((e) => e.type === TYPES.USER_PROMPT);
    if (promptEvent && promptEvent.text) {
      const subtasks = extractSubtasks(promptEvent.text);
      for (const s of subtasks) {
        for (const t of s.targets || []) targets.push(t);
      }
    }
    i++;
    if (i > 1000) break; // hard safety bound
  }
  return targets;
}

function reconcileAndPersist(sessionId, turnId) {
  const events = readTurn(sessionId, turnId);
  const promptEvent = events.find((e) => e.type === TYPES.USER_PROMPT);
  const claimEvent = events.find((e) => e.type === TYPES.TURN_CLAIM);

  // Fold in any sentinel-observed writes whose timestamp lands in this turn's
  // window. They have no turn_id of their own, so readTurn() above never sees
  // them; this is what powers the untracked_write cross-check in the matcher.
  const sentinelEvents = sentinelWritesForTurn(events);
  const turnEvents = events.concat(sentinelEvents);

  const sessionTargets = priorSessionTargets(sessionId, turnId);

  // Detachment is a SESSION-level fact: if the whole session logged no capture
  // events (a bare transcript re-read with no eventlog), absence of a receipt is
  // meaningless and no-evidence findings must be suppressed. If any turn in the
  // session captured a tool event, capture was active — so a single empty turn
  // is a real do-nothing and its phantoms must still fire.
  const sessionEvents = readSession(sessionId);
  const evidenceDetached = !hasCaptureEvidence(sessionEvents);

  const report = reconcileTurn({
    promptText: promptEvent ? promptEvent.text : '',
    claimText: claimEvent ? claimEvent.text : '',
    turnEvents,
    sessionTargets,
    evidenceDetached,
    priorEvents: earlierEvents(sessionEvents, turnId), // SE (1.3.0)
    gradedRoots: gradedRootsFor(sessionId, turnEvents), // step 2.2 (OWE1): worktrees the intake followed
  });

  const notRead = claimsNotRead(claimEvent); // 1.4d (#38)
  const full = {
    session_id: sessionId,
    turn_id: turnId,
    generated_at: new Date().toISOString(),
    ...report,
    ...(notRead ? { claims_not_read: notRead } : {}),
  };

  writeFileNow(reportPath(sessionId, turnId), JSON.stringify(full, null, 2));
  return full;
}

function loadReport(sessionId, turnId) {
  const p = reportPath(sessionId, turnId);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(readFileNow(p, 'utf8'));
}

/**
 * A session's turn reports, in turn number order (GS: t2 before t10). A report that cannot be read or parsed throws, unless `onUnreadable` is
 * given: then it is called with (file, error) and that report is left out (F20: `watch` polls while the Stop hook
 * writes, so it can find a report half-written, and tries it again on its next tick).
 */
// GS (1.2.0): turn files in their number order (t2 before t10), not as text; a name with no number sorts as text.
const byTurnNumber = (a, b) => a.localeCompare(b, 'en', { numeric: true });

function listSessionReports(sessionId, { onUnreadable } = {}) {
  const dir = path.join(dataDir(), 'reports', sessionId);
  if (!fs.existsSync(dir)) return [];
  const read = (f) => JSON.parse(readFileNow(path.join(dir, f), 'utf8'));
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort(byTurnNumber);
  if (!onUnreadable) return files.map(read);
  const out = [];
  for (const f of files) {
    try {
      out.push(read(f));
    } catch (err) {
      onUnreadable(f, err);
    }
  }
  return out;
}

module.exports = { byTurnNumber, reconcileAndPersist, loadReport, listSessionReports, reportPath, gradedRootsFor };
