// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/ref-stain.js: Protocol 1.3.0, step 2.4, "ref stain" (research/protocol-plan-2026-12-16/PLAN.md, Phase 2, step
 * 2.4; slice-2.4-plan.md). Written before the code (18 Dec) and seen red first.
 *
 * Git's own reflogs, read from the files git keeps, with no git program started: each move of HEAD or of a
 * remote-tracking ref during the session (a commit, a reset, a checkout, a push) is a `git` mark naming the ref, its
 * commit before and after, and git's own words for why. A commit then `reset --hard` leaves HEAD where it was, so a
 * summary of HEAD alone shows nothing; the reflog shows both moves. Real git in throwaway folders, made-up contents.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { assert, it, runAll, tmpDir, rmrf } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');
const SRC = path.join(__dirname, '..', 'src');

function same(got, want, why = '') {
  assert.deepStrictEqual(got, want, `${why ? why + ': ' : ''}got ${JSON.stringify(got)}`);
}

const gitIn = (cwd) => (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/** A session's project in a git repository of one commit, a bare remote beside it, and an intake router. */
function setup(over = {}) {
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'a.js'), 'a\n');
  const git = gitIn(root);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'base');
  gitIn(base)('init', '-q', '--bare', 'remote.git');
  git('remote', 'add', 'origin', path.join(base, 'remote.git'));
  git('push', '-q', 'origin', 'main');
  const home = path.join(base, 'home');
  const opts = { home, outsideHome: path.join(base, 'userhome'), clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, refStain: true, ...over };
  const t = { base, root, home, git, opts, router: createRouter(opts) };
  t.marks = (id) => checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec).slice(1);
  t.moves = (id) => t.marks(id).filter((m) => m.source === 'git' && m.detail && m.detail.reflog);
  // The ref as written: on a file system that ignores case the path is folded, its spelling kept in as_written (CASE16).
  t.ref = (m) => m.target.as_written || m.target.path;
  t.done = () => {
    try {
      t.router.stop('test');
    } finally {
      rmrf(base);
    }
  };
  return t;
}

const prompt = (t, sid) => t.router.payload({ session_id: sid, transcript_path: path.join(t.base, 'none.jsonl'), cwd: t.root, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
let calls = 0;
function command(t, sid, text, run) {
  const b = { session_id: sid, transcript_path: path.join(t.base, 'none.jsonl'), cwd: t.root, tool_name: 'Bash', tool_input: { command: text }, tool_use_id: `r_${++calls}` };
  t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
  if (run) run();
  t.router.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
}

it('RS1 (a commit, then a reset): each move of HEAD is a git mark with its commits before and after and git\'s own words, though HEAD ends where it began', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs1');
    const before = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs1', 'git commit -am x', () => {
      fs.writeFileSync(path.join(t.root, 'a.js'), 'b\n');
      t.git('commit', '-q', '--no-verify', '-am', 'second');
    });
    const made = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs1', 'git reset --hard HEAD~1', () => t.git('reset', '-q', '--hard', 'HEAD~1'));
    same(t.git('rev-parse', 'HEAD'), before, 'HEAD ends where it began');
    const head = t.moves('ses_rs1').filter((m) => t.ref(m) === '.git/HEAD');
    same(head.map((m) => [m.says, m.detail.reflog.from, m.detail.reflog.to, m.detail.reflog.message.split(':')[0]]), [
      ['modified', before, made, 'commit'],
      ['modified', made, before, 'reset'],
    ]);
    same(head.every((m) => m.turn === null && m.cause_hint === null), true);
  } finally {
    t.done();
  }
});

it('RS2 (a push): a remote-tracking ref the push moved is a git mark, its reflog saying so', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs2');
    command(t, 'ses_rs2', 'git push', () => {
      fs.writeFileSync(path.join(t.root, 'a.js'), 'c\n');
      t.git('commit', '-q', '--no-verify', '-am', 'third');
      t.git('push', '-q', 'origin', 'main');
    });
    const remote = t.moves('ses_rs2').filter((m) => t.ref(m) === '.git/refs/remotes/origin/main');
    same(remote.length, 1, 'one move');
    same(remote[0].detail.reflog.to, t.git('rev-parse', 'HEAD'));
    same(remote[0].detail.reflog.message, 'update by push');
  } finally {
    t.done();
  }
});

it('RS3 (only this session\'s moves): the reflog as it stood when the session began is not recorded', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs3');
    command(t, 'ses_rs3', 'ls', null);
    same(t.moves('ses_rs3'), [], 'nothing moved');
  } finally {
    t.done();
  }
});

it('RS4 (a cut reflog): a reflog made shorter than it was is named in a gap, and reading goes on from its new end', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs4');
    command(t, 'ses_rs4', 'git reflog expire', () => fs.writeFileSync(path.join(t.root, '.git', 'logs', 'HEAD'), ''));
    const gaps = t.marks('ses_rs4').filter((m) => m.says === 'gap' && /^git's own record of how HEAD moved/.test(m.detail.lost));
    same(gaps.length, 1, 'one gap');
    command(t, 'ses_rs4', 'git commit', () => {
      fs.writeFileSync(path.join(t.root, 'a.js'), 'd\n');
      t.git('commit', '-q', '--no-verify', '-am', 'fourth');
    });
    same(t.moves('ses_rs4').filter((m) => t.ref(m) === '.git/HEAD').length, 1, 'read on from the new end');
  } finally {
    t.done();
  }
});

it('RS5 (the switch, the format): with refStain off nothing is read; on by default; a move\'s mark is a valid mark', () => {
  const t = setup({ refStain: false });
  try {
    prompt(t, 'ses_rs5');
    command(t, 'ses_rs5', 'git commit', () => {
      fs.writeFileSync(path.join(t.root, 'a.js'), 'e\n');
      t.git('commit', '-q', '--no-verify', '-am', 'fifth');
    });
    same(t.moves('ses_rs5'), [], 'off');
    const sw = require('../src/opon/intake/switches');
    same(sw.refStainOn({}, t.home), { on: true, from: 'default' });
    same(sw.refStainOn({ ORUNMILA_REF_STAIN: '0' }, t.home), { on: false, from: 'environment' });
  } finally {
    t.done();
  }
  const u = setup();
  try {
    prompt(u, 'ses_rs5b');
    command(u, 'ses_rs5b', 'git commit', () => {
      fs.writeFileSync(path.join(u.root, 'a.js'), 'f\n');
      u.git('commit', '-q', '--no-verify', '-am', 'sixth');
    });
    const { compile } = require('../src/verify/schema');
    const check = compile(require('../spec/mark.schema.json'));
    const moves = u.moves('ses_rs5b');
    same(moves.length, 1, 'one move');
    same(moves.flatMap((m) => check(m).map((e) => `${e.path} ${e.keyword}`)).filter((e) => !/^\/(seq|prev_hash|hash) /.test(e)), []);
  } finally {
    u.done();
  }
});

it("RS6 (the intake's words, install): the start line names the ref stain's state and where it came from; install turns it off and on, and says it once while unset", () => {
  const { refStainWords, refStainOn } = require('../src/opon/intake/switches');
  const head = "git's own record of how a session's refs moved (its reflogs) is";
  same(refStainWords({ on: true, from: 'default' }, '/made/up/switches.json'), `${head} read, each move recorded (on by default; orunmila install --without-ref-stain turns it off)`);
  same(refStainWords({ on: false, from: 'environment' }, '/made/up/switches.json'), `${head} not read (ORUNMILA_REF_STAIN=0)`);
  same(refStainWords({ on: false, from: 'switch' }, '/made/up/switches.json'), `${head} not read (the switch in /made/up/switches.json)`);
  // install writes the settings of the folder it runs in: a scratch folder, never a repository (R3d-4's way).
  const base = fs.realpathSync(tmpDir());
  try {
    const oh = path.join(base, 'oh');
    const env = { ...process.env, HOME: base, USERPROFILE: base, ORUNMILA_HOME: oh, ORUNMILA_INTAKE_PORT: '0', ORUNMILA_UPDATES: '0' };
    delete env.ORUNMILA_REF_STAIN;
    const install = (...a) => {
      const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), 'install', ...a], { cwd: base, env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      return r.stdout;
    };
    const note = "On by default: git's own reflogs are read, each move of a ref recorded (a commit, a reset, a push):";
    assert.ok(install('--gate-only').includes(note), 'said while unset');
    assert.ok(install('--without-ref-stain').startsWith('Off ('), 'turned off');
    same(refStainOn({}, oh), { on: false, from: 'switch' });
    same(install('--gate-only').includes(note), false, 'not said once chosen');
    assert.ok(install('--with-ref-stain').startsWith('On ('), 'turned on');
    same(refStainOn({}, oh), { on: true, from: 'switch' });
  } finally {
    rmrf(base);
  }
});

it('RS7 (the beat): a move made outside any command (by another program, or the user) is read at the next watch beat', () => {
  const t = setup({ watchBeatMs: 0 });
  try {
    prompt(t, 'ses_rs7');
    command(t, 'ses_rs7', 'ls', null); // the session's reflogs are read from here on
    fs.writeFileSync(path.join(t.root, 'a.js'), 'g\n');
    t.git('commit', '-q', '--no-verify', '-am', 'seventh'); // no command of the session around it
    same(t.moves('ses_rs7'), [], 'not yet read');
    t.router.poll();
    const head = t.moves('ses_rs7').filter((m) => t.ref(m) === '.git/HEAD');
    same(head.map((m) => [m.detail.reflog.to, m.detail.reflog.message.split(':')[0]]), [[t.git('rev-parse', 'HEAD'), 'commit']]);
    t.router.poll();
    same(t.moves('ses_rs7').filter((m) => t.ref(m) === '.git/HEAD').length, 1, 'a move is read once');
  } finally {
    t.done();
  }
});

it("RS8 (the beat's pace): between two beats a poll reads no reflog; the command's end still does", () => {
  const t = setup({ watchBeatMs: 3600000 });
  try {
    prompt(t, 'ses_rs8');
    command(t, 'ses_rs8', 'ls', null);
    t.router.poll(); // this beat reads, and finds nothing
    fs.writeFileSync(path.join(t.root, 'a.js'), 'h\n');
    t.git('commit', '-q', '--no-verify', '-am', 'eighth');
    t.router.poll(); // an hour has not passed
    same(t.moves('ses_rs8'), [], 'not read between beats');
    command(t, 'ses_rs8', 'git status', null);
    same(t.moves('ses_rs8').filter((m) => t.ref(m) === '.git/HEAD').length, 1, 'read at the command\'s end');
  } finally {
    t.done();
  }
});

runAll('ref-stain');
