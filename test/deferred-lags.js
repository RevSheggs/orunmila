// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/deferred-lags.js — what the 1.2.0 grid sweep and its final review found lagging and first deferred to 1.2.1,
 * then took into 1.2.0 at O's word (2026-12-10: "so that whats deferred goes out with 1.2.0"). Each is something a
 * user meets: a line install prints, a word on the trail page, a line of the help, a link in a shipped document, npm's
 * keywords, the README's list of releases, a field's description in the spec. Throwaway homes and project folders;
 * nothing installs into this repository.
 */

const { assert, fs, path, ROOT, tmpDir, rmrf, run, it, runAll } = require('./helpers');

const REPO_BLOB = 'https://github.com/RevSheggs/orunmila/blob/main/';

/** `orunmila install <args>` in a fresh home and project, with the environment given. */
function install(args, env) {
  const base = tmpDir();
  try {
    const home = path.join(base, 'h');
    const project = path.join(base, 'p');
    fs.mkdirSync(project, { recursive: true });
    return run('bin/orunmila.js', { args: ['install', ...args], cwd: project, env: { HOME: home, USERPROFILE: home, ORUNMILA_HOME: path.join(home, '.orunmila'), ...env } });
  } finally {
    rmrf(base);
  }
}

it("L1: install for an agent with no hooks says why once, not with the agent's name twice ('Aider: Aider has no hook system')", () => {
  const { REGISTRY } = require('../src/capture/agents');
  const hookless = Object.values(REGISTRY).filter((a) => a.hookless);
  assert.ok(hookless.length >= 2, hookless.map((a) => a.id).join(' '));
  for (const a of hookless) {
    const r = install(['--agent', a.id], {});
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const first = r.stdout.split('\n')[0];
    assert.strictEqual(first, `${a.hookless}, so there is nothing for Orunmila to install into, and nothing was written.`, first);
  }
});

it('L2: install says the daily update check is off where ORUNMILA_UPDATES=0 overrides the switch it sets; with the variable unset, that it is on', () => {
  const off = install(['--claude-version', 'unknown'], { ORUNMILA_UPDATES: '0' });
  assert.strictEqual(off.status, 0, off.stdout + off.stderr);
  assert.ok(!off.stdout.includes('Daily updates are on'), off.stdout);
  assert.ok(off.stdout.includes('ORUNMILA_UPDATES=0'), off.stdout);
  const on = install(['--claude-version', 'unknown'], { ORUNMILA_UPDATES: '' });
  assert.strictEqual(on.status, 0, on.stdout + on.stderr);
  assert.ok(on.stdout.includes('Daily updates are on'), on.stdout);
});

it('L3: a one-line change reads "1 line" on the trail page, never "1 lines"', () => {
  const { renderTrailEntry } = require('../src/render/html');
  const one = renderTrailEntry({ channel: 'write', path: 'a.js', key: 'a.js', diff_volume: 1 });
  assert.ok(one.includes('1 line)') && !one.includes('1 lines'), one);
  assert.ok(renderTrailEntry({ channel: 'write', path: 'a.js', key: 'a.js', diff_volume: 2 }).includes('2 lines'));
});

it('L4: the help names json --out, says where feedback-import writes, and names no internal phase', () => {
  const help = run('bin/orunmila.js', { args: ['--help'] }).stdout;
  const lines = help.split('\n');
  // an entry is its line and the lines under it indented past the command column
  const line = (start) => {
    const i = lines.findIndex((l) => l.startsWith(start));
    if (i < 0) return '';
    let j = i + 1;
    while (j < lines.length && lines[j].startsWith(' '.repeat(40))) j++;
    return lines.slice(i, j).join(' ');
  };
  assert.ok(line('  orunmila json [').includes('[--out path]'), line('  orunmila json ['));
  assert.ok(line('  orunmila feedback-import').includes('clone'), line('  orunmila feedback-import'));
  assert.ok(!line('  orunmila feedback-import').includes('those cases'), line('  orunmila feedback-import'));
  assert.ok(!/\(Phase [0-9]+\)/.test(help), 'a phase is the build\'s word, not the user\'s');
});

/** Every file the package ships, by package.json's `files` (and package.json itself), with / separators. */
function shippedFiles() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const out = new Set(['package.json']);
  const walk = (rel) => {
    const abs = path.join(ROOT, ...rel.split('/'));
    if (!fs.existsSync(abs)) return;
    if (fs.statSync(abs).isDirectory()) {
      out.add(rel);
      for (const f of fs.readdirSync(abs)) walk(`${rel}/${f}`);
    } else out.add(rel);
  };
  for (const f of pkg.files) walk(f.replace(/\/$/, ''));
  return out;
}

it("L5: every relative link in a shipped document reaches a shipped file (an image, a file in the repository); anything else links to GitHub's copy", () => {
  const shipped = shippedFiles();
  const mds = [...shipped].filter((f) => f.endsWith('.md'));
  assert.ok(mds.length >= 16, mds.join(' '));
  const dead = [];
  let links = 0;
  for (const f of mds) {
    fs.readFileSync(path.join(ROOT, ...f.split('/')), 'utf8').split('\n').forEach((l, i) => {
      for (const m of l.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const t = m[2];
        if (/^[a-z]+:/i.test(t) || t.startsWith('#')) continue;
        links++;
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), t.split('#')[0])).replace(/\/$/, '');
        if (shipped.has(target)) continue;
        if (m[1] && fs.existsSync(path.join(ROOT, ...target.split('/')))) continue; // an image GitHub shows from the repository
        dead.push(`${f}:${i + 1} ${t}`);
      }
    });
  }
  assert.ok(links >= 30, `${links} relative links read`);
  assert.deepStrictEqual(dead, [], 'a link the package does not ship, from a shipped document');
  // The issues file is in the repository only: a shipped document names it by its address on GitHub (the changelog is
  // history, as in GS2; its links are held above).
  for (const f of mds.filter((x) => x !== 'CHANGELOG.md')) {
    const text = fs.readFileSync(path.join(ROOT, ...f.split('/')), 'utf8')
      .replace(/\[[^\]]*\]\(([^)\s]+)\)/g, (all, t) => (t.startsWith(`${REPO_BLOB}review/ISSUES.md`) ? '' : all)) // a link to GitHub's copy
      .split(`${REPO_BLOB}review/ISSUES.md`)
      .join('');
    assert.ok(!text.includes('review/ISSUES.md'), `${f}: review/ISSUES.md named without its GitHub address`);
  }
});

it("L6: npm's keywords name every agent Orunmila knows by its --agent id (but the generic one)", () => {
  const { REGISTRY } = require('../src/capture/agents');
  const keywords = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).keywords;
  assert.deepStrictEqual(Object.keys(REGISTRY).filter((id) => id !== 'generic' && !keywords.includes(id)), []);
});

it("L7: the README's What's new has one line for each release since 1.0.0, 1.1.1 among them, each with the changelog's date", () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const lines = readme.split('\n');
  const head = lines.indexOf("## What's new");
  assert.ok(head > 0);
  const end = lines.findIndex((l, i) => i > head && l.startsWith('## '));
  const section = lines.slice(head, end).join('\n');
  const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const releases = [...changelog.matchAll(/^## \[([0-9]+\.[0-9]+\.[0-9]+)\] — ([0-9-]+)$/gm)].filter((m) => Number(m[1].split('.')[0]) >= 1);
  assert.ok(releases.length >= 5, releases.map((m) => m[1]).join(' '));
  for (const [, v, date] of releases) assert.ok(section.includes(`**${v} (${date}):**`), `${v} (${date}) in What's new`);
});

it("L8: the spec says which Claude Code an Interrupt's values come from, not only the Agent SDK's version", () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, 'spec', 'mark.schema.json'), 'utf8'));
  const d = s.definitions.detail.properties.interrupt.description;
  assert.ok(d.includes('Claude Code 2.1.337') && d.includes('2.1.335'), d);
});

it("L9: the PRD's header note says its own Status and License lines are from its writing", () => {
  const note = fs.readFileSync(path.join(ROOT, 'docs', 'PRD.md'), 'utf8').split('\n# ')[0].replace(/\n> ?/g, ' ');
  assert.ok(note.includes('"Status: draft, ready to build from"') && note.includes('"License target: MIT, fully free, no paid tier"'), note);
});

runAll('deferred-lags');
