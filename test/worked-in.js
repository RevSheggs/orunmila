// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/worked-in.js: slice 2.1, "where the agent worked" (way A; research/protocol-plan-2026-12-16/slice-2.1-plan.md,
 * PLAN.md step 2.1). Written before the code (16 Dec), and seen red on release/1.3.0 before the code landed (18 Dec).
 *
 * The trail model gains `worked_in`: each folder the agent worked in, how it is known (`cwd` recorded; `cd` and
 * `path_in_command` inferred from a command's words), its counts, and whether a watch covered it. Made-up folders and
 * events only; no session data. The path style (Windows or POSIX) is read from the recorded folder itself, never from
 * the machine running the test, so each test runs alike on Windows, Linux and macOS.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { assert, it, runAll } = require('./helpers');
const { workedIn } = require('../src/opon/watch/worked-in'); // its place: plan, "The watch side, read and placed"
const { buildTrail } = require('../src/trail');
const { renderTrailJson } = require('../src/render/trail-json');

const T = (n) => `2026-12-16T10:00:${String(n).padStart(2, '0')}.000Z`;
const prompt = (n, cwd, turn = 't1') => ({ type: 'user_prompt', session_id: 's', turn_id: turn, ts: T(n), text: 'go', cwd });
const cmd = (n, command, turn = 't1') => ({ type: 'command_run', session_id: 's', turn_id: turn, ts: T(n), command, exit_code: 0 });
const write = (n, p, cwd, turn = 't1') => ({ type: 'file_write', session_id: 's', turn_id: turn, ts: T(n), path: p, cwd });
const read = (n, p, turn = 't1') => ({ type: 'file_read', session_id: 's', turn_id: turn, ts: T(n), path: p });
const moved = (n, cwd) => ({ type: 'hook_event', session_id: 's', turn_id: null, ts: T(n), hook: 'CwdChanged', at_turn: 't1', cwd });
const entry = (list, folder) => list.find((e) => e.folder === folder);

// A, B and C stand for folders the payloads named; none need exist (a recorded cwd is already a real path).
const A = '/made/up/a';
const B = '/made/up/b';
const C = '/made/up/c';

it('WI1: a prompt in A, `cd /made/up/scratch && npm test`, a folder change to B, a write in C: each folder named, with how it is known and its counts', () => {
  const list = workedIn([prompt(1, A), cmd(2, 'cd /made/up/scratch && npm test'), moved(3, B), cmd(4, 'ls'), write(5, `${C}/x.txt`, C)], {});
  assert.deepStrictEqual(list.map((e) => e.folder), [A, '/made/up/scratch', B, C], JSON.stringify(list));
  assert.deepStrictEqual(entry(list, A).known_by, ['cwd']);
  assert.strictEqual(entry(list, A).inferred, false);
  const s = entry(list, '/made/up/scratch');
  assert.deepStrictEqual([s.known_by, s.inferred, s.commands, s.unresolved], [['cd'], true, 1, true], JSON.stringify(s));
  assert.strictEqual(entry(list, B).commands, 1, 'ls ran in B, after the folder change');
  assert.strictEqual(entry(list, C).writes, 1);
  assert.strictEqual(entry(list, A).commands, 0, "the cd's command counts where it went, not in A");
  assert.deepStrictEqual([entry(list, A).first_at, entry(list, B).last_at], [T(1), T(4)]);
});

it('WI2: --facts-only keeps the recorded folders and drops the inferred ones', () => {
  const events = [prompt(1, A), cmd(2, 'cd /made/up/scratch && npm test'), moved(3, B), write(5, `${C}/x.txt`, C)];
  const trail = buildTrail('s', events, () => []);
  const all = JSON.parse(renderTrailJson(trail, {})).worked_in.map((e) => e.folder);
  const facts = JSON.parse(renderTrailJson(trail, { factsOnly: true })).worked_in.map((e) => e.folder);
  assert.ok(all.includes('/made/up/scratch'), JSON.stringify(all));
  assert.deepStrictEqual(facts, [A, B, C]);
});

it('WI3: an absolute path in a command adds its folder, inferred; a read counts in the current folder', () => {
  const list = workedIn([prompt(1, A), cmd(2, 'cat /made/up/elsewhere/notes.md'), read(3, `${A}/r.txt`)], {});
  const e = entry(list, '/made/up/elsewhere');
  assert.ok(e, JSON.stringify(list));
  assert.deepStrictEqual([e.known_by, e.inferred], [['path_in_command'], true]);
  assert.deepStrictEqual([e.mentions, e.commands], [1, 0], 'naming a path is not working there, so it never lowers a verdict');
  assert.strictEqual(entry(list, A).reads, 1);
  assert.strictEqual(entry(list, A).commands, 1, 'the command itself ran in A');
});

it('WI4: watched from the watch: A covered, /made/up/scratch not ("worked here, unwatched"), null with no watch read', () => {
  const events = [prompt(1, A), cmd(2, 'cd /made/up/scratch && npm test')];
  const watchedAt = (folder) => folder === A || folder.startsWith(`${A}/`);
  const list = workedIn(events, { watchedAt });
  assert.strictEqual(entry(list, A).watched, true);
  assert.strictEqual(entry(list, '/made/up/scratch').watched, false);
  assert.ok(workedIn(events, {}).every((e) => e.watched === null), 'no watch read: unknown, never true or false');
});

it('WI5: PowerShell and cmd forms, read with Windows paths on every OS', () => {
  const W = 'C:\\made\\up\\w';
  const win = [prompt(1, W), cmd(2, 'Set-Location C:\\made\\up\\ps; npm test'), cmd(3, 'sl ..\\sl2'), cmd(4, 'cd /d D:\\made\\cmd && dir'), cmd(5, 'pushd C:\\made\\up\\pd')];
  const list = workedIn(win, {}); // Windows style read from the recorded C:\ folder
  const folders = list.map((e) => e.folder);
  for (const f of [W, 'C:\\made\\up\\ps', 'C:\\made\\up\\sl2', 'D:\\made\\cmd', 'C:\\made\\up\\pd']) assert.ok(folders.includes(f), `${f} in ${JSON.stringify(folders)}`);
});

// B1 (Fable's check of the 2.1 fix round): the folder is made through the native real path, as the walk reads a folder
// that is not there (through its nearest real folder): on Windows CI the temp folder's short name (RUNNER~1) is read long.
it('WI6: a cd to a folder that exists is resolved to its real path; one that does not is read through its nearest folder that is there, unresolved', () => {
  const real = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wi6-')));
  fs.mkdirSync(path.join(real, 'sub'));
  try {
    const list = workedIn([prompt(1, real), cmd(2, 'cd sub && make'), cmd(3, 'cd ./gone && make'), moved(4, path.join(real, 'sub')), cmd(5, 'cd ./later && make')], {});
    const sub = entry(list, path.join(real, 'sub'));
    assert.ok(sub && !sub.unresolved, JSON.stringify(list));
    const gone = entry(list, path.join(real, 'gone'));
    assert.ok(gone && gone.unresolved, "resolved against the current folder: a cd's words do not move it, a recorded folder change does");
    const later = entry(list, path.join(real, 'sub', 'later'));
    assert.ok(later && later.unresolved, 'after the recorded change to sub, a cd resolves against sub');
  } finally {
    fs.rmSync(real, { recursive: true, force: true });
  }
});

it('WI7: folders compared folded where the file system ignores case: one entry for /Made/Up/A and /made/up/a', () => {
  const list = workedIn([prompt(1, '/Made/Up/A'), write(2, '/made/up/a/x.txt', '/made/up/a')], { caseFolds: true });
  assert.strictEqual(list.length, 1, JSON.stringify(list));
  assert.strictEqual(list[0].folder, '/Made/Up/A', 'named as first written');
  const kept = workedIn([prompt(1, '/Made/Up/A'), write(2, '/made/up/a/x.txt', '/made/up/a')], { caseFolds: false });
  assert.strictEqual(kept.length, 2);
});

it('WI8: the switch off (ORUNMILA_WORKED_IN=0): no list on the trail model', () => {
  const was = process.env.ORUNMILA_WORKED_IN;
  process.env.ORUNMILA_WORKED_IN = '0';
  try {
    assert.strictEqual(buildTrail('s', [prompt(1, A)], () => []).worked_in, undefined);
  } finally {
    if (was === undefined) delete process.env.ORUNMILA_WORKED_IN;
    else process.env.ORUNMILA_WORKED_IN = was;
  }
  assert.ok(Array.isArray(buildTrail('s', [prompt(1, A)], () => []).worked_in), 'on by default (O, 9 Dec)');
});

it('WI9: a folder worked in and unwatched makes a clean verdict Unproven, through the one rule every surface applies', () => {
  const { unprovenWhy, provenVerdict } = require('../src/opon/watch/proof');
  const watch = { proven: true, worked_unwatched: ['/made/up/scratch'] };
  assert.deepStrictEqual(unprovenWhy('clean', watch), ['worked_unwatched']);
  assert.strictEqual(provenVerdict('clean', watch), 'unproven');
  assert.deepStrictEqual(unprovenWhy('clean', { proven: true, worked_unwatched: [] }), [], 'none unwatched: it stands');
  assert.deepStrictEqual(unprovenWhy('clean', { proven: true }), [], 'unset (the switch off): the rule as before');
  assert.strictEqual(provenVerdict('violation', watch), 'violation', 'only clean is ever lowered');
});

// The watch side (plan, "The watch side, read and placed"): the proof answers "was this folder watched then?" on wall
// time, names the folders worked in that no watch covered, and every surface gives that reason its own words.
const { M, wall } = require('./helpers-opon');
const wrow = (ms, says, root, extra = {}) => ({ source: 'process', target: { kind: 'process', name: 'sentinel' }, says, observed_at: wall(ms), mono_ns: '0', detail: { root, watchers: 1, beat_ms: 60000, ...extra } });

it('WI10: watched then, on wall time (mono_ns is time since boot): inside the root during its watch, yes; after its end, outside it, or below a followed root, no; an 8.3 root resolved by `real`', () => {
  const { wallWatch } = require('../src/opon/watch/proof');
  // Every row's mono_ns is 0: read on it, the rows would be one instant. On observed_at they are a watch of 130 s.
  const ww = wallWatch([wrow(0, 'started', A, { watched_as: 'project' }), wrow(60000, 'tick', A), wrow(130000, 'exited', A), wrow(0, 'started', '/made/up/f', { watched_as: 'followed' }), wrow(60000, 'tick', '/made/up/f')]);
  assert.strictEqual(ww(A, wall(30000)), true);
  assert.strictEqual(ww(`${A}/sub`, wall(30000)), true, 'a folder in the root');
  assert.strictEqual(ww(A, wall(500000)), false, 'after the watch ended');
  assert.strictEqual(ww('/made/up/other', wall(30000)), false, 'outside every root');
  assert.strictEqual(ww('/made/up/f', wall(30000)), true);
  assert.strictEqual(ww('/made/up/f/sub', wall(30000)), false, 'a followed root covers only itself');
  assert.strictEqual(ww(A, 'not a time'), null);
  const short = [wrow(0, 'started', 'C:\\Users\\RUNNER~1\\p', { watched_as: 'project' })];
  const expand = (p) => p.replace('RUNNER~1', 'runneradmin');
  assert.strictEqual(wallWatch(short, { real: expand })('C:\\Users\\runneradmin\\p\\src', wall(1000)), true, 'the root resolved as the events were');
  assert.strictEqual(wallWatch(short)('C:\\Users\\runneradmin\\p\\src', wall(1000)), false, 'unresolved, the short name is another folder');
  assert.strictEqual(wallWatch([wrow(0, 'started', '/Made/Up/A', { watched_as: 'project' })], { caseFolds: true })(A, wall(1000)), true, 'folded');
});

const workedEvents = [
  { type: 'user_prompt', session_id: 's', turn_id: 't1', ts: wall(1000), text: 'go', cwd: A },
  { type: 'command_run', session_id: 's', turn_id: 't1', ts: wall(2000), command: 'cd /made/up/scratch && make', exit_code: 0 },
];

it("WI14: the watch proof, given the session's events, names each folder worked in that no watch covered, in one sentence; no walk asked for, or the switch off: no worked_unwatched (WI33: said not checked)", () => {
  const { watchProof, provenVerdict } = require('../src/opon/watch/proof');
  const header = { project_root: A, config: { exclusions: [] } };
  const marks = [M.watchStarted(0, A)];
  const p = watchProof({ header, marks }, { worked: { events: workedEvents } });
  assert.strictEqual(p.proven, true, p.sentence);
  assert.deepStrictEqual(p.worked_unwatched, ['/made/up/scratch'], JSON.stringify(p.worked_in));
  assert.ok(p.worked_unwatched_sentence.includes("/made/up/scratch (from a command's words, inferred)"), p.worked_unwatched_sentence);
  assert.strictEqual(entry(p.worked_in, A).watched, true, 'the project folder, inside its watch');
  assert.strictEqual(provenVerdict('clean', p), 'unproven');
  assert.strictEqual(watchProof({ header, marks }).worked_unwatched, undefined, 'no events given: the rule as before');
  const was = process.env.ORUNMILA_WORKED_IN;
  process.env.ORUNMILA_WORKED_IN = '0';
  try {
    assert.strictEqual(watchProof({ header, marks }, { worked: { events: workedEvents } }).worked_unwatched, undefined, 'the switch off');
  } finally {
    if (was === undefined) delete process.env.ORUNMILA_WORKED_IN;
    else process.env.ORUNMILA_WORKED_IN = was;
  }
});

it("WI11: the report's top line names the new reason, never \"the judge had no record\" for it; without the events, the same session is Clean", () => {
  const { makeLog } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const { buildReport, renderText } = require('../src/babalawo/report');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wi11-'));
  try {
    const s = makeLog(base);
    s.append(M.watchStarted(0, s.root));
    s.append(M.prompted(0));
    s.append({ ...M.claimed(900), detail: { text: 'Nothing changed.' } });
    // The law gate's check of the turn, as test/report.js's closedTurn writes it: without it the record is Incomplete.
    s.append({ ...M.claimed(901), source: 'law_gate', says: 'checked', target: { kind: 'turn', id: 't1' }, detail: { result: 'passed', findings: [] } });
    s.append(M.turnEnded(902));
    s.append(M.tick(10000));
    const r = replayFolder(s.dir);
    assert.ok(r.ok && r.verdict, `${r.words} ${r.verdict_words}`);
    const recs = (t) => t.split('\n').slice(0, -1).map((l) => JSON.parse(l));
    const raw = recs(fs.readFileSync(path.join(s.dir, 'raw.jsonl'), 'utf8'));
    const args = { header: raw[0], marks: raw.slice(1), odus: recs(r.odu), verdicts: recs(r.verdict), judgedNow: false };
    const plain = buildReport(args);
    assert.strictEqual(plain.top_line, 'Clean session', JSON.stringify(plain.findings));
    const events = [{ ...workedEvents[0], cwd: s.root }, workedEvents[1]];
    const rep = buildReport({ ...args, worked: { events } });
    assert.strictEqual(rep.verdict, 'unproven');
    assert.strictEqual(rep.top_line, 'Unproven: the agent worked in a folder no watch covered');
    // WI15 (the report's half): the sentence is in the text, where the folders outside the project are named.
    assert.ok(renderText(rep).includes('Worked here, unwatched: the agent ran commands or wrote files in 1 folder no watch covered at the time: /made/up/scratch'), renderText(rep));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

it("WI12: the pages' judge line (verdictLine) names it, never \"no watch row proves\" for it", () => {
  const { verdictLine } = require('../src/babalawo/report');
  const records = [{ record: 'session_verdict', verdict: 'clean', counts: { clean: 1, look_at_this: 0, violation: 0 } }];
  const line = verdictLine(records, { watch: { proven: true, worked_unwatched: ['/made/up/scratch'] } });
  assert.strictEqual(line.verdict, 'unproven');
  assert.ok(line.sentence.includes('but the agent worked in a folder no watch covered'), line.sentence);
  assert.ok(!line.sentence.includes('no watch row proves'), line.sentence);
});

it('WI13: the trailer names it, never "the watch rows do not prove" for it', () => {
  const { trailerLines } = require('../src/render/trailer');
  const lines = trailerLines({ sessionId: 's', footer: null, sessionVerdict: { verdict: 'clean', counts: { clean: 1, look_at_this: 0, violation: 0 }, judge: { name: 'babalawo', version: '1' } }, watch: { proven: true, worked_unwatched: ['/x'] } });
  assert.strictEqual(lines[1], 'Orunmila-Verdict: unproven (judge: clean, babalawo 1; the agent worked in a folder no watch covered)');
});

it("WI15: the session page shows the watch's worked-here-unwatched sentence beside the others", () => {
  const { renderSessionHtml } = require('../src/render/html');
  const sentence = 'Worked here, unwatched: the agent ran commands or wrote files in 1 folder no watch covered at the time: /made/up/scratch.';
  const trail = { session_id: 's', totals: { turns: 0, artifacts: 0, touches: 0 }, artifacts: [], turns: [] };
  const page = renderSessionHtml('s', [], trail, { watch: { proven: true, sentence: 'Watcher: proven on (made up).', worked_unwatched: ['/made/up/scratch'], worked_unwatched_sentence: sentence } });
  assert.ok(page.includes(sentence), 'the sentence is on the page');
});

// Written after the code it tests (the hooks' route edit was applied with the drafted watch side); its red is the planted
// fault that puts the old call back (scripts/mutation-gate.js, WI-18), not a run before the code.
it("WI16: on the hooks' route the event log's watch rows and the session's own events give the same answer", () => {
  const { watchFromEvents } = require('../src/opon/watch/from-events');
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wi16-')));
  try {
    const events = [
      { type: 'sentinel_watch', source: 'fs-sentinel', says: 'started', root, watched_as: 'project', watchers: 1, beat_ms: 60000, ts: wall(0) },
      { ...workedEvents[0], cwd: root },
      workedEvents[1],
    ];
    const p = watchFromEvents(events, 's');
    assert.strictEqual(p.route, 'watch');
    assert.deepStrictEqual(p.worked_unwatched, ['/made/up/scratch'], JSON.stringify(p.worked_in));
    assert.strictEqual(entry(p.worked_in, root).watched, true, 'the project folder, watched then');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it('WI17: through the commands: report --verdicts, the trailer and trail --marks --json read the event log the walk needs, and say the same; without it, the session is clean', () => {
  const { makeLog } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const { run } = require('./helpers');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wi17-'));
  try {
    const s = makeLog(path.join(home, 'sessions'));
    const check = (ms) => ({ ...M.claimed(ms), source: 'law_gate', says: 'checked', target: { kind: 'turn', id: 't1' }, detail: { result: 'passed', findings: [] } });
    [M.watchStarted(0, s.root), M.prompted(10), M.claimed(900), check(901), M.turnEnded(902), M.tick(20000)].forEach((m) => s.append(m));
    const r = replayFolder(s.dir);
    fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), r.odu);
    fs.writeFileSync(path.join(s.dir, 'verdict.jsonl'), r.verdict);
    const env = { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' };
    const cmd = (args) => run('bin/orunmila.js', { args: [...args, '--session', 'ses_replay_test'], env });
    const verdictOf = () => JSON.parse(cmd(['report', '--verdicts', '--json']).stdout);
    assert.strictEqual(verdictOf().verdict, 'clean', 'no event log: the walk has nothing to read');
    const rows = [
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', cwd: s.root, ts: wall(10) },
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'command_run', command: 'cd /made/up/scratch && make', exit_code: 0, ts: wall(500) },
    ];
    fs.writeFileSync(path.join(home, 'events.jsonl'), rows.map((e) => JSON.stringify(e) + '\n').join(''));
    const rep = verdictOf();
    assert.strictEqual(rep.verdict, 'unproven');
    assert.strictEqual(rep.top_line, 'Unproven: the agent worked in a folder no watch covered');
    const trailer = cmd(['trailer']);
    assert.strictEqual(trailer.status, 0, trailer.stdout + trailer.stderr);
    assert.ok(trailer.stdout.split('\n')[1].endsWith('; the agent worked in a folder no watch covered)'), trailer.stdout);
    const marks = cmd(['trail', '--marks', '--json']);
    assert.strictEqual(marks.status, 0, marks.stdout + marks.stderr);
    const scratch = JSON.parse(marks.stdout).worked_in.find((e) => e.folder === '/made/up/scratch');
    assert.ok(scratch && scratch.watched === false, marks.stdout.slice(0, 600));
    // `orunmila json`'s verdicts' feedback (ORUNMILA_FEEDBACK_FROM_VERDICTS=1; the event log holds the session, so no fallback).
    const fb = run('bin/orunmila.js', { args: ['json', '--session', 'ses_replay_test'], env: { ...env, ORUNMILA_FEEDBACK_FROM_VERDICTS: '1' } });
    assert.strictEqual(fb.status, 0, fb.stdout + fb.stderr);
    assert.deepStrictEqual([JSON.parse(fb.stdout).session_verdict, JSON.parse(fb.stdout).top_line], ['unproven', 'Unproven: the agent worked in a folder no watch covered']);
    // N4 (Fable's check of 2.1): and why, with the folders, as the report's JSON gives them.
    assert.deepStrictEqual([JSON.parse(fb.stdout).unproven_why, JSON.parse(fb.stdout).worked_unwatched], [['worked_unwatched'], ['/made/up/scratch']], fb.stdout.slice(0, 600));
    // N2 (Fable's check of the fix round): a walk that did not run gives null, never an empty list ("none found").
    const off = run('bin/orunmila.js', { args: ['json', '--session', 'ses_replay_test'], env: { ...env, ORUNMILA_FEEDBACK_FROM_VERDICTS: '1', ORUNMILA_WORKED_IN: '0' } });
    assert.strictEqual(off.status, 0, off.stdout + off.stderr);
    assert.strictEqual(JSON.parse(off.stdout).worked_unwatched, null, off.stdout.slice(0, 600));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

it("WI18: the pages' header (headerVerdict: the trail page's pill, the dashboard card's label) never reads Clean where the report reads Unproven for it", () => {
  const { headerVerdict } = require('../src/render/html');
  const sentence = 'Watcher: proven on (made up).';
  assert.strictEqual(headerVerdict({ verified: 1 }, { proven: true, sentence }).txt, 'Clean', 'proven, nothing worked outside: Clean as before');
  assert.strictEqual(headerVerdict({ verified: 1 }, { proven: true, sentence, worked_in: [], worked_unwatched: [] }).txt, 'Clean', 'the walk ran and found nothing');
  assert.strictEqual(headerVerdict({ verified: 1 }, { proven: true, sentence, worked_unwatched: ['/made/up/scratch'] }).txt, 'Unproven');
  assert.strictEqual(headerVerdict({ verified: 1 }, { proven: false, sentence }).txt, 'Unproven', 'not proven: Unproven as before');
});

it('WI19: the dashboard card and the session page it serves say Unproven, with the sentence, for a proven watch the agent worked outside of', async () => {
  const http = require('http');
  const { spawn } = require('child_process');
  const { makeLog, as } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const { ROOT, sleep } = require('./helpers');
  const SID = 'ab12cd34-0000-4000-8000-0000000000a1';
  const get = (port, p) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: p }, (res) => {
    let body = '';
    res.on('data', (d) => (body += d));
    res.on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wi19-'));
  const serve = async () => {
    const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: home, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    try {
      return { card: (await get(port, '/')).body, page: (await get(port, `/session/${SID}`)).body, api: JSON.parse((await get(port, '/api/sessions')).body) };
    } finally {
      child.kill('SIGKILL');
    }
  };
  try {
    const s = makeLog(path.join(home, 'sessions'), {}, { sessionId: SID });
    for (const m of [M.watchStarted(0, s.root), M.prompted(10), M.claimed(900), M.turnEnded(902), M.tick(20000)]) s.append(as(SID, m));
    fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), replayFolder(s.dir).odu);
    fs.mkdirSync(path.join(home, 'reports', SID), { recursive: true });
    fs.writeFileSync(path.join(home, 'reports', SID, 't1.json'), JSON.stringify({ summary: { verified: 1 } }));
    const rows = (extra) => [{ session_id: SID, turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', cwd: s.root, ts: wall(10) }, ...extra].map((e) => JSON.stringify(e) + '\n').join('');
    fs.writeFileSync(path.join(home, 'events.jsonl'), rows([]));
    const before = await serve();
    assert.ok(before.card.includes('>Clean</div>'), 'no work outside the watch: the card reads Clean, as before');
    fs.writeFileSync(path.join(home, 'events.jsonl'), rows([{ session_id: SID, turn_id: 't1', agent: 'claude-code', type: 'command_run', command: 'cd /made/up/scratch && make', exit_code: 0, ts: wall(500) }]));
    const { card, page, api } = await serve();
    const words = 'Worked here, unwatched: the agent ran commands or wrote files in 1 folder no watch covered at the time: /made/up/scratch';
    assert.ok(!card.includes('>Clean</div>') && card.includes('>Unproven</div>'), 'the card\'s label');
    assert.ok(card.includes(words), 'the card names the folder');
    assert.ok(page.includes('>Unproven</span>') && !page.includes('>Clean</span>'), 'the session page\'s pill');
    assert.ok(page.includes(words), 'the session page names the folder');
    assert.deepStrictEqual(api.find((x) => x.id === SID).watch.worked_unwatched, ['/made/up/scratch'], '/api/sessions');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// The docs sweep's findings on the code (18 Dec, about 10:40 UTC), each test seen red before its fix.

it('WI20: trail --json redacts each worked_in folder as it does every other path (home as ~, .orunmila/redact)', () => {
  const { redactTrail, buildRedactor } = require('../src/render/redact');
  const home = os.homedir();
  const R = buildRedactor({ home: true, root: process.cwd() });
  const out = redactTrail({ turns: [], artifacts: [], worked_in: [{ folder: path.join(home, 'made-up-wi20'), known_by: ['cd'], inferred: true }] }, R);
  assert.strictEqual(out.worked_in.length, 1);
  assert.ok(!out.worked_in[0].folder.startsWith(home), out.worked_in[0].folder);
  assert.ok(out.worked_in[0].folder.startsWith('~'), out.worked_in[0].folder);
  assert.deepStrictEqual([out.worked_in[0].known_by, out.worked_in[0].inferred], [['cd'], true], 'the other fields as they were');
});

it("WI21: watched is judged at the times the agent ran a command or wrote there: a prompt sent before the watch's first row does not lower Clean", () => {
  const ww = (folder, ts) => folder === A && ts >= T(10);
  const list = workedIn([prompt(1, A), cmd(12, 'make'), write(13, `${A}/x.txt`, A)], { watchedAt: ww });
  assert.strictEqual(entry(list, A).watched, true, JSON.stringify(list));
  assert.strictEqual(entry(workedIn([prompt(1, A), cmd(12, 'make')], { watchedAt: ww }), A).watched, true, 'a command alone');
  assert.strictEqual(entry(workedIn([prompt(1, A), write(13, `${A}/x.txt`, A)], { watchedAt: ww }), A).watched, true, 'a write alone');
  assert.strictEqual(entry(workedIn([prompt(1, A), cmd(12, 'cd /made/up/a && make')], { watchedAt: ww }), A).watched, true, "a command after a cd to it");
  const { workedUnwatched } = require('../src/opon/watch/worked-in');
  assert.deepStrictEqual(workedUnwatched(list), []);
  const late = workedIn([prompt(1, A), cmd(2, 'make')], { watchedAt: ww });
  assert.strictEqual(entry(late, A).watched, false, 'a command before the watch: unwatched, as before');
  const readsOnly = workedIn([prompt(12, A), read(13, `${A}/r.txt`)], { watchedAt: ww });
  assert.strictEqual(entry(readsOnly, A).watched, true, 'no command or write: judged at the times counted there');
});

it('WI22: a change of folder with no folder named (`cd`, `cd -`, `cd && make`, `cd; npm test`) names no folder; `cd ~/x` is the home folder\'s x', () => {
  for (const c of ['cd', 'cd -', 'cd && make', 'cd; npm test', 'cd || true', 'cd | cat']) {
    const list = workedIn([prompt(1, A), cmd(2, c)], {});
    assert.deepStrictEqual(list.map((e) => e.folder), [A], `${c}: ${JSON.stringify(list)}`);
    assert.strictEqual(entry(list, A).commands, 1, `${c}: the command counts in the current folder`);
  }
  const { leadingTarget } = require('../src/opon/watch/worked-in');
  assert.strictEqual(leadingTarget('cd /made/up/x && make'), '/made/up/x', 'a named folder, as before');
  const home = workedIn([prompt(1, A), cmd(2, 'cd ~/made-up-wi22 && make')], {});
  assert.ok(home.some((e) => e.folder === path.join(os.homedir(), 'made-up-wi22')), JSON.stringify(home));
});

it('WI23: a relative change of folder before any recorded folder names no folder (never one under /)', () => {
  const list = workedIn([cmd(1, 'cd sub && make'), prompt(2, A)], {});
  assert.deepStrictEqual(list.map((e) => e.folder), [A], JSON.stringify(list));
});

it("WI24: the recorder's folder change moves the walk to its new_cwd (the row's own cwd may be the folder it left)", () => {
  const change = { type: 'hook_event', session_id: 's', turn_id: null, ts: T(3), hook: 'CwdChanged', at_turn: 't1', cwd: A, fields: { old_cwd: A, new_cwd: B } };
  const list = workedIn([prompt(1, A), change, cmd(4, 'make')], {});
  assert.strictEqual(entry(list, B) && entry(list, B).commands, 1, JSON.stringify(list));
  assert.strictEqual(entry(list, A).commands, 0);
});

it('WI25: the help gives the new cause of Unproven beside the others, and says what trail --json gains', () => {
  const { run, tmpHome, rmrf } = require('./helpers');
  const home = tmpHome();
  try {
    const help = run('bin/orunmila.js', { args: ['--help'], env: { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' }, cwd: home }).stdout.replace(/\s+/g, ' ');
    assert.ok(help.includes('Sentinel watching, when the agent worked in a folder no watch covered, when what the agent said as a turn ended was never read, or when the judge had no record of the session to judge'), help.slice(0, 300));
    assert.ok(help.includes('machine-readable trail, with worked_in (each folder the agent worked in)'), 'trail --json');
  } finally {
    rmrf(home);
  }
});

it("WI26: the trail page's glossary defines the header's \"Worked here, unwatched\" and gives it as a cause of Unproven", () => {
  const { renderTrailVisual } = require('../src/render/trail-visual');
  const page = renderTrailVisual({});
  assert.ok(page.includes("['Worked here, unwatched', 'A folder where the agent ran commands or wrote files at a time no watch covered it"), 'its own entry');
  assert.ok(page.includes('when the agent worked in a folder no watch covered, when what the agent said as a turn ended was never read, or when the judge had no record of the session to judge.'), "the Babaláwo entry's Unproven");
  assert.ok(page.includes('or the agent ran commands or wrote files in a folder no watch covered then (Worked here, unwatched), or the watch did not hold a folder of the project for a time, or it lapsed while the agent worked, or what the agent said as a turn ended was never read, or the judge had no record'), 'the Unproven entry');
  assert.ok(page.includes('a followed folder outside the project counts as watched only for itself'), 'the Followed entry: what a followed root covers');
});

// S1 (Fable's check of 2.1): a folder with a space in its name, quoted or escaped as a shell reads it, is one folder. It
// was split at the space, so the project itself read as an unwatched folder that does not exist.
it('WI27: a quoted or escaped folder name with a space is read whole: cd "…", cd …\\ …, Set-Location -LiteralPath "…"', () => {
  const P = '/made/up/My Project';
  for (const c of [`cd "${P}" && npm test`, "cd '/made/up/My Project'; npm test", 'cd /made/up/My\\ Project && npm test']) {
    const list = workedIn([prompt(1, P), cmd(2, c)], {});
    assert.deepStrictEqual(list.map((e) => [e.folder, e.commands]), [[P, 1]], `${c}: ${JSON.stringify(list)}`);
  }
  const W = 'C:\\Users\\John Smith\\proj';
  const win = workedIn([prompt(1, W), cmd(2, `Set-Location -LiteralPath "${W}"; npm test`)], {});
  assert.deepStrictEqual(win.map((e) => [e.folder, e.commands]), [[W, 1]], JSON.stringify(win));
  const named = workedIn([prompt(1, A), cmd(2, `cat "${P}/notes.md"`)], {});
  assert.ok(named.some((e) => e.folder === P && e.mentions === 1), `a quoted path named: ${JSON.stringify(named)}`);
});

// S3 (Fable's check of 2.1): a folder named through a link (macOS's /tmp is /private/tmp) that is gone by the time the
// record is read kept the link's spelling, so it fell outside the watched root and read unwatched.
it('WI28: a folder that is gone is resolved through its nearest folder that is there, so a link in its path reads as the real folder', () => {
  if (process.platform === 'win32') return; // a link needs a privilege there; the reading is the same code
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-wi28-')));
  const link = path.join(os.tmpdir(), `orunmila-wi28-link-${process.pid}`);
  try {
    fs.symlinkSync(base, link);
    const list = workedIn([prompt(1, base), cmd(2, `cd ${link}/build && make`)], {});
    const e = list.find((x) => x.commands === 1);
    assert.strictEqual(e && e.folder, path.join(base, 'build'), JSON.stringify(list));
    assert.strictEqual(e.unresolved, true, 'still marked as not there');
  } finally {
    try {
      fs.unlinkSync(link); // the link itself, never what it points at
    } catch {
      /* not made */
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
});

// Fable's check of 2.1 (claim 2, item 4): a folder first named in a command, then changed to, kept `unresolved: false`
// though no recording names it and it is not there.
it('WI29: a folder named in a command, then changed to, and not there, is unresolved; a recorded folder never is', () => {
  const X = '/made/up/wi29';
  const list = workedIn([prompt(1, A), cmd(2, `cat ${X}/notes.md`), cmd(3, `cd ${X} && make`)], {});
  const e = entry(list, X);
  assert.deepStrictEqual([e && e.known_by, e && e.unresolved], [['path_in_command', 'cd'], true], JSON.stringify(list));
  const rec = workedIn([prompt(1, A), cmd(2, `cd ${X} && make`), prompt(3, X)], {});
  assert.strictEqual(entry(rec, X).unresolved, false, 'a recording names it: it was there');
});

// N2 (Fable's check of 2.1): cmd's switches were read as paths named: `dir /s /b` gave the folder `/` three mentions.
it('WI30: where the current folder is a Windows one, a word of / and letters (/s, /b, /A:D) is a switch, not a path named', () => {
  const W = 'C:\\made\\up\\w';
  const P = 'C:\\made\\up\\p';
  const list = workedIn([prompt(1, W), cmd(2, `cd /d ${P} && dir /s /b /A:D`)], {});
  assert.deepStrictEqual(list.map((e) => [e.folder, e.mentions]), [[W, 0], [P, 0]], JSON.stringify(list));
});

// N6 (Fable's check of 2.1): WI20 calls the redactor alone. Here the commands: the watch's list (which carries `watched`)
// is put on the trail first and redacted after, on the hooks' route (trail --json) and the session log's (--marks).
// Written after the code; its red is the planted faults that swap the order (scripts/mutation-gate.js, WI-54, WI-55).
it("WI31: trail --json and trail --marks --json redact the watch's worked_in: a folder under home reads ~, with watched", () => {
  const { makeLog } = require('./helpers-opon');
  const { run, tmpHome, rmrf } = require('./helpers');
  const home = tmpHome();
  const sub = `made-up-wi31-${process.pid}`;
  try {
    const s = makeLog(path.join(home, 'sessions'));
    [M.watchStarted(0, s.root), M.prompted(10), M.turnEnded(902), M.tick(20000)].forEach((m) => s.append(m));
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(home, 'wi31-p-')));
    const row = (sid, ts, extra) => ({ session_id: sid, turn_id: 't1', agent: 'claude-code', ts, ...extra });
    const rows = [
      { type: 'sentinel_watch', source: 'fs-sentinel', says: 'started', root, watched_as: 'project', watchers: 1, beat_ms: 60000, ts: wall(0) },
      row('wi31-hooks', wall(10), { type: 'user_prompt', text: 'go', cwd: root }),
      row('wi31-hooks', wall(500), { type: 'command_run', command: `cd ~/${sub} && make`, exit_code: 0 }),
      row('ses_replay_test', wall(10), { type: 'user_prompt', text: 'go', cwd: s.root }),
      row('ses_replay_test', wall(500), { type: 'command_run', command: `cd ~/${sub} && make`, exit_code: 0 }),
    ];
    fs.writeFileSync(path.join(home, 'events.jsonl'), rows.map((e) => JSON.stringify(e) + '\n').join(''));
    const env = { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' };
    for (const args of [['trail', '--json', '--session', 'wi31-hooks'], ['trail', '--marks', '--json', '--session', 'ses_replay_test']]) {
      const r = run('bin/orunmila.js', { args, env });
      assert.strictEqual(r.status, 0, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
      const list = JSON.parse(r.stdout).worked_in || [];
      const e = list.find((x) => String(x.folder).endsWith(sub));
      assert.ok(e && e.folder.startsWith('~') && e.watched === false, `${args.join(' ')}: ${JSON.stringify(list)}`);
      assert.ok(list.every((x) => !String(x.folder).startsWith(os.homedir())), `${args.join(' ')}: nothing under home left whole`);
    }
  } finally {
    rmrf(home);
  }
});

// N1 (Fable's check of 2.1): `orunmila judge` called the judge's bare word "the session's verdict", where the report
// read the same session Unproven.
it("WI32: orunmila judge gives the session's verdict as the report does: the judge's clean, and why the session reads unproven", () => {
  const { makeLog } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const { run, tmpHome, rmrf } = require('./helpers');
  const home = tmpHome();
  try {
    const s = makeLog(path.join(home, 'sessions'));
    const check = (ms) => ({ ...M.claimed(ms), source: 'law_gate', says: 'checked', target: { kind: 'turn', id: 't1' }, detail: { result: 'passed', findings: [] } });
    [M.watchStarted(0, s.root), M.prompted(10), M.claimed(900), check(901), M.turnEnded(902), M.tick(20000)].forEach((m) => s.append(m));
    fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), replayFolder(s.dir).odu);
    const judge = () => {
      fs.rmSync(path.join(s.dir, 'verdict.jsonl'), { force: true });
      const r = run('bin/orunmila.js', { args: ['judge', '--session', 'ses_replay_test'], env: { ORUNMILA_HOME: home, ORUNMILA_UPDATES: '0' } });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      return r.stdout;
    };
    const plain = judge();
    assert.ok(plain.includes("the session's verdict: clean ("), `no work outside the watch: as before: ${plain}`);
    const rows = [
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', cwd: s.root, ts: wall(10) },
      { session_id: 'ses_replay_test', turn_id: 't1', agent: 'claude-code', type: 'command_run', command: 'cd /made/up/scratch && make', exit_code: 0, ts: wall(500) },
    ];
    fs.writeFileSync(path.join(home, 'events.jsonl'), rows.map((e) => JSON.stringify(e) + '\n').join(''));
    const out = judge();
    assert.ok(!out.includes("the session's verdict: clean"), out);
    assert.ok(out.includes("the judge's verdict: clean ("), out);
    assert.ok(out.includes('; the session reads unproven: the agent worked in a folder no watch covered (orunmila report --verdicts --session ses_replay_test)'), out);
  } finally {
    rmrf(home);
  }
});

// S2 (Fable's check of 2.1): with the switch off, or no event of the session to walk, `worked_in: []` read as "walked,
// nothing found" and no surface said where the agent worked was not checked. Whether such a session may still read Clean
// is O's call (9 Dec: Protocol's findings count toward Clean); until then the verdict rule is as it was.
const NOT_CHECKED_EVENTS = 'Where the agent worked: not checked: the event log holds no event of this session, and the check reads the folders the agent worked in from there, so a folder no watch covered would not show here.';
const NOT_CHECKED_OFF = 'Where the agent worked: not checked: ORUNMILA_WORKED_IN=0 turned the check off, so a folder the agent worked in that no watch covered would not show here.';

it("WI33: where the walk did not run (no event, or the switch off), the proof says not checked, worked_in null, and the report's text says so; a walk that ran says checked", () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const header = { project_root: A, config: { exclusions: [] } };
  const marks = [M.watchStarted(0, A)];
  const none = watchProof({ header, marks }, { worked: { events: [] } });
  assert.deepStrictEqual([none.worked_checked, none.worked_in, none.worked_not_checked, none.worked_unwatched], [false, null, 'no_events', undefined], JSON.stringify(none));
  assert.strictEqual(none.worked_not_checked_sentence, NOT_CHECKED_EVENTS);
  const was = process.env.ORUNMILA_WORKED_IN;
  process.env.ORUNMILA_WORKED_IN = '0';
  try {
    const off = watchProof({ header, marks }, { worked: { events: workedEvents } });
    assert.deepStrictEqual([off.worked_checked, off.worked_in, off.worked_not_checked, off.worked_not_checked_sentence], [false, null, 'switched_off', NOT_CHECKED_OFF], JSON.stringify(off));
  } finally {
    if (was === undefined) delete process.env.ORUNMILA_WORKED_IN;
    else process.env.ORUNMILA_WORKED_IN = was;
  }
  const ran = watchProof({ header, marks }, { worked: { events: workedEvents } });
  assert.deepStrictEqual([ran.worked_checked, ran.worked_not_checked, ran.worked_not_checked_sentence], [true, undefined, undefined]);
  const asked = watchProof({ header, marks });
  assert.deepStrictEqual([asked.worked_checked, asked.worked_in], [undefined, undefined], 'no walk asked for: the fields as before');
  const { renderText } = require('../src/babalawo/report');
  const text = renderText({ top_line: 'Clean session', watch: none, findings: [], law_gate: { checked: 0 }, overlapped: [], hidden: 0, not_done: [], commands: { elevated: [], hosts: [], test_counts: [], packages: [], outside: null, completeness: null } });
  assert.ok(text.includes(NOT_CHECKED_EVENTS), text);
});

// S3's fix on Windows: there `/` resolves to the drive (C:\), so a POSIX folder that is not there read C:\/made/up. Run on
// every system with the resolver given, since the gate's faults run on macOS and Linux only (F47).
it('WI35: a folder that is not there is read through a real folder of its own style only: / as C:\\ is never used for /made/up', () => {
  const { realDeep } = require('../src/opon/watch/worked-in');
  assert.strictEqual(realDeep(path.posix, '/made/up/x', (p) => (p === '/' ? 'C:\\' : null)), '/made/up/x', 'the drive is not a POSIX folder');
  assert.strictEqual(realDeep(path.posix, '/made/up/x', (p) => (p === '/made' ? '/private/made' : null)), '/private/made/up/x', 'a link in its path, as before');
  assert.strictEqual(realDeep(path.win32, 'C:\\made\\up\\x', (p) => (p === 'C:\\made' ? 'C:\\Made' : null)), 'C:\\Made\\up\\x', 'Windows, its own style');
  assert.strictEqual(realDeep(path.win32, 'C:\\made\\up\\x', (p) => (p === 'C:\\' ? '/' : null)), 'C:\\made\\up\\x', 'nor a POSIX folder for a Windows one');
});

// A card is built only for a session the event log holds, so its walk always has an event: the card's case is the switch.
it('WI34: the session page says where the agent worked was not checked for a session with no event to walk; the dashboard card, with the switch off', async () => {
  const { renderSessionHtml } = require('../src/render/html');
  const trail = { session_id: 's', totals: { turns: 0, artifacts: 0, touches: 0 }, artifacts: [], turns: [] };
  const page = renderSessionHtml('s', [], trail, { watch: { proven: true, sentence: 'Watcher: proven on (made up).', worked_checked: false, worked_in: null, worked_not_checked: 'no_events', worked_not_checked_sentence: NOT_CHECKED_EVENTS } });
  assert.ok(page.includes(NOT_CHECKED_EVENTS), 'the session page');
  const http = require('http');
  const { spawn } = require('child_process');
  const { makeLog, as } = require('./helpers-opon');
  const { replayFolder } = require('../src/opon/replay');
  const { ROOT, sleep } = require('./helpers');
  const SID = 'ab12cd34-0000-4000-8000-0000000000b4';
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wi34-'));
  let child = null;
  try {
    const s = makeLog(path.join(home, 'sessions'), {}, { sessionId: SID });
    for (const m of [M.watchStarted(0, s.root), M.prompted(10), M.claimed(900), M.turnEnded(902), M.tick(20000)]) s.append(as(SID, m));
    fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), replayFolder(s.dir).odu);
    fs.mkdirSync(path.join(home, 'reports', SID), { recursive: true });
    fs.writeFileSync(path.join(home, 'reports', SID, 't1.json'), JSON.stringify({ summary: { verified: 1 } }));
    fs.writeFileSync(path.join(home, 'events.jsonl'), JSON.stringify({ session_id: SID, turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'go', cwd: s.root, ts: wall(10) }) + '\n');
    child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: home, PORT: '0', ORUNMILA_WORKED_IN: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const card = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve(body));
    }).on('error', reject));
    assert.ok(card.includes(NOT_CHECKED_OFF), 'the dashboard card');
  } finally {
    if (child) child.kill('SIGKILL');
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ---- Fable's check of the 2.1 fix round (18 Dec, research/protocol-plan-2026-12-16/fable-confirm-2.1b.md). ----

// S1: in a Windows path a backslash is a separator, never an escape: `cd C:\…\p\ && npm test` read `C:\…\p ` (with the
// space), a folder that does not exist, and the session Unproven. A closing separator names the same folder.
it("WI36: a Windows folder written with a closing backslash, before a space or an operator, is that folder; cmd's lone & separates; a closing / names the same POSIX folder", () => {
  const P = 'C:\\made\\up\\p';
  for (const c of [`cd ${P}\\ && npm test`, `cd /d ${P}\\ & dir`, `cd ${P}\\`, `cd /d ${P} & dir`]) {
    const list = workedIn([prompt(1, P), cmd(2, c)], {});
    assert.deepStrictEqual(list.map((e) => [e.folder, e.commands]), [[P, 1]], `${c}: ${JSON.stringify(list)}`);
  }
  const posix = workedIn([prompt(1, A), cmd(2, `cd ${A}/ && make`)], {});
  assert.deepStrictEqual(posix.map((e) => [e.folder, e.commands]), [[A, 1]], JSON.stringify(posix));
  const lone = workedIn([prompt(1, A), cmd(2, 'cd & make')], {});
  assert.deepStrictEqual(lone.map((e) => e.folder), [A], `a lone & ends the first part, as && does: ${JSON.stringify(lone)}`);
  const escaped = workedIn([prompt(1, '/made/up/My Project'), cmd(2, 'cd /made/up/My\\ Project && make')], {});
  assert.deepStrictEqual(escaped.map((e) => e.folder), ['/made/up/My Project'], 'a POSIX escaped space, as before (WI27)');
});

// S2: a walk that met no folder (no recorded working folder, no change of folder) read "checked, none found".
const NOT_CHECKED_FOLDER = "Where the agent worked: not checked: no event of this session names a folder the agent worked in (a recorded working folder, or a command's change of folder), so a folder no watch covered would not show here.";

it('WI37: events that name no folder the agent worked in read not checked (no_folder), never checked with none found', () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const header = { project_root: A, config: { exclusions: [] } };
  const marks = [M.watchStarted(0, A)];
  const bare = [{ type: 'user_prompt', session_id: 's', turn_id: 't1', ts: wall(1000), text: 'go' }, { type: 'command_run', session_id: 's', turn_id: 't1', ts: wall(2000), command: 'npm test', exit_code: 0 }];
  const p = watchProof({ header, marks }, { worked: { events: bare } });
  assert.deepStrictEqual([p.worked_checked, p.worked_in, p.worked_not_checked, p.worked_not_checked_sentence, p.worked_unwatched], [false, null, 'no_folder', NOT_CHECKED_FOLDER, undefined], JSON.stringify(p));
  const ran = watchProof({ header, marks }, { worked: { events: workedEvents } });
  assert.strictEqual(ran.worked_checked, true, 'a walk that met a folder: checked, as before');
});

// S3: Git Bash, the shell Claude Code runs commands in on Windows, writes C:\x as /c/x.
it("WI38: where the current folder is a Windows one, Git Bash's /c/… is the drive's folder: cd /c/made/up/p reads C:\\made\\up\\p, and a path named so is mentioned there", () => {
  const P = 'C:\\made\\up\\p';
  const list = workedIn([prompt(1, P), cmd(2, 'cd /c/made/up/p && npm test'), cmd(3, 'cat /c/made/up/q/notes.md')], {});
  assert.deepStrictEqual(list.map((e) => [e.folder, e.commands, e.mentions]), [[P, 2, 0], ['C:\\made\\up\\q', 0, 1]], JSON.stringify(list));
  const posix = workedIn([prompt(1, A), cmd(2, 'cd /c/made && make')], {});
  assert.ok(posix.some((e) => e.folder === '/c/made'), `a POSIX current folder: /c is a folder like any other: ${JSON.stringify(posix)}`);
});

// A newline separates commands as ; does (the same class as WI22): `cd` then `make` on the next line read make as a folder.
it('WI39: a new line separates commands: cd, then make on the next line, names no folder; cd /x, then make, names /x; a line continued with \\ is one line', () => {
  for (const c of ['cd\nmake', 'cd\r\nmake']) {
    const list = workedIn([prompt(1, A), cmd(2, c)], {});
    assert.deepStrictEqual(list.map((e) => e.folder), [A], `${JSON.stringify(c)}: ${JSON.stringify(list)}`);
  }
  const { leadingTarget } = require('../src/opon/watch/worked-in');
  assert.strictEqual(leadingTarget('cd /made/up/x\nmake'), '/made/up/x');
  assert.strictEqual(leadingTarget('cd \\\n/made/up/x && make'), '/made/up/x', 'a continued line');
});

runAll('worked-in');
