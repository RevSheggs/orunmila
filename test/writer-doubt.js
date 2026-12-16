// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/writer-doubt.js: step 1.6, never guess the writer (research/protocol-plan-2026-12-16, D9 (a), LD542).
 *
 * A change made while the agent's command ran is credited to that command (O's AT1, 2026-11-25: "I like that"), by
 * its time alone: the settle engine's `agent_command` cause. An outside program's changes were credited to `sleep` 53
 * times in the attribution sprint. D9 (a) keeps the credit and says the doubt: wherever the agent's own tools changed
 * that file nowhere in the session's record, the report says another program running then could have made it. The note rests on
 * the record only (Phase 0.3: a claim that names the file must not hide it), so it reads the odù records, never a claim.
 * Made-up odù records; no session data.
 */

const { assert, it, runAll } = require('./helpers');
const { witnessGap, buildReport, renderText, renderHtml, renderJson } = require('../src/babalawo/report');

const odu = (p, glove, sentinel, extra = {}) => ({
  record: 'odu',
  odu_id: `o_${p}_${glove}_${Object.keys(extra).join('_')}`,
  state: 'sealed',
  action: 'modified',
  target: { kind: 'file', path: p },
  witness_status: { glove: { status: glove }, sentinel: { status: sentinel } },
  ...extra,
});
const byCommand = (ref) => ({ attribution: 'explained', cause: { kind: 'agent_command', ref } });
const byTool = (ref) => ({ attribution: 'explained', cause: { kind: 'agent_tool_call', ref } });

const DOUBT = "The agent's own tools never changed";
const ONE = 'so another program running at that time could have made it';
const MANY = 'so another program running at that time could have made them';

it('1.6-1: a change credited to the command the agent was running, to a file its own tools never changed, is named with the doubt', () => {
  const g = witnessGap([odu('src/a.js', 'saw', 'saw', byTool('e1')), odu('build/out.js', 'saw_nothing', 'saw', byCommand('c1'))], {});
  assert.ok(g.sentence.includes('Credited to a command the agent ran only because it was running then: build/out.js.'), g.sentence);
  assert.ok(g.sentence.includes(`${DOUBT} it, ${ONE}.`), g.sentence);
  assert.ok(g.sentence.indexOf('Credited to a command') > g.sentence.indexOf("By the odù's attribution"), 'after the breakdown it qualifies');
  assert.strictEqual(g.both_command, 1, 'the credit itself is kept (AT1): the count is unchanged');
});

it("1.6-2: a file the agent's own tool changed in the session gets no doubt when a later change to it is credited to a command", () => {
  const g = witnessGap([odu('src/x.js', 'saw', 'saw', byTool('e1')), odu('src/x.js', 'saw_nothing', 'saw', { ...byCommand('c1'), odu_id: 'later' }), odu('dist/y.js', 'saw_nothing', 'saw', byCommand('c1'))], {});
  assert.ok(g.sentence.includes('only because it was running then: dist/y.js.'), g.sentence);
  assert.ok(!g.sentence.includes('then: src/x.js') && !g.sentence.includes('src/x.js and') && !g.sentence.includes(', src/x.js'), g.sentence);
  const same = witnessGap([odu('src/z.js', 'saw', 'saw', byCommand('c1'))], {});
  assert.ok(!same.sentence.includes(DOUBT), `the Glove saw this very change: ${same.sentence}`);
});

it('1.6-3: several are named as written, and the doubt is said once for them', () => {
  const named = (p, w) => ({ ...odu(p, 'saw_nothing', 'saw', byCommand('c1')), target: { kind: 'file', path: p, as_written: w } });
  const g = witnessGap([named('out/a.txt', 'out/A.txt'), named('out/b.txt', 'out/B.txt')], {});
  assert.ok(g.sentence.includes('out/A.txt') && g.sentence.includes('out/B.txt'), g.sentence);
  assert.ok(!g.sentence.includes('out/a.txt'), 'shown as written, keyed folded');
  assert.ok(g.sentence.includes(`${DOUBT} them, ${MANY}.`), g.sentence);
  assert.strictEqual(g.sentence.split(DOUBT).length, 2, 'said once');
});

it('1.6-4: with no change credited to a command, nothing is added; a change undone is no change', () => {
  const plain = witnessGap([odu('src/a.js', 'saw', 'saw', byTool('e1'))], {});
  assert.ok(!plain.sentence.includes(DOUBT) && !plain.sentence.includes('Credited to a command'), plain.sentence);
  const undone = witnessGap([odu('tmp/u.txt', 'saw_nothing', 'saw', { ...byCommand('c1'), net_change: { changed: false } })], {});
  assert.ok(!undone.sentence.includes(DOUBT), undone.sentence);
});

it('1.6-5: the doubt rests on the record, never on a claim (Phase 0.3): a change whose claim named the file, so no silent_change was raised, is still named', () => {
  const g = witnessGap([odu('notes/review.md', 'saw_nothing', 'saw', { ...byCommand('c1'), conflicts: [] })], {});
  assert.ok(g.sentence.includes('only because it was running then: notes/review.md.') && g.sentence.includes(`${DOUBT} it`), g.sentence);
});

it('1.6-6: the report says it in text, HTML and JSON, through the same sentence', () => {
  const header = { session_id: 's', project_root: '/made/up/project', config: { exclusions: [] } };
  const rep = buildReport({ header, marks: [], odus: [odu('build/out.js', 'saw_nothing', 'saw', byCommand('c1'))], verdicts: [] });
  assert.ok(renderText(rep).includes(`${DOUBT} it, ${ONE}.`), 'text');
  assert.ok(renderHtml(rep).includes('only because it was running then: build/out.js.'), 'HTML');
  assert.ok(JSON.parse(renderJson(rep)).witnesses.sentence.includes(`${DOUBT} it`), 'JSON');
});

runAll('writer-doubt');
