// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/test-command.js — the project's own test command, read and
 * frozen at session start (Phase 1 slice B8; brief v4 line 283, "every
 * configured value", and line 349, configuration frozen at session start;
 * decision LD70). Pure: it reads the project's package.json and nothing else.
 * Phase 3's second witness for test results (ledger A1) re-runs the frozen
 * command, never today's.
 *
 *   testCommandFrom(root, envValues?, { read }?)   read: how a refused read is tried again (header.js `patient`)
 *     -> { text, source, scripts_fingerprint, unread? }, the header's `test_command`:
 *        text                 package.json's scripts.test, redacted; null when
 *                             there is none
 *        source               { path: 'package.json', key: 'scripts.test' },
 *                             or null with no text
 *        scripts_fingerprint  plain SHA-256 of the RFC 8785 form of the whole
 *                             `scripts` block, its string values redacted
 *                             first (script names and non-string values are
 *                             hashed as written; only the hash is kept); null
 *                             when the block is unknown
 *        unread               PJ (1.3.0), only when the file is there and its
 *                             scripts cannot be known: 'refused' (the system
 *                             would not let it be read), 'not_a_file',
 *                             'too_large' (over 1 MiB, LD71), 'not_json',
 *                             'malformed' (`scripts` is no object, or holds a
 *                             value RFC 8785 cannot). The report says it; before, it
 *                             read as a project with no package.json
 *
 * Why the scripts block and not the whole file: package.json changes in
 * ordinary work (an install, a version bump), and in this repo 6 of the 7
 * changes to it touched no script (LD70). Why the whole block and not only
 * `test`: a test script can run another script (`npm run unit`), so editing
 * that one changes what the tests are. A change the agent makes to the command, or
 * to a script it runs, is R27's (src/babalawo/weakened.js, TC).
 *
 * Limits: package.json at the project root only (no other ecosystem, no
 * workspace); files a test runner reads (its own config, the tests) are not
 * frozen here; they are ordinary changes, judged in Phase 3 (ledger A2). A
 * secret swapped for another that redacts alike is not seen.
 */

const path = require('path');
const crypto = require('crypto');
const { canonicalize } = require('../../verify/canonical');
const { redactText } = require('./redact');
const { regularBytes } = require('./regular-file');
const { saysGone } = require('../../store/no-wait');
const { refusedBy } = require('../../capture/fs-sentinel/unread');

const FILE = 'package.json';
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const MAX_BYTES = 1024 * 1024; // LD71

/** -> { scripts } (null: there are none), or { unread } when the file is there and its scripts cannot be known. */
function redactedScripts(root, envValues, read) {
  // judged and read through one descriptor (NF84): a FIFO, even one swapped in
  // after the check, cannot stall the session start; a huge file cannot fill the header
  let buf;
  try {
    buf = read(() => regularBytes(path.join(root, FILE), MAX_BYTES));
  } catch (e) {
    if (saysGone(e)) return { scripts: null };
    return { unread: refusedBy(e) ? 'refused' : 'not_a_file' };
  }
  if (buf === null) return { unread: 'too_large' };
  let pkg;
  try {
    pkg = JSON.parse(buf.toString('utf8').replace(/^\ufeff/, '')); // PJ: npm reads one with a byte order mark too
  } catch {
    return { unread: 'not_json' };
  }
  if (isObject(pkg) && pkg.scripts === undefined) return { scripts: null };
  if (!isObject(pkg) || !isObject(pkg.scripts)) return { unread: 'malformed' };
  // fromEntries keeps a script named __proto__ as a key of its own
  return { scripts: Object.fromEntries(Object.entries(pkg.scripts).map(([k, v]) => [k, typeof v === 'string' ? redactText(v, envValues).text : v])) };
}

function testCommandFrom(root, envValues = [], { read = (f) => f() } = {}) {
  const none = { text: null, source: null, scripts_fingerprint: null };
  const { scripts, unread } = redactedScripts(root, envValues, read);
  if (unread) return { ...none, unread };
  if (!scripts) return none;
  let canonical;
  try {
    canonical = canonicalize(scripts);
  } catch {
    return { ...none, unread: 'malformed' }; // a block JCS cannot hold (a lone surrogate) would break the header's own hash
  }
  const text = typeof scripts.test === 'string' ? scripts.test : null;
  return {
    text,
    source: text === null ? null : { path: FILE, key: 'scripts.test' },
    scripts_fingerprint: 'sha256:' + crypto.createHash('sha256').update(Buffer.from(canonical, 'utf8')).digest('hex'),
  };
}

module.exports = { testCommandFrom };
