// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/render/session-facts.js — PG1 (F33; MR3, LD316; DOC3, LD340): what the pages that show a session (`orunmila trail`,
 * the dashboard) read from its logs in <home>/sessions/<id>/, besides the old event log: the witness gap from the odù
 * log, and the Babaláwo's verdict from the verdict log. Each is null when its log is missing or does not verify, so a
 * page says it is not shown rather than show nothing as clean. Read only; one place, so the two pages cannot drift.
 * W1 (fix round 3): and whether the Sentinel's own watch rows in the raw log prove it watched (`watch`), so neither
 * page calls a session clean that they do not. A session with no raw log (the hooks' route) is read from the event log,
 * where `orunmila watch` writes its rows (2026-12-03, W-D4).
 */

const fs = require('fs');
const path = require('path');
const { readFileNow } = require('../store/no-wait');

function readVerified(file) {
  try {
    const text = readFileNow(file, 'utf8');
    if (!require('../verify/chain').verifyText(text).ok) return null;
    return text.split('\n').slice(0, -1).map((l) => JSON.parse(l));
  } catch {
    return null; // missing, unreadable or not JSON: not shown
  }
}

/** The raw log's records, its chain checked, each continuation's first line left out; null when it is missing or does not verify. */
function rawOf(dir) {
  try {
    const raw = require('../verify/session').checkLog(dir, 'raw');
    return raw.ok && raw.records.length ? raw.records.filter((r) => !(r.part > 1 && r.line === 1)).map((r) => r.rec) : null;
  } catch {
    return null;
  }
}

/**
 * W1 (fix round 3): the Sentinel's watch rows read back from the raw log (src/opon/watch/proof.js); null when it is missing
 * or does not verify. Slice 2.1: `worked` (workedFor below) lets the proof name the folders the agent worked in.
 */
function watchOf(dir, { worked = null, raw = rawOf } = {}) {
  try {
    const recs = raw(dir);
    if (!recs) return null;
    return require('../opon/watch/proof').watchProof({ header: recs[0], marks: recs.slice(1) }, { worked });
  } catch {
    return null;
  }
}

/**
 * S130-11: the session's verdicts as its odù log now stands (src/babalawo/current.js): the verdict log's, and what came
 * after it judged now, nothing written. { records, late }, or null when a log is missing, does not verify, or the rest
 * could not be judged.
 */
function verdictsNow(dir, { raw = rawOf } = {}) {
  const verdicts = readVerified(path.join(dir, 'verdict.jsonl'));
  if (!verdicts) return null;
  try {
    const oduText = readFileNow(path.join(dir, 'odu.jsonl'), 'utf8');
    const odus = oduText.split('\n').slice(0, -1);
    const last = verdicts.filter((r) => r.record === 'session_verdict').pop();
    if (last && last.judged && last.judged.seq === JSON.parse(odus[odus.length - 1]).seq) return { records: verdicts, late: 0 }; // the usual case: no raw log read
    const recs = raw(dir);
    if (!recs) return null;
    const { testDiffsFromMarks, oduRecords } = require('../opon/ledger/beside');
    const now = require('../babalawo/current').currentVerdicts({ header: recs[0], oduText, verdicts, diffs: testDiffsFromMarks({ odus: oduRecords(oduText), marks: recs.slice(1), dir }) });
    return now.ok ? now : null;
  } catch {
    return null;
  }
}

/** W-D4: the standalone Sentinel's rows and the hooks' events in <home>/events.jsonl, through the one proof; null when no event names the session. */
function watchOfEvents(home, sessionId) {
  try {
    const { watchFromEvents, readEvents } = require('../opon/watch/from-events');
    return watchFromEvents(readEvents(home), sessionId);
  } catch {
    return null;
  }
}

/**
 * Slice 2.1: what the watch proof needs to name the folders the agent worked in: the session's events from the event log
 * in <home> (read once per file size and time, from-events.js readEvents), in log order, and the resolver the hooks'
 * route uses for a root. Null when the log cannot be read: the proof then keeps today's rule.
 */
function workedFor(home, sessionId) {
  try {
    const { readEvents, realNative } = require('../opon/watch/from-events');
    return { events: readEvents(home).filter((e) => e && e.session_id === sessionId), real: realNative };
  } catch {
    return null;
  }
}

function sessionFacts(home, sessionId) {
  let dir;
  try {
    dir = path.join(home, 'sessions', require('../opon/intake/paths').sessionFolderName(sessionId));
  } catch {
    return { witnesses: null, judge: null, watch: null }; // an id unsafe as a folder name has no session log
  }
  const report = require('../babalawo/report');
  const odus = readVerified(path.join(dir, 'odu.jsonl'));
  let kept; // one read of the raw log for the two that need it
  const raw = () => (kept === undefined ? (kept = rawOf(dir)) : kept);
  const verdicts = verdictsNow(dir, { raw });
  // W-D4 (2026-12-03): a session the intake never recorded (no raw log at all) is read from the event log, where the
  // hooks and the standalone Sentinel (`orunmila watch`) write, by the same proof. One whose raw log is there but does
  // not verify stays unproven: it is never traded for the event log, which keeps no chain.
  const watch = fs.existsSync(path.join(dir, 'raw.jsonl')) ? watchOf(dir, { worked: workedFor(home, sessionId), raw }) : watchOfEvents(home, sessionId);
  // R3-6: the joint figure leads, with the watched times the Sentinel's rows give (none read: every inside edit it did not record is unproven).
  // R3d-1 (F1): the judge's line through the same watch proof as the report, so a page never says Clean where it says Unproven.
  return { witnesses: odus ? report.witnessGap(odus, { watch: watch || { proven: false, why: 'no_rows', unproven_edits: [] } }) : null, judge: verdicts ? report.verdictLine(verdicts.records, { watch, late: verdicts.late }) : null, watch };
}

module.exports = { sessionFacts, verdictsNow, watchOf, watchOfEvents, workedFor };
