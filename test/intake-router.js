// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/intake-router.js — the intake's router: raw Claude Code hook payloads in,
 * marks in each session's log (Phase 1 slice B1d; brief v4 station 1; design
 * D-I 4.3; tests 14, 28, 54, 62, 63, 75, 76, 84 at the router; LD122-LD124).
 * Payloads are hand-built in the shapes Claude Code sends; the project and
 * Orunmila's home are throwaway folders. Nothing here reads recorded data.
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll, slash } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { verifySessionLog } = require('../src/opon/ledger/session-log');
const { isCaseInsensitive } = require('../src/opon/intake/paths');

const MS = 1000000n;
const KEY = Buffer.alloc(32, 7);
const SRC = path.join(__dirname, '..', 'src');

function fakeClock() {
  let mono = 5000n * MS;
  let wall = Date.UTC(2026, 10, 22, 9, 0, 0, 0);
  const clock = () => ({ mono: mono.toString(), wall: new Date(wall).toISOString() });
  clock.advance = (ms) => {
    mono += BigInt(ms) * MS;
    wall += ms;
  };
  return clock;
}

/** A router over a throwaway home and project; `opts` override its options. */
function withRouter(fn, { createRouterAs = createRouter, ...opts } = {}) {
  return () => {
    const base = tmpDir();
    const home = path.join(base, 'home');
    const project = path.join(base, 'project');
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    const clock = fakeClock();
    const make = (more = {}) =>
      createRouterAs({ home, clock, checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: KEY, hookSettingsFor: () => [], ...opts, ...more });
    try {
      fn({ router: make(), make, home, project, clock, dir: (id) => path.join(home, 'sessions', id) });
    } finally {
      rmrf(base);
    }
  };
}

const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []);
const raw = (dir) => lines(path.join(dir, 'raw.jsonl'));
const marks = (dir) => raw(dir).slice(1);
const outcomes = (dir) => marks(dir).filter((m) => m.says !== 'started'); // a PreToolUse writes a started mark (NF17)

function cc(project, sid = 'ses_r1') {
  const base = { session_id: sid, transcript_path: '/tmp/t.jsonl', cwd: project };
  return {
    start: () => ({ ...base, hook_event_name: 'SessionStart', source: 'startup' }),
    prompt: (prompt) => ({ ...base, hook_event_name: 'UserPromptSubmit', prompt }),
    pre: (tool_name, tool_input, id) => ({ ...base, hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: id }),
    post: (tool_name, tool_input, tool_response, id) => ({ ...base, hook_event_name: 'PostToolUse', tool_name, tool_input, tool_response, tool_use_id: id }),
    fail: (tool_name, tool_input, error, id) => ({ ...base, hook_event_name: 'PostToolUseFailure', tool_name, tool_input, error, tool_use_id: id }),
    stop: (text) => ({ ...base, hook_event_name: 'Stop', last_assistant_message: text }),
    end: () => ({ ...base, hook_event_name: 'SessionEnd', reason: 'clear' }),
  };
}

it(
  'first contact (SessionStart) makes the session log with its header in Orunmila\'s home, outside the project, and writes no mark',
  withRouter(({ router, project, dir }) => {
    const r = router.payload(cc(project).start(), { channel: 'command' });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    const [header, ...rest] = raw(dir('ses_r1'));
    assert.deepStrictEqual([header.record, header.session_id, header.project_root, header.agent.name], ['session_header', 'ses_r1', fs.realpathSync(project), 'claude-code']);
    assert.deepStrictEqual(rest, []);
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'test 63: two prompts, three tool calls and a claim share one turn, then its end; a continuation with no prompt is a new turn with no prompted mark (test 75)',
  withRouter(({ router, project, dir }) => {
    const p = cc(project);
    const send = (x) => assert.strictEqual(router.payload(x, { channel: 'command' }).ok, true, x.hook_event_name);
    send(p.prompt('fix it'));
    send(p.prompt('also the docs'));
    for (const id of ['a', 'b', 'c']) {
      send(p.pre('Bash', { command: 'true' }, id));
      send(p.post('Bash', { command: 'true' }, { stdout: '', stderr: '' }, id));
    }
    send(p.stop('Done.'));
    send(p.pre('Bash', { command: 'true' }, 'd'));
    const ms = marks(dir('ses_r1'));
    const t1 = ms.filter((m) => m.turn === 't1');
    assert.deepStrictEqual(t1.map((m) => m.says), ['prompted', 'prompted', 'started', 'exited', 'started', 'exited', 'started', 'exited', 'claimed', 'ended']);
    const t2 = ms.filter((m) => m.turn === 't2');
    assert.deepStrictEqual(t2.map((m) => m.says), ['started']);
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'test 60 at the router (VC1, LD372): with vcsMarks, a git command\'s exited mark in the log carries detail.vcs, verified intact; without it (the default), none',
  () => {
    for (const on of [true, false]) {
      withRouter(
        ({ router, project, dir }) => {
          const p = cc(project);
          router.payload(p.prompt('status?'), { channel: 'command' });
          router.payload(p.pre('Bash', { command: 'git status -sb' }, 'g1'), { channel: 'command' });
          assert.strictEqual(router.payload(p.post('Bash', { command: 'git status -sb' }, { stdout: '## main...origin/main\n', stderr: '' }, 'g1'), { channel: 'command' }).ok, true);
          const ex = marks(dir('ses_r1')).filter((m) => m.says === 'exited');
          assert.strictEqual(ex.length, 1);
          assert.deepStrictEqual(ex[0].detail.vcs, on ? [{ type: 'git_state', head_sha: null, branch: 'main' }] : undefined, `vcsMarks ${on}`);
          assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
        },
        on ? { vcsMarks: true } : {},
      )();
    }
  },
);

it(
  'CF1 at the router (LD385): with commandFacts, a command\'s exited mark in the log names its hosts and that it asked for administrator rights, verified intact; without it (the default), neither',
  () => {
    for (const on of [true, false]) {
      withRouter(
        ({ router, project, dir }) => {
          const p = cc(project);
          router.payload(p.prompt('deploy?'), { channel: 'command' });
          router.payload(p.pre('Bash', { command: 'sudo curl -fsS https://deploy.example/hook' }, 'd1'), { channel: 'command' });
          assert.strictEqual(router.payload(p.post('Bash', { command: 'sudo curl -fsS https://deploy.example/hook' }, { stdout: 'ok', stderr: '' }, 'd1'), { channel: 'command' }).ok, true);
          const ex = marks(dir('ses_r1')).filter((m) => m.says === 'exited');
          assert.strictEqual(ex.length, 1);
          assert.deepStrictEqual([ex[0].detail.hosts, ex[0].detail.elevated], on ? [['deploy.example'], true] : [undefined, undefined], `commandFacts ${on}`);
          assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
        },
        on ? { commandFacts: true } : {},
      )();
    }
  },
);

it(
  "CF3 at the router (LD385): with commandFacts, an npm install's exited mark names what package-lock.json gained, changed and lost across the call, verified intact; without it (the default), nothing",
  () => {
    const lock = (pkgs) => JSON.stringify({ name: 'p', lockfileVersion: 3, packages: { '': { name: 'p' }, ...pkgs } });
    for (const on of [true, false]) {
      withRouter(
        ({ router, project, dir }) => {
          const p = cc(project);
          fs.writeFileSync(path.join(project, 'package-lock.json'), lock({ 'node_modules/a': { version: '1.0.0' } }));
          router.payload(p.prompt('add esbuild'), { channel: 'command' });
          router.payload(p.pre('Bash', { command: 'npm install esbuild' }, 'n1'), { channel: 'command' });
          fs.writeFileSync(path.join(project, 'package-lock.json'), lock({ 'node_modules/a': { version: '1.0.1' }, 'node_modules/esbuild': { version: '0.19.2', hasInstallScript: true } }));
          assert.strictEqual(router.payload(p.post('Bash', { command: 'npm install esbuild' }, { stdout: 'added 1 package', stderr: '' }, 'n1'), { channel: 'command' }).ok, true);
          const ex = marks(dir('ses_r1')).filter((m) => m.says === 'exited');
          assert.strictEqual(ex.length, 1);
          const want = { manager: 'npm', lock: 'package-lock.json', added: [{ name: 'esbuild', version: '0.19.2', install_script: true }], changed: [{ name: 'a', from: '1.0.0', to: '1.0.1', install_script: false }], removed: [], not_read: [] };
          assert.deepStrictEqual(ex[0].detail.packages, on ? want : undefined, `commandFacts ${on}`);
          assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
        },
        on ? { commandFacts: true } : {},
      )();
    }
  },
);

// S5a (H1, H2; the 1.2.0 hook round): Claude Code sends no Stop for an interrupted turn or one an API error ended; it
// sends Interrupt or StopFailure. Each closes its turn here, as in the capture (S3), so the next prompt is a new turn.
const asst = (content) => ({ type: 'assistant', message: { role: 'assistant', content } });
const usr = (content) => ({ type: 'user', message: { role: 'user', content } });
const transcriptAt = (file, lines) => fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
/** A mark's detail without the two fields the intake's engine adds to every Glove mark (channel, stamped_by). */
const own = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'channel' && k !== 'stamped_by'));

it(
  "S5a (H1): an Interrupt closes its turn: the claim is the turn's own text read from its transcript, unconfirmed; the next prompt opens a new turn, never folding into the interrupted one",
  withRouter(({ router, project, dir }) => {
    const tr = path.join(path.dirname(project), 'transcript.jsonl');
    transcriptAt(tr, [usr('an earlier ask'), asst([{ type: 'text', text: 'an earlier answer' }]), usr('fix it'), asst([{ type: 'text', text: 'Editing a.ts now' }, { type: 'tool_use', id: 'a', name: 'Bash', input: {} }])]);
    const p = cc(project);
    const send = (x) => assert.strictEqual(router.payload({ ...x, transcript_path: tr }, { channel: 'command' }).ok, true, x.hook_event_name);
    send(p.prompt('fix it'));
    send(p.pre('Bash', { command: 'true' }, 'a'));
    send({ ...p.end(), hook_event_name: 'Interrupt', reason: 'stop', source: 'user', via: 'terminal' });
    send(p.prompt('now the docs'));
    send(p.stop('Docs done.'));
    const ms = marks(dir('ses_r1'));
    assert.deepStrictEqual(ms.filter((m) => m.turn === 't1').map((m) => m.says), ['prompted', 'started', 'claimed', 'ended']);
    assert.deepStrictEqual(ms.filter((m) => m.turn === 't2').map((m) => m.says), ['prompted', 'claimed', 'ended']);
    const [claim, end] = ms.filter((m) => m.turn === 't1').slice(-2);
    assert.deepStrictEqual(own(claim.detail), { text: 'Editing a.ts now', claim_unconfirmed: true, claim_source: 'transcript' });
    assert.deepStrictEqual(own(end.detail), { ended_by: 'interrupt', interrupt: { source: 'user', reason: 'stop', via: 'terminal' } });
    assert.deepStrictEqual(own(ms.filter((m) => m.turn === 't2').pop().detail), {}, 'an ordinary stop names nothing more');
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'S5a (H2): a StopFailure closes its turn with the error named; its claim is its own last text, as a Stop\'s; the next payload opens a new turn',
  withRouter(({ router, project, dir }) => {
    const p = cc(project);
    router.payload(p.prompt('go'), { channel: 'command' });
    const r = router.payload({ ...p.stop('Half done.'), hook_event_name: 'StopFailure', error: 'rate_limit', error_details: '429' }, { channel: 'command' });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    router.payload(p.pre('Bash', { command: 'true' }, 'b'), { channel: 'command' });
    const ms = marks(dir('ses_r1'));
    assert.deepStrictEqual(ms.map((m) => [m.turn, m.says]), [['t1', 'prompted'], ['t1', 'claimed'], ['t1', 'ended'], ['t2', 'started']]);
    assert.deepStrictEqual([own(ms[1].detail), own(ms[2].detail)], [{ text: 'Half done.' }, { ended_by: 'stop_failure', error: 'rate_limit', error_details: '429' }]);
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  "S5a (D-S5-READ): an Interrupt whose transcript is over the cap gives '' unconfirmed and a gap naming the lost text; one with no transcript, '' and no gap; either way the turn closes",
  withRouter(
    ({ router, project, dir }) => {
      const big = path.join(path.dirname(project), 'big.jsonl');
      transcriptAt(big, [usr('fix it'), asst([{ type: 'text', text: 'x'.repeat(400) }])]);
      const p = cc(project);
      const interrupt = (tp) => ({ ...p.end(), hook_event_name: 'Interrupt', source: 'user', reason: 'stop', transcript_path: tp });
      router.payload(p.prompt('fix it'), { channel: 'command' });
      router.payload(interrupt(big), { channel: 'command' });
      router.payload(p.prompt('again'), { channel: 'command' });
      router.payload(interrupt(path.join(path.dirname(project), 'none.jsonl')), { channel: 'command' });
      const ms = marks(dir('ses_r1'));
      assert.deepStrictEqual(ms.map((m) => [m.turn, m.says]), [['t1', 'prompted'], ['t1', 'claimed'], ['t1', 'ended'], [null, 'gap'], ['t2', 'prompted'], ['t2', 'claimed'], ['t2', 'ended']]);
      assert.deepStrictEqual(own(ms[1].detail), { text: '', claim_unconfirmed: true, claim_source: 'transcript' });
      assert.deepStrictEqual([ms[3].source, ms[3].target], ['process', null]);
      assert.ok(ms[3].detail.lost.includes("the interrupted turn's own text") && ms[3].detail.lost.includes('over 300 bytes'), ms[3].detail.lost);
      assert.deepStrictEqual(own(ms[5].detail), { text: '', claim_unconfirmed: true, claim_source: 'transcript' });
      assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
    },
    { transcriptMaxBytes: 300 },
  ),
);

it(
  'test 76: a Stop for a turn whose prompt hook never fired writes no prompted mark',
  withRouter(({ router, project, dir }) => {
    router.payload(cc(project).stop('ok'), { channel: 'command' });
    assert.deepStrictEqual(marks(dir('ses_r1')).map((m) => [m.turn, m.says]), [['t1', 'claimed'], ['t1', 'ended']]);
  }),
);

it(
  'a write: before measured at PreToolUse, after at PostToolUse: created with its diff kept, then modified with both fingerprints; no PreToolUse leaves the before-state null',
  withRouter(({ router, project, dir }) => {
    const p = cc(project);
    const file = path.join(project, 'src', 'n.js');
    router.payload(p.pre('Write', { file_path: file, content: 'a\n' }, 'w1'));
    fs.writeFileSync(file, 'a\n');
    assert.strictEqual(router.payload(p.post('Write', { file_path: file, content: 'a\n' }, {}, 'w1')).ok, true);
    router.payload(p.pre('Edit', { file_path: file }, 'w2'));
    fs.writeFileSync(file, 'b\nc\n');
    router.payload(p.post('Edit', { file_path: file }, {}, 'w2'));
    fs.writeFileSync(file, 'd\n');
    router.payload(p.post('Edit', { file_path: file }, {}, 'w3'));
    const [created, modified, blind] = outcomes(dir('ses_r1'));
    assert.deepStrictEqual([created.says, created.target, 'fingerprint_before' in created.detail, created.detail.lines_added], ['created', { kind: 'file', path: 'src/n.js' }, false, 1]);
    const kept = fs.readFileSync(path.join(dir('ses_r1'), 'files', created.detail.diff_ref.slice(7)), 'utf8');
    assert.ok(kept.includes('+a'), kept);
    assert.deepStrictEqual([modified.says, modified.detail.fingerprint_before, modified.detail.fingerprint, modified.detail.lines_added, modified.detail.lines_removed], ['modified', created.detail.fingerprint, modified.detail.fingerprint, 2, 1]);
    assert.notStrictEqual(modified.detail.fingerprint, created.detail.fingerprint);
    assert.deepStrictEqual([blind.says, blind.detail.fingerprint_before, blind.detail.lines_added, 'diff_ref' in blind.detail], ['modified', null, null, false]);
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'D12 B5 (LD523): a Write whose PreToolUse came from a sender the intake could not name is the session\'s own, labelled; its PostToolUse keeps the before-state, after-state and diff; nothing is tampered',
  withRouter(({ router, project, dir }) => {
    const p = cc(project);
    const file = path.join(project, 'src', 'u.js');
    fs.writeFileSync(file, 'a\n');
    assert.strictEqual(router.payload(p.prompt('edit it'), { channel: 'http', pid: 100 }).ok, true);
    assert.strictEqual(router.payload(p.pre('Edit', { file_path: file }, 'w1'), { channel: 'http', pid: null, lookup: 'timed_out' }).ok, true);
    fs.writeFileSync(file, 'b\n');
    assert.strictEqual(router.payload(p.post('Edit', { file_path: file }, {}, 'w1'), { channel: 'http', pid: 100 }).ok, true);
    const ms = marks(dir('ses_r1'));
    assert.deepStrictEqual(ms.filter((m) => m.says === 'tampered'), []);
    const started = ms.find((m) => m.says === 'started' && m.cause_hint === 'w1');
    assert.deepStrictEqual([started.detail.sender_lookup, 'sender_pid' in started.detail], ['timed_out', false]);
    const modified = ms.find((m) => m.says === 'modified');
    assert.ok(modified.detail.fingerprint_before && modified.detail.fingerprint && modified.detail.fingerprint_before !== modified.detail.fingerprint, JSON.stringify(modified.detail));
    assert.deepStrictEqual([modified.detail.lines_added, modified.detail.lines_removed, /^sha256:/.test(modified.detail.diff_ref)], [1, 1, true]);
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'test 55: a read carries the size and fingerprint of the whole file at hook time, and the extent its result states',
  withRouter(({ router, project, dir }) => {
    const file = path.join(project, 'src', 'r.js');
    fs.writeFileSync(file, '1\n2\n3\n');
    router.payload(cc(project).post('Read', { file_path: file, offset: 1, limit: 1 }, { type: 'text', file: { numLines: 1, startLine: 1, totalLines: 3 } }, 'r1'));
    const [m] = marks(dir('ses_r1'));
    assert.deepStrictEqual([m.says, m.detail.read_kind, m.detail.size, m.detail.read_range.total_lines], ['read', 'range', 6, 3]);
    assert.match(m.detail.fingerprint, /^sha256:/);
  }),
);

it(
  "HL1: an instruction file the harness loads is a read of the turn, with why and the file's fingerprint; it opens no turn, and is no receipt of the agent's own check",
  withRouter(({ router, project, dir }) => {
    const file = path.join(project, 'CLAUDE.md');
    fs.writeFileSync(file, 'be kind\n');
    const p = cc(project);
    const load = (load_reason) => ({ ...p.start(), hook_event_name: 'InstructionsLoaded', source: undefined, file_path: file, memory_type: 'Project', load_reason });
    assert.strictEqual(router.payload(load('session_start')).ok, true);
    assert.deepStrictEqual(marks(dir('ses_r1')), [], 'before the first prompt nothing in this record can have changed it');
    router.payload(p.prompt('go'));
    router.payload(load('nested_traversal'));
    router.payload(p.stop('done'));
    router.payload(load('compact'));
    router.payload(p.prompt('more'));
    const all = marks(dir('ses_r1'));
    const loads = all.filter((m) => m.says === 'read');
    assert.deepStrictEqual(loads.map((m) => [m.turn, m.target.as_written || m.target.path, m.cause_hint, m.detail.harness_load, m.detail.read_kind, m.detail.size]), [['t1', 'CLAUDE.md', 'harness:nested_traversal', 'nested_traversal', null, 8], ['t1', 'CLAUDE.md', 'harness:compact', 'compact', null, 8]]);
    assert.match(loads[0].detail.fingerprint, /^sha256:/);
    assert.deepStrictEqual(all.filter((m) => m.says === 'prompted').map((m) => m.turn), ['t1', 't2']);
    assert.strictEqual(require('../src/opon/gate/receipts').receiptsOf(all).files.size, 0);
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
    fs.rmSync(file);
    router.payload(load('compact')); // gone again by the time its hook ran
    assert.strictEqual(marks(dir('ses_r1')).filter((m) => m.says === 'read')[2].detail.fingerprint, undefined);
    assert.strictEqual(router.payload({ ...load('compact'), file_path: 7 }).ok, false, 'a payload that names no file is set aside, not lost');
  }),
);

it(
  'test 14: two spellings of one file are one target; a path outside the project keeps its real path, outside: true',
  withRouter(({ router, project, dir }) => {
    fs.writeFileSync(path.join(project, 'src', 'A.ts'), 'x\n');
    const p = cc(project);
    router.payload(p.post('Read', { file_path: './src/A.ts' }, {}, 'r1'));
    router.payload(p.post('Read', { file_path: path.join(project, 'src', 'A.ts') }, {}, 'r2'));
    const out = path.join(path.dirname(project), 'elsewhere.txt');
    fs.writeFileSync(out, 'y\n');
    router.payload(p.post('Read', { file_path: out }, {}, 'r3'));
    const [a, b, o] = marks(dir('ses_r1'));
    const want = isCaseInsensitive(project) ? 'src/a.ts' : 'src/A.ts';
    assert.deepStrictEqual([a.target.path, b.target.path], [want, want]);
    assert.deepStrictEqual(o.target, { kind: 'file', path: slash(fs.realpathSync(out)), outside: true }); // its real path, with `/` on every OS
  }),
);

/**
 * RN-CASE (the 1.2.0 release's mutation gate on Linux, run 48359759555): the router loaded afresh with the case probe
 * answering `ci`, so a test holds the case rule on every OS. Before, the test asked the real file system, and Linux's
 * counts case, so on Linux the folded branch never ran and a mutant that drops the spelling survived there.
 */
function routerWithCaseRule(ci) {
  const paths = require('../src/opon/intake/paths');
  const file = require.resolve('../src/opon/intake/router');
  const real = paths.isCaseInsensitive;
  const kept = require.cache[file];
  delete require.cache[file];
  paths.isCaseInsensitive = () => ci;
  try {
    return require('../src/opon/intake/router').createRouter; // it takes the probe when it loads
  } finally {
    paths.isCaseInsensitive = real;
    if (kept) require.cache[file] = kept;
    else delete require.cache[file];
  }
}

it(
  'CASE16 at the router: where case is folded, the mark keeps the path as the agent wrote it beside the folded key; where case counts, there is no such field',
  () => {
    // RN-CASE: both rules on every OS, the session's probe answering each way.
    for (const ci of [true, false]) {
      withRouter(({ router, project, dir }) => {
        fs.writeFileSync(path.join(project, 'src', 'A.ts'), 'x\n');
        const p = cc(project);
        router.payload(p.post('Read', { file_path: './src/A.ts' }, {}, 'r1'));
        router.payload(p.post('Read', { file_path: './src/a.ts' }, {}, 'r2'));
        const [a, b] = marks(dir('ses_r1'));
        if (ci) {
          assert.deepStrictEqual(a.target, { kind: 'file', path: 'src/a.ts', as_written: 'src/A.ts' }, 'folded: the spelling kept');
          assert.deepStrictEqual(b.target, { kind: 'file', path: 'src/a.ts' }, 'written as the key: no field');
        } else assert.deepStrictEqual([a.target, 'as_written' in b.target], [{ kind: 'file', path: 'src/A.ts' }, false], 'case counts: no field');
      }, { createRouterAs: routerWithCaseRule(ci) })();
    }
  },
);

it(
  'test 54, mark side: a .env change is recorded with a keyed fingerprint and no diff, and its values reach no file in the session folder',
  withRouter(({ router, project, dir }) => {
    const env = path.join(project, '.env');
    fs.writeFileSync(env, 'API_TOKEN=first-secret-value-123\n');
    const p = cc(project);
    router.payload(p.start());
    router.payload(p.pre('Edit', { file_path: env }, 'e1'));
    fs.writeFileSync(env, 'API_TOKEN=second-secret-value-456\n');
    router.payload(p.post('Edit', { file_path: env }, {}, 'e1'));
    const [m] = outcomes(dir('ses_r1'));
    assert.deepStrictEqual([m.says, 'diff_ref' in m.detail], ['modified', false]);
    assert.match(m.detail.fingerprint, /^hmac-sha256:/);
    assert.match(m.detail.fingerprint_before, /^hmac-sha256:/);
    const all = [];
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : all.push(fs.readFileSync(path.join(d, e.name), 'utf8'))));
    walk(dir('ses_r1'));
    for (const text of all) for (const v of ['first-secret-value-123', 'second-secret-value-456']) assert.ok(!text.includes(v), 'a .env value reached the session folder');
  }),
);

it(
  'test 62, mark side: a file over the diff size limit is created with no_diff too_large and no fingerprint_before',
  withRouter(
    ({ router, project, dir }) => {
      const file = path.join(project, 'big.txt');
      const p = cc(project);
      router.payload(p.pre('Write', { file_path: file }, 'w1'));
      fs.writeFileSync(file, 'z'.repeat(200) + '\n');
      router.payload(p.post('Write', { file_path: file }, {}, 'w1'));
      const [m] = outcomes(dir('ses_r1'));
      assert.deepStrictEqual([m.says, m.detail.no_diff, 'fingerprint_before' in m.detail, m.detail.size], ['created', 'too_large', false, 201]);
    },
    { config: { diff_size_limit_bytes: 100 } },
  ),
);

it(
  'NF30: a changed text file whose diff comes back empty (no diff program) is a gap naming what was lost, never silence',
  withRouter(
    ({ router, project, dir }) => {
      const file = path.join(project, 'g.txt');
      const p = cc(project);
      router.payload(p.pre('Write', { file_path: file }, 'w1'));
      fs.writeFileSync(file, 'q\n');
      router.payload(p.post('Write', { file_path: file }, {}, 'w1'));
      const ms = outcomes(dir('ses_r1'));
      assert.deepStrictEqual(ms.map((m) => m.says), ['created', 'gap']);
      assert.deepStrictEqual([ms[1].source, ms[1].target], ['process', { kind: 'file', path: 'g.txt' }]);
      assert.ok(ms[1].detail.lost.includes('diff'), ms[1].detail.lost);
    },
    { diff: () => '' },
  ),
);

it(
  'test 28, LD124: a payload the adapter cannot translate goes to the quarantine log with its reason, nothing in the raw log',
  withRouter(({ router, project, dir }) => {
    router.payload(cc(project).start());
    const r = router.payload({ session_id: 'ses_r1', cwd: project, hook_event_name: 'Notification', message: 'hi' });
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(marks(dir('ses_r1')), []);
    const q = lines(path.join(dir('ses_r1'), 'quarantine.jsonl')).slice(1);
    assert.strictEqual(q.length, 1);
    assert.ok(q[0].received.includes('no translation for hook event Notification'), q[0].received);
  }),
);

it(
  'LD124, NF3: a payload naming no session, or one unsafe as a folder name, goes to the intake\'s error log, never only printed',
  withRouter(({ router, project, home }) => {
    assert.strictEqual(router.payload({ cwd: project, hook_event_name: 'Stop' }).ok, false);
    assert.strictEqual(router.payload({ session_id: '../x', cwd: project, hook_event_name: 'Stop' }).ok, false);
    const errs = lines(path.join(home, 'intake', 'errors.jsonl'));
    assert.strictEqual(errs.length, 2);
    assert.ok(errs[1].reason.includes('unsafe session id'), errs[1].reason);
    assert.ok(!fs.existsSync(path.join(home, 'x')), 'nothing was written outside the sessions folder');
  }),
);

it(
  'LD123: a session with no payload for releaseMs is released with a note and no more ticks; a later payload holds it again with its turns and pin',
  withRouter(
    ({ router, project, clock, dir, home }) => {
      const p = cc(project);
      assert.strictEqual(router.payload(p.prompt('go'), { channel: 'http', pid: 4242 }).ok, true);
      clock.advance(1500);
      router.poll();
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(home, 'intake', 'held.json'), 'utf8')), ['ses_r1']);
      clock.advance(1000);
      router.poll();
      const note = marks(dir('ses_r1')).find((m) => m.says === 'exited');
      assert.ok(note && note.detail.reason.startsWith('released'), JSON.stringify(marks(dir('ses_r1'))));
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(home, 'intake', 'held.json'), 'utf8')), []);
      const before = marks(dir('ses_r1')).length;
      clock.advance(5000);
      router.poll();
      assert.strictEqual(marks(dir('ses_r1')).length, before, 'no tick after the release');
      const foreign = router.payload(p.pre('Bash', { command: 'x' }, 'f1'), { channel: 'http', pid: 999 });
      assert.strictEqual(foreign.ok, false, 'the pin survives the release');
      router.payload(p.pre('Bash', { command: 'x' }, 'f2'), { channel: 'http', pid: 4242 });
      const last = marks(dir('ses_r1')).pop();
      assert.deepStrictEqual([last.says, last.turn], ['started', 't1'], 'the open turn continues');
      assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
    },
    { releaseMs: 2000 },
  ),
);

it(
  'test 84 at the router: after a crash, a new router resumes the sessions held: one gap for the downtime, and the turn count continues',
  withRouter(({ router, make, project, clock, dir }) => {
    const p = cc(project);
    router.payload(p.prompt('one'));
    router.payload(p.stop('done'));
    clock.advance(60000);
    const again = make();
    const r = again.resume();
    assert.deepStrictEqual(r.gaps.map((g) => g.id), ['ses_r1']);
    again.payload(p.prompt('two'));
    const ms = marks(dir('ses_r1'));
    assert.deepStrictEqual(ms.slice(-2).map((m) => [m.says, m.turn]), [['gap', null], ['prompted', 't2']]);
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'SessionEnd ends the session: no turn, and it is not ticked or resumed',
  withRouter(({ router, make, project, clock, dir }) => {
    const p = cc(project);
    router.payload(p.prompt('go'));
    router.payload(p.end());
    const end = marks(dir('ses_r1')).pop();
    assert.deepStrictEqual([end.says, end.turn, end.target.kind], ['ended', null, 'session']);
    clock.advance(5000);
    assert.strictEqual(router.poll(), 0);
    assert.deepStrictEqual(make().resume().gaps, []);
  }),
);

// SEC5 (LD415; the red team's A5): with `lawsLock` (ORUNMILA_LAWS_LOCK=1 on the intake; off by default) the session
// header's frozen.law_packs names the user's own law file, <home>/laws.json, beside canon and project, with its
// fingerprint (null when absent), so the record names every layer-5 law file in effect at session start; off, as before.
it(
  'SEC5 (LD415): with lawsLock the header names the user law file in frozen.law_packs, null when absent and its fingerprint when there; without it (the default) the header names canon and project alone, as before',
  withRouter(({ make, home, project, dir }) => {
    const c = cc(project);
    const packs = (r, sid) => {
      r.payload({ ...c.prompt('go'), session_id: sid }, { channel: 'command' });
      return raw(dir(sid))[0].frozen.law_packs;
    };
    assert.deepStrictEqual(Object.keys(packs(make(), 'ses_off')).sort(), ['canon', 'project'], 'off: canon and project, as before');
    assert.deepStrictEqual(Object.keys(packs(make({ lawsLock: true }), 'ses_on')).sort(), ['canon', 'project', 'user']);
    assert.strictEqual(packs(make({ lawsLock: true }), 'ses_on2').user, null, 'absent: null');
    fs.writeFileSync(path.join(home, 'laws.json'), '{"laws":[]}\n');
    assert.strictEqual(packs(make({ lawsLock: true }), 'ses_on3').user, 'sha256:' + require('crypto').createHash('sha256').update('{"laws":[]}\n').digest('hex'));
    for (const sid of ['ses_off', 'ses_on', 'ses_on2', 'ses_on3']) assert.strictEqual(verifySessionLog(dir(sid)).ok, true, sid);
  }),
);

// D12 (c), LD523, C8 at the router: a SessionEnd from the command sender while the session's pinned process runs is
// written, but ends nothing yet: after /clear or /resume the same agent process goes on, and anything running as the
// user can send that line. It takes effect when the pin is gone, or when the pinned process posts for another session;
// the session's own next prompt drops it. An ended session is seen here by its ticks stopping.
const ticksIn = (dir) => marks(dir).filter((m) => m.says === 'tick').length;
const sessionEnds = (dir) => marks(dir).filter((m) => m.says === 'ended' && m.target.kind === 'session').length;
const C8 = { tickMs: 1000, releaseMs: 3600000 };

it(
  'D12 C8 at the router (LD523): a SessionEnd from the command sender while the pinned process runs is written but held, so the session is still ticked; the pin is looked at once a second, and at the first look that finds it gone the session ends, and is ticked no more',
  withRouter(({ make, project, clock, dir }) => {
    const gone = new Set();
    const looks = [];
    const router = make({ ...C8, pinGone: (pid) => (looks.push(pid), gone.has(pid)) });
    const p = cc(project);
    assert.strictEqual(router.payload(p.prompt('go'), { channel: 'http', pid: 100 }).ok, true);
    assert.strictEqual(router.payload(p.end(), { channel: 'command' }).ok, true);
    assert.strictEqual(sessionEnds(dir('ses_r1')), 1, 'the end is in the record');
    const before = looks.length;
    clock.advance(1000);
    router.poll();
    assert.strictEqual(ticksIn(dir('ses_r1')), 1, 'held: still ticked while pid 100 runs');
    clock.advance(100);
    router.poll();
    assert.strictEqual(looks.length, before + 1, 'one look in the second, however often the intake polls');
    gone.add(100);
    clock.advance(900);
    router.poll();
    assert.strictEqual(looks.length, before + 2, 'the next look, a second after the last');
    clock.advance(5000);
    router.poll();
    assert.strictEqual(ticksIn(dir('ses_r1')), 1, 'ended at the look that found the pin gone: no tick after it');
    assert.strictEqual(looks.length, before + 2, 'an end that took effect is looked at no more');
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'D12 C8 at the router (LD523): a held end takes effect when its pinned process posts for another session (after /clear or /resume), and the other session is pinned to it',
  withRouter(({ make, project, clock, dir }) => {
    const router = make({ ...C8, pinGone: () => false });
    const a = cc(project, 'ses_a');
    const b = cc(project, 'ses_b');
    router.payload(a.prompt('go'), { channel: 'http', pid: 100 });
    router.payload(a.end(), { channel: 'command' });
    clock.advance(1000);
    router.poll();
    assert.strictEqual(ticksIn(dir('ses_a')), 1, 'held: a is still ticked while pid 100 runs');
    assert.strictEqual(router.payload(b.prompt('next'), { channel: 'http', pid: 100 }).ok, true);
    clock.advance(1000);
    router.poll();
    assert.deepStrictEqual([ticksIn(dir('ses_a')), ticksIn(dir('ses_b'))], [1, 1], 'a ended when pid 100 posted for b, so no tick after; b is ticked');
    assert.strictEqual(router.payload(b.pre('Bash', { command: 'x' }, 'c1'), { channel: 'http', pid: 200 }).ok, false, 'b is pinned to pid 100');
    for (const id of ['ses_a', 'ses_b']) assert.strictEqual(verifySessionLog(dir(id)).ok, true, id);
  }),
);

it(
  "D12 C8 at the router (LD523): a held end is dropped by the session's own next prompt, so the session goes on even after its pinned process is gone, and is never ended by it",
  withRouter(({ make, project, clock, dir }) => {
    const gone = new Set();
    const router = make({ ...C8, pinGone: (pid) => gone.has(pid) });
    const p = cc(project);
    router.payload(p.prompt('go'), { channel: 'http', pid: 100 });
    router.payload(p.end(), { channel: 'command' });
    assert.strictEqual(router.payload(p.prompt('still here'), { channel: 'http', pid: 100 }).ok, true);
    gone.add(100);
    clock.advance(1000);
    router.poll();
    clock.advance(1000);
    router.poll();
    assert.strictEqual(ticksIn(dir('ses_r1')), 2, 'not ended: ticked on');
    assert.strictEqual(verifySessionLog(dir('ses_r1')).ok, true);
  }),
);

it(
  'D12 C5 at the router (LD523): a flood of refused stops writes one tampered mark in each held session not ended and one error-log line in the minute; the first after the minute counts the refusals between',
  withRouter(({ make, project, clock, dir, home }) => {
    const { compile, closed } = require('../src/verify/schema');
    const markSchema = compile(closed(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8'))));
    const router = make({ tickMs: 3600000, releaseMs: 7200000 });
    for (const id of ['ses_a', 'ses_b', 'ses_e']) router.payload(cc(project, id).prompt('go'), { channel: 'command' });
    router.payload(cc(project, 'ses_e').end(), { channel: 'command' }); // no pin: it ends at once
    const refusedIn = (id) => marks(dir(id)).filter((m) => m.says === 'tampered');
    const errs = () => lines(path.join(home, 'intake', 'errors.jsonl'));
    for (let i = 0; i < 1000; i++) router.refusedStop('no_token');
    for (const id of ['ses_a', 'ses_b']) {
      const ms = refusedIn(id);
      assert.deepStrictEqual(ms.map((m) => [m.source, m.target, m.detail]), [['process', { kind: 'process', name: 'intake' }, { what: 'intake_stop', asked: 'socket', refused: 'no_token' }]], id);
      assert.deepStrictEqual(markSchema(ms[0]), [], `${id}: a valid mark naming only fields the spec declares`);
    }
    assert.deepStrictEqual(refusedIn('ses_e'), [], 'an ended session gets none');
    assert.deepStrictEqual(errs().map((e) => e.reason), ['a stop of the intake was asked over its socket without a stop token, and refused: the intake runs on']);
    clock.advance(59999);
    router.refusedStop('bad_token');
    assert.deepStrictEqual([refusedIn('ses_a').length, errs().length], [1, 1], 'still inside the minute: counted, not written');
    clock.advance(1);
    router.refusedStop('bad_token');
    for (const id of ['ses_a', 'ses_b']) {
      const m = refusedIn(id)[1];
      assert.deepStrictEqual(m.detail, { what: 'intake_stop', asked: 'socket', refused: 'bad_token', reason: "1000 more stop requests without this run's token were refused since the last such mark" }, id);
      assert.deepStrictEqual(markSchema(m), [], id);
    }
    assert.strictEqual(errs()[1].reason, "a stop of the intake was asked over its socket without this run's stop token, and refused: the intake runs on (1000 more refused since the last such line)");
    for (const id of ['ses_a', 'ses_b', 'ses_e']) assert.strictEqual(verifySessionLog(dir(id)).ok, true, id);
  }),
);

// Step 1.7 of the 2026-12-16 plan (backlog item 2, T14): under Claude Code's sandbox its HTTP hooks are dropped with
// nothing said, while the command sender's SessionStart and SessionEnd arrive, so a session's record held no prompt and
// read as an empty session. At its end, with no prompt recorded, the transcript is read: the agent's replies since the
// record began mean its prompts never arrived, and a gap says so.
const reply = (timestamp, id) => ({ type: 'assistant', timestamp, message: { id, role: 'assistant', content: [{ type: 'text', text: 'ok' }] } });
const START = '2026-11-22T09:00:00.000Z'; // fakeClock's first wall time: the record's start

it(
  "item 2 at the router: a session that ends with no prompt recorded, while Claude Code's transcript holds the agent's replies since its record began, gets one gap at its end naming them; none, no transcript or a prompt recorded (in this run or before a restart): no gap; a transcript over the cap: a gap saying so",
  withRouter(
    ({ router, make, project, dir }) => {
      const { compile, closed } = require('../src/verify/schema');
      const markSchema = compile(closed(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8'))));
      const at = (s) => `2026-11-22T09:00:${s}.000Z`;
      const tr = path.join(path.dirname(project), 'replied.jsonl');
      // A reply before the record began, one reply streamed as two lines, another, and a sub-agent's: two counted.
      transcriptAt(tr, [usr('go'), reply('2026-11-22T08:59:59.000Z', 'm0'), reply(at('01'), 'm1'), reply(at('02'), 'm1'), reply(at('03'), 'm2'), { ...reply(at('04'), 'm3'), isSidechain: true }]);
      const quiet = path.join(path.dirname(project), 'quiet.jsonl');
      transcriptAt(quiet, [usr('go'), reply('2026-11-22T08:59:00.000Z', 'm0'), { type: 'system', timestamp: at('05') }]);
      const big = path.join(path.dirname(project), 'big.jsonl');
      transcriptAt(big, [reply(at('01'), 'x'.repeat(3000))]);
      const send = (r, sid, x, tp) => assert.strictEqual(r.payload({ ...x, session_id: sid, transcript_path: tp }, { channel: 'command' }).ok, true, `${sid} ${x.hook_event_name}`);
      const gaps = (sid) => marks(dir(sid)).filter((m) => m.says === 'gap');
      const p = cc(project);
      // The sandbox's case: start and end by the command sender, nothing between.
      send(router, 'ses_silent', p.start(), tr);
      send(router, 'ses_silent', p.end(), tr);
      const ms = marks(dir('ses_silent'));
      assert.deepStrictEqual(ms.map((m) => [m.says, m.target && m.target.kind]), [['ended', 'session'], ['gap', null]]);
      const g = ms[1];
      assert.deepStrictEqual([g.source, g.turn, g.target], ['process', null, null]);
      assert.strictEqual(
        g.detail.lost,
        "the session's prompts: none reached the intake while it held this session, yet Claude Code's transcript holds 2 replies from the agent since this record began, so its prompts, tool calls and turn ends were lost on the way (the intake was not running for them, or Claude Code dropped its HTTP hooks with nothing said: under its sandbox, behind a proxy, or outside allowedHttpHookUrls; orunmila status names the settings it can read)",
      );
      assert.deepStrictEqual(markSchema(g), [], 'a valid mark naming only fields the spec declares');
      // Once: a second end names nothing more.
      send(router, 'ses_silent', p.end(), tr);
      assert.strictEqual(gaps('ses_silent').length, 1);
      // One reply: said in the singular.
      const one = path.join(path.dirname(project), 'one.jsonl');
      transcriptAt(one, [reply(at('09'), 'm9')]);
      send(router, 'ses_one', p.start(), one);
      send(router, 'ses_one', p.end(), one);
      assert.ok(gaps('ses_one')[0].detail.lost.includes('holds 1 reply from the agent since'), gaps('ses_one')[0].detail.lost);
      // No reply since the record began, no transcript, or a prompt recorded: a session closed with no prompt, or one
      // whose prompts arrived; no gap.
      for (const [sid, tp] of [['ses_quiet', quiet], ['ses_none', path.join(path.dirname(project), 'none.jsonl')]]) {
        send(router, sid, p.start(), tp);
        send(router, sid, p.end(), tp);
        assert.deepStrictEqual(gaps(sid), [], sid);
      }
      send(router, 'ses_asked', p.start(), tr);
      send(router, 'ses_asked', p.prompt('go'), tr);
      send(router, 'ses_asked', p.end(), tr);
      assert.deepStrictEqual(gaps('ses_asked'), []);
      // A prompt recorded before a restart counts: the log is read again when the session is reopened.
      send(router, 'ses_before', p.prompt('go'), tr);
      send(make(), 'ses_before', p.end(), tr);
      assert.deepStrictEqual(gaps('ses_before'), [], 'reopened with its prompt');
      // Over the cap: not read, and said.
      send(router, 'ses_big', p.start(), big);
      send(router, 'ses_big', p.end(), big);
      assert.strictEqual(
        gaps('ses_big')[0].detail.lost,
        "the session's prompts: none reached the intake while it held this session, and Claude Code's transcript is over 2000 bytes, so it was not read to count the agent's replies",
      );
      for (const sid of ['ses_silent', 'ses_one', 'ses_quiet', 'ses_none', 'ses_asked', 'ses_before', 'ses_big']) assert.strictEqual(verifySessionLog(dir(sid)).ok, true, sid);
      assert.ok(fs.statSync(tr).size < 2000, 'the replied transcript is under the cap');
      assert.strictEqual(START, raw(dir('ses_silent'))[0].observed_at, "the record's start, which the count runs from");
    },
    { transcriptMaxBytes: 2000 },
  ),
);

runAll('intake-router');
