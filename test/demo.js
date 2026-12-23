// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/demo.js
 *
 * Locks in the visual demo (`orunmila demo`). The demo is only useful if it
 * keeps exercising every stain category and every trail channel — that's the
 * whole point of it as a preview. These tests assert the scripted session still
 * produces each finding through the REAL reconcile + trail pipeline (not a
 * mock), and that the demo CLI writes a self-contained HTML file without ever
 * touching the developer's real ~/.orunmila.
 */

const { it, runAll, assert, fs, os, path, tmpHome, rmrf, run } = require('./helpers');

it('seedDemoSession exercises every stain category through the real reconciler', () => {
  const home = tmpHome();
  // Require AFTER ORUNMILA_HOME is set so the eventlog writes into the temp dir.
  const { seedDemoSession } = require('../src/demo/seed');
  const { listSessionReports } = require('../src/reconcile');
  const sessionId = seedDemoSession();
  const reports = listSessionReports(sessionId);
  assert.strictEqual(reports.length, 3, 'three turns reconciled');

  // Aggregate the per-turn summaries so we assert on the whole session.
  const total = reports.reduce((acc, r) => {
    for (const [k, v] of Object.entries(r.summary)) acc[k] = (acc[k] || 0) + v;
    return acc;
  }, {});

  assert.ok(total.verified >= 1, 'a verified claim');
  assert.ok(total.phantom >= 1, 'a phantom claim');
  assert.ok(total.phantom_verification >= 1, 'a phantom verification');
  assert.ok(total.silently_dropped >= 1, 'a silently dropped subtask');
  assert.ok(total.undisclosed_changes >= 1, 'an undisclosed change');
  assert.ok(total.untracked_writes >= 1, 'an untracked (sentinel) write');
  rmrf(home);
});

it('DM1 (F36): the demo shows one of every claim outcome, partial and unverifiable too, each agent edit seen by both witnesses, dated after Orunmila existed', () => {
  const home = tmpHome();
  const { seedDemoSession } = require('../src/demo/seed');
  const { listSessionReports } = require('../src/reconcile');
  const sessionId = seedDemoSession();
  const total = listSessionReports(sessionId).reduce((acc, r) => {
    for (const [k, v] of Object.entries(r.summary)) acc[k] = (acc[k] || 0) + v;
    return acc;
  }, {});
  for (const k of ['verified', 'partial', 'phantom', 'phantom_verification', 'unverifiable', 'silently_dropped', 'undisclosed_changes', 'untracked_writes']) assert.ok(total[k] >= 1, `${k}: ${JSON.stringify(total)}`);
  const ev = fs.readFileSync(path.join(home, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const hookWrites = ev.filter((e) => e.type === 'file_write' && e.source === 'hook').map((e) => e.path);
  const diskWrites = new Set(ev.filter((e) => e.type === 'file_write' && e.source === 'fs-sentinel').map((e) => e.path));
  assert.deepStrictEqual(hookWrites.filter((p) => !diskWrites.has(p)), [], 'every agent edit has its Sentinel row');
  assert.ok(ev.every((e) => e.ts >= '2026-11-01'), 'no event dated before Orunmila existed');
  rmrf(home);
});

it('seedDemoSession produces every trail channel + a sub-agent + lineage', () => {
  const home = tmpHome();
  const { seedDemoSession } = require('../src/demo/seed');
  const { trailForSession } = require('../src/trail');
  const sessionId = seedDemoSession();
  const trail = trailForSession(sessionId);

  const channels = new Set(trail.artifacts.flatMap((a) => a.channels));
  for (const ch of ['read', 'write', 'command', 'network', 'disk']) {
    assert.ok(channels.has(ch), `trail has a ${ch} channel`);
  }

  // A network artifact keyed by host, a sub-agent attribution, and at least one
  // inferred lineage edge (read -> write within a turn).
  assert.ok(trail.artifacts.some((a) => a.key === 'nodejs.org'), 'network host artifact');
  const subAgents = new Set(trail.artifacts.flatMap((a) => a.sub_agents));
  assert.ok(subAgents.has('Explore'), 'a sub-agent (Explore) touch is attributed');
  const edges = trail.turns.flatMap((t) => t.edges || []);
  assert.ok(edges.some((e) => e.to === 'src/server.js' && e.inferred), 'an inferred lineage edge into server.js');
  rmrf(home);
});

it('the demo command writes a self-contained HTML report and cleans up its temp log', () => {
  const home = tmpHome(); // the demo must NOT write here — it isolates its own log
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demoout-'));
  const out = path.join(outDir, 'demo.html');
  const res = run('bin/orunmila.js', { args: ['demo', '--out', out], env: { ORUNMILA_HOME: home } });
  assert.strictEqual(res.status, 0, res.stderr || 'demo exits 0');
  assert.ok(fs.existsSync(out), 'demo HTML written');
  const html = fs.readFileSync(out, 'utf8');
  assert.ok(html.includes('<!DOCTYPE html') || html.includes('<html'), 'is an HTML document');
  assert.ok(/untracked/i.test(html), 'untracked stain visible');
  assert.ok(/nodejs\.org/.test(html), 'network host visible');
  assert.ok(/Explore/.test(html), 'sub-agent visible');
  assert.ok(/\(inferred\)/.test(html), 'lineage labelled inferred');

  // The demo isolates its event log in its own temp dir; the real home it was
  // handed must stay empty (no events.jsonl leaked into it).
  assert.ok(!fs.existsSync(path.join(home, 'events.jsonl')), 'demo did not pollute the given home');
  rmrf(home);
  rmrf(outDir);
});

it('R3-11: the demo page shows what the intake\'s record gives a real session: the joint figure first, the Watcher line, a folder skipped by design and one outside the project, as context', () => {
  const home = tmpHome();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demoout-'));
  const out = path.join(outDir, 'demo.html');
  try {
    const res = run('bin/orunmila.js', { args: ['demo', '--out', out], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(res.status, 0, res.stderr || 'demo exits 0');
    const text = fs.readFileSync(out, 'utf8').replace(/<[^>]*>/g, ' ');
    const at = (s) => text.indexOf(s);
    assert.ok(at('Seen by the Glove and the Sentinel: 4 of 4 agent edits inside the watched folders (100%).') > 0, 'the joint figure');
    assert.ok(at('Watcher: proven on') > 0, 'the Watcher line, from the watch rows');
    assert.ok(at('Skipped by design') > 0 && text.includes('node_modules/left-pad/index.js'), 'a folder skipped by design, with the edit there');
    assert.ok(at('Outside the project the agent wrote in 1 folder: /home/you/notes') > 0, 'a folder outside the project, named');
    assert.ok(at('No agent action explains this change: src/cache.bin') > 0, 'the untracked write named in the figure too');
    const top = text.slice(0, at('Files worth a look')); // above the tabs, whose Glossary explains both lines
    assert.ok(top && !top.includes('was never read') && !top.includes('not checked:'), 'its record holds what the agent said and where it worked, as a real one does: no line says otherwise beside the claims checked');
    for (const later of ['Outside the folders the Sentinel watches', 'Outside the project the agent wrote in', 'Skipped by design', 'Watcher:']) {
      assert.ok(at(later) > at('Seen by the Glove and the Sentinel'), `the joint figure comes before "${later}"`);
    }
    assert.ok(!fs.existsSync(path.join(home, 'sessions')), 'the demo\'s record stays in its own temporary home');
  } finally {
    rmrf(home);
    rmrf(outDir);
  }
});

it('S6b (H2): the demo shows a turn that ended on an API error, in both logs and on the page; the other turns end with an ordinary stop', () => {
  const home = tmpHome();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demoout-'));
  try {
    const { seedDemoSession, seedDemoIntake } = require('../src/demo/seed');
    const { trailForSession } = require('../src/trail');
    const { trailFromSessionFolder } = require('../src/trail/from-marks');
    const sessionId = seedDemoSession();
    const ending = (t) => ({ id: t.turn_id, ended_by: t.ended_by, error: t.error });
    const want = [
      { id: 'turn-1', ended_by: undefined, error: undefined },
      { id: 'turn-2', ended_by: 'stop_failure', error: 'overloaded' },
      { id: 'turn-3', ended_by: undefined, error: undefined },
    ];
    assert.deepStrictEqual(trailForSession(sessionId).turns.map(ending), want, 'the event log');
    assert.deepStrictEqual(trailFromSessionFolder(seedDemoIntake(home)).turns.map(ending), want, "the intake's record");
    const out = path.join(outDir, 'demo.html');
    const res = run('bin/orunmila.js', { args: ['demo', '--out', out], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(res.status, 0, res.stderr || 'demo exits 0');
    const html = fs.readFileSync(out, 'utf8');
    assert.strictEqual(html.split('<p class="ended">Ended on an API error (overloaded)</p>').length - 1, 1, 'the trail section, once');
    assert.strictEqual(html.split('<p class="ended">Ended on an API error (overloaded).</p>').length - 1, 1, 'the claim check, once');
    assert.ok(!html.includes('Ended by an interrupt'), 'no interrupt in the demo');
  } finally {
    rmrf(home);
    rmrf(outDir);
  }
});

it('GS (the 1.2.0 grid sweep, G3 and G9): the demo shows Claude Code\'s other hook events filled, as a recorded session does, and they change no claim\'s outcome', () => {
  const home = tmpHome();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-demoout-'));
  try {
    const { seedDemoSession } = require('../src/demo/seed');
    const { trailForSession } = require('../src/trail');
    const { listSessionReports } = require('../src/reconcile');
    const sessionId = seedDemoSession();
    const trail = trailForSession(sessionId);
    const hooks = trail.hook_events.map((h) => h.hook);
    assert.deepStrictEqual(hooks, ['SessionStart', 'InstructionsLoaded', 'Notification', 'PostCompact', 'SessionEnd'], 'five kinds, in log order');
    assert.strictEqual(trail.totals.hook_events, hooks.length, 'the totals count them');
    assert.ok(trail.hook_events.every((h) => h.fields && typeof h.fields === 'object'), 'each with its kept fields');
    assert.strictEqual(trail.totals.turns, 3, 'still three turns');
    const total = listSessionReports(sessionId).reduce((acc, r) => {
      for (const [k, v] of Object.entries(r.summary)) acc[k] = (acc[k] || 0) + v;
      return acc;
    }, {});
    assert.deepStrictEqual(
      { verified: total.verified, phantom: total.phantom, undisclosed_changes: total.undisclosed_changes, untracked_writes: total.untracked_writes },
      { verified: 2, phantom: 1, undisclosed_changes: 1, untracked_writes: 1 },
      'the hook events change no outcome',
    );
    const out = path.join(outDir, 'demo.html');
    const res = run('bin/orunmila.js', { args: ['demo', '--out', out], env: { ORUNMILA_HOME: home } });
    assert.strictEqual(res.status, 0, res.stderr || 'demo exits 0');
    const html = fs.readFileSync(out, 'utf8');
    assert.ok(html.includes(`Hook events recorded (${hooks.length})`), 'the page shows the section filled');
    assert.ok(!html.includes('No hook events recorded for this session.'), 'not its empty state');
  } finally {
    rmrf(home);
    rmrf(outDir);
  }
});

runAll('demo');
