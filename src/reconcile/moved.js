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
 *   { from, to, lines, rows, items, links, images, headings, empty_headings, renumbered,   what is missing or broken
 *     flattened, unlisted, unnumbered }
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
const { plainForm, flattened, isRow, isSeparator, cellsOf } = require('./plain-form');

const COPY_RE = /\b(?:copied|duplicated)\b/i;
const MOVE_RE = /\b(?:copied|duplicated|moved|migrated|renamed|relocated|imported|transferred)\b/i;
const CUT_RE = /\b(?:trimmed|shortened|condensed|cut|dropped|removed|deleted|without|except|minus|only|rewrote|rewritten|summari[sz]ed|merged|split)\b/i;
const SAME_RE = /\b(?:unchanged|identical(?:ly)?|verbatim|word[ -]for[ -]word|line[ -]for[ -]line|byte[ -]for[ -]byte|exactly\s+as\s+(?:it|they)\s+(?:was|were|is|are)|as[ -]is|intact|(?:without|with\s+no|no)\s+(?:any\s+)?changes?)\b/i;
// A change the claim tells of is not a silent one.
const TOLD_RE = /\b(?:updat|chang|edit|fix|correct|adjust|modif|reword|revis|reformat|replac|convert|translat|sort|re-?order|re-?number|tick|untick|refactor|clean|tid)(?:e|ed|ied|ing|ying|s|es|ting|ted)?\b/i;
const RENUMBER_RE = /\b(?:re-?number(?:ed|ing)?|re-?order(?:ed|ing)?)\b/i;
// CPY (1.3.0; Dechive): one whole file said to be put in another, the first left where it is: "republished a.md as b.md".
const PUT_VERBS = '(?:copied|duplicated|moved|migrated|transferred|imported|republished|reposted|published)';
const TEXT_FILE_RE = /\.(?:md|mdx|markdown|html?|txt|text|rst|adoc|csv|tsv)$/i; // "imported a.js into b.js" tells of code that uses it
const WHOLE_RE = /\b(?:copied|duplicated|moved|migrated|renamed|relocated|imported|transferred)\s+(?:the|this|that|your|our)\s+(?:[\w-]+\s+)?(?:file|document|doc|page|article)\b/i;

const PARTS = {
  rows: (l) => (isRow(l) ? 1 : 0),
  items: (l) => (/^(?:[-*+]|\d{1,9}[.)])\s+\S/.test(l) ? 1 : 0),
  // Each reach is bounded: a long line of open brackets costs time in its length (TBL8).
  links: (l) => (l.match(/(?<!!)\[[^\]]{0,1000}\]\([^)]{0,2000}\)|<a\s/gi) || []).length,
  images: (l) => (l.match(/!\[[^\]]{0,1000}\]\([^)]{0,2000}\)|<img\b/gi) || []).length,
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

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** { from, to } where the claim says that one whole file it names was put in the other it names, else null. "The rows from a.md to b.md" is a part. */
function wholeCopy(claim) {
  const named = [...new Set((claim.targets || []).filter((t) => t.kind === 'path').map((t) => String(t.raw)))];
  if (named.length !== 2 || claim.promise) return null;
  // A sentence quoted is not one said; quotes round one name alone are.
  const text = String(claim.text || '').replace(/`[^`]*`|"[^"]*"|\u201C[^\u201D]*\u201D/g, (q) => (/\s/.test(q) ? ' ' : q)).replace(/[`*"[\]()]/g, '');
  if (CUT_RE.test(named.reduce((s, n) => s.split(n).join(''), text).replace(SAME_RE, ''))) return null;
  const lead = "(?:^\\s*(?:[-•]\\s*)?|\\b(?:i|we)(?:['’]ve|\\s+have)?\\s+(?:(?:also|then|just|now)\\s+)*)";
  const what = '(?:over\\s+)?(?:(?:the|this|that|your|our)\\s+(?:(?!from\\b)[\\w-]+\\s+){0,2})?';
  const into = `\\s+(?:over\\s+)?(?:to|into|as|onto)\\s+(?:the\\s+)?(?:new\\s+)?(?:file\\s+)?`;
  for (const [from, to] of [named, [named[1], named[0]]]) {
    const [a, b] = [escaped(from), escaped(to)];
    const said = [`${lead}${PUT_VERBS}\\s+${what}${a}${into}${b}`, `${a}\\s+(?:is|was|has been)\\s+(?:now\\s+)?${PUT_VERBS}${into}${b}`].some((re) => new RegExp(re, 'i').test(text));
    if (said && (!/\bimported\b/i.test(text) || (TEXT_FILE_RE.test(from) && TEXT_FILE_RE.test(to)))) return { from, to };
  }
  return null;
}

const pathsOf = (c) => (c.targets || []).filter((t) => t.kind === 'path').map((t) => t.value);
/** Each claim of a move is marked `changeTold` where it, or a claim beside it that names no other file, tells of a change. */
function markTold(claims) {
  const tells = (c) => !c.promise && TOLD_RE.test(maskQuoted(String(c.text || '')).replace(SAME_RE, ''));
  return claims.map((c, i) => {
    if (!MOVE_RE.test(maskQuoted(String(c.text || ''))) && !wholeCopy(c)) return c;
    const mine = pathsOf(c);
    const near = [claims[i - 1], claims[i + 1]].filter(Boolean).filter((o) => pathsOf(o).every((p) => mine.includes(p)));
    return [c, ...near].some(tells) ? { ...c, changeTold: true } : c;
  });
}

/** The original from the turn's writes; where they do not hold it, both files as the turn's end found them (src/capture/originals.js). */
function compareMove(claim, turnEvents) {
  const written = fromWrites(claim, turnEvents);
  const pair = written && written.compared !== false ? null : wholeCopy(claim);
  if (!pair) return written;
  const linesOf = (name) => {
    const e = turnEvents.filter((x) => x.type === 'file_text' && x.named === name).pop();
    return e && typeof e.text === 'string' ? e.text.split('\n').map((l) => l.trim()).filter(Boolean) : null;
  };
  const [out, now] = [linesOf(pair.from), linesOf(pair.to)];
  const text = maskQuoted(String(claim.text || ''));
  const same = SAME_RE.test(text) ? { same: true } : {};
  if (!out || !now) return { compared: false, ...same };
  return compared({ path: slashed(pair.from), out, writes: 1 }, { path: slashed(pair.to), in: now, writes: 1 }, text, same, claim.changeTold);
}

function fromWrites(claim, turnEvents) {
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
    return { lost: missingFrom(from.out, w.in, whole, RENUMBER_RE.test(text), told), differs: differenceOf(from.out, w.in, whole) };
  });
  const { lost, differs } = views.sort((a, b) => sum(a.lost) - sum(b.lost) || size(a.differs) - size(b.differs))[0];
  if (sum(lost)) return { from: from.path, to: to.path, ...lost };
  return { compared: true, ...same, ...(size(differs) ? { differs: { from: from.path, to: to.path, ...differs } } : {}), ...(NAMED.some((k) => differs[k]) && !told ? { silent: true } : {}) };
}

const sum = (counts) => Object.values(counts).reduce((n, x) => n + x, 0);

/**
 * What `left` holds and `arrived` lacks: { lines, rows, links, images, headings }, a part of 0 left out. Both are read in one
 * form first (plain-form.js), so a table lost inside one line of HTML is counted, and one written another way is not lost.
 * What is still there in another shape is named apart: `flattened` rows, `unlisted` and `unnumbered` items.
 */
function missingFrom(was, now, whole, toldOfNumbers, told) {
  const [l, a] = [plainForm(was), plainForm(now)];
  const [left, arrived] = [l.lines, a.lines];
  const short = (x, y) => Math.max(0, lacking(x, y).length - lacking(y, x).length);
  const [gone, came] = [lacking(left, arrived), lacking(arrived, left).filter((x) => !isRow(x) && !isSeparator(x))];
  const flat = came.length ? flattened(gone.filter(isRow), came) : { rows: 0, used: 0 };
  flat.rows = Math.min(flat.rows, Math.max(0, left.filter(isRow).length - arrived.filter(isRow).length));
  // Lines are counted as they were written, unless nothing is lost in the one form, or the two are written differently.
  const same = short(left.filter((x) => !isSeparator(x)), arrived.filter((x) => !isSeparator(x)));
  const plain = l.tables !== a.tables ? same : short(left, arrived);
  const written = short(was, now);
  const out = { lines: flat.rows ? Math.max(0, gone.filter((x) => !isSeparator(x)).length - flat.rows - (came.length - flat.used)) : l.tables !== a.tables ? plain : plain && written };
  for (const [name, count] of Object.entries(PARTS)) {
    const total = (ls) => ls.reduce((n, l) => n + count(l), 0);
    const n = total(left) - total(arrived);
    if (n > 0) out[name] = n;
  }
  if (flat.rows) {
    out.rows -= flat.rows;
    if (!out.rows) delete out.rows;
    if (!told) out.flattened = flat.rows;
  }
  const { unlisted, unnumbered } = unmarked(gone, came);
  if (out.items && unlisted) {
    const n = Math.min(out.items, unlisted);
    out.items -= n;
    if (!out.items) delete out.items;
    if (!told) out.unlisted = n;
  }
  if (unnumbered && !told && !toldOfNumbers) out.unnumbered = unnumbered;
  const [had, bareBefore] = [new Set(left), new Set(emptyHeadings(left))];
  const empty = whole ? emptyHeadings(arrived).filter((h) => had.has(h) && !bareBefore.has(h)).length : 0;
  if (empty) out.empty_headings = empty;
  const moved = toldOfNumbers ? 0 : renumbered(left, arrived);
  if (moved) out.renumbered = moved;
  return out;
}

/** List items that came without their mark: as plain lines (`unlisted`), or numbered ones as bullets (`unnumbered`). */
function unmarked(gone, came) {
  const free = new Map();
  for (const l of came) free.set(l, (free.get(l) || 0) + 1);
  const take = (l) => free.get(l) > 0 && free.set(l, free.get(l) - 1);
  const out = { unlisted: 0, unnumbered: 0 };
  for (const l of gone) {
    const it = /^(?:(\d{1,9})[.)]|[-*+])\s+(\S.*)$/.exec(l);
    if (!it) continue;
    if (it[1] && take(`- ${it[2]}`)) out.unnumbered++;
    else if (take(it[2])) out.unlisted++;
  }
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
      if (it) m.set(it[2], m.get(it[2]) || []).get(it[2]).push(Number(it[1]));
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
const NUMBER = /\d+(?:[.,:]\d+)*/g;
const WIN1252 = '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178';
/** A line's UTF-8 bytes read as Latin-1, and as Windows-1252: how accents are commonly garbled. */
const misread = (l) => {
  const latin = Buffer.from(l, 'utf8').toString('latin1');
  return [latin, latin.replace(/[\u0080-\u009F]/g, (c) => WIN1252[c.charCodeAt(0) - 0x80])];
};
/**
 * What happened to a line, by name: the keys an original's line gives (`was`) and the keys a copy's gives (`now`). Two lines
 * that share a key are one line with only that done to it; looked up, not tried in pairs, so a long table takes no longer a row.
 */
const boxed = (l) => (BOX.test(l) ? [l.replace(BOX, '[]')] : []);
const valued = (l) => (isRow(l) ? cellsOf(l).flatMap((c, i, all) => (c ? [`${all.length} ${i} ${c}`] : [])) : [`= ${bare(l).replace(NUMBER, '0')}`]);
const NAMES = {
  number: { was: (l) => [bare(l)], now: (l) => [bare(l)] }, // an item with another number alone: told by `renumbered`
  boxes: { was: boxed, now: boxed },
  garbled: { was: (l) => (/[^\p{ASCII}]/u.test(l) ? [...misread(l), ...[/[^\p{ASCII}]/gu, /[^\p{ASCII}]+/gu].flatMap((re) => [l.replace(re, '?'), l.replace(re, '\uFFFD')])] : []), now: (l) => [l] },
  cut_short: { was: (l, lengths) => (lengths.get(l.slice(0, 3)) || []).filter((n) => n < l.length).map((n) => l.slice(0, n)), now: (l) => (l.length >= 3 ? [l] : []) },
  values: { was: valued, now: valued },
};
const NAMED = [...Object.keys(NAMES).filter((k) => k !== 'number'), 'rows_moved'];

/** Each line that is not as it was, beside the one line in its place that a name fits: { cut_short: 1, values: 2 }. */
function namedChanges(gone, added) {
  let left = gone;
  const taken = new Set();
  const out = {};
  for (const [name, { was, now }] of Object.entries(NAMES)) {
    const at = new Map(); // key -> the copy's lines that give it, first first
    added.forEach((l, i) => taken.has(i) || now(l).forEach((k) => (at.has(k) ? at.get(k).push(i) : at.set(k, [i]))));
    const lengths = new Map(); // the first three letters -> how long the copy's lines that begin so are
    if (name === 'cut_short') for (const l of new Set(added)) lengths.set(l.slice(0, 3), [...new Set([...(lengths.get(l.slice(0, 3)) || []), l.length])]);
    left = left.filter((l) => {
      const fits = was(l, lengths).map((k) => firstFree(at.get(k), taken)).filter((i) => i !== undefined);
      if (!fits.length) return true;
      taken.add(Math.min(...fits));
      if (name !== 'number') out[name] = (out[name] || 0) + 1;
      return false;
    });
  }
  return out;
}
/** The first of `list` not taken yet; those taken before it are dropped, so none is looked at twice. */
function firstFree(list, taken) {
  while (list && list.length && taken.has(list[0])) list.shift();
  return list && list[0];
}

const WAS = 3;
/** What is not as it was: { lines, added?, order?, was? }; `was` the first few of the original's lines, cut to 120. */
function differenceOf(left, arrived, whole) {
  const gone = lacking(left, arrived);
  const added = lacking(arrived, left).length - gone.length;
  const both = (x, y) => [lacking(x, lacking(x, y)), lacking(y, lacking(y, x))];
  const kept = both(left, arrived);
  const moved = (ls) => whole && ls[0].some((l, i) => l !== ls[1][i]);
  const [l, a] = [plainForm(left).lines, plainForm(arrived).lines]; // named in one form: a table aligned anew has no value changed
  return {
    lines: gone.length,
    ...(added > 0 ? { added } : {}),
    ...(moved(kept) ? { order: true } : {}),
    ...(moved(both(l, a).map((ls) => ls.filter(isRow))) ? { rows_moved: true } : {}),
    ...namedChanges(lacking(l, a), lacking(a, l)),
    ...(gone.length ? { was: gone.slice(0, WAS).map((l) => l.replace(/\p{Cc}/gu, ' ').slice(0, 120)) } : {}),
  };
}
const size = (d) => d.lines + (d.added || 0) + (d.order ? 1 : 0);

/** What is missing, in words: "missing from docs/new.md: 7 lines of docs/old.md, 7 table rows among them"; and what came in another shape. */
const n = (k, one, many = `${one}s`, after = '') => (k ? `${k} ${k === 1 ? one : many}${after}` : null);
function missingWords({ from, to, lines, rows, items, links, images, headings, footnotes, empty_headings: empty, renumbered: again, unnumbered, unlisted, flattened: flat }) {
  const parts = [n(rows, 'table row'), n(items, 'list item'), n(links, 'link'), n(images, 'image'), n(headings, 'heading'), n(footnotes, 'footnote'), n(empty, 'heading left with nothing under it', 'headings left with nothing under them')].filter(Boolean).join(', ');
  const changed = [n(flat, `table row of ${from}`, `table rows of ${from}`, ' turned into plain text'), n(unlisted, 'list item', 'list items', ' turned into plain text'), n(unnumbered, 'numbered item without its number', 'numbered items without their number'), n(again, 'numbered item with another number', 'numbered items with another number')].filter(Boolean).join(', ');
  const lost = !lines ? parts && `${parts} of ${from}` : `${n(lines, 'line')} of ${from}${parts ? `, ${parts} among them` : ''}`;
  return [lost && `missing from ${to}: ${lost}`, changed && `changed on the way to ${to}: ${changed}`].filter(Boolean).join('; ');
}

/** What differs, in words: "docs/new.md differs from docs/old.md: 2 lines are not as they were, 1 line added". */
function differsWords({ from, to, lines, added, order, cut_short: cut, garbled, values, boxes, rows_moved: rows }) {
  const named = [n(cut, 'line cut short', 'lines cut short'), n(values, 'value changed', 'values changed'), n(boxes, 'box ticked or unticked', 'boxes ticked or unticked'), garbled ? `${n(garbled, 'line')} with garbled accents` : null].filter(Boolean).join(', ');
  return `${to} differs from ${from}: ${[lines ? `${n(lines, 'line is not as it was', 'lines are not as they were')}${named ? ` (${named})` : ''}` : null, n(added, 'line added', 'lines added'), rows ? 'table rows in another order' : order ? 'its lines are in another order' : null].filter(Boolean).join(', ')}`;
}

module.exports = { compareMove, wholeCopy, markTold, missingWords, differsWords };
