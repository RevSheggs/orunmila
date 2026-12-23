// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * closed.js — CLO (1.3.0): "I closed #12", "PR #9 is closed" and "Reopened issue #3", held to the record.
 *
 * Shown by a GitHub or GitLab command of the turn that did it to that number and did not fail (`gh issue close 12`, a merge
 * for a pull request), or by one that looked and printed that state. Said of the agent's own act in a turn whose record
 * holds only file work, it is a phantom. Anything else is `close-not-shown`: a script, a connector or the website can
 * close an issue, and so can a commit that says "Fixes #12". Only an issue, a pull request or a ticket given by number is
 * read: "the slice is closed" names nothing a witness can see.
 */

const { maskQuoted } = require('./verification-claim');
const { steps, unsettled, withoutEndedLaunches } = require('../laws/facts');

const URL_RE = /https?:\/\/[^\s<>()[\]`]+\/(?:pull|issues|merge_requests)\/(\d+)/gi;
const ONE = String.raw`(?:(?:issues?|prs?|pull\s+requests?|merge\s+requests?|mrs?|tickets?)\s*)?[#!]\d{1,7}`;
const MANY = String.raw`(?:both\s+)?${ONE}(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)${ONE})*`;
const DID = '(closed|reopened)';
const SOON = String.raw`(?:(?:just|also|now|then|already|both|all)\s+)*`;
const ACT_RE = new RegExp(String.raw`(?:^\s*(?:[-*•]\s*)?|\b(?:i|we)(?:['’]ve|\s+have)?\s+${SOON}|\band\s+(?:(?:then|also)\s+)?)${DID}\s+(?:out\s+)?(${MANY})\b`, 'gi');
const STATE_RE = new RegExp(String.raw`(?:^\s*(?:[-*•]\s*)?|[,;(]\s*|\band\s+|\b(?=(?:issues?|prs?|pull\s+requests?|merge\s+requests?|mrs?|tickets?)\s))(${MANY})\s+(?:is|are|was|were|has\s+been|have\s+been)\s+${SOON}${DID}\b`, 'gi');
const UNDONE_RE = /\b(?:not|never|nothing|none|neither|no|until|unless|once|if|when|before|after|whether|needs?|to be|will|would|should|can|could|might|may|waiting)\b|n['’]t\b/i;
const numbersIn = (text) => [...text.matchAll(/[#!](\d{1,7})/g)].map((m) => Number(m[1]));

/** { numbers, reopened, act } where the sentence says those were closed or reopened, or null. `act`: the agent says it did it. */
function closedClaim(sentence) {
  const text = maskQuoted(String(sentence || '').replace(URL_RE, '#$1'));
  if (text.trim().endsWith('?')) return null;
  const said = (re, did, list) => [...text.matchAll(re)].filter((m) => !UNDONE_RE.test(text.slice(0, m.index + m[0].length))).map((m) => ({ reopened: m[did].toLowerCase() === 'reopened', numbers: numbersIn(m[list]) }));
  const acts = said(ACT_RE, 1, 2);
  const all = acts.concat(said(STATE_RE, 2, 1));
  if (!all.length || all.some((x) => x.reopened !== all[0].reopened)) return null;
  return { numbers: [...new Set(all.flatMap((x) => x.numbers))], reopened: all[0].reopened, act: acts.length > 0 };
}

const NOUN = /^(?:issue|pr|mr)$/;
// steps() drops what is quoted; a number, an address or a state alone in quotes is still the command's own word.
const QUOTED_WORD_RE = /(\s)(['"])#?(\d{1,7}|https?:\/\/[^\s'"]+|state=\w+|\$\{?\w+\}?)\2(?=[\s;&|)]|$)/g;
/** What one command did to, or asked of, the numbered thing: 'did', 'looked' or null. */
function commandOn(command, n, reopened) {
  let looked = null;
  let loop = null; // `for n in 12 13; do gh issue close $n; done`: { name, values }
  for (const st of steps(String(command || '').replace(QUOTED_WORD_RE, '$1$3'))) {
    const w = st.text.split(/\s+/).filter(Boolean);
    if (w[0] === 'for' && w[2] === 'in') loop = { name: w[1], values: w.slice(3) };
    const at = w.findIndex((x) => /(?:^|[\\/])(?:gh|glab)(?:\.exe)?$/i.test(x));
    if (at < 0) continue;
    const rest = w.slice(at + 1);
    const named = rest.some((x) => x === String(n) || new RegExp(`/(?:pull|issues|pulls|merge_requests)/${n}$`).test(x));
    const looped = !named && loop !== null && loop.values.some((v) => v.replace('#', '') === String(n)) && rest.some((x) => x === `$${loop.name}` || x === `\${${loop.name}}`);
    if (!named && !looped) continue;
    if (NOUN.test(rest[0]) && (reopened ? ['reopen'] : ['close', 'merge']).includes(rest[1])) return 'did';
    if (rest[0] === 'api' && rest.some((x) => x === `state=${reopened ? 'open' : 'closed'}`)) return 'did';
    if (looped) continue; // it printed several, and which is which is not read
    if ((NOUN.test(rest[0]) && rest[1] === 'view') || rest[0] === 'api') looked = 'looked';
  }
  return looked;
}
const failed = (e) => e.failed === true || (typeof e.exit_code === 'number' && e.exit_code !== 0);
const stateShown = (out, reopened) => new RegExp(String.raw`(?:^state:\s*|"state":\s*")(?:${reopened ? 'open' : 'closed|merged'})\b`, 'im').test(String(out || ''));

/** The turn's events that show it, for every number, and the closes that failed. */
function closeRuns(closed, events) {
  const runs = withoutEndedLaunches(events).filter((e) => e.type === 'command_run' && !unsettled(e));
  const broke = [];
  const each = closed.numbers.map((n) => {
    const on = runs.map((e) => [e, commandOn(e.command, n, closed.reopened)]).filter(([, k]) => k);
    broke.push(...on.filter(([e, k]) => k === 'did' && failed(e)).map(([e]) => e));
    const did = on.filter(([e, k]) => !failed(e) && (k === 'did' || stateShown(e.stdout_excerpt, closed.reopened))).map(([e]) => e);
    const states = events.filter((e) => e.type === 'pr_state' && Number(e.pr_number) === n && (closed.reopened ? ['open'] : ['closed', 'merged']).includes(e.pr_state));
    return did.concat(states);
  });
  return { shown: each.every((l) => l.length) ? [...new Set(each.flat())] : [], broke };
}

const FILE_WORK = new Set(['file_read', 'file_write', 'file_text', 'user_prompt', 'turn_claim']);
/** What the record holds of it, in provenance.js's terms. */
function closeHeld(closed, events) {
  const { shown, broke } = closeRuns(closed, events);
  if (shown.length) return { provenance: 'receipt_matches', causeHints: [], evidence: shown };
  if (broke.length) return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: broke };
  const nothingElse = events.every((e) => FILE_WORK.has(e.type));
  return { provenance: closed.act && nothingElse ? 'not_sent' : 'unverifiable', causeHints: ['close-not-shown'], evidence: [] };
}

module.exports = { closedClaim, closeRuns, closeHeld };
