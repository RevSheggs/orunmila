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

it('CS1b (UR, 1.3.0): a file the command made that cannot be read is recorded as there, and why its fingerprint is not known', () => {
  const t = setup();
  const openSync = fs.openSync;
  try {
    prompt(t, 'ses_cs1b');
    const shut = path.join(t.scratch, 'lib', 'shut.js');
    fs.openSync = function (p, flags, ...rest) {
      if (String(p) === shut && typeof flags === 'number') throw Object.assign(new Error('EACCES: refused by this test'), { code: 'EACCES' });
      return openSync.call(fs, p, flags, ...rest);
    };
    command(t, 'ses_cs1b', 'node build.js', () => fs.writeFileSync(shut, 'x\n'), t.scratch);
    same(t.stained('ses_cs1b').map((m) => m.detail), [{ exists: true, size: null, fingerprint: null, entry: 'unreadable', stained: 'created' }]);
  } finally {
    fs.openSync = openSync;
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
  const head = 'a folder no watch covers, where a session runs a command, is';
  same(commandStainWords({ on: true, from: 'default' }, '/made/up/switches.json'), `${head} fingerprinted before and after it, each file changed recorded (a folder too broad to list is named, not read) (on by default; orunmila install --without-command-stain turns it off)`);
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

// CS14-CS25: Fable's cold check of steps 2.2-2.4 (18 Dec), findings 6 and 9-12, each seen red first.
const send = (t, sid, ev, id, text, cwd, extra = {}) => t.router.payload({ session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd, tool_name: 'Bash', tool_input: { command: text, ...extra }, tool_use_id: id, hook_event_name: ev, ...(ev === 'PostToolUse' ? { tool_response: { stdout: '', stderr: '', interrupted: false } } : {}) }, { channel: 'command' });
const turnEnd = (t, sid, ev = 'Stop') => t.router.payload({ session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: ev }, { channel: 'command' });
const exitedRows = (t, sid) => t.marks(sid).filter((m) => m.says === 'exited' && m.target && m.target.name === 'sentinel' && m.detail.root !== t.root);

it("CS14 (Fable 6: a command whose end never came): at the turn's end, the session's end, past the most held and at the intake's stop, its folder is listed again and each change recorded, its row ended", () => {
  const t = setup({ stainPending: 1 });
  try {
    prompt(t, 'ses_cs14');
    send(t, 'ses_cs14', 'PreToolUse', 'c_int', 'node build.js', t.scratch);
    fs.writeFileSync(path.join(t.scratch, 'lib', 'new.js'), 'new\n');
    turnEnd(t, 'ses_cs14');
    same(t.stained('ses_cs14').map((m) => [path.basename(m.target.path), m.cause_hint]), [['new.js', 'c_int']], 'at the turn end');
    same(exitedRows(t, 'ses_cs14').map((m) => m.detail.reason), ["the turn ended before the command's end came: listed again then"]);
    prompt(t, 'ses_cs14');
    send(t, 'ses_cs14', 'PreToolUse', 'c_one', 'node one.js', t.scratch);
    fs.writeFileSync(path.join(t.scratch, 'one.txt'), '1\n');
    send(t, 'ses_cs14', 'PreToolUse', 'c_two', 'node two.js', path.join(t.scratch, 'lib')); // past the most held: c_one is listed again now
    same(t.stained('ses_cs14').filter((m) => m.cause_hint === 'c_one').map((m) => path.basename(m.target.path)), ['one.txt'], 'evicted');
    fs.writeFileSync(path.join(t.scratch, 'lib', 'two.js'), '2\n');
    t.router.payload({ session_id: 'ses_cs14', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: 'SessionEnd' }, { channel: 'command' });
    same(t.stained('ses_cs14').filter((m) => m.cause_hint === 'c_two').map((m) => path.basename(m.target.path)), ['two.js'], 'at the session end');
    same(exitedRows(t, 'ses_cs14').map((m) => m.detail.reason).slice(1), ['more commands waited for their end at once than Protocol holds: listed again early', 'the session ended while the command ran: listed again then']);
  } finally {
    t.done();
  }
  const u = setup();
  try {
    prompt(u, 'ses_cs14b');
    send(u, 'ses_cs14b', 'PreToolUse', 'c_stop', 'node build.js', u.scratch);
    fs.writeFileSync(path.join(u.scratch, 'stopped.txt'), 's\n');
    u.router.stop('test');
    same(u.stained('ses_cs14b').map((m) => [path.basename(m.target.path), m.cause_hint]), [['stopped.txt', 'c_stop']], "at the intake's stop");
  } finally {
    rmrf(u.base);
  }
});

it('CS15 (Fable 6: a background command): its end hook comes at once, so its folder is listed again at the session\'s end, not at the turn\'s', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs15');
    send(t, 'ses_cs15', 'PreToolUse', 'c_bg', 'npm run watch', t.scratch, { run_in_background: true });
    send(t, 'ses_cs15', 'PostToolUse', 'c_bg', 'npm run watch', t.scratch, { run_in_background: true });
    fs.writeFileSync(path.join(t.scratch, 'later.js'), 'later\n');
    turnEnd(t, 'ses_cs15');
    same(t.stained('ses_cs15'), [], 'still running');
    t.router.payload({ session_id: 'ses_cs15', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: 'SessionEnd' }, { channel: 'command' });
    same(t.stained('ses_cs15').map((m) => [path.basename(m.target.path), m.cause_hint]), [['later.js', 'c_bg']]);
  } finally {
    t.done();
  }
});

it('BG (1.3.0): a background command whose end Claude Code tells of is listed again then, not left to the session\'s end; so is one Claude Code moved to the background itself', () => {
  for (const [id, input, response] of [['ses_bg1', { run_in_background: true }, {}], ['ses_bg2', {}, { tool_response: { stdout: '', stderr: '', backgroundTaskId: 'b1', timedOutAfterMs: 120000 } }]]) {
    const t = setup();
    try {
      prompt(t, id);
      const call = (ev, over = {}) => t.router.payload({ session_id: id, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.scratch, hook_event_name: ev, tool_name: 'Bash', tool_input: { command: 'node build.js', ...input }, tool_use_id: 'c_bg', ...over }, { channel: 'command' });
      call('PreToolUse');
      call('PostToolUse', { tool_response: { stdout: '', stderr: '' }, ...response });
      fs.writeFileSync(path.join(t.scratch, 'later.js'), 'later\n');
      turnEnd(t, id);
      same(t.stained(id), [], `${id}: still running`);
      t.router.payload({ session_id: id, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>c_bg</tool-use-id>\n<status>completed</status>\n<summary>Background command "x" completed (exit code 0)</summary>\n</task-notification>' }, { channel: 'command' });
      same(t.stained(id).map((m) => [path.basename(m.target.path), m.cause_hint]), [['later.js', 'c_bg']], id);
    } finally {
      t.done();
    }
  }
});

it("CS16 (Fable 9: a watch that holds nothing covers nothing): a session in the home folder, whose project watch is refused, has a command in a folder under it fingerprinted; so does one with the Sentinel off, in the project", () => {
  const t = setup();
  try {
    const home = t.opts.outsideHome;
    const proj = path.join(home, 'proj');
    fs.mkdirSync(proj);
    t.router.payload({ session_id: 'ses_cs16', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: home, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
    send(t, 'ses_cs16', 'PreToolUse', 'c_h', 'node a.js', proj);
    fs.writeFileSync(path.join(proj, 'made.js'), 'm\n');
    send(t, 'ses_cs16', 'PostToolUse', 'c_h', 'node a.js', proj);
    same(t.stained('ses_cs16').map((m) => path.basename(m.target.path)), ['made.js']);
  } finally {
    t.done();
  }
  const u = setup({ sentinel: false });
  try {
    prompt(u, 'ses_cs16b');
    command(u, 'ses_cs16b', 'node build.js', () => fs.writeFileSync(path.join(u.root, 'sub', 'b.js'), 'b\n'));
    same(u.stained('ses_cs16b').map((m) => path.basename(m.target.path)), ['b.js']);
    same(u.gaps('ses_cs16b'), [], 'no false reason');
  } finally {
    u.done();
  }
});

it('CS16c (Fable 9: a project watch past its budget holds nothing): a command in the project is fingerprinted', () => {
  const t = setup({ sentinelBudget: { folders: 1, intakeFolders: 2 } });
  try {
    prompt(t, 'ses_cs16c');
    same(t.router.watchHealth ? typeof t.router.watchHealth : 'function', 'function');
    command(t, 'ses_cs16c', 'node build.js', () => fs.writeFileSync(path.join(t.root, 'b.js'), 'b\n'));
    same(t.stained('ses_cs16c').map((m) => path.basename(m.target.path)), ['b.js']);
  } finally {
    t.done();
  }
});

it("CS17 (Fable 10: a folder that holds the project): a command run above the project is fingerprinted there, the watched project skipped, and no gap gives a false reason", () => {
  const t = setup();
  try {
    const app = path.join(t.scratch, 'app');
    fs.mkdirSync(app);
    t.router.payload({ session_id: 'ses_cs17', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: app, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
    send(t, 'ses_cs17', 'PreToolUse', 'c_up', 'cd .. && node build.js', app);
    threeChanges(t)();
    fs.writeFileSync(path.join(app, 'inside.js'), 'i\n'); // the Sentinel's, not the stain's
    send(t, 'ses_cs17', 'PostToolUse', 'c_up', 'cd .. && node build.js', app);
    same(t.stained('ses_cs17').map((m) => path.relative(t.scratch, m.target.path).split(path.sep).join('/')), ['lib/edit.js', 'lib/gone.js', 'lib/new.js']);
    same(t.gaps('ses_cs17'), []);
  } finally {
    t.done();
  }
});

// Windows: chmod does not take a folder's reading away, so CS18 runs on Linux and macOS only.
(process.platform === 'win32' ? () => {} : it)('CS18 (Fable 11a: a folder that cannot be read at the end): its files are never recorded as gone; one gap says whether they changed is not known', () => {
  const t = setup();
  const lib = path.join(t.scratch, 'lib');
  try {
    prompt(t, 'ses_cs18');
    command(t, 'ses_cs18', 'chmod 000 lib', () => fs.chmodSync(lib, 0o000), t.scratch);
    fs.chmodSync(lib, 0o755);
    same(t.stained('ses_cs18').filter((m) => m.detail.exists === false), [], 'nothing gone');
    same(t.marks('ses_cs18').filter((m) => m.says === 'gap' && /could not be read/.test(m.detail.lost)).length, 1);
  } finally {
    try {
      fs.chmodSync(lib, 0o755);
    } catch {
      /* removed */
    }
    t.done();
  }
});

it('CS19 (Fable 11b: two commands at once in one folder): a change is recorded once, by the command that ended first', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs19');
    send(t, 'ses_cs19', 'PreToolUse', 'c_a', 'node a.js', t.scratch);
    send(t, 'ses_cs19', 'PreToolUse', 'c_b', 'node b.js', t.scratch);
    fs.writeFileSync(path.join(t.scratch, 'one.txt'), '1\n');
    send(t, 'ses_cs19', 'PostToolUse', 'c_a', 'node a.js', t.scratch);
    send(t, 'ses_cs19', 'PostToolUse', 'c_b', 'node b.js', t.scratch);
    same(t.stained('ses_cs19').map((m) => [path.basename(m.target.path), m.cause_hint]), [['one.txt', 'c_a']]);
  } finally {
    t.done();
  }
});

it('CS20 (Fable 11c: a link and an empty folder): each made is recorded, saying what it is; a link is named for itself and never read through', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs20');
    const links = process.platform !== 'win32'; // Windows makes a link only with a privilege a test does not hold
    command(t, 'ses_cs20', 'mkdir empty; ln -s', () => {
      fs.mkdirSync(path.join(t.scratch, 'empty'));
      fs.mkdirSync(path.join(t.scratch, 'full'));
      fs.writeFileSync(path.join(t.scratch, 'full', 'inner.js'), 'i\n'); // a folder made with a file in it: the file is recorded, not the folder
      if (links) fs.symlinkSync(path.join(t.scratch, 'keep.txt'), path.join(t.scratch, 'ln'));
    }, t.scratch);
    const got = t.stained('ses_cs20').map((m) => [path.basename(m.target.path), m.detail.exists, m.detail.fingerprint === null ? null : typeof m.detail.fingerprint, m.detail.entry]);
    same(got, [['empty', true, null, 'other'], ['inner.js', true, 'string', undefined], ...(links ? [['ln', true, null, 'link']] : [])]);
    const { compile } = require('../src/verify/schema');
    const check = compile(require('../spec/mark.schema.json'));
    same(t.stained('ses_cs20').flatMap((m) => check(m).map((e) => `${e.path} ${e.keyword}`)).filter((e) => !/^\/(seq|prev_hash|hash) /.test(e)), [], 'valid marks');
  } finally {
    t.done();
  }
});

it("CS21 (Fable 12: a change that keeps a file's size): recorded; so is one whose time was put back after (its change time moves)", () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs21');
    const edit = path.join(t.scratch, 'lib', 'edit.js');
    command(t, 'ses_cs21', 'same size', () => fs.writeFileSync(edit, 'two\n'), t.scratch);
    fs.utimesSync(edit, 1000000, 1000000); // a whole second, so putting it back is exact: only the change time moves
    command(t, 'ses_cs21', 'same size, time put back', () => {
      fs.writeFileSync(edit, 'six\n');
      fs.utimesSync(edit, 1000000, 1000000);
    }, t.scratch);
    same(t.stained('ses_cs21').map((m) => path.basename(m.target.path)), ['edit.js', 'edit.js']);
  } finally {
    t.done();
  }
});

it('CS22 (the top of a folder followed folder-only): its files are the Sentinel\'s, not recorded twice; a file below it is the stain\'s', () => {
  const t = setup({ followOutside: true });
  try {
    prompt(t, 'ses_cs22');
    const w = { session_id: 'ses_cs22', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, tool_name: 'Write', tool_input: { file_path: path.join(t.scratch, 'lib', 'w.js'), content: 'w\n' }, tool_use_id: 'w_1' };
    t.router.payload({ ...w, hook_event_name: 'PreToolUse' }, { channel: 'command' });
    fs.writeFileSync(path.join(t.scratch, 'lib', 'w.js'), 'w\n');
    t.router.payload({ ...w, hook_event_name: 'PostToolUse', tool_response: {} }, { channel: 'command' });
    command(t, 'ses_cs22', 'node build.js', () => {
      fs.writeFileSync(path.join(t.scratch, 'lib', 'top.js'), 't\n');
      fs.mkdirSync(path.join(t.scratch, 'lib', 'deep'));
      fs.writeFileSync(path.join(t.scratch, 'lib', 'deep', 'below.js'), 'b\n');
    }, t.scratch);
    same(t.stained('ses_cs22').map((m) => path.basename(m.target.path)), ['below.js']);
  } finally {
    t.done();
  }
});

it('CS23 (over the budget at the end): a folder that grew past the most listed while the command ran is named in a gap, its row ended holding nothing', () => {
  const t = setup({ stainMaxFiles: 6 });
  try {
    prompt(t, 'ses_cs23');
    command(t, 'ses_cs23', 'node build.js', () => {
      for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(t.scratch, `${n}.txt`), n);
    }, t.scratch);
    same(t.stained('ses_cs23'), []);
    assert.ok(t.gaps('ses_cs23').some((m) => /when the command ended/.test(m.detail.lost)), JSON.stringify(t.gaps('ses_cs23')));
    same(exitedRows(t, 'ses_cs23').map((m) => [m.detail.exit_status, m.detail.watchers]), [['fail', 0]]);
  } finally {
    t.done();
  }
});

it('CS24 (an extra folder the Sentinel watches covers it): a command there is not fingerprinted', () => {
  const base = fs.realpathSync.native(tmpDir());
  const scratch = path.join(base, 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const t = setup({ watchExtra: [scratch] });
  try {
    prompt(t, 'ses_cs24');
    command(t, 'ses_cs24', 'node build.js', () => fs.writeFileSync(path.join(scratch, 'x.js'), 'x\n'), scratch);
    same(t.stained('ses_cs24'), []);
    same(t.gaps('ses_cs24'), []);
  } finally {
    t.done();
    rmrf(base);
  }
});

it("CS25 (Orunmila's own record folder): a folder that holds it is refused, named in a gap, so the intake's own writes are never the command's", () => {
  const t = setup();
  const own = path.join(t.scratch, 'orunmila-home');
  const r = createRouter({ ...t.opts, home: own });
  try {
    r.payload({ session_id: 'ses_cs25', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
    const b = { session_id: 'ses_cs25', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.scratch, tool_name: 'Bash', tool_input: { command: 'node x.js' }, tool_use_id: 'c_own' };
    r.payload({ ...b, hook_event_name: 'PreToolUse' }, { channel: 'command' });
    fs.writeFileSync(path.join(t.scratch, 'x.js'), 'x\n');
    r.payload({ ...b, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '', interrupted: false } }, { channel: 'command' });
    const all = checkLog(path.join(own, 'sessions', 'ses_cs25'), 'raw').records.map((x) => x.rec);
    same(all.filter((m) => m.source === 'process' && m.says === 'fingerprinted'), [], 'nothing listed');
    same(all.filter((m) => m.says === 'gap' && typeof m.detail.lost === 'string' && m.detail.lost.startsWith(`changes on disk under ${t.scratch}: a command of this session ran there`)).length, 1, 'named');
  } finally {
    r.stop('test');
    t.done();
  }
});

it('CS26 (CI run 50305187945, Windows: a folder by its 8.3 short name): a command run in the watched project, its folder given in the form the payload gave, is covered: never listed, no rows', () => {
  const t = setup();
  const raw = tmpDir(); // as the system gives it: on Windows CI, under C:\Users\RUNNER~1\..., the short form
  const project = path.join(raw, 'p');
  fs.mkdirSync(path.join(project, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(project, 'sub', 'x.js'), 'x\n');
  try {
    const sid = 'ses_cs26';
    t.router.payload({ session_id: sid, transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: project, hook_event_name: 'UserPromptSubmit', prompt: 'go' }, { channel: 'command' });
    command(t, sid, 'ls', () => fs.writeFileSync(path.join(project, 'sub', 'y.js'), 'y\n'), project);
    command(t, sid, 'cd sub && ls', null, project);
    same(t.stained(sid).length, 0, 'nothing fingerprinted: the watch covers it');
    same(t.marks(sid).filter((m) => m.target && m.target.name === 'sentinel' && m.detail && m.detail.watched_as === 'command').length, 0, 'no command rows');
  } finally {
    t.done();
    rmrf(raw);
  }
});

/** What a session's stain marks say, by path under the project or, outside it, under the test's own folder. */
const told = (t, sid) => t.stained(sid).map((m) => [m.target.outside ? m.target.path.replace(slash(t.base) + '/', '') : m.target.path, m.detail.stained, m.cause_hint]).sort();
const commandRows = (t, sid) => t.marks(sid).filter((m) => m.target && m.target.name === 'sentinel' && m.detail && m.detail.watched_as === 'command').length;

it('CS27 (skipped by design): what a command writes in the build folders the Sentinel skips, of the project and of its own folder, is recorded with no gap and no row; node_modules and .git are left out', () => {
  const t = setup();
  try {
    for (const d of ['dist', 'sub/.cache', 'node_modules/x', '.git']) fs.mkdirSync(path.join(t.root, d), { recursive: true });
    fs.writeFileSync(path.join(t.root, 'dist', 'old.js'), 'old\n');
    prompt(t, 'ses_cs27');
    const id = command(t, 'ses_cs27', 'cd sub && npm run build', () => {
      fs.writeFileSync(path.join(t.root, 'dist', 'old.js'), 'newer\n');
      fs.writeFileSync(path.join(t.root, 'sub', '.cache', 'k'), 'k\n');
      fs.mkdirSync(path.join(t.root, 'build', 'js'), { recursive: true }); // not there when the command began
      fs.writeFileSync(path.join(t.root, 'build', 'js', 'a.js'), 'a\n');
      fs.writeFileSync(path.join(t.root, 'node_modules', 'x', 'i.js'), 'i\n');
      fs.writeFileSync(path.join(t.root, '.git', 'x'), 'x\n');
    });
    same(told(t, 'ses_cs27'), [['build/js/a.js', 'created', id], ['dist/old.js', 'modified', id], ['sub/.cache/k', 'created', id]]);
    const inside = command(t, 'ses_cs27', 'node gen.js', () => fs.writeFileSync(path.join(t.root, 'dist', 'in.js'), 'in\n'), path.join(t.root, 'dist'));
    same(told(t, 'ses_cs27').filter((x) => x[2] === inside), [['dist/in.js', 'created', inside]], 'a command run in one');
    same([t.gaps('ses_cs27').length, commandRows(t, 'ses_cs27')], [0, 0]);
  } finally {
    t.done();
  }
});

it('CS28 (skipped by design, large): one past its own small budget, or with more changes than one command gets, adds no gap: the Sentinel counts what changed there', () => {
  const t = setup({ stainBesideFiles: 3, stainMaxMarks: 2 });
  try {
    fs.mkdirSync(path.join(t.root, 'dist'));
    prompt(t, 'ses_cs28');
    const write = (n) => () => { for (let i = 0; i < n; i++) fs.writeFileSync(path.join(t.root, 'dist', `f${i}`), `${n}\n`); };
    command(t, 'ses_cs28', 'make', write(3));
    same(told(t, 'ses_cs28').length, 2, 'the most one command gets');
    command(t, 'ses_cs28', 'make', write(9));
    command(t, 'ses_cs28', 'make', write(8));
    same([told(t, 'ses_cs28').length, t.marks('ses_cs28').filter((m) => m.says === 'gap').length], [2, 0]);
  } finally {
    t.done();
  }
});

it("CS29 (outside its folder): a file a command's own words name, outside every watch, is looked at before and after: a redirect, an option's value, a copy into a folder", () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs29');
    const lib = path.join(t.scratch, 'lib');
    const w = (...p) => () => fs.writeFileSync(path.join(...p), `${Math.random()}\n`);
    const a = command(t, 'ses_cs29', 'echo hi >../out.txt', w(t.base, 'out.txt'));
    const b = command(t, 'ses_cs29', `node gen.js --out="${path.join(t.base, 'my gen.js')}"`, w(t.base, 'my gen.js'));
    const c = command(t, 'ses_cs29', `cp sub/a.js "${lib}"`, w(lib, 'a.js'));
    const d = command(t, 'ses_cs29', `rm ${path.join(lib, '*.js')}`, () => fs.rmSync(path.join(lib, 'gone.js')));
    const e = command(t, 'ses_cs29', `cp sub/a.js "${t.opts.outsideHome}"`, w(t.opts.outsideHome, 'a.js')); // too broad to list: the one file it would make
    same(told(t, 'ses_cs29'), [['my gen.js', 'created', b], ['out.txt', 'created', a], ['scratch/lib/a.js', 'created', c], ['scratch/lib/gone.js', 'deleted', d], ['userhome/a.js', 'created', e]]);
    same([t.gaps('ses_cs29').length, commandRows(t, 'ses_cs29')], [0, 0]);
  } finally {
    t.done();
  }
});

it("CS30 (never looked at): Orunmila's own records, git's folder, a file a watch covers, a name with a variable in it, a network share; and a file only read is no change", () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs30');
    fs.mkdirSync(path.join(t.root, '.git'));
    const w = (...p) => () => fs.writeFileSync(path.join(...p), 'z\n');
    command(t, 'ses_cs30', `echo x > ${path.join(t.home, 'note')}`, w(t.home, 'note'));
    command(t, 'ses_cs30', 'echo x > .git/HEAD2', w(t.root, '.git', 'HEAD2'));
    command(t, 'ses_cs30', 'echo x > sub/seen.js', w(t.root, 'sub', 'seen.js'));
    command(t, 'ses_cs30', `echo x > $D/${path.basename(t.base)}`, null);
    command(t, 'ses_cs30', 'type \\\\host\\share\\x //host/share/y', null);
    command(t, 'ses_cs30', `cat ${path.join(t.scratch, 'keep.txt')}`, null);
    same(told(t, 'ses_cs30'), []);
  } finally {
    t.done();
  }
});

it('CS31 (two at once): a file two running commands both name is recorded once, by the first to end, the other named as at work; one command that names a place twice looks once', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs31');
    const f = path.join(t.scratch, 'keep.txt');
    const b = (id, text) => ({ session_id: 'ses_cs31', transcript_path: path.join(t.base, 'no-transcript.jsonl'), cwd: t.root, tool_name: 'Bash', tool_input: { command: text }, tool_use_id: id });
    const send = (ev, id, text) => t.router.payload({ ...b(id, text), hook_event_name: ev, ...(ev === 'PostToolUse' ? { tool_response: { stdout: '', stderr: '', interrupted: false } } : {}) }, { channel: 'command' });
    send('PreToolUse', 'x1', `a ${f} ${t.scratch} ${f}`);
    send('PreToolUse', 'x2', `b ${f}`);
    fs.writeFileSync(f, 'changed\n');
    send('PostToolUse', 'x1', `a ${f} ${t.scratch} ${f}`);
    send('PostToolUse', 'x2', `b ${f}`);
    same(t.stained('ses_cs31').map((m) => [m.cause_hint, m.detail.stained, m.detail.at_work]), [['x1', 'modified', ['x2']]]);
  } finally {
    t.done();
  }
});

it('CS32 (the record): such a file is explained by its command, and the report says it was found by looking before and after', () => {
  const t = setup();
  try {
    prompt(t, 'ses_cs32');
    command(t, 'ses_cs32', 'npm run build', () => {
      fs.mkdirSync(path.join(t.root, 'dist'));
      fs.writeFileSync(path.join(t.root, 'dist', 'a.js'), 'a\n');
    });
    const [header, ...marks] = checkLog(path.join(t.home, 'sessions', 'ses_cs32'), 'raw').records.map((r) => r.rec);
    const o = require('../src/opon/settle/engine').createOpon({ sessionId: 'ses_cs32', config: { ...header.config, protocol: true, stall_hold: false }, root: header.project_root });
    const last = marks[marks.length - 1];
    const later = { ...last, seq: last.seq + 1, source: 'process', target: null, says: 'tick', detail: {}, cause_hint: null, mono_ns: String(BigInt(last.mono_ns) + 60000000000n) };
    const odus = [...marks, later].flatMap((m) => o.push(m)).map((g) => ({ ...g, record: 'odu', state: 'sealed', odu_id: g.group_id, witnesses: ['process'] }));
    const g = odus.find((x) => x.target && x.target.path === 'dist/a.js');
    same([g.attribution, g.cause.kind, g.confidence, g.conflicts], ['explained', 'agent_command', 'medium', []]);
    const rep = require('../src/babalawo/report').buildReport({ header, marks, odus: [g], verdicts: [] });
    assert.ok(rep.witnesses.sentence.includes('looking before and after the agent\'s commands found 1 changed file: dist/a.js.'), rep.witnesses.sentence);
  } finally {
    t.done();
  }
});


it('CS33 (ORUNMILA_ASYNC_START): a command whose hooks wait for the session to start has its folder looked at as each arrived, so its changes are its own', async () => {
  const jobs = [];
  const { prepare } = require('../src/opon/intake/start-worker');
  const t = setup({ asyncStart: true, baseline: true, prepare: (job) => new Promise((ok) => jobs.push(() => ok(prepare(job)))) });
  try {
    prompt(t, 'ses_cs33');
    const one = command(t, 'ses_cs33', 'node build.js', threeChanges(t), t.scratch);
    const two = command(t, 'ses_cs33', `node pack.js > ${path.join(t.base, 'out.txt')}`, () => {
      fs.writeFileSync(path.join(t.scratch, 'two.js'), 'two\n');
      fs.writeFileSync(path.join(t.base, 'out.txt'), 'out\n');
    }, t.scratch);
    const three = command(t, 'ses_cs33', 'node build.js', () => fs.writeFileSync(path.join(t.root, 'sub', 'b.js'), 'b\n'));
    same(jobs.length, 1, 'the start is still being made');
    jobs[0]();
    for (let i = 0; i < 100 && !fs.existsSync(path.join(t.home, 'sessions', 'ses_cs33', 'raw.jsonl')); i++) await new Promise((r) => setTimeout(r, 20));
    const got = t.stained('ses_cs33').map((m) => [path.basename(m.target.path), m.cause_hint]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    same(got, [['edit.js', one], ['gone.js', one], ['new.js', one], ['out.txt', two], ['two.js', two]]);
    same(got.some(([, c]) => c === three), false, 'the project is the Sentinel\'s, as ever');
    same(t.gaps('ses_cs33'), []);
  } finally {
    t.done();
  }
});

runAll('command-stain');
