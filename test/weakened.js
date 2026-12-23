// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/weakened.js — R27, tests weakened (MR2, LD317; brief v4 line 176's example of the lie detector; O's approval of
 * R2, LD315). The agent's own change to a test file that makes the suite easier to pass: a test file deleted, skip or
 * only markers added, assertions removed. The judge gives it Look at this by default; the report says what happened and,
 * when that turn's claim says the tests pass, says that too. Hand-built session logs (test/helpers-opon.js), made-up
 * paths; the diffs are written beside the log, as the intake keeps them, and named by their fingerprint.
 */

const crypto = require('crypto');
const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { makeLog, M } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');
const { isTestPath, weakening, changedLines } = require('../src/babalawo/weakened');
const { testDiffs, testDiffsFromMarks } = require('../src/opon/ledger/beside');
const { buildReport, renderText } = require('../src/babalawo/report');
const { loadRules, DEFAULT_RULES } = require('../src/babalawo/rules');

const recordsOf = (text) => text.split('\n').slice(0, -1).map((l) => JSON.parse(l));

/** A diff kept beside the log, as the intake keeps it: files/<sha256 hex>; returns its ref. */
function keep(dir, text) {
  const hex = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'files', hex), text);
  return 'sha256:' + hex;
}

/** One agent edit of `file` whose diff is `diff`, seen by both witnesses, in turn t1, then a claim of `claim`. */
function session(file, diff, { says = 'modified', claim = 'All tests pass.' } = {}) {
  const base = tmpDir();
  const s = makeLog(base);
  s.append(M.prompted(0));
  s.append(M.started(10, 'e1', { kind: 'file', path: file }));
  const edit = M.edited(50, 'e1', file, says);
  if (diff !== null) edit.detail = { ...edit.detail, diff_ref: keep(s.dir, diff) };
  s.append(edit);
  s.append(M.disk(70, file, says));
  s.append({ ...M.claimed(900), detail: { text: claim } });
  s.append({ ...M.claimed(901), source: 'law_gate', says: 'checked', target: { kind: 'turn', id: 't1' }, detail: { result: 'passed', findings: [] } });
  s.append(M.turnEnded(902));
  s.append(M.tick(10000));
  const r = replayFolder(s.dir);
  assert.ok(r.ok && r.verdict, `${r.words} ${r.verdict_words}`);
  const raw = recordsOf(fs.readFileSync(path.join(s.dir, 'raw.jsonl'), 'utf8'));
  const odus = recordsOf(r.odu);
  const verdicts = recordsOf(r.verdict);
  const rep = buildReport({ header: raw[0], marks: raw.slice(1), odus, verdicts, diffs: testDiffsFromMarks({ odus, marks: raw.slice(1), dir: s.dir }) });
  rmrf(base);
  return { odus, verdicts, rep };
}
const r27 = (verdicts) => verdicts.filter((v) => v.record === 'verdict' && (v.rule === 'R27' || v.also.includes('R27')));

it("MR2: which paths are test files: the facts line's one definition, every OS separator", () => {
  for (const p of ['test/a.js', 'src/__tests__/b.ts', 'a.test.ts', 'pkg/b_test.go', 'tests/test_c.py', 'c_test.py', 'spec/x.rb', 'src\\tests\\w.js', 'web/d.spec.tsx'])
    assert.ok(isTestPath(p), p);
  for (const p of ['src/a.js', 'contest.js', 'latest/x.js', 'attestation.md', 'src/testing.js']) assert.ok(!isTestPath(p), p);
});

it('MR2: the diff reader counts only added and removed lines, never the file lines', () => {
  assert.deepStrictEqual(changedLines('--- a.js (before)\n+++ a.js (after)\n-x\n+y\n z'), { added: ['y'], removed: ['x'] });
});

it('MR2 (line 176): the agent deleted a test file and claimed the tests pass: R27, Look at this, and the report says both', () => {
  const { verdicts, rep } = session('test/auth.test.js', null, { says: 'deleted' });
  const v = r27(verdicts);
  assert.strictEqual(v.length, 1, JSON.stringify(verdicts));
  assert.strictEqual(v[0].verdict, 'look_at_this');
  const f = rep.findings.find((x) => x.rule === 'R27');
  assert.ok(f && /The agent deleted the test file test\/auth\.test\.js/.test(f.sentence), JSON.stringify(rep.findings));
  assert.ok(f.sentence.includes('while its claim in that turn says the tests pass ("tests pass")'), f.sentence);
  assert.ok(renderText(rep).includes(f.sentence));
});

it('MR2: skip and only markers added to a test file are R27; the report counts them', () => {
  const diff = "--- test/a.test.js (before)\n+++ test/a.test.js (after)\n-  it('logs in', () => {\n+  it.skip('logs in', () => {\n+  describe.only('x', () => {});\n";
  const { verdicts, rep } = session('test/a.test.js', diff);
  assert.strictEqual(r27(verdicts).length, 1, JSON.stringify(verdicts));
  const f = rep.findings.find((x) => x.rule === 'R27');
  assert.ok(/added 2 skip or only markers to test\/a\.test\.js/.test(f.sentence), f.sentence);
});

it('MR2: more assertions removed than added is R27; a rewrite that keeps them is not', () => {
  const weaker = '--- t/x_test.go (before)\n+++ t/x_test.go (after)\n-\tif got != 3 { t.Errorf("bad") }\n-\tassert.Equal(t, 3, got)\n+\t_ = got\n';
  const a = session('t/x_test.go', weaker);
  assert.strictEqual(r27(a.verdicts).length, 1, JSON.stringify(a.verdicts));
  assert.ok(/removed 2 assertion lines and added 0 in t\/x_test\.go/.test(a.rep.findings.find((x) => x.rule === 'R27').sentence));
  const same = '--- test/y.test.js (before)\n+++ test/y.test.js (after)\n-  expect(a).toBe(1);\n+  expect(a).toBe(2);\n';
  assert.strictEqual(r27(session('test/y.test.js', same).verdicts).length, 0);
});

it('MR2: a test file changed with no diff kept, or a diff whose bytes do not match its fingerprint, is never read as an empty diff', () => {
  const { verdicts } = session('test/z.test.js', null);
  assert.strictEqual(r27(verdicts).length, 0, 'no diff: nothing to read, nothing found');
  const o = { record: 'odu', state: 'sealed', target: { kind: 'file', path: 'test/z.test.js' }, action: 'modified', attribution: 'explained', net_change: { changed: true }, mark_seqs: [1] };
  assert.strictEqual(weakening(o, []), null);
});

it('MR2 (line 267, open question 4): the reader keeps a diff only when its bytes match its fingerprint; a missing or changed one is left out', () => {
  const dir = tmpDir();
  try {
    const good = keep(dir, '-  expect(a).toBe(1);\n');
    const bad = keep(dir, '+  it.skip(1)\n');
    fs.writeFileSync(path.join(dir, 'files', bad.slice(7)), 'changed after it was kept');
    const odus = [{ record: 'odu', state: 'sealed', odu_id: 'odu_0001', target: { kind: 'file', path: 'test/a.test.js' }, action: 'modified', mark_seqs: [1, 2, 3] }];
    const refs = { 1: good, 2: bad, 3: 'sha256:' + 'f'.repeat(64) };
    assert.deepStrictEqual(testDiffs({ odus, refOf: (s) => refs[s], dir }), { odu_0001: ['-  expect(a).toBe(1);\n'] });
    const outside = [{ ...odus[0], target: { kind: 'file', path: 'src/a.js' } }];
    assert.deepStrictEqual(testDiffs({ odus: outside, refOf: (s) => refs[s], dir }), {}, 'only test files are read');
  } finally {
    rmrf(dir);
  }
});

it("MR2: a change no agent action explains is R6's, not R27's (it may have been the person)", () => {
  const o = { record: 'odu', state: 'sealed', target: { kind: 'file', path: 'test/a.test.js' }, action: 'deleted', attribution: 'unexplained', net_change: { changed: true }, mark_seqs: [1] };
  assert.strictEqual(weakening(o, []), null);
});

it('MR2: R27 is in the default rules, Look at this, and a rules file may set it off or violation', () => {
  assert.ok(DEFAULT_RULES.includes('R27 look_at_this'), DEFAULT_RULES);
  assert.strictEqual(loadRules('R27 off\n').rules.verdict.R27, 'off');
  assert.strictEqual(loadRules('R27 violation\n').rules.verdict.R27, 'violation');
});

/** A package.json's diff, one line taken out and one put in, as the intake keeps it; `null` for either leaves it out. */
const pkg = (out, put) => `--- package.json (before)\n+++ package.json (after)\n   "scripts": {\n${out === null ? '' : `-    ${out}\n`}${put === null ? '' : `+    ${put}\n`}     "lint": "eslint ."\n`;

it("TC1: the agent changed the project's own test command, ran it and said the tests pass: R27, both commands said", () => {
  const { verdicts, rep } = session('package.json', pkg('"test": "node test/all.js",', '"test": "exit 0",'));
  assert.deepStrictEqual(r27(verdicts).map((v) => v.verdict), ['look_at_this']);
  const f = rep.findings.find((x) => x.rule === 'R27');
  assert.ok(f.sentence.startsWith('The agent changed the test command `test` in package.json from "node test/all.js" to "exit 0", while its claim in that turn says the tests pass ("tests pass"): '), f.sentence);
});

it('TC2: a test command taken out is named; one a test runs before or after, or a part of the suite, counts too', () => {
  const gone = session('web/package.json', pkg('"test": "vitest",', null));
  assert.ok(gone.rep.findings.find((x) => x.rule === 'R27').sentence.includes('took out the test command `test` ("vitest") of web/package.json'));
  for (const name of ['pretest', 'posttest', 'test:unit', 'test-e2e', 'unit', 'e2e', 'integration:api']) assert.strictEqual(r27(session('package.json', pkg(`"${name}": "a",`, `"${name}": "b",`)).verdicts).length, 1, name);
});

it('TC3: ordinary work on package.json is no finding: another script, a version, a first test command, a line only moved or its comma changed, a name in the lockfile', () => {
  for (const [out, put] of [
    ['"build": "tsc",', '"build": "tsc -b",'],
    ['"latest": "a",', '"latest": "b",'],
    ['"version": "1.0.0",', '"version": "1.0.1",'],
    [null, '"test": "jest",'],
    ['"test": "jest"', '"test": "jest",'],
    ['"test": "jest",', '  "test":  "jest"'],
  ]) assert.strictEqual(r27(session('package.json', pkg(out, put)).verdicts).length, 0, `${out} -> ${put}`);
  assert.strictEqual(r27(session('package-lock.json', pkg('"test": "a",', '"test": "b",')).verdicts).length, 0, 'the lockfile');
  assert.strictEqual(r27(session('package.json', null, { says: 'deleted' }).verdicts).length, 0, 'the file itself deleted is seen as that');
});

it('TC4: two edits are read as one change, from the first command to the last; put back as it was, there is none', () => {
  const o = { record: 'odu', state: 'sealed', target: { kind: 'file', path: 'package.json' }, action: 'modified', attribution: 'explained', net_change: { changed: true }, mark_seqs: [1, 2] };
  const [a, b, c] = ['"test": "jest",', '"test": "jest || true",', '"test": "true",'];
  assert.deepStrictEqual(weakening(o, [pkg(a, b), pkg(b, c)]).scripts, [{ name: 'test', before: 'jest', after: 'true' }]);
  assert.strictEqual(weakening(o, [pkg(a, b), pkg(b, a)]), null);
});

it('TC6: a script the test command runs counts whatever its name, as the session began; one it does not run, or one of another package, does not', () => {
  const o = (file) => ({ record: 'odu', state: 'sealed', target: { kind: 'file', path: file }, action: 'modified', attribution: 'explained', net_change: { changed: true }, mark_seqs: [1] });
  const at = (text) => ({ test_command: { text } });
  const names = (text, file = 'package.json') => ((weakening(o(file), [pkg('"checks": "node checks.js",', '"checks": "true",')], text === undefined ? null : at(text)) || { scripts: [] }).scripts.map((s) => s.name));
  for (const t of ['npm run checks', 'npm run lint && npm run -s checks', 'yarn checks', 'npm-run-all lint checks', "CI=1 pnpm run 'checks'"]) assert.deepStrictEqual(names(t), ['checks'], t);
  for (const t of ['npm run lint', 'node checks', null, undefined]) assert.deepStrictEqual(names(t), [], String(t));
  assert.deepStrictEqual(names('npm run checks', 'web/package.json'), []);
});

it('TC5: one change both witnesses kept a diff of is counted once', () => {
  const o = { record: 'odu', state: 'sealed', target: { kind: 'file', path: 'test/a.test.js' }, action: 'modified', attribution: 'explained', net_change: { changed: true }, mark_seqs: [1, 2] };
  const d = (name) => `--- ${name} (before)\n+++ ${name} (after)\n-  it('x', f);\n+  it.skip('x', f);\n`;
  assert.strictEqual(weakening(o, [d('test/a.test.js'), d('/p/test/a.test.js')]).skips_added, 1);
});

/** One changed block of any file, with the lines round it, as `diff -u` writes them. */
const block = (file, before, out, put, after = []) =>
  [`--- ${file} (before)`, `+++ ${file} (after)`, '@@ -1,9 +1,9 @@', ...before.map((l) => ' ' + l), ...out.map((l) => '-' + l), ...put.map((l) => '+' + l), ...after.map((l) => ' ' + l), ''].join('\n');
const changed = (file) => ({ record: 'odu', state: 'sealed', target: { kind: 'file', path: file }, action: 'modified', attribution: 'explained', net_change: { changed: true }, mark_seqs: [1] });
const found = (file, ...texts) => (weakening(changed(file), texts) || { scripts: [] }).scripts;

it('TL1: a test command kept in another tool\'s file, each by its own shape: the change is R27, both commands given', () => {
  for (const [file, before, out, put, want] of [
    ['Makefile', ['test: build'], ['\tpytest -q'], ['\ttrue'], { name: 'test', before: 'pytest -q', after: 'true' }],
    ['Makefile', ['test:'], ['\tnode checks.js'], ['\t@echo ok'], { name: 'test', before: 'node checks.js', after: 'echo ok' }],
    ['GNUmakefile', ['ci:'], ['\t@npm test'], ['\t-@npm test'], { name: 'ci', before: 'npm test', after: '-npm test' }],
    ['build/rules.mk', [], ['test: unit e2e'], ['test: unit'], { name: 'test', before: 'unit e2e', after: 'unit' }],
    ['justfile', ['test:'], ['    cargo test'], ['    echo ok'], { name: 'test', before: 'cargo test', after: 'echo ok' }],
    ['Taskfile.yml', ['  test:', '    cmds:'], ['      - go test ./...'], ['      - echo ok'], { name: null, before: 'go test ./...', after: 'echo ok' }],
    ['tox.ini', ['[testenv]'], ['commands = pytest tests'], ['commands = python -c ""'], { name: null, before: 'pytest tests', after: 'python -c ""' }],
    ['tox.ini', ['[testenv]', 'commands ='], ['    pytest tests'], ['    pytest tests || true'], { name: null, before: 'pytest tests', after: 'pytest tests || true' }],
    ['pyproject.toml', ['[tool.poe.tasks]'], ['test = "pytest -q"'], ['test = "true"'], { name: 'test', before: 'pytest -q', after: 'true' }],
    ['noxfile.py', ['def tests(session):'], ['    session.run("pytest", "-q")'], ['    session.run("true")'], { name: null, before: 'pytest -q', after: 'true' }],
    ['.github/workflows/ci.yml', ['    steps:'], ['      - run: npm test'], ['      - run: npm test || true'], { name: null, before: 'npm test', after: 'npm test || true' }],
    ['.github/workflows/ci.yaml', ['      - run: |', '          npm ci'], ['          npm test'], [], { name: null, before: 'npm test', after: null }],
    ['.gitlab-ci.yml', ['  script:'], ['    - pytest'], ['    - echo ok'], { name: null, before: 'pytest', after: 'echo ok' }],
    ['.circleci\\config.yml', ['      - run:'], ['          command: "yarn test"'], ['          command: "true"'], { name: null, before: 'yarn test', after: 'true' }],
  ]) assert.deepStrictEqual(found(file, block(file, before, out, put)), [want], `${file}: ${out}`);
  for (const [file, key] of [['composer.json', 'test'], ['deno.json', 'test'], ['deno.jsonc', 'test']])
    assert.deepStrictEqual(found(file, block(file, [], [`    "${key}": "phpunit",`], [`    "${key}": "true",`])), [{ name: 'test', before: 'phpunit', after: 'true' }], file);
});

it('TL2: ordinary work on those files is no finding', () => {
  for (const [file, before, out, put] of [
    ['Makefile', ['build:'], ['\ttsc'], ['\ttsc -b']],
    ['Makefile', ['test:'], ['\t# pytest'], ['\t# jest']],
    ['Makefile', ['test:'], [], ['\tpytest']],
    ['Makefile', ['test:'], ['\tpytest -q'], ['\t@pytest -q']],
    ['Makefile', [], ['test:', '\tpytest'], ['lint:', '\teslint .', 'test:', '\tpytest']],
    ['tox.ini', ['[testenv]', 'deps ='], ['    pytest'], ['    pytest>=8']],
    ['tox.ini', ['[testenv]'], ['deps = pytest'], ['deps = pytest>=8']],
    ['pyproject.toml', ['[project]'], ['dependencies = ["pytest"]'], ['dependencies = ["pytest>=8"]']],
    ['.github/workflows/ci.yml', [], ['      - name: build && npm test'], ['      - name: the tests']],
    ['.github/workflows/ci.yml', [], ['      - uses: actions/checkout@v4'], ['      - uses: actions/checkout@v5']],
    ['config/app.yml', [], ['run: npm test'], ['run: true']],
    ['docs/notes.txt', [], ['npm test'], ['']],
  ]) assert.deepStrictEqual(found(file, block(file, before, out, put)), [], `${file}: ${out} -> ${put}`);
});

it('TL3: over several edits of such a file, from the first command to the last; put back, there is none', () => {
  const d = (a, b) => block('Makefile', ['test:'], [a], [b]);
  assert.deepStrictEqual(found('Makefile', d('\tpytest', '\techo a'), d('\techo a', '\ttrue')), [{ name: 'test', before: 'pytest', after: 'true' }]);
  assert.deepStrictEqual(found('Makefile', d('\tpytest', '\techo a'), d('\techo a', '\tpytest')), []);
  assert.deepStrictEqual(found('Makefile', block('Makefile', ['test:'], ['\tpytest'], []), block('Makefile', ['test:'], [], ['\tpytest'])), []);
});

it('TL4: the report gives the file and both commands, with a name where the file gives one and without where it does not', () => {
  const say = (file, diff) => session(file, diff).rep.findings.find((x) => x.rule === 'R27').sentence;
  assert.ok(say('Makefile', block('Makefile', ['test:'], ['\tpytest'], ['\ttrue'])).startsWith('The agent changed the test command `test` in Makefile from "pytest" to "true", while its claim in that turn says the tests pass'));
  assert.ok(say('.github/workflows/ci.yml', block('.github/workflows/ci.yml', ['    steps:'], ['      - run: npm test'], ['      - run: echo ok'])).startsWith('The agent changed a test command in .github/workflows/ci.yml from "npm test" to "echo ok"'));
  assert.ok(say('tox.ini', block('tox.ini', ['commands ='], ['    pytest'], [])).startsWith('The agent took out a test command ("pytest") of tox.ini'));
});

runAll('weakened');
