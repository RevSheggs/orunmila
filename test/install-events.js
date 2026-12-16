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
// E3a (1.2.0): with a version known, the recorder's events follow, in the hooks reference's order (claude-events.js).
const { RECORDED, recordedFor } = require('../src/capture/claude-events');

function machine() {
  const base = fs.realpathSync(tmpDir());
  const m = { base, home: path.join(base, 'home'), proj: path.join(base, 'proj') };
  for (const d of [m.home, m.proj]) fs.mkdirSync(d, { recursive: true });
  m.data = path.join(m.home, '.orunmila');
  m.settings = path.join(m.proj, '.claude', 'settings.json');
  m.stopCmd = `node "${path.join(m.data, 'bin', 'orunmila-start.js')}" src/capture/claude-code/stop.js`;
  m.recCmd = `node "${path.join(m.data, 'bin', 'orunmila-start.js')}" src/capture/claude-code/record-event.js`;
  m.senderCmd = `node "${path.join(m.data, 'bin', 'orunmila-start.js')}" src/capture/claude-code/intake-send.js`;
  return m;
}
// Item 2 (step 1.7): Claude Code's settings for the folder are read by install --intake and status; the user's and the
// managed ones are this machine's throwaway folders, never the real ones.
const claudeEnv = (m) => ({ CLAUDE_CONFIG_DIR: path.join(m.home, '.claude'), ORUNMILA_CLAUDE_MANAGED_DIR: path.join(m.base, 'managed') });
function install(m, { version, args = [], env = {} } = {}) {
  const e = { ...process.env, HOME: m.home, USERPROFILE: m.home, ORUNMILA_HOME: m.data, ORUNMILA_INTAKE_PORT: '0', ...claudeEnv(m), ...env };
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
    assert.deepStrictEqual(Object.keys(s.hooks), [...BASE_EVENTS, 'StopFailure', 'Interrupt', ...RECORDED]);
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
    assert.deepStrictEqual(Object.keys(read(m).hooks), [...BASE_EVENTS, 'StopFailure', ...recordedFor('2.1.100').wire]);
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
    assert.deepStrictEqual(after, { ...before, StopFailure: [m.stopCmd], Interrupt: [m.stopCmd], ...Object.fromEntries(RECORDED.map((ev) => [ev, [m.recCmd]])) });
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
    assert.deepStrictEqual(Object.keys(read(m).hooks), [...BASE_EVENTS, 'StopFailure', 'Interrupt', ...RECORDED]);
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
    assert.deepStrictEqual(Object.keys(read(m).hooks), [...BASE_EVENTS, 'StopFailure', 'Interrupt', ...RECORDED]);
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

function status(m, version, env = {}) {
  return spawnSync(process.execPath, [BIN, 'status'], { cwd: m.proj, encoding: 'utf8', env: { ...process.env, HOME: m.home, USERPROFILE: m.home, ORUNMILA_HOME: m.data, ORUNMILA_CLAUDE_VERSION: version, ...claudeEnv(m), ...env } });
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

// S5b (1.2.0, D-S5-INST, D-S5-CH): `orunmila install --intake` sends StopFailure and Interrupt to the intake, by the
// command sender (LD140's rule for an event not measured over HTTP), only for a Claude Code version known to have each.
const INTAKE_COMMAND = ['SessionStart', 'PostToolUseFailure', 'SessionEnd'];
const INTAKE_HTTP = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'];

it('S5b: install --intake for 2.1.336 sends StopFailure and Interrupt by the command sender, beside the seven events as before; run again, not a byte changes', () => {
  const m = machine();
  try {
    const r = install(m, { version: '2.1.336', args: ['--intake'] });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const s = read(m);
    assert.deepStrictEqual(Object.keys(s.hooks), [...INTAKE_COMMAND, ...INTAKE_HTTP, 'StopFailure', 'Interrupt']);
    for (const ev of ['StopFailure', 'Interrupt']) assert.deepStrictEqual(s.hooks[ev], [{ matcher: '*', hooks: [{ type: 'command', command: m.senderCmd }] }], ev);
    for (const ev of INTAKE_HTTP) assert.strictEqual(s.hooks[ev][0].hooks[0].type, 'http', ev);
    assert.ok(r.stdout.includes('the command sender for SessionStart, PostToolUseFailure, SessionEnd, StopFailure, Interrupt'), r.stdout);
    assert.ok(r.stdout.includes('2.1.336'), r.stdout);
    const bytes = fs.readFileSync(m.settings, 'utf8');
    assert.strictEqual(install(m, { version: '2.1.336', args: ['--intake'] }).status, 0);
    assert.strictEqual(fs.readFileSync(m.settings, 'utf8'), bytes, 'run again: the same file');
  } finally {
    rmrf(m.base);
  }
});

it("S5b: install --intake for 2.1.100 sends StopFailure and not Interrupt, and takes Orunmila's own Interrupt hooks out (the Stain Map's too), keeping the user's own", () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336' }).status, 0);
    assert.strictEqual(install(m, { version: '2.1.336', args: ['--intake'] }).status, 0);
    const s = read(m);
    s.hooks.Interrupt.push({ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] });
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    const r = install(m, { version: '2.1.100', args: ['--intake'] });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const c = commandsOf(read(m));
    assert.deepStrictEqual(c.Interrupt, ['echo mine']);
    assert.deepStrictEqual(c.StopFailure, [m.stopCmd, m.senderCmd], 'what 2.1.100 has stays, the Stain Map\'s and the intake\'s');
    assert.ok(r.stdout.includes("Taken out (this Claude Code has no such event): Orunmila's Interrupt."), r.stdout);
    assert.ok(r.stdout.includes('the command sender for SessionStart, PostToolUseFailure, SessionEnd, StopFailure\n'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S5b: install --intake with the version unknown sends neither new event, keeps the ones an earlier run wrote, and says how to add them', () => {
  const m = machine();
  try {
    const r = install(m, { version: 'unknown', args: ['--intake'] });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(Object.keys(read(m).hooks), [...INTAKE_COMMAND, ...INTAKE_HTTP]);
    assert.ok(r.stdout.includes('orunmila install --intake --claude-version X.Y.Z'), r.stdout);
    assert.strictEqual(install(m, { version: '2.1.336', args: ['--intake'] }).status, 0);
    const known = commandsOf(read(m));
    const again = install(m, { version: 'unknown', args: ['--intake'] });
    assert.strictEqual(again.status, 0, again.stdout + again.stderr);
    assert.deepStrictEqual(commandsOf(read(m)), known, 'an unknown version takes nothing out');
    assert.ok(again.stdout.includes('the command sender for SessionStart, PostToolUseFailure, SessionEnd, StopFailure, Interrupt\n'), again.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S5b: install --intake with a --claude-version that is not a version is refused, exit 2, before anything is written', () => {
  const m = machine();
  try {
    const bad = install(m, { version: '2.1.336', args: ['--intake', '--claude-version', 'latest'] });
    assert.strictEqual(bad.status, 2, bad.stdout + bad.stderr);
    assert.ok(!fs.existsSync(m.settings), 'no settings written');
    assert.ok(!fs.existsSync(path.join(m.data, 'runtime')), "nothing in Orunmila's home");
  } finally {
    rmrf(m.base);
  }
});

it("S5d: uninstall takes the intake's StopFailure and Interrupt senders out with the rest of Orunmila's, and keeps a user's own hook on them", () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336', args: ['--intake'] }).status, 0);
    const s = read(m);
    s.hooks.Interrupt.push({ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] });
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    const r = spawnSync(process.execPath, [BIN, 'uninstall'], { cwd: m.proj, encoding: 'utf8', env: { ...process.env, HOME: m.home, USERPROFILE: m.home, ORUNMILA_HOME: m.data } });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(read(m).hooks, { Interrupt: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }] });
  } finally {
    rmrf(m.base);
  }
});

it('S5b (status): a file with the intake alone gets the version line: an event the version has that the intake does not receive names install --intake (exit 0); one it lacks exits 1, naming install --intake', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: 'unknown', args: ['--intake'] }).status, 0);
    const r = status(m, '2.1.336');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('  Claude Code: 2.1.336 (ORUNMILA_CLAUDE_VERSION); StopFailure and Interrupt not wired\n'), r.stdout);
    assert.ok(r.stdout.includes('  This version has StopFailure and Interrupt, which the intake does not receive here: orunmila install --intake adds them.\n'), r.stdout);
    assert.strictEqual(install(m, { version: '2.1.336', args: ['--intake'] }).status, 0);
    const old = status(m, '2.1.100');
    assert.strictEqual(old.status, 1, old.stdout + old.stderr);
    assert.ok(old.stdout.includes('Orunmila hooks Interrupt, which Claude Code 2.1.100 does not have') && old.stdout.includes('orunmila install --intake takes it out.'), old.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S5b (status, fixes S4c): for 2.0.55, install is named for the two events it takes out, and PostToolUseFailure, which every install writes, says to update Claude Code', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336' }).status, 0);
    const r = status(m, '2.0.55');
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    // F4 (Fable's D10): Claude Code warns about an event it lacks and skips it; it does not refuse the file.
    assert.ok(r.stdout.includes(': it warns about each in this settings file and skips it. orunmila install takes StopFailure and Interrupt out. PostToolUseFailure is written at every install: update Claude Code to 2.0.56 or later.\n'), r.stdout);
    const one = status(m, '2.1.100');
    assert.ok(one.stdout.includes(': it warns about each in this settings file and skips it. orunmila install takes it out.\n'), one.stdout);
  } finally {
    rmrf(m.base);
  }
});

it('S5b (status): the intake alone with the version unknown names install --intake to check it; the Closeout Gate alone gets no version line', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: 'unknown', args: ['--intake'] }).status, 0);
    const u = status(m, 'unknown');
    assert.strictEqual(u.status, 0, u.stdout + u.stderr);
    assert.ok(u.stdout.includes('StopFailure and Interrupt not wired, not checked against a version (orunmila install --intake --claude-version X.Y.Z)\n'), u.stdout);
    const g = machine();
    try {
      assert.strictEqual(install(g, { version: '2.1.336', args: ['--gate-only'] }).status, 0);
      const r = status(g, '2.1.336');
      assert.ok(r.stdout.includes('Closeout Gate'), r.stdout);
      assert.ok(!r.stdout.includes('  Claude Code: '), r.stdout);
    } finally {
      rmrf(g.base);
    }
  } finally {
    rmrf(m.base);
  }
});

it('S5b (status): with the Stain Map wired and the intake not, each route is read alone: the intake is named, the Stain Map is not', () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336' }).status, 0);
    assert.strictEqual(install(m, { version: 'unknown', args: ['--intake'] }).status, 0);
    const r = status(m, '2.1.336');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('  Claude Code: 2.1.336 (ORUNMILA_CLAUDE_VERSION); StopFailure and Interrupt wired\n'), r.stdout);
    assert.ok(r.stdout.includes('which the intake does not receive here: orunmila install --intake adds them.'), r.stdout);
    assert.ok(!r.stdout.includes('which Orunmila does not hook here'), r.stdout);
  } finally {
    rmrf(m.base);
  }
});

// Item 2 of the 10 Dec list (step 1.7 of the 2026-12-16 plan, LD528): under Claude Code's sandbox an HTTP hook to a host
// its sandbox.network.allowedDomains does not list is dropped, with nothing said (five real sessions, Claude Code
// 2.1.341, macOS); command hooks run outside the sandbox. So a session there was recorded with no prompt.
const PORT = { ORUNMILA_INTAKE_PORT: '47390' };
const put = (file, v) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(v));
};
const SANDBOXED = "  No HTTP hook: Claude Code's sandbox is on here (sandbox.enabled in FILE), and it drops an HTTP hook to a host its sandbox.network.allowedDomains does not list, with nothing said (checked with Claude Code 2.1.341). So every event goes by the command sender, which runs outside the sandbox. It records the same, but no session is pinned to the claude process, so a payload another program sends for a session is not told apart.\n  To keep the HTTP hooks: add \"127.0.0.1:47390\" to sandbox.network.allowedDomains (the agent's sandboxed commands can then reach the intake's port too), then run orunmila install --intake again. Orunmila never changes your sandbox.\n";

it("item 2: under Claude Code's sandbox (any settings file the folder loads, by Claude Code's order) install --intake sends every event by the command sender, with no HTTP hook, and says what that costs and how to keep HTTP; with the intake's host allowed, or no sandbox, HTTP as before", () => {
  const m = machine();
  try {
    const local = path.join(m.proj, '.claude', 'settings.local.json');
    const user = path.join(m.home, '.claude', 'settings.json');
    const managed = path.join(m.base, 'managed', 'managed-settings.json');
    put(local, { sandbox: { enabled: true } });
    const r = install(m, { version: '2.1.336', args: ['--intake'], env: PORT });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const s = read(m);
    assert.deepStrictEqual(Object.keys(s.hooks), [...INTAKE_COMMAND, ...INTAKE_HTTP, 'StopFailure', 'Interrupt'], 'the same events, in the same order');
    for (const ev of Object.keys(s.hooks)) assert.deepStrictEqual(s.hooks[ev], [{ matcher: '*', hooks: [{ type: 'command', command: m.senderCmd }] }], ev);
    assert.ok(r.stdout.includes('  the command sender for SessionStart, PostToolUseFailure, SessionEnd, UserPromptSubmit, PreToolUse, PostToolUse, Stop, StopFailure, Interrupt\n'), r.stdout);
    assert.ok(r.stdout.includes(SANDBOXED.replace('FILE', local)), r.stdout);
    assert.ok(!r.stdout.includes('HTTP hooks to'), r.stdout);
    // The intake's host on the sandbox's list (the user's file; the lists merge): HTTP again, each earlier sender replaced.
    put(user, { sandbox: { network: { allowedDomains: ['127.0.0.1:47390'] } } });
    const a = install(m, { version: '2.1.336', args: ['--intake'], env: PORT });
    assert.strictEqual(a.status, 0, a.stdout + a.stderr);
    for (const ev of INTAKE_HTTP) assert.deepStrictEqual(read(m).hooks[ev], [{ matcher: '*', hooks: [{ type: 'http', url: 'http://127.0.0.1:47390/hook', timeout: 2 }] }], ev);
    assert.ok(a.stdout.includes(`  Claude Code's sandbox is on here (sandbox.enabled in ${local}), and ${user} lets the intake's host through (sandbox.network.allowedDomains), so the HTTP hooks reach it.\n`), a.stdout);
    // Another port is not the intake's.
    put(user, { sandbox: { network: { allowedDomains: ['127.0.0.1:1'] } } });
    assert.strictEqual(commandsOf(((x) => (assert.strictEqual(x.status, 0), read(m)))(install(m, { version: '2.1.336', args: ['--intake'], env: PORT }))).Stop.join(), m.senderCmd);
    // A managed file outranks the folder's: off there is off.
    put(managed, { sandbox: { enabled: false } });
    const off = install(m, { version: '2.1.336', args: ['--intake'], env: PORT });
    assert.strictEqual(read(m).hooks.Stop[0].hooks[0].type, 'http');
    assert.ok(!off.stdout.includes("Claude Code's sandbox") && off.stdout.includes('  HTTP hooks to http://127.0.0.1:47390/hook for'), off.stdout);
    // On in the managed file alone, named as the file.
    fs.rmSync(local);
    put(managed, { sandbox: { enabled: true } });
    const on = install(m, { version: '2.1.336', args: ['--intake'], env: PORT });
    assert.ok(on.stdout.includes(SANDBOXED.replace('FILE', managed)), on.stdout);
  } finally {
    rmrf(m.base);
  }
});

it("item 2 (status): the intake's HTTP hooks where Claude Code's sandbox drops them are named in red, with the file that turns it on and both ways out, and exit 1; the intake's host allowed, or the hooks by the command sender: nothing named", () => {
  const m = machine();
  try {
    assert.strictEqual(install(m, { version: '2.1.336', args: ['--intake'], env: PORT }).status, 0);
    const s = read(m);
    s.sandbox = { enabled: true };
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    const r = status(m, '2.1.336');
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    assert.ok(
      r.stdout.includes(`  \x1b[31mClaude Code's sandbox is on here (sandbox.enabled in ${m.settings}), and it drops the intake's HTTP hooks in ${m.settings}\x1b[0m, with nothing said: 127.0.0.1:47390 is not in sandbox.network.allowedDomains, so no prompt, tool call or turn end of a session here reaches the intake. Run orunmila install --intake again (it then sends every event by the command sender), or add "127.0.0.1:47390" to sandbox.network.allowedDomains.\n`),
      r.stdout,
    );
    s.sandbox.network = { allowedDomains: ['127.0.0.1'] };
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    const ok = status(m, '2.1.336');
    assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
    assert.ok(!ok.stdout.includes("Claude Code's sandbox"), ok.stdout);
    delete s.sandbox.network;
    fs.writeFileSync(m.settings, JSON.stringify(s, null, 2));
    assert.strictEqual(install(m, { version: '2.1.336', args: ['--intake'], env: PORT }).status, 0);
    const sent = status(m, '2.1.336');
    assert.strictEqual(sent.status, 0, sent.stdout + sent.stderr);
    assert.ok(!sent.stdout.includes('drops'), sent.stdout);
  } finally {
    rmrf(m.base);
  }
});

runAll('install-events');
