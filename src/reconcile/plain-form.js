// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * plain-form.js (TBL, 1.3.0; raised by Dechive): a page's lines in one form, whatever it was written in, so a table that
 * went from Markdown to HTML, or sits whole on one line of HTML, is compared row by row.
 *
 *   plainForm(lines) -> { lines, html, tables }
 *     lines   a table row as `| a | b |` (its cells trimmed), from Markdown with or without outer pipes and from <tr>; a
 *             list item as `- a` or `3. a`, an <ol>'s from its place; a heading as `## a`; any other text as it is
 *     html    any row, item, heading or paragraph was a tag; tables: any row was a <tr>
 *
 * Every pattern reads a line once: a long line of tags costs time in its length.
 */

const TAG = /(<\/?(?:table|thead|tbody|tfoot|tr|t[dh]|ol|ul|li|h[1-6]|p)(?:\s[^<>\n]*)?\/?>)/i;
const NAME = /^<(\/?)([a-z][a-z0-9]*)/i;
const ENTITIES = { '&nbsp;': ' ', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
const words = (s) => s.replace(/&(?:nbsp|lt|gt|quot|#39|amp);/g, (e) => ENTITIES[e]).split(/\s+/).filter(Boolean).join(' ');

const SEPARATOR = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const isSeparator = (l) => l.includes('|') && SEPARATOR.test(l);
const cellsOf = (l) => l.replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
const row = (cells) => `| ${cells.join(' | ')} |`;
const isRow = (l) => l.startsWith('|') && l.endsWith('|') && l.length > 1 && !isSeparator(l);

/** Markdown: rows aligned alike, one marker for bullets. */
function fromMarkdown(lines) {
  let table = false;
  return lines.map((l, i) => {
    if (isSeparator(l)) {
      table = true;
      return row(cellsOf(l).map((c) => c.replace(/-+/, '---')));
    }
    table = table && l.includes('|');
    if (table || isRow(l) || (l.includes('|') && i + 1 < lines.length && isSeparator(lines[i + 1]))) return row(cellsOf(l));
    return l.replace(/^[*+](?=\s)/, '-');
  });
}

/** HTML: each block tag closes or opens a row, a cell, an item or a heading; the text between goes where it falls. */
function fromHtml(lines) {
  const out = [];
  const lists = [];
  let cells = null;
  let cell = null;
  let item = null;
  let heading = 0;
  let tables = false;
  const say = (t, lead = '') => {
    const w = words(t);
    if (w) out.push(lead + w);
  };
  const endCell = () => {
    if (cell !== null) cells.push(words(cell));
    cell = null;
  };
  const endRow = () => {
    endCell();
    if (cells && cells.length) out.push(row(cells));
    cells = null;
  };
  const endItem = () => {
    if (item) say(item.text, item.lead);
    item = null;
  };
  for (const part of lines.join('\n').split(TAG)) {
    const tag = TAG.test(part) ? NAME.exec(part) : null;
    if (!tag) {
      if (cell !== null) cell += part;
      else if (item) item.text += part;
      else if (heading) say(part, `${'#'.repeat(heading)} `);
      else for (const l of part.split('\n')) if (l.trim()) out.push(l.trim());
      continue;
    }
    const [closes, name] = [tag[1] === '/', tag[2].toLowerCase()];
    if (name === 'tr' || /^t(?:able|head|body|foot)$/.test(name)) {
      endRow();
      if (name === 'tr' && !closes) [cells, tables] = [[], true];
    } else if ((name === 'td' || name === 'th') && cells) {
      endCell();
      if (!closes) cell = '';
    } else if (cell !== null) cell += ' ';
    else if (name === 'ol' || name === 'ul') {
      endItem();
      if (closes) lists.pop();
      else lists.push(name === 'ol' ? { next: Number((/\sstart\s*=\s*["']?(\d{1,9})/i.exec(part) || [0, 1])[1]) } : {});
    } else if (name === 'li') {
      endItem();
      const list = lists[lists.length - 1];
      if (!closes) item = { text: '', lead: list && list.next !== undefined ? `${list.next++}. ` : '- ' };
    } else if (item) item.text += ' ';
    else heading = !closes && name !== 'p' ? Number(name[1]) : 0;
  }
  endRow();
  endItem();
  return { lines: out, tables };
}

function plainForm(lines) {
  const html = lines.some((l) => TAG.test(l));
  const read = html ? fromHtml(lines) : { lines, tables: false };
  return { lines: fromMarkdown(read.lines), html, tables: read.tables };
}

const SCAN = 5e7; // characters looked through before the rest is left as it is: lost, not flattened
const NEAR = 40;
/**
 * The rows of `lost` whose cells stand one after another in `added`, the text that came: { rows, used }, `used` the
 * lines of `added` they stand in.
 */
function flattened(lost, added) {
  const starts = [];
  let text = '';
  for (const l of added) {
    starts.push(text.length);
    text += `${bare(l)}\n`;
  }
  const used = new Set();
  let [rows, from, left, line] = [0, 0, SCAN, 0];
  for (const l of lost) {
    if (left <= 0) break;
    const cells = cellsOf(l).map(bare).filter(Boolean);
    for (let at = cells.length ? text.indexOf(cells[0], from) : -1; left > 0; at = text.indexOf(cells[0], at + 1)) {
      left -= (at === -1 ? text.length : at) - from + 1;
      if (at === -1) break;
      let end = at + cells[0].length;
      const all = cells.slice(1).every((c) => {
        const next = text.slice(end, end + NEAR + c.length).indexOf(c);
        end += next + c.length;
        return next !== -1;
      });
      if (!all) continue;
      rows++;
      while (line + 1 < starts.length && starts[line + 1] <= at) line++;
      for (let k = line; k < starts.length && starts[k] < end; k++) used.add(k);
      from = end;
      break;
    }
  }
  return { rows, used: used.size };
}
/** A text as a page shows it: no tags or marks, a link by its words, an entity as its character (TBL10). */
const LINK = /!?\[([^[\]\n]{0,400})\]\([^()\n]{0,2000}\)/g;
const bare = (s) => words(s.replace(LINK, '$1').replace(/<\/?[a-z][^<>]*>|\*|__|`/gi, ''));

module.exports = { plainForm, flattened, isRow, isSeparator, cellsOf };
