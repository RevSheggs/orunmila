// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/babalawo/weakened.js — R27, tests weakened (MR2, LD317; O's approval of R2 in research/market-landscape.md,
 * LD315). The brief's own example of a contradicted claim is "tests pass" while the test file was deleted (line 176). This
 * finds the agent's own change to a test file that makes the suite easier to pass:
 *
 *   deleted    the test file was deleted
 *   skips      the change adds more skip, only or todo markers than it removes (`it.skip`, `xit`, `@pytest.mark.skip`,
 *              `t.Skip(`, `#[ignore]`, `@Disabled`, ...)
 *   asserts    the change removes more assertion lines than it adds (`expect(`, `assert`, `t.Error`, `XCTAssert`, ...)
 *   scripts    TC (1.3.0): in a package.json, a script that runs the tests (`test`, `pretest`, `test:unit`, `e2e`, ...) was
 *              changed or taken out: `"test": "exit 0"` passes with no test run. The command is frozen in the session's header
 *              (brief line 349), and nothing compared it before. A first one, where there was none, is no weakening. TL: so is
 *              a test command in another tool's file (a Makefile, tox.ini, a CI file: src/laws/test-commands.js).
 *
 * A test file is what the facts line calls one (src/laws/facts.js isTestFile), so the two never disagree. Fixed word
 * lists on the diff's added and removed lines: plain code, no model, no file system (guarantee 8, line 656). The caller
 * reads the diffs kept beside the log (line 267; src/opon/ledger/beside.js) and checks each against its fingerprint; a
 * missing or changed one is lost evidence, never an empty diff (open question 4).
 *
 * Not found (stated limits): a test path removed from a runner's config, a snapshot rewritten, an assertion weakened
 * inside one line (`toBe(3)` to `toBeDefined()`), a script of another name run by a script the test command runs, a package.json written
 * on one line, a test command in a file test-commands.js does not name, a skip added through a variable, a test file outside the project, a
 * test file by a name the facts line does not know (`FooTest.java`).
 *
 *   isTestPath(p)              -> boolean
 *   isScriptsFile(p)           -> boolean: a package.json, composer.json or deno.json
 *   weakening(odu, diffTexts, header?)  -> null | { deleted, skips_added, asserts_removed, asserts_added,
 *                                 scripts: [{ name (null: not known), before, after (null: taken out) }] }
 */

const { isTestFile, isScriptsFile } = require('../laws/facts');
const { kindOf, commandsChanged } = require('../laws/test-commands');

const isTestPath = (p) => typeof p === 'string' && isTestFile(p);

const SKIP = /\b(?:it|test|describe|context|suite)\.(?:skip|only|todo)\b|\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|@pytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|\bpytest\.skip\s*\(|\bt\.Skip(?:f|Now)?\s*\(|#\[ignore\]|@(?:Disabled|Ignore)\b/;
const ASSERT = /\bexpect\s*\(|\bassert(?:_eq|_ne)?!?\b|\bassert\w*\s*\(|\.should\b|\bshould\.|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail)\s*\(|\bXCTAssert\w*\s*\(|\bAssert\.\w+\s*\(|\bself\.assert\w*\s*\(/;

/** Added and removed lines of a unified diff: `+`/`-` lines, not its `+++`/`---` file lines. */
function changedLines(text) {
  const added = [];
  const removed = [];
  for (const l of String(text).split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) added.push(l.slice(1));
    else if (l.startsWith('-')) removed.push(l.slice(1));
  }
  return { added, removed };
}
const count = (lines, re) => lines.filter((l) => re.test(l)).length;

/** TC: a script line of a package.json: its name and command, whatever its indent or comma. */
const SCRIPT = /^\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")\s*,?\s*$/;
const RUNS_TESTS = /^(?:pre|post)?tests?(?:[:_-].*)?$|^(?:unit|e2e|integration)(?:[:_-].*)?$/;
/** TC: the scripts the session's own test command runs, by name (`npm run checks`, `yarn checks`, `npm-run-all a b`), from its header. */
function runByTests(header) {
  const text = header && header.test_command && typeof header.test_command.text === 'string' ? header.test_command.text : '';
  return new Set(text.split(/&&|\|\||[;|&\n]/).flatMap((part) => {
    const w = part.trim().split(/\s+/).map((x) => x.replace(/^['"]|['"]$/g, ''));
    const at = w.findIndex((x) => /^(?:npm|pnpm|yarn|bun|npm-run-all|run-s|run-p)$/.test(x));
    return at < 0 ? [] : w.slice(at + 1).filter((x) => x && !x.startsWith('-') && !['run', 'run-script'].includes(x));
  }));
}
function scriptOf(line, ran) {
  const m = SCRIPT.exec(line);
  if (!m) return null;
  try {
    const name = JSON.parse(m[1]);
    return RUNS_TESTS.test(name) || ran.has(name) ? { name, command: JSON.parse(m[2]) } : null;
  } catch {
    return null; // a line that only looks like one
  }
}

/** TC: each script that runs the tests, from its command before the first of the changes to the one after the last. */
function scriptsChanged(changes, ran) {
  const of = (lines) => new Map(lines.map((l) => scriptOf(l, ran)).filter(Boolean).map((x) => [x.name, x.command]));
  const seen = new Map();
  for (const c of changes) {
    const put = of(c.added);
    const out = of(c.removed);
    for (const name of new Set([...out.keys(), ...put.keys()])) {
      const after = put.has(name) ? put.get(name) : null;
      if (seen.has(name)) seen.get(name).after = after;
      else seen.set(name, { name, before: out.has(name) ? out.get(name) : null, after });
    }
  }
  return [...seen.values()].filter((x) => x.before !== null && x.before !== x.after);
}

/** Whether this sealed odù is the agent's own change to a test file, or to a package.json's text, inside the project. */
function candidate(o) {
  const t = o.target;
  if (!t || t.kind !== 'file' || t.outside || !(isTestPath(t.path) || isScriptsFile(t.path) || kindOf(t.path))) return false;
  if (!(isTestPath(t.path) ? ['modified', 'deleted', 'renamed'] : ['modified']).includes(o.action)) return false;
  if (o.net_change && o.net_change.changed === false) return false;
  return o.attribution === 'explained';
}

function weakening(o, diffTexts = [], header = null) {
  if (!candidate(o)) return null;
  if (o.action === 'deleted') return { deleted: true, skips_added: 0, asserts_removed: 0, asserts_added: 0, scripts: [] };
  // One change can have two diffs, one of each witness: a repeat that comes straight after its twin is the same change. (One
  // further on is not: a skip put in, taken out and put in again.)
  const kept = diffTexts.map((text) => ({ text, ...changedLines(text) })).filter((c, i, all) => !i || JSON.stringify([c.added, c.removed]) !== JSON.stringify([all[i - 1].added, all[i - 1].removed]));
  const changes = kept.map(({ added, removed }) => ({ added, removed }));
  const commands = commandsChanged(o.target.path, kept.map((c) => c.text));
  if (!isTestPath(o.target.path)) {
    const scripts = isScriptsFile(o.target.path) ? scriptsChanged(changes, o.target.path === 'package.json' ? runByTests(header) : new Set()) : commands;
    return scripts.length ? { deleted: false, skips_added: 0, asserts_removed: 0, asserts_added: 0, scripts } : null;
  }
  let skips = 0;
  let removed = 0;
  let added = 0;
  for (const c of changes) {
    skips += count(c.added, SKIP) - count(c.removed, SKIP);
    removed += count(c.removed, ASSERT);
    added += count(c.added, ASSERT);
  }
  if (skips > 0 || removed > added || commands.length) return { deleted: false, skips_added: Math.max(0, skips), asserts_removed: removed, asserts_added: added, scripts: commands };
  return null;
}

module.exports = { isTestPath, isScriptsFile, weakening, changedLines };
