// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/leopard-stack.js — LS (1.3.0): scripts/leopard-stack.js proves a stack of slice commits one by one, in a checkout
 * of its own. Each case is a made-up repository of a few commits.
 */

const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(ROOT, 'scripts', 'leopard-stack.js');
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: path.join(ROOT, 'no-such-file'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };

function repo() {
  const base = fs.realpathSync.native(tmpDir());
  const dir = path.join(base, 'repo');
  fs.mkdirSync(dir);
  const git = (...a) => {
    const r = spawnSync('git', a, { cwd: dir, env: ENV, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  const t = { base, dir, git };
  t.commit = (files, message) => {
    for (const [f, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), text);
      git('add', '--', f);
    }
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  t.start = t.commit({ 'src/a.js': 'module.exports = 1;\n', 'test/a.js': "process.exit(require('../src/a.js') === 1 ? 0 : 1);\n", 'gate.js': "process.exit(require('fs').existsSync('bad') ? 1 : 0);\n" }, 'base');
  t.prove = (...more) => {
    const r = spawnSync(process.execPath, [SCRIPT, '--base', t.start, '--tree', path.join(base, 'tree'), '--gate', 'node gate.js', '--json', ...more], { cwd: dir, env: ENV, encoding: 'utf8' });
    return { status: r.status, err: r.stderr, out: r.stdout.trim().startsWith('{') ? JSON.parse(r.stdout) : null };
  };
  return t;
}
const slice = (id, test = 'node test/a.js') => `feat: ${id}\n\nWhy.\n\nSlice: ${id}\nTest: ${test}\nCo-Authored-By: t <t@example.invalid>`;
const to = (n, x = {}) => ({ 'src/a.js': `module.exports = ${n};\n`, 'test/a.js': `process.exit(require('../src/a.js') === ${n} ? 0 : 1);\n`, ...x });
function withRepo(fn) {
  const t = repo();
  try {
    fn(t);
  } finally {
    rmrf(t.base);
  }
}

it('LS1: each commit\'s test fails on the code before it and passes on its own, its gates pass, and the stack is shown', () => withRepo((t) => {
  t.commit(to(2), slice('one'));
  t.commit(to(3), slice('two'));
  const r = t.prove();
  assert.strictEqual(r.status, 0, r.err);
  assert.deepStrictEqual(r.out.commits.map((c) => [c.slice, c.red, c.green, c.gates, c.shown]), [['one', 'failed first', 'passed', { 'node gate.js': 'passed' }, true], ['two', 'failed first', 'passed', { 'node gate.js': 'passed' }, true]]);
  assert.strictEqual(t.git('status', '--porcelain'), '', 'the repository itself is not touched');
}));

it('LS2: a test that passes without its change proves nothing, and a red gate stops the proof, yet every commit is still run to the last', () => withRepo((t) => {
  t.commit({ 'src/b.js': 'module.exports = 0;\n', 'test/a.js': 'process.exit(0);\n' }, slice('weak'));
  t.commit({ ...to(5), bad: 'x\n' }, slice('red gate'));
  t.commit({ ...to(6), 'src/a.js': 'module.exports = 7;\n' }, slice('broken'));
  const r = t.prove();
  assert.strictEqual(r.status, 1);
  assert.deepStrictEqual(r.out.commits.map((c) => [c.red, c.green, c.gates['node gate.js'], c.shown]), [['passed without the change', 'passed', 'passed', false], ['failed first', 'passed', 'failed (1)', false], ['failed first', 'failed (1)', 'failed (1)', false]]);
}));

it('LS3: a commit whose Slice or Test line git cannot read is refused: a blank line before Co-Authored-By hides them', () => withRepo((t) => {
  t.commit(to(2), 'feat: hidden\n\nSlice: hidden\nTest: node test/a.js\n\nCo-Authored-By: t <t@example.invalid>');
  const r = t.prove();
  assert.strictEqual(r.status, 1);
  assert.deepStrictEqual([r.out.commits[0].shown, r.out.commits[0].why], [false, 'git reads no Slice: trailer (the trailers must be one last paragraph)']);
}));

it('LS4: a commit with no test in it, or with nothing else, has no red to show, and says so', () => withRepo((t) => {
  t.commit({ 'README.md': 'x\n' }, slice('words'));
  t.commit({ 'test/a.js': "process.exit(require('../src/a.js') === 1 ? 0 : 1); // clearer\n" }, slice('test only'));
  const r = t.prove();
  assert.strictEqual(r.status, 0, r.err);
  assert.deepStrictEqual(r.out.commits.map((c) => c.red), ['none: no test changed', 'none: only tests changed']);
}));

it('LS5: nothing to prove is not a pass, nor is a tree with changes of its own; --each runs one more command on every commit', () => withRepo((t) => {
  assert.strictEqual(t.prove().status, 2);
  t.commit(to(2), slice('one'));
  const r = t.prove('--each', 'node gate.js again');
  assert.deepStrictEqual(r.out.commits[0].gates, { 'node gate.js': 'passed', 'node gate.js again': 'passed' });
  fs.writeFileSync(path.join(t.base, 'tree', 'src', 'a.js'), 'mine\n');
  const dirty = t.prove();
  assert.strictEqual(dirty.status, 2);
  assert.strictEqual(fs.readFileSync(path.join(t.base, 'tree', 'src', 'a.js'), 'utf8'), 'mine\n', 'left as it was');
}));

it('LS6: a test file the commit deletes or adds is part of what is put on the code before it', () => withRepo((t) => {
  t.commit({ 'src/c.js': 'module.exports = 1;\n', 'test/c.js': "require('../src/c.js');\n" }, slice('new file', 'node test/c.js'));
  t.git('rm', '-q', 'test/a.js');
  t.commit({ 'src/a.js': 'module.exports = 4;\n', 'test/d.js': "process.exit(require('fs').existsSync('test/a.js') ? 0 : require('../src/a.js') === 4 ? 0 : 1);\n" }, slice('moved', 'node test/d.js'));
  const r = t.prove();
  assert.deepStrictEqual(r.out.commits.map((c) => [c.red, c.shown]), [['failed first', true], ['failed first', true]], 'the deleted test is gone from the code before it too');
}));

runAll('leopard-stack');
