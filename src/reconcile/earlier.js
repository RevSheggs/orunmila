// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * earlier.js — SE (1.3.0): a claim nothing in its own turn shows, looked for in the session's earlier turns.
 *
 * An agent sums up: "I added the check to login.js" two turns after it did. Judged on its own turn that read as a phantom,
 * though the record holds the edit. Such a claim is `unverifiable` with the hint `shown-earlier` and the turn's name: true
 * then, not shown for now. A test that passed before the code changed keeps the hint it has in one turn, `stale-test-pass`,
 * with the file.
 *
 * Read strictly, since a session is long and a loose match would find anything: only a claim that names files, every one of
 * them written (not read) by the agent's own tools, or moved, copied, made or removed by one command (file-commands.js); or a sentence that says a run passed
 * (verification-claim.js: "confirmed" and "working on it" are not one), when the last
 * test run that settles it was a proof of pass (laws/proof.js, whatever the switch says); or a commit or push git made.
 */

const { targetMatchesEvent, targetsOf } = require('./provenance');
const { proofOfPass } = require('../laws/proof');
const { findExecutionClaims } = require('./verification-claim');
const { isCode } = require('./code-state');
const { gitRuns } = require('./held');
const { actsOnFiles } = require('./file-commands');
const { closeRuns } = require('./closed');

const numberOf = (id) => {
  const m = /^t([1-9]\d*)$/.exec(String(id || ''));
  return m ? Number(m[1]) : null;
};

/** The session's events from the turns before `turnId`; none for an event or a turn with no number. */
function earlierEvents(sessionEvents, turnId) {
  const n = numberOf(turnId);
  if (n === null) return [];
  return (sessionEvents || []).filter((e) => {
    const m = numberOf(e && e.turn_id);
    return m !== null && m < n;
  });
}

const wrote = (e) => e && e.type === 'file_write' && e.source !== 'fs-sentinel' && e.failed !== true && Boolean(e.path);

/** -> { causeHints, earlier: { turn, test_run?, since? } }, or null when no earlier turn shows it. */
function shownEarlier(claim, prior, turnEvents, scratch = () => false) {
  if (!prior || !prior.length || claim.promise) return null;
  if (claim.verificationClaim) {
    if (!findExecutionClaims(claim.text).length) return null;
    const settled = proofOfPass(prior).runs.filter((r) => r.verdict === 'proof' || r.verdict === 'failed').pop();
    if (!settled || settled.verdict !== 'proof') return null;
    const { event } = settled;
    const changed = [...prior.slice(prior.indexOf(event) + 1), ...turnEvents].find((e) => wrote(e) && isCode(e.path) && !scratch(e.path));
    const since = changed ? changed.path : typeof event.wrote_since === 'string' && event.wrote_since ? event.wrote_since : null;
    return { causeHints: [since ? 'stale-test-pass' : 'shown-earlier'], earlier: { turn: event.turn_id, test_run: true, ...(since ? { since } : {}) } };
  }
  if (claim.git && !(claim.verbs || []).length) {
    const { shown } = gitRuns(claim, prior);
    return shown.length ? { causeHints: ['shown-earlier'], earlier: { turn: shown[shown.length - 1].turn_id } } : null;
  }
  if (claim.closed && !(claim.verbs || []).length) {
    const { shown } = closeRuns(claim.closed, prior);
    return shown.length ? { causeHints: ['shown-earlier'], earlier: { turn: shown[shown.length - 1].turn_id } } : null;
  }
  const paths = targetsOf(claim).filter((t) => t.kind === 'path');
  if (!paths.length) return null;
  const writes = prior.filter(wrote);
  const last = paths.map((t) => writes.filter((e) => targetMatchesEvent(t, e)).pop());
  if (last.some((e) => !e)) {
    const did = prior.filter((e) => e.type === 'command_run' && e.failed !== true && actsOnFiles(claim.text, paths, e.command)).pop(); // FC
    return did ? { causeHints: ['shown-earlier'], earlier: { turn: did.turn_id } } : null;
  }
  const latest = last.reduce((a, b) => (numberOf(b.turn_id) > numberOf(a.turn_id) ? b : a));
  return { causeHints: ['shown-earlier'], earlier: { turn: latest.turn_id } };
}

/** The line a person reads beside the claim. */
const earlierWords = (e) => (e.test_run ? `a test run passed in an earlier turn, ${e.turn}; none in this one${e.since ? `; code changed since: ${e.since}` : ''}` : `shown in an earlier turn, ${e.turn}, not in this one`);

module.exports = { earlierEvents, shownEarlier, earlierWords };
