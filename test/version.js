// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/version.js — issue 2 (0.2.4): `orunmila --version` (and `-v`, `version`) prints the installed version
 * and exits 0; before 0.2.4 it printed the 49-line usage text and exited 1.
 */

const { assert, path, ROOT, it, runAll } = require('./helpers');
const { spawnSync } = require('child_process');

const BIN = path.join(ROOT, 'bin', 'orunmila.js');
const { version } = require('../package.json');

it('issue 2: --version, -v and version print the package version, one line, exit 0', () => {
  for (const flag of ['--version', '-v', 'version']) {
    const r = spawnSync(process.execPath, [BIN, flag], { encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.stdout, r.stderr], [0, `${version}\n`, ''], flag);
  }
});

it('an unknown command still prints the usage and exits 1; no command prints it and exits 0', () => {
  const bad = spawnSync(process.execPath, [BIN, 'no-such-command'], { encoding: 'utf8' });
  const none = spawnSync(process.execPath, [BIN], { encoding: 'utf8' });
  assert.deepStrictEqual([bad.status, bad.stdout.startsWith('orunmila - '), none.status, none.stdout.startsWith('orunmila - ')], [1, true, 0, true]);
});

// R3-8 (2026-12-02, TODO "Small items"): asking for help is not an error. `--help`, `-h` and `help` print the usage and
// exit 0, as most tools do; before, they fell through the unknown-command path and exited 1.
it('R3-8: --help, -h and help print the usage and exit 0', () => {
  for (const flag of ['--help', '-h', 'help']) {
    const r = spawnSync(process.execPath, [BIN, flag], { encoding: 'utf8' });
    assert.deepStrictEqual([r.status, r.stdout.startsWith('orunmila - '), r.stderr], [0, true, ''], flag);
  }
});

// R3e-2 (CI on macOS, node 18 and 20, run 47121080354): the help (8.5 KB) reached a test cut short, without its last
// lines: it was printed, then process.exit ran before the pipe had taken it. Every answer printed before the CLI ends
// now arrives whole, with its exit code, through a pipe that takes nothing at once (helpers.slowPipe).
it('R3e-2: the help, the version and an unknown command\'s usage arrive whole through a pipe that takes nothing at once, with their exit codes', () => {
  const { slowPipe } = require('./helpers');
  for (const [argv, code] of [[['help'], 0], [['--help'], 0], [[], 0], [['--version'], 0], [['no-such-command'], 1]]) {
    const whole = spawnSync(process.execPath, [BIN, ...argv], { encoding: 'utf8' });
    const slow = slowPipe(BIN, argv);
    assert.deepStrictEqual([slow.status, slow.stdout.length, slow.stderr], [code, whole.stdout.length, ''], argv.join(' ') || '(none)');
    assert.strictEqual(slow.stdout, whole.stdout, argv.join(' ') || '(none)');
  }
  assert.ok(slowPipe(BIN, ['help']).stdout.includes('\nDocs: docs/START.md'), 'the last line is there');
});

it('R3e-2: orunmila log delete lists every file it would delete, whole, before it exits 1', () => {
  const { slowPipe, tmpDir, rmrf, fs } = require('./helpers');
  const home = tmpDir();
  try {
    fs.writeFileSync(path.join(home, 'events.jsonl'), '{}\n');
    for (let i = 0; i < 3; i++) fs.mkdirSync(path.join(home, 'reports', `session-${i}`), { recursive: true });
    const whole = spawnSync(process.execPath, [BIN, 'log', 'delete'], { encoding: 'utf8', env: { ...process.env, ORUNMILA_HOME: home } });
    const slow = slowPipe(BIN, ['log', 'delete'], { env: { ...process.env, ORUNMILA_HOME: home } });
    assert.ok(whole.stdout.includes('This would permanently delete:') && whole.stdout.includes('Re-run as'), whole.stdout);
    assert.deepStrictEqual([slow.status, slow.stdout], [1, whole.stdout]);
  } finally {
    rmrf(home);
  }
});

// HP1 (LD464; O, 2026-12-07: "why is orunmila install --help installing orunmila?"): a command followed by --help or -h
// prints its own lines of the usage and runs nothing. Before, every command ran: install --help installed into the real
// home. Each runs here with HOME, USERPROFILE, ORUNMILA_HOME and the working folder empty scratch folders, which must
// stay empty, every other ORUNMILA_ variable cleared, and ORUNMILA_REGISTRY a closed port, so a command that does run
// cannot reach the network. The list is the CLI's command table: a new command joins it here.
const COMMAND_TABLE = ['install', 'uninstall', 'update', 'replay', 'judge', 'intake', 'agents', 'laws', 'stats', 'status', 'prune', 'retention', 'log', 'lenses', 'report', 'html', 'dashboard', 'trail', 'glove', 'rescore', 'archives', 'json', 'feedback', 'feedback-import', 'demo', 'watch', 'watch-fs', 'debug-transcript', 'verify', 'leak-check', 'trailer'];
it('HP1: every command answers --help and -h with its own usage lines, exit 0, and writes nothing', () => {
  const { tmpDir, rmrf, fs } = require('./helpers');
  const dirs = { home: tmpDir(), ohome: tmpDir(), cwd: tmpDir() };
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORUNMILA_')));
  Object.assign(env, { HOME: dirs.home, USERPROFILE: dirs.home, ORUNMILA_HOME: dirs.ohome, ORUNMILA_REGISTRY: 'http://127.0.0.1:9' });
  try {
    for (const name of COMMAND_TABLE) {
      for (const flag of ['--help', '-h']) {
        const r = spawnSync(process.execPath, [BIN, name, flag], { encoding: 'utf8', env, cwd: dirs.cwd, timeout: 15000 });
        const shown = name === 'glove' ? 'trail' : name;
        const lines = r.stdout.split('\n');
        assert.deepStrictEqual([r.status, r.stderr, lines[0]], [0, '', 'Usage:'], `${name} ${flag}: ${r.stdout}${r.stderr}`);
        assert.ok(lines[1].startsWith(`  orunmila ${shown} `) || lines[1] === `  orunmila ${shown}`, `${name} ${flag}: ${lines[1]}`);
        for (const l of lines.slice(1, lines.indexOf(''))) assert.ok(l.startsWith(`  orunmila ${shown}`) || l.startsWith('   '), `${name} ${flag}: another command's line: ${l}`);
        assert.ok(r.stdout.endsWith('Nothing was run. Every command: orunmila --help. Every switch and limit: docs/GUIDE.md\n'), `${name} ${flag}`);
        for (const [which, d] of Object.entries(dirs)) assert.deepStrictEqual(fs.readdirSync(d), [], `${name} ${flag} wrote in ${which}`);
      }
    }
  } finally {
    for (const d of Object.values(dirs)) rmrf(d);
  }
});

it('HP1: the usage names <command> --help; a flag after it, or --help as a later argument, still runs nothing', () => {
  const full = spawnSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' });
  assert.ok(full.stdout.includes('\n  orunmila <command> --help                       that command\'s own lines of this text; it runs nothing (exit 0)\n'), full.stdout);
  const { tmpDir, rmrf, fs } = require('./helpers');
  const home = tmpDir();
  try {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORUNMILA_'))), HOME: home, USERPROFILE: home, ORUNMILA_HOME: home };
    const r = spawnSync(process.execPath, [BIN, 'install', '--with-gate', '--agent', 'claude-code', '--help'], { encoding: 'utf8', env, cwd: home, timeout: 15000 });
    assert.deepStrictEqual([r.status, r.stdout.split('\n')[0], fs.readdirSync(home)], [0, 'Usage:', []], r.stdout + r.stderr);
    const block = r.stdout.split('\n').slice(1, r.stdout.split('\n').indexOf(''));
    assert.ok(block.length > 10 && block.every((l) => l.startsWith('  orunmila install') || l.startsWith('   ')), block.join('\n'));
  } finally {
    rmrf(home);
  }
});

// NV1 (2026-12-23): 1.2.1 and 1.2.2 were written and never published, so a user can have neither: no shipped document,
// record format or line of code outside a comment names one, but the changelog's sentence that says so.
it('NV1: nothing shipped names a version that was never published, but the changelog, once, to say so', () => {
  const { fs } = require('./helpers');
  const never = ['1.2.1', '1.2.2'];
  const files = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const text = ['docs', 'spec', 'skills', 'bin', 'src'].flatMap(files).concat(['README.md', 'SECURITY.md', 'SKILL.md', 'CONTRIBUTING.md', 'package.json']).filter((f) => /\.(md|json|js)$/.test(f));
  assert.ok(text.length > 100, `${text.length} files read`);
  const comment = (l) => /^\s*(\/\/|\*|\/\*)/.test(l);
  const said = text.flatMap((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').map((l, i) => [f, i + 1, f.endsWith('.js') ? (comment(l) ? '' : l.replace(/\s\/\/ .*$/, '')) : l])).filter(([, , l]) => never.some((v) => l.split(v).slice(1).some((after) => !/^[0-9]/.test(after)))).map(([f, n]) => `${f}:${n}`);
  assert.deepStrictEqual(said, []);
  const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  assert.deepStrictEqual(never.map((v) => log.split(v).length - 1), [1, 1], 'the changelog');
});

runAll('version');
