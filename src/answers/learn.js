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
 * neither has seen. "Better" is the share of pairs, one finding answered right and one false alarm, in which the right one
 * comes first; a tie counts half. The new version takes over only when all three hold:
 *   sure    it does better by more than chance explains (`gain_low` over 0), and better than a coin (`low` over a half)
 *   kept    it is no worse on every session tested before, so what was learned is not lost
 * How sure: each comparison is DeLong's for two orders of the same answers, at 99.5% one-sided with Student's t, so that ten
 * tries in a row would let a useless order through less than once in twenty. Each try needs as many new answers as half of
 * those behind it, so tries stay few. Until one passes, the fixed order stands and the text says that the evidence is not
 * enough yet. Nothing is stored: the same answers give the same order.
 *
 * Limit: the odds take each answer as standing alone; answers of one session can lean the same way (test/answers.js, LRN7,
 * measures how often that fools it).
 */

const FIRST = 20; // answers before anything is learned
const TEST = 20; // answers a new version is tested on, at the least
const EACH = 8; // right ones and false alarms among them, of each
const Z = 2.576; // 99.5%, one-sided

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

/** One pair: 1 where the right finding comes first, 0 where the false alarm does, a half for a tie. */
const wins = (c, r, w) => {
  const d = c(r, w);
  return d < 0 ? 1 : d === 0 ? 0.5 : 0;
};
const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const spread = (l) => (l.length < 2 ? 0 : l.reduce((a, x) => a + (x - mean(l)) ** 2, 0) / (l.length - 1));
const split = (answers) => [answers.filter((a) => a.answer === 'right'), answers.filter((a) => a.answer === 'wrong')];

/** The mean of `score(right, wrong)` over every pair, and the least it is likely to be; null with none of either. */
function sureOf(score, answers) {
  const [right, wrong] = split(answers);
  if (!right.length || !wrong.length) return null;
  const byRight = right.map((r) => mean(wrong.map((w) => score(r, w))));
  const byWrong = wrong.map((w) => mean(right.map((r) => score(r, w))));
  const v = Math.max(1, Math.min(right.length, wrong.length) - 1);
  const t = Z + (Z ** 3 + Z) / (4 * v) + (5 * Z ** 5 + 16 * Z ** 3 + 3 * Z) / (96 * v ** 2); // Student's t from the normal
  const at = mean(byRight);
  return { at, low: at - t * Math.sqrt(spread(byRight) / right.length + spread(byWrong) / wrong.length) };
}
const quality = (counts, answers) => {
  const q = sureOf((r, w) => wins(compare(counts), r, w), answers);
  return q && q.at;
};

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
    if (next.length < Math.max(TEST, seen.length / 2) || split(next).some((l) => l.length < EACH)) continue;
    const counts = countsOf(seen);
    const [was, now] = [compare(model.counts), compare(counts)];
    const own = sureOf((r, w) => wins(now, r, w), next);
    const gain = sureOf((r, w) => wins(now, r, w) - wins(was, r, w), next);
    const kept = !tested.length || quality(counts, tested) >= quality(model.counts, tested);
    const adopted = kept && gain.low > 0 && own.low > 0.5;
    model.steps.push({ learned_from: seen.length, tested_on: next.length, current: own.at - gain.at, candidate: own.at, low: own.low, gain_low: gain.low, kept, adopted });
    if (adopted) Object.assign(model, { learned: true, counts });
    tested = tested.concat(next);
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
    return `Findings are shown in the fixed order: ${model.steps.length ? `an order learned from your answers was tried ${model.steps.length} time${model.steps.length === 1 ? '' : 's'} on later sessions, and there is not enough evidence yet that it is better` : `${model.answers} answered so far, not enough evidence yet to learn an order and test it (about ${FIRST + TEST} at the least, over several sessions)`}.`;
  }
  const s = model.steps.filter((x) => x.adopted).pop();
  return `Findings are shown in an order learned from ${s.learned_from} of your answers: on ${s.tested_on} later ones it had not seen, a right finding came before a false alarm ${Math.round(s.candidate * 100)}% of the time, against ${Math.round(s.current * 100)}% before, more than chance explains. None is hidden (ORUNMILA_LEARN=0: the fixed order).`;
}

module.exports = { learn, inOrder, orderText, FIXED };
