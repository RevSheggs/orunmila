// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/install-events.js — S4b (hook round 1.2.0, D-INST, D-SYNC): `orunmila install` writes StopFailure and Interrupt,
 * each to stop.js through the starter, only for a Claude Code version known to have it; an install run again over
 * Orunmila's own hooks (the upgrade) adds what the version has and takes out Orunmila's own entries on an event it
 * lacks; an unknown version changes neither and says how to add them. A throwaway project and home; the version is
 * given by ORUNMILA_CLAUDE_VERSION, by --claude-version, or by a fake `claude` on PATH.
 */

const { spawnSync } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll, WINDOWS } = require('./helpers');

const BIN = path.join(ROOT, 'bin', 'orunmila.js');
const BASE_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop'];

function machine() {
  const base = fs.realpathSync(tmpDir());
  const m = { base, home: path.join(base, 'home'), proj: path.join(base, 'proj') };
  for (const d of [m.home, m.proj]) fs.mkdirSync(d, { recursive: true });
  m.data = path.join(m.home, '.orunmila');
  m.settings = path.join(m.proj, '.claude', 'settings.json');
  m.stopCmd = `node "${path.join(m.data, 'bin', 'orunmila-start.js')}" src/capture/claude-code/stop.js`;
  return m;
}
function install(m, { version, args = [], env = {} } = {}) {
  const e = { ...process.env, HOME: m.home, USERPROFILE: m.home, ORUNMILA_HOME: m.data, ORUNMILA_INTAKE_PORT: '0', ...env };
  if (version !== undefined) e.ORUNMILA_CLAUDE_VERSION = version;
  return spawnSync(process.execPath, [BIN, 'install', ...args], { cwd: m.proj, encoding: 'utf8', env: e });
}
const read = (m) => JSON.parse(fs.readFileSync(m.settings, 'utf8'));
/** Each event's command hooks, as [event, [commands]] in the file's order. */
const commandsOf = (s) => Object.fromEntries(Object.entries(s.hooks || {}).map(([ev, es]) => [ev, es.flatMap((e) => (e.hooks || []).map((h) => h.command || h.url))]));

it('S4b: a fresh install for Claude Code 2.1.336 writes StopFailure and Interrupt, each one entry running stop.js through the starter, beside the five as before', () => {
  const m = machine();
  try {
    const r = install(m, { version: '2.1.336' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const s = read(m);
    assert.deepStrictEqual(Object.keys(s.hooks), [...BASE_EVENTS, 'StopFailure', 'Interrupt']);
    for (const ev of ['StopFailure', 'Interrupt']) assert.deepStrictEqual(s.hooks[ev], [{ matcher: '*', hooks: [{ type: 'command', command: m.stopCmd }] }], ev);
    assert.ok(r.stdout.includes('2.1.336'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S4b: a fresh install for 2.1.100 writes StopFailure and not Interrupt (from 2.1.335), and says so', () => {
  const m = machine();
  try {
    const r = install(m, { version: '2.1.100' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(Object.keys(read(m).hooks), [...BASE_EVENTS, 'StopFailure']);
    assert.ok(r.stdout.includes('2.1.335'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S4b: with the version unknown, a fresh install writes the five events as before, neither new one, and says how to add them (--claude-version)', () => {
  const m = machine();
  try {
    const r = install(m, { version: 'unknown' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(Object.keys(read(m).hooks), BASE_EVENTS);
    assert.ok(r.stdout.includes('orunmila install --claude-version'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S4b: install run again for 2.1.336 over an install made with the version unknown adds StopFailure and Interrupt, touches nothing else, and a third run changes no byte', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: 'unknown' }).status, 0);
    const before = commandsOf(read(m));
    const r = install(m, { version: '2.1.336' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const after = commandsOf(read(m));
    assert.deepStrictEqual(after, { ...before, StopFailure: [m.stopCmd], Interrupt: [m.stopCmd] });
    const bytes = fs.readFileSync(m.settings, 'utf8');
    const again = install(m, { version: '2.1.336' });
    assert.strictEqual(again.status, 0, again.stdout + again.stderr);
    assert.strictEqual(fs.readFileSync(m.settings, 'utf8'), bytes, 'nothing to add, nothing written');
    assert.ok(again.stdout.includes('No hook was added'), again.stdout);
  } finally {
    rmrf(m.base);
  }
});

it("S4b: install run again for an older Claude Code takes Orunmila's own Interrupt entry out and keeps the user's own Interrupt hook; with the version unknown it changes neither", () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336' }).status, 0);
    const s = read(m);
    s.hooks.Interrupt.push({ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] });
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    const unknown = install(m, { version: 'unknown' });
    assert.strictEqual(unknown.status, 0, unknown.stdout + unknown.stderr);
    assert.deepStrictEqual(commandsOf(read(m)).Interrupt, [m.stopCmd, 'echo mine'], 'an unknown version takes nothing out');
    const older = install(m, { version: '2.1.100' });
    assert.strictEqual(older.status, 0, older.stdout + older.stderr);
    const c = commandsOf(read(m));
    assert.deepStrictEqual(c.Interrupt, ['echo mine']);
    assert.deepStrictEqual(c.StopFailure, [m.stopCmd], 'what 2.1.100 has stays');
    for (const ev of BASE_EVENTS) assert.ok(c[ev] && c[ev].length, ev);
  } finally {
    rmrf(m.base);
  }
});

it('S4b: --claude-version wins over ORUNMILA_CLAUDE_VERSION; a value that is not a version is refused, exit 2, before anything is written', () => {
  const m = machine();
  try {
    const r = install(m, { version: 'unknown', args: ['--claude-version', '2.1.336'] });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(Object.keys(read(m).hooks), [...BASE_EVENTS, 'StopFailure', 'Interrupt']);
    const m2 = machine();
    try {
      for (const args of [['--claude-version', 'latest'], ['--claude-version']]) {
        const bad = install(m2, { version: '2.1.336', args });
        assert.strictEqual(bad.status, 2, `${args.join(' ')}: ${bad.stdout}${bad.stderr}`);
        assert.ok(!fs.existsSync(m2.settings), 'no settings written');
        assert.ok(!fs.existsSync(path.join(m2.data, 'runtime')), "nothing in Orunmila's home");
      }
    } finally {
      rmrf(m2.base);
    }
  } finally {
    rmrf(m.base);
  }
});

it('S4b (every OS): with neither set, install reads `claude --version` from PATH: a fake claude 2.1.340 gets both events', () => {
  const m = machine();
  const bin = path.join(m.base, 'fake-bin');
  fs.mkdirSync(bin);
  if (WINDOWS) fs.writeFileSync(path.join(bin, 'claude.cmd'), '@echo off\r\necho 2.1.340 (Claude Code)\r\n');
  else fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho "2.1.340 (Claude Code)"\n', { mode: 0o755 });
  try {
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (k.toUpperCase() !== 'PATH' && k !== 'ORUNMILA_CLAUDE_VERSION') env[k] = v;
    env.PATH = bin;
    const r = spawnSync(process.execPath, [BIN, 'install'], { cwd: m.proj, encoding: 'utf8', env: { ...env, HOME: m.home, USERPROFILE: m.home, ORUNMILA_HOME: m.data, ORUNMILA_INTAKE_PORT: '0' } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(Object.keys(read(m).hooks), [...BASE_EVENTS, 'StopFailure', 'Interrupt']);
    assert.ok(r.stdout.includes('2.1.340'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S4d: uninstall takes out the StopFailure and Interrupt entries install wrote, with the rest of Orunmila\'s, and keeps a user\'s own hook on them', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336' }).status, 0);
    const s = read(m);
    s.hooks.StopFailure.push({ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] });
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    const r = spawnSync(process.execPath, [BIN, 'uninstall'], { cwd: m.proj, encoding: 'utf8', env: { ...process.env, HOME: m.home, USERPROFILE: m.home, ORUNMILA_HOME: m.data } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(read(m).hooks, { StopFailure: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }] });
  } finally {
    rmrf(m.base);
  }
});

function status(m, version) {
  return spawnSync(process.execPath, [BIN, 'status'], { cwd: m.proj, encoding: 'utf8', env: { ...process.env, HOME: m.home, USERPROFILE: m.home, ORUNMILA_HOME: m.data, ORUNMILA_CLAUDE_VERSION: version } });
}

it('S4c: status names the Claude Code version and the two events wired; exit 0', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336' }).status, 0);
    const r = status(m, '2.1.336');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('  Claude Code: 2.1.336 (ORUNMILA_CLAUDE_VERSION); StopFailure and Interrupt wired\n'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S4c: an install made with the version unknown, read by status for 2.1.336, names both events as this version\'s and not hooked, with install to add them; exit 0', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: 'unknown' }).status, 0);
    const r = status(m, '2.1.336');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('  This version has StopFailure and Interrupt, which Orunmila does not hook here: orunmila install adds them.\n'), r.stdout);
    const u = status(m, 'unknown');
    assert.strictEqual(u.status, 0, u.stdout + u.stderr);
    assert.ok(u.stdout.includes('  Claude Code: unknown (ORUNMILA_CLAUDE_VERSION=unknown); StopFailure and Interrupt not wired, not checked against a version'), u.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S4c: Orunmila hooking an event the found version lacks (Interrupt for 2.1.100, PostToolUseFailure for 2.0.55) is named and exits 1', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336' }).status, 0);
    const r = status(m, '2.1.100');
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('Orunmila hooks Interrupt, which Claude Code 2.1.100 does not have'), r.stdout);
    const old = status(m, '2.0.55');
    assert.strictEqual(old.status, 1, old.stdout + old.stderr);
    assert.ok(old.stdout.includes('Orunmila hooks PostToolUseFailure and StopFailure and Interrupt, which Claude Code 2.0.55 does not have'), old.stdout);
  } finally {
    rmrf(m.base);
  }
});

it("S4c: a user's own Interrupt hook, read by status for 2.1.100, is not Orunmila's: nothing named, exit 0", () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: 'unknown' }).status, 0);
    const s = read(m);
    s.hooks.Interrupt = [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }];
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    const r = status(m, '2.1.100');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('  Claude Code: 2.1.100 (ORUNMILA_CLAUDE_VERSION); StopFailure and Interrupt not wired\n'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

runAll('install-events');
