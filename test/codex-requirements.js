// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/codex-requirements.js — step 1.7 of the 2026-12-16 plan, slice d (LD529): Codex's managed requirements, where
 * top-level `allow_managed_hooks_only = true` makes Codex "ignore user, project, and session hook configs" (its
 * docs/config.md, read 2026-12-16), so Orunmila's hooks in .codex/hooks.json never run. Where Codex reads the file (its
 * source, codex-rs/config/src/loader/mod.rs at 959f6a8): /etc/codex/requirements.toml on macOS and Linux; on Windows,
 * <ProgramData>\OpenAI\Codex\requirements.toml. ORUNMILA_CODEX_REQUIREMENTS names a throwaway file here.
 */

const { assert, fs, path, tmpHome, tmpDir, rmrf, run, it, runAll } = require('./helpers');
const { requirementsFile, topLevel, managedHooksOnly } = require('../src/capture/codex/requirements');

it('1.7d: where Codex reads its requirements on each OS', () => {
  assert.strictEqual(requirementsFile({ platform: 'darwin', env: {} }), '/etc/codex/requirements.toml');
  assert.strictEqual(requirementsFile({ platform: 'linux', env: {} }), '/etc/codex/requirements.toml');
  assert.strictEqual(requirementsFile({ platform: 'win32', env: {} }), 'C:\\ProgramData\\OpenAI\\Codex\\requirements.toml');
  assert.strictEqual(requirementsFile({ platform: 'win32', env: { ProgramData: 'D:\\Data' } }), 'D:\\Data\\OpenAI\\Codex\\requirements.toml');
  assert.strictEqual(requirementsFile({ platform: 'win32', env: { PROGRAMDATA: 'E:\\Data' } }), 'E:\\Data\\OpenAI\\Codex\\requirements.toml');
  assert.strictEqual(requirementsFile({ platform: 'linux', env: { ORUNMILA_CODEX_REQUIREMENTS: '/x/r.toml' } }), '/x/r.toml');
});

it('1.7d: the top-level keys of a TOML file, up to its first table; arrays and strings over several lines, and comments, passed over', () => {
  const text = [
    '# allow_managed_hooks_only = false',
    'allowed_sandbox_modes = [',
    '  "read-only", # a comment',
    '  [1, 2],',
    ']',
    "note = '''",
    '[not.a.table]',
    "x = 1 '''",
    'doc = """',
    'y = 2 """',
    '"allow_managed_hooks_only" = true # on',
    "other = 'a # b'",
    'inline = { a = 1 }',
    'z = "q\\" [w"',
    '',
    '[hooks]',
    'late = true',
  ].join('\r\n');
  const top = topLevel(text);
  assert.deepStrictEqual(Object.keys(top), ['allowed_sandbox_modes', 'note', 'doc', 'allow_managed_hooks_only', 'other', 'inline', 'z']);
  assert.strictEqual(top.allow_managed_hooks_only, 'true');
  assert.strictEqual(top.other, "'a # b'");
  assert.strictEqual(top.inline, '{ a = 1 }');
  assert.strictEqual(topLevel('a = 1\n[[t]]\nb = 2').b, undefined, 'an array of tables ends the top level too');
  assert.strictEqual(topLevel("k = 'x'\nk2 = true").k2, 'true');
  assert.deepStrictEqual(topLevel('not a key\n= 1\nk=false'), { k: 'false' });
  assert.strictEqual(topLevel('a = [\n"]"\n]\nb = 1').b, '1', 'a bracket in a string does not close the array');
  assert.strictEqual(topLevel('z = "q\\" [w"\nk = 1').k, '1', 'an escaped quote does not end a string');
  assert.deepStrictEqual(topLevel('"a=b" = 1'), { 'a=b': '1' }, "an = in a quoted key is the key's");
  assert.strictEqual(topLevel('k = 1\nk = 2').k, '1', 'the first of a key twice');
});

it('1.7d: allow_managed_hooks_only is on only as a top-level true; a file not there is off; one that cannot be read says so', () => {
  const dir = tmpDir();
  try {
    const f = path.join(dir, 'requirements.toml');
    assert.deepStrictEqual(managedHooksOnly({ file: f }), { on: false, file: f, unreadable: false });
    fs.writeFileSync(f, 'allow_managed_hooks_only = true\n');
    assert.deepStrictEqual(managedHooksOnly({ file: f }), { on: true, file: f, unreadable: false });
    fs.writeFileSync(f, 'allow_managed_hooks_only = "true"\n');
    assert.strictEqual(managedHooksOnly({ file: f }).on, false);
    fs.writeFileSync(f, '[x]\nallow_managed_hooks_only = true\n');
    assert.strictEqual(managedHooksOnly({ file: f }).on, false);
    assert.deepStrictEqual(managedHooksOnly({ file: dir }), { on: false, file: dir, unreadable: true }, 'a folder is not readable as a file');
  } finally {
    rmrf(dir);
  }
});

it("1.7d (install, status): Codex's requirements setting allow_managed_hooks_only = true, with Orunmila's hooks in .codex/hooks.json, is named in red at install and in status, which exits 1; under a table, or no file: nothing", () => {
  const home = tmpHome();
  const work = fs.realpathSync(tmpDir());
  const reqDir = tmpDir();
  const req = path.join(reqDir, 'requirements.toml');
  const env = { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0', ORUNMILA_CODEX_REQUIREMENTS: req };
  try {
    const status = () => run('bin/orunmila.js', { args: ['status', '--agent', 'codex'], env, cwd: work });
    fs.writeFileSync(req, 'allow_managed_hooks_only = true\n');
    const i = run('bin/orunmila.js', { args: ['install', '--agent', 'codex'], env, cwd: work });
    assert.strictEqual(i.status, 0, i.stdout + i.stderr);
    const LINE = `  \x1b[31mCodex runs none of Orunmila's hooks in ${path.join(work, '.codex', 'hooks.json')}\x1b[0m: allow_managed_hooks_only is true in ${req}, your organisation's requirements for Codex, so Codex ignores user, project and session hooks, and no session here is recorded. Only an administrator can change it.\n`;
    assert.ok(i.stdout.includes(LINE), i.stdout);
    const s = status();
    assert.strictEqual(s.status, 1, s.stdout + s.stderr);
    assert.ok(s.stdout.includes(LINE), s.stdout);
    fs.writeFileSync(req, '[hooks]\nallow_managed_hooks_only = true\n');
    const t = status();
    assert.strictEqual(t.status, 0, t.stdout + t.stderr);
    assert.ok(!t.stdout.includes('runs none'), t.stdout);
    fs.rmSync(req);
    assert.strictEqual(status().status, 0);
    fs.mkdirSync(req);
    const dir = status();
    assert.strictEqual(dir.status, 0, dir.stdout + dir.stderr);
    assert.ok(dir.stdout.includes(`  Codex's requirements file ${req} is there but could not be read, so whether Codex runs Orunmila's hooks is not known.\n`), dir.stdout);
  } finally {
    rmrf(home);
    rmrf(work);
    rmrf(reqDir);
  }
});

runAll('codex-requirements');
