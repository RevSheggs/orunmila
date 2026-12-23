// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/moved.js (MOV, 1.3.0; raised by Dechive Wiki): when the agent says it moved something, what left the
 * original is compared with what arrived, and what is missing is named. "I moved the file" is true and seven of eight
 * rows are gone: it is not verified.
 */

const { assert, it, runAll } = require('./helpers');
const { reconcileTurn } = require('../src/reconcile/matcher');
const { renderTurn } = require('../src/render/terminal');

const diff = (added, removed = []) => ['--- a', '+++ b', '@@ -1 +1 @@', ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join('\n');
const write = (path, added, removed) => ({ type: 'file_write', source: 'hook', path, before: '', diff: diff(added, removed) });
const seen = (path, change_kind, added, removed) => ({ type: 'file_write', source: 'fs-sentinel', path: `/p/${path}`, rel_path: path, change_kind, diff: diff(added, removed) });
const gone = (path, lines) => seen(path, 'delete', [], lines);
const doc = (n) => ['# Checklist', '', 'See [the guide](g.md).', '| Step | State |', '|---|---|', ...Array.from({ length: n }, (_, i) => `| step ${i + 1} | done |`)];
const report = (claimText, ...turnEvents) => reconcileTurn({ promptText: '', claimText, turnEvents, strictProof: false });
const judge = (...a) => report(...a).claims[0];
const lost = (c) => {
  assert.strictEqual(c.outcome, 'unverifiable', `${c.outcome} [${c.causeHints}]`);
  assert.deepStrictEqual(c.causeHints, ['content-missing']);
  return c.missing;
};
const kept = (c) => {
  assert.strictEqual(c.outcome, 'verified', `${c.outcome} [${c.causeHints}]`);
  assert.strictEqual(c.missing, undefined);
};

it('MOV1. one row of eight arrived: not verified, and the seven are counted', () => {
  assert.deepStrictEqual(lost(judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1)))), { from: 'docs/old.md', to: 'docs/new.md', lines: 7, rows: 7 });
});
it('MOV2. the whole file arrived: verified', () => kept(judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(8)))));
it('MOV3. a move by a command, seen by the Sentinel alone, is compared too', () => {
  const mv = { type: 'command_run', command: 'node import.js', exit_code: 0, failed: false };
  assert.strictEqual(lost(judge('I moved the file to docs/new.md.', mv, gone('docs/old.md', doc(8)), seen('docs/new.md', 'create', doc(1)))).rows, 7);
  kept(judge('I moved the file to docs/new.md.', mv, gone('docs/old.md', doc(8)), seen('docs/new.md', 'create', doc(8))));
});
it('MOV4. a line edited on the way is not a line lost', () => {
  const edited = doc(8).map((l) => l.replace('g.md', '../g.md'));
  kept(judge('I moved docs/old.md to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', edited)));
});
it('MOV5. a link lost with its line kept is named', () => {
  const plain = doc(2).map((l) => l.replace('[the guide](g.md)', 'the guide'));
  assert.deepStrictEqual(lost(judge('I moved docs/old.md to docs/new.md.', gone('docs/old.md', doc(2)), write('docs/new.md', plain))), { from: 'docs/old.md', to: 'docs/new.md', lines: 0, links: 1 });
});
it('MOV6. rows moved out of one file into another are compared the same way', () => {
  const rows = doc(8).slice(5);
  assert.strictEqual(lost(judge('I moved the rows from docs/a.md to docs/b.md.', write('docs/a.md', [], rows), write('docs/b.md', rows.slice(0, 1)))).lines, 7);
  kept(judge('I moved the rows from docs/a.md to docs/b.md.', write('docs/a.md', [], rows), write('docs/b.md', rows)));
});
it('MOV7. a cut the agent tells of is not a silent one', () => kept(judge('I moved docs/old.md to docs/new.md and trimmed the finished rows.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1)))));
it('MOV8. two files gone and neither named: nothing is compared, and it says so', () => {
  const c = judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), gone('docs/other.md', doc(9)), write('docs/new.md', doc(1)));
  kept(c);
  assert.deepStrictEqual(c.causeHints, ['original-not-compared']);
});
it('MOV9. a file of the same name, gone from another folder, is the original among several', () => {
  assert.strictEqual(lost(judge('I moved the file to docs/list.md.', gone('list.md', doc(8)), gone('other.md', ['x']), write('docs/list.md', doc(1)))).from, 'list.md');
});
it('MOV10. a claim that moves nothing is not compared', () => kept(judge('I updated docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1), ['x']))));
it('MOV11. the report names what is missing', () => {
  const out = renderTurn({ session_id: 's', turn_id: 't1', ...report('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1))) });
  assert.ok(out.includes('missing from docs/new.md: 7 lines of docs/old.md, 7 table rows among them'), out);
});
it('MOV12. an original whose text was not read is not compared', () => kept(judge('I moved the file to docs/new.md.', { ...gone('docs/old.md', []), text_unread: true, diff: 'docs/old.md: its text was never read.' }, write('docs/new.md', doc(1)))));
it('MOV13. a copy changed later in a way that was not read is not compared', () => {
  const c = judge('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), seen('docs/new.md', 'create', doc(1)), { ...seen('docs/new.md', 'modify', []), text_unread: true, diff: 'docs/new.md: it could not be read.' });
  assert.deepStrictEqual(c.causeHints, ['original-not-compared']);
});
it('MOV14. rows a command added after the agent\'s own write are in the copy', () => {
  const all = doc(8);
  const c = judge('I moved the file to docs/new.md.', gone('docs/old.md', all), write('docs/new.md', all.slice(0, 6)), { type: 'command_run', command: 'node rest.js', exit_code: 0, failed: false }, seen('docs/new.md', 'create', all.slice(0, 6)), seen('docs/new.md', 'modify', all.slice(6)));
  kept(c);
  assert.deepStrictEqual(c.causeHints, []);
});

const REPORT = () => ({ session_id: 's', turn_id: 't1', ...report('I moved the file to docs/new.md.', gone('docs/old.md', doc(8)), write('docs/new.md', doc(1))) });
it('MOV15. the page names it as the terminal does, and the JSON gives the counts', () => {
  const { renderSessionHtml } = require('../src/render/html');
  const { buildJsonPayload } = require('../src/render/json');
  const page = renderSessionHtml('s', [REPORT()], null);
  assert.ok(page.includes('missing from docs/new.md: 7 lines of docs/old.md, 7 table rows among them'), 'the page');
  const claim = buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [REPORT()] }).turns[0].claims[0];
  assert.deepStrictEqual([claim.cause_hint, claim.missing], ['content-missing', { from: 'docs/old.md', to: 'docs/new.md', lines: 7, rows: 7 }]);
  const plain = buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [{ session_id: 's', turn_id: 't1', ...report('I updated docs/new.md.', write('docs/new.md', doc(1))) }] }).turns[0].claims[0];
  assert.ok(!('missing' in plain), 'a claim with nothing missing has no such field');
});
it('MOV16. a page or a JSON made to be shared hides both files it names', () => {
  const { fs, path, tmpDir, rmrf } = require('./helpers');
  const { redactForRender } = require('../src/render/redact');
  const { buildJsonPayload } = require('../src/render/json');
  const root = tmpDir();
  try {
    fs.mkdirSync(path.join(root, '.orunmila'));
    fs.writeFileSync(path.join(root, '.orunmila', 'redact'), 'docs/\n');
    const [r] = redactForRender([REPORT()], null, { root }).reports;
    assert.deepStrictEqual([r.claims[0].missing.from, r.claims[0].missing.to, r.claims[0].missing.rows], ['[redacted]', '[redacted]', 7]);
    const { missing } = buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [REPORT()], redactOpts: { root } }).turns[0].claims[0];
    assert.deepStrictEqual([missing.from, missing.to], ['[redacted]', '[redacted]']);
  } finally {
    rmrf(root);
  }
});

runAll('moved content (MOV)');
