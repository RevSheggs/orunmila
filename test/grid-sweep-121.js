// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/grid-sweep-121.js — GS121: what the grid sweep of the 1.2.1 candidate (bfb9d00, 2026-12-16) found, each held
 * here. Eight cells read every shipped file, every other document, every command's help and every page; a cold check
 * read the release's own commits. The two code fixes have their tests beside their code (test/watch-proof.js WB1,
 * test/trail-marks.js); these hold the words. Made-up paths; no real session data.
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

// G5, G6, G7, G8: since 1.2.1 a stop over the socket needs this run's token and `intake stop --force` sends SIGTERM, so
// "a signal no one asked for through orunmila intake stop" was false for a user who ran --force.
it("GS121-1: a stop by a signal is named as one without this run's token, which intake stop --force sends; a stop over the socket names the token", () => {
  const { priorEnd } = require('../src/opon/intake/prior-end');
  const at = '2026-12-16T00:00:00.000Z';
  const signal = priorEnd({ lastStop: { signal: 'SIGTERM', at } });
  assert.ok(signal.includes('not by a stop with its token') && signal.includes('orunmila intake stop --force'), signal);
  assert.ok(!signal.includes('no one asked'), signal);
  const socket = priorEnd({ lastStop: { socket: true, at, held: 1 } });
  assert.ok(socket.includes("with the run's stop token"), socket);
  for (const rel of ['src/babalawo/report/index.js', 'src/verify/session.js', 'src/opon/intake/prior-end.js']) assert.ok(!read(rel).includes('which no one asked for'), rel);
  assert.ok(read('src/babalawo/report/index.js').includes('orunmila intake stop --force\\` sends SIGTERM'), 'the report names --force'); // a template: its backticks escaped
  assert.ok(read('src/opon/intake/router.js').includes("more stop requests without this run's token"), 'a wrong token is counted too');
});

// G8: R26's own words said the intake stopped; a refused stop is R26 too, and there the intake ran on.
it('GS121-2: R26 names a refused stop, where the intake ran on', () => {
  const { RULES } = require('../src/babalawo/rules');
  assert.ok(RULES.R26.says.includes("a stop without this run's token was refused"), RULES.R26.says);
});

// G4: the status help left out every check that makes it exit 1; the trailer's help said verify "proves" the record;
// the judge switch said a launch agent restarts the intake after an asked-for stop, which exits 0 and is not restarted.
it('GS121-3: status --help names when it exits 1; verify checks the record; an asked-for stop is not restarted by itself', () => {
  const home = tmpHome();
  try {
    const r = run('bin/orunmila.js', { args: ['status', '--help'], env: { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' }, cwd: home });
    const text = flat(r.stdout);
    assert.ok(text.includes('Exits 1 when a hook here records nothing'), text);
    for (const w of ['allowedHttpHookUrls', 'another Orunmila home', 'stopped reaching Orunmila', 'the spool']) assert.ok(text.includes(w), w);
  } finally {
    rmrf(home);
  }
  const bin = read('bin/orunmila.js');
  assert.ok(!bin.includes('orunmila verify proves the record'), 'verify proves');
  assert.ok(bin.includes('orunmila verify checks the record'), 'verify checks');
  assert.ok(!bin.includes('a launch agent starts it again by itself'), 'the judge switch');
});

// G5: the trail page's Glossary had no word for what 1.2.1 records, and said watcher rows prove the watch was on;
// PROVEN_ROUTE never said the intake does not watch a home, root, temporary or system folder.
it("GS121-4: the page's Glossary names 1.2.1's words and a row that held no folder; the route to a proven session names a project folder", () => {
  const page = read('src/render/trail-visual.js');
  for (const w of ["['Unverified sender',", "['Re-pinned',", "['Refused stop',", "['Hook note',", "['Watch budget',", "['Too broad to watch',"]) assert.ok(page.includes(w), w);
  assert.ok(page.includes('A row that says the watch held no folder'), 'watcher rows');
  const { PROVEN_ROUTE } = require('../src/render/html');
  assert.ok(PROVEN_ROUTE.includes('with the agent started in a project folder'), PROVEN_ROUTE);
});

// G8 (CLAUDE.md: a user's project is "a large user repo"): shipped source named one.
it('GS121-5: no shipped source file names a user project', () => {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = path.posix.join(d, e.name);
      if (e.isDirectory()) walk(rel);
      else files.push(rel);
    }
  };
  walk('src');
  walk('bin');
  const named = files.filter((f) => read(f).toLowerCase().includes('kalku'));
  assert.deepStrictEqual(named, [], `${files.length} files read`);
});

// G1, G2 (verified: `intake start` runs the version runtime/current names; npm i -g changes neither it nor the starter):
// 1.2.1's "What to do" restarted a 1.2.0 intake. And the words the cells and the cold check found.
it("GS121-6: 1.3.0's upgrade steps run install again, and its notes say what they did not run and where it is narrower", () => {
  const s = flat(changelogSection('1.3.0'));
  const at = s.indexOf('What to do**');
  assert.ok(at >= 0, 'no What to do');
  const todo = s.slice(at);
  assert.ok(todo.includes('run `orunmila install` again in each project'), todo.slice(0, 600));
  assert.ok(s.includes('on a pinned session'), 'not_loopback');
  assert.ok(s.includes('the command sender for every event the intake takes') && !s.includes('for all seven events'), 'every event');
  assert.ok(s.includes('ORUNMILA_LAWS_LOCK=0'), 'the laws lock exception');
  assert.ok(s.includes('when the live path is on'), 'the rescan');
  assert.ok(s.includes('Used on real sessions on macOS only'), 'OS');
  const guide = flat(read('docs/GUIDE.md'));
  for (const w of ['orunmila retention', 'ORUNMILA_RETENTION_DAYS', 'ORUNMILA_DISK_WARN_GB', "1.3.0's home checks, #13) arrives with the next `orunmila install`"]) assert.ok(guide.includes(w), w);
  const start = flat(read('docs/START.md'));
  for (const w of ['intake/keep/', 'intake/spool/']) assert.ok(start.includes(w), w);
  assert.ok(flat(read('SECURITY.md')).includes('takes the pin'), 'SECURITY: the re-pin');
  assert.ok(flat(read('SKILL.md')).includes('exits 1'), 'SKILL.md: status');
});

// The 1.2.1 final review (Fable, 2026-12-16): the words a fix left behind (S2 the help, S3 the spec, S4 the flood gap),
// one it made false (S7: a stop over the socket before 1.2.1 carried no token), lists that read as whole (S6, S8), a
// Fixed line wider than the code (S5), and N2, N4, N7.
it("GS121-7: the help, the spec and the Sentinel's flood gap say what 1.3.0 does; the notes say no more than was done", () => {
  const home = tmpHome();
  try {
    const env = { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' };
    const help = flat(run('bin/orunmila.js', { args: ['--help'], env, cwd: home }).stdout);
    assert.ok(!help.includes('no one asked for'), 'S2: the help');
    assert.ok(help.includes("then SIGTERM, which the record names as a stop by a signal, not one with this run's token"), 'S2: --force');
    const status = flat(run('bin/orunmila.js', { args: ['status', '--help'], env, cwd: home }).stdout);
    assert.ok(status.includes('a hook on an event this Claude Code version does not have, or the recorder on events it cannot record'), 'S6: ' + status);
  } finally {
    rmrf(home);
  }
  const bin = flat(read('bin/orunmila.js'));
  assert.ok(!bin.includes('no one asked for') && !bin.includes('Nothing sends to it yet'), 'S2: the comments');
  for (const rel of ['spec/mark.schema.json', 'spec/FIELDS.md']) assert.ok(!read(rel).includes('no one asked for'), 'S3: ' + rel);
  assert.ok(read('spec/mark.schema.json').includes("from 1.3.0 with the run's stop token"), 'S3: asked');
  assert.ok(read('src/opon/intake/sentinel.js').includes("the closeout's rescan reads the folder again only when the live path is on"), 'S4');
  const { priorEnd } = require('../src/opon/intake/prior-end');
  const socket = priorEnd({ lastStop: { socket: true, at: '2026-12-16T00:00:00.000Z', held: 1 } });
  assert.ok(socket.includes("from 1.3.0 with the run's stop token") && socket.includes('before 1.3.0 with no token'), 'S7: ' + socket);
  assert.ok(read('src/babalawo/report/index.js').includes('before 1.3.0 with no token'), 'S7: the report');
  const s = flat(changelogSection('1.3.0'));
  assert.ok(s.includes("macOS's managed preferences, and a cloud bundle"), 'S8');
  assert.ok(s.includes('a gap with a start and an end covers the write') && s.includes('Two cases still differ (not fixed)'), 'S5');
  assert.ok(s.includes('both read from the code, not run') && s.includes('launchd then starts the intake again (read from its settings, not run)'), 'N2');
  const { PROVEN_ROUTE } = require('../src/render/html');
  assert.ok(PROVEN_ROUTE.includes('the temporary folder itself'), 'N4: ' + PROVEN_ROUTE);
  assert.ok(!read('src/render/trailer.js').includes('What proves anything is'), 'N7');
  assert.ok(flat(read('SKILL.md')).includes('a hook on an event this Claude Code version does not have, or the recorder on events it cannot record'), 'S6: SKILL.md');
});

runAll('grid-sweep-121');
