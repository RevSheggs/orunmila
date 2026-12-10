// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/grid-sweep-3.js — GS3: what the grid sweep of the 1.2.0 candidate (1182cf4, 2026-12-10) found, each held here.
 * Eight cells read every shipped file, every other document, every command's help and every page; these are the
 * findings that were fixed. Made-up sessions and paths; no real session data.
 */

const { assert, fs, path, ROOT, tmpHome, tmpDir, rmrf, run, it, runAll } = require('./helpers');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const flat = (s) => s.replace(/^\s*(?:\*|>|\/\/)\s?/gm, '').replace(/\s+/g, ' ');

// G8: `orunmila rescore` re-ran each turn without the session's evidence-detached fact, so a session with no capture
// evidence (a bare transcript) had its unverifiable claims rescored as phantoms. The live path passes it.
it('GS3-1: rescore reads a session with no capture evidence as the live path does', () => {
  const home = tmpHome();
  try {
    const { append, TYPES } = require('../src/store/eventlog');
    const { reconcileAndPersist } = require('../src/reconcile');
    const { rescoreAll } = require('../src/reconcile/rescore');
    const base = { session_id: 'ses_gs3', turn_id: 't1', agent: 'claude-code', source: 'hook' };
    append({ ...base, ts: '2026-12-10T00:00:00.000Z', type: TYPES.USER_PROMPT, text: 'Add a helper to src/util.js' });
    append({ ...base, ts: '2026-12-10T00:00:01.000Z', type: TYPES.TURN_CLAIM, text: 'I added the helper to src/util.js.' });
    const live = reconcileAndPersist('ses_gs3', 't1');
    assert.strictEqual(live.summary.phantom, 0, 'the live path: no capture evidence, so no phantom');
    rescoreAll({ home });
    const after = JSON.parse(fs.readFileSync(path.join(home, 'reports', 'ses_gs3', 't1.json'), 'utf8'));
    assert.deepStrictEqual(after.summary, live.summary, 'rescore gives what the live path gave');
  } finally {
    rmrf(home);
  }
});

// G7: on the watch route the outside-folder offer sent every session to the intake, which records Claude Code's only.
it("GS3-2: the watch route's outside-folder offer says the intake records Claude Code sessions", () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const header = { session_id: 'ses_gs3', project_root: '/made/up/p', config: { exclusions: [] } };
  const marks = [{ seq: 0, source: 'hook', target: { kind: 'file', path: '/made/up/notes/n.md', outside: true }, says: 'modified', mono_ns: '1000', observed_at: 'x', detail: {} }];
  const p = watchProof({ header, marks }, { route: 'watch' });
  assert.ok(p.outside_sentence.includes('watched only for sessions the intake records (it records Claude Code sessions)'), p.outside_sentence);
});

// G7: a law file's change was said to take effect only at the next session; the Closeout Gate reads the law files at
// each turn's end (src/laws/gate.js decideForTurn calls loadLaws).
it("GS3-3: a law file's tampered mark says the gate reads the changed laws from the next turn", () => {
  const { createTamperWatch } = require('../src/opon/intake/tamper');
  const dir = tmpDir();
  try {
    const laws = path.join(dir, 'laws.json');
    fs.writeFileSync(laws, '{"laws":[]}');
    let n = 0;
    const clock = () => ({ wall: '2026-12-10T00:00:00.000Z', mono: String(++n) });
    const w = createTamperWatch({ header: { project_root: dir, frozen: { law_packs: { user: 'sha256:0' } } }, lawPacks: { user: laws }, clock });
    const [m] = w.check();
    assert.strictEqual(m.detail.what, 'frozen_config');
    assert.ok(m.detail.reason.includes("the Closeout Gate reads the law files at each turn's end"), m.detail.reason);
    assert.ok(!m.detail.reason.includes('only at the next session'), m.detail.reason);
  } finally {
    rmrf(dir);
  }
});

it("GS3-4: the canon's description names the laws lock", () => {
  const d = JSON.parse(read('src/laws/packs/canon.json')).description;
  assert.ok(d.includes('with the laws lock on (the default), a project file cannot switch off, downgrade or redefine a law that blocks'), d);
});

it('GS3-5: SECURITY.md names every kind of file the tripwire checks, and every dev tool', () => {
  const s = flat(read('SECURITY.md'));
  assert.ok(s.includes("(shell start-up files, ssh and git config, `authorized_keys`, `~/.npmrc`, start-up folders, and the user hook settings of every agent Orunmila has hooks for)"), 'the tripwire list');
  assert.ok(s.includes('`@eslint/js`'), 'dev tooling');
});

// G1, G2: the README's and the guide's screenshots are in the repository, not the package; their addresses are GitHub's.
it("GS3-6: every image a shipped document shows is GitHub's copy", () => {
  for (const rel of ['README.md', 'docs/GUIDE.md']) {
    // A badge is another site's image; the repository's own are a relative path, or under docs/images/.
    const imgs = [...read(rel).matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]).filter((s) => !/^https?:/.test(s) || s.includes('/docs/images/'));
    assert.ok(imgs.length >= 1, rel);
    for (const src of imgs) assert.ok(src.startsWith('https://raw.githubusercontent.com/RevSheggs/orunmila/main/docs/images/'), `${rel}: ${src}`);
  }
});

it('GS3-7: the spec says what 1.2.0 records: RunAs, PowerShell commands, the wakeups from_human leaves out, and the odù target', () => {
  const mark = JSON.parse(read('spec/mark.schema.json'));
  const odu = JSON.parse(read('spec/odu.schema.json'));
  const detail = mark.definitions.detail.properties;
  assert.ok(detail.elevated.description.includes('or is PowerShell\'s `Start-Process` with `-Verb RunAs`'), detail.elevated.description);
  assert.ok(mark.definitions.target.properties.text.description.includes("(Bash's or PowerShell's `command`)"), 'target.text');
  assert.ok(detail.from_human.description.includes('a wakeup, a scheduled task, a peer or channel message, or a poll event'), detail.from_human.description);
  const t = odu.properties.target.properties;
  assert.ok(t.path && t.outside, 'the odù target names path and outside');
  assert.ok(!read('spec/hash-chain.md').includes('off-machine'), 'hash-chain.md promises no unshipped anchor');
  assert.ok(!odu.$comment.includes('optional until then'), 'conflicts is required');
  for (const f of ['spec/retention-header.schema.json', 'spec/retention-removal.schema.json']) assert.ok(!JSON.parse(read(f)).$comment.includes('not wired'), f);
});

it('GS3-8: the guide claims no more than it holds: the intake\'s record is chained, a phantom is what the record shows, the report prints on Claude Code', () => {
  const g = flat(read('docs/GUIDE.md'));
  assert.ok(!g.includes('every install route, every lens, law, switch and command'), 'the guide does not describe every command');
  assert.ok(g.includes('`orunmila <command> --help` gives each command\'s own'), 'it points to each command\'s help');
  assert.ok(g.includes("the intake's record is hash-chained"), 'hash-chained');
  assert.ok(!g.includes('**never sent**'), 'phantom');
  assert.ok(g.includes('On Claude Code you get a terminal stain report after each turn'), 'the stain report');
  const schema = flat(read('docs/SCHEMA.md'));
  assert.ok(schema.includes('carry two more of the eight canonical outcomes'), 'SCHEMA: eight outcomes');
});

it('GS3-9: the skills work as written: a project laws file, a gap\'s words, the report on Claude Code, the way out', () => {
  const custom = flat(read('skills/custom-laws/SKILL.md'));
  assert.ok(custom.includes('npx orunmila laws --init --project'), 'custom-laws: the project file');
  const review = flat(read('skills/agent-review-workflow/SKILL.md'));
  assert.ok(!review.includes("the agent's own tool API never disclosed it") && !review.includes('the agent believes'), 'agent-review-workflow');
  const skill = flat(read('SKILL.md'));
  assert.ok(skill.includes('On Claude Code a terminal stain report prints after each turn'), 'SKILL.md: the report');
  assert.ok(skill.includes('orunmila uninstall') && skill.includes('orunmila log delete'), 'SKILL.md: the way out');
});

it('GS3-10: code notes say what the record holds, not ground truth or what the disk actually shows', () => {
  const notes = { 'src/capture/core.js': ['ground-truth'], 'src/capture/claude-code/post-tool-use.js': ['ground-truth'], 'src/capture/turnstate.js': ['ground truth'], 'src/capture/fs-sentinel/index.js': ['what the agent SAYS it did', 'actually shows'], 'src/reconcile/matcher.js': ['what actually happened'], 'src/render/html.js': ['actually went'] };
  for (const [rel, ws] of Object.entries(notes)) for (const w of ws) assert.ok(!flat(read(rel)).includes(w), `${rel}: ${w}`);
});

it("GS3-11: the trail page counts claims as claims, says one touch, and its Glossary defines the words it shows", () => {
  const { renderSessionHtml } = require('../src/render/html');
  const reports = [{ turn_id: 't1', summary: { verified: 2, partial: 1, unverifiable: 1, phantom: 1, phantom_verification: 2, silently_dropped: 1, undisclosed_changes: 1, untracked_writes: 0 }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
  const trail = { turns: [{ turn_id: 't1', trail: [{ path: '/p/a.js', channel: 'write', ts: 'x' }], artifacts: ['/p/a.js'] }], totals: { touches: 1, artifacts: 1, turns: 1 }, hook_events: [] };
  const html = renderSessionHtml('s', reports, trail, { witnesses: null, judge: null, watch: null });
  assert.ok(html.includes('2 verified of 7 claims &middot; 1 part of the request dropped'), html.slice(html.indexOf('verified of'), html.indexOf('verified of') + 120));
  assert.ok(html.includes('1 touch across 1 artifact<'), 'singular');
  assert.ok(!html.includes('The section after the complete trail'), 'Glossary: the recorded trail');
  assert.ok(html.includes('Ended on an API error, ended by an interrupt'), 'Glossary: the turn endings');
  assert.ok(!html.includes('no passing check ran') && !html.includes('no tool call ever disclosed it'), 'the tooltips');
});

it('GS3-12: the report names what it counts, as the pages name theirs', () => {
  const { renderText } = require('../src/babalawo/report');
  const rep = { top_line: '2 things to look at', witnesses: null, watch: null, judged_now: false, experimental: null, findings: [{ verdict: 'look_at_this', rule: 'R6', sentence: 'a.js changed' }, { verdict: 'look_at_this', rule: 'R6', sentence: 'b.js changed' }], law_gate: { checked: 0, skipped: 0, blocked: 0, warned: 0, skip_rate: 0 }, commands: null, quarantined: 0, overlapped: [], not_done: [], hidden: 0, counts: { violation: 0, look_at_this: 5 } };
  const text = renderText(rep);
  assert.ok(text.includes('In all, as this report groups them: 2 things to look at. The verdict log counts each record: 5 things to look at.'), text);
});

it('GS3-13: the dashboard labels its per-turn count, and names its outcomes as the pages do', () => {
  const d = flat(read('bin/dashboard.js'));
  assert.ok(d.includes('in its checked turns (a file counts once in each turn it changed in)'), 'the per-turn count');
  assert.ok(!d.includes('the agent made and never mentioned'), 'CR4 wording');
  assert.ok(!d.includes('False verification') && !d.includes('false verification'), 'phantom verification');
  assert.ok(!d.includes('Claim vs. reality reconciliation'), 'the header');
  assert.ok(!d.includes('auto-refresh sessions every 15 seconds'), 'the refresh claim');
});

it("GS3-14: the help and the lenses say which agents each lens covers, and install says an adapter is experimental", () => {
  const help = run('bin/orunmila.js', { args: ['--help'] });
  assert.strictEqual(help.status, 0);
  assert.ok(!help.stdout.includes('All supported agents'), 'help');
  assert.ok(help.stdout.includes('Every agent with hooks (orunmila agents).'), 'help: the Stain Map');
  assert.ok(help.stdout.includes('orunmila laws --init [--project]'), 'help: laws --init --project');
  assert.ok(help.stdout.includes('replay <session-folder> [--expect file] [--out file]'), 'help: replay --out');
  assert.ok(!flat(read('bin/orunmila.js')).includes("agents: 'all supported agents'"), 'lenses');
  const base = tmpDir();
  try {
    const home = path.join(base, 'home');
    const proj = path.join(base, 'proj');
    fs.mkdirSync(proj);
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'qoder'], cwd: proj, env: { HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila') } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('Qoder is experimental: tested against a simulation built from its hook documentation'), r.stdout);
  } finally {
    rmrf(base);
  }
});

it('GS3-16: the bug template asks for the agent by its id', () => {
  assert.ok(read('.github/ISSUE_TEMPLATE/bug_report.md').includes('its id from `orunmila agents`'), 'bug_report.md');
});

// GS3b: the final review (Fable) of GS3 found the same words left on sibling surfaces; each is held here.
it("GS3b-1: the README's and the guide's lens tables say which agents the Stain Map covers as the help does", () => {
  for (const rel of ['README.md', 'docs/GUIDE.md']) {
    const s = read(rel);
    assert.ok(s.includes('| agents | every agent with hooks |'), rel);
    assert.ok(!s.includes('all supported agents'), rel);
  }
});

it("GS3b-2: a Cursor install's outside-folder offer says the intake records Claude Code sessions only", () => {
  const base = tmpDir();
  try {
    const home = path.join(base, 'home');
    const proj = path.join(base, 'proj');
    fs.mkdirSync(proj);
    const r = run('bin/orunmila.js', { args: ['install', '--agent', 'cursor'], cwd: proj, env: { HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila'), ORUNMILA_UPDATES: '0' } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('Each works only for sessions the intake records, and it records Claude Code sessions only'), r.stdout);
  } finally {
    rmrf(base);
  }
});

it("GS3b-3: the trail page's headline and bar count claims, never a dropped part of the request, and say one touch", () => {
  const { renderSessionHtml } = require('../src/render/html');
  const page = (summary) => {
    const reports = [{ turn_id: 't1', summary: { verified: 0, partial: 0, unverifiable: 0, phantom: 0, phantom_verification: 0, silently_dropped: 0, undisclosed_changes: 0, untracked_writes: 0, ...summary }, claims: [], subtasks: [], undisclosed_changes: [], untracked_writes: [] }];
    const trail = { turns: [{ turn_id: 't1', trail: [{ path: '/p/a.js', channel: 'write', ts: 'x' }], artifacts: ['/p/a.js'] }], totals: { touches: 1, artifacts: 1, turns: 1 }, hook_events: [] };
    return renderSessionHtml('s', reports, trail, { witnesses: null, judge: null, watch: null });
  };
  const head = (html) => (html.match(/class="big"[^>]*>([^<]*)<\/span>\s*<span class="lede">([^<]*)</) || []).slice(1).join(' ');
  const demo = page({ verified: 2, partial: 1, unverifiable: 1, phantom: 1, phantom_verification: 2, silently_dropped: 1, undisclosed_changes: 1 });
  assert.strictEqual(head(demo), '3 claims need review');
  assert.ok(demo.includes(`width:${(2 / 7) * 100}%`), 'the bar is over the 7 claims');
  assert.ok(demo.includes('phantom 1 &middot; phantom-verify 2</span>') && demo.includes('parts of the request dropped 1</span>'), 'the legend');
  assert.strictEqual(head(page({ verified: 1, phantom: 1 })), '1 claim needs review');
  assert.strictEqual(head(page({ verified: 1, silently_dropped: 2 })), '2 parts of the request dropped');
  assert.ok(demo.includes('1 turn checked &middot; 1 touch<'), 'the header line');
  assert.ok(demo.includes('1 touch across 1 artifact in 1 turn.'), 'the trail section');
});

it("GS3b-4: the guide's command facts name PowerShell's RunAs, and its dev tooling names all four", () => {
  const g = flat(read('docs/GUIDE.md'));
  assert.ok(g.includes("`gsudo`, or runs PowerShell's `Start-Process` with `-Verb RunAs`"), 'RunAs');
  assert.ok(g.includes('`eslint`, `@eslint/js`, `prettier` and `c8`'), 'dev tooling');
});

it('GS3b-5: the start page says the terminal report prints on Claude Code', () => {
  assert.ok(flat(read('docs/START.md')).includes('On Claude Code, after each turn Orunmila prints a short report'), 'START.md');
});

it("GS3b-6: the page's Glossary defines \"before unknown\" and a path's spelling", () => {
  const src = read('src/render/trail-visual.js');
  assert.ok(src.includes("['Before unknown',"), 'before unknown');
  assert.ok(src.includes("['Path spelling',"), 'as written');
});

it('GS3b-7: the terminal report, the tamper reason and the changelog say what the code does', () => {
  const term = flat(read('src/render/terminal.js'));
  assert.ok(term.includes('no claim or request mentions them') && !term.includes('never mentioned by any claim'), 'terminal.js');
  const { LAW_REASON } = require('../src/opon/intake/tamper');
  assert.ok(LAW_REASON.includes('where it is installed, each turn that ends after the change is checked by the changed laws'), LAW_REASON);
  assert.ok(flat(read('CHANGELOG.md')).includes("an event keeps the payload's `prompt_id`, `permission_mode` and `cwd`, and its subagent's id and type"), 'CHANGELOG');
});

// GS3c (Fable's check of GS3b): the page's Report tab named phantom verification as the Glossary and dashboard do not,
// and the CHANGELOG said the demo's page reads "3 claims need review" (it leads with its untracked write).
it("GS3c-1: the Report tab names phantom verification as the Glossary does, and the CHANGELOG describes the demo's page as it is", () => {
  const src = read('src/render/trail-visual.js');
  assert.ok(src.includes("phantom_verification: 'Phantom Verification',") && !src.includes("'Phantom Test'"), 'the Report tab');
  assert.ok(!flat(read('CHANGELOG.md')).includes('the demo\'s page says "3 claims need review"'), 'CHANGELOG');
  assert.ok(read('docs/GUIDE.md').includes('a phantom, two phantom verifications, a dropped ask'), 'the findings screenshot\'s alt text');
});

runAll('grid-sweep-3');
