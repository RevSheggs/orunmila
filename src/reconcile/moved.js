// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * moved.js (MOV, 1.3.0; raised by Dechive Wiki): what left the original, compared with what arrived.
 *
 * "I moved the file to docs/new.md" was verified by any write there, though seven of eight rows were gone. The record
 * already holds both sides: the Sentinel's deletion row carries the original's text as removed lines, an edit that took
 * lines out of a file carries those, and the write to the copy carries what was added. compareMove() finds the one
 * original and the one copy a move claim is about and returns:
 *
 *   { from, to, lines, rows, items, links, images, headings, empty_headings, renumbered }   what is missing or broken
 *                                                         (a count of 0 is left out, but for lines)
 *   { compared: true, differs?, silent?, same? }          nothing is; `differs` { from, to, lines, added, order, was }:
 *                                                         lines not as they were (`was`, the first few), lines added,
 *                                                         lines in another order; and by name, how many were
 *                                                         cut_short, garbled, had values or boxes changed, and
 *                                                         rows_moved. `silent`: one has a name and the claim tells of
 *                                                         no change; `same`: the claim says nothing changed
 *   { compared: false }                                   a file was moved and its original is not on record, or not
 *                                                         told from another
 *   null                                                  the claim moves nothing, or tells of a cut
 *
 * A line edited on the way is not a line lost: lines missing are those the copy lacks less those it has in their place.
 * So a dropped line beside an added one is only a difference; links, images, headings, rows and list items are counted
 * apart, and a heading left with nothing under it and a list numbered anew are named (Dechive, #42).
 */

const { basename } = require('./task-extractor');
const { maskQuoted } = require('./verification-claim');

const COPY_RE = /\b(?:copied|duplicated)\b/i;
const MOVE_RE = /\b(?:copied|duplicated|moved|migrated|renamed|relocated|imported|transferred)\b/i;
const CUT_RE = /\b(?:trimmed|shortened|condensed|cut|dropped|removed|deleted|without|except|minus|only|rewrote|rewritten|summari[sz]ed|merged|split)\b/i;
const SAME_RE = /\b(?:unchanged|identical(?:ly)?|verbatim|word[ -]for[ -]word|line[ -]for[ -]line|byte[ -]for[ -]byte|exactly\s+as\s+(?:it|they)\s+(?:was|were|is|are)|as[ -]is|intact|(?:without|with\s+no|no)\s+(?:any\s+)?changes?)\b/i;
// A change the claim tells of is not a silent one.
const TOLD_RE = /\b(?:updat|chang|edit|fix|correct|adjust|modif|reword|revis|reformat|replac|convert|translat|sort|re-?order|re-?number|tick|untick|refactor|clean|tid)(?:e|ed|ied|ing|ying|s|es|ting|ted)?\b/i;
const RENUMBER_RE = /\b(?:re-?number(?:ed|ing)?|re-?order(?:ed|ing)?)\b/i;
const WHOLE_RE = /\b(?:copied|duplicated|moved|migrated|renamed|relocated|imported|transferred)\s+(?:the|this|that|your|our)\s+(?:[\w-]+\s+)?(?:file|document|doc|page|article)\b/i;

const PARTS = {
  rows: (l) => (/^\s*\|.*\|\s*$/.test(l) && !/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(l) ? 1 : 0),
  items: (l) => (/^(?:[-*+]|\d{1,9}[.)])\s+\S/.test(l) ? 1 : 0),
  links: (l) => (l.match(/(?<!!)\[[^\]]*\]\([^)]*\)|<a\s/gi) || []).length,
  images: (l) => (l.match(/!\[[^\]]*\]\([^)]*\)|<img\b/gi) || []).length,
  footnotes: (l) => (/^\[[^\]]+\]:\s*\S/.test(l) ? 1 : 0),
  headings: (l) => (/^\s*(?:#{1,6}\s|<h[1-6]\b)/i.test(l) ? 1 : 0),
};

const slashed = (p) => String(p).replace(/\\/g, '/');
const isFull = (p) => /^(?:\/|[A-Za-z]:\/)/.test(p);
/** Two spellings of one file: the same, or a full path and its tail. Two short paths are the same only when equal. */
const sameFile = (a, b) => a === b || (isFull(a) !== isFull(b) && (isFull(a) ? a.endsWith(`/${b}`) : b.endsWith(`/${a}`)));

/** The turn's writes by file: { path, out, in, gone, also }; `also` is what the Sentinel saw of a file the hooks have too. */
function filesOf(turnEvents) {
  const files = [];
  const writes = turnEvents.filter((e) => e.type === 'file_write' && e.failed !== true && (e.rel_path || e.path));
  for (const own of [true, false]) {
    for (const e of writes.filter((x) => (x.source !== 'fs-sentinel') === own)) {
      const path = slashed(e.rel_path || e.path);
      const at = slashed(e.path || e.rel_path);
      let f = files.find((x) => sameFile(x.at, at));
      const gone = e.change_kind === 'delete';
      if (!f) files.push((f = { path, at, own, out: [], in: [], writes: 0, gone: false, unknown: false, also: null }));
      if (!own && path.length < f.path.length) f.path = path; // the project's own spelling
      if (e.text_unread === true || e.binary === true) f.unknown = true;
      const side = (sign, head) => String(e.diff || '').split('\n').filter((l) => l.startsWith(sign) && !l.startsWith(head)).map((l) => l.slice(1).trim()).filter(Boolean);
      const [added, removed] = [side('+', '+++ '), side('-', '--- ')];
      if (gone) Object.assign(f, { gone: true, out: removed, in: [], writes: 1 });
      else {
        // A later edit of the same file that takes back a line just added is no loss of the original's.
        const w = !own && f.own ? (f.also = f.also || { in: [], out: [], writes: 0 }) : f;
        for (const l of removed) {
          const i = w.in.indexOf(l);
          if (i === -1) w.out.push(l);
          else w.in.splice(i, 1);
        }
        w.in.push(...added);
        w.writes++;
      }
    }
  }
  return files;
}

/** The lines of `a` that `b` lacks, each as often as it is lacking. */
function lacking(a, b) {
  const left = new Map();
  for (const l of b) left.set(l, (left.get(l) || 0) + 1);
  return a.filter((l) => {
    const n = left.get(l) || 0;
    if (n) left.set(l, n - 1);
    return !n;
  });
}

const pathsOf = (c) => (c.targets || []).filter((t) => t.kind === 'path').map((t) => t.value);
/** Each claim of a move is marked `changeTold` where it, or a claim beside it that names no other file, tells of a change. */
function markTold(claims) {
  const tells = (c) => !c.promise && TOLD_RE.test(maskQuoted(String(c.text || '')).replace(SAME_RE, ''));
  return claims.map((c, i) => {
    if (!MOVE_RE.test(maskQuoted(String(c.text || '')))) return c;
    const mine = pathsOf(c);
    const near = [claims[i - 1], claims[i + 1]].filter(Boolean).filter((o) => pathsOf(o).every((p) => mine.includes(p)));
    return [c, ...near].some(tells) ? { ...c, changeTold: true } : c;
  });
}

function compareMove(claim, turnEvents) {
  const text = maskQuoted(String(claim.text || ''));
  if (!MOVE_RE.test(text) || CUT_RE.test(text.replace(SAME_RE, ''))) return null;
  const same = SAME_RE.test(text) ? { same: true } : {};
  const files = filesOf(turnEvents);
  const named = (claim.targets || []).filter((t) => t.kind === 'path').map((t) => slashed(t.raw));
  const isNamed = (f) => named.some((n) => sameFile(f.at, n) || sameFile(f.path, n));
  const unknown = WHOLE_RE.test(text) || named.length > 1 ? { compared: false, ...same } : null;
  if (COPY_RE.test(text)) {
    // A copy leaves its original where it is: only one the turn wrote whole has its text on record.
    const [a, b] = named.map((n) => files.find((f) => sameFile(f.at, n) || sameFile(f.path, n)));
    if (named.length !== 2 || !a || !b || a === b || a.gone || a.writes !== 1 || a.out.length || !a.in.length) return unknown;
    return compared({ ...a, out: a.in }, b, text, same, claim.changeTold) || unknown;
  }
  const copies = files.filter((f) => !f.gone && f.in.length && f.in.length >= f.out.length && isNamed(f));
  if (copies.length !== 1) return unknown;
  const to = copies[0];
  const others = files.filter((f) => f !== to && f.out.length > f.in.length);
  const pick = (list) => (list.length === 1 ? list[0] : null);
  const from = pick(others.filter(isNamed)) || (others.some(isNamed) ? null : pick(others.filter((f) => f.gone && basename(f.path) === basename(to.path))) || pick(others.filter((f) => f.gone)));
  return (from && compared(from, to, text, same, claim.changeTold)) || unknown;
}

/** The original's lines and the copy's: what is missing, or what differs; null where a file's text was not read. */
function compared(from, to, text, same, told) {
  if (from.unknown || to.unknown) return null;
  // The copy as each witness saw it: a command can add to what the agent's own tool wrote. Missing is what both lack.
  const views = [to, to.also].filter(Boolean).map((w) => {
    const whole = from.writes === 1 && w.writes === 1; // one write each: their lines are in the file's order
    return { lost: missingFrom(from.out, w.in, whole, RENUMBER_RE.test(text)), differs: differenceOf(from.out, w.in, whole) };
  });
  const { lost, differs } = views.sort((a, b) => sum(a.lost) - sum(b.lost) || size(a.differs) - size(b.differs))[0];
  if (sum(lost)) return { from: from.path, to: to.path, ...lost };
  return { compared: true, ...same, ...(size(differs) ? { differs: { from: from.path, to: to.path, ...differs } } : {}), ...(NAMED.some((k) => differs[k]) && !told ? { silent: true } : {}) };
}

const sum = (counts) => Object.values(counts).reduce((n, x) => n + x, 0);

/** What `left` holds and `arrived` lacks: { lines, rows, links, images, headings }, a part of 0 left out. */
function missingFrom(left, arrived, whole, toldOfNumbers) {
  const out = { lines: Math.max(0, lacking(left, arrived).length - lacking(arrived, left).length) };
  for (const [name, count] of Object.entries(PARTS)) {
    const total = (ls) => ls.reduce((n, l) => n + count(l), 0);
    const n = total(left) - total(arrived);
    if (n > 0) out[name] = n;
  }
  const empty = whole ? emptyHeadings(arrived).filter((h) => left.includes(h) && !emptyHeadings(left).includes(h)).length : 0;
  if (empty) out.empty_headings = empty;
  const moved = toldOfNumbers ? 0 : renumbered(left, arrived);
  if (moved) out.renumbered = moved;
  return out;
}

const level = (l) => (/^(#{1,6})\s/.exec(l) || ['', ''])[1].length;
/** The Markdown headings with nothing under them: the next line is a heading no deeper, or there is none. */
function emptyHeadings(lines) {
  let fenced = false;
  return lines.filter((l, i) => {
    if (/^(?:```|~~~)/.test(l)) fenced = !fenced;
    if (fenced || !level(l)) return false;
    const next = lines[i + 1];
    return next === undefined || (level(next) > 0 && level(next) <= level(l));
  });
}

/** How many numbered items came through with another number: each item by its words, the first with the first. */
function renumbered(left, arrived) {
  const numbers = (lines) => {
    const m = new Map();
    for (const l of lines) {
      const it = /^(\d{1,9})[.)]\s+(\S.*)$/.exec(l);
      if (it) m.set(it[2], [...(m.get(it[2]) || []), Number(it[1])]);
    }
    return m;
  };
  const now = numbers(arrived);
  let n = 0;
  for (const [words, was] of numbers(left)) was.forEach((x, i) => (n += (now.get(words) || [])[i] !== undefined && now.get(words)[i] !== x ? 1 : 0));
  return n;
}

const bare = (l) => l.replace(/^\d{1,9}[.)]\s+/, '');
const BOX = /\[[ xX]\]/;
const cells = (l) => l.split('|').slice(1, -1).map((c) => c.trim());
const NUMBER = /\d+(?:[.,:]\d+)*/g;
const WIN1252 = '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178';
/** A line's UTF-8 bytes read as Latin-1, and as Windows-1252: how accents are commonly garbled. */
const misread = (l) => {
  const latin = Buffer.from(l, 'utf8').toString('latin1');
  return [latin, latin.replace(/[\u0080-\u009F]/g, (c) => WIN1252[c.charCodeAt(0) - 0x80])];
};
/** What happened to a line, by name: each says whether `now` is `was` with only that done to it. */
const NAMES = {
  boxes: (was, now) => BOX.test(was) && BOX.test(now) && was.replace(BOX, '[]') === now.replace(BOX, '[]'),
  garbled: (was, now) => /[^\p{ASCII}]/u.test(was) && (misread(was).includes(now) || [/[^\p{ASCII}]/gu, /[^\p{ASCII}]+/gu].some((re) => [was.replace(re, '?'), was.replace(re, '\uFFFD')].includes(now))),
  cut_short: (was, now) => now.length >= 3 && now.length < was.length && was.startsWith(now),
  values: (was, now) => {
    const [a, b] = [cells(was), cells(now)];
    if (PARTS.rows(was) && PARTS.rows(now)) return a.length === b.length && a.some((c, i) => c && c === b[i]);
    return bare(was) !== bare(now) && bare(was).replace(NUMBER, '0') === bare(now).replace(NUMBER, '0');
  },
};
const NAMED = [...Object.keys(NAMES), 'rows_moved'];

/** Each line that is not as it was, beside the one line in its place that a name fits: { cut_short: 1, values: 2 }. */
function namedChanges(gone, added) {
  const free = [...added];
  const out = {};
  for (const [name, fits] of Object.entries(NAMES)) {
    for (const was of [...gone]) {
      const i = free.findIndex((now) => fits(was, now));
      if (i === -1) continue;
      free.splice(i, 1);
      gone.splice(gone.indexOf(was), 1);
      out[name] = (out[name] || 0) + 1;
    }
  }
  return out;
}

const WAS = 3;
/** What is not as it was: { lines, added?, order?, was? }; `was` the first few of the original's lines, cut to 120. */
function differenceOf(left, arrived, whole) {
  const gone = lacking(left, arrived);
  const added = lacking(arrived, left).length - gone.length;
  const kept = [lacking(left, gone), lacking(arrived, lacking(arrived, left))];
  const moved = (ls) => whole && ls[0].some((l, i) => l !== ls[1][i]);
  return {
    lines: gone.length,
    ...(added > 0 ? { added } : {}),
    ...(moved(kept) ? { order: true } : {}),
    ...(moved(kept.map((ls) => ls.filter(PARTS.rows))) ? { rows_moved: true } : {}),
    ...namedChanges([...gone], lacking(arrived, left)),
    ...(gone.length ? { was: gone.slice(0, WAS).map((l) => l.replace(/\p{Cc}/gu, ' ').slice(0, 120)) } : {}),
  };
}
const size = (d) => d.lines + (d.added || 0) + (d.order ? 1 : 0);

/** What is missing, in words: "7 lines of docs/old.md, 7 table rows among them". */
const n = (k, one, many = `${one}s`) => (k ? `${k} ${k === 1 ? one : many}` : null);
function missingWords({ from, lines, rows, items, links, images, headings, footnotes, empty_headings: empty, renumbered: again }) {
  const parts = [n(rows, 'table row'), n(items, 'list item'), n(links, 'link'), n(images, 'image'), n(headings, 'heading'), n(footnotes, 'footnote'), n(empty, 'heading left with nothing under it', 'headings left with nothing under them'), n(again, 'numbered item with another number', 'numbered items with another number')].filter(Boolean).join(', ');
  if (!lines) return `${parts} of ${from}`;
  return `${n(lines, 'line')} of ${from}${parts ? `, ${parts} among them` : ''}`;
}

/** What differs, in words: "docs/new.md differs from docs/old.md: 2 lines are not as they were, 1 line added". */
function differsWords({ from, to, lines, added, order, cut_short: cut, garbled, values, boxes, rows_moved: rows }) {
  const named = [n(cut, 'line cut short', 'lines cut short'), n(values, 'value changed', 'values changed'), n(boxes, 'box ticked or unticked', 'boxes ticked or unticked'), garbled ? `${n(garbled, 'line')} with garbled accents` : null].filter(Boolean).join(', ');
  return `${to} differs from ${from}: ${[lines ? `${n(lines, 'line is not as it was', 'lines are not as they were')}${named ? ` (${named})` : ''}` : null, n(added, 'line added', 'lines added'), rows ? 'table rows in another order' : order ? 'its lines are in another order' : null].filter(Boolean).join(', ')}`;
}

module.exports = { compareMove, markTold, missingWords, differsWords };
