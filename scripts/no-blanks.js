#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * scripts/no-blanks.js — RF4 (1.3.0): refuses a release whose documents still hold a blank such as [[DATE]], left to be
 * filled on the day. Reads every .md at the root and under docs/, spec/ and skills/, whole. Exit 0 with none; 1 with any,
 * each named by file and line, or when there is no document to read.
 *
 *   node scripts/no-blanks.js [--root <folder>]
 */

const fs = require('fs');
const path = require('path');

const i = process.argv.indexOf('--root');
const root = i === -1 ? path.join(__dirname, '..') : process.argv[i + 1];

function documents(dir, deep) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return deep ? documents(p, true) : [];
    return e.name.endsWith('.md') ? [p] : [];
  });
}

const files = [...documents(root, false), ...['docs', 'spec', 'skills'].flatMap((d) => documents(path.join(root, d), true))];
const blanks = files.flatMap((f) =>
  fs
    .readFileSync(f, 'utf8')
    .split('\n')
    .flatMap((l, n) => (l.match(/\[\[[A-Z][A-Z0-9_]*\]\]/g) || []).map((b) => `${path.relative(root, f)}:${n + 1}: ${b}`)),
);
if (!files.length || blanks.length) {
  console.error(files.length ? 'Refusing to publish: these blanks are not filled in.' : `Refusing to publish: no document found in ${root}.`);
  for (const b of blanks) console.error(`  ${b}`);
  process.exit(1);
}
console.log(`no blanks: ${files.length} documents read.`);
