// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/grid-sweep-122.js — GS122: what the grid sweep of the 1.2.2 candidate (cbd47fe, 2026-12-16) found, held here
 * where it is words. Eight cells read 181 items whole (every shipped file, every other document, every command's help,
 * every page). The code fixes have their tests beside their code (laws.js G8, report.js G8, unit.js G5, trail-json.js
 * G5, dashboard.js G4, lags-1-10.js LG6c and LG9b, install-dry-run.js 1.8 words, status-hooks.js 1.4g); these hold the
 * words. Three of them (GS122-1) were fixed before this file held them: scripts/mutation-gate.js (GZ) puts each old
 * wording back and watches this file fail. No real session data.
 */

const { assert, fs, path, ROOT, tmpHome, rmrf, run, it, runAll } = require('./helpers');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = (s) => s.replace(/^\s*(?:\*|>|\/\/)\s?/gm, '').replace(/\s+/g, ' ');

/** The CHANGELOG section under `## [<version>]`, up to the next `## [` heading. */
function changelogSection(version) {
  const lines = read('CHANGELOG.md').split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  assert.ok(start >= 0, `no ## [${version}] heading`);
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## ['));
  return lines.slice(start, end < 0 ? lines.length : end).join('\n');
}

// G4 (S7): install --intake said every session's record will be Incomplete with no law-gate checks; only the judge,
// off by default, reads a silent law gate so. G6 (S14): the intake's hook said the session was not recorded at all,
// where the Stain Map's hooks beside it may record it. G6 (S15): Antigravity's words said no real session, after #38.
it("GS122-1: install --intake's line names the judge, the intake's hook says only the intake is not recording, Antigravity's words name #38", () => {
  const bin = flat(read('bin/orunmila.js'));
  assert.ok(bin.includes("with no law-gate checks, and the judge on, every session\\'s record will be Incomplete (law gate silent)"), 'S7');
  const send = flat(read('src/capture/claude-code/intake-send.js'));
  assert.ok(send.includes('is not running, so the intake is not recording this session.'), 'S14');
  assert.ok(!send.includes('is not running, so this session is not being recorded.'), 'S14: the old words');
  const { SUPPORT } = require('../src/capture/support');
  const ag = SUPPORT.antigravity.words;
  assert.ok(ag.includes("fixed from one user's report of a real session on Windows 11 (#38)"), 'S15: ' + ag);
  assert.ok(ag.includes("Orunmila's own tests have not run it on a real session"), 'S15: ' + ag);
});

// G4, B5: the help said the dashboard is a page of the sessions recorded here; it lists the event log's sessions with a
// turn report. The report's help gave only the watch as a cause of Unproven; 1.2.2 adds the judge with no record.
it("GS122-2: the help says which sessions the dashboard lists, and the judge with no record as a cause of Unproven", () => {
  const home = tmpHome();
  try {
    const help = flat(run('bin/orunmila.js', { args: ['--help'], env: { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' }, cwd: home }).stdout);
    assert.ok(help.includes('a page of the sessions in the event log with a turn report'), 'the dashboard: ' + help.slice(0, 200));
    assert.ok(help.includes("The intake's session logs it does not list are counted on it"), 'the dashboard: the logs it leaves out');
    assert.ok(!help.includes('a page of the sessions recorded here'), 'the old dashboard line');
    assert.ok(help.includes('or the judge had no record of the session to judge'), 'report --verdicts');
  } finally {
    rmrf(home);
  }
});

// B4 (G2): START's sample report showed the words 1.2.2 removes. G1, G2, G3: the documents said what 1.2.2 no longer
// does, or less than it does.
it('GS122-3: the documents say what 1.2.2 does: the law gate line, the dashboard, Unproven, the blocked run, Aider', () => {
  const start = flat(read('docs/START.md'));
  assert.ok(start.includes('Law gate: no turn was checked, so no law judged this session.'), 'B4');
  assert.ok(!start.includes('skip rate 0%'), 'B4: the old line');
  assert.ok(!flat(read('README.md')).includes('lists every session at 127.0.0.1:3773'), 'README: the dashboard');
  const guide = flat(read('docs/GUIDE.md'));
  assert.ok(guide.includes('a session the intake alone recorded has none, so the page names how many such session logs it does not list'), 'GUIDE: the dashboard');
  assert.ok(guide.includes('with exit 2, and writes nothing'), 'GUIDE: install refuses a flag');
  assert.ok(guide.includes('`sentinel_active: true` with `sentinel_writes: 0` means it watched and saw no write'), 'GUIDE: sentinel_writes');
  assert.ok(flat(read('SECURITY.md')).includes('`orunmila install --dry-run` shows each one first and writes nothing'), 'SECURITY: install writes');
  for (const rel of ['SKILL.md', 'skills/orunmila/SKILL.md']) {
    const s = flat(read(rel));
    assert.ok(!s.includes('not yet a real session'), rel + ': Antigravity');
    assert.ok(s.includes('the judge had no record of'), rel + ': Unproven');
  }
  const arw = flat(read('skills/agent-review-workflow/SKILL.md'));
  assert.ok(!arw.includes('`orunmila verify` proves the record'), 'agent-review-workflow: verify');
  assert.ok(arw.includes('or the sandbox blocked them'), 'agent-review-workflow: unverifiable');
  for (const rel of ['docs/MEASURING_AGENT_CLAIMS.md', 'docs/GUIDE.md']) assert.ok(!flat(read(rel)).includes('10–20 points'), rel + ': Aider');
  assert.ok(!flat(read('bench-results/README.md')).includes('10–20pp'), 'bench-results: Aider');
  assert.ok(flat(read('spec/correlating.md')).includes('or whose judge judged no record of it'), 'correlating: Unproven');
  for (const rel of ['spec/odu.schema.json', 'spec/FIELDS.md']) assert.ok(read(rel).includes("or a run the agent's sandbox blocked"), rel + ': runs[].status');
  assert.ok(flat(read('CONTRIBUTING.md')).includes('which `orunmila dashboard` starts'), 'CONTRIBUTING');
  assert.ok(read('.github/PULL_REQUEST_TEMPLATE.md').includes('`npm run mutation:gate`'), 'the PR template');
});

// G6: the [Unreleased] notes said --dry-run never writes, wider than the code holds (a program install starts is not
// held back); Fable's F7: the N5 line named text and HTML only. G1: 0.2.2's "planned for the next major release".
it("GS122-4: the notes say no more than 1.2.2 does, and 0.2.2's plan says it was not done", () => {
  const s = flat(changelogSection('Unreleased'));
  assert.ok(s.includes('A program install starts is not held back'), 'G6: --dry-run');
  assert.ok(s.includes('text, HTML and `--json`, and `orunmila json`'), 'F7');
  assert.ok(!s.includes("sessions recorded in Orunmila's home"), 'B5: the dashboard');
  assert.ok(s.includes('`skipped_no_law`') && s.includes('Claims not read'), 'G8, G5');
  // Fable's Phase 1 check (claim 5): two refusals step 1.8 made were said only in a commit message.
  assert.ok(s.includes('(`--agent=codex`), which 1.2.1 ignored') && s.includes('`--json` goes with `--dry-run` only'), 'the two refusals');
  assert.ok(flat(changelogSection('0.2.2')).includes('1.0.0 did not separate them'), 'G1: 0.2.2');
});

runAll('grid-sweep-122');
