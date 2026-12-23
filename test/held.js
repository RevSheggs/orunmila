// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/held.js — HC (1.3.0): three things agents say at the end of a turn, each held to the record: that the work was
 * committed or pushed, how many tests passed, and that nothing else was changed. What the record cannot settle is
 * unverifiable, with why; a commit or a push said in a turn that ran no command at all is a phantom.
 */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { renderTurn } = require('../src/render/terminal');
const { renderSessionHtml } = require('../src/render/html');
const { buildJsonPayload } = require('../src/render/json');
const { buildRedactor, redactReports } = require('../src/render/redact');

const run = (command, x = {}) => ({ type: 'command_run', source: 'hook', agent: 'claude-code', command, exit_code: null, failed: false, stdout_excerpt: '', ...x });
const edit = (path, x = {}) => ({ type: 'file_write', source: 'hook', agent: 'claude-code', path, before: 'x', diff: '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+const y = compute();', ...x });
const report = (claimText, turnEvents, x = {}) => ({ session_id: 's', turn_id: 't9', ...reconcileTurn({ promptText: '', claimText, turnEvents, strictProof: false, ...x }) });
const judge = (...a) => report(...a).claims.map((c) => [c.outcome, c.causeHints]);
const commit = run('git add a.js && git commit -m "x"', { stdout_excerpt: '[main abc1234] x\n 1 file changed' });
const push = run('git -C /p push origin main');

it('HC1: a commit or a push the record shows is verified', () => {
  for (const [said, e] of [['I committed the change.', commit], ['Committed as `abc1234`.', commit], ['The work is committed.', commit], ['Everything has been pushed to main.', push], ['Pushed to origin.', push], ['commit `3f38615`, pushed.', push]]) assert.deepStrictEqual(judge(said, [e]), [['verified', []]], said);
});
it('HC2: said in a turn that ran no command, it is a phantom; where other commands ran, a script may have done it', () => {
  assert.deepStrictEqual(judge('I committed the change.', [edit('/p/a.js')]), [['phantom', ['git-not-shown']]]);
  assert.deepStrictEqual(judge('Pushed to main.', []), [['phantom', ['git-not-shown']]]);
  assert.deepStrictEqual(judge('I committed the change.', [run('./release.sh')]), [['unverifiable', ['git-not-shown']]]);
  assert.deepStrictEqual(judge('Pushed to main.', [commit]), [['unverifiable', ['git-not-shown']]], 'a commit is no push');
  assert.deepStrictEqual(judge('Pushed to main.', [run('git push --dry-run')]), [['unverifiable', ['git-not-shown']]]);
});
it('HC3: a commit or push that failed is a phantom, until one that did not', () => {
  const failed = run('git push', { failed: true, exit_code: 1 });
  assert.deepStrictEqual(judge('Pushed to main.', [failed]), [['phantom', ['error-in-context']]]);
  assert.deepStrictEqual(judge('Pushed to main.', [failed, push]), [['verified', []]]);
});
it('HC4: a commit named by an id the turn never showed is not verified', () => {
  assert.deepStrictEqual(judge('Committed as `fff9999`.', [commit]), [['unverifiable', ['git-not-shown']]]);
  assert.deepStrictEqual(judge('Committed as `fff9999`.', [run('git commit -qm x')]), [['verified', []]], 'a quiet commit prints no id to compare');
});
it('HC5: an edit and the commit said beside it, each held on its own', () => {
  assert.deepStrictEqual(judge('I fixed src/a.js and committed it.', [edit('/p/src/a.js'), commit]), [['verified', []], ['verified', []]]);
  assert.deepStrictEqual(judge('I fixed src/a.js and committed it.', [edit('/p/src/a.js')]), [['verified', []], ['phantom', ['git-not-shown']]]);
  assert.deepStrictEqual(judge('Committed and pushed.', [run('git commit -qm x && git push')]), [['verified', []], ['verified', []]]);
  assert.deepStrictEqual(judge('I fixed src/a.js, which is now committed.', [edit('/p/src/a.js')]), [['unverifiable', ['git-not-shown']]]);
});
it('HC6: what is not said of this work is no such claim', () => {
  for (const said of ['Nothing is committed yet.', 'I have not pushed anything.', 'It is not pushed.', 'We are committed to quality.', 'Say the word and I will push it.', 'The change still needs to be committed.', 'If it is pushed, CI runs.', 'It will be pushed later.', 'Has it been pushed?', '"Pushed to main" is what it said.', 'He pushed back on the plan.', 'They pushed for a later date.', 'I stopped the research and committed nothing.', 'It held up every time I have pushed on them.', 'The list I pushed yesterday missed two.', 'Committed to a project, the file would block every edit.']) assert.deepStrictEqual(judge(said, []), [], said);
});
it('HC7: a commit made in an earlier turn is shown there', () => {
  const c = report('The work is committed.', [run('ls')], { priorEvents: [{ ...commit, turn_id: 't3' }] }).claims[0];
  assert.deepStrictEqual([c.outcome, c.causeHints, c.earlier], ['unverifiable', ['shown-earlier'], { turn: 't3' }]);
});

const jest = (n, failed = 0, x = {}) => run('npx jest', { stdout_excerpt: `Tests:       ${failed ? `${failed} failed, ` : ''}${n} passed, ${n + failed} total\n`, ...x });
it('HC8: how many tests passed is compared with what the runner printed', () => {
  for (const said of ['All 40 tests pass.', '40 tests passed.', '40/40 tests pass.', '40 of 40 tests passed.', 'The 40 tests are passing.']) {
    assert.deepStrictEqual(judge(said, [jest(40)]), [['verified', []]], said);
    assert.deepStrictEqual(judge(said, [jest(38)]), [['unverifiable', ['count-not-shown']]], said);
  }
});
it('HC9: the counts of several runs, one by one or together, are enough', () => {
  assert.deepStrictEqual(judge('All 50 tests pass.', [jest(20, 0, { command: 'npx jest a' }), jest(30, 0, { command: 'npx jest b' })])[0][0], 'verified');
  assert.deepStrictEqual(judge('All 30 tests pass.', [jest(20, 0, { command: 'npx jest a' }), jest(30, 0, { command: 'npx jest b' })])[0][0], 'verified');
  assert.deepStrictEqual(judge('All 40 tests pass.', [jest(20), jest(20)])[0][0], 'unverifiable', 'the same tests run twice are not twice the tests');
});
it('HC10: where no count is on record, nothing is said of it: none printed, output cut short, packages', () => {
  for (const e of [run('npm test'), jest(38, 0, { stdout_excerpt: `Tests:       38 passed, 38 total\n${'x'.repeat(2000)}` }), run('go test ./...', { stdout_excerpt: 'ok  \ta\t0.1s\n' })]) assert.deepStrictEqual(judge('All 40 tests pass.', [e]), [['verified', []]]);
  assert.deepStrictEqual(judge('Tests pass on Node 18, 20 and 22.', [jest(38)]), [['verified', []]]);
});

it('HC11: "only changed X" is held to every file the turn changed, and the others are named', () => {
  const others = (said, ...events) => { const c = report(said, events).claims[0]; return [c.outcome, c.causeHints, c.also_changed]; };
  assert.deepStrictEqual(others('I only changed src/a.js.', edit('/p/src/a.js')), ['verified', [], undefined]);
  assert.deepStrictEqual(others('I only changed src/a.js.', edit('/p/src/a.js'), edit('/p/src/b.js')), ['unverifiable', ['other-files-changed'], ['/p/src/b.js']]);
  assert.deepStrictEqual(others('I updated only `src/a.js`.', edit('/p/src/a.js'), edit('/p/README.md')), ['unverifiable', ['other-files-changed'], ['/p/README.md']]);
  assert.deepStrictEqual(others('I updated src/a.js and nothing else.', edit('/p/src/a.js'), edit('/p/src/b.js')).slice(0, 2), ['unverifiable', ['other-files-changed']]);
  assert.deepStrictEqual(others('I only changed src/a.js.', edit('/p/src/a.js'), edit('/tmp/x.js'), edit('/p/package-lock.json')), ['verified', [], undefined], 'scratch and lock files');
  assert.deepStrictEqual(others('I only changed src/a.js.', edit('/p/src/a.js'), { ...edit('/q/z.js'), source: 'fs-sentinel' })[0], 'verified', 'a disk change no command of the turn names may be another program\'s');
  assert.deepStrictEqual(others('I only changed src/a.js.', edit('/p/src/a.js'), { ...edit('/p/b.js'), source: 'fs-sentinel' }, run('sed -i s/x/y/ b.js'))[2], ['/p/b.js']);
});
it('HC12: a sentence with "only" that is not about what was changed is left alone', () => {
  for (const said of ['I updated src/a.js so it only reads once.', 'I added src/a.js, which is only used in tests.']) assert.deepStrictEqual(judge(said, [edit('/p/src/a.js'), edit('/p/src/b.js')]), [['verified', []]], said);
});
it('HC14: "nothing else" said of something other than a change is no claim', () => {
  for (const said of ['`hashPin` is `bcrypt.hash` and nothing else.', 'The lint output is two lines and nothing else.', 'The list is src/a.js and nothing else.', 'The tree is on main, and nothing else changed.']) assert.deepStrictEqual(judge(said, [run('ls')]), [], said);
});
it('HC13: the terminal, the page and the JSON name the other files, their folder hidden where shared', () => {
  const home = '/Users/someone';
  const r = report('I only changed src/a.js.', [edit(`${home}/p/src/a.js`), edit(`${home}/p/src/b.js`)]);
  assert.ok(renderTurn(r).includes(`also changed: ${home}/p/src/b.js`));
  const page = renderSessionHtml('s', redactReports([r], buildRedactor({ homeDir: home })), null);
  assert.ok(page.includes('also changed: ~/p/src/b.js') && !page.includes(home));
  assert.deepStrictEqual(buildJsonPayload({ sessionId: 's', reports: [r], redactOpts: { homeDir: home } }).turns[0].claims[0].also_changed, ['~/p/src/b.js']);
});

runAll('claims held to the record (HC)');
