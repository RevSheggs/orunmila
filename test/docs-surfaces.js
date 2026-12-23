// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/docs-surfaces.js — DOC3 (LD340; CLAUDE.md close-out items 5 and 6: every surface brought up to date at each
 * phase's end). The skill a user's agent reads first (SKILL.md) names what Orunmila does now: the three lenses and how
 * each is installed, the session report, the trailer, the claims block, `orunmila update`, what an install leaves in
 * Orunmila's home, and the trail page's 3D Map; and no longer says the lenses are two. A lag guard, not a review: the
 * close-out still reads each surface whole.
 */

const { assert, fs, path, ROOT, it, runAll } = require('./helpers');

it('DOC3 (LD340): SKILL.md names every lens, command and page a user can reach now', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
  const want = ['The Babaláwo', 'install --with-judge', 'report --verdicts', 'orunmila trailer', 'orunmila-claims', 'ORUNMILA_CLAIMS_BLOCK', 'orunmila update', '~/.orunmila/bin/orunmila-start.js', '3D Map'];
  assert.deepStrictEqual(want.filter((w) => !skill.includes(w)), []);
  assert.ok(!skill.includes('It has two lenses'), 'three lenses now');
});

it("DOC4 (LD348): the help names every intake subcommand the intake's own usage lists, and says report --verdicts replaces html", () => {
  const { spawnSync } = require('child_process');
  const cli = path.join(ROOT, 'bin', 'orunmila.js');
  const help = spawnSync(process.execPath, [cli], { encoding: 'utf8' }).stdout;
  const usage = spawnSync(process.execPath, [cli, 'intake'], { encoding: 'utf8' });
  const subs = (usage.stdout + usage.stderr).split('orunmila intake ')[1].trim().split('|');
  assert.ok(subs.length >= 6, subs.join(' '));
  const intakeLines = help.split('\n').filter((l) => l.trim().startsWith('orunmila intake '));
  const named = new Set(intakeLines.flatMap((l) => l.trim().split(/\s+/)[2].split('|')));
  assert.deepStrictEqual(subs.filter((s) => !named.has(s)), []);
  const html = help.split('\n').find((l) => l.trim().startsWith('orunmila html '));
  assert.ok(html && html.includes('report --verdicts'), html);
});

it('DOC4 (LD348): the README no longer says hooks name the package path, and SECURITY.md names the intake on Windows', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.ok(!readme.includes('node "<path to the installed package>/src/capture/claude-code/<hook>.js"'), 'hooks run the starter since PM2b');
  const sec = fs.readFileSync(path.join(ROOT, 'SECURITY.md'), 'utf8');
  assert.ok(sec.includes('named pipe') && sec.includes('intake/address'), 'the Windows pipe and its address file');
});

// DOC5 (the in-house dev, LD344 §1.2: "The README is too much at once. No clear way in for a contributor; it reads as
// written for agents"): the README is a short way in, the whole reference is docs/GUIDE.md, and CONTRIBUTING.md
// carries a map of the system.
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
/** Every inline markdown link target in a file, with the file it is relative to. */
function linksOf(f) {
  const t = read(f);
  const out = [];
  let i = 0;
  while ((i = t.indexOf('](', i)) >= 0) {
    const j = t.indexOf(')', i + 2);
    if (j < 0) break;
    out.push(t.slice(i + 2, j).split(' ')[0]);
    i = j;
  }
  return out;
}

it('DOC5 (LD358): the README is a short way in: under 260 lines, a "Start here" table, and the guide one link away', () => {
  const readme = read('README.md');
  const lines = readme.split('\n').length;
  assert.ok(lines < 260, `the README is ${lines} lines`);
  assert.ok(readme.includes('## Start here'), 'a way in, first');
  assert.ok(readme.includes('](docs/GUIDE.md)'), 'the guide is linked');
  // LAG5 (1.2.0): by its address on GitHub, since the package does not ship CONTRIBUTING.md (a relative link is dead on npm)
  assert.ok(readme.includes('](https://github.com/RevSheggs/orunmila/blob/main/CONTRIBUTING.md)'), 'and the contributor guide');
});

it('DOC5 (LD358): the README names three lenses, as the help and SKILL.md do, never two', () => {
  const readme = read('README.md');
  assert.ok(!readme.includes('The two lenses') && !readme.includes('two different jobs'), 'two lenses is stale');
  for (const lens of ['The Stain Map', 'The Closeout Gate', 'The Babaláwo']) assert.ok(readme.includes(lens), lens);
});

it('DOC5 (LD358): every table row the README shows is the guide\'s too, word for word, so the two cannot drift', () => {
  const guide = read('docs/GUIDE.md');
  // Every table row, by the section it sits in; the "Start here" table points elsewhere, so it is the README's own.
  let section = '';
  const rows = [];
  for (const l of read('README.md').split('\n')) {
    if (l.startsWith('## ')) section = l;
    else if (l.startsWith('| ') && section !== '## Start here') rows.push(l);
  }
  assert.ok(rows.length >= 10, `${rows.length} rows`);
  assert.deepStrictEqual(rows.filter((r) => !guide.includes(r)), []);
});

it('DOC5 (LD358): every relative link in the README, the guide and CONTRIBUTING.md reaches a file that exists', () => {
  const bad = [];
  for (const f of ['README.md', 'docs/GUIDE.md', 'CONTRIBUTING.md']) {
    for (const target of linksOf(f)) {
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const file = path.join(ROOT, path.dirname(f), decodeURI(target.split('#')[0]));
      if (!fs.existsSync(file)) bad.push(`${f} -> ${target}`);
    }
  }
  assert.deepStrictEqual(bad, []);
});

/** GitHub's anchor for each heading of a markdown file: lower case, punctuation dropped, spaces to hyphens, a repeat
 * numbered -1, -2 (as github-slugger does). Headings inside fenced code are not headings. */
function anchorsOf(file) {
  const out = new Set();
  const seen = new Map();
  let fenced = false;
  for (const l of read(file).split('\n')) {
    if (l.startsWith('```')) fenced = !fenced;
    if (fenced || !/^#{1,6} /.test(l)) continue;
    const base = l.replace(/^#+ /, '').trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

it("SW5 (the close-out's sweep, 2026-11-29): every link's #anchor in the README, START, the guide, CONTRIBUTING.md and SECURITY.md names a heading its file has", () => {
  // The README's "Details in the changelog" link named 1.0.0's old date after the changelog was redated (b71183a).
  const bad = [];
  for (const f of ['README.md', 'docs/START.md', 'docs/GUIDE.md', 'CONTRIBUTING.md', 'SECURITY.md']) {
    for (const target of linksOf(f)) {
      if (/^(https?:|mailto:)/.test(target) || !target.includes('#')) continue;
      const [file, anchor] = target.split('#');
      const into = file ? path.relative(ROOT, path.join(ROOT, path.dirname(f), decodeURI(file))) : f;
      if (!into.endsWith('.md')) continue;
      if (!anchorsOf(into).has(decodeURIComponent(anchor))) bad.push(`${f} -> ${target}`);
    }
  }
  assert.deepStrictEqual(bad, [], `no such heading: ${bad.join('; ')}`);
});

it("DOC5 (LD358): CONTRIBUTING.md maps the system: every folder in src/ is named, and the update check is the tool's one network call", () => {
  const c = read('CONTRIBUTING.md');
  assert.ok(c.includes('## A map of the system'), 'the map');
  const dirs = fs.readdirSync(path.join(ROOT, 'src'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.deepStrictEqual(dirs.filter((d) => !c.includes(`src/${d}/`)), []);
  assert.ok(!c.includes('"phone-home" version checks'), 'stale: the daily update check exists since UD1');
  assert.ok(c.includes('orunmila update'), 'the one network call, named');
});

// DOC6 (Phase 7; brief v4 lines 719-733): the docs for a reader who has never heard of Orunmila.
it("DOC6: docs/START.md has each part the brief asks for, the README's first table sends a new user there, and the vocabulary names the brief's terms", () => {
  const start = read('docs/START.md');
  for (const h of ['## What it is', '## Install, and your first session', '## Reading a session report', '## The words Orunmila uses', '## What it defends against, and what it does not', '## What it stores, where, and for how long', '## Which agents are supported']) assert.ok(start.includes(h + '\n'), h);
  for (const term of ['| Orunmila |', '| Glove |', '| Sentinel |', '| Mark (àmì) |', '| Ọpọ́n |', '| Odù |', '| Babaláwo |', '| Law gate |', '| Ọ̀pẹ̀lẹ̀ |']) assert.ok(start.includes(term), term);
  for (const part of ['Output 2 (Ọ̀pẹ̀lẹ̀)', 'Output 3', 'administrator rights', 'Whether a record is complete', '`orunmila leak-check`', '`orunmila retention --keep-days N --yes`']) assert.ok(start.includes(part), part);
  assert.ok(read('README.md').includes('| [docs/START.md](docs/START.md) |'), 'the README sends a new user to it');
});

it("DOC6 (lines 727-732): the support table is the same in START.md, the README and the guide, and says what src/capture/support.js says", () => {
  const { supportOf } = require('../src/capture/support');
  // AD3, AS4 (2026-12-07): the rows as the agent adapters round left them; the simulated agents' row grows with the
  // round (N1 on), and DOC7 below holds it to the registry.
  const rows = (text) => text.split('\n').filter((l) => /^\| (Claude Code|Cursor|Codex, [^|]+|Generic|Aider, Continue|Windsurf) \| [A-Z]/.test(l));
  const start = rows(read('docs/START.md'));
  assert.strictEqual(start.length, 6);
  assert.deepStrictEqual(rows(read('README.md')), start);
  assert.ok(start.every((r) => read('docs/GUIDE.md').includes(r)));
  assert.strictEqual(supportOf('claude-code').status, 'supported');
  // CU2: Cursor's row from test 49's result, the same limits the report's source states; CG1 (LD394): its gate.
  for (const w of ['tested on real sessions', "Cursor's command-line agent", 'test 49', 'the Closeout Gate, whose block arrives as an automatic follow-up message', 'not yet run there']) assert.ok(start[1].includes(w) && supportOf('cursor').words.includes(w), `Cursor row: ${w}`);
  assert.ok(start[2].includes('tested against a simulation built from each one\'s hook documentation') && start[2].includes('not yet run on a real session'));
  assert.ok(start[4].includes('sentinel only') && start[5].includes('Now named Devin Desktop') && start[5].includes('not yet run on a real session'));
});

// DOC7 (agent adapters round, N1, 2026-12-07): adding Qwen Code passed every suite before any document named it. One
// copy of the list of agents (the registry), and the docs held to it: each adapter is in START's support table under its
// label, and in the guide's per-agent table under its id, each table's status words matching support.js.
it('DOC7 (N1): every adapter in the registry is in the support table by its label and in the guide\'s per-agent table by its id', () => {
  const { listAgents } = require('../src/capture/agents');
  const { supportOf } = require('../src/capture/support');
  // N1b (Fable's check): each table's own rows, from its header to its end, never another table's.
  const tableAfter = (lines, header) => {
    const at = lines.indexOf(header);
    assert.ok(at !== -1, `a table headed ${header}`);
    const rows = [];
    for (let i = at + 2; i < lines.length && lines[i].startsWith('|'); i++) rows.push(lines[i]);
    return rows;
  };
  const support = tableAfter(read('docs/START.md').split('\n'), '| Agent | Support |');
  const perAgent = tableAfter(read('docs/GUIDE.md').split('\n'), '| Agent | `--agent` id | Stain Map | Closeout Gate | Config written | Notes |');
  const labelsIn = (row) => row.split('|')[1].trim().split(', ');
  const missing = [];
  for (const { id, label } of listAgents()) {
    const name = id === 'generic' ? 'Generic' : label;
    const row = support.find((r) => labelsIn(r).includes(name));
    const words = row ? row.split('|')[2].trim() : '';
    if (!row) missing.push(`START support table: ${name}`);
    else if (supportOf(id).status === 'experimental' && !words.startsWith('Experimental')) missing.push(`START: ${name} is experimental in support.js`);
    else if (supportOf(id).status === 'supported' && !/^(Fully supported|Supported)\b/.test(words)) missing.push(`START: ${name} is supported in support.js`);
    // The id cell opens with the id in backticks ("`claude-code` (default)").
    if (!perAgent.some((l) => l.split('|')[2] && l.split('|')[2].trim().startsWith(`\`${id}\``))) missing.push(`guide per-agent table: \`${id}\``);
  }
  assert.deepStrictEqual(missing, []);
});

it("SW4 (the close-out's sweep): the help names both agents the Closeout Gate runs for", () => {
  const help = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'help'], { encoding: 'utf8' }).stdout;
  assert.ok(help.includes('claude-code and cursor. 2 of its 8 laws block'), help);
  assert.ok(!help.includes('claude-code only. 2 of'), 'the old words are gone');
});

// The skills are what an agent reads before it tells a user what Orunmila does. They said six laws, and two witnesses, with
// eight laws and three witnesses in force: each count and each law is read here from the laws file itself.
it('SK1: the skills, the contributing guide and the measurement write-up give the laws in force, by count and by name', () => {
  const flat = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\s+/g, ' ');
  const { laws } = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/laws/packs/canon.json'), 'utf8'));
  const word = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const all = word[laws.length];
  const blocks = laws.filter((l) => l.severity === 'block').length;
  const advise = word[laws.length - blocks];
  assert.ok(flat('SKILL.md').includes(`${blocks} of its ${laws.length} laws block`), 'SKILL.md, the lens table');
  assert.ok(new RegExp(`\\b${advise} advise:`, 'i').test(flat('SKILL.md')), 'SKILL.md, the laws that advise');
  const setup = flat('skills/closeout-gate-setup/SKILL.md');
  assert.ok(setup.includes(`## The ${all} laws`), 'closeout-gate-setup, the heading');
  for (const l of laws) {
    assert.ok(flat('SKILL.md').includes('`' + l.id + '`'), 'SKILL.md names ' + l.id);
    assert.ok(setup.includes('| `' + l.id + '` |'), 'closeout-gate-setup lists ' + l.id);
  }
  assert.ok(flat('skills/README.md').includes(`walks the ${all} laws`), 'skills/README.md');
  assert.ok(flat('skills/custom-laws/SKILL.md').includes(`ships ${all} general laws`), 'custom-laws');
  assert.ok(flat('CONTRIBUTING.md').includes(`the ${all} laws, how a claim is read`), 'CONTRIBUTING.md');
  assert.ok(flat('docs/MEASURING_AGENT_CLAIMS.md').includes(`Today there are ${all}: ${word[blocks]} block`), 'the measurement write-up');
});

it('SK2: the main skill and the contributing guide name three witnesses, Protocol the third', () => {
  const flat = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\s+/g, ' ');
  for (const rel of ['SKILL.md', 'skills/orunmila/SKILL.md', 'CONTRIBUTING.md']) {
    const text = flat(rel);
    assert.ok(/\bthree witnesses\b/i.test(text), rel);
    assert.ok(text.includes('**Protocol**'), rel);
  }
});

it("SW1 (Phase 7's sweep): the help sends a new user to docs/START.md, and says when html goes (no sooner than 2.0.0)", () => {
  const help = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), 'help'], { encoding: 'utf8' }).stdout;
  assert.ok(help.includes('docs/START.md (new to Orunmila)'), help);
  assert.ok(help.includes('report --verdicts --html replaces it; removed no sooner than 2.0.0'), help);
});

// F6 (the 1.1.0 surface check, 2026-12-04): with the laws lock on by default since 1.1.0, ORUNMILA_LAWS=off works from
// the user's own shell, not from a project's .claude settings. The help, `orunmila lenses` and install's law review
// said only "for one session", so a user could set it in the project and find it ignored.
it("F6: the help, `lenses` and install's law review say ORUNMILA_LAWS=off works from your own shell", () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const cli = path.join(ROOT, 'bin', 'orunmila.js');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-f6-'));
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj);
  const env = { ...process.env, HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila'), ORUNMILA_UPDATES: '0' };
  const out = (a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8', cwd: proj, env, input: '' }).stdout;
  try {
    assert.ok(out(['help']).includes('ORUNMILA_LAWS=off, in your own shell, disables the gate for one session'), 'the help');
    const lenses = out(['lenses']);
    assert.ok(lenses.includes('ORUNMILA_LAWS=off (your shell)'), 'the lens table');
    assert.ok(lenses.includes("the laws lock on (the default), a project's .claude settings cannot set it"), 'the note under it');
    assert.ok(out(['install', '--with-gate']).includes('Turn the whole gate off for a session: ORUNMILA_LAWS=off, in your own shell'), "install's law review");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// RS1-RS5 (O, 2026-12-04: "make these fixes required for every version update"): the 1.1.0 surface check found each
// of these behind the tool it describes; each test holds one fix, so a release cannot ship with it lagging again.
it('RS1 (F14): the measurement write-up gives the number of suites npm test runs', () => {
  const src = read('test/all.js');
  const decl = src.slice(src.indexOf('const SUITES = ['), src.indexOf('];', src.indexOf('const SUITES = [')) + 1);
  const suites = JSON.parse(decl.replace('const SUITES = ', '').replace(/'/g, '"'));
  const line = read('docs/MEASURING_AGENT_CLAIMS.md').split('\n').find((l) => l.startsWith('npm test '));
  assert.ok(line && line.includes(`(${suites.length} on `), `${suites.length} suites; the write-up says: ${line}`);
});

it('RS2 (F5): the new-user page and the orunmila skill say how to turn it off: orunmila uninstall', () => {
  for (const f of ['docs/START.md', 'skills/orunmila/SKILL.md']) assert.ok(read(f).includes('orunmila uninstall'), f);
});

it("RS3 (F6): SKILL.md says the laws lock is on and ORUNMILA_LAWS=off works from the user's own shell", () => {
  const skill = read('SKILL.md');
  assert.ok(skill.includes('The laws lock is on by default'), 'the lock');
  assert.ok(skill.includes("ORUNMILA_LAWS=off                         # disable the gate for one session, set in the user's own shell"), 'the switch');
});

it("RS4 (F4): npm's one-line description is the README's opening clause", () => {
  const clause = require('../package.json').description.split(':')[0].toLowerCase();
  // The opening is the first paragraph after the title and the tagline (headings), as README-INTRO lays it out.
  const opening = read('README.md').split('\n\n').slice(1).find((b) => !b.startsWith('#')).replace(/\s+/g, ' ').toLowerCase();
  assert.ok(opening.includes(clause), `"${clause}" is not in the README's opening: ${opening.slice(0, 200)}`);
});

// RS6 (F11, Fable's round 3, item 3b): the accuracy table said 38/38 over 17 turns while the gate measured 41/41 over
// 20; nothing bound the two. Each row is built from the harness's own figures and must be in the README and the guide.
it("RS6 (F11): the README's and the guide's accuracy figures are the ones npm run accuracy measures now", () => {
  const { turns, off, on, trail, precision } = require('./accuracy').measure();
  const pct = (p) => p.toFixed(1).replace(/\.0$/, '');
  const want = [
    `| Detection accuracy, sentinel ON | **${pct(on.pct)}%** (${on.correct} of ${on.total} assertions over ${turns} turns) | \`npm run accuracy\` |`,
    `| Detection accuracy, hooks only | ${pct(off.pct)}% (${off.correct}/${off.total}) | \`npm run accuracy\` |`,
    `| **What the sentinel is worth** | **+${(on.pct - off.pct).toFixed(1)} percentage points** | the delta between those two |`,
    `| Trail completeness (the glove) | ${pct(trail.pct)}% (${trail.documented}/${trail.totalEvents} events in the trail) | \`npm run accuracy\` |`,
    `| False alarms on ordinary non-work text | ${precision.total - precision.clean} — ${precision.clean}/${precision.total} cases stayed clean | \`test/cases/precision/\` |`,
    `the labelled set is ${turns} turns and ${on.total} assertions.`,
  ];
  const flat = (f) => read(f).replace(/[ \t]*\n[ \t]*/g, ' ');
  for (const f of ['README.md', 'docs/GUIDE.md']) assert.deepStrictEqual(want.filter((w) => !flat(f).includes(w)), [], f);
  // F12 (Fable's round 4): "Why only two block" names the labelled set's size again, and F11 left it at 17.
  const why = `the labelled set behind the accuracy numbers above — ${turns} turns`;
  assert.ok(flat('docs/GUIDE.md').includes(why), `the guide's "Why only two block": ${why}`);
  // The two skills an agent reads say it in a sentence each.
  const set = `${pct(on.pct)}% on a labelled set of ${turns} turns / ${on.total} assertions`;
  for (const f of ['SKILL.md', 'skills/orunmila/SKILL.md']) assert.ok(flat(f).includes(set), `${f}: ${set}`);
  assert.ok(flat('skills/orunmila/SKILL.md').includes(`a measured +${(on.pct - off.pct).toFixed(1)} points of detection accuracy`), 'the sentinel\'s worth');
  // GS (the 1.2.0 grid sweep, cell G2): the guide's quickstart sentence on the Sentinel's worth kept 1.1.1's +5.3.
  assert.ok(flat('docs/GUIDE.md').includes(`is worth **+${(on.pct - off.pct).toFixed(1)} points** of measured detection accuracy`), "the guide's quickstart: the sentinel's worth");
  // The measurement write-up's "Current detection accuracy" paragraph.
  const m = `Current detection accuracy: **${set}**, with the independent disk observer on; ${pct(off.pct)}% without it.`;
  assert.ok(flat('docs/MEASURING_AGENT_CLAIMS.md').includes(m), `the write-up: ${m}`);
});

it('RS5 (F13): no heading of docs/SCHEMA.md calls released fields unreleased', () => {
  const heads = read('docs/SCHEMA.md').split('\n').filter((l) => /^#{1,6} /.test(l));
  assert.deepStrictEqual(heads.filter((h) => h.includes('(unreleased)')), []);
});

it('DOC5 (LD358): the help sends a reader to the guide as well as the README', () => {
  const { spawnSync } = require('child_process');
  const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js')], { encoding: 'utf8' }).stdout;
  const docs = help.split('\n').find((l) => l.startsWith('Docs:'));
  assert.ok(docs && docs.includes('docs/GUIDE.md'), docs);
});

// GATE5 (LD416): the three Closeout Gate switches the law-gate fixes added, and the Leopard checker's new flag, are named
// where the other switches are: the guide's gate section, the changelog's section for the release that shipped them
// (Unreleased until 1.1.0 was dated, O, 2026-12-04) and SKILL.md's gate section.
it("GATE5 (LD416): the guide, the changelog's 1.1.0 section and SKILL.md name the gate's three new switches, and the changelog names the checker's --include-sub-agents", () => {
  const switches = ['ORUNMILA_GATE_SESSION_RECEIPTS', 'ORUNMILA_GATE_READ_CONTENT', 'ORUNMILA_GATE_ADMISSIONS'];
  const guide = read('docs/GUIDE.md');
  const section = read('CHANGELOG.md').split('\n## [1.1.0]')[1].split('\n## [')[0];
  const skill = read('SKILL.md');
  for (const s of switches) {
    assert.ok(guide.includes(`${s}=1`), `the guide: ${s}`);
    assert.ok(section.includes(`\`${s}=1\``), `the changelog's 1.1.0 section: ${s}`);
    assert.ok(skill.includes(`\`${s}=1\``), `SKILL.md: ${s}`);
  }
  assert.ok(section.includes('--include-sub-agents'), "the changelog names the checker's flag");
});

// CR1 (O, 2026-12-06: "'First' narrows again - remove across board, add it to the claim-reality slice"): no shipped
// sentence ranks Orunmila against other tools or calls it first or only; each says what it does instead.
it('CR1: the guide, the gate skill, gate.js and the PRD say what Orunmila does, never that it is first, only or alone', () => {
  // One line of prose per file: line breaks, a comment's leading `*` and a blockquote's leading `>` read as a space.
  const flat = (f) => read(f).replace(/\n[ \t]*>[ \t]?/g, '\n').replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s*\*\s*/g, ' ');
  const gone = {
    'docs/GUIDE.md': ['That gap is what orunmila fills', 'they do not, as far as we know, check what the agent said it did', 'What Orunmila adds is'],
    'skills/closeout-gate-setup/SKILL.md': ['Most verification tooling tells you afterwards', 'No other agent exposes a hook'],
    'src/laws/gate.js': ['first and only path'],
  };
  const there = {
    'docs/GUIDE.md': ['Orunmila checks those three things. It sits on top of activity logging, not in place of it.', "Orunmila's way is to set that record, event by event, beside witnesses the agent does not drive"],
    'skills/closeout-gate-setup/SKILL.md': ['The gate runs for these two agents only; for the others Orunmila installs the Stain Map'],
    'docs/PRD.md': ['Its sentences about other tools date from its writing and were not re-checked.'],
  };
  for (const [f, list] of Object.entries(gone)) assert.deepStrictEqual(list.filter((s) => flat(f).includes(s)), [], `${f} still says it`);
  for (const [f, list] of Object.entries(there)) assert.deepStrictEqual(list.filter((s) => !flat(f).includes(s)), [], `${f} lacks it`);
});

// CREDIT (O, 2026-12-06, standing: "give folks credit for all contributions"): every outside contributor whose work the
// release ships is named, with their GitHub handle, in its CHANGELOG entry, so a release cannot ship without the credit.
it('CREDIT: the 1.2.0 CHANGELOG names Artur Onysko (resonance-null) on each of his merged pull requests, and the stale pass he found (#21)', () => {
  const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const at = log.indexOf('\n## [1.2.0] — ');
  assert.ok(at > 0, 'the 1.2.0 section was not found');
  const section = log.slice(at, log.indexOf('\n## [', at + 1));
  const bullets = section.split('\n- ').slice(1);
  const credited = (n) => bullets.some((b) => b.includes(`#${n}`) && b.includes('Artur Onysko') && b.includes('`resonance-null`'));
  assert.deepStrictEqual([21, 22, 23, 24, 25, 27, 28, 30, 31, 32].filter((n) => !credited(n)), [], 'each merged pull request (and issue #21) credited in its own bullet');
});


// README-INTRO (O, 2026-12-06: the Kubescape-style intro, "published ready for the next version", with O's credit line
// word for word): the title, the tagline, the official definition as the first sentence, the credit, then the star line.
it('README-INTRO: the README opens with its title, the tagline, the definition, the credit line and the star line, in that order', () => {
  const blocks = read('README.md').split('\n\n').slice(0, 5).map((b) => b.replace(/\s+/g, ' ').trim());
  assert.deepStrictEqual(blocks.slice(0, 2), ['# Orunmila', '### What your AI coding agent said it did, checked against what actually happened']);
  assert.ok(blocks[2].startsWith('**Orunmila is a free command-line tool that checks what your AI coding agent said it did against what actually happened on your machine.**'), blocks[2]);
  assert.strictEqual(blocks[3], 'Orunmila was created by Olusegun Ayoade (RevSheggs) and is free and open source under the Apache 2.0 licence.');
  assert.strictEqual(blocks[4], 'Please star ⭐ the repo if you want us to keep developing and improving Orunmila!');
  assert.strictEqual(require('../package.json').license, 'Apache-2.0', 'the credit line names the licence the package carries');
});

// ENV12-DOCS (the close-out sweep of 2026-12-07): the starter moves its note of refused variables to
// env-refused.1.jsonl at 256 KB (src/runtime/orunmila-start.js REFUSED_CAP), so every user document that names the note
// names the older file too, and says log delete removes both.
it('ENV12-DOCS: SECURITY.md and the guide name the refused-variable note with its older file, its cap, and log delete', () => {
  assert.strictEqual(require('../src/runtime/orunmila-start').REFUSED_CAP, 256 * 1024, 'the cap the documents give');
  for (const file of ['SECURITY.md', 'docs/GUIDE.md']) {
    const text = read(file).replace(/\s+/g, ' ');
    assert.ok(text.includes('env-refused.jsonl') && text.includes('env-refused.1.jsonl') && text.includes('256 KB'), file);
    assert.ok(text.includes('log delete` removes both'), file + ': log delete removes both');
  }
});

// GS (the 1.2.0 grid sweep, cells G1, G2, G6, G7): the documents that lagged the code, each held against the code.
it('GS: the changelog links every release and compares Unreleased from the newest; the schema, guide, contributing guide and skill name the agents the code reads that way; each new agent names the events install writes', () => {
  const agents = require('../src/capture/agents');
  const flat = (f) => read(f).replace(/[ \t]*\n[ \t]*/g, ' ');
  const log = read('CHANGELOG.md');
  const lines = log.split('\n');
  const versions = lines.filter((l) => /^## \[\d+\.\d+\.\d+\]/.test(l)).map((l) => l.slice(4, l.indexOf(']')));
  const links = new Map(lines.filter((l) => /^\[[^\]]+\]: /.test(l)).map((l) => [l.slice(1, l.indexOf(']')), l.slice(l.indexOf(': ') + 2)]));
  const tagged = versions.slice(0, versions.indexOf('0.2.2') + 1); // 0.2.2 is the first release with a tag to link to
  assert.ok(tagged.length > 7, tagged.join(' '));
  assert.deepStrictEqual(tagged.filter((v) => !links.has(v)), [], 'every tagged release heading has its link');
  assert.strictEqual(links.get('Unreleased'), `https://github.com/RevSheggs/orunmila/compare/v${versions[0]}...HEAD`, 'Unreleased compares from the newest release');
  assert.strictEqual(links.get(versions[0]), `https://github.com/RevSheggs/orunmila/compare/v${versions[1]}...v${versions[0]}`, 'the newest release compares from the one before');
  const NAME = { 'claude-code': 'Claude Code', 'qwen-code': 'Qwen Code', qoder: 'Qoder', junie: 'Junie', augment: 'Augment', 'grok-build': 'Grok Build', antigravity: 'Antigravity', factory: 'Factory Droid', devin: 'Devin', copilot: 'GitHub Copilot' };
  const ids = agents.listAgents().map((x) => x.id);
  const schema = flat('docs/SCHEMA.md');
  const para = (key) => schema.slice(schema.indexOf(`- **\`${key}\`**`), schema.indexOf('- **`', schema.indexOf(`- **\`${key}\`**`) + 5));
  const ends = ids.filter((id) => { const te = agents.getAdapter(id).fields.turnEnding; return ['StopFailure', 'Interrupt'].some((ev) => te({ hook_event_name: ev, hookEventName: ev, agent_stop_cause: ev === 'StopFailure' ? 'error' : 'interrupted' })); });
  assert.deepStrictEqual(ends.filter((id) => !para('ended_by').includes(NAME[id])), [], `ended_by names every agent whose turn can end so: ${ends}`);
  const fromTranscript = ids.filter((id) => agents.getAdapter(id).transcriptClaimUnconfirmed);
  assert.deepStrictEqual(fromTranscript.filter((id) => !para('claim_source').includes(NAME[id])), [], `claim_source names every agent whose claim is the transcript's: ${fromTranscript}`);
  assert.ok(!schema.includes('the six capture hooks do not take'), 'the recorder\'s 26 are the events no capture hook takes, Interrupt included');
  const hookPass = ids.filter((id) => agents.passSignalOf(id) === 'hook');
  const guide = flat('docs/GUIDE.md');
  for (const at of ['Each run shows the exit status the record holds.', 'whose recorded status is a pass']) {
    const s = guide.slice(guide.indexOf(at), guide.indexOf(at) + 260);
    assert.deepStrictEqual(hookPass.filter((id) => !s.includes(NAME[id])), [], `the guide, after "${at}": ${s}`);
  }
  assert.ok(!guide.includes('to be fixed in the next update'), 'no promise of a fix the next release does not hold');
  const contributing = flat('CONTRIBUTING.md');
  assert.ok(!contributing.includes('(Gemini CLI, Codex, Continue)'), 'Continue has no hooks to test');
  const skill = flat('skills/orunmila/SKILL.md');
  assert.ok(!skill.includes('captures every file write') && !skill.includes('the complete trail of everything touched'), 'the skill says what the hooks record, not everything');
  for (const [id, head] of [['qwen-code', '- **Qwen Code** (N1'], ['qoder', '- **Qoder** (N2'], ['junie', '- **Junie** (N3']]) {
    const bullet = log.slice(log.indexOf(head), log.indexOf('\n- **', log.indexOf(head) + 5));
    const events = Object.values(agents.getAdapter(id).events).flat();
    assert.deepStrictEqual(events.filter((e) => !bullet.includes(`\`${e}\``)), [], `${id}: the changelog names every event install writes`);
  }
});

// GS2 (the 1.2.0 grid sweep's final review, F1-F3, F5-F7): a fix made on one surface of a fact the others still stated.
// One check per fact, over every document a user meets and the help, so the next fix of the fact cannot leave one behind.
it('GS2 (F1-F3, F5-F7): no document or the help calls the trail complete or every agent supported; both skills say what the hooks record; the README\'s sample prints what the tool prints; the guide names the switches the launch agent does not copy', () => {
  const { spawnSync } = require('child_process');
  const flat = (t) => t.replace(/\s+/g, ' ');
  const docs = fs.readdirSync(ROOT).filter((f) => f.endsWith('.md') && f !== 'CHANGELOG.md') // the changelog is history
    .concat(fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`))
    .concat(fs.readdirSync(path.join(ROOT, 'spec')).filter((f) => f.endsWith('.md')).map((f) => `spec/${f}`))
    .concat(fs.readdirSync(path.join(ROOT, 'skills')).map((d) => `skills/${d}/SKILL.md`).filter((f) => fs.existsSync(path.join(ROOT, f))));
  assert.ok(docs.length >= 15, docs.join(' '));
  const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), '--help'], { encoding: 'utf8' }).stdout;
  const texts = docs.map((f) => [f, flat(read(f))]).concat([['--help', flat(help)]]);
  // F1: the page says "Recorded trail" since GS; the hooks record what they are given, never provably everything.
  assert.deepStrictEqual(texts.filter(([, t]) => /complete trail/i.test(t)).map(([f]) => f), [], 'the trail is the recorded one');
  // F3: 14 of the 16 agents are experimental; the help says "supported or experimental" since GS.
  assert.deepStrictEqual(texts.filter(([, t]) => t.includes('everything supported')).map(([f]) => f), [], '`orunmila agents` lists every agent, not every one supported');
  // F2: D4 fixed the orunmila skill; the root skill, shipped too, kept the words.
  for (const f of ['SKILL.md', 'skills/orunmila/SKILL.md']) assert.ok(!flat(read(f)).includes('captures every file write'), f);
  // F6: the README's sample is `orunmila report`'s own summary line for the sample's counts.
  const { renderTurn } = require('../src/render/terminal');
  const summary = { verified: 1, partial: 0, phantom: 1, phantom_verification: 1, unverifiable: 0, silently_dropped: 0, undisclosed_changes: 0, untracked_writes: 0 };
  const printed = renderTurn({ session_id: 'demo1', turn_id: 't1', claims: [], summary }).split('\u001b[').map((p, i) => (i ? p.slice(p.indexOf('m') + 1) : p)).join('').split('\n').find((l) => l.startsWith('Summary:'));
  assert.ok(flat(read('README.md')).includes(flat(printed)), `the README's sample: ${printed}`);
  // F7: the caption says what the record holds, as the rest of the README does since CR6.
  assert.ok(!flat(read('README.md')).includes('The test file was never written, and no test was run.'), 'the caption states a fact the record cannot show');
  // F5: the guide's intake switches the launch agent (and the Windows Startup script) does not copy are named as not copied.
  const { ENV_KEYS } = require('../src/opon/intake/launch-agent');
  const lines = read('docs/GUIDE.md').split('\n');
  const para = lines.findIndex((l) => l.includes('`orunmila intake agent install` copies'));
  assert.ok(para > 0, 'the sentence on what the launch agent copies');
  const head = lines.indexOf('| Variable | What it does when on |', para);
  const vars = [];
  for (let i = head + 2; i < lines.length && lines[i].startsWith('|'); i++) vars.push(lines[i].split('`')[1]);
  assert.ok(vars.length >= 15, vars.join(' '));
  let start = para;
  while (start > 0 && lines[start - 1].trim() !== '') start--;
  const sentence = flat(lines.slice(start, head).join(' '));
  assert.deepStrictEqual(vars.filter((v) => !ENV_KEYS.includes(v) && !sentence.includes(`\`${v}\``)), [], `named as not copied: ${sentence}`);
  assert.deepStrictEqual(vars.filter((v) => ENV_KEYS.includes(v) && sentence.includes(`\`${v}\``)), [], 'and only those');
});

// Fable's 1.2.1 check (F1-F3, F6, and the README's upgrade link owed at the cut): each limit said where a user meets it,
// and no line saying the opposite of the code.
it("F1-F3, F6 (Fable's 1.2.1 check): the docs say another home's intake may take the HTTP hooks' half of a session, an unverified row is no proof, the standalone Sentinel has no budget, and what is not read", () => {
  const flat = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\s+/g, ' ');
  const [guide, log, readme, sec] = ['docs/GUIDE.md', 'CHANGELOG.md', 'README.md', 'SECURITY.md'].map(flat);
  const unreleased = log.slice(log.indexOf('## [Unreleased]'), log.indexOf('## [1.2.0]'));
  const missing = (t, phrases) => phrases.filter((p) => !t.includes(p));
  // F1: HTTP hooks go to one port whatever the home (server.js intakePort).
  const split = "they go to the intake's one port, whatever the home, so a session's record would be split between two homes";
  for (const [f, t] of [['GUIDE', guide], ['CHANGELOG', unreleased]]) {
    assert.ok(!t.includes("never gets the hooks' payloads"), `${f}: the opposite of the code`);
    assert.deepStrictEqual(missing(t, [split]), [], f);
  }
  // F2: an unverified sender's row.
  for (const [f, t] of [['GUIDE', guide], ['CHANGELOG', unreleased], ['SECURITY', sec]]) assert.deepStrictEqual(missing(t, ['is no proof the agent sent it', 'closes its connection before the lookup']), [], f);
  // F3: the standalone Sentinel's limits.
  assert.deepStrictEqual(missing(readme, ['`orunmila watch` runs the Sentinel while you work; it has no watch budget yet.', '[from 1.2.0](CHANGELOG.md#upgrading-from-120)']), [], 'README');
  // 1.2.1 sweep (G1): its start line says it has no budget and refuses no folder (WB1-WB3), not WB4, so it says that.
  assert.deepStrictEqual(missing(unreleased, ['(`orunmila watch`, `watch-fs`) has none of WB1 to WB4 yet; at its start it says it has no budget and refuses no folder']), [], 'CHANGELOG');
  // F6: the limits not said where the user meets them.
  assert.deepStrictEqual(missing(guide, ['one whose end never reaches the intake gets none', 'it says the sandbox may drop them', 'are not read, so a switch set there is not named', 'since 1.3.0 a later agent edit there reads the Sentinel as down, and the session reads Unproven']), [], 'GUIDE');
  assert.deepStrictEqual(missing(unreleased, ['whose end never reaches the intake', 'it says the sandbox may drop them', 'are not read, so a switch set there is not named', 'a later edit there reads the Sentinel as down', 'on Linux nothing does']), [], 'CHANGELOG');
});

it('LC1: the README and the guide give the number of laws, and how many block, that the canon holds; the guide names each', () => {
  const laws = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'laws', 'packs', 'canon.json'), 'utf8')).laws;
  const block = laws.filter((l) => l.severity === 'block').length;
  const word = (n) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'][n];
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const guide = fs.readFileSync(path.join(ROOT, 'docs', 'GUIDE.md'), 'utf8');
  assert.ok(readme.includes(`yes — ${block} of its ${laws.length} laws block`), 'README, The three lenses');
  assert.ok(readme.includes(`the Closeout Gate's ${word(laws.length)} laws`), 'README, The guide');
  assert.ok(guide.includes(`### The ${word(laws.length)} laws\n`), 'the guide\'s heading');
  assert.ok(guide.toLowerCase().includes(`\`src/laws/packs/canon.json\`. ${word(block)} block; ${word(laws.length - block)} advise.`), "the guide's count");
  for (const l of laws) assert.ok(guide.includes(`| \`${l.id}\` |`), l.id);
});

runAll('docs-surfaces');
