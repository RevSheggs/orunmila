// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/dye-rows.js: Protocol 1.3.0, step 2.5 (the dye), part three: the programs in a session's record and its report.
 * Written before the code (23 Dec 2026) and seen red first. The listings are made up, so it runs the same on every
 * system; test/programs.js reads the real ones.
 *
 *   DR1  a command leaves a program running: its row is in the session's log, in the record's format; without the switch, none
 *   DR2  the rows are no event: the same records are sealed with them and without, and no gap or verdict comes of them
 *   DR3  the report names what was left running, by the command that began it, with its port, and whether it had ended
 *   DR4  a program called like one of Orunmila's own (intake, closeout, sentinel) is only ever a name in a list
 *   DR5  after a restart, the record's own rows say what was left running, and its end is told
 *   DR6  a listing that never worked is said in the report, and is no gap
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { createRouter } = require('../src/opon/intake/router');
const { createOpon } = require('../src/opon/settle/engine');
const { checkLog } = require('../src/verify/session');
const { nowMono } = require('../src/opon/intake/mono');
const { buildReport, renderText } = require('../src/babalawo/report');
const { isProgramsRow, programsOf, programsWords } = require('../src/opon/watch/programs-read');
const { compile, closed } = require('../src/verify/schema');
const SRC = path.join(__dirname, '..', 'src');
const validateMark = compile(closed(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'spec', 'mark.schema.json'), 'utf8'))));
const AGENT = 10;
const p = (pid, ppid, name, group = pid) => ({ pid, ppid, group, start: 's' + pid, name });
const BASE = [p(1, 0, 'init'), p(AGENT, 1, 'claude')];

function setup(over = {}) {
  const base = fs.realpathSync.native(tmpDir());
  const root = path.join(base, 'project');
  fs.mkdirSync(root);
  const home = path.join(base, 'home');
  const t = { base, root, home, ms: 0, rows: BASE, why: null, ports: new Map(), n: 0 };
  const at = nowMono();
  t.opts = {
    home, outsideHome: path.join(base, 'userhome'), checkSender: () => true, codeRoot: SRC, orunmilaVersion: '0.0.0-test', installKey: Buffer.alloc(32, 3), hookSettingsFor: () => [], dye: true,
    clock: () => ({ mono: String(BigInt(at) + BigInt(t.ms) * 1000000n + BigInt(++t.n)), wall: new Date(1700000000000 + t.ms).toISOString() }),
    dyeRead: { endings: (pids, onEnd) => { t.onEnd = onEnd; return { stop: () => {} }; }, nowMs: () => t.ms, ordered: false, list: async () => (t.why ? { rows: null, why: t.why } : { rows: t.rows, why: null }), details: async (pids) => new Map(pids.map((x) => [x, { folder: root, ports: t.ports.get(x) || [] }])) },
    ...over,
  };
  t.router = createRouter(t.opts);
  t.log = () => checkLog(path.join(home, 'sessions', 's1'), 'raw').records.map((r) => r.rec);
  t.marks = () => t.log().slice(1);
  t.programs = () => t.marks().filter(isProgramsRow);
  t.send = (b) => t.router.payload({ session_id: 's1', transcript_path: path.join(base, 'none.jsonl'), cwd: root, ...b }, { channel: 'http', pid: AGENT });
  t.poll = async (ms) => {
    t.ms = ms;
    t.router.poll();
    await t.router.dyeSettled();
  };
  t.done = () => {
    t.router.stop('test');
    rmrf(base);
  };
  return t;
}
const cmd = (text, id) => ({ tool_name: 'Bash', tool_input: { command: text }, tool_use_id: id });
/** A turn whose one command leaves a server running, seen at two looks after it. */
async function leave(t, name = 'node') {
  t.send({ hook_event_name: 'UserPromptSubmit', prompt: 'go' });
  await t.router.dyeSettled();
  t.ms = 6000;
  t.send({ hook_event_name: 'PreToolUse', ...cmd('npm start &', 'c1') });
  await t.router.dyeSettled();
  t.rows = [...BASE, p(31, 1, name, 30), p(30, AGENT, 'zsh')];
  await t.poll(7500);
  t.rows = [...BASE, p(31, 1, name, 30)];
  t.ports.set(31, [3000]);
  t.send({ hook_event_name: 'PostToolUse', ...cmd('npm start &', 'c1'), tool_response: { stdout: '', stderr: '', interrupted: false } });
  await t.poll(13000);
  await t.poll(20000);
}

it('DR1: what a command left running is in the session\'s log, in the format; with the switch off, nothing', async () => {
  const t = setup();
  try {
    await leave(t);
    const rows = t.programs();
    assert.deepStrictEqual(rows.map((m) => [m.source, m.says, m.turn, m.cause_hint, m.detail]), [['process', 'started', null, null, { programs: [{ name: 'node', pid: 31, parent: 1, folder: t.root.split(path.sep).join('/'), ports: [3000], calls: ['c1'] }] }]]);
    for (const m of rows) assert.deepStrictEqual(validateMark(m), []);
  } finally {
    t.done();
  }
  const off = setup({ dye: false });
  try {
    await leave(off);
    assert.deepStrictEqual(off.programs(), []);
  } finally {
    off.done();
  }
});

it('DR2: the rows are no event of the session: the same records with them and without', async () => {
  const t = setup();
  try {
    await leave(t);
    t.send({ hook_event_name: 'Stop', last_assistant_message: 'done' });
    t.rows = BASE;
    await t.poll(27000);
    assert.deepStrictEqual(t.programs().map((m) => m.says), ['started', 'exited']);
    const [header, ...marks] = t.log();
    const seal = (list) => {
      const o = createOpon({ sessionId: 's1', config: header.config, root: header.project_root });
      return [...list.flatMap((m) => o.push(m)), ...o.end()].map((g) => [g.target, g.action, g.mark_seqs, g.attribution]);
    };
    assert.deepStrictEqual(seal(marks), seal(marks.filter((m) => !isProgramsRow(m))));
    assert.ok(!marks.some((m) => m.says === 'gap'));
  } finally {
    t.done();
  }
});

it('DR3: the report names what was left running, by its command, with its port and whether it ended', async () => {
  const t = setup();
  try {
    await leave(t);
    const say = () => {
      const [header, ...marks] = t.log();
      const rep = buildReport({ header, marks, odus: [], verdicts: [] });
      assert.ok(renderText(rep).includes(rep.programs.sentence));
      return rep.programs.sentence;
    };
    assert.strictEqual(say(), `The agent left 1 program running after the command that began it: node (process 31) in ${t.root.split(path.sep).join('/')}, begun while \`npm start &\` ran, listening on port 3000, not seen to end.`);
    t.rows = BASE;
    t.onEnd(31, { code: 7 });
    await t.poll(27000);
    for (const m of t.programs()) assert.deepStrictEqual(validateMark(m), []);
    assert.ok(say().endsWith('listening on port 3000, since ended with code 7.'), say());
    const words = (ended) => programsWords(programsOf([{ source: 'process', says: 'started', target: { kind: 'process', name: 'programs' }, detail: { programs: [{ name: 'n', pid: 1 }] } }, { source: 'process', says: 'exited', target: { kind: 'process', name: 'programs' }, detail: { programs: [{ name: 'n', pid: 1, ...(ended ? { ended } : {}) }] } }]), () => null).replace(/^.*?\(process 1\), /, '');
    assert.deepStrictEqual([null, { code: 0 }, { signal: 'SIGTERM' }].map(words), ['since ended (how is not known).', 'since ended normally (code 0).', 'since stopped by a signal (SIGTERM), sent by whom is not known.']);
  } finally {
    t.done();
  }
  assert.strictEqual(buildReport({ header: null, marks: [], odus: [], verdicts: [] }).programs, null);
});

it("DR4: a program with the name of one of Orunmila's own is only a name in a list", async () => {
  for (const name of ['intake', 'closeout', 'sentinel']) {
    const t = setup();
    try {
      await leave(t, name);
      t.rows = BASE;
      await t.poll(27000);
      const [m] = t.programs();
      assert.deepStrictEqual([m.target, m.detail.programs[0].name], [{ kind: 'process', name: 'programs' }, name]);
      assert.ok(!t.marks().some((x) => x.target && x.target.kind === 'process' && x.target.name === name));
    } finally {
      t.done();
    }
  }
});

it('DR5: after a restart the record says what was left running, and its end is told', async () => {
  const t = setup();
  try {
    await leave(t);
    t.router.stop('test');
    t.router = createRouter(t.opts);
    t.router.resume();
    await t.poll(40000);
    assert.deepStrictEqual(t.programs().map((m) => m.says), ['started']); // still there: nothing new
    t.rows = BASE;
    await t.poll(50000);
    assert.deepStrictEqual(t.programs().map((m) => [m.says, m.detail.programs.map((x) => x.pid)]), [['started', [31]], ['exited', [31]]]);
  } finally {
    t.done();
  }
});

it('DR6: a listing that never worked is said, and is no gap', async () => {
  const t = setup();
  try {
    t.why = 'timed_out';
    await leave(t);
    assert.deepStrictEqual(t.programs().map((m) => [m.says, m.detail]), [['tick', { programs: [], unread: 'timed_out' }]]);
    for (const m of t.programs()) assert.deepStrictEqual(validateMark(m), []);
    const [header, ...marks] = t.log();
    assert.ok(!marks.some((m) => m.says === 'gap'));
    assert.strictEqual(buildReport({ header, marks, odus: [], verdicts: [] }).programs.sentence, 'The programs the agent started could not all be listed (the listing timed out), so one it left running may not be named.');
    assert.deepStrictEqual(programsOf(marks).unread, 'timed_out');
  } finally {
    t.done();
  }
});

runAll('dye-rows');
