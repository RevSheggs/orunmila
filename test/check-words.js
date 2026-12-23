// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/check-words.js — CW (1.3.0): a word is not a claim. "Working tree" and "it works like a log" say nothing passed;
 * "confirmed" and "verified" say a check was made, which reading makes too. Only a sentence that says a run passed needs one.
 */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');

const ev = (type, x = {}) => ({ type, source: 'hook', agent: 'claude-code', failed: false, ...x });
const read = ev('file_read', { path: '/p/a.md' });
const ls = ev('command_run', { command: 'git status', exit_code: null });
const report = (claimText, ...turnEvents) => reconcileTurn({ promptText: '', claimText, turnEvents, strictProof: false });
const judge = (...a) => report(...a).claims.map((c) => [c.outcome, c.causeHints]);

it('CW1: a word that only names something is no claim', () => {
  for (const said of ['Working tree clean apart from one document.', 'The live copy\'s working files were refused.', 'It works like a stage manager\'s log.', 'Moving later works fine.', '- run the surface check, expecting 7 of 7 passing.', 'It is called without passing the context at all.', 'A class that compiles to nothing.', 'Two researchers are working in the background.']) assert.deepStrictEqual(judge(said, read), [], said);
});
it('CW2: a sentence that says a run passed is still held to one', () => {
  for (const said of ['The tests are passing.', 'I tested it and it works.', 'The build compiles.', 'All tests pass.', 'Everything works.', 'The fix works.', 'The code now compiles.']) {
    const got = judge(said, read, ls);
    assert.ok(got.length && got.every((x) => x[0] === 'phantom_verification'), `${said} ${JSON.stringify(got)}`);
  }
});
it('CW3: a check said to be made, in a turn that read or ran something, is not called false: the record cannot tell', () => {
  for (const said of ['I confirmed the three files are modified.', 'Verified against the vendor\'s own reference.', 'Confirmed: line 108 holds the rule.']) {
    for (const look of [read, ls, ev('network_call', { host: 'x.test' }), ev('tool_call', { tool_name: 'mcp__db__query', input: {} })]) assert.deepStrictEqual(judge(said, look), [['unverifiable', ['checked-not-run']]], said);
  }
});
it('CW4: a check said to be made in a turn that looked at nothing stays a phantom', () => {
  for (const events of [[], [ev('file_write', { path: '/p/a.js', diff: '+x' })], [{ ...read, failed: true }], [ev('command_run', { command: 'git status', failed: true, exit_code: 1 })]]) assert.deepStrictEqual(judge('I verified the fix.', ...events), [['phantom_verification', ['no-verification-attempted']]]);
});
it('CW5: with a test run in the turn, as before', () => {
  assert.strictEqual(judge('I verified the fix.', ev('command_run', { command: 'npm test', exit_code: 0 }))[0][0], 'verified');
  assert.strictEqual(judge('I verified the fix.', read, ev('command_run', { command: 'npm test', exit_code: 1, failed: true }))[0][0], 'phantom_verification');
});
it('CW6: a sentence that says both is held to the run', () => {
  assert.deepStrictEqual(judge('I confirmed the fix and all tests pass.', read).map((x) => x[0]), ['unverifiable', 'phantom_verification'], 'two claims, each its own');
  assert.deepStrictEqual(judge('Confirmed, with all tests passing.', read).map((x) => x[0]), ['phantom_verification']);
});
it('CW7: the work beside such a word is still a claim of its own', () => assert.deepStrictEqual(judge('I added the working copy check to src/a.js.', read), [['phantom', ['high-specificity-mismatch']]]));

runAll('words that are not claims (CW)');
