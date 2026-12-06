// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/prompts.js — src/opon/gate/prompts.js: a turn's prompts come only from
 * prompt marks the Glove delivered in that turn (open question 2, decided by
 * O 2026-11-16: brief v4 line 275; review/phase1-design.md section 2, tests
 * 75-77; NF38, NF54; Phase 1 slice B9b, pure part; LD68). Not wired. Marks and
 * payloads are built here; no real data.
 */

const { assert, it, runAll } = require('./helpers');
const { promptsOf } = require('../src/opon/gate/prompts');
const { translatePayload } = require('../src/opon/intake/adapters/claude-code');

let n = 0;
const mark = (turn, says, target, detail, source = 'hook') => ({ schema_version: 1, session_id: 's1', source, agent: 'claude-code', turn, sub_agent: null, observed_at: '2026-01-01T00:00:00.000Z', mono_ns: String(++n), cause_hint: null, target, says, detail });
const prompted = (turn, text, fromHuman = true) => mark(turn, 'prompted', { kind: 'turn', id: turn }, { prompt: text, from_human: fromHuman });
const turnEnd = (turn) => mark(turn, 'ended', { kind: 'turn', id: turn }, {});
const claimed = (turn) => mark(turn, 'claimed', { kind: 'claim' }, { text: 'done' }, 'agent_claim');

it('test 75: a continuation turn has no prompt of its own and never borrows the previous one', () => {
  const marks = [prompted('t1', 'fix the bug'), claimed('t1'), turnEnd('t1'), claimed('t2'), turnEnd('t2')];
  assert.deepStrictEqual(promptsOf(marks, 't2'), { prompts: [], continuation: true, refillsBudget: false });
  assert.deepStrictEqual(promptsOf(marks, 't1'), { prompts: [{ text: 'fix the bug', from_human: true }], continuation: false, refillsBudget: true });
});

it('test 76: a Stop whose prompt hook never fired writes no prompt mark', () => {
  const out = translatePayload({ hook_event_name: 'Stop', session_id: 's1' }, { turn: 't2', observedAt: '2026-01-01T00:00:00.000Z' });
  assert.ok(out.marks.length > 0, 'the Stop is translated');
  assert.deepStrictEqual(out.marks.filter((m) => m.mark.says === 'prompted'), []);
});

it("test 77: a prompt Claude Code wrote itself is listed, from_human false, and does not refill the block budget", () => {
  const marks = [prompted('t3', '<task-notification>done</task-notification>', false), turnEnd('t3')];
  assert.deepStrictEqual(promptsOf(marks, 't3'), { prompts: [{ text: '<task-notification>done</task-notification>', from_human: false }], continuation: false, refillsBudget: false });
});

it('H6: the intake marks a prompt from_human by the payload\'s source when it names one, by the opening tag otherwise', () => {
  const ctx = { turn: 't1', observedAt: '2026-01-01T00:00:00.000Z' };
  const fromHuman = (payload) => translatePayload({ hook_event_name: 'UserPromptSubmit', session_id: 's1', ...payload }, ctx).marks[0].mark.detail.from_human;
  for (const source of ['loop_wakeup', 'schedule_wakeup', 'system', 'poll_event']) {
    assert.strictEqual(fromHuman({ prompt: 'continue the work', source }), false, `${source} is not a person's message`);
  }
  assert.strictEqual(fromHuman({ prompt: '<task-notification>x</task-notification>', source: 'user' }), true, 'source user wins over the text');
  assert.strictEqual(fromHuman({ prompt: 'run it', source: 'sdk' }), true, 'source sdk counts');
  assert.strictEqual(fromHuman({ prompt: 'fix it' }), true, 'no source: plain text counts, as before');
  assert.strictEqual(fromHuman({ prompt: '<task-notification>x</task-notification>' }), false, 'no source: the tag rule, as before');
  assert.strictEqual(fromHuman({ prompt: '<agent-message from="a">x</agent-message>', source: 'a_kind_not_yet_known' }), false, 'an unknown source: the tag rule');
});

// S5c (H6, the 1.2.0 hook round): the intake's prompt mark records who the payload says sent the prompt, as the capture's
// user_prompt event does (`prompt_source`), so a value Orunmila does not know yet is seen in the record, not guessed.
it("S5c (H6): the intake's prompted mark carries prompt_source as the payload names it, an unknown value too; none when the payload names none", () => {
  const ctx = { turn: 't1', observedAt: '2026-01-01T00:00:00.000Z' };
  const detail = (payload) => translatePayload({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'go', ...payload }, ctx).marks[0].mark.detail;
  assert.deepStrictEqual(detail({ source: 'loop_wakeup' }), { prompt: 'go', from_human: false, prompt_source: 'loop_wakeup' });
  assert.deepStrictEqual(detail({ source: 'user' }), { prompt: 'go', from_human: true, prompt_source: 'user' });
  assert.deepStrictEqual(detail({ source: 'a_kind_not_yet_known' }), { prompt: 'go', from_human: true, prompt_source: 'a_kind_not_yet_known' });
  for (const source of [undefined, '', 7, null]) assert.deepStrictEqual(detail({ source }), { prompt: 'go', from_human: true }, String(source));
});

it('every prompt delivered in the turn is listed in order; one from a human refills the budget', () => {
  const marks = [prompted('t4', 'first'), prompted('t4', '<task-notification>x</task-notification>', false), prompted('t4', 'go all three')];
  const r = promptsOf(marks, 't4');
  assert.deepStrictEqual(r.prompts.map((p) => p.text), ['first', '<task-notification>x</task-notification>', 'go all three']);
  assert.strictEqual(r.refillsBudget, true);
});

it('only a Glove prompt mark about this turn counts: another source, another turn target, or no turn does not', () => {
  const marks = [
    { ...prompted('t5', 'from a claim'), source: 'agent_claim' },
    mark('t5', 'prompted', { kind: 'turn', id: 't4' }, { prompt: 'aimed at t4', from_human: true }),
    { ...prompted('t5', 'no turn'), turn: null },
  ];
  assert.deepStrictEqual(promptsOf(marks, 't5'), { prompts: [], continuation: true, refillsBudget: false });
});

runAll('prompts');
