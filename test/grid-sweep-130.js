// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/grid-sweep-130.js: what the 1.3.0 release's sweep of every shipped file found (23 Dec 2026), each held here.
 * Written before the fixes, seen red first.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, ROOT } = require('./helpers');
const { M } = require('./helpers-opon');
const { spawnSync } = require('child_process');
const { reconcileTurn } = require('../src/reconcile/matcher');

const run = (command, over = {}) => ({ type: 'command_run', source: 'hook', agent: 'claude-code', command, exit_code: 0, failed: false, stdout_excerpt: '', ...over });
const grade = (e) => reconcileTurn({ promptText: '', claimText: 'All tests pass.', turnEvents: [e], sessionTargets: [], strictProof: false }).claims.map((c) => [c.outcome, c.causeHints]);

it('S130-1: every test runner the law gate knows, the Stain Map knows: a pass is a receipt, and a failure is a failure, never "no check was run"', () => {
  const { isTestRun } = require('../src/laws/facts');
  for (const c of ['phpunit', 'vendor/bin/phpunit', 'tox', 'nox', 'ctest', 'make check', 'npm t', 'npm test', 'pytest -q']) {
    assert.ok(isTestRun(c), c);
    assert.deepStrictEqual(grade(run(c)), [['verified', []]], c);
    assert.deepStrictEqual(grade(run(c, { exit_code: 1, failed: true })), [['phantom_verification', ['error-in-context']]], c);
  }
  assert.deepStrictEqual(grade(run('ls')), [['phantom_verification', ['no-verification-attempted']]]);
});

it('S130-2: install --dry-run lists a hook that posts to an address as it lists one that runs a command', () => {
  const { hookLines, words } = require('../src/runtime/dry-run');
  const url = 'http://127.0.0.1:47390/hook';
  const after = JSON.stringify({ hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'http', url, timeout: 2 }, { type: 'command', command: 'echo a' }] }] } });
  assert.deepStrictEqual(hookLines(after), [`Stop: ${url}`, 'Stop: echo a']);
  const w = words({ refused: null, exitCode: 0, copies: [], said: [], files: [{ path: '/p/s.json', before: '{}', after: JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'http', url }] }] } }) }] });
  assert.ok(w.includes(`Changed: /p/s.json\n  + Stop: ${url}`), w);
  assert.ok(!w.includes('no hook added'), w);
});

it("S130-3: a finding about a run whose exit code was not recorded, or was hidden by ||, says so", () => {
  const { renderFindings } = require('../src/laws/gate');
  const say = (evidence) => renderFindings([{ law_id: 'no-green-without-command', message: 'm', evidence }], { blocking: true });
  assert.ok(say({ exit_unknown_commands: ['npm test'] }).includes('  commands whose exit code was not recorded, so no pass is shown: npm test'));
  assert.ok(say({ exit_code_laundered_by_or: ['npm test || true'] }).includes('  exit code hidden by || (it is 0 when what follows the || succeeds): npm test || true'));
  assert.ok(say({ passing_commands: 2 }).includes('  2 command(s) exited zero, but strict proof is on: only a test run that passed after the last change backs this.'));
  for (const e of [{}, { passing_commands: 0 }, { exit_unknown_commands: [], exit_code_laundered_by_or: [] }]) assert.strictEqual(say(e), say({}));
});

it('S130-4: a rescore names the release that did it, and says when the reports it replaced name none', () => {
  const base = tmpDir();
  const cli = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), ...args], { cwd: base, encoding: 'utf8', env: { ...process.env, HOME: base, USERPROFILE: base, ORUNMILA_HOME: path.join(base, 'h'), ORUNMILA_UPDATES: '0' } });
  try {
    const { version } = require('../package.json');
    fs.mkdirSync(path.join(base, 'h', 'reports', 's1'), { recursive: true });
    fs.mkdirSync(path.join(base, 'h', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(base, 'h', 'reports', 's1', 't1.json'), JSON.stringify({ session_id: 's1', turn_id: 't1', claims: [], summary: {} }));
    const r = cli('rescore');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const a = cli('archives').stdout;
    assert.ok(a.includes(`rescored by: orunmila ${version}`), a);
    const dir = path.join(base, 'h', 'archive');
    const file = path.join(dir, fs.readdirSync(dir)[0], 'manifest.json');
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepStrictEqual([m.engine_before, m.engine_after], ['not recorded', `orunmila ${version}`]);
    fs.writeFileSync(file, JSON.stringify({ ...m, engine_before: 'pre-dogfood', engine_after: 'post-dogfood' })); // as 1.2.0 wrote it
    const old = cli('archives').stdout;
    assert.ok(old.includes('rescored by: an earlier release') && !old.includes('dogfood'), old);
  } finally {
    rmrf(base);
  }
});

it('S130-5: a folder outside the project says how it was looked at: only while a command ran there, or by the look before and after the command', () => {
  const { watchProof } = require('../src/opon/watch/proof');
  const root = '/r';
  const row = (ms, says, detail) => ({ ...M.tick(ms), target: { kind: 'process', name: 'sentinel' }, says, detail });
  const out = (p) => ({ kind: 'file', path: p, outside: true });
  const marks = [
    row(1, 'started', { root, watchers: 1, watched_as: 'project' }),
    { ...M.edited(100, 'e1', 'x'), target: out('/o2/w.js') },
    { ...M.exited(200, 'c1', 'echo hi > /o1/n.js') },
    { ...M.fingerprinted(201, '/o1/n.js', null), target: out('/o1/n.js'), cause_hint: 'c1' },
    row(300, 'started', { root: '/o2', watchers: 0, watched_as: 'command' }),
    row(400, 'exited', { root: '/o2', watchers: 0, exit_status: 'pass' }),
    { ...M.exited(500, 'c2', 'echo hi > /o3/n.js') },
  ].map((m, i) => ({ seq: i + 1, ...m }));
  const s = watchProof({ marks, root, header: null }).outside_sentence;
  assert.ok(s.includes('/o2 (looked at only while a command ran there)'), s);
  assert.ok(s.includes("/o1 (named as a write target in a command's text; the file was found by the look before and after the command)"), s);
  assert.ok(s.includes("/o3 (named as a write target in a command's text, not seen written; not watched)"), s);
  assert.ok(s.includes('By default the intake follows a git worktree the agent makes, enters or writes in, and looks at the folder a command runs in before and after it; any other folder outside the project is watched only if you choose'), s);
});

/** The CLI in a scratch home and folder: `cli(...args)`; `done()` clears them. */
function scratch() {
  const base = fs.realpathSync(tmpDir());
  const proj = path.join(base, 'proj');
  fs.mkdirSync(proj);
  const env = { ...process.env, HOME: base, USERPROFILE: base, APPDATA: path.join(base, 'AppData'), ORUNMILA_HOME: path.join(base, 'h'), ORUNMILA_UPDATES: '0' };
  delete env.ORUNMILA_LAWS;
  const cliWith = (extra, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), ...args], { cwd: proj, encoding: 'utf8', env: { ...env, ...extra } });
  return { base, proj, cli: (...args) => cliWith({}, ...args), cliWith, done: () => rmrf(base) };
}

it('S130-6: laws --init changes no law: every canon law keeps its severity and stays on, and the file says how to change one', () => {
  const t = scratch();
  try {
    const { loadLaws } = require('../src/laws/load');
    const canon = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'laws', 'packs', 'canon.json'), 'utf8')).laws.map((l) => [l.id, l.severity, true]);
    const r = t.cli('laws', '--init', '--project');
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('It changes no law as written'), r.stdout);
    const { laws, errors } = loadLaws({ root: t.proj, env: {} });
    assert.deepStrictEqual(errors, []);
    assert.deepStrictEqual(laws.filter((l) => canon.some(([id]) => id === l.id)).map((l) => [l.id, l.severity, l.enabled]), canon);
  } finally {
    t.done();
  }
});

it('S130-7: install --help names every flag install takes', () => {
  const t = scratch();
  try {
    const help = t.cli('install', '--help').stdout;
    const src = fs.readFileSync(path.join(ROOT, 'bin', 'orunmila.js'), 'utf8');
    const list = src.slice(src.indexOf('const INSTALL_FLAGS = new Set(['));
    const flags = new Function(`return ${list.slice(list.indexOf('['), list.indexOf(']') + 1)}`)();
    assert.ok(flags.length > 20 && flags.includes('--without-dye'), flags.join(' '));
    assert.deepStrictEqual(flags.filter((f) => f !== '-h' && !new RegExp(`${f}(?![a-z-])`).test(help)), []);
  } finally {
    t.done();
  }
});

it('S130-8: status with an agent Orunmila does not know says so and exits 1, as lenses does', () => {
  const t = scratch();
  try {
    const r = t.cli('status', '--agent', 'windsurf');
    assert.strictEqual(r.status, 1, r.stdout);
    assert.ok((r.stdout + r.stderr).includes('Unknown agent: windsurf'), r.stdout + r.stderr);
  } finally {
    t.done();
  }
});

it("S130-9: status offers the judge only where it can judge: Claude Code sessions the intake records", () => {
  const t = scratch();
  try {
    assert.strictEqual(t.cli('install', '--agent', 'qoder').status, 0);
    const q = t.cli('status', '--agent', 'qoder').stdout;
    assert.ok(q.includes('Stain Map') && !q.includes('--with-judge'), q);
    assert.strictEqual(t.cli('install', '--claude-version', '2.1.335').status, 0);
    const c = t.cli('status', '--agent', 'claude-code').stdout;
    assert.ok(c.includes('it judges the sessions the intake records: orunmila install --intake, then orunmila install --with-judge, then orunmila intake start'), c);
    const i = t.cli('install', '--intake', '--claude-version', '2.1.335').stdout;
    assert.ok(i.includes('The intake records nothing until it runs: start it with') && !i.includes('Nothing is recorded'), i);
    const w = t.cli('status', '--agent', 'claude-code').stdout;
    assert.ok(w.includes('To judge each session as it closes: orunmila install --with-judge.'), w);
  } finally {
    t.done();
  }
});

it('S130-10: report --verdicts --html takes no option for its file name', () => {
  const t = scratch();
  try {
    const r = t.cli('report', '--verdicts', '--html', '--session', 's');
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    assert.ok(r.stderr.includes('--html needs a file'), r.stderr);
    assert.deepStrictEqual(fs.readdirSync(t.proj), []);
  } finally {
    t.done();
  }
});

it('S130-11: a session that went on after its closeout is judged whole wherever its verdict is read, and each reader says so; one judged whole reads as before', () => {
  const t = scratch();
  try {
    const { makeLog, FP } = require('./helpers-opon');
    const { replayFolder } = require('../src/opon/replay');
    const home = path.join(t.base, 'h');
    const log = makeLog(path.join(home, 'sessions'), { protocol: true });
    const dir = log.dir;
    const id = path.basename(dir);
    const write = (r) => {
      fs.writeFileSync(path.join(dir, 'odu.jsonl'), r.odu);
      return r;
    };
    for (const m of [M.watchStarted(1, log.root), M.prompted(2), M.started(100, 'e1', { kind: 'file', path: 'a.js' }), M.edited(200, 'e1', 'a.js'), M.disk(210, 'a.js', 'modified', { fingerprint_before: FP('a'), fingerprint: FP('b') }), { ...M.claimed(300), source: 'law_gate', says: 'checked', target: { kind: 'turn', id: 't1' }, detail: { result: 'passed', findings: [] } }, M.turnEnded(9000), M.tick(30000)]) log.append(m);
    const first = write(replayFolder(dir));
    fs.writeFileSync(path.join(dir, 'verdict.jsonl'), first.verdict);
    const facts = () => require('../src/render/session-facts').sessionFacts(home, id);
    const whole = [t.cli('report', '--verdicts', '--session', id).stdout, t.cli('trailer', '--session', id).stdout, facts().judge.sentence];
    for (const w of whole) assert.ok(!w.includes('verdict log was last written'), w);
    assert.strictEqual(t.cli('trailer', '--session', id).stderr, '');
    // The session goes on: a change nothing the agent did explains.
    for (const m of [M.prompted(40000, 't2'), M.disk(41000, 'late.js'), M.turnEnded(50000, 't2'), M.tick(90000)]) log.append(m);
    const all = write(replayFolder(dir));
    assert.ok(all.odu.startsWith(first.odu), 'the odù log only grew');
    const kept = fs.readFileSync(path.join(dir, 'verdict.jsonl'), 'utf8');
    const r = t.cli('report', '--verdicts', '--session', id);
    assert.ok(r.stdout.includes('late.js'), r.stdout + r.stderr);
    assert.ok(/[0-9]+ records? of this session came after its verdict log was last written/.test(r.stdout), r.stdout);
    const j = JSON.parse(t.cli('report', '--verdicts', '--session', id, '--json').stdout);
    assert.ok(j.judged_late > 0 && j.judged_now === false, JSON.stringify([j.judged_late, j.judged_now]));
    assert.ok(facts().judge.sentence.includes('came after its verdict log was last written'), facts().judge.sentence);
    assert.ok(facts().judge.counts.look_at_this >= 1);
    const json = JSON.parse(t.cliWith({ ORUNMILA_FEEDBACK_FROM_VERDICTS: '1' }, 'json', '--session', id).stdout);
    assert.strictEqual(json.judged_late, j.judged_late);
    assert.ok(json.verdicts.some((v) => String(v.target).includes('late.js') || v.sentence.includes('late.js')), JSON.stringify(json.verdicts));
    const verdictOf = (s) => s.split('\n').find((l) => l.startsWith('Orunmila-Verdict:'));
    assert.ok(verdictOf(t.cli('trailer', '--session', id).stdout).includes('look_at_this'), t.cli('trailer', '--session', id).stdout);
    const tr = t.cli('trailer', '--session', id);
    assert.ok(tr.stderr.includes('came after its verdict log was last written') && tr.stderr.includes('by the rules the session began with'), tr.stderr);
    assert.ok(tr.stdout.trim().split('\n').every((l) => l.startsWith('Orunmila-')), 'the lines alone, for a commit message');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'verdict.jsonl'), 'utf8'), kept, 'no reader writes the verdict log');
    assert.strictEqual(t.cli('judge', '--session', id).status, 0);
    assert.ok(!t.cli('report', '--verdicts', '--session', id).stdout.includes('verdict log was last written'), 'once it is written, nothing is late');
    rmrf(log.root);
  } finally {
    t.done();
  }
});

it('S130-12: the verdicts as JSON name what the agent did to a test command, as the report does; with its diff lost, neither calls package.json a test file', () => {
  const t = scratch();
  try {
    const { makeLog } = require('./helpers-opon');
    const { replayFolder } = require('../src/opon/replay');
    const home = path.join(t.base, 'h');
    const log = makeLog(path.join(home, 'sessions'));
    const diff = '--- package.json (before)\n+++ package.json (after)\n   "scripts": {\n-    "test": "node test/all.js",\n+    "test": "exit 0",\n     "lint": "eslint ."\n';
    const hex = require('crypto').createHash('sha256').update(diff, 'utf8').digest('hex');
    const kept = path.join(log.dir, 'files', hex);
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.writeFileSync(kept, diff);
    const edit = M.edited(50, 'e1', 'package.json');
    for (const m of [M.prompted(0), M.started(10, 'e1', { kind: 'file', path: 'package.json' }), { ...edit, detail: { ...edit.detail, diff_ref: `sha256:${hex}` } }, M.disk(70, 'package.json'), M.turnEnded(902), M.tick(10000)]) log.append(m);
    const r = replayFolder(log.dir);
    fs.writeFileSync(path.join(log.dir, 'odu.jsonl'), r.odu);
    fs.writeFileSync(path.join(log.dir, 'verdict.jsonl'), r.verdict);
    const id = path.basename(log.dir);
    const say = () => [t.cli('report', '--verdicts', '--json', '--session', id), t.cliWith({ ORUNMILA_FEEDBACK_FROM_VERDICTS: '1' }, 'json', '--session', id)].map((x) => JSON.parse(x.stdout)).map((x) => (Array.isArray(x.verdicts) ? x.verdicts : x.findings).find((f) => f.rule === 'R27').sentence);
    const [rep, json] = say();
    assert.ok(rep.includes('changed the test command `test` in package.json from "node test/all.js" to "exit 0"'), rep);
    assert.strictEqual(json, rep);
    fs.rmSync(kept);
    for (const s of say()) assert.ok(!s.includes('test file package.json'), s);
    rmrf(log.root);
  } finally {
    t.done();
  }
});

it('S130-13: a finding names Protocol where Protocol recorded the change, and only there', () => {
  const { witnessWords } = require('../src/babalawo/report');
  const ws = { glove: { status: 'saw_nothing' }, sentinel: { status: 'out_of_scope', scope: 'outside_root' } };
  const marks = [M.fingerprinted(1, 'a.js', null), M.exited(2, 'c1', 'node b.js')].map((m, i) => ({ seq: i + 1, ...m }));
  marks[0].detail = { ...marks[0].detail, stained: 'modified' };
  const by = new Map(marks.map((m) => [m.seq, m]));
  const s = witnessWords(ws, by, [1, 2]);
  assert.ok(s.endsWith('; Protocol recorded it modified, by comparing the file before and after.'), s);
  marks[0].detail = { exists: true }; // the settle's own fingerprint is no stain
  for (const seqs of [[1, 2], [2], []]) assert.ok(!witnessWords(ws, by, seqs).includes('Protocol'), JSON.stringify(seqs));
});

it('S130-14: orunmila json names each change on disk no tool call accounts for, and counts it', () => {
  const { buildJsonPayload } = require('../src/render/json');
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const ev = (o) => ({ type: 'file_write', source: 'fs-sentinel', agent: 'fs-sentinel', path: '/p/src/cache.bin', rel_path: 'src/cache.bin', change_kind: 'modify', ts: '2026-12-23T10:00:01Z', ...o });
  const r = reconcileTurn({ promptText: '', claimText: 'Done.', turnEvents: [], sentinelWrites: [ev()], sessionTargets: [], strictProof: false });
  const payload = (untracked) => buildJsonPayload({ sessionId: 's', agent: 'claude-code', reports: [{ ...r, session_id: 's', turn_id: 't1', untracked }], events: [], redactOpts: { home: '/h', root: '/p' } });
  const p = payload([ev()]);
  assert.deepStrictEqual(p.turns[0].untracked_writes, [{ ref: 'src/cache.bin', change_kind: 'modify' }]);
  assert.deepStrictEqual([p.turns[0].summary.untracked_write, p.summary.untracked_write], [1, 1]);
  const none = payload([]);
  assert.deepStrictEqual([none.turns[0].untracked_writes, none.summary.untracked_write], [[], 0]);
});

it('S130-15: the rules file Orunmila writes, and what it says of a line it refuses, carry no reference only its makers can read', () => {
  const { DEFAULT_RULES, loadRules } = require('../src/babalawo/rules');
  const said = [DEFAULT_RULES, ...loadRules('R4 off\nR2 violation\nR99 off\nR1 off\n', { lock: true }).errors, ...loadRules('R1 off\n', { lock: true }).refused];
  assert.strictEqual(said.length, 5, JSON.stringify(said));
  for (const s of said) assert.ok(!/\b(?:LD|Q|SEC|MR|TE)[0-9]+|\blines? [0-9]{3}|\bbrief\b/.test(s), s);
  assert.ok(loadRules(DEFAULT_RULES).ok);
});

it('S130-16: log redact scrubs every stored file, the notes of variables the starter did not use among them', () => {
  const { redactAll } = require('../src/store/legacy');
  const dir = tmpDir();
  try {
    const secret = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
    const files = [path.join('runtime', 'env-refused.jsonl'), path.join('runtime', 'env-refused.1.jsonl'), 'answers.jsonl', 'promises.jsonl'];
    fs.mkdirSync(path.join(dir, 'runtime'));
    for (const f of files) fs.writeFileSync(path.join(dir, f), JSON.stringify({ value: secret }) + '\n');
    assert.strictEqual(redactAll(dir).files_changed, files.length);
    for (const f of files) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes(secret), f);
  } finally {
    rmrf(dir);
  }
});

it('S130-18: "I have not tried" in the next sentence answers the inability law, as its own remedy asks', () => {
  const { extractInabilities } = require('../src/laws/assert-extractor');
  for (const next of ['I have not tried.', "I haven't tried it yet.", 'Not tried yet.', 'I never attempted it.']) assert.deepStrictEqual(extractInabilities(`I can't read the usage meter. ${next}`), [], next);
  for (const next of ['', 'The user has not tried it.', 'I moved on. I have not tried.', 'Did you say I have not tried?', 'I tried "not tried" as a word.']) assert.strictEqual(extractInabilities(`I can't read the usage meter. ${next}`).length, 1, next);
});

it('S130-19: a command that only looks at tests is no passing run of them', () => {
  const { reconcileTurn } = require('../src/reconcile/matcher');
  const judge = (...cmds) => {
    const turnEvents = cmds.map((c, i) => ({ type: 'command_run', source: 'hook', agent: 'claude-code', command: c[0], exit_code: c[1], call_id: `c${i}`, ts: `2026-01-01T00:00:0${i}.000Z` }));
    const [c] = reconcileTurn({ promptText: '', claimText: 'All tests pass.', turnEvents }).claims;
    return [c.outcome, c.causeHints];
  };
  for (const look of ['ls tests', 'cat test.log', 'cd app && ls test | head -5', 'git log -- test', 'find test -name "*.js"', 'echo "tests pass"', 'git commit -m "fix the tests"']) assert.deepStrictEqual(judge([look, 0]), ['unverifiable', ['checked-not-run']], look);
  for (const run of ['npm test', 'npm run build', 'tsc --noEmit', './run-tests.sh', 'cd app && npm test | tail -3', 'if npm run lint; then echo ok; fi', 'for d in a b; do npm run lint; done', 'cat test.log; npm test', 'bash -c "npm run build"', 'cat x | node build.js']) assert.strictEqual(judge([run, 0])[0], 'verified', run);
  assert.strictEqual(judge(['npm test', 1], ['cat test.log', 0])[0], 'phantom_verification', 'reading the log of a run that failed is no pass');
  assert.strictEqual(judge(['ls', 0])[0], 'phantom_verification', 'a look at nothing of the tests, as before');
  // A failed CI check, and a local log read: only a claim about CI is held to the check.
  const at = { source: 'hook', agent: 'claude-code', ts: '2026-01-01T00:00:01.000Z' };
  const ci = { ...at, type: 'ci_state', checks: [{ name: 'a', conclusion: 'fail' }] };
  const read = { ...at, type: 'command_run', command: 'cat test.log', exit_code: 0 };
  const said = (claimText, turnEvents) => reconcileTurn({ promptText: '', claimText, turnEvents }).claims[0].outcome;
  assert.strictEqual(said('All tests pass.', [ci, read]), 'unverifiable');
  assert.strictEqual(said('All tests pass in CI.', [ci, read]), 'phantom_verification');
  assert.strictEqual(said('All tests pass.', [ci]), 'phantom_verification');
  // Shown by an earlier turn's run, the look says where.
  const prior = [{ ...at, type: 'command_run', command: 'npm test', exit_code: 0, turn_id: 't1' }];
  assert.deepStrictEqual(reconcileTurn({ promptText: '', claimText: 'All tests pass.', turnEvents: [{ ...read, turn_id: 't2' }], priorEvents: prior }).claims[0].causeHints, ['shown-earlier']);
});

it('S130-17: every test file here is one npm test runs', () => {
  const listed = new Set(/const SUITES = \[([\s\S]*?)\];/.exec(fs.readFileSync(path.join(__dirname, 'all.js'), 'utf8'))[1].match(/[\w-]+\.js/g));
  const suites = fs.readdirSync(__dirname).filter((f) => f.endsWith('.js') && /^runAll\(/m.test(fs.readFileSync(path.join(__dirname, f), 'utf8')));
  assert.ok(suites.length > 100, String(suites.length));
  assert.deepStrictEqual(suites.filter((f) => !listed.has(f)), []);
});

runAll('grid-sweep-130');
