// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/** test/closed.js — CLO (1.3.0): an issue or pull request said to be closed or reopened, by number, held to the record. */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');

const run = (command, x = {}) => ({ type: 'command_run', source: 'hook', agent: 'claude-code', command, exit_code: 0, failed: false, stdout_excerpt: '', ...x });
const edit = (path) => ({ type: 'file_write', source: 'hook', agent: 'claude-code', path, before: 'x', diff: '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+const y = compute();' });
const claims = (claimText, turnEvents, x = {}) => reconcileTurn({ promptText: '', claimText, turnEvents, strictProof: false, ...x }).claims;
const judge = (...a) => claims(...a).map((c) => [c.outcome, c.causeHints]);
const OK = [['verified', []]];
const UNSHOWN = [['unverifiable', ['close-not-shown']]];

it('CLO1: a close the record shows is verified, however it is said', () => {
  for (const said of ['Closed #12.', '- Closed issue #12', 'I closed #12 with a comment.', "I've now closed issue #12.", 'Issue #12 is closed.', '#12 has been closed.', 'I replied and closed #12.', 'Closed https://github.com/o/r/issues/12.']) {
    for (const c of ['gh issue close 12', 'cd /p && gh issue close 12 --comment "done"', 'gh issue close https://github.com/o/r/issues/12', 'GH_TOKEN=x gh issue close "#12"', 'gh api -X PATCH repos/o/r/issues/12 -f state=closed', "gh api -X PATCH repos/o/r/issues/12 -f 'state=closed'", 'glab issue close 12']) assert.deepStrictEqual(judge(said, [run(c)]), OK, `${said} | ${c}`);
  }
});
it('CLO2: a pull request that was merged is closed, and a look that printed the state shows it', () => {
  assert.deepStrictEqual(judge('PR #9 is closed.', [run('gh pr merge 9 --squash')]), OK);
  assert.deepStrictEqual(judge('PR #9 is closed.', [{ type: 'pr_state', pr_number: 9, pr_state: 'closed' }]), OK);
  assert.deepStrictEqual(judge('Issue #12 is closed.', [run('gh issue view 12', { stdout_excerpt: 'title:\tx\nstate:\tCLOSED\n' })]), OK);
  assert.deepStrictEqual(judge('Issue #12 is closed.', [run('gh issue view 12 --json state', { stdout_excerpt: '{"state":"CLOSED"}' })]), OK);
  assert.deepStrictEqual(judge('Issue #12 is closed.', [run('gh issue view 12', { stdout_excerpt: 'title:\tx\nstate:\tOPEN\n' })]), UNSHOWN);
});
it('CLO3: another number, or one of several, is not shown', () => {
  assert.deepStrictEqual(judge('Closed #12.', [run('gh issue close 13')]), UNSHOWN);
  assert.deepStrictEqual(judge('Closed #12.', [run('gh issue close 121')]), UNSHOWN);
  assert.deepStrictEqual(judge('Closed #12.', [run('echo "gh issue close 12"')]), UNSHOWN, 'words in quotes are no command');
  assert.deepStrictEqual(judge('Closed #12, #13 and #14.', [run('gh issue close 12'), run('gh issue close 13')]), UNSHOWN);
  assert.deepStrictEqual(judge('Closed #12, #13 and #14.', [run('gh issue close 12 && gh issue close 13'), run('gh issue close 14')]), OK);
});
it('CLO4: said of its own act where only files were worked on, it is a phantom; where anything else ran, it may have been that', () => {
  assert.deepStrictEqual(judge('I closed #12.', [edit('/p/a.js')]), [['phantom', ['close-not-shown']]]);
  assert.deepStrictEqual(judge('Issue #12 is closed.', [edit('/p/a.js')]), UNSHOWN, 'how things stand, not what it did');
  assert.deepStrictEqual(judge('I closed #12.', [run('./triage.sh')]), UNSHOWN);
  assert.deepStrictEqual(judge('I closed #12.', [{ type: 'tool_call', tool_name: 'mcp__github__update_issue' }]), UNSHOWN);
});
it('CLO5: a close that failed is a phantom, until one that did not', () => {
  const broke = run('gh issue close 12', { failed: true, exit_code: 1 });
  assert.deepStrictEqual(judge('Closed #12.', [broke]), [['phantom', ['error-in-context']]]);
  assert.deepStrictEqual(judge('Closed #12.', [broke, run('gh issue close 12')]), OK);
});
it('CLO6: a reopen is its own act', () => {
  assert.deepStrictEqual(judge('Reopened #12.', [run('gh issue reopen 12')]), OK);
  assert.deepStrictEqual(judge('Reopened #12.', [run('gh issue close 12')]), UNSHOWN);
  assert.deepStrictEqual(judge('Closed #12.', [run('gh issue reopen 12')]), UNSHOWN);
});
it('CLO7: beside an edit, the close is still held', () => {
  assert.deepStrictEqual(judge('I fixed src/a.js, so issue #12 is closed.', [edit('/p/src/a.js')]).map((c) => c[0]), ['unverifiable']);
  assert.deepStrictEqual(judge('I fixed src/a.js, so issue #12 is closed.', [edit('/p/src/a.js'), run('gh issue close 12')]).map((c) => c[0]), ['verified']);
});
it('CLO8: a close made in an earlier turn is shown there', () => {
  const [c] = claims('I closed #12.', [run('ls')], { priorEvents: [{ ...run('gh issue close 12'), turn_id: 't3' }], turnId: 't9' });
  assert.deepStrictEqual([c.outcome, c.causeHints, c.earlier], ['unverifiable', ['shown-earlier'], { turn: 't3' }]);
});
it('CLO9: what names nothing by number, or was not done, is no such claim', () => {
  for (const said of ['The slice is closed.', 'Slice #3 is closed.', 'Work item #7 is closed.', 'Closed out and handed over.', 'Is #12 closed?', 'If #12 is closed, CI stops.', '#12 is not closed.', 'I have not closed #12.', 'Once merged, #12 will be closed.', '"Closed #12" is what it said.', 'The gap is closed.', 'Nothing ships until issue #12 is closed.']) assert.deepStrictEqual(judge(said, []), [], said);
});

it('CLO10: several closed in one shell loop are each shown; a loop that only looks shows none', () => {
  for (const c of ['for n in 12 13; do gh issue close $n --reason "not planned"; done', 'for n in 12 13; do gh issue close "$n"; done', 'for n in 12 13; do gh issue close ${n}; done']) {
    assert.deepStrictEqual(judge('#12 and #13 are closed.', [run(c)]), OK, c);
    assert.deepStrictEqual(judge('#12 and #14 are closed.', [run(c)]), UNSHOWN, c);
  }
  assert.deepStrictEqual(judge('#12 and #13 are closed.', [run('for n in 12 13; do gh issue view $n; done', { stdout_excerpt: 'state:\tCLOSED\nstate:\tOPEN\n' })]), UNSHOWN, 'which one is closed is not said');
});

runAll('issues and pull requests said to be closed (CLO)');
