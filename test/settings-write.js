// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/settings-write.js — AW (1.3.0): an agent's settings file is replaced whole or left as it was. `install` and
 * `uninstall` wrote it in place, so a stop partway (a crash, a full disk) left it cut short: the user's permissions and
 * hooks lost, and the agent reading none of them. Each real command is stopped partway here, by a preload that ends the
 * process, or fails the write, once half the text is out.
 */

const { assert, fs, path, ROOT, run, it, runAll, tmpDir, rmrf, notOnWindows } = require('./helpers');

const MINE = { permissions: { allow: ['Bash(ls:*)'] }, hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo mine' }] }] }, model: 'opus' };

/** A project with the user's own settings, a home of its own, and a preload that stops the write of its settings file. */
function project() {
  const top = tmpDir();
  const dir = path.join(top, 'p');
  const home = path.join(top, 'home');
  const file = path.join(dir, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(home);
  fs.writeFileSync(file, JSON.stringify(MINE, null, 2));
  const preload = path.join(top, 'stop.js');
  fs.writeFileSync(preload, `
const fs = require('fs');
const path = require('path');
const real = fs.writeFileSync;
fs.writeFileSync = function (file, data, ...rest) {
  if (typeof file !== 'string' || !path.basename(file).startsWith('settings.json')) return real.call(fs, file, data, ...rest);
  real.call(fs, file, String(data).slice(0, String(data).length / 2), ...rest);
  if (process.env.STOP === 'exit') process.exit(9);
  const e = new Error('ENOSPC: no space left on device, write');
  e.code = 'ENOSPC';
  throw e;
};
`);
  const env = { ORUNMILA_HOME: path.join(top, 'o'), HOME: home, USERPROFILE: home };
  const cli = (args, stop) => run('bin/orunmila.js', { args, cwd: dir, env: { ...env, ...(stop ? { STOP: stop, NODE_OPTIONS: `--require "${preload.split(path.sep).join('/')}"` } : {}) } });
  return { top, dir, file, cli, text: () => fs.readFileSync(file, 'utf8') };
}

it('AW1: install, its gate, its intake and uninstall, each stopped partway or with the disk full: the settings file is as it was', () => {
  for (const args of [['install'], ['install', '--gate-only'], ['install', '--intake'], ['uninstall']]) {
    for (const stop of ['exit', 'full']) {
      const p = project();
      try {
        if (args[0] === 'uninstall') assert.strictEqual(p.cli(['install']).status, 0);
        const was = p.text();
        const r = p.cli(args, stop);
        assert.notStrictEqual(r.status, 0, `${args.join(' ')}, ${stop}: it was stopped`);
        assert.strictEqual(p.text(), was, `${args.join(' ')}, ${stop}`);
        if (stop === 'full') assert.deepStrictEqual(fs.readdirSync(path.dirname(p.file)), ['settings.json'], 'nothing of ours is left beside it');
      } finally {
        rmrf(p.top);
      }
    }
  }
});

it('AW2: a settings file that is a link stays one, and its mode is kept; one made read-only is not replaced', () => {
  if (notOnWindows('AW2 (links and file modes)')) return;
  const p = project();
  try {
    const kept = path.join(p.top, 'dotfiles.json');
    fs.renameSync(p.file, kept);
    fs.symlinkSync(kept, p.file);
    fs.chmodSync(kept, 0o640);
    assert.strictEqual(p.cli(['install']).status, 0);
    assert.ok(fs.lstatSync(p.file).isSymbolicLink(), 'the link stands');
    const now = JSON.parse(fs.readFileSync(kept, 'utf8'));
    assert.deepStrictEqual([now.permissions, now.model, fs.statSync(kept).mode & 0o777], [MINE.permissions, 'opus', 0o640]);
    assert.ok(now.hooks.PreToolUse, 'the hooks went to the file it names');
    fs.chmodSync(kept, 0o440);
    const was = p.text();
    if (process.getuid() !== 0) assert.notStrictEqual(p.cli(['uninstall']).status, 0);
    if (process.getuid() !== 0) assert.strictEqual(p.text(), was, 'read-only is the user\'s word');
  } finally {
    rmrf(p.top);
  }
});

it('AW3: a second name for the same file, or a folder no file can be made in: written in place, as before', () => {
  if (notOnWindows('AW3 (hard links and folder modes)')) return;
  const { writeSettings } = require('../src/runtime/settings-write');
  const p = project();
  try {
    const other = path.join(p.top, 'other-name.json');
    fs.linkSync(p.file, other);
    writeSettings(p.file, { a: 1 });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(other, 'utf8')), { a: 1 }, 'both names still read the one file');
    fs.unlinkSync(other);
    fs.chmodSync(path.dirname(p.file), 0o500);
    writeSettings(p.file, { a: 2 });
    fs.chmodSync(path.dirname(p.file), 0o700);
    assert.deepStrictEqual([JSON.parse(p.text()), fs.readdirSync(path.dirname(p.file))], [{ a: 2 }, ['settings.json']]);
  } finally {
    rmrf(p.top);
  }
});

it('AW4: no command writes an agent\'s settings in place: every JSON text bin/orunmila.js writes at `p` goes through the one writer', () => {
  const espree = require(require.resolve('espree', { paths: [path.dirname(require.resolve('eslint/package.json'))] }));
  const calls = { writeFileSync: 0, writeSettings: 0 };
  const visit = (n) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n.type !== 'string') return undefined;
    if (n.type === 'CallExpression' && n.arguments[0] && n.arguments[0].name === 'p') {
      const name = n.callee.name || (n.callee.property && n.callee.property.name);
      if (name in calls) calls[name]++;
    }
    for (const k of Object.keys(n)) if (k !== 'type') visit(n[k]);
    return undefined;
  };
  visit(espree.parse(fs.readFileSync(path.join(ROOT, 'bin/orunmila.js'), 'utf8').replace(/^#!.*/, ''), { ecmaVersion: 'latest', sourceType: 'commonjs' }).body);
  assert.strictEqual(calls.writeFileSync, 0);
  assert.ok(calls.writeSettings > 10, JSON.stringify(calls));
});

runAll('settings-write');
