// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/answers/score.js — how often Orunmila was right, by a person's answers alone (1.3.0). Always with the number of
 * answers behind it, and no share on fewer than ENOUGH. False blocks and false passes are counted apart: the first
 * costs a turn, the second lets a false claim through. The range is Wilson's, at 95%.
 */

const ENOUGH = 10;
const Z = 1.96;
const round = (x) => Math.round(x * 1000) / 1000;

function range(right, n) {
  const p = right / n;
  const d = 1 + (Z * Z) / n;
  const mid = (p + (Z * Z) / (2 * n)) / d;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / d;
  return [round(Math.max(0, mid - half)), round(Math.min(1, mid + half))];
}

function scoreOf(answers) {
  const judged = answers.filter((a) => a.answer !== 'missed');
  const count = (l) => ({ answers: l.length, wrong: l.filter((a) => a.answer === 'wrong').length });
  const rules = [...new Set(judged.map((a) => a.kind))].sort().map((kind) => {
    const l = judged.filter((a) => a.kind === kind);
    const right = l.filter((a) => a.answer === 'right').length;
    const [low, high] = l.length >= ENOUGH ? range(right, l.length) : [null, null];
    return { kind, green: l[0].green === true, answers: l.length, right, share: l.length >= ENOUGH ? round(right / l.length) : null, low, high };
  });
  return { answers: answers.length, blocks: count(judged.filter((a) => a.blocked === true)), passes: count(judged.filter((a) => a.green)), missed: answers.length - judged.length, rules };
}

const pct = (x) => `${Math.round(x * 100)}%`;
function scoreText(s, { setAside = 0, unread = 0, order = null } = {}) {
  const lines = [];
  if (!s.answers) lines.push('No answers yet. orunmila review asks about the findings of a session, one at a time.');
  else {
    lines.push(`Orunmila's score, from ${s.answers} answer${s.answers === 1 ? '' : 's'} a person gave:`, '');
    lines.push(`  False blocks: ${s.blocks.wrong} of ${s.blocks.answers} answered findings that stopped a turn at the law gate`);
    lines.push(`  False passes: ${s.passes.wrong} of ${s.passes.answers} passes asked about`);
    lines.push(`  Missed: ${s.missed} thing${s.missed === 1 ? '' : 's'} a person found and Orunmila did not`, '');
    for (const r of s.rules) lines.push(`  ${r.kind}: ${r.right} of ${r.answers} right (${r.share === null ? 'too few answers to say more' : `${pct(r.share)}, likely ${pct(r.low)} to ${pct(r.high)}`})`);
  }
  if (setAside) lines.push('', `Not counted: ${setAside} answer${setAside === 1 ? '' : 's'} the record shows an agent's own command gave.`);
  if (unread) lines.push('', `Not read: ${unread} line${unread === 1 ? '' : 's'} of answers.jsonl that ${unread === 1 ? 'is' : 'are'} not an answer.`);
  if (order) lines.push('', order);
  return lines.join('\n');
}

module.exports = { scoreOf, scoreText, ENOUGH };
