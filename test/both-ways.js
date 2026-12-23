// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/both-ways.js — TV (1.3.0): scripts/both-ways.js, two versions of Orunmila on one record, each going on from and
 * reading what the other wrote. CI runs it with the published 1.2.0 on Windows, Linux and macOS (it needs the network);
 * here it runs offline, this copy against itself, and against copies broken on purpose, which it must catch.
 */

const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');
const { bothWays } = require('../scripts/both-ways');

/** This copy's own files in a folder of their own, `change`d. */
function copy(base, change) {
  const to = path.join(base, 'other');
  for (const f of ['src', 'bin', 'spec', 'hooks', 'package.json']) fs.cpSync(path.join(ROOT, f), path.join(to, f), { recursive: true });
  change(to);
  return to;
}
const edit = (file, from, to) => {
  const s = fs.readFileSync(file, 'utf8');
  assert.strictEqual(s.split(from).length, 2, `${from}: once in ${file}`);
  fs.writeFileSync(file, s.replace(from, to));
};
async function steps(oldRoot, newRoot) {
  const said = [];
  const ok = await bothWays(oldRoot, newRoot, (s) => said.push(s));
  assert.strictEqual(ok, said.every((s) => s.ok));
  return said;
}

it('TV1: each version records, the other reads it, goes on from it, and the first reads all of it, in both orders', async () => {
  const said = await steps(ROOT, ROOT);
  assert.strictEqual(said.length, 8, JSON.stringify(said));
  assert.deepStrictEqual(said.filter((s) => !s.ok), []);
});

it('TV2: a newer version that loses a field, or cannot read, is caught', async () => {
  const base = tmpDir();
  try {
    const bad = copy(base, (to) => edit(path.join(to, 'src', 'render', 'json.js'), '    undisclosed_changes: undisclosed,\n', ''));
    const lost = (await steps(ROOT, bad)).filter((s) => !s.ok);
    assert.ok(lost.length && lost.every((s) => s.bad.every((b) => b.startsWith('json: fields lost: turns[].undisclosed_changes:array'))), JSON.stringify(lost));
  } finally {
    rmrf(base);
  }
});

it('TV3: CI runs it from the published 1.2.0 on Windows, Linux and macOS', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const line = 'node scripts/both-ways.js --from orunmila@1.2.0';
  const job = (a, b) => ci.slice(ci.indexOf(`\n  ${a}:`), ci.indexOf(`\n  ${b}:`));
  assert.ok(job('upgrade', 'install-proofs-macos').includes(line));
  assert.ok(job('install-proofs-macos', 'mutation-gate-self').includes(line));
});

runAll('two versions on one record (TV)');
