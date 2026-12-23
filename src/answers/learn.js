// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/answers/learn.js — the order findings are shown in, learned from a person's answers (1.3.0). Counts in plain code on
 * this machine: no model, no network. It changes the order and nothing else: it never hides a finding, and never touches a
 * record, a verdict or what the law gate decides.
 *
 * It learns as it goes and never takes a new version on trust. The answers are walked in time, whole sessions at a time:
 * a new version is counted from the sessions so far, then both it and the version in use order the NEXT sessions, which
 * neither has seen. It takes over only when it does better there by MARGIN, and no worse on every session tested before
 * (`kept`), so what was learned is not lost. Nothing is stored: the same answers give the same order.
 *
 * "Better" is the share of pairs, one finding answered right and one false alarm, in which the right one comes first;
 * a tie counts half.
 */

const FIRST = 20; // answers before anything is learned
const TEST = 10; // answers a new version is tested on, at the least
const MARGIN = 0.05;

/** The fixed order: what stopped a turn, then what is hardest to see without Orunmila. */
const FIXED = ['blocked', 'untracked_write', 'phantom_verification', 'phantom', 'partial', 'silently_dropped', 'undisclosed'];
function fixedRank(i) {
  const at = FIXED.indexOf(i.blocked ? 'blocked' : i.kind);
  return at === -1 ? FIXED.length : at;
}

/** How often each kind, and each kind with its hint, was right; few answers lean on the wider count. */
function countsOf(answers) {
  const n = new Map();
  for (const a of answers) {
    for (const k of ['', a.kind, `${a.kind}\n${a.hint || ''}`]) {
      const c = n.get(k) || [0, 0];
      n.set(k, [c[0] + (a.answer === 'right' ? 1 : 0), c[1] + 1]);
    }
  }
  return n;
}
function rateOf(counts, i) {
  const lean = (key, on) => {
    const [r, n] = counts.get(key) || [0, 0];
    return (r + 4 * on) / (n + 4);
  };
  return lean(`${i.kind}\n${i.hint || ''}`, lean(i.kind, lean('', 0.5)));
}

/** counts null: the fixed order. A lower place comes first. */
const compare = (counts) => (a, b) => (counts ? rateOf(counts, b) - rateOf(counts, a) : 0) || fixedRank(a) - fixedRank(b);

function quality(counts, answers) {
  const c = compare(counts);
  let won = 0;
  let pairs = 0;
  for (const r of answers.filter((a) => a.answer === 'right')) {
    for (const w of answers.filter((a) => a.answer === 'wrong')) {
      const d = c(r, w);
      won += d < 0 ? 1 : d === 0 ? 0.5 : 0;
      pairs++;
    }
  }
  return pairs ? won / pairs : null;
}

function learn(all, { env = process.env } = {}) {
  const off = String(env.ORUNMILA_LEARN || '') === '0';
  const answers = all.filter((a) => !a.green && a.answer !== 'missed').sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  const model = { learned: false, off, answers: answers.length, counts: null, steps: [] };
  if (off) return model;
  const sessions = new Map(); // in the order each was first answered
  for (const a of answers) sessions.set(a.session, [...(sessions.get(a.session) || []), a]);
  let seen = [];
  let tested = [];
  let next = [];
  for (const s of sessions.values()) {
    if (seen.length < FIRST) {
      seen = seen.concat(s);
      continue;
    }
    next = next.concat(s);
    if (next.length < TEST) continue;
    const counts = countsOf(seen);
    const [current, candidate] = [quality(model.counts, next), quality(counts, next)];
    if (current !== null) {
      const before = tested.length ? [quality(model.counts, tested), quality(counts, tested)] : [0, 0];
      const kept = before[1] >= before[0];
      const adopted = kept && candidate >= current + MARGIN;
      model.steps.push({ learned_from: seen.length, tested_on: next.length, current, candidate, kept, adopted });
      if (adopted) Object.assign(model, { learned: true, counts });
      tested = tested.concat(next);
    }
    seen = seen.concat(next);
    next = [];
  }
  return model;
}

/** The same items, findings first and what passed after them. */
function inOrder(items, model) {
  const c = compare(model.counts);
  return [...items].sort((a, b) => Number(a.green) - Number(b.green) || c(a, b));
}

function orderText(model) {
  if (model.off) return 'Findings are shown in the fixed order (ORUNMILA_LEARN=0).';
  if (!model.learned) {
    return `Findings are shown in the fixed order: ${model.steps.length ? `an order learned from your answers was tried ${model.steps.length} time${model.steps.length === 1 ? '' : 's'} on later sessions and did no better` : `${model.answers} answered so far, too few to learn an order and test it`}.`;
  }
  const s = model.steps.filter((x) => x.adopted).pop();
  return `Findings are shown in an order learned from ${s.learned_from} of your answers: on ${s.tested_on} later ones it had not seen, a right finding came before a false alarm ${Math.round(s.candidate * 100)}% of the time, against ${Math.round(s.current * 100)}% before. None is hidden (ORUNMILA_LEARN=0: the fixed order).`;
}

module.exports = { learn, inOrder, orderText, FIXED };
