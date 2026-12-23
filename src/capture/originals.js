// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/originals.js (CPY, 1.3.0; raised by Dechive): a page republished keeps its original where it was, so no
 * witness records the original's text, and the copy could not be compared. At the turn's end, for a claim that says one
 * whole file was put in another and whose original is not on record, both files are read as they are then and kept as two
 * `file_text` rows of the turn ({ path, named, text, hash, bytes }), redacted like every row; moved.js compares them.
 *
 *   keepOriginals({ report, events, cwd, base }) -> how many claims' files were kept
 *
 * Read only: files the claim names, in the project's folder or touched by the turn, regular, text, up to MAX_BYTES each, for
 * the first MOST such claims; never a .env. What is not read stays `original-not-compared`, and the report says so.
 */

const fs = require('fs');
const path = require('path');
const { append, TYPES } = require('../store/eventlog');
const { readFileNow } = require('../store/no-wait');
const { wholeCopy } = require('../reconcile/moved');
const { onRedactionList } = require('../opon/intake/redact');
const { sha256 } = require('./fs-sentinel/hasher');

const MAX_BYTES = 256 * 1024;
const MOST = 5;

const slashed = (p) => String(p).replace(/\\/g, '/');

/** The one file on disk a name of the claim stands for: a path the turn touched, else under the project's folder. */
function placeOf(name, events, cwd) {
  const n = slashed(name).replace(/^\.\//, '');
  const touched = [...new Set(events.filter((e) => (e.type === TYPES.FILE_READ || e.type === TYPES.FILE_WRITE) && e.path && path.isAbsolute(e.path)).map((e) => e.path))].filter((p) => slashed(p) === n || slashed(p).endsWith(`/${n}`));
  const real = [...new Set(touched.map(realOf).filter(Boolean))];
  if (real.length) return real.length === 1 ? real[0] : null;
  const root = cwd && realOf(cwd);
  const at = root && realOf(path.resolve(root, name));
  return at && at.startsWith(root.endsWith(path.sep) ? root : root + path.sep) ? at : null;
}
function realOf(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

function textOf(file) {
  try {
    if (onRedactionList(file)) return null;
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    const buf = readFileNow(file);
    return buf.includes(0) ? null : { text: buf.toString('utf8'), hash: sha256(buf), bytes: buf.length };
  } catch {
    return null;
  }
}

function keepOriginals({ report, events, cwd, base }) {
  const due = report.claims.filter((c) => c.causeHints.includes('original-not-compared')).map((c) => wholeCopy(c.claim)).filter(Boolean);
  let kept = 0;
  for (const pair of due.slice(0, MOST)) {
    const files = [pair.from, pair.to].map((named) => ({ named, file: placeOf(named, events, cwd) }));
    if (files.some((f) => !f.file) || files[0].file === files[1].file) continue;
    const texts = files.map((f) => textOf(f.file));
    if (!texts.every(Boolean)) continue;
    files.forEach((f, i) => append({ ...base, type: TYPES.FILE_TEXT, source: 'hook', path: f.file, named: f.named, ...texts[i] }));
    kept++;
  }
  return kept;
}

module.exports = { keepOriginals, MAX_BYTES, MOST };
