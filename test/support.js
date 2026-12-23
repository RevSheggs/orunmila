// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/support.js — DOC6 (Phase 7; brief v4 lines 727-733): the support table, stated plainly, kept in one place
 * (src/capture/support.js), and an experimental adapter's session labelled experimental in its session report
 * (`orunmila report`). A throwaway ORUNMILA_HOME with hand-built events; nothing recorded is read.
 */

const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll } = require('./helpers');
const { spawnSync } = require('child_process');

const BIN = path.join(ROOT, 'bin', 'orunmila.js');

it('DOC6: every adapter has its support line, as the brief states it: Claude Code supported, Cursor experimental until test 49, Aider and Continue sentinel only, Codex, Gemini CLI and Antigravity simulated from their docs, generic sample data only', () => {
  const { SUPPORT, supportOf } = require('../src/capture/support');
  const { listAgents } = require('../src/capture/agents');
  assert.deepStrictEqual(listAgents().map((a) => a.id).sort(), Object.keys(SUPPORT).sort(), 'one line per adapter, no more');
  assert.strictEqual(supportOf('claude-code').status, 'supported');
  // CU2 (test 49, 2026-11-28): Cursor's row set from the result, its limits in its words.
  assert.strictEqual(supportOf('cursor').status, 'supported');
  for (const id of ['gemini-cli', 'codex', 'continue', 'antigravity', 'generic', 'aider']) assert.strictEqual(supportOf(id).status, 'experimental', id);
  for (const w of ['tested on real sessions', "Cursor's command-line agent", 'test 49', 'the Closeout Gate, whose block arrives as an automatic follow-up message', 'not yet run there']) assert.ok(supportOf('cursor').words.includes(w), `${w}: ${supportOf('cursor').words}`);
  assert.ok(/sentinel only/.test(supportOf('aider').words), supportOf('aider').words);
  // AD3: the three adapters rebuilt from their docs say what that proves and what it does not; generic stays sample data.
  for (const id of ['gemini-cli', 'codex']) assert.ok(/tested against a simulation built from its hook documentation \(read 2026-12-07\); not yet run on a real session/.test(supportOf(id).words), id);
  // S15 (1.2.2's grid sweep, G6): Antigravity's adapter was fixed from one user's real session (#38) and its docs read
  // again, so its words say so, and still that Orunmila's own tests have not run it on a real session.
  for (const w of ['(read 2026-12-16)', "fixed from one user's report of a real session on Windows 10 Pro (#38)", "Orunmila's own tests have not run it on a real session"]) assert.ok(supportOf('antigravity').words.includes(w), `${w}: ${supportOf('antigravity').words}`);
  assert.ok(/tested only with sample data; results may be wrong/.test(supportOf('generic').words));
  // AS4: Continue, like Aider, has no hooks Orunmila can use.
  assert.ok(/sentinel only/.test(supportOf('continue').words) && /watch-fs/.test(supportOf('continue').words), supportOf('continue').words);
  // DJ (1.3.0): what an agent never gives, or where its install reaches, is said where the agent's support is.
  for (const w of ['no closing message', 'no exit code', 'a claim is not read', 'a passing test is not proven', 'command-line tool']) assert.ok(supportOf('devin').words.includes(w), `${w}: ${supportOf('devin').words}`);
  assert.ok(supportOf('junie').words.includes('every project') && supportOf('junie').words.includes('orunmila uninstall --agent junie'), supportOf('junie').words);
  const start = fs.readFileSync(path.join(__dirname, '..', 'docs', 'START.md'), 'utf8').replace(/\s+/g, ' ');
  for (const w of ['Devin gives its hooks no closing message and no exit code', "Junie's install writes to your user file"]) assert.ok(start.includes(w), w);
  // DW: Windsurf is Devin Desktop since June 2026; its local agent runs the hooks the Devin adapter writes.
  assert.strictEqual(supportOf('windsurf').status, 'none');
  for (const w of ['Devin Desktop', 'devin', 'Cascade']) assert.ok(supportOf('windsurf').words.includes(w), supportOf('windsurf').words);
  assert.strictEqual(supportOf('constructor').words, 'no adapter exists');
  for (const w of ['Devin Desktop', 'Restricted Mode', 'read 2026-12-23']) assert.ok(supportOf('devin').words.includes(w), `${w}: ${supportOf('devin').words}`);
  assert.ok(supportOf('continue').words.includes('no longer maintained'), supportOf('continue').words);
  for (const f of ['README.md', 'docs/GUIDE.md', 'docs/START.md']) {
    const t = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    const row = (n) => t.split('\n').find((l) => l.startsWith(`| ${n} |`)) || '';
    assert.ok(row('Windsurf').includes('Devin Desktop') && row('Windsurf').includes('--agent devin') && row('Windsurf').includes('Cascade'), `${f}: ${row('Windsurf')}`);
    assert.ok(row('Aider, Continue').includes('no longer maintained'), `${f}: ${row('Aider, Continue')}`);
  }
});

function report(agent) {
  const home = tmpDir();
  try {
    const ev = (o) => JSON.stringify({ ts: '2026-11-28T09:00:00.000Z', session_id: 'sup1', turn_id: 't1', agent, ...o });
    fs.writeFileSync(path.join(home, 'events.jsonl'), [ev({ type: 'user_prompt', text: 'go' }), ev({ type: 'turn_claim', text: 'done' }), ev({ type: 'turn_end' })].join('\n') + '\n');
    return spawnSync(process.execPath, [BIN, 'report', '--session', 'sup1'], { encoding: 'utf8', cwd: home, env: { ...process.env, ORUNMILA_HOME: home, ORUNMILA_INTAKE_PORT: '0' } }).stdout;
  } finally {
    rmrf(home);
  }
}

it("DOC6 (line 733), CU2: an experimental adapter's session report says so, first (Codex); a Claude Code or Cursor session's does not", () => {
  const codex = report('codex');
  // AS1 (2026-12-07): the label is Codex, as its hooks page names it (learn.chatgpt.com/docs/hooks).
  assert.ok(codex.startsWith('Experimental adapter (Codex):'), codex);
  assert.ok(!report('claude-code').includes('Experimental adapter'));
  assert.ok(!report('cursor').includes('Experimental adapter'), 'Cursor passed test 49');
});

runAll('support');
