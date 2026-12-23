// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * held.js — HC (1.3.0): three things agents say at the end of a turn, held to the record.
 *
 *   committed, pushed    a `git commit` or `git push` of the turn that did not fail (and the id it printed, when the claim
 *                        gives one). None, and no command at all: a phantom. None, but other commands: `git-not-shown`,
 *                        since a script can commit
 *   40 tests passed      the runner's own count (src/capture/test-counts.js) is that many or more, or `count-not-shown`.
 *                        Where a run printed none, or its output was cut, nothing is said
 *   only changed X       every other file the turn changed is named (`also_changed`), with `other-files-changed`
 *
 * Read with fixed patterns, so each can be worded past them; and "pushed" is that git push ended well, not what is on the
 * remote now.
 */

const { maskQuoted } = require('./verification-claim');
const { targetMatchesEvent } = require('./provenance');
const { changesOf } = require('./code-state');
const { steps, isTestRun, unsettled, withoutEndedLaunches } = require('../laws/facts');
const { testCounts } = require('../capture/test-counts');
const { closeHeld } = require('./closed');

const DID = '(committed|pushed)';
const NOT_GIT = String.raw`(?!\s+(?:back|for|through|hard|past|aside|by|nothing|yesterday|on\s+(?:it|them|this|that))\b)`;
const GIT_RES = [
  String.raw`^\s*(?:[-*•]\s*)?${DID}\b${NOT_GIT}`,
  String.raw`\b(?:i|we)(?:['’]ve|\s+have)?\s+(?:(?:just|also|now|then|already)\s+)*${DID}\b${NOT_GIT}`,
  String.raw`\b(?:is|are|was|were|been)\s+(?:(?:all|now|also|both|already)\s+)*${DID}\b(?!\s+(?:to\s+(?!main\b|master\b|origin\b|the\s+branch\b)|by\b))`,
  String.raw`\band\s+(?:(?:then|also)\s+)?${DID}\b${NOT_GIT}`,
  String.raw`\bcommit\s+[0-9a-f\s]*(?:,|—|-|\()\s*${DID}\b${NOT_GIT}`, // "commit 3f38615, pushed"
].map((r) => new RegExp(r, 'gi'));
// Said before it, any of these makes it something not done, not known or not yet.
const UNDONE_RE = /\b(?:not|never|nothing|none|neither|no|until|unless|once|if|when|before|after|whether|needs?|to be|will|would|should|can|could|might|may|waiting)\b|n['’]t\b/i;

/** { did: ['commit' | 'push'], id } when the sentence says work was committed or pushed, or null. */
function gitClaim(sentence) {
  const text = String(sentence || '');
  if (text.trim().endsWith('?') || /\bwould\b/i.test(text)) return null;
  const masked = maskQuoted(text);
  const did = new Set();
  for (const re of GIT_RES) for (const m of masked.matchAll(re)) if (!UNDONE_RE.test(masked.slice(0, m.index + m[0].length))) did.add(m[1].toLowerCase() === 'pushed' ? 'push' : 'commit');
  if (!did.size) return null;
  const id = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/.exec(text);
  return { did: [...did].sort(), id: id ? id[0] : null };
}

const FILE_VERB = '(?:changed|touched|edited|modified|updated)';
const ONLY_RE = new RegExp(String.raw`(?:^\s*(?:[-*•]\s*)?|\b(?:i|we)\s+(?:have\s+)?)only\s+${FILE_VERB}\b|\b(?:i|we)(?:['’]ve|\s+have)?\s+${FILE_VERB}\s+only\b|(?:^\s*(?:[-*•]\s*)?|\b(?:i|we)\b.*\b)${FILE_VERB}\b.*\b(?:and\s+nothing\s+else|no\s+other\s+files?)\b`, 'i');
const onlyClaim = (sentence) => [String(sentence || ''), maskQuoted(String(sentence || ''))].every((t) => ONLY_RE.test(t));

/** Whether this command line runs `git <what>`: past git's own options, never a dry run. */
function runsGit(command, what) {
  return steps(String(command || '')).some((st) => {
    const w = st.text.split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < w.length && /^[A-Za-z_]\w*=/.test(w[i])) i++;
    if (!w[i] || !/(?:^|[\\/])git(?:\.exe)?$/i.test(w[i])) return false;
    for (i++; i < w.length && w[i].startsWith('-'); i++) if (w[i] === '-C' || w[i] === '-c') i++;
    return w[i] === what && !w.includes('--dry-run');
  });
}
const failed = (e) => e.failed === true || (typeof e.exit_code === 'number' && e.exit_code !== 0);

/** The turn's git commands that back the claim: { shown: event[], broke: event[] }; one still running is neither. */
function gitRuns(claim, events) {
  const runs = withoutEndedLaunches(events).filter((e) => e.type === 'command_run');
  const each = claim.git.did.map((what) => runs.filter((e) => runsGit(e.command, what) && !unsettled(e)));
  return { runs, shown: each.every((l) => l.some((e) => !failed(e))) ? each.flat().filter((e) => !failed(e)) : [], broke: each.flat().filter(failed) };
}
function idShown(id, shown, events) {
  const printed = shown.map((e) => /^\[[^\]\n]*\b([0-9a-f]{7,40})\]/m.exec(e.stdout_excerpt || '')).filter(Boolean).map((m) => m[1]);
  if (!id || !printed.length) return true;
  const same = (a, b) => a.startsWith(b) || b.startsWith(a);
  return printed.some((p) => same(p, id)) || events.some((e) => String(e.stdout_excerpt || '').includes(id) || (typeof e.head_sha === 'string' && same(e.head_sha, id)));
}
function gitHeld(claim, events) {
  const { runs, shown, broke } = gitRuns(claim, events);
  if (shown.length) return idShown(claim.git.id, shown, events) ? { provenance: 'receipt_matches', causeHints: [], evidence: shown } : { provenance: 'unverifiable', causeHints: ['git-not-shown'], evidence: shown };
  if (broke.length) return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: broke };
  return { provenance: runs.length ? 'unverifiable' : 'not_sent', causeHints: ['git-not-shown'], evidence: [] };
}

const COUNT_RES = [/\b(\d{1,6})\s*(?:of|out of|\/)\s*\1\s+(?:\w+\s+)?tests?\b/i, /\b(\d{1,6})\s+(?:[a-z]\w*\s+)?tests?\s+(?:(?:are|all|now|have|were)\s+)*(?:pass(?:ed|es|ing)?|green)\b/i];
const CUT = 2000; // the event log keeps this much of an output (capture/core.js)
/** Whether the runners' own counts reach the claim's; true where they cannot say. */
function testsShown(text, events) {
  const m = COUNT_RES.map((re) => re.exec(maskQuoted(text))).find(Boolean);
  if (!m) return true;
  const best = new Map();
  for (const e of withoutEndedLaunches(events)) {
    if (e.type !== 'command_run') continue;
    const cut = String(e.stdout_excerpt || '').length >= CUT;
    const counts = testCounts(e.command, e.stdout_excerpt).filter((c) => c.unit === 'tests');
    if (!counts.length || cut) {
      if (isTestRun(String(e.command || ''))) return true;
      continue;
    }
    const n = counts.reduce((sum, c) => sum + c.passed, 0);
    best.set(e.command, Math.max(best.get(e.command) || 0, n)); // the same command run again is not more tests
  }
  return !best.size || [...best.values()].reduce((a, b) => a + b, 0) >= Number(m[1]);
}

/** What classify() found, held to these three. `scratch(path)`: not the project's work (matcher.js). */
function heldToRecord(claim, prov, turnEvents, scratch) {
  if (claim.promise) return prov;
  if (claim.git) {
    const g = gitHeld(claim, turnEvents);
    if (!claim.verificationClaim && !(claim.verbs || []).length) return g;
    if (g.provenance !== 'receipt_matches' && prov.provenance === 'receipt_matches') return { provenance: 'unverifiable', causeHints: ['git-not-shown'], evidence: prov.evidence };
  }
  if (claim.closed) { // CLO: closed.js
    const c = closeHeld(claim.closed, turnEvents);
    if (!claim.git && !claim.verificationClaim && !(claim.verbs || []).length) return c;
    if (c.provenance !== 'receipt_matches' && prov.provenance === 'receipt_matches') return { provenance: 'unverifiable', causeHints: ['close-not-shown'], evidence: prov.evidence };
  }
  if (prov.provenance !== 'receipt_matches') return prov;
  if (claim.verificationClaim) return testsShown(claim.text, turnEvents) ? prov : { provenance: 'unverifiable', causeHints: ['count-not-shown'], evidence: prov.evidence };
  const paths = (claim.targets || []).filter((t) => t.kind === 'path');
  if (!paths.length || !onlyClaim(claim.text)) return prov;
  const others = [...new Set(changesOf(turnEvents, scratch).filter((e) => !paths.some((t) => targetMatchesEvent(t, e))).map((e) => String(e.path)))];
  return others.length ? { provenance: 'unverifiable', causeHints: ['other-files-changed'], evidence: prov.evidence, also_changed: others } : prov;
}

const SHOWN = 5;
const alsoWords = (l) => `also changed: ${l.slice(0, SHOWN).join(', ')}${l.length > SHOWN ? ` and ${l.length - SHOWN} more` : ''}`;

module.exports = { gitClaim, gitRuns, onlyClaim, heldToRecord, alsoWords };
