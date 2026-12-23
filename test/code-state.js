// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/code-state.js — CS (1.3.0): a turn that changed code says whether a test ran after its last change, before it, or
 * not at all, from the record alone, whatever the message says. It is a line beside the claims, never a verdict.
 */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { renderTurn } = require('../src/render/terminal');
const { renderSessionHtml } = require('../src/render/html');
const { buildRedactor, redactReports } = require('../src/render/redact');
const { buildJsonPayload } = require('../src/render/json');

let clock = 0;
const at = () => new Date(Date.UTC(2026, 0, 1) + (clock += 1000)).toISOString();
const edit = (path, x = {}) => ({ ts: at(), type: 'file_write', source: 'hook', agent: 'claude-code', path, before: 'x', diff: '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+const y = compute();', ...x });
const disk = (path) => ({ ...edit(path), source: 'fs-sentinel', rel_path: path });
const run = (command, x = {}) => ({ ts: at(), type: 'command_run', source: 'hook', agent: 'claude-code', command, exit_code: null, failed: false, ...x });
const turn = (events, claimText = 'Done.', x = {}) => ({ session_id: 's', turn_id: 't1', ...reconcileTurn({ promptText: '', claimText, turnEvents: events, strictProof: false, ...x }) });
const state = (...events) => turn(events).code_state;

it('CS1. a test that passed after the last change', () => assert.deepStrictEqual(state(edit('/p/src/a.js'), run('npm test')), { state: 'tested_after', run: 'passed', files: 1 }));
it('CS2. code changed after the test that passed: the file is named', () => assert.deepStrictEqual(state(edit('/p/src/a.js'), run('npm test'), edit('/p/src/b.js')), { state: 'tested_before', run: 'passed', files: 2, since: '/p/src/b.js' }));
it('CS3. no test ran', () => assert.deepStrictEqual(state(edit('/p/src/a.js'), run('ls')), { state: 'not_tested', files: 1 }));
it('CS4. the test after the change failed, or its result is not known', () => {
  assert.strictEqual(state(edit('/p/a.py'), run('pytest', { exit_code: 1, failed: true })).run, 'failed');
  assert.strictEqual(state(edit('/p/a.py'), run('pytest | tail')).run, 'unknown');
  assert.strictEqual(state(edit('/p/a.py'), run('pytest'), run('pytest', { exit_code: 1, failed: true })).run, 'failed', 'the last one that settles it');
  assert.strictEqual(state(edit('/p/a.py'), run('pytest'), run('pytest | tail')).run, 'passed', 'one that settles nothing does not undo a pass');
});
it('CS5. a turn that changed no code has no line: documents, scratch files, a failed edit, no change', () => {
  assert.strictEqual(state(edit('/p/README.md'), run('npm test')), undefined);
  assert.strictEqual(state(edit('/tmp/x.js')), undefined);
  assert.strictEqual(state(edit('/p/a.js', { failed: true })), undefined);
  assert.strictEqual(state(run('npm test')), undefined);
});
it('CS6. a document changed after the test does not make it old', () => assert.strictEqual(state(edit('/p/a.js'), run('npm test'), edit('/p/CHANGELOG.md')).state, 'tested_after'));
it('CS7. a change only the Sentinel saw counts when a command of the turn names the file, and no other', () => {
  assert.deepStrictEqual(state(edit('/p/a.js'), run('npm test'), disk('/p/b.js'), run('sed -i s/x/y/ b.js')), { state: 'tested_before', run: 'passed', files: 2, since: '/p/b.js' });
  assert.deepStrictEqual(state(edit('/p/a.js'), run('npm test'), disk('/q/other.js')), { state: 'tested_after', run: 'passed', files: 1 });
});
it('CS8. the Sentinel\'s own copy of an edit, a moment later, is the same change', () => {
  const e = edit('/p/a.js');
  const later = (ms) => ({ ts: new Date(Date.parse(e.ts) + ms).toISOString() });
  assert.deepStrictEqual(state(e, run('node test/a.js', later(100)), { ...disk('/p/a.js'), ...later(150) }), { state: 'tested_after', run: 'passed', files: 1 });
});
it('CS9. a test left running tested the code as it was when it began', () => {
  const first = edit('/p/a.js');
  const launch = run('npm test', { background: true, call_id: 'c1' });
  const changed = edit('/p/a.js');
  const end = run('npm test', { background_end: true, call_id: 'c1', exit_code: 0 });
  assert.strictEqual(state(first, launch, changed, end).state, 'tested_before');
  assert.deepStrictEqual(state(edit('/p/a.js'), run('npm test', { background: true, call_id: 'c2' })), { state: 'tested_after', run: 'unknown', files: 1 });
});
it('CS10. nothing is said of a session whose tool calls were never recorded', () => assert.strictEqual(turn([edit('/p/a.js')], 'Done.', { evidenceDetached: true }).code_state, undefined));
it('CS11. it changes no verdict and no count', () => {
  const r = turn([edit('/p/src/a.js')], 'I updated src/a.js.');
  assert.strictEqual(r.claims[0].outcome, 'verified');
  assert.deepStrictEqual(Object.keys(r.summary), ['verified', 'partial', 'phantom', 'phantom_verification', 'unverifiable', 'silently_dropped', 'unverifiable_ask', 'undisclosed_changes', 'untracked_writes']);
});
it('CS12. the terminal, the page and the JSON say it, the file\'s folder hidden where a page is shared', () => {
  const home = '/Users/someone';
  const r = turn([edit(`${home}/p/a.js`), run('npm test'), edit(`${home}/p/b.js`)]);
  assert.ok(renderTurn(r).includes('Code changed after the last test run (it passed)'), renderTurn(r));
  const html = renderSessionHtml('s', redactReports([r], buildRedactor({ homeDir: home })), null);
  assert.ok(html.includes('Code changed after the last test run (it passed): ~/p/b.js'));
  assert.ok(!html.includes(home));
  const j = buildJsonPayload({ sessionId: 's', reports: [r], redactOpts: { homeDir: home } });
  assert.deepStrictEqual(j.turns[0].code_state, { state: 'tested_before', run: 'passed', files: 2, since: '~/p/b.js' });
});
it('CS13. a report written before 1.3.0 has no such line, and is shown as before', () => {
  const { code_state: _dropped, ...old } = turn([edit('/p/a.js')]);
  assert.ok(!renderTurn(old).includes('test'));
  assert.ok(!('code_state' in buildJsonPayload({ sessionId: 's', reports: [old] }).turns[0]));
});
it('CS14. a Windows path is read the same', () => assert.deepStrictEqual(state(edit('C:\\p\\src\\a.js'), run('npm test'), edit('C:\\p\\README.md')), { state: 'tested_after', run: 'passed', files: 1 }));

runAll('the state of changed code (CS)');
