#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * scripts/leopard-stack.js — proves a stack of slice commits, one by one (Leopard rule 2, 1.3.0).
 *
 * For each commit from --base (not included) to --tip, oldest first, in a checkout of its own (--tree, made when absent):
 *
 *   red    the commit's `Test:` command, run on the code BEFORE it with only its test/ files put in place, must fail
 *   green  the same command on the commit itself must pass
 *   gates  each gate on the commit itself must pass (lint, accuracy, hook reach; --gate replaces them, --each adds one)
 *
 * Every commit is run to the last, whatever an earlier one shows (O, 2026-12-23, LD600). A commit whose Slice: or Test:
 * line git does not read as a trailer is refused. Each command is run as itself, with no shell and no pipe, so the exit
 * read is its own. The full suite and coverage are not run here: once per group, or with --each "npm test".
 *
 *   node scripts/leopard-stack.js --base <rev> --tree <dir> [--tip <rev>] [--gate "<cmd>"]... [--each "<cmd>"]... [--json]
 *
 * Exit 0 only when every commit is shown; 1 when one is not; 2 on a usage error, no commit, or a tree with changes in it.
 *
 * Limits: a red that failed because the test could not load its module counts as a red (a new module has no other); the
 * first line of its failure is printed, to be read. It proves a stack that is already written: that the test was seen
 * to fail before the code was typed is leopard-check's to say, from the session's own record.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GATES = ['npm run lint', 'npm run accuracy:gate', 'node scripts/hook-reach.js --check'];
const NO_TRAILER = (k) => `git reads no ${k}: trailer (the trailers must be one last paragraph)`;

function usage(why) {
  process.stderr.write(`leopard-stack: ${why}\n`);
  process.exit(2);
}

function args(argv) {
  const o = { base: null, tip: 'HEAD', tree: null, gate: [], each: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !(k in o)) usage(`not known: ${argv[i]}`);
    if (k === 'json') o.json = true;
    else if (argv[i + 1] === undefined) usage(`--${k} needs a value`);
    else if (Array.isArray(o[k])) o[k].push(argv[++i]);
    else o[k] = argv[++i];
  }
  if (!o.base || !o.tree) usage('--base <rev> and --tree <dir> are needed');
  return o;
}

function git(cwd, ...a) {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr || r.error}`);
  return r.stdout.trim();
}

/** One command, by itself: its exit code (a signal or no start is a failure) and the first line that says why. */
function run(command, cwd, log) {
  const [cmd, ...rest] = command.split(/\s+/).filter(Boolean);
  const npm = cmd === 'npm' && process.platform === 'win32';
  const r = spawnSync(cmd === 'node' ? process.execPath : npm ? 'npm.cmd' : cmd, rest, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, shell: npm });
  const text = `${r.stdout || ''}${r.stderr || ''}`;
  fs.appendFileSync(log, `\n$ ${command}   (exit ${r.status}${r.signal ? `, ${r.signal}` : ''})\n${text}\n`);
  // eslint-disable-next-line no-control-regex -- strips a runner's colour codes
  const lines = text.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim());
  return { code: r.status === null ? r.signal || 'did not start' : r.status, why: lines.find((l) => l.startsWith('FAIL')) || lines.find((l) => /^\w*Error\b/.test(l)) || '' };
}
const said = (r) => (r.code === 0 ? 'passed' : `failed (${r.code})`);

function prove(sha, o, repo, tree, log) {
  const trailer = (k) => git(repo, 'show', '-s', `--format=%(trailers:key=${k},valueonly)`, sha).split('\n')[0];
  const c = { commit: sha.slice(0, 7), subject: git(repo, 'show', '-s', '--format=%s', sha), slice: trailer('Slice'), test: trailer('Test'), red: null, green: null, gates: {}, shown: false };
  const none = !c.slice ? 'Slice' : !c.test ? 'Test' : null;
  if (none) return { ...c, why: NO_TRAILER(none) };
  fs.appendFileSync(log, `\n===== ${c.commit} ${c.slice}\n`);
  const files = git(repo, 'diff-tree', '--no-commit-id', '--name-status', '--no-renames', '-r', '-z', sha).split('\0').filter(Boolean);
  const changed = [];
  for (let i = 0; i < files.length; i += 2) changed.push({ how: files[i], file: files[i + 1] });
  const tests = changed.filter((x) => x.file.startsWith('test/'));
  let red = true;
  if (!tests.length) c.red = 'none: no test changed';
  else if (tests.length === changed.length) c.red = 'none: only tests changed';
  else {
    git(tree, 'checkout', '-q', '-f', '--detach', `${sha}^`);
    for (const x of tests) {
      if (x.how === 'D') git(tree, 'rm', '-q', '-f', '--', x.file);
      else git(tree, 'checkout', sha, '--', x.file);
    }
    const r = run(c.test, tree, log);
    red = r.code !== 0;
    c.red = red ? 'failed first' : 'passed without the change';
    c.red_said = r.why;
  }
  git(tree, 'checkout', '-q', '-f', '--detach', sha);
  c.green = said(run(c.test, tree, log));
  for (const g of [...(o.gate.length ? o.gate : GATES), ...o.each]) c.gates[g] = said(run(g, tree, log));
  c.shown = red && c.green === 'passed' && Object.values(c.gates).every((g) => g === 'passed');
  return c;
}

function main() {
  const o = args(process.argv.slice(2));
  const repo = git(process.cwd(), 'rev-parse', '--show-toplevel');
  const tree = path.resolve(o.tree);
  const list = git(repo, 'rev-list', '--reverse', `${o.base}..${o.tip}`).split('\n').filter(Boolean);
  if (!list.length) usage('no commit to prove');
  if (!fs.existsSync(tree)) git(repo, 'worktree', 'add', '-q', '--detach', tree, o.base);
  if (fs.realpathSync(git(tree, 'rev-parse', '--show-toplevel')) === fs.realpathSync(repo)) usage('--tree must be a checkout of its own');
  if (git(tree, 'status', '--porcelain', '--untracked-files=no')) usage(`${tree} has changes of its own; nothing was run`);
  const modules = path.join(repo, 'node_modules');
  if (fs.existsSync(modules) && !fs.existsSync(path.join(tree, 'node_modules'))) fs.symlinkSync(modules, path.join(tree, 'node_modules'), 'junction');
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'leopard-stack-')), 'output.txt');
  fs.writeFileSync(log, '');
  const commits = [];
  for (const sha of list) {
    const c = prove(sha, o, repo, tree, log);
    commits.push(c);
    if (!o.json) process.stdout.write(`${c.shown ? 'shown    ' : 'NOT SHOWN'} ${c.commit} ${c.slice || c.subject}: ${c.why || `red ${c.red}${c.red_said ? ` [${c.red_said.slice(0, 120)}]` : ''}; green ${c.green}; ${Object.entries(c.gates).map(([g, r]) => `${g} ${r}`).join('; ')}`}\n`);
  }
  const bad = commits.filter((c) => !c.shown).length;
  if (o.json) process.stdout.write(`${JSON.stringify({ base: o.base, commits, output: log }, null, 2)}\n`);
  else process.stdout.write(`${commits.length - bad} of ${commits.length} commits shown. Output: ${log}\n`);
  process.exit(bad ? 1 : 0);
}

if (require.main === module) main();
module.exports = { GATES };
