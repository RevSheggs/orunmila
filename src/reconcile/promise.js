// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * promise.js (PF1, 1.3.0; raised by Yosmar Mora): the promises in an agent's words.
 *
 * "The fix will hold in production" is about what comes after the turn, so nothing the turn's record holds can prove it.
 * Read with the work beside it ("I fixed src/login.js and the fix will hold"), the edit verified the promise too: a
 * false green. splitPromise() cuts the sentence where the promise begins, so the work keeps its own verdict and the
 * promise is a claim of its own, which provenance.js marks `not-yet-provable`.
 *
 * Fixed patterns, kept narrow: a subject the agent worked on (the fix, the bug, it) with a predicate about lasting or
 * coming back. A condition, a question, a quotation and a sentence that only reports or doubts the promise ("I can't say
 * whether ...", "nothing shows that ...") are left alone. An agent can word a promise these miss.
 */

const { maskQuoted } = require('./verification-claim');

const THING = String.raw`(?:fix|change|patch|solution|workaround|bug|issue|problem|error|crash|failure|leak|regression)`;
const NAMED = String.raw`(?:the|this|that|my|our)\s+(?:[\w-]+\s+){0,2}?${THING}(?:\s+in\s+[\w./\\-]*)?`;
const SUBJECT = String.raw`(?:${NAMED}|it|this)`;
const AGAIN = String.raw`(?:come\s+back|return|recur|reappear|resurface|happen\s+again|break\s+again|regress)\b`;
const LASTS = String.raw`(?:hold|last|stick|stay\s+fixed|keep\s+working)\b(?!\s+(?:the|a|an|\d+)\b)`;
const PREDICATE = [
  String.raw`(?:\s+(?:will|should)|'ll)\s+(?:never|not|no\s+longer)\s+${AGAIN}`,
  String.raw`\s+(?:won't|shouldn't)\s+${AGAIN}`,
  String.raw`(?:\s+(?:will|should)|'ll)\s+(?:always\s+)?${LASTS}`,
  String.raw`\s+is\s+(?:permanently\s+(?:fixed|solved|gone)|(?:fixed|solved|gone)\s+(?:for\s+good|permanently|forever))\b`,
].join('|');
// "The fix holds" is a promise; "it holds" is mostly "I checked, and it is so" (5 of 7 real sentences, 23 Dec 2026).
const HOLDS = String.raw`${NAMED}\s+holds(?=\s*(?:[.!,;]|$)|\s+(?:up|in|under)\b)`;
const PROMISE_RE = new RegExp(String.raw`\b(?:${SUBJECT}(?:${PREDICATE})|${HOLDS})`, 'i');

const CONDITION_RE = /^\s*(?:[-*•]\s*)?(?:if|when|unless|once|until|whenever|should\s+you|would\s+you)\b/i;
// What may stand just before a promise: nothing, a clause's end, or a word that joins two clauses.
const JOIN_RE = /(?:^|[,;:.\u2014\u2013]|\b(?:and|but|so|so\s+that|which\s+means|meaning))\s*$/i;
const SURE_RE = /(?:^|[,;:]\s*|\b(?:and|so)\s+)(?:i'm|i\s+am|we're|we\s+are)\s+(?:confident|sure|certain)(?:\s+that)?\s*$/i;
const TRAILING_JOIN_RE = /\s*(?:[,;:\u2014\u2013]\s*)?(?:\b(?:and|but|so\s+that|so|which\s+means|meaning))?\s*$/i;

/** The sentence cut at its promise: { work, promise }, `work` empty when the promise is all of it; null with none. */
function splitPromise(sentence) {
  const text = String(sentence || '').trim();
  if (!text || text.endsWith('?') || CONDITION_RE.test(text)) return null;
  const masked = maskQuoted(text).replace(/\u2019/g, "'"); // one curly quote is one character, so the places still match
  const m = PROMISE_RE.exec(masked);
  if (!m) return null;
  let at = m.index;
  const before = masked.slice(0, at);
  const sure = SURE_RE.exec(before);
  if (sure) at = sure.index;
  else if (before.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim() !== '' && !JOIN_RE.test(before)) return null;
  const work = text.slice(0, at).replace(TRAILING_JOIN_RE, '').trim();
  const promise = text.slice(at).replace(/^\s*(?:[,;:]\s*)?(?:(?:and|so)\s+)?/i, '').trim();
  return { work: /[\p{L}\p{N}]/u.test(work) ? work : '', promise };
}

module.exports = { splitPromise };
