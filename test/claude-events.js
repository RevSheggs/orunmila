// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/claude-events.js — S4a (hook round 1.2.0, D-INST, D-VER): which hook events a Claude Code version has, and how
 * install and status learn the version: `--claude-version`, else ORUNMILA_CLAUDE_VERSION, else `claude --version` from
 * PATH. The PATH case runs a fake `claude` in a throwaway folder (`claude` on macOS and Linux, `claude.cmd` on Windows,
 * which cmd.exe finds as it finds npm's shim), made only of shell built-ins, with PATH replaced by that folder alone.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, WINDOWS } = require('./helpers');
const ev = require('../src/capture/claude-events');

it('S4a: parseVersion takes the leading x.y.z of `claude --version`, and nothing else', () => {
  assert.strictEqual(ev.parseVersion('2.1.336 (Claude Code)\n'), '2.1.336');
  assert.strictEqual(ev.parseVersion('  2.10.0\r\n'), '2.10.0');
  for (const bad of ['', 'Claude Code', 'v2.1.3', '2.1', 'unknown', null, undefined, 42]) assert.strictEqual(ev.parseVersion(bad), null, String(bad));
});

it('S4a: atLeast compares each part as a number, so 2.10.0 is after 2.9.9', () => {
  assert.strictEqual(ev.atLeast('2.1.335', '2.1.335'), true);
  assert.strictEqual(ev.atLeast('2.1.334', '2.1.335'), false);
  assert.strictEqual(ev.atLeast('2.10.0', '2.9.9'), true);
  assert.strictEqual(ev.atLeast('3.0.0', '2.1.335'), true);
  assert.strictEqual(ev.atLeast('2.0.99', '2.1.0'), false);
});

it('S4a: the first Claude Code with each event, as bisected over the SDK packages: PostToolUseFailure 2.0.56, StopFailure 2.1.78, Interrupt 2.1.335; only the last two are written by version', () => {
  assert.deepStrictEqual(ev.FLOORS, { PostToolUseFailure: '2.0.56', StopFailure: '2.1.78', Interrupt: '2.1.335' });
  assert.deepStrictEqual(ev.GATED, ['StopFailure', 'Interrupt']);
});

it('S4a: gatedFor splits the version-gated events into those this version has and those it lacks; an unknown version wires none and knows of none it lacks', () => {
  assert.deepStrictEqual(ev.gatedFor('2.1.336'), { known: true, wire: ['StopFailure', 'Interrupt'], lacks: [] });
  assert.deepStrictEqual(ev.gatedFor('2.1.335'), { known: true, wire: ['StopFailure', 'Interrupt'], lacks: [] });
  assert.deepStrictEqual(ev.gatedFor('2.1.334'), { known: true, wire: ['StopFailure'], lacks: ['Interrupt'] });
  assert.deepStrictEqual(ev.gatedFor('2.1.77'), { known: true, wire: [], lacks: ['StopFailure', 'Interrupt'] });
  assert.deepStrictEqual(ev.gatedFor(null), { known: false, wire: [], lacks: [] });
});

it('S4a: lacksEvent names an event a known version does not have: the gated ones, and PostToolUseFailure before 2.0.56; never an event outside the table, never for an unknown version', () => {
  assert.strictEqual(ev.lacksEvent('2.1.334', 'Interrupt'), true);
  assert.strictEqual(ev.lacksEvent('2.1.335', 'Interrupt'), false);
  assert.strictEqual(ev.lacksEvent('2.0.55', 'PostToolUseFailure'), true);
  assert.strictEqual(ev.lacksEvent('2.0.56', 'PostToolUseFailure'), false);
  assert.strictEqual(ev.lacksEvent('1.0.0', 'Stop'), false);
  assert.strictEqual(ev.lacksEvent(null, 'Interrupt'), false);
});

it('S4a: findClaudeVersion takes the user\'s --claude-version first (a version, or unknown), refuses anything else, and runs nothing for it', () => {
  const env = { ORUNMILA_CLAUDE_VERSION: '2.1.80', PATH: '' };
  assert.deepStrictEqual(pick(ev.findClaudeVersion({ given: '2.1.340', env })), { version: '2.1.340', from: 'flag' });
  assert.deepStrictEqual(pick(ev.findClaudeVersion({ given: 'unknown', env })), { version: null, from: 'flag' });
  for (const given of ['latest', '2.1.340x', '2.1.340 (Claude Code)', '2.1', '']) {
    const bad = ev.findClaudeVersion({ given, env });
    assert.strictEqual(bad.version, null, given);
    assert.ok(typeof bad.error === 'string' && bad.error.length > 0, `${given}: ${JSON.stringify(bad)}`);
  }
});

it('S4a: with no --claude-version, ORUNMILA_CLAUDE_VERSION is taken (a version, or unknown); a value that is neither is unknown and says so', () => {
  assert.deepStrictEqual(pick(ev.findClaudeVersion({ env: { ORUNMILA_CLAUDE_VERSION: '2.1.80', PATH: '' } })), { version: '2.1.80', from: 'environment' });
  assert.deepStrictEqual(pick(ev.findClaudeVersion({ env: { ORUNMILA_CLAUDE_VERSION: 'unknown', PATH: '' } })), { version: null, from: 'environment' });
  const odd = ev.findClaudeVersion({ env: { ORUNMILA_CLAUDE_VERSION: 'soon', PATH: '' } });
  assert.strictEqual(odd.version, null);
  assert.ok(odd.words.includes('ORUNMILA_CLAUDE_VERSION'), odd.words);
});

/** A folder holding a fake `claude` whose body is `posix` (sh) or `win` (cmd), and an env whose PATH is that folder alone. */
function fakeClaude({ posix, win }) {
  const dir = fs.realpathSync(tmpDir());
  if (WINDOWS) fs.writeFileSync(path.join(dir, 'claude.cmd'), `@echo off\r\n${win}\r\n`);
  else fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\n${posix}\n`, { mode: 0o755 });
  return { dir, env: envWithPath(dir) };
}
/** This process's env with no ORUNMILA_CLAUDE_VERSION and PATH `dir` alone (on Windows the key may be `Path`: each one goes). */
function envWithPath(dir) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (k.toUpperCase() !== 'PATH' && k !== 'ORUNMILA_CLAUDE_VERSION') env[k] = v;
  env.PATH = dir;
  return env;
}
const pick = (r) => ({ version: r.version, from: r.from });

it('S4a (every OS): with neither set, `claude --version` from PATH is read: the fake claude\'s version is found, from "claude --version"', () => {
  const f = fakeClaude({ posix: 'echo "2.1.340 (Claude Code)"', win: 'echo 2.1.340 (Claude Code)' });
  try {
    assert.deepStrictEqual(pick(ev.findClaudeVersion({ env: f.env })), { version: '2.1.340', from: 'claude --version' });
  } finally {
    rmrf(f.dir);
  }
});

it('S4a (every OS): a claude that fails, prints no version, or never answers within the time given, is an unknown version that says why; none on PATH too', () => {
  const cases = [
    [{ posix: 'exit 1', win: 'exit /b 1' }, {}, 'exit'],
    [{ posix: 'echo "Claude Code"', win: 'echo Claude Code' }, {}, 'no-version'],
    [{ posix: 'while :; do :; done', win: ':loop\r\ngoto loop' }, { timeoutMs: 700 }, 'timeout'],
  ];
  for (const [body, opts, reason] of cases) {
    const f = fakeClaude(body);
    try {
      const r = ev.findClaudeVersion({ env: f.env, ...opts });
      assert.strictEqual(r.version, null, JSON.stringify(r));
      assert.strictEqual(r.from, 'claude --version');
      assert.strictEqual(r.reason, reason, JSON.stringify(r));
      assert.ok(typeof r.words === 'string' && r.words.length > 0, JSON.stringify(r));
    } finally {
      rmrf(f.dir);
    }
  }
  const empty = fs.realpathSync(tmpDir());
  try {
    const r = ev.findClaudeVersion({ env: envWithPath(empty) });
    assert.strictEqual(r.version, null, JSON.stringify(r));
    // cmd.exe itself runs on Windows and exits 1 for a name it cannot find; elsewhere the spawn finds no program.
    assert.strictEqual(r.reason, WINDOWS ? 'exit' : 'none-on-path', JSON.stringify(r));
    assert.ok(r.words.length > 0);
  } finally {
    rmrf(empty);
  }
});

it('S4a: the suite pins ORUNMILA_CLAUDE_VERSION to unknown unless a test sets it, so no test depends on the claude this machine has', () => {
  assert.strictEqual(process.env.ORUNMILA_CLAUDE_VERSION, 'unknown');
});

runAll('claude-events');
