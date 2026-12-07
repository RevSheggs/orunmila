// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/claim-reality.js — the claim-reality slice (CR2 onward; research/claim-reality-gap-slice/PLAN.md, session
 * 4fb58978). What Orunmila's own pages and messages say must be what its record can show: a page names what a witness
 * recorded, never "everything" or what "actually happened"; a message that names a switch names every way it turns on.
 * Made-up sessions and paths; no real session data.
 */

const { assert, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const { renderSessionHtml } = require('../src/render/html');
const { buildTrail } = require('../src/trail/index');

/** The trail page for a made-up one-turn session, with no odù log to read the witnesses from. */
function page() {
  const ev = [
    { session_id: 's', turn_id: 't1', type: 'user_prompt', ts: '2026-12-07T00:00:00.000Z', text: 'go', agent: 'claude-code' },
    { session_id: 's', turn_id: 't1', type: 'file_write', ts: '2026-12-07T00:00:01.000Z', path: '/p/a.js', agent: 'claude-code', tool_name: 'Write' },
  ];
  return renderSessionHtml('s', [], buildTrail('s', ev, () => []), { witnesses: null });
}

// CR2a (inventory-novelty.md and inventory-A: words that claim more than the record shows).
it('CR2a: the trail page says what the record shows, never "everything the agent touched" or what "actually" happened', () => {
  const html = page();
  for (const old of ['Everything the agent touched', 'nothing in the session actually did it', 'against what <em>actually happened</em>']) assert.ok(!html.includes(old), old);
  for (const now of ["Every contact the agent's hooks recorded", 'Claimed, but nothing in the record shows it.', 'against what <em>the record shows</em>']) assert.ok(html.includes(now), now);
});

// The odù log is written with ORUNMILA_OPON_LIVE=1, or, with it unset, when the judge is on (switches.js livePathOn);
// three messages named only the variable.
it('CR2a: the page and both feedback paths name the judge as a way the odù log is written', () => {
  assert.ok(page().includes('orunmila install --with-judge'), 'the page');
  const base = tmpDir();
  try {
    for (const flag of ['ORUNMILA_FEEDBACK_FROM_ODU', 'ORUNMILA_FEEDBACK_FROM_VERDICTS']) {
      const r = run('bin/orunmila.js', { args: ['json', '--session', 'ses_none'], env: { ORUNMILA_HOME: base, [flag]: '1' } });
      assert.strictEqual(r.status, 1, r.stdout + r.stderr);
      assert.ok(r.stderr.includes('orunmila install --with-judge') && r.stderr.includes('ORUNMILA_OPON_LIVE=1'), `${flag}: ${r.stderr}`);
    }
  } finally {
    rmrf(base);
  }
});

runAll('claim-reality');
