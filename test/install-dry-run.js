// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/install-dry-run.js — step 1.8 (1.2.2; T34, the 14 Dec review's joined lesson 6): `orunmila install --dry-run`
 * shows what install would write and writes nothing, and install refuses a flag it does not know before it writes
 * anything. Before this step `--dry-run` was a flag install did not read, so it ran a real install (run on rc-1.2.2:
 * 174 files written into a scratch home and project). Every run here is a child with a throwaway home and a throwaway
 * project as its own folder, never the worktree: install writes the folder's own settings.
 */

const crypto = require('crypto');
const { assert, fs, path, ROOT, tmpDir, rmrf, it, runAll, WINDOWS } = require('./helpers');
const { spawnSync } = require('child_process');

const BIN = path.join(ROOT, 'bin', 'orunmila.js');
const env = (home, extra = {}) => ({ ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), ORUNMILA_HOME: path.join(home, '.orunmila'), ORUNMILA_INTAKE_PORT: '0', ...extra });
const install = (home, proj, args, extra) => spawnSync(process.execPath, [BIN, 'install', ...args], { cwd: proj, encoding: 'utf8', env: env(home, extra) });

/** Every file under `dir`: its path, size and SHA-256, and its mode off Windows (no POSIX modes there). */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      if (st.isDirectory()) {
        out[path.relative(dir, p) + path.sep] = WINDOWS ? 'dir' : `dir ${(st.mode & 0o777).toString(8)}`;
        walk(p);
      } else out[path.relative(dir, p)] = `${st.size} ${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}${WINDOWS ? '' : ` ${(st.mode & 0o777).toString(8)}`}`;
    }
  };
  walk(dir);
  return out;
}

/** A home and a project, the project holding settings of the user's own, so a dry run has something to leave alone. */
function scratch() {
  const home = fs.realpathSync(tmpDir()); // real paths, as install resolves its folder (on macOS /var is /private/var)
  const proj = fs.realpathSync(tmpDir());
  fs.mkdirSync(path.join(proj, '.claude'));
  fs.writeFileSync(path.join(proj, '.claude', 'settings.json'), JSON.stringify({ theme: 'kept', hooks: { Notification: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo not ours' }] }] } }, null, 2));
  return { home, proj, done: () => { rmrf(home); rmrf(proj); } };
}
const both = (s) => ({ home: snapshot(s.home), proj: snapshot(s.proj) });

it('DR1: install --dry-run writes nothing: every file and folder under the home and the project is the same after it', () => {
  const s = scratch();
  try {
    const before = both(s);
    const r = install(s.home, s.proj, ['--dry-run']);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(both(s), before, 'a dry run changed a file');
    assert.ok(r.stdout.startsWith('Dry run: nothing was written.'), r.stdout.slice(0, 300));
    assert.ok(r.stdout.includes(path.join(s.proj, '.claude', 'settings.json')), 'it names the file install would change');
  } finally {
    s.done();
  }
});

it('DR1: install refuses a flag it does not know (a typo of --with-gate), before it writes anything: exit 2, the flag named', () => {
  const s = scratch();
  try {
    const before = both(s);
    const r = install(s.home, s.proj, ['--with-gates']);
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    assert.ok(r.stderr.includes('--with-gates'), r.stderr);
    assert.deepStrictEqual(both(s), before, 'a refused flag changed a file');
    const j = install(s.home, s.proj, ['--json']); // --json is the dry run's, never a real install's
    assert.strictEqual(j.status, 2, j.stdout + j.stderr);
    assert.deepStrictEqual(both(s), before, '--json alone changed a file');
  } finally {
    s.done();
  }
});

// Every route install has: the plain one, the intake's, the gate's three, the switches, and each kind of agent file.
const ROUTES = [
  ['--intake'], ['--with-gate'], ['--with-laws'], ['--gate-only'], ['--with-judge'], ['--without-judge'], ['--with-updates'],
  ['--without-updates'], ['--with-verify-runtime'], ['--with-watch-memory'], ['--with-follow-outside'], ['--registry', 'default'],
  ['--global'], ['--agent', 'cursor'], ['--agent', 'cursor', '--with-gate'], ['--agent', 'antigravity'], ['--agent', 'codex'],
  ['--agent', 'copilot'], ['--agent', 'factory'], ['--agent', 'generic'], ['--agent', 'aider'], ['--claude-version', '2.1.345'],
];
it(`DR2: a dry run writes nothing on each of install's ${ROUTES.length} routes`, () => {
  for (const args of ROUTES) {
    const s = scratch();
    try {
      const before = both(s);
      const r = install(s.home, s.proj, [...args, '--dry-run']);
      assert.ok(r.status === 0 || r.status === 1, `${args.join(' ')}: exit ${r.status}\n${r.stdout}${r.stderr}`);
      assert.deepStrictEqual(both(s), before, `${args.join(' ')}: a dry run changed a file`);
      assert.ok(r.stdout.startsWith('Dry run: nothing was written.'), `${args.join(' ')}: ${r.stdout.slice(0, 200)}`);
    } finally {
      s.done();
    }
  }
});

/**
 * A file's text with each time a run stamps in it (a JSON string in ISO form, as `log-state.json`'s `first_seen_at`)
 * put as <time>: the dry run and the run that follows it each stamp their own moment, so only that it is a time is
 * compared, never the millisecond.
 */
const ISO = /"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z"/g;
const timeless = (text) => text.replace(ISO, '"<time>"');

/** The dry run's plan as JSON, then the real install in the same home and project. */
function planThenRun(args, setup) {
  const s = scratch();
  if (setup) setup(s);
  const dry = install(s.home, s.proj, [...args, '--dry-run', '--json']);
  const plan = JSON.parse(dry.stdout);
  const real = install(s.home, s.proj, args);
  return { s, dry, plan, real };
}

for (const args of [[], ['--with-gate'], ['--intake'], ['--agent', 'cursor'], ['--agent', 'codex'], ['--agent', 'copilot']]) {
  it(`DR3: the dry run's "after" for each file is what a real install then writes (install ${args.join(' ') || '(plain)'})`, () => {
    const { s, dry, plan, real } = planThenRun(args);
    try {
      assert.strictEqual(dry.status, real.status, `the dry run exits as the run does\n${dry.stderr}\n${real.stderr}`);
      assert.ok(plan.files.length >= 1, 'it names at least the agent\'s file');
      for (const f of plan.files) assert.strictEqual(timeless(fs.readFileSync(f.path, 'utf8')), timeless(f.after), `${f.path}: the dry run's text differs from the run's`);
    } finally {
      s.done();
    }
  });
}

it("DR3: the dry run names the runtime folder the real install then makes, and whether it is new", () => {
  const { s, plan } = planThenRun([]);
  try {
    assert.strictEqual(plan.runtime.fresh, true);
    assert.ok(fs.existsSync(plan.runtime.dir), `${plan.runtime.dir} was made by the run`);
    assert.strictEqual(fs.readFileSync(path.join(s.home, '.orunmila', 'runtime', 'current'), 'utf8').trim(), plan.runtime.folder);
  } finally {
    s.done();
  }
});

it("DR4: two writes in one run: hooks an earlier version wrote naming this copy's own files are rewritten and the new hooks added, and the dry run shows the file as the run leaves it", () => {
  const legacy = (s) => {
    const hooks = { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${path.join(ROOT, 'src', 'capture', 'claude-code', 'law-gate.js')}" --marks` }] }] };
    fs.writeFileSync(path.join(s.proj, '.claude', 'settings.json'), JSON.stringify({ hooks, theme: 'kept' }, null, 2));
  };
  const { s, plan, real } = planThenRun([], legacy);
  try {
    assert.strictEqual(real.status, 0, real.stdout + real.stderr);
    const f = plan.files.find((x) => x.path === path.join(s.proj, '.claude', 'settings.json'));
    assert.ok(f, 'the settings file is in the plan');
    assert.strictEqual(fs.readFileSync(f.path, 'utf8'), f.after);
  } finally {
    s.done();
  }
});

it('DR5: a refusal in a dry run exits as the refusal does and writes nothing (a --claude-version that is not a version; an agent not known)', () => {
  const s = scratch();
  try {
    const before = both(s);
    const r = install(s.home, s.proj, ['--claude-version', 'nope', '--dry-run']);
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    assert.deepStrictEqual(both(s), before);
    const u = install(s.home, s.proj, ['--agent', 'nope', '--dry-run']); // a refusal that ends the process (process.exit)
    assert.strictEqual(u.status, 1, u.stdout + u.stderr);
    assert.ok(u.stdout.includes('Unknown agent "nope"'), u.stdout);
    assert.deepStrictEqual(both(s), before);
  } finally {
    s.done();
  }
});

it('DR7: a dry run where Orunmila is already installed (the common case) writes nothing and shows every file unchanged, with no copy made', () => {
  for (const args of [[], ['--with-gate']]) {
    const s = scratch();
    try {
      const real = install(s.home, s.proj, args);
      assert.strictEqual(real.status, 0, real.stdout + real.stderr);
      const before = both(s);
      const dry = install(s.home, s.proj, [...args, '--dry-run', '--json']);
      assert.strictEqual(dry.status, 0, dry.stdout + dry.stderr);
      assert.deepStrictEqual(both(s), before, `${args.join(' ') || '(plain)'}: a dry run changed a file`);
      const plan = JSON.parse(dry.stdout);
      for (const f of plan.files) assert.strictEqual(timeless(f.after), timeless(f.before), `${f.path} would change`);
      assert.deepStrictEqual(plan.copies, []);
      assert.strictEqual(plan.runtime.fresh, false);
    } finally {
      s.done();
    }
  }
});

it('DR6: a write the dry run does not plan for (an append, a stream, a link, a file opened for writing, fs.promises) stops it, named, with nothing written; an exit is its code; everything is put back after', async () => {
  const dr = require('../src/runtime/dry-run');
  const dir = fs.realpathSync(tmpDir());
  const kept = { writeFileSync: fs.writeFileSync, appendFileSync: fs.appendFileSync, openSync: fs.openSync, readFileSync: fs.readFileSync, existsSync: fs.existsSync, writeFile: fs.promises.writeFile, log: console.log, exit: process.exit };
  try {
    const f = path.join(dir, 'x.txt');
    for (const [fn, name] of [
      [() => fs.appendFileSync(f, 'a'), 'fs.appendFileSync'],
      [() => fs.createWriteStream(f), 'fs.createWriteStream'],
      [() => fs.symlinkSync(dir, path.join(dir, 'l')), 'fs.symlinkSync'],
      [() => fs.openSync(f, 'w'), 'fs.openSync("w")'],
      // N-8 (1.2.2's final review): the callback fs.open was neither held nor refused, so it opened for writing for real.
      [() => fs.open(f, 'w', () => {}), 'fs.open("w")'],
    ]) {
      const p = dr.plan(() => {
        fs.writeFileSync(path.join(dir, 'planned.txt'), 'p'); // held: in the plan, never on disk
        console.log('said before the write');
        fn();
      });
      assert.strictEqual(p.refused, name);
      assert.strictEqual(p.exitCode, 1);
      assert.deepStrictEqual(fs.readdirSync(dir), [], `${name}: a file was written`);
      assert.ok(dr.words(p).includes(`(${name})`), dr.words(p));
      assert.deepStrictEqual(p.said, [{ to: 'out', line: 'said before the write' }]);
    }
    let pending;
    dr.plan(() => {
      pending = fs.promises.writeFile(f, 'x');
    });
    await assert.rejects(pending, (e) => e.message === 'fs.promises.writeFile');
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    assert.strictEqual(dr.plan(() => process.exit(3)).exitCode, 3);
    for (const k of ['writeFileSync', 'appendFileSync', 'openSync', 'readFileSync', 'existsSync']) assert.strictEqual(fs[k], kept[k], `fs.${k} was not put back`);
    assert.strictEqual(fs.promises.writeFile, kept.writeFile);
    assert.strictEqual(console.log, kept.log);
    assert.strictEqual(process.exit, kept.exit);
    fs.writeFileSync(f, 'real'); // after the plan, writes are real again
    assert.strictEqual(fs.readFileSync(f, 'utf8'), 'real');
  } finally {
    rmrf(dir);
  }
});

// G1, G4, G6 and Fable's F4, F5 (1.2.2's grid sweep): the dry run's words said "Copied" of files it never copied, headed
// a file whose text would not change "Changed", said "other lines change" of a new file with no hook, and marked only
// the first line of an install message of several lines, so the rest read as the dry run's own words.
it('1.8 words (1.2.2 grid sweep): would copy, never copied; an unchanged file is not "Changed"; a new file with no hook says so; every line install says is marked', () => {
  const { words } = require('../src/runtime/dry-run');
  const w = words({
    refused: null,
    exitCode: 0,
    files: [
      { path: '/p/notes.txt', before: null, after: 'x' },
      { path: '/p/same.json', before: '{}', after: '{}' },
    ],
    copies: [{ dir: '/h/runtime', count: 3 }],
    said: [{ to: 'out', line: 'Installed.\nRestart Claude Code (or start a new session) for these to take effect.' }],
  });
  assert.ok(w.includes('New file: /p/notes.txt\n  (a new file with no hook in it)'), w);
  assert.ok(w.includes('Unchanged: /p/same.json\n  (the same text)'), w);
  assert.ok(w.includes('Would copy: 3 files of Orunmila into /h/runtime') && !w.includes('Copied:'), w);
  assert.ok(w.includes('  | Installed.\n  | Restart Claude Code (or start a new session) for these to take effect.'), w);
});

runAll('install-dry-run');
