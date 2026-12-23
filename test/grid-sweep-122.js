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
  assert.ok(ag.includes("fixed from one user's report of a real session on Windows 10 Pro (#38)"), 'S15: ' + ag);
  assert.ok(ag.includes("Orunmila's own tests have not run it on a real session"), 'S15: ' + ag);
});

// G4, B5: the help said the dashboard is a page of the sessions recorded here; it lists the event log's sessions with a
// turn report. The report's help gave only the watch as a cause of Unproven; 1.2.2 adds the judge with no record.
it("GS122-2: the help says which sessions the dashboard lists, and the judge with no record as a cause of Unproven", () => {
  const home = tmpHome();
  try {
    const help = flat(run('bin/orunmila.js', { args: ['--help'], env: { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' }, cwd: home }).stdout);
    // N-4 (1.2.2's final review): pin moved; a card needs a claim or a turn not read, not any turn report.
    assert.ok(help.includes('a page of the sessions in the event log whose turn reports hold a claim, or a turn whose claims were not read'), 'the dashboard: ' + help.slice(0, 200));
    assert.ok(help.includes("The intake's session logs it does not list are counted on it"), 'the dashboard: the logs it leaves out');
    assert.ok(!help.includes('a page of the sessions recorded here'), 'the old dashboard line');
    assert.ok(help.includes('when the judge had no record of the session to judge'), 'report --verdicts'); // 1.3.0's wording (step 2.1)
    // The help said "2 of its 6 laws block" with eight laws in force: the count is read from the laws themselves.
    const { laws } = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/laws/packs/canon.json'), 'utf8'));
    assert.ok(help.includes(`${laws.filter((l) => l.severity === 'block').length} of its ${laws.length} laws block; the rest advise`), 'the laws, counted');
    assert.ok(help.includes('both the Glove and the Sentinel recorded, each finding naming what the Glove and the Sentinel saw, and Protocol, the intake\'s third witness, where it found something'), 'the witnesses, by name');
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
  // S-2 (1.2.2's final review): pin moved; "watched and saw no write" was false where the rows say the watch held nothing.
  assert.ok(guide.includes('`sentinel_active: true` with `sentinel_writes: 0` means the Sentinel was on and recorded no write in the session\'s turns'), 'GUIDE: sentinel_writes');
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
it("GS122-4: the notes say no more than 1.3.0 does, and 0.2.2's plan says it was not done", () => {
  const s = flat(changelogSection('1.3.0'));
  assert.ok(s.includes('A program install starts is not held back'), 'G6: --dry-run');
  assert.ok(s.includes('text, HTML and `--json`, and `orunmila json`'), 'F7');
  assert.ok(!s.includes("sessions recorded in Orunmila's home"), 'B5: the dashboard');
  assert.ok(s.includes('`skipped_no_law`') && s.includes('Claims not read'), 'G8, G5');
  // Fable's Phase 1 check (claim 5): two refusals step 1.8 made were said only in a commit message.
  assert.ok(s.includes('(`--agent=codex`), which 1.2.0 ignored') && s.includes('`--json` goes with `--dry-run` only'), 'the two refusals');
  assert.ok(flat(changelogSection('0.2.2')).includes('1.0.0 did not separate them'), 'G1: 0.2.2');
});

// Fable's final review of the 1.2.2 grid sweep (2026-12-17; LD550): the words its should-fixes and notes found.
it('GS122-5: the documents say no more than 1.3.0 does: Sentinel on with no write, what Orunmila writes, the records, the turns not read, and the notes a user meets', () => {
  const guide = flat(read('docs/GUIDE.md'));
  // S-2: on with no write is "watched and saw none", or rows that say the watch held no folder.
  assert.ok(guide.includes('it watched and saw none, or its rows say the watch held no folder for part or all of the session'), 'S-2');
  assert.ok(!guide.includes('means it watched and saw no write'), 'S-2: the old words');
  // S-4: every command that writes outside Orunmila's home, named.
  const sec = flat(read('SECURITY.md'));
  for (const w of ['`orunmila uninstall`', '`orunmila laws --init --project`', "the project's `.orunmila/laws.json`", '`orunmila feedback`', '`orunmila feedback-import`', '`orunmila trailer --append FILE`', '`orunmila intake agent install`']) assert.ok(sec.includes(w), 'S-4: ' + w);
  assert.ok(!sec.includes('It writes only to its own data dir'), 'S-4: the old words');
  // S-5: SCHEMA names the one record, the watch that held nothing, and laws --check --json's skip counts.
  const schema = flat(read('docs/SCHEMA.md'));
  assert.ok(schema.includes('Both are read from one record'), 'S-5: one record');
  assert.ok(schema.includes('or its rows say the watch held no folder'), 'S-5: held nothing');
  assert.ok(schema.includes('`skipped_no_law`') && schema.includes('`skipped_failed`'), 'S-5: laws --check --json');
  assert.ok(!schema.includes('the old meaning of `sentinel_active`, as a count'), 'S-5: the old words');
  // S-6, S-3, S-7, N-8: the notes say where a turn not read is never counted, and what else 1.2.2 changes.
  const notes = flat(changelogSection('1.3.0'));
  assert.ok(notes.includes("The judge's own verdict, with the judge on, comes from its own record"), 'S-6: the judge');
  assert.ok(notes.includes('`orunmila stats` names them in its turn counts'), 'S-6: stats');
  assert.ok(notes.includes('and so does its finding on the skip rate'), 'S-3');
  assert.ok(notes.includes('`orunmila trail --json` reads the same record with `--archive` as without'), 'S-7');
  assert.ok(notes.includes('A Claude Code install, except `--gate-only`, asks `claude --version`'), 'N-8: claude --version');
  assert.ok(notes.includes('or drops the intake\'s, neither is said'), 'S-1');
  // N-1: the skip words laws --check prints, each named in the guide.
  for (const w of ['"while capture was still writing"', '"with no law active"', '"where the gate failed"', '"with no confirmed text"', '"repeating the last claim"']) assert.ok(guide.includes(w), 'N-1: ' + w);
  // N-4: which sessions the dashboard shows a card for.
  assert.ok(notes.includes('whose turn reports hold a claim, or a turn whose claims were not read'), 'N-4: the notes');
  // N-5: the date Antigravity's docs were read.
  assert.ok(flat(read('README.md')).includes("Antigravity's read again 2026-12-16"), 'N-5');
  // N-6: a run the sandbox blocked is not a receipt.
  const skill = flat(read('skills/closeout-gate-setup/SKILL.md'));
  assert.ok(skill.includes("that did not fail and that no sandbox blocked"), 'N-6: the skill');
  assert.ok(guide.includes('It accepts any command in the turn that did not fail and that no sandbox blocked'), 'N-6: the guide');
  // N-7: install's exit 2 among the exit codes.
  assert.ok(guide.includes('`orunmila install` exits 2 when it refuses a flag'), 'N-7');
  // N-10: the odù target's id, text and turn are described.
  const target = require('../spec/odu.schema.json').properties.target.properties;
  for (const k of ['id', 'text', 'turn']) assert.ok(target[k] && target[k].description, 'N-10: target.' + k);
});

runAll('grid-sweep-122');
