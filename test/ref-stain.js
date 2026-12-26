// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/ref-stain.js: Protocol 1.3.0, step 2.4, "ref stain" (research/protocol-plan-2026-12-16/PLAN.md, Phase 2, step
 * 2.4; slice-2.4-plan.md). RS1-RS6 were written with the code (18 Dec) and first run after it, not seen red first (the
 * slice plan says so); RS7 onward were each seen red first.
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

// RS9-RS20: Fable's cold check of steps 2.2-2.4 (18 Dec), findings 1-5, 8 and two below its cut, each seen red first.
const gaps = (t, sid) => t.marks(sid).filter((m) => m.says === 'gap' && typeof m.detail.lost === 'string' && m.detail.lost.includes("git's own record"));
const commit = (t, msg) => () => {
  fs.appendFileSync(path.join(t.root, 'a.js'), `${msg}\n`);
  t.git('commit', '-q', '--no-verify', '-am', msg);
};
/** A reflog line in git's shape, written by hand (the made-up shas and name are never a real repository's). */
const line = (from, to, msg, time = Math.floor(Date.now() / 1000)) => `${from} ${to} t <t@example.invalid> ${time} +0000${msg === null ? '' : `\t${msg}`}\n`;
const sha = (c) => c.repeat(40);

it('RS9 (Fable 2: a move with no message): a ref moved with no words from git (update-ref) is recorded, its message empty', () => {
  const t = setup();
  try {
    const first = t.git('rev-parse', 'HEAD');
    commit(t, 'second')();
    const second = t.git('rev-parse', 'HEAD');
    prompt(t, 'ses_rs9');
    command(t, 'ses_rs9', 'git update-ref refs/heads/main HEAD~1', () => t.git('update-ref', 'refs/heads/main', first));
    const got = t.moves('ses_rs9').map((m) => [m.detail.reflog.from, m.detail.reflog.to, m.detail.reflog.message]);
    assert.ok(got.length >= 1 && got.every((g) => g[0] === second && g[1] === first && g[2] === ''), JSON.stringify(got));
    assert.ok(t.moves('ses_rs9').every((m) => !m.detail.reflog.unlogged), 'read from the reflog, not from the refs themselves');
  } finally {
    t.done();
  }
});

it("RS10 (Fable 3: a log removed): a branch deleted (its reflog gone) is named in a gap; a reflog removed then a move with logging off, too", () => {
  const t = setup();
  try {
    t.git('branch', 'feature');
    prompt(t, 'ses_rs10');
    command(t, 'ses_rs10', 'git branch -D feature', () => t.git('branch', '-D', 'feature'));
    assert.ok(gaps(t, 'ses_rs10').some((m) => /refs[/\\]heads[/\\]feature moved was removed/.test(m.detail.lost)), JSON.stringify(gaps(t, 'ses_rs10')));
    command(t, 'ses_rs10', 'rm .git/logs/HEAD', () => fs.rmSync(path.join(t.root, '.git', 'logs', 'HEAD')));
    assert.ok(gaps(t, 'ses_rs10').some((m) => /^git's own record of how HEAD moved was removed/.test(m.detail.lost)), JSON.stringify(gaps(t, 'ses_rs10')));
  } finally {
    t.done();
  }
});

it('RS11 (Fable 3: a log rewritten, then grown past its old size): named in a gap, and each move made after it is recorded, once', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs11');
    command(t, 'ses_rs11', 'git commit', commit(t, 'one'));
    command(t, 'ses_rs11', 'git reflog expire; four commits', () => {
      t.git('reflog', 'expire', '--expire=now', '--all');
      for (const m of ['two', 'three', 'four', 'five']) commit(t, m)();
    });
    const head = t.moves('ses_rs11').filter((m) => t.ref(m) === '.git/HEAD').map((m) => m.detail.reflog.message);
    same(head, ['commit: one', 'commit: two', 'commit: three', 'commit: four', 'commit: five']);
    same(gaps(t, 'ses_rs11').filter((m) => /^git's own record of how HEAD moved was rewritten/.test(m.detail.lost)).length, 1, 'one gap');
  } finally {
    t.done();
  }
});

it('RS11b (Fable 3: a log rewritten in place, its file id kept, longer than before): its last bytes read are not what they were, so it is named and read again', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs11b');
    command(t, 'ses_rs11b', 'git commit', commit(t, 'one'));
    const head = path.join(t.root, '.git', 'logs', 'HEAD');
    const ino = fs.statSync(head).ino;
    command(t, 'ses_rs11b', 'rewrite the log in place', () => fs.writeFileSync(head, line(sha('c'), sha('d'), 'commit: replaced').repeat(3) + line(sha('d'), sha('e'), 'commit: new')));
    same(fs.statSync(head).ino, ino, 'the same file');
    same(gaps(t, 'ses_rs11b').filter((m) => /^git's own record of how HEAD moved was rewritten/.test(m.detail.lost)).length, 1);
    same(t.moves('ses_rs11b').filter((m) => t.ref(m) === '.git/HEAD').map((m) => m.detail.reflog.message), ['commit: one', 'commit: replaced', 'commit: new']);
  } finally {
    t.done();
  }
});

it('RS12 (Fable 4: a byte that is not UTF-8): a reflog line with one does not make the next move vanish', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs12');
    const head = path.join(t.root, '.git', 'logs', 'HEAD');
    command(t, 'ses_rs12', 'a name in Latin-1', () => fs.appendFileSync(head, Buffer.concat([Buffer.from(`${sha('a')} ${sha('b')} Jos`), Buffer.from([0xe9]), Buffer.from(` <j@example.invalid> ${Math.floor(Date.now() / 1000)} +0000\tcommit: latin1\n`)])));
    command(t, 'ses_rs12', 'git commit', commit(t, 'after-latin1'));
    same(t.moves('ses_rs12').filter((m) => t.ref(m) === '.git/HEAD').map((m) => m.detail.reflog.message), ['commit: latin1', 'commit: after-latin1']);
    same(gaps(t, 'ses_rs12'), [], 'no false gap');
  } finally {
    t.done();
  }
});

it("RS13 (Fable 5: history before the session): a worktree entered, and a branch renamed, are not read back as this session's moves; a commit in the worktree then is", () => {
  const t = setup({ followWorktrees: true });
  try {
    t.git('branch', 'feature');
    const wt = path.join(t.base, 'wt');
    t.git('worktree', 'add', '-q', '-b', 'side', wt);
    for (const m of ['before-1', 'before-2']) {
      fs.appendFileSync(path.join(wt, 'a.js'), `${m}\n`);
      gitIn(wt)('commit', '-q', '--no-verify', '-am', m);
    }
    prompt(t, 'ses_rs13');
    const b = { session_id: 'ses_rs13', transcript_path: path.join(t.base, 'none.jsonl'), cwd: wt, tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'r_wt_ls' };
    t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
    t.router.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
    command(t, 'ses_rs13', 'git branch -m feature renamed', () => t.git('branch', '-m', 'feature', 'renamed'));
    const msgs = t.moves('ses_rs13').map((m) => m.detail.reflog.message);
    same(msgs.filter((m) => /before-|Created from/.test(m)), [], 'no history: ' + JSON.stringify(msgs));
    same(gaps(t, 'ses_rs13'), [], 'a rename is no removal');
    const c = { ...b, tool_input: { command: 'git commit' }, tool_use_id: 'r_wt_commit' };
    t.router.payload({ ...c, hook_event_name: 'PreToolUse' }, { channel: 'command' });
    fs.appendFileSync(path.join(wt, 'a.js'), 'in-session\n');
    gitIn(wt)('commit', '-q', '--no-verify', '-am', 'in-session');
    t.router.payload({ ...c, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
    const linked = t.moves('ses_rs13').filter((m) => /worktrees[/\\]wt[/\\]head$/i.test(t.ref(m)));
    same(linked.map((m) => m.detail.reflog.message), ['commit: in-session'], "the linked worktree's own HEAD log");
  } finally {
    t.done();
  }
});

it('RS14 (Fable 8: after its end): a session that ended, or was released, gets no more moves; its last read is at its end', () => {
  const t = setup({ watchBeatMs: 0 });
  try {
    prompt(t, 'ses_rs14');
    command(t, 'ses_rs14', 'ls', null);
    commit(t, 'before-end')(); // no command around it: read at the end
    t.router.payload({ session_id: 'ses_rs14', transcript_path: path.join(t.base, 'none.jsonl'), cwd: t.root, hook_event_name: 'SessionEnd' }, { channel: 'command' });
    commit(t, 'after-end')();
    t.router.poll();
    command(t, 'ses_rs14', 'a late command after the end', null); // a late payload does not start reading again
    commit(t, 'after-late')();
    t.router.poll();
    same(t.moves('ses_rs14').map((m) => m.detail.reflog.message).filter((m) => m.startsWith('commit')), ['commit: before-end']);
  } finally {
    t.done();
  }
  const u = setup({ watchBeatMs: 0, releaseMs: 1 });
  try {
    prompt(u, 'ses_rs14b');
    command(u, 'ses_rs14b', 'ls', null);
    const until = Date.now() + 20;
    while (Date.now() < until); // past the release
    u.router.poll();
    same(u.router.held().includes('ses_rs14b'), false, 'released');
    commit(u, 'after-release')();
    u.router.poll();
    same(u.moves('ses_rs14b'), []);
  } finally {
    u.done();
  }
});

// Windows has no FIFO a project folder can hold (regular-file.js), so RS15 runs on Linux and macOS only.
(process.platform === 'win32' ? () => {} : it)('RS15 (Fable 1: a FIFO where git keeps a file): a followed worktree whose .git names a folder holding a FIFO for commondir does not hold the intake', () => {
  const t = setup({ followWorktrees: true });
  let writer = null;
  try {
    const wt = path.join(t.base, 'wt');
    t.git('worktree', 'add', '-q', '-b', 'side', wt);
    prompt(t, 'ses_rs15');
    const b = { session_id: 'ses_rs15', transcript_path: path.join(t.base, 'none.jsonl'), cwd: wt, tool_name: 'Bash', tool_input: { command: 'ls' }, tool_use_id: 'r_fifo_ls' };
    t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
    t.router.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
    const admin = path.join(t.base, 'admin');
    fs.mkdirSync(admin);
    const fifo = path.join(admin, 'commondir');
    assert.strictEqual(spawnSync('mkfifo', [fifo]).status, 0, 'mkfifo');
    writer = require('child_process').spawn('sh', ['-c', `sleep 3; printf x > "${fifo}"`], { stdio: 'ignore' });
    const c = { ...b, tool_input: { command: 'rewrite .git' }, tool_use_id: 'r_fifo_cmd' };
    t.router.payload({ ...c, hook_event_name: 'PreToolUse' }, { channel: 'command' });
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${admin}\n`);
    const at = Date.now();
    t.router.payload({ ...c, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
    assert.ok(Date.now() - at < 2000, `the command's end took ${Date.now() - at} ms`);
  } finally {
    if (writer) writer.kill('SIGKILL');
    t.done();
  }
});

it("RS16 (below Fable's cut: the pairing): another branch moved between the same two commits as HEAD's commit is its own move, not a repeat", () => {
  const t = setup();
  try {
    t.git('branch', 'other');
    prompt(t, 'ses_rs16');
    const before = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs16', 'git commit; git branch -f other HEAD', () => {
      commit(t, 'paired')();
      t.git('branch', '-f', 'other', 'HEAD');
    });
    const other = t.moves('ses_rs16').filter((m) => /refs[/\\]heads[/\\]other$/.test(t.ref(m)));
    same(other.map((m) => [m.detail.reflog.from, m.detail.reflog.to]), [[before, t.git('rev-parse', 'HEAD')]]);
    same(t.moves('ses_rs16').filter((m) => /refs[/\\]heads[/\\]main$/.test(t.ref(m))).length, 0, "main's line repeats HEAD's");
  } finally {
    t.done();
  }
});

it("RS17 (below Fable's cut: every log under logs/refs): a stash and a tag's reflog are read", () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs17');
    command(t, 'ses_rs17', 'git stash; git tag', () => {
      fs.appendFileSync(path.join(t.root, 'a.js'), 'stashed\n');
      t.git('stash', '-q');
      t.git('-c', 'core.logAllRefUpdates=always', 'tag', 'v1');
    });
    const refs = t.moves('ses_rs17').filter((m) => !m.detail.reflog.unlogged).map((m) => t.ref(m).replace(/\\/g, '/'));
    assert.ok(refs.includes('.git/refs/stash'), JSON.stringify(refs));
    assert.ok(refs.includes('.git/refs/tags/v1'), JSON.stringify(refs));
  } finally {
    t.done();
  }
});

it("RS18 (Fable 2: a line not in git's shape): named in a gap, never dropped with nothing said", () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs18');
    command(t, 'ses_rs18', 'echo >> .git/logs/HEAD', () => fs.appendFileSync(path.join(t.root, '.git', 'logs', 'HEAD'), 'not a reflog line\n'));
    same(gaps(t, 'ses_rs18').filter((m) => /^1 line of git's own record of how HEAD moved was not in git's shape/.test(m.detail.lost)).length, 1, JSON.stringify(gaps(t, 'ses_rs18')));
  } finally {
    t.done();
  }
});

it('RS19 (a line git is still writing, and the read limit): half a line waits for its end; a line past the limit is named and skipped, and reading goes on', () => {
  const t = setup({ refReadBytes: 200 });
  try {
    prompt(t, 'ses_rs19');
    const head = path.join(t.root, '.git', 'logs', 'HEAD');
    const whole = line(sha('1'), sha('2'), 'commit: halves');
    command(t, 'ses_rs19', 'half a line', () => fs.appendFileSync(head, whole.slice(0, 50)));
    same(t.moves('ses_rs19'), [], 'not yet');
    command(t, 'ses_rs19', 'the rest', () => fs.appendFileSync(head, whole.slice(50)));
    command(t, 'ses_rs19', 'a long line, then a short one', () => fs.appendFileSync(head, line(sha('3'), sha('4'), `commit: ${'x'.repeat(400)}`) + line(sha('5'), sha('6'), 'commit: short')));
    same(t.moves('ses_rs19').map((m) => m.detail.reflog.message), ['commit: halves', 'commit: short']);
    same(gaps(t, 'ses_rs19').filter((m) => /longer than 200 bytes/.test(m.detail.lost)).length, 1);
    same(gaps(t, 'ses_rs19').filter((m) => /was rewritten/.test(m.detail.lost)), [], 'read on, not read again from its start');
  } finally {
    t.done();
  }
});

it('RS20 (the record of a move): its words redacted and cut to 200 characters, between two words; past the most logs read, one gap says so', () => {
  const t = setup({ refMaxLogs: 2 });
  try {
    const { redactText } = require('../src/opon/intake/redact');
    const secret = `token ghp_${'A1b2C3d4E5'.repeat(4).slice(0, 36)}`;
    assert.notStrictEqual(redactText(secret).text, secret, 'the redactor knows this shape');
    t.git('branch', 'b1');
    t.git('branch', 'b2');
    prompt(t, 'ses_rs20');
    same(gaps(t, 'ses_rs20').filter((m) => /more than 2 reflogs/.test(m.detail.lost)).length, 1, 'past the most read');
    const head = path.join(t.root, '.git', 'logs', 'HEAD');
    command(t, 'ses_rs20', 'two moves', () => fs.appendFileSync(head, line(sha('7'), sha('8'), `commit: ${secret}`) + line(sha('8'), sha('9'), `commit: ${'y'.repeat(300)}`)));
    const msgs = t.moves('ses_rs20').map((m) => m.detail.reflog.message);
    same(msgs, [redactText(`commit: ${secret}`).text.slice(0, 200), 'commit: …']);
  } finally {
    t.done();
  }
});

it("RS21 (the reflog's reader, readRange): at most maxBytes from a byte on, none past the end; a FIFO or a folder is null; every descriptor it opens is closed", () => {
  const { readRange } = require('../src/opon/intake/regular-file');
  const base = fs.realpathSync.native(tmpDir());
  try {
    const f = path.join(base, 'log');
    fs.writeFileSync(f, '0123456789');
    const text = (r) => (r ? [r.buf.toString('utf8'), r.size] : null);
    same(text(readRange(f, 4, 3)), ['456', 10], 'a part from byte 4');
    same(text(readRange(f, 8, 100)), ['89', 10], 'to the end, no further');
    same(text(readRange(f, 20, 5)), ['', 10], 'past the end: nothing, with the size');
    same(readRange(path.join(base, 'absent'), 0, 5), null, 'absent');
    same(readRange(base, 0, 5), null, 'a folder');
    if (process.platform !== 'win32') {
      const fifo = path.join(base, 'fifo');
      spawnSync('mkfifo', [fifo]);
      same(readRange(fifo, 0, 5), null, 'a FIFO: never read, never waited on');
      const open = () => fs.readdirSync('/dev/fd').length; // macOS and Linux only
      const before = open();
      for (let i = 0; i < 20; i++) for (const p of [f, fifo, base, path.join(base, 'absent')]) readRange(p, 2, 4);
      same(open(), before, 'every descriptor closed');
    }
  } finally {
    rmrf(base);
  }
});

// RS22-RS22d (18 Dec, O: "orunmila shouldnt miss anything"): a move git makes while the intake is stopped. Seen red first.
const restart = (t) => {
  t.router = createRouter(t.opts);
  return t.router.resume();
};
const kept = (t) => path.join(t.home, 'intake', 'reflogs.json');

it("RS22 (a restart): a move git made while the intake was stopped is recorded at the restart, after its gap, read on from where the last read ended; where it was read to is kept owner-only, never the reflog's text", () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs22');
    command(t, 'ses_rs22', 'git commit', commit(t, 'before-stop'));
    t.router.stop('test');
    const text = fs.readFileSync(kept(t), 'utf8');
    // Each ref's object id is kept since owed item 2 (where the refs stood, for a move with no reflog line); the session's
    // own log holds such ids already. Git's words, name and email for a move are never kept.
    assert.ok(!text.includes('before-stop') && !text.includes('t@example.invalid'), `no reflog text kept: ${text}`);
    if (process.platform !== 'win32') same(fs.statSync(kept(t)).mode & 0o777, 0o600, 'owner-only');
    commit(t, 'while-stopped')();
    const n0 = t.marks('ses_rs22').length;
    restart(t);
    const after = t.marks('ses_rs22').slice(n0);
    const gapAt = after.findIndex((m) => m.says === 'gap' && /while it was not running/.test(m.detail.lost));
    const moveAt = after.findIndex((m) => m.source === 'git' && m.detail && m.detail.reflog);
    assert.ok(gapAt >= 0 && moveAt > gapAt, `the move after the restart's gap: ${JSON.stringify(after.map((m) => m.says))}`);
    command(t, 'ses_rs22', 'ls', null);
    same(t.moves('ses_rs22').filter((m) => t.ref(m) === '.git/HEAD').map((m) => m.detail.reflog.message), ['commit: before-stop', 'commit: while-stopped'], 'each once');
    same(gaps(t, 'ses_rs22'), [], 'nothing named rewritten or lost');
  } finally {
    t.done();
  }
});

it('RS22b (a restart, where the reflogs were read to unreadable or never kept): a gap names it, and they are read from the next payload on', () => {
  for (const [text, words] of [
    ['{not json', /read to before it stopped could not be read \(.*: not JSON\)/],
    [null, /read to before it stopped was not kept/],
    ['{"ses_rs22b":{"since":"x"}}', /could not be read \(.*: this session's entry is not in its shape\)/],
  ]) {
    const t = setup();
    try {
      prompt(t, 'ses_rs22b');
      t.router.stop('test');
      if (text === null) fs.unlinkSync(kept(t));
      else fs.writeFileSync(kept(t), text);
      commit(t, 'lost')();
      restart(t);
      const named = gaps(t, 'ses_rs22b').filter((m) => /^git's own records of how refs moved while the intake was not running/.test(m.detail.lost));
      same(named.length, 1, JSON.stringify(gaps(t, 'ses_rs22b')));
      assert.ok(words.test(named[0].detail.lost), named[0].detail.lost);
      command(t, 'ses_rs22b', 'git commit', commit(t, 'after'));
      same(t.moves('ses_rs22b').map((m) => m.detail.reflog.message), ['commit: after']);
    } finally {
      t.done();
    }
  }
});

it("RS22c (a reflog rewritten while the intake was stopped): read again from its start, its moves since the last read before the stop only, so one recorded before the stop is not recorded twice", () => {
  let wall = Date.now() + 1000 * 1000; // after every line setup's git wrote, so its own lines are before the session
  const S = Math.floor(wall / 1000);
  const t = setup({ clock: () => ({ mono: nowMono(), wall: new Date(wall).toISOString() }) });
  try {
    prompt(t, 'ses_rs22c');
    wall += 100 * 1000;
    const head = path.join(t.root, '.git', 'logs', 'HEAD');
    command(t, 'ses_rs22c', 'a move', () => fs.appendFileSync(head, line(sha('1'), sha('2'), 'commit: mid', S + 50)));
    same(t.moves('ses_rs22c').map((m) => m.detail.reflog.message), ['commit: mid']);
    t.router.stop('test');
    const text = fs.readFileSync(head, 'utf8');
    fs.writeFileSync(head, text.replace('commit: mid', 'commit: MID') + line(sha('2'), sha('3'), 'commit: new', S + 200));
    wall += 200 * 1000;
    restart(t);
    same(gaps(t, 'ses_rs22c').filter((m) => /was rewritten/.test(m.detail.lost)).length, 1, 'the rewrite named');
    same(t.moves('ses_rs22c').map((m) => m.detail.reflog.message), ['commit: mid', 'commit: new']);
  } finally {
    t.done();
  }
});

it("RS22d (where the reflogs were read to cannot be kept): the old place is removed and the intake's error log says so, so a restart names a gap and never records a move twice", () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs22d');
    command(t, 'ses_rs22d', 'git commit', commit(t, 'one'));
    assert.ok(fs.existsSync(kept(t)), 'kept after the first move');
    fs.mkdirSync(path.join(t.home, 'intake', `reflogs.json.${process.pid}.tmp`)); // the next save cannot be written
    command(t, 'ses_rs22d', 'git commit', commit(t, 'two'));
    same(fs.existsSync(kept(t)), false, 'the old place removed');
    command(t, 'ses_rs22d', 'ls', null); // a second save that fails: named once
    const errs = fs.readFileSync(path.join(t.home, 'intake', 'errors.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).reason);
    same(errs.filter((r) => /^where git's reflogs were read to could not be kept/.test(r)).length, 1, JSON.stringify(errs));
    t.router.stop('test');
    commit(t, 'three')();
    restart(t);
    same(gaps(t, 'ses_rs22d').filter((m) => /read to before it stopped was not kept/.test(m.detail.lost)).length, 1, JSON.stringify(gaps(t, 'ses_rs22d')));
    same(t.moves('ses_rs22d').map((m) => m.detail.reflog.message), ['commit: one', 'commit: two']);
  } finally {
    t.done();
  }
});


// RS24-RS24k (18 Dec, step 2.4's owed item 2, O: "orunmila shouldnt miss anything"): a ref that moves with no reflog
// line. Git keeps no reflog for a tag by default (RS17 needed `always`), makes none for a ref where
// core.logAllRefUpdates is off, and a ref file (or HEAD) written straight leaves none. The refs themselves are listed at
// each read; each move no reflog line gave is a git mark, `unlogged`, with no words. Seen red first.
const ZERO = '0'.repeat(40);
const allGaps = (t, sid) => t.marks(sid).filter((m) => m.says === 'gap' && typeof m.detail.lost === 'string');
const movesOf = (t, sid, tail) => t.moves(sid).filter((m) => t.ref(m).replace(/\\/g, '/').endsWith(tail)).map((m) => [m.detail.reflog.from, m.detail.reflog.to, m.detail.reflog.message, m.detail.reflog.unlogged === true]);
const unlogged = (t, sid) => t.moves(sid).filter((m) => m.detail.reflog.unlogged === true);
const writeRef = (t, rel, text) => () => fs.writeFileSync(path.join(t.root, '.git', ...rel.split('/')), text);

it("RS24 (a tag, which git keeps no reflog for): made, moved and deleted, each is an unlogged git mark, from and to its commits, git's zero id for made and deleted, no words", () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs24');
    const one = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24', 'git tag v1', () => t.git('tag', 'v1'));
    command(t, 'ses_rs24', 'git commit', commit(t, 'two'));
    const two = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24', 'git tag -f v1', () => t.git('tag', '-f', 'v1'));
    command(t, 'ses_rs24', 'git tag -d v1', () => t.git('tag', '-d', 'v1'));
    same(movesOf(t, 'ses_rs24', '.git/refs/tags/v1'), [[ZERO, one, '', true], [one, two, '', true], [two, ZERO, '', true]]);
    same(unlogged(t, 'ses_rs24').length, 3, 'the commit, which git logged, is not one of them');
  } finally {
    t.done();
  }
});

it('RS24b (a branch made with its reflog off, a ref file written straight, a lock file): each move is an unlogged git mark; a lock file is no ref', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs24b');
    const one = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24b', 'git branch quiet', () => t.git('-c', 'core.logAllRefUpdates=false', 'branch', 'quiet'));
    command(t, 'ses_rs24b', 'git commit', commit(t, 'two'));
    const two = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24b', 'echo > .git/refs/heads/main', writeRef(t, 'refs/heads/main', `${one}\n`));
    command(t, 'ses_rs24b', 'a lock', writeRef(t, 'refs/heads/held.lock', `${two}\n`));
    same(movesOf(t, 'ses_rs24b', '.git/refs/heads/quiet'), [[ZERO, one, '', true]]);
    same(movesOf(t, 'ses_rs24b', '.git/refs/heads/main'), [[two, one, '', true]], "the commit is HEAD's line; the write is the list's");
    same(movesOf(t, 'ses_rs24b', 'held.lock'), [], 'a lock file');
    command(t, 'ses_rs24b', 'a symbolic ref', writeRef(t, 'refs/heads/sym', 'ref: refs/heads/main\n'));
    same(movesOf(t, 'ses_rs24b', '.git/refs/heads/sym'), [], 'a symbolic ref is not compared');
    const errs = path.join(t.home, 'intake', 'errors.jsonl');
    same(fs.existsSync(errs) ? fs.readFileSync(errs, 'utf8').trim() : '', '', 'nothing refused on the way to the record');
    // RS-67 (traced 22 Dec): a symbolic ref let into the list makes a mark out of the schema's shape, which the session
    // log quarantines (never drops). So the quarantine log is read too: its header alone.
    same(checkLog(path.join(t.home, 'sessions', 'ses_rs24b'), 'quarantine').records.length, 1, 'nothing quarantined: no mark out of its shape');
    same(movesOf(t, 'ses_rs24b', '.git/HEAD').map((m) => m[3]), [false], 'HEAD on its branch: its moves are the branch\'s');
  } finally {
    t.done();
  }
});

it('RS24c (packed refs): git pack-refs moves nothing; a tag removed from packed-refs is an unlogged git mark', () => {
  const t = setup();
  try {
    t.git('tag', 'p1');
    const one = t.git('rev-parse', 'HEAD');
    prompt(t, 'ses_rs24c');
    command(t, 'ses_rs24c', 'git pack-refs --all', () => t.git('pack-refs', '--all'));
    same(t.moves('ses_rs24c'), [], 'packing moves no ref');
    command(t, 'ses_rs24c', 'git tag -d p1', () => t.git('tag', '-d', 'p1'));
    same(movesOf(t, 'ses_rs24c', '.git/refs/tags/p1'), [[one, ZERO, '', true]]);
    const packed = path.join(t.root, '.git', 'packed-refs');
    command(t, 'ses_rs24c', 'a line no ref can have', () => fs.appendFileSync(packed, `${one} refs/../../evil\n`));
    same(t.moves('ses_rs24c').filter((m) => /evil$/.test(t.ref(m))), [], 'a name that leaves refs/ is not listed');
  } finally {
    t.done();
  }
});

it('RS24d (the bound): past the most refs listed, one gap says so and the refs are not compared', () => {
  const t = setup({ refListMax: 2 });
  try {
    t.git('tag', 'b1');
    prompt(t, 'ses_rs24d');
    command(t, 'ses_rs24d', 'git tag b2', () => t.git('tag', 'b2'));
    command(t, 'ses_rs24d', 'git tag b3', () => t.git('tag', 'b3'));
    same(allGaps(t, 'ses_rs24d').filter((m) => /^git's refs, for a move git keeps no reflog for .*: more than 2 refs, so they are not compared/.test(m.detail.lost)).length, 1, JSON.stringify(allGaps(t, 'ses_rs24d')));
    same(unlogged(t, 'ses_rs24d'), [], 'not compared');
  } finally {
    t.done();
  }
});

it('RS24e (a restart): a tag made while the intake was stopped is recorded exactly at the restart, after its gap; a logged move then is recorded once, from its log', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs24e');
    command(t, 'ses_rs24e', 'ls', null);
    t.router.stop('test');
    const one = t.git('rev-parse', 'HEAD');
    t.git('tag', 'while');
    commit(t, 'logged')();
    const two = t.git('rev-parse', 'HEAD');
    const n0 = t.marks('ses_rs24e').length;
    restart(t);
    const after = t.marks('ses_rs24e').slice(n0);
    const gapAt = after.findIndex((m) => m.says === 'gap' && /while it was not running/.test(m.detail.lost));
    const tagAt = after.findIndex((m) => m.source === 'git' && m.detail && m.detail.reflog && /tags[/\\]while$/.test(t.ref(m)));
    assert.ok(gapAt >= 0 && tagAt > gapAt, `the tag after the restart's gap: ${JSON.stringify(after.map((m) => m.says))}`);
    same(movesOf(t, 'ses_rs24e', '.git/refs/tags/while'), [[ZERO, one, '', true]]);
    same(movesOf(t, 'ses_rs24e', '.git/HEAD'), [[one, two, 'commit: logged', false]], 'the commit once, from its log');
    same(unlogged(t, 'ses_rs24e').length, 1, 'the commit is not a second, unlogged move of main');
    same(allGaps(t, 'ses_rs24e').filter((m) => /was not kept/.test(m.detail.lost)), [], 'where the refs stood was kept');
  } finally {
    t.done();
  }
});

it("RS24f (git's order: the line, then the ref): a move whose reflog line came a read before its ref is one move, from its log, never also an unlogged one", () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs24f');
    const one = t.git('rev-parse', 'HEAD');
    const mainLog = path.join(t.root, '.git', 'logs', 'refs', 'heads', 'main');
    command(t, 'ses_rs24f', 'the line first', () => fs.appendFileSync(mainLog, line(one, sha('e'), 'commit: early')));
    command(t, 'ses_rs24f', 'ls', null);
    command(t, 'ses_rs24f', 'then the ref', writeRef(t, 'refs/heads/main', `${sha('e')}\n`));
    same(movesOf(t, 'ses_rs24f', '.git/refs/heads/main'), [[one, sha('e'), 'commit: early', false]]);
  } finally {
    t.done();
  }
});

it('RS24g (written back): a ref git logged a move to, then written straight elsewhere and straight back, is two unlogged moves', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs24g');
    command(t, 'ses_rs24g', 'git commit', commit(t, 'two'));
    const two = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24g', 'away', writeRef(t, 'refs/heads/main', `${sha('3')}\n`));
    command(t, 'ses_rs24g', 'back', writeRef(t, 'refs/heads/main', `${two}\n`));
    // A line whose ref is then written elsewhere is used up by that move: the ref written to the line's commit later is a
    // move of its own.
    command(t, 'ses_rs24g', 'a line only', () => fs.appendFileSync(path.join(t.root, '.git', 'logs', 'refs', 'heads', 'main'), line(two, sha('7'), 'commit: never')));
    command(t, 'ses_rs24g', 'elsewhere', writeRef(t, 'refs/heads/main', `${sha('8')}\n`));
    command(t, 'ses_rs24g', 'to the line', writeRef(t, 'refs/heads/main', `${sha('7')}\n`));
    same(movesOf(t, 'ses_rs24g', '.git/refs/heads/main'), [[two, sha('3'), '', true], [sha('3'), two, '', true], [two, sha('7'), 'commit: never', false], [two, sha('8'), '', true], [sha('8'), sha('7'), '', true]]);
  } finally {
    t.done();
  }
});

it('RS24h (HEAD): a detached HEAD written straight, and HEAD put back on a branch straight, are unlogged moves; a checkout and a commit git logged are not', () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs24h');
    const one = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24h', 'git checkout --detach', () => t.git('checkout', '-q', '--detach'));
    command(t, 'ses_rs24h', 'git commit', commit(t, 'two'));
    const two = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24h', 'echo > .git/HEAD', writeRef(t, 'HEAD', `${one}\n`));
    command(t, 'ses_rs24h', 'echo ref > .git/HEAD', writeRef(t, 'HEAD', 'ref: refs/heads/main\n'));
    const head = movesOf(t, 'ses_rs24h', '.git/HEAD');
    same(head.filter((m) => !m[3]).map((m) => [m[0], m[1]]), [[one, one], [one, two]], 'the checkout and the commit, from the log');
    same(head.filter((m) => m[3]), [[two, one, '', true], [one, one, '', true]]);
  } finally {
    t.done();
  }
});

it("RS24i (HEAD's log only): a branch made with its reflog off is its own unlogged move; a commit on it, which only HEAD's log gives, is not also one", () => {
  const t = setup();
  try {
    prompt(t, 'ses_rs24i');
    const one = t.git('rev-parse', 'HEAD');
    command(t, 'ses_rs24i', 'git checkout -b quiet2', () => t.git('-c', 'core.logAllRefUpdates=false', 'checkout', '-q', '-b', 'quiet2'));
    command(t, 'ses_rs24i', 'git commit', () => {
      fs.appendFileSync(path.join(t.root, 'a.js'), 'q\n');
      t.git('-c', 'core.logAllRefUpdates=false', 'commit', '-q', '--no-verify', '-am', 'q');
    });
    assert.ok(!fs.existsSync(path.join(t.root, '.git', 'logs', 'refs', 'heads', 'quiet2')), 'quiet2 has no reflog of its own');
    same(movesOf(t, 'ses_rs24i', '.git/refs/heads/quiet2'), [[ZERO, one, '', true]]);
    same(movesOf(t, 'ses_rs24i', '.git/HEAD').filter((m) => m[2] === 'commit: q').length, 1, "the commit, from HEAD's log");
    same(unlogged(t, 'ses_rs24i').length, 1);
  } finally {
    t.done();
  }
});

it('RS24j (reftable): a repository whose refs are kept in reftable form is named in one gap, never left silent', () => {
  const t = setup();
  try {
    fs.mkdirSync(path.join(t.root, '.git', 'reftable'));
    prompt(t, 'ses_rs24j');
    command(t, 'ses_rs24j', 'ls', null);
    same(allGaps(t, 'ses_rs24j').filter((m) => /^git's refs here are kept in reftable form, which Orunmila does not read/.test(m.detail.lost)).length, 1, JSON.stringify(allGaps(t, 'ses_rs24j')));
  } finally {
    t.done();
  }
});

it("RS24k (a linked worktree's own refs): one made there is an unlogged move; the worktree removed is not read as its refs removed", () => {
  const t = setup({ followWorktrees: true });
  try {
    const wt = path.join(t.base, 'wt');
    t.git('worktree', 'add', '-q', '-b', 'side', wt);
    prompt(t, 'ses_rs24k');
    const inWt = (text, run) => {
      const b = { session_id: 'ses_rs24k', transcript_path: path.join(t.base, 'none.jsonl'), cwd: wt, tool_name: 'Bash', tool_input: { command: text }, tool_use_id: `r_${++calls}` };
      t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
      if (run) run();
      t.router.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
    };
    inWt('ls', null);
    const id = gitIn(wt)('rev-parse', 'HEAD');
    inWt('git update-ref refs/bisect/bad HEAD', () => gitIn(wt)('update-ref', 'refs/bisect/bad', 'HEAD'));
    command(t, 'ses_rs24k', 'git worktree remove', () => t.git('worktree', 'remove', '--force', wt));
    command(t, 'ses_rs24k', 'ls', null);
    same(movesOf(t, 'ses_rs24k', 'refs/bisect/bad'), [[ZERO, id, '', true]], JSON.stringify(t.moves('ses_rs24k').map((m) => t.ref(m))));
  } finally {
    t.done();
  }
});


it("RS24l (a restart, where the refs stood not kept or not in its shape): one gap says so, a tag made while stopped is not recorded, and the refs are compared again from the restart on", () => {
  const spoils = [
    (e) => {
      delete e.refs;
    },
    (e) => {
      const b = Object.keys(e.refs.bases)[0];
      e.refs.bases[b][Object.keys(e.refs.bases[b])[0]] = 'zz';
    },
  ];
  for (const spoil of spoils) {
    const t = setup();
    try {
      prompt(t, 'ses_rs24l');
      t.router.stop('test');
      const v = JSON.parse(fs.readFileSync(kept(t), 'utf8'));
      spoil(v.ses_rs24l);
      fs.writeFileSync(kept(t), JSON.stringify(v));
      t.git('tag', 'unseen');
      restart(t);
      same(allGaps(t, 'ses_rs24l').filter((m) => /^git's refs that keep no reflog .*: where they stood before the intake stopped was not kept/.test(m.detail.lost)).length, 1, JSON.stringify(allGaps(t, 'ses_rs24l')));
      same(unlogged(t, 'ses_rs24l'), [], 'not recorded: the gap says so');
      command(t, 'ses_rs24l', 'git tag later', () => t.git('tag', 'later'));
      same(movesOf(t, 'ses_rs24l', '.git/refs/tags/later').length, 1, 'compared again from the restart on');
    } finally {
      t.done();
    }
  }
});

/** NB1 and NB2 (1.3.1, found 26 Dec 2026 scoring 1.3.0 on real sessions): what the record names when a branch is made. */
const namedMoves = (t, id) => t.moves(id).map((m) => [t.ref(m).split(path.sep).join('/'), m.detail.reflog.message]);

it("NB1 (1.3.1): a worktree made with a new branch: the branch is named by a row of its own, beside the worktree's HEAD", () => {
  const t = setup({ followWorktrees: true });
  try {
    prompt(t, 'ses_nb1');
    const wt = path.join(t.base, 'wt');
    command(t, 'ses_nb1', `git worktree add ${wt} -b feature`, () => t.git('worktree', 'add', '-q', wt, '-b', 'feature'));
    const rows = namedMoves(t, 'ses_nb1');
    same(rows.filter(([ref]) => ref === '.git/refs/heads/feature'), [['.git/refs/heads/feature', 'branch: Created from HEAD']], JSON.stringify(rows));
    same(rows.some(([ref]) => ref.endsWith('worktrees/wt/HEAD')), true, "the worktree's HEAD still has its row");
  } finally {
    t.done();
  }
});

it('NB2 (1.3.1): a first commit, which git writes for HEAD and for its branch in the same words, is still one row', () => {
  const t = setup();
  try {
    prompt(t, 'ses_nb2');
    command(t, 'ses_nb2', 'git checkout --orphan fresh && git commit -m first', () => {
      t.git('checkout', '-q', '--orphan', 'fresh');
      t.git('commit', '-q', '--no-verify', '-m', 'first');
    });
    same(namedMoves(t, 'ses_nb2').filter(([, words]) => words === 'commit (initial): first'), [['.git/HEAD', 'commit (initial): first']]);
  } finally {
    t.done();
  }
});

it('NB3 (1.3.1): a branch made with no words of its own, then taken by a worktree in the same second, is still named', () => {
  const t = setup({ followWorktrees: true });
  try {
    prompt(t, 'ses_nb3');
    const wt = path.join(t.base, 'wt');
    command(t, 'ses_nb3', `git update-ref --create-reflog refs/heads/quiet HEAD && git worktree add ${wt} quiet`, () => {
      const at = `${Math.floor(Date.now() / 1000)} +0000`; // one second for both, whatever the machine's speed
      const was = process.env.GIT_COMMITTER_DATE;
      process.env.GIT_COMMITTER_DATE = at;
      try {
        t.git('update-ref', '--create-reflog', 'refs/heads/quiet', 'HEAD');
        t.git('worktree', 'add', '-q', wt, 'quiet');
      } finally {
        if (was === undefined) delete process.env.GIT_COMMITTER_DATE;
        else process.env.GIT_COMMITTER_DATE = was;
      }
    });
    const rows = namedMoves(t, 'ses_nb3');
    same(rows.filter(([ref]) => ref === '.git/refs/heads/quiet').length, 1, JSON.stringify(rows));
  } finally {
    t.done();
  }
});

it('NB4 (1.3.1): a first commit written straight to HEAD with no words is one row, not one for HEAD and one for its branch', () => {
  const t = setup();
  try {
    prompt(t, 'ses_nb4');
    const one = t.git('rev-parse', 'HEAD');
    command(t, 'ses_nb4', 'git checkout --orphan bare && git update-ref HEAD <commit>', () => {
      t.git('checkout', '-q', '--orphan', 'bare');
      t.git('update-ref', 'HEAD', one);
    });
    const made = t.moves('ses_nb4').filter((m) => /^0+$/.test(m.detail.reflog.from)).map((m) => t.ref(m).split(path.sep).join('/'));
    same(made, ['.git/HEAD'], JSON.stringify(namedMoves(t, 'ses_nb4')));
  } finally {
    t.done();
  }
});

runAll('ref-stain');
