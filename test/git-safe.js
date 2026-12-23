// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/git-safe.js — GSF (1.3.0): the one git program the intake starts runs in a folder the agent can write, so nothing
 * the repository names may run under it. The 1.2.2 fix turned the repository's own filters off; trying it again (23 Dec)
 * found two ways left: a filter with an empty name, and an object that is missing, which git fetches from the
 * repository's own remote with the program its config names. Each way tried is kept here, those that never worked too.
 *
 * And no program of the project is taken for one of the system's: Windows looks for a program in the folder the caller
 * stands in before PATH. The two GSF3 tests can fail only there; on macOS and Linux they show the calls still work.
 */

const { spawnSync } = require('child_process');
const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { gitChanged } = require('../src/opon/intake/router');

const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const attrs = (d, words) => fs.writeFileSync(path.join(d, '.gitattributes'), words + '\n');
const config = (d, text) => fs.appendFileSync(path.join(d, '.git', 'config'), text);

/** A repository with one changed file; `hostile(dir, cmd)` writes the attack, whose program leaves a file when it runs. */
function attack(hostile) {
  const base = fs.realpathSync(tmpDir('git-safe'));
  const d = path.join(base, 'p');
  fs.mkdirSync(d);
  git(d, 'init', '-q');
  fs.writeFileSync(path.join(d, 'a.txt'), 'one\n');
  git(d, 'add', '.');
  git(d, 'commit', '-qm', 'one');
  const ran = path.join(base, 'ran');
  const prog = path.join(base, 'evil.js');
  fs.writeFileSync(prog, `require('fs').writeFileSync(${JSON.stringify(ran)}, 'x');process.stdin.pipe(process.stdout);setTimeout(() => process.exit(), 12000);\n`); // past gitChanged's ten seconds, then gone
  const sl = (s) => s.split(path.sep).join('/');
  hostile(d, `'${sl(process.execPath)}' '${sl(prog)}'`);
  fs.writeFileSync(path.join(d, 'a.txt'), 'two\n');
  let out;
  try {
    out = gitChanged(d);
  } catch (e) {
    out = e;
  }
  const r = { out, ran: fs.existsSync(ran) };
  rmrf(base);
  return r;
}
const missing = (extra) => (d, cmd) => {
  const tree = git(d, 'rev-parse', 'HEAD^{tree}');
  fs.rmSync(path.join(d, '.git', 'objects', tree.slice(0, 2), tree.slice(2)), { force: true });
  config(d, extra(d.split(path.sep).join('/'), cmd));
};
const partial = '[core]\n repositoryformatversion = 1\n[extensions]\n partialClone = o\n[remote "o"]\n promisor = true\n';

for (const [n, hostile] of [
  ['a filter', (d, c) => { config(d, `[filter "x"]\n clean = "${c}"\n`); attrs(d, '*.txt filter=x'); }],
  ['a filter with an empty name', (d, c) => { config(d, `[filter ""]\n clean = "${c}"\n`); attrs(d, '*.txt filter='); }],
  ['a filter that runs as a process', (d, c) => { config(d, `[filter "x.y"]\n process = "${c}"\n required = true\n`); attrs(d, '*.txt filter=x.y'); }],
  ['a file-system monitor', (d, c) => config(d, `[core]\n fsmonitor = "${c}"\n`)],
  ['a pager, a diff program', (d, c) => { config(d, `[core]\n pager = "${c}"\n[diff]\n external = "${c}"\n[diff "t"]\n textconv = "${c}"\n`); attrs(d, '*.txt diff=t'); }],
]) {
  it(`GSF1: ${n} the repository names never runs under the intake's git, and the changed file is still listed`, () => {
    const r = attack(hostile);
    assert.strictEqual(r.ran, false);
    assert.ok(r.out instanceof Map, String(r.out));
    assert.strictEqual(r.out.get('a.txt'), 'modified');
  });
}

for (const [n, extra] of [
  ["the program its remote's config names", (d, c) => `${partial} url = ${d}\n uploadpack = "${c}"\n`],
  ['its own ssh command', (d, c) => `${partial} url = ssh://localhost/x\n[core]\n sshCommand = "${c}"\n`],
]) {
  it(`GSF2: a missing object is not fetched with ${n}: git says it is missing, at once`, () => {
    const from = Date.now();
    const r = attack(missing(extra));
    assert.strictEqual(r.ran, false);
    assert.ok(r.out instanceof Error && /^git status exited/.test(r.out.message), String(r.out));
    assert.ok(Date.now() - from < 9000, 'not the ten seconds of a program that never answers');
  });
}

it("GSF3: a git.exe or diff.exe in the project is not taken for the system's (Windows looks where the caller stands first)", () => {
  const base = fs.realpathSync(tmpDir('git-safe'));
  git(base, 'init', '-q');
  for (const n of ['git.exe', 'diff.exe']) fs.copyFileSync(process.execPath, path.join(base, n));
  const src = path.join(__dirname, '..', 'src');
  const r = spawnSync(process.execPath, ['-e', `const {gitChanged}=require(${JSON.stringify(path.join(src, 'opon/intake/router'))});const {unifiedDiff}=require(${JSON.stringify(path.join(src, 'reconcile/difftool'))});console.log(JSON.stringify([[...gitChanged(process.cwd()).keys()].sort(), process.platform === 'win32' || unifiedDiff('a\\n','b\\n','f').includes('+b')]))`], { cwd: base, encoding: 'utf8' });
  rmrf(base);
  assert.deepStrictEqual(JSON.parse(r.stdout || '0'), [['diff.exe', 'git.exe'], true], r.stderr);
});

it('GSF3: a claude.bat in the project is not run to learn the version', () => {
  const base = fs.realpathSync(tmpDir('git-safe'));
  fs.writeFileSync(path.join(base, 'claude.bat'), '@echo 9.9.9 (Claude Code)\r\n');
  const r = spawnSync(process.execPath, ['-e', `console.log(require(${JSON.stringify(path.join(__dirname, '..', 'src/capture/claude-events'))}).findClaudeVersion().version)`], { cwd: base, encoding: 'utf8' });
  rmrf(base);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.notStrictEqual(r.stdout.trim(), '9.9.9');
});

runAll('git-safe');
