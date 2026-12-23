// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/render/trailer.js — MR4 (LD318; O's approval of R4 in research/market-landscape.md, LD315): a session's verdict as
 * git trailers, so a reviewer sees it on the commit and in the pull request.
 *
 *   Orunmila-Session: <session id>
 *   Orunmila-Verdict: <the session verdict> (<judge> <version>) | open (not closed out yet) | not judged (no verdict log)
 *   Orunmila-Seal: <the raw log's last hash at the closeout, from footer.json> | (only when the session closed out)
 *
 * A convenience, never evidence: anyone, the agent included, can write or strip a trailer. The evidence is the session's
 * logs, which `orunmila verify` checks; the seal names which record to verify. It is outside the evidence
 * path (brief line 495): it writes nothing of Orunmila's, only the commit message a person asked it to.
 *
 * R3d-1 (F1): `watch` is the session's watch proof (src/opon/watch/proof.js), the same rule the report applies: a judge's
 * `clean` the watch rows do not prove reads `unproven (judge: clean, ...)`; no watch given is not proven.
 *
 *   trailerLines({ sessionId, footer, sessionVerdict, watch }) -> [line, ...]
 *   appendTrailers(message, lines) -> the message with the lines as its last paragraph's trailers; a line already there
 *                                     is not added again, and an Orunmila trailer for another session is replaced
 */

const KEYS = ['Orunmila-Session', 'Orunmila-Verdict', 'Orunmila-Seal'];

/** The words for each reason a judge's `clean` is not shown as clean (proof.js unprovenWhy): the trailer's and `orunmila judge`'s. */
function whyWords(why) {
  const { WORKED_UNWATCHED_WORDS, CLAIMS_UNREAD_WORDS } = require('../opon/watch/proof');
  return why.map((w) => (w === 'nothing_judged' ? 'the judge had no record of this session to judge' : w === 'worked_unwatched' ? WORKED_UNWATCHED_WORDS : w === 'claims_unread' ? CLAIMS_UNREAD_WORDS : 'the watch rows do not prove the Sentinel watched'));
}

function trailerLines({ sessionId, footer, sessionVerdict, watch = undefined }) {
  const { provenVerdict, unprovenWhy, judgedOf } = require('../opon/watch/proof');
  const out = [`Orunmila-Session: ${sessionId}`];
  if (sessionVerdict) {
    const judge = `${sessionVerdict.judge.name} ${sessionVerdict.judge.version}`;
    const judged = judgedOf(sessionVerdict.counts); // 1.4b: counts that hold no record: the judge judged nothing
    const v = provenVerdict(sessionVerdict.verdict, watch, judged);
    const why = whyWords(unprovenWhy(sessionVerdict.verdict, watch, judged));
    out.push(v === sessionVerdict.verdict ? `Orunmila-Verdict: ${v} (${judge})` : `Orunmila-Verdict: ${v} (judge: ${sessionVerdict.verdict}, ${judge}; ${why.join('; ')})`);
  }
  else if (footer) out.push('Orunmila-Verdict: not judged (no verdict log)');
  else out.push('Orunmila-Verdict: open (not closed out yet)');
  if (footer && footer.raw && footer.raw.hash) out.push(`Orunmila-Seal: ${footer.raw.hash}`);
  return out;
}

function appendTrailers(message, lines) {
  const text = String(message).replace(/\s+$/, '');
  const kept = text.split('\n').filter((l) => !KEYS.some((k) => l.startsWith(`${k}:`)));
  const body = kept.join('\n').replace(/\s+$/, '');
  const paras = body.split(/\n\s*\n/);
  const last = paras[paras.length - 1] || '';
  // Git reads trailers from the last paragraph when every line in it is `Key: value`: join that block, else start one.
  const isTrailers = body && last.split('\n').every((l) => /^[A-Za-z0-9-]+: \S/.test(l));
  return (body ? body + (isTrailers ? '\n' : '\n\n') : '') + lines.join('\n') + '\n';
}

module.exports = { trailerLines, appendTrailers, whyWords, KEYS };
