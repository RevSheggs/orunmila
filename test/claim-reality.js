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
  for (const now of ["Every contact the agent's hooks or the disk watcher recorded", 'Claimed, but nothing in the record shows it.', 'against what <em>the record shows</em>']) assert.ok(html.includes(now), now);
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

// CR2b: the canon has two blocking laws (src/laws/packs/canon.json, severity "block"), and four places gave the reason
// for one. no-grep-as-basis blocks on its own measurement, its note in canon.json: 194 real sessions, a different
// corpus from the 111 sessions behind no-green-without-command; narrowed to targets written as a path, 12 firings
// became 1.
it('CR2b: every place that says why laws block names both blocking laws and the measurement behind each', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const flat = (s) => s.replace(/^\s*(?:\*|>)\s?/gm, '').replace(/\s+/g, ' ');
  const canon = JSON.parse(read('src/laws/packs/canon.json'));
  const blocking = canon.laws.filter((l) => l.severity === 'block').map((l) => l.id).sort();
  assert.deepStrictEqual(blocking, ['no-green-without-command', 'no-grep-as-basis']);
  const guide = flat(read('docs/GUIDE.md'));
  const from = guide.indexOf('### Why only two block');
  assert.ok(from >= 0, 'the GUIDE section');
  const section = guide.slice(from, guide.indexOf('### ', from + 4));
  for (const s of ['two laws block', 'no-green-without-command', 'no-grep-as-basis', '194 real sessions', '12 firings became 1']) assert.ok(section.includes(s), `GUIDE: ${s}`);
  assert.ok(!section.includes('only `no-green-without-command` is precise'), 'GUIDE still names one');
  const gate = flat(read('src/laws/gate.js'));
  assert.ok(!gate.includes('Only one law'), 'gate.js still says only one law');
  for (const s of ['pattern_read_only', '194 real sessions', '12 firings became 1', 'the warn laws advise']) assert.ok(gate.includes(s), `gate.js: ${s}`);
  const setup = flat(read('skills/closeout-gate-setup/SKILL.md'));
  assert.ok(!setup.includes('only `no-green-without-command` proved precise enough'), 'closeout-gate-setup still names one');
  assert.ok(setup.includes('two laws proved precise enough'), 'closeout-gate-setup names two');
  const custom = flat(read('skills/custom-laws/SKILL.md'));
  assert.ok(!custom.includes('only one evidence law proved precise enough'), 'custom-laws still names one');
  assert.ok(custom.includes('two laws proved precise enough to block on'), 'custom-laws names two');
});

// CR3: the intake's live path is read by switches.js livePathOn alone (ORUNMILA_OPON_LIVE where set, else the judge;
// F38, LD382). server.js still exported oponLive, which nothing in src/ or bin/ called and whose comment said the
// variable alone decides. And the session header's schema said the laws lock is off by default; it is on unless
// ORUNMILA_LAWS_LOCK=0 (switches.js lawsLockOn, R3-3). spec/ ships, and FIELDS.md is made from it (test/spec.js).
it('CR3: no second reader of the live path, and the header schema gives the laws lock its default', () => {
  const server = require('../src/opon/intake/server');
  assert.ok(!('oponLive' in server), 'server.js still exports oponLive');
  const { livePathOn } = require('../src/opon/intake/switches');
  assert.strictEqual(typeof livePathOn, 'function');
  const fs = require('fs');
  const path = require('path');
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'session-header.schema.json'), 'utf8'));
  const d = schema.properties.frozen.properties.law_packs.description;
  assert.ok(!d.includes('off by default'), d);
  assert.ok(d.includes('on unless ORUNMILA_LAWS_LOCK=0'), d);
});

// CR4 (PLAN.md; LD462): the umbrella term. A claim-reality gap is where what the agent claimed (or was asked) and what
// the record shows differ; it says what differs, never why. It is defined where a user meets the outcomes, and no text
// that ships says why a gap happened. Machine ids are not renamed; O's own lines (the README's tagline, "not that the
// agent lied") are queued for O, not changed here.
it('CR4a: the trail page, the dashboard, the help, the guide, START and both skills define a claim-reality gap', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const flat = (s) => s.replace(/^\s*(?:\*|>)\s?/gm, '').replace(/\s+/g, ' ');
  const html = page();
  assert.ok(html.includes('A difference between the two is a <em>claim-reality gap</em>: it says what differs, not why.'), 'the Glossary');
  assert.ok(html.includes('Where a claim and the record differ, that is a claim-reality gap: what differs, not why.'), 'Claim vs. record');
  assert.ok(flat(read('bin/dashboard.js')).includes('Where a claim and the record differ, that is a <em>claim-reality gap</em>'), 'the dashboard');
  const help = run('bin/orunmila.js', { args: ['--help'] });
  assert.strictEqual(help.status, 0);
  assert.ok(help.stdout.split('\n')[1].includes('a claim-reality gap is where what an agent claimed and what the record shows differ'), help.stdout.split('\n')[1]);
  // Each defines it, not only names it (CLR4-6 survived a presence check: the GUIDE names the gap again below it).
  const defines = { 'docs/GUIDE.md': 'is a kind of **claim-reality gap**: a place where what the agent claimed (or was asked) and what the record shows differ', 'docs/START.md': '| Claim-reality gap | A mismatch | Where what the agent claimed (or was asked) and what the record shows differ', 'SKILL.md': 'is a kind of claim-reality gap: where what the agent claimed (or was asked) and what the record shows differ', 'skills/orunmila/SKILL.md': 'is a kind of claim-reality gap: where what the agent claimed (or was asked) and what the record shows differ' };
  for (const [rel, s] of Object.entries(defines)) assert.ok(flat(read(rel)).includes(s), rel);
});

it('CR4b: no shipped text says why a gap happened: no lie, confabulation or hiding', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const flat = (s) => s.replace(/^\s*(?:\*|>)\s?/gm, '').replace(/\s+/g, ' ');
  const schema = JSON.parse(read('spec/session-verdict.schema.json'));
  const c = schema.properties.rules_refused.$comment;
  assert.ok(!c.includes('catch a lie') && c.includes('find a phantom claim'), c);
  assert.ok(!read('spec/FIELDS.md').includes('catch a lie'), 'FIELDS.md is made from the schema');
  const html = page();
  assert.ok(!html.includes('never told you about'), 'the Glossary still says the agent never told you');
  assert.ok(html.includes('no claim or request mentioned it. Often harmless'), 'the Glossary: undisclosed');
  for (const rel of ['docs/GUIDE.md', 'SKILL.md', 'skills/orunmila/SKILL.md']) assert.ok(!flat(read(rel)).includes('confabulation'), rel);
  const prov = read('src/reconcile/provenance.js');
  for (const w of ['intentional-looking', 'hallucination-looking', 'toward minimization', 'toward confabulation']) assert.ok(!prov.includes(w), `provenance.js: ${w}`);
});

// CR5 (the slice close-out's cold verify): CR4b read three of the five skill files, and four comments and the guide
// still said why a gap happened or claimed what the record cannot show. Every skill that ships is read here, listed
// from the folder, so a new skill is read too. O's own lines (the skills' trigger phrases, "not that the agent lied")
// are queued for O and not tested.
it('CR5: no skill, comment or guide line says why a gap happened, or that other tools do not check, or that the gate alone refuses', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const flat = (s) => s.replace(/^\s*(?:\*|>|\/\/)\s?/gm, '').replace(/\s+/g, ' ');
  const skills = ['SKILL.md', ...fs.readdirSync(path.join(root, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `skills/${d.name}/SKILL.md`)];
  assert.ok(skills.length >= 5, skills.join(', '));
  for (const rel of skills) {
    const t = flat(read(rel));
    for (const w of ['confabulation', 'rarely lie', 'ground truth', 'plenty of tools do that well', 'distinguishing job']) assert.ok(!t.includes(w), `${rel}: ${w}`);
  }
  const review = flat(read('skills/agent-review-workflow/SKILL.md'));
  assert.ok(review.includes('A dropped requirement need not show up as a false claim'), 'agent-review-workflow: silently_dropped');
  assert.ok(review.includes('a failed tool call, a missed hook event, lost context, a stale claim'), 'agent-review-workflow: the lower causes');
  assert.ok(flat(read('SKILL.md')).includes('against that record'), 'SKILL.md');
  const comments = { 'src/demo/seed.js': ['dishonest', 'honest, well-behaved'], 'src/reconcile/task-extractor.js': ['rarely lie'], 'src/babalawo/weakened.js': ['lie detector'], 'src/capture/claude-code/law-gate.js': ['only script in orunmila permitted to refuse'] };
  for (const [rel, ws] of Object.entries(comments)) for (const w of ws) assert.ok(!flat(read(rel)).includes(w), `${rel}: ${w}`);
  const guide = flat(read('docs/GUIDE.md'));
  for (const w of ['everything the agent touches', 'did it lie', "they don't check whether", 'the only path in the tool that can refuse anything']) assert.ok(!guide.includes(w), `GUIDE: ${w}`);
  for (const w of ['it stains **everything the record holds**', 'records *that* a file changed', 'Its laws live in `src/laws/`']) assert.ok(guide.includes(w), `GUIDE: ${w}`);
  assert.ok(!flat(read('src/laws/gate.js')).includes('which remains observe-only'), 'gate.js');
});

// CR6 (session be304949, 2026-12-09): the release's own record showed 231 of 298 commands run in scratch trees no
// witness watched, their writes seen only as commands. So the README's Glove, and the Stain Map's one-line description
// in bin/orunmila.js (shipped source; no command prints it today), say what the record holds, never everything the agent
// touched or every file it changed.
it("CR6: the README's Glove and the Stain Map's lens line say what the record holds: a file a command changes shows as that command", () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const flat = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\s+/g, ' ');
  const bin = flat('bin/orunmila.js');
  assert.ok(!bin.includes('Records everything the agent touched'), 'bin/orunmila.js: the Stain Map lens line');
  assert.ok(bin.includes("Records what the agent's hooks and the Sentinel saw"), 'bin/orunmila.js: the Stain Map lens line');
  const help = require('child_process').spawnSync(process.execPath, [path.join(root, 'bin', 'orunmila.js'), '--help'], { encoding: 'utf8' }).stdout;
  assert.ok(!help.includes('read what happened') && help.includes('The Stain Map — read what the record shows'), 'orunmila --help: the Stain Map heading');
  const readme = flat('README.md');
  assert.ok(!readme.includes('every file it read or changed'), "README: the Glove sees a script's writes as its command");
  assert.ok(readme.includes('each file its file tools read or changed') && readme.includes('a file a command changes shows as that command'), 'README: the Glove bullet');
  const shipped = ['SKILL.md', 'SECURITY.md', 'CONTRIBUTING.md', ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`), ...fs.readdirSync(path.join(root, 'skills'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `skills/${d.name}/SKILL.md`)];
  assert.ok(shipped.length >= 10, shipped.join(', '));
  for (const rel of shipped) {
    const text = flat(rel);
    for (const w of ['every file it read or changed', 'everything the agent touched', 'Records everything']) {
      const at = text.indexOf(w);
      assert.ok(at < 0, `${rel}: ${w}: "...${text.slice(Math.max(0, at - 120), at + w.length + 60)}..."`);
    }
  }
});

runAll('claim-reality');
