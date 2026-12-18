// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/command-stain.js: Protocol 1.3.0, step 2.3, "command stain" (research/protocol-plan-2026-12-16/PLAN.md, Phase 2,
 * step 2.3; slice-2.3-plan.md). Written before the code (18 Dec) and seen red first.
 *
 * A command run in a folder no watch of the session covers is fingerprinted around: its folder is listed at the
 * command's start and again at its end, and each file made, changed or removed in between is recorded as Orunmila's own
 * `fingerprinted` mark, its cause the command's call id. The router, real files, hand-built payloads in Claude Code's
 * shapes, made-up contents; no session data. Each runs on macOS here; Linux and Windows run it in CI.
 */

const fs = require('fs');
const path = require('path');
const { assert, it, runAll, tmpDir, rmrf } = require('./helpers');
const { slash } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { checkLog } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');
const SRC = path.join(__dirname, '..', 'src');

function same(got, want, why = '') {
  assert.deepStrictEqual(got, want, `${why ? why + ': ' : ''}got ${JSON.stringify(got)}`);
}

/** A session's project (sub/a.js), a scratch folder beside it no watch covers, and an intake router with the stain. */
function setup(over = {}) {
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sub', 'a.js'), 'a\n');
  fs.mkdirSync(path.join(scratch, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(scratch, 'keep.txt'), 'keep\n');
  fs.writeFileSync(path.join(scratch, 'lib', 'edit.js'), 'one\n');
  fs.writeFileSync(path.join(scratch, 'lib', 'gone.js'), 'gone\n');
  const home = path.join(base, 'home');
  const opts = { home, outsideHome: path.join(base, 'userhome'), clock: () => ({ mono: nowMono(), wall: new Date().toISOString() }), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], sentinel: true, watchRows: true, commandStain: true, ...over };
  fs.mkdirSync(opts.outsideHome, { recursive: true });
  const t = { base, root, scratch, home, opts, router: createRouter(opts) };
  t.marks = (id) => checkLog(path.join(home, 'sessions', id), 'raw').records.map((r) => r.rec).slice(1);
  t.stained = (id) => t.marks(id).filter((m) => m.source === 'process' && m.says === 'fingerprinted');
  t.gaps = (id) => t.marks(id).filter((m) => m.says === 'gap' && m.detail && typeof m.detail.lost === 'string' && m.detail.lost.startsWith('changes on disk under '));
  t.done = () => {
    try {
      t.router.stop('test');
    } finally {
      rmrf(base);
    }
  };
  return t;
}

const prompt = (t, sid) => t.router.payload({ session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
let calls = 0;
/** The agent's Bash command, as Claude Code sends it: PreToolUse, its effect (`run`), then its end (`end`). */
function command(t, sid, text, run, cwd = t.root, end = 'PostToolUse') {
  const b = { session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd, tool_name: 'Bash', tool_input: { command: text }, tool_use_id: `c_${++calls}` };
  t.router.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
  if (run) run();
  const last = end === 'PostToolUse' ? { tool_response: { stdout: '', stderr: '', interrupted: false } } : { error: 'exit 1' };
  t.router.payload({ ...b, hook_event_name: end, ...last }, { channel: 'command' });
  return b.tool_use_id;
}
/** The scratch folder's three changes: lib/new.js made, lib/edit.js changed (another size), lib/gone.js removed. */
const threeChanges = (t) => () => {
  fs.writeFileSync(path.join(t.scratch, 'lib', 'new.js'), 'new\n');
  fs.writeFileSync(path.join(t.scratch, 'lib', 'edit.js'), 'one two\n');
  fs.rmSync(path.join(t.scratch, 'lib', 'gone.js'));
};
const shape = (m) => [m.target.path, m.target.outside, m.detail.exists, m.cause_hint];

it('CS1 (the stain): a command run in a folder no watch covers has each file it made, changed or removed recorded as a fingerprinted mark of Orunmila\'s own, its cause the command', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs1');
    const id = command(t, 'ses_cs1', 'node build.js', threeChanges(t), t.scratch);
    const got = t.stained('ses_cs1');
    same(got.map(shape), [
      [slash(path.join(t.scratch, 'lib', 'edit.js')), true, true, id],
      [slash(path.join(t.scratch, 'lib', 'gone.js')), true, false, id],
      [slash(path.join(t.scratch, 'lib', 'new.js')), true, true, id],
    ]);
    const made = got.find((m) => m.target.path.endsWith('/new.js'));
    same(made.detail.size, 4, 'its size');
    same(typeof made.detail.fingerprint, 'string', 'its fingerprint');
    same('fingerprint' in got.find((m) => m.target.path.endsWith('/gone.js')).detail, false, 'a removed file has none');
    same(got.every((m) => m.turn === null), true, 'a process mark carries no turn');
  } finally {
    t.done();
  }
});

it('CS2 (a leading cd): a command that changes into an unwatched folder first is fingerprinted there', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs2');
    const id = command(t, 'ses_cs2', `cd "${t.scratch}" && node build.js`, threeChanges(t));
    same(t.stained('ses_cs2').map((m) => m.cause_hint), [id, id, id]);
  } finally {
    t.done();
  }
});

it('CS3 (covered): a command run in the project, which the Sentinel watches, is not fingerprinted, in a folder under it either, and nothing is named', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs3');
    command(t, 'ses_cs3', 'node build.js', () => fs.writeFileSync(path.join(t.root, 'sub', 'b.js'), 'b\n'));
    command(t, 'ses_cs3', 'node build.js', () => fs.writeFileSync(path.join(t.root, 'sub', 'c.js'), 'c\n'), path.join(t.root, 'sub'));
    same(t.stained('ses_cs3'), []);
    same(t.gaps('ses_cs3'), []);
  } finally {
    t.done();
  }
});

it('CS4 (too broad): a command run in the home folder is named in one gap a session, never fingerprinted', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs4');
    const home = t.opts.outsideHome;
    command(t, 'ses_cs4', 'node a.js', () => fs.writeFileSync(path.join(home, 'x.txt'), 'x'), home);
    command(t, 'ses_cs4', 'node b.js', () => fs.writeFileSync(path.join(home, 'y.txt'), 'y'), home);
    same(t.stained('ses_cs4'), []);
    const gaps = t.gaps('ses_cs4');
    same(gaps.length, 1, 'one gap');
    same(gaps[0].detail.root, fs.realpathSync(home));
    assert.ok(/a command of this session ran there/.test(gaps[0].detail.lost), gaps[0].detail.lost);
  } finally {
    t.done();
  }
});

it('CS5 (the budget): a folder holding more files than the stain lists is named in one gap, never fingerprinted in part', () => {
  const t = setup({ stainMaxFiles: 2 });
  try {
    prompt(t, 'ses_cs5');
    command(t, 'ses_cs5', 'node build.js', threeChanges(t), t.scratch);
    same(t.stained('ses_cs5'), []);
    const gaps = t.gaps('ses_cs5');
    same(gaps.length, 1, 'one gap');
    assert.ok(/more than 2 files/.test(gaps[0].detail.lost), gaps[0].detail.lost);
  } finally {
    t.done();
  }
});

it('CS6 (the switch): with commandStain off nothing is fingerprinted; on by default, ORUNMILA_COMMAND_STAIN=0 or the switch file turns it off', () => {
  const t = setup({ commandStain: false });
  try {
    prompt(t, 'ses_cs6');
    command(t, 'ses_cs6', 'node build.js', threeChanges(t), t.scratch);
    same(t.stained('ses_cs6'), []);
    const sw = require('../src/opon/intake/switches');
    same(sw.commandStainOn({}, t.home), { on: true, from: 'default' });
    same(sw.commandStainOn({ ORUNMILA_COMMAND_STAIN: '0' }, t.home), { on: false, from: 'environment' });
    sw.setCommandStain(t.home, false);
    same(sw.commandStainOn({}, t.home), { on: false, from: 'switch' });
  } finally {
    t.done();
  }
});

it('CS7 (git\'s own folder): a change under .git is left to the ref stain, never fingerprinted here', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs7');
    fs.mkdirSync(path.join(t.scratch, '.git'), { recursive: true });
    command(t, 'ses_cs7', 'git commit', () => fs.writeFileSync(path.join(t.scratch, '.git', 'HEAD'), 'ref: x\n'), t.scratch);
    same(t.stained('ses_cs7'), []);
  } finally {
    t.done();
  }
});

it('CS8 (a failed command): a command that fails is fingerprinted at its end too', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs8');
    const id = command(t, 'ses_cs8', 'node build.js', threeChanges(t), t.scratch, 'PostToolUseFailure');
    same(t.stained('ses_cs8').map((m) => m.cause_hint), [id, id, id]);
  } finally {
    t.done();
  }
});

it('CS9 (a flood): past the most marks one command gets, the rest are named in one gap', () => {
  const t = setup({ stainMaxMarks: 2 });
  try {
    prompt(t, 'ses_cs9');
    command(t, 'ses_cs9', 'node build.js', threeChanges(t), t.scratch);
    same(t.stained('ses_cs9').length, 2, 'two recorded');
    const lost = t.marks('ses_cs9').filter((m) => m.says === 'gap' && /^1 more file changed under /.test(m.detail.lost));
    same(lost.length, 1, 'one gap names the rest');
  } finally {
    t.done();
  }
});

it('CS10 (the format): a stain mark is a valid mark', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs10');
    command(t, 'ses_cs10', 'node build.js', threeChanges(t), t.scratch);
    const { compile } = require('../src/verify/schema');
    const check = compile(require('../spec/mark.schema.json'));
    // Every mark of the session, the stain's rows (watched_as command) and marks among them.
    const bad = t.marks('ses_cs10').flatMap((m) => check(m).map((e) => `${m.says} ${e.path} ${e.keyword}`)).filter((e) => !/ \/(seq|prev_hash|hash) /.test(e));
    same(t.stained('ses_cs10').length, 3, 'three marks');
    same(t.marks('ses_cs10').filter((m) => m.detail && m.detail.watched_as === 'command').length, 1, 'its started row');
    same(bad, []);
  } finally {
    t.done();
  }
});

it('CS12 (its rows): a folder the stain lists has a started row at the command\'s start and an exited row at its end, watched_as command; a covered folder has none', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs12');
    command(t, 'ses_cs12', 'node build.js', threeChanges(t), t.scratch);
    command(t, 'ses_cs12', 'node build.js', null);
    const marks = t.marks('ses_cs12'); // one read, so the marks below are found by place in it
    const rows = marks.filter((m) => m.target && m.target.name === 'sentinel' && m.detail.root !== t.root);
    same(rows.map((m) => [m.says, m.detail.root, m.detail.watched_as || m.detail.reason]), [['started', t.scratch, 'command'], ['exited', t.scratch, 'the command ended']]);
    const at = (m) => marks.indexOf(m);
    const stained = marks.filter((m) => m.source === 'process' && m.says === 'fingerprinted');
    same(stained.length, 3, 'three changes');
    same(stained.every((m) => at(m) > at(rows[0]) && at(m) < at(rows[1])), true, "the stain's marks sit between its rows");
  } finally {
    t.done();
  }
});

it('CS13 (the proof): a command in a folder the stain listed is not "worked here, unwatched"; the same command with no stain row is', () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const header = { project_root: '/made/up/project', config: { exclusions: [] } };
  const row = (says, ms, root, as, watchers = 1) => ({ source: 'process', says, observed_at: new Date(ms).toISOString(), mono_ns: String(ms * 1e6), target: { kind: 'process', name: 'sentinel' }, detail: { root, watched_as: as, watchers, beat_ms: 60000 } });
  const t0 = Date.parse('2026-12-18T10:00:00.000Z');
  const project = [row('started', t0, '/made/up/project', 'project'), row('tick', t0 + 50000, '/made/up/project', 'project'), row('tick', t0 + 100000, '/made/up/project', 'project')];
  // A command of five minutes, longer than a beat's allowance: the stain's rows cover it from start to end.
  const stain = [row('started', t0 + 1000, '/made/up/scratch', 'command'), row('exited', t0 + 301000, '/made/up/scratch', 'command')];
  const events = [
    { type: 'user_prompt', ts: new Date(t0 + 500).toISOString(), cwd: '/made/up/project' },
    { type: 'command_run', ts: new Date(t0 + 300900).toISOString(), cwd: '/made/up/project', command: 'cd /made/up/scratch && node build.js' },
  ];
  const seen = watchProof({ header, marks: [...project, ...stain] }, { worked: { events } });
  same(seen.worked_unwatched, [], 'the stain covered it');
  const unseen = watchProof({ header, marks: project }, { worked: { events } });
  same(unseen.worked_unwatched, ['/made/up/scratch'], 'no stain row: unwatched');
  const failed = watchProof({ header, marks: [...project, stain[0], row('exited', t0 + 301000, '/made/up/scratch', 'command', 0)] }, { worked: { events } });
  same(failed.worked_unwatched, ['/made/up/scratch'], 'a stain that ended holding nothing covers nothing');
});

it("CS11 (the intake's words, install): the start line names the stain's state and where it came from; install turns it off and on, and says it once while unset", () => {
  const { spawnSync } = require('child_process');
  const { commandStainWords, commandStainOn } = require('../src/opon/intake/switches');
  const head = 'a command a session runs in a folder no watch covers is';
  same(commandStainWords({ on: true, from: 'default' }, '/made/up/switches.json'), `${head} fingerprinted before and after, each file it changed recorded (on by default; orunmila install --without-command-stain turns it off)`);
  same(commandStainWords({ on: false, from: 'environment' }, '/made/up/switches.json'), `${head} not fingerprinted (ORUNMILA_COMMAND_STAIN=0)`);
  same(commandStainWords({ on: false, from: 'switch' }, '/made/up/switches.json'), `${head} not fingerprinted (the switch in /made/up/switches.json)`);
  // install writes the settings of the folder it runs in: a scratch folder, never a repository (R3d-4's way).
  const base = fs.realpathSync(tmpDir());
  try {
    const oh = path.join(base, 'oh');
    const env = { ...process.env, HOME: base, USERPROFILE: base, ORUNMILA_HOME: oh, ORUNMILA_INTAKE_PORT: '0', ORUNMILA_UPDATES: '0' };
    delete env.ORUNMILA_COMMAND_STAIN;
    const install = (...a) => {
      const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'orunmila.js'), 'install', ...a], { cwd: base, env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      return r.stdout;
    };
    const note = 'On by default: a command the agent runs in a folder no watch covers is fingerprinted before and after, each file it changed recorded:';
    assert.ok(install('--gate-only').includes(note), 'said while unset');
    assert.ok(install('--without-command-stain').startsWith('Off ('), 'turned off');
    same(commandStainOn({}, oh), { on: false, from: 'switch' });
    same(install('--gate-only').includes(note), false, 'not said once chosen');
    assert.ok(install('--with-command-stain').startsWith('On ('), 'turned on');
    same(commandStainOn({}, oh), { on: true, from: 'switch' });
  } finally {
    rmrf(base);
  }
});

runAll('command-stain');
