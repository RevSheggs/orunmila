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
 *   { from, to, lines, rows, links, images, headings }   what is missing (a count of 0 is left out, but for lines)
 *   { compared: true }                                    nothing is
 *   { compared: false }                                   a file was moved and its original is not on record, or not
 *                                                         told from another
 *   null                                                  the claim moves nothing, or tells of a cut
 *
 * A line edited on the way is not a line lost: lines missing are those the copy lacks less those it has in their place.
 * So a dropped line beside an added one can pass; the links, images, headings and rows are counted apart for that.
 */

const { basename } = require('./task-extractor');
const { maskQuoted } = require('./verification-claim');

const MOVE_RE = /\b(?:moved|migrated|renamed|relocated|imported|transferred)\b/i;
const CUT_RE = /\b(?:trimmed|shortened|condensed|cut|dropped|removed|deleted|without|except|minus|only|rewrote|rewritten|summari[sz]ed|merged|split)\b/i;
const WHOLE_RE = /\b(?:moved|migrated|renamed|relocated|imported|transferred)\s+(?:the|this|that|your|our)\s+(?:[\w-]+\s+)?(?:file|document|doc|page|article)\b/i;

const PARTS = {
  rows: (l) => (/^\s*\|.*\|\s*$/.test(l) && !/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(l) ? 1 : 0),
  links: (l) => (l.match(/(?<!!)\[[^\]]*\]\([^)]*\)|<a\s/gi) || []).length,
  images: (l) => (l.match(/!\[[^\]]*\]\([^)]*\)|<img\b/gi) || []).length,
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
      if (!f) files.push((f = { path, at, own, out: [], in: [], gone: false, unknown: false, also: null }));
      if (!own && path.length < f.path.length) f.path = path; // the project's own spelling
      if (e.text_unread === true || e.binary === true) f.unknown = true;
      const side = (sign, head) => String(e.diff || '').split('\n').filter((l) => l.startsWith(sign) && !l.startsWith(head)).map((l) => l.slice(1).trim()).filter(Boolean);
      const [added, removed] = [side('+', '+++ '), side('-', '--- ')];
      if (gone) Object.assign(f, { gone: true, out: removed, in: [] });
      else {
        // A later edit of the same file that takes back a line just added is no loss of the original's.
        const w = !own && f.own ? (f.also = f.also || { in: [], out: [] }) : f;
        for (const l of removed) {
          const i = w.in.indexOf(l);
          if (i === -1) w.out.push(l);
          else w.in.splice(i, 1);
        }
        w.in.push(...added);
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

function compareMove(claim, turnEvents) {
  const text = maskQuoted(String(claim.text || ''));
  if (!MOVE_RE.test(text) || CUT_RE.test(text)) return null;
  const files = filesOf(turnEvents);
  const named = (claim.targets || []).filter((t) => t.kind === 'path').map((t) => slashed(t.raw));
  const isNamed = (f) => named.some((n) => sameFile(f.at, n) || sameFile(f.path, n));
  const copies = files.filter((f) => !f.gone && f.in.length && f.in.length >= f.out.length && isNamed(f));
  const unknown = WHOLE_RE.test(text) || named.length > 1 ? { compared: false } : null;
  if (copies.length !== 1) return unknown;
  const to = copies[0];
  const others = files.filter((f) => f !== to && f.out.length > f.in.length);
  const pick = (list) => (list.length === 1 ? list[0] : null);
  const from = pick(others.filter(isNamed)) || (others.some(isNamed) ? null : pick(others.filter((f) => f.gone && basename(f.path) === basename(to.path))) || pick(others.filter((f) => f.gone)));
  if (!from || from.unknown || to.unknown) return unknown;
  // The copy as each witness saw it: a command can add to what the agent's own tool wrote. Missing is what both lack.
  const views = [to, to.also].filter(Boolean).map((w) => missingFrom(from.out, w.in));
  const least = views.sort((a, b) => sum(a) - sum(b))[0];
  return sum(least) ? { from: from.path, to: to.path, ...least } : { compared: true };
}

const sum = (counts) => Object.values(counts).reduce((n, x) => n + x, 0);

/** What `left` holds and `arrived` lacks: { lines, rows, links, images, headings }, a part of 0 left out. */
function missingFrom(left, arrived) {
  const out = { lines: Math.max(0, lacking(left, arrived).length - lacking(arrived, left).length) };
  for (const [name, count] of Object.entries(PARTS)) {
    const total = (ls) => ls.reduce((n, l) => n + count(l), 0);
    const n = total(left) - total(arrived);
    if (n > 0) out[name] = n;
  }
  return out;
}

/** What is missing, in words: "7 lines of docs/old.md, 7 table rows among them". */
function missingWords({ from, lines, rows, links, images, headings }) {
  const n = (k, one, many = `${one}s`) => (k ? `${k} ${k === 1 ? one : many}` : null);
  const parts = [n(rows, 'table row'), n(links, 'link'), n(images, 'image'), n(headings, 'heading')].filter(Boolean).join(', ');
  if (!lines) return `${parts} of ${from}`;
  return `${n(lines, 'line')} of ${from}${parts ? `, ${parts} among them` : ''}`;
}

module.exports = { compareMove, missingWords };
