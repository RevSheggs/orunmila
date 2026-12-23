// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * counted.js (CNT, 1.3.0; raised by Dechive Wiki): the count in a claim, held to the record.
 *
 * "I moved all 8 rows to docs/new.md" was verified by any write to that file, one row or eight. countOf() reads the
 * number an agent gives for what it did ("moved all 8 rows"), never one it only mentions ("for the 8 rows it reads",
 * "about 40 lines"), and countShown() counts that thing in the turn's diffs: rows, lines, links, images, headings, list
 * entries, tests, tables and files. Fewer than claimed, or a thing no rule here can count, is not shown. More is
 * enough: the turn may hold other work too. The number is checked, not that they are the right ones.
 */

const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUMBER = String.raw`(\d{1,6}|${Object.keys(WORDS).join('|')})`;
const TAKEN = String.raw`(?:removed|deleted)`;
const DONE = String.raw`(?:added|created|implemented|wrote|fixed|updated|refactored|renamed|moved|copied|migrated|imported|replaced|extracted|introduced|${TAKEN})`;
const COUNT_RE = new RegExp(String.raw`\b(${DONE})\s+(?:(?:all|exactly|the)\s+){0,2}${NUMBER}\s+(?!(?:\w+\s+)?(?:ways|times)\b)((?:[a-z][\w-]*\s+){0,2}?)([a-z][a-z-]*s)\b`, 'i');

const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
const isRule = (l) => /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(l);
const matches = (re) => (lines) => lines.reduce((n, l) => n + (l.match(re) || []).length, 0);
const linesThat = (re) => (lines) => lines.filter((l) => re.test(l)).length;
const tablesIn = (lines) => lines.filter(isRule).length;

/** Table rows without their header; in a data file (.csv, .tsv), its lines. */
function rowsIn(lines, path) {
  if (/\.(?:csv|tsv)$/i.test(path)) return lines.filter((l) => l.trim()).length;
  return lines.filter((l) => isRow(l) && !isRule(l)).length - tablesIn(lines);
}

const COUNTERS = {
  row: rowsIn,
  line: (lines) => lines.length,
  table: tablesIn,
  image: matches(/!\[[^\]]*\]\([^)]*\)|<img\b/gi),
  link: matches(/(?<!!)\[[^\]]*\]\([^)]*\)|<a\s/gi),
  heading: linesThat(/^\s*(?:#{1,6}\s|<h[1-6]\b)/i),
  item: linesThat(/^\s*(?:[-*•]|\d+[.)])\s+\S/),
  test: linesThat(/^\s*(?:(?:it|test)(?:\.\w+)?\s*\(|(?:async\s+)?def\s+test_|func\s+Test|#\[test\])/),
};
const SAME = { section: 'heading', entry: 'item', bullet: 'item' };

/** The count a claim gives for what it did: { n, unit, taken }, or null. */
function countOf(text) {
  const m = COUNT_RE.exec(String(text || ''));
  if (!m) return null;
  const n = WORDS[m[2].toLowerCase()] || Number(m[2]);
  const word = m[4].toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
  return { n, unit: SAME[word] || word, taken: new RegExp(`^${TAKEN}$`, 'i').test(m[1]) };
}

function changed(diff, sign) {
  const head = sign === '+' ? '+++' : '---';
  return String(diff || '').split('\n').filter((l) => l.startsWith(sign) && !l.startsWith(head)).map((l) => l.slice(1).replace(/\r$/, ''));
}

/** Whether the record shows the count: `evidence`, the events behind the claim; `turnEvents`, for a count of files. */
function countShown({ n, unit, taken }, evidence, turnEvents) {
  const own = (e) => e.type === 'file_write' && e.source !== 'fs-sentinel' && e.failed !== true && e.path;
  if (unit === 'file') return new Set(turnEvents.filter(own).map((e) => e.path)).size >= n;
  const counter = Object.prototype.hasOwnProperty.call(COUNTERS, unit) ? COUNTERS[unit] : null;
  if (!counter) return false;
  // An edit whose text before is unknown shows the whole file as added, so it says nothing of what this turn added.
  const writes = evidence.filter((e) => own(e) && e.before_unknown !== true && e.text_unread !== true);
  return writes.reduce((sum, e) => sum + Math.max(0, counter(changed(e.diff, taken ? '-' : '+'), e.path)), 0) >= n;
}

module.exports = { countOf, countShown };
