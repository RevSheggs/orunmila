// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/agent-sim.js — every agent spec in test/agent-sim/specs/ played through the imitation environment
 * (test/agent-sim/sim.js, AD2). A spec passes when Orunmila installs where the agent reads, under events it documents,
 * answers each hook as its docs allow, and records the turn the agent's documented payloads describe. Each spec's
 * assumed facts are printed, so the output says what was imitated rather than documented.
 */

const { assert, fs, path, it, runAll } = require('./helpers');
const sim = require('./agent-sim/sim');

const SPECS = path.join(__dirname, 'agent-sim', 'specs');
const specs = fs.readdirSync(SPECS).filter((f) => f.endsWith('.js')).sort().map((f) => require(path.join(SPECS, f)));

for (const spec of specs) {
  it(`AD2 ${spec.adapter}: ${spec.product}, played from its documentation (${spec.docs.map((d) => d.read).join(', ')})`, () => {
    const r = sim.check(spec);
    if (spec.assumed.length) console.log(`      assumed for ${spec.adapter} (its docs are silent): ${spec.assumed.join('; ')}`);
    assert.deepStrictEqual(r.failures, [], `${spec.adapter}:\n  - ${r.failures.join('\n  - ')}`);
  });
}

it('AD2: the imitation fails an adapter whose hook sits under an event the agent does not document (a planted fault)', () => {
  const cursor = specs.find((s) => s.adapter === 'cursor');
  // The same agent, with docs that name its prompt event differently: Orunmila's hook on beforeSubmitPrompt never fires.
  const planted = { ...cursor, events: cursor.events.filter((e) => e !== 'beforeSubmitPrompt').concat(['beforePromptSubmit']), turn: { ...cursor.turn, prompt: 'beforePromptSubmit' } };
  const r = sim.check(planted);
  assert.ok(r.failures.some((f) => /does not document/.test(f)), r.failures.join('\n'));
  assert.ok(r.failures.some((f) => /no Orunmila hook on beforePromptSubmit/.test(f)), r.failures.join('\n'));
  // With no prompt hook, the turn end backfills the ask from the transcript, which this agent does not name: empty.
  assert.ok(r.failures.some((f) => /0 user prompts|the ask was recorded as ""/.test(f)), 'and so the ask is never recorded');
});

it('AD2: the imitation fails a hook that prints where the agent reads a decision (a planted fault)', () => {
  const cursor = specs.find((s) => s.adapter === 'cursor');
  const planted = { ...cursor, checkOutput: (event, status, stdout) => (event === 'afterAgentResponse' && stdout.trim() ? 'printed on afterAgentResponse' : null) };
  const r = sim.check(planted);
  assert.ok(r.failures.some((f) => /printed on afterAgentResponse/.test(f)), r.failures.join('\n'));
});

it('AD2: every spec names its docs, its events and its turn, and marks what it assumed', () => {
  assert.ok(specs.length >= 1);
  for (const s of specs) {
    assert.ok(s.docs.length && s.docs.every((d) => /^https:\/\//.test(d.url) && /^\d{4}-\d{2}-\d{2}$/.test(d.read)), `${s.adapter}: docs`);
    for (const ev of Object.values(s.turn)) if (ev) assert.ok(s.events.includes(ev), `${s.adapter}: ${ev} is one of its documented events`);
    assert.ok(Array.isArray(s.assumed), `${s.adapter}: assumed is a list`);
  }
});

runAll('agent-sim');
