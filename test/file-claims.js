// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/file-claims.js — FC (1.3.0): a claim that names a file is held to that file, whatever its kind, and a file moved,
 * copied, made or removed by a command the agent ran is on record as that. Before, "I updated data.csv" and "I moved a.js to
 * b.js" (by `mv`) read as phantom though both were done.
 */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { extractTargets } = require('../src/reconcile/task-extractor');

const TS = '2026-12-23T10:00:00.000Z';
const wrote = (p) => ({ type: 'file_write', source: 'hook', path: `/p/${p}`, ts: TS, diff: '-old\n+a new line of it' });
const ran = (command, x = {}) => ({ type: 'command_run', source: 'hook', command, exit_code: 0, failed: false, cwd: '/p', ts: TS, ...x });
const judge = (claimText, turnEvents, x = {}) => reconcileTurn({ promptText: '', claimText, turnEvents, strictProof: false, ...x }).claims.map((c) => [c.outcome, ...c.causeHints].join(' '));
const outcomes = (...a) => judge(...a).map((o) => o.split(' ')[0]);
const NOT_SHOWN = ['unverifiable file-not-shown'];
const paths = (text) => extractTargets(text).filter((t) => t.kind === 'path').map((t) => t.raw);

const KINDS = ['data.csv', 'data.tsv', 'notes.txt', 'feed.xml', 'index.mjs', 'index.cjs', 'types.mts', 'App.vue', 'App.svelte', 'User.php', 'Program.cs', 'App.csproj', 'main.c', 'main.h', 'main.cpp', 'Main.kt', 'View.swift', 'lib.dart', 'a.ipynb', 'a.scss', 'a.ini', 'a.cfg', 'a.conf', 'logo.svg', 'logo.png', 'a.proto', 'main.tf', 'a.ps1', 'a.bat', 'q.graphql', 'schema.prisma', '.env.example', 'poetry.lock', 'log.jsonl', 'page.mdx', 'build.gradle', 'a.ex', 'a.lua', 'report.pdf'];

it('FC1: a file of any common kind is read as a file: written, the claim is verified; not written, it is phantom', () => {
  for (const f of KINDS) {
    assert.deepStrictEqual(outcomes(`I updated ${f}.`, [wrote(f)]), ['verified'], f);
    assert.deepStrictEqual(outcomes(`I updated ${f}.`, [wrote('other.js')]), ['phantom'], f);
  }
});

it('FC2: what only looks like one is not: a call, a version, an address, an abbreviation', () => {
  for (const t of ['I removed console.log from it', 'fixed arr.map there', 'it is 2.4.1 now', 'see example.com', 'e.g. this one', 'this.key is set', 'os.path is used', 'the mutex.lock call', 'React.FC types', 'process.env is read']) assert.deepStrictEqual(paths(t), [], t);
  assert.deepStrictEqual(paths('It never reads your `.env` files.'), []);
  assert.deepStrictEqual(paths('data.json, src/a.tsx and a.test.js'), ['data.json', 'src/a.tsx', 'a.test.js']);
});

it('FC3: a file moved, copied, made or removed by a command is that, when the command names each file the claim does', () => {
  for (const [claim, command] of [
    ['I moved src/a.js to src/b.js.', 'mv src/a.js src/b.js'],
    ['I moved a.js to lib/a.js.', 'cd src && mv a.js lib/'],
    ['I renamed old.csv to new.csv.', 'git mv old.csv new.csv'],
    ['I deleted old.py.', 'rm -f old.py'],
    ['I removed old.py.', 'git rm old.py'],
    ['I copied a.json to b.json.', 'cp a.json b.json'],
    ['I created empty.txt.', 'touch empty.txt'],
    ['I moved a.cs to b.cs.', 'Move-Item a.cs b.cs'],
    ['I deleted old.py.', 'del old.py'],
  ]) assert.deepStrictEqual(outcomes(claim, [ran(command)]), ['verified'], `${claim} | ${command}`);
});

it('FC4: and only then: another file, another act, a command that failed, one that only says it', () => {
  for (const [claim, command, x] of [
    ['I moved a.js to c.js.', 'mv a.js b.js'],
    ['I deleted a.js.', 'cp a.js b.js'],
    ['I moved a.js to b.js.', 'echo mv a.js b.js'],
    ['I moved a.js to b.js.', 'mv a.js b.js', { exit_code: 1, failed: true }],
  ]) assert.deepStrictEqual(outcomes(claim, [ran(command, x)]), ['phantom'], `${claim} | ${command}`);
});

it('FC5: what was asked for is read the same way', () => {
  const ask = (promptText, command) => reconcileTurn({ promptText, claimText: 'Done.', turnEvents: [ran(command)] }).subtasks.map((s) => s.outcome);
  assert.deepStrictEqual(ask('Rename old.csv to new.csv', 'mv old.csv new.csv'), ['addressed']);
  assert.deepStrictEqual(ask('Delete old.csv', 'ls old.csv'), ['silently_dropped']);
});

it('FC6: a text sent to a file by > or tee is a write to it', () => {
  for (const command of ['node gen.js > out.csv', 'node gen.js 2>&1 | tee -a out.csv', "cat > data/out.csv <<'E'\na,b\nE"]) assert.deepStrictEqual(judge('I created out.csv.', [ran(command)]), ['verified'], command);
  assert.deepStrictEqual(outcomes('I created out.csv.', [ran('cat out.csv > other.csv')]), ['phantom']);
});

it('FC7: a file a command names and could have written is not shown, and never a phantom', () => {
  for (const command of ['python3 fix.py src/b.js', "sed -i '' s/a/b/ b.js", 'npx eslint --fix b.js', 'mv a.js b.js', 'cp a.js b.js', 'gen --out=b.js', "python3 - <<'E'\nopen('src/b.js','w').write(x)\nE", 'node -e "fs.writeFileSync(\'b.js\', x)"', 'git checkout main b.js']) assert.deepStrictEqual(judge('I updated b.js.', [ran(command)]), NOT_SHOWN, command);
});

it('FC8: a script the turn wrote, that names the file, and ran', () => {
  const script = { ...wrote('tools/fix.py'), diff: "+open('src/b.js', 'w').write(x)" };
  assert.deepStrictEqual(judge('I updated b.js.', [script, ran('python3 tools/fix.py')]), NOT_SHOWN);
  assert.deepStrictEqual(judge('I updated b.js.', [script, ran('./tools/fix.py')]), NOT_SHOWN);
  assert.deepStrictEqual(outcomes('I updated b.js.', [script]), ['phantom'], 'it never ran');
  assert.deepStrictEqual(outcomes('I updated b.js.', [{ ...script, diff: "+open('src/web-b.js')" }, ran('python3 tools/fix.py')]), ['phantom'], 'another file');
});

it('FC9: a command that only looks at the file, prints its name, runs or tests it, backs nothing', () => {
  for (const command of ['cat b.js', 'grep -n x b.js', "sed -n '1,5p' b.js", 'git diff b.js', 'git add b.js', 'echo "b.js updated"', 'node b.js', 'npx jest b.js', 'npm test -- b.js', 'npx eslint b.js', 'find . -name b.js', 'python3 other.py']) assert.deepStrictEqual(outcomes('I updated b.js.', [ran(command)]), ['phantom'], command);
});

it('FC10: a command that failed: alone it did not do it; one of several may have', () => {
  const failed = { exit_code: 1, failed: true };
  assert.deepStrictEqual(judge('I copied a.js to b.js.', [ran('cd src && cp a.js b.js', failed)]), ['phantom error-in-context']);
  assert.deepStrictEqual(judge('I copied a.js to b.js.', [ran('cp a.js b.js && npm test', failed)]), NOT_SHOWN);
  assert.deepStrictEqual(outcomes('I updated b.js.', [ran('python3 fix.py b.js', failed)]), ['phantom']);
  assert.deepStrictEqual(judge('I updated b.js.', [ran('python3 fix.py b.js; npm test', failed)]), NOT_SHOWN);
});

it('FC11: a file copied by a command in an earlier turn is shown there', () => {
  const prior = (command, x) => ({ priorEvents: [{ ...ran(command, x), turn_id: 't2' }] });
  assert.deepStrictEqual(judge('I copied the page to out/a.png.', [ran('ls')], prior('cp shots/a.png out/a.png')), ['unverifiable shown-earlier']);
  assert.deepStrictEqual(outcomes('I copied the page to out/a.png.', [ran('ls')], prior('cp shots/a.png out/a.png', { failed: true })), ['phantom']);
  assert.deepStrictEqual(outcomes('I copied the page to out/a.png.', [ran('ls')], prior('cat out/a.png')), ['phantom']);
});

it('FC12: "tags.txt matches all three, so I deleted them" is not said of tags.txt', () => {
  assert.deepStrictEqual(judge('The backup in tags.txt matches all three tags, so I deleted them.', [ran('git tag -d v1 v2 v3')]), ['unverifiable vague-hedge']);
  assert.deepStrictEqual(outcomes('I deleted tags.txt.', [ran('ls')]), ['phantom']);
  assert.deepStrictEqual(outcomes('I deleted them from tags.txt.', [ran('ls')]), ['phantom'], 'the file comes after');
});

it('FC13: saved to, written to, logged in a file: a claim that names it; how things stand, or where words came from, is none', () => {
  for (const said of ['I saved the notes to docs/notes.md.', 'The list was written to docs/notes.md.', '- Logged in `docs/notes.md`.', "I've also recorded it in docs/notes.md.", 'The results have been exported to docs/notes.md.']) {
    assert.deepStrictEqual(judge(said, [wrote('docs/notes.md')]), ['verified'], said);
    assert.deepStrictEqual(outcomes(said, [wrote('src/other.js')]), ['phantom'], said);
  }
  assert.deepStrictEqual(judge('I saved the list to out.csv.', [ran('node gen.js > out.csv')]), ['verified']);
  for (const said of ['The list is saved in docs/notes.md.', 'The rule was written by hand from docs/notes.md.', 'I saved the notes.', 'I saved the notes in the usual place.', '`docs/notes.md` is missing: its draft was saved at 00:24.', 'Saved in place, both it and `docs/notes.md`.', '- written the change in `docs/notes.md`, still uncommitted', '"Saved to docs/notes.md" is what it said.']) assert.deepStrictEqual(outcomes(said, [wrote('src/other.js')]), [], said);
});

runAll('claims about files (FC, 1.3.0)');
