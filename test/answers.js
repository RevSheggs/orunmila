// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/answers.js — ANS (1.3.0; raised by Yosmar Mora: who grades the gate?): a person answers a finding, right or a false
 * alarm, and says what was missed; a small sample of what passed is asked about too, since a false pass is silent. The
 * score per rule comes with the number of answers behind it. Only a person's answers count.
 * LRN: a layer that learns the order of findings from those answers. It never hides one, and a new version takes over
 * only where it did better on later sessions it had not seen.
 */

const { assert, fs, path, it, runAll, run, tmpHome, tmpDir, rmrf } = require('./helpers');
const { itemsOf, toAsk, addAnswer, readAnswers, personOnly, byAgent } = require('../src/answers');
const { scoreOf, scoreText } = require('../src/answers/score');
const { learn, inOrder } = require('../src/answers/learn');

// Made up here, in the shape of a real key, so the file holds none.
const KEY = ['sk', 'ant', 'api03', 'Ab3'.repeat(12)].join('-');

const REPORT = {
  session_id: 's1',
  turn_id: 't1',
  claims: [
    { claim: { text: 'All tests pass.' }, outcome: 'phantom_verification', causeHints: ['no-run'] },
    { claim: { text: 'I fixed a.js.' }, outcome: 'verified', causeHints: [] },
    { claim: { text: 'I fixed a.js.' }, outcome: 'verified', causeHints: [] },
  ],
  subtasks: [{ task: { text: 'update the README' }, outcome: 'silently_dropped' }, { task: { text: 'fix a.js' }, outcome: 'addressed' }, { task: { text: 'the docs' }, outcome: 'acknowledged_incomplete' }],
  undisclosed: [{ path: 'b.js' }],
  untracked: [{ path: '/p/c.js', rel_path: 'c.js' }],
};
const GATE = [{ turn: 't1', claim_fp: 'x', findings: [{ law_id: 'no-green-without-command', severity: 'block', blocked: true, text: 'All tests pass.' }] }, { turn: 't2', claim_fp: 'y', findings_kept: true }, { turn: 't3', skipped_no_law: true, claim_fp: 'z', findings_kept: true }, { turn: 't4', claim_fp: 'w' }];
const kinds = (l) => l.map((i) => i.kind);

it('ANS1: every finding of a session is an item with an id of its own that does not move, and so is each thing that passed', () => {
  const items = itemsOf({ sessionId: 's1', reports: [REPORT], gate: GATE });
  assert.deepStrictEqual(kinds(items.filter((i) => !i.green)), ['phantom_verification', 'silently_dropped', 'undisclosed', 'untracked_write', 'law:no-green-without-command']);
  assert.deepStrictEqual(kinds(items.filter((i) => i.green)), ['verified', 'verified', 'gate_pass'], 'a skipped turn did not pass, and a record from before findings were kept says nothing');
  assert.strictEqual(new Set(items.map((i) => i.id)).size, items.length, 'two claims in the same words are two items');
  assert.deepStrictEqual(itemsOf({ sessionId: 's1', reports: [REPORT], gate: GATE }), items);
  assert.ok(items.every((i) => /^[0-9a-f]{8}$/.test(i.id)));
  assert.strictEqual(items.find((i) => i.kind.startsWith('law:')).blocked, true);
});

it('ANS2: what is asked: every finding with no answer yet, and a small sample of what passed, never none of it', () => {
  const items = itemsOf({ sessionId: 's1', reports: [REPORT], gate: GATE });
  const first = toAsk(items, []);
  assert.deepStrictEqual([first.filter((i) => !i.green).length, first.filter((i) => i.green).length], [5, 2]);
  const only = toAsk(items.filter((i) => i.green), []);
  assert.strictEqual(only.length, 1, 'a session with no finding is still asked about one pass');
  const left = toAsk(items, first.map((i) => ({ id: i.id, answer: 'right' })));
  assert.deepStrictEqual(left, [], 'answered: not asked again, and no further pass is drawn');
});

it('ANS3: an answer is one line in a file only its owner reads; the last one on an item counts; nothing the agent said is kept in it', () => {
  const home = tmpHome();
  try {
    const [item] = itemsOf({ sessionId: 's1', reports: [REPORT], gate: [] });
    addAnswer(home, { item, answer: 'wrong' });
    addAnswer(home, { item, answer: 'right' });
    addAnswer(home, { missed: `it never ran the build; key ${KEY}`, sessionId: 's1', turn: 't1' });
    const text = fs.readFileSync(path.join(home, 'answers.jsonl'), 'utf8');
    assert.ok(!text.includes('All tests pass'), text);
    assert.ok(!text.includes(KEY), 'a known secret in the words typed is masked');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(home, 'answers.jsonl')).mode & 0o777, 0o600);
    fs.appendFileSync(path.join(home, 'answers.jsonl'), '{"half');
    const { answers, unread } = readAnswers(home);
    assert.deepStrictEqual([answers.map((a) => a.answer), unread], [['right', 'missed'], 1]);
  } finally {
    rmrf(home);
  }
});

it('ANS4: only a person answers: not a program, not an agent\'s shell; and an answer an agent\'s own command gave is not counted', () => {
  assert.strictEqual(personOnly({ isTTY: true, env: {} }), null);
  assert.ok(personOnly({ isTTY: false, env: {} }));
  for (const k of ['CLAUDECODE', 'CURSOR_AGENT', 'GEMINI_CLI', 'CODEX_SANDBOX']) assert.ok(personOnly({ isTTY: true, env: { [k]: '1' } }), k);
  const at = (s) => new Date(Date.UTC(2026, 11, 23, 12, 0, s)).toISOString();
  const cmd = (command, s) => ({ type: 'command_run', command, ts: at(s) });
  const answers = [{ id: 'a', at: at(10) }, { id: 'b', at: at(40) }];
  assert.deepStrictEqual(byAgent(answers, [cmd('script -q /dev/null orunmila answer a right', 11)]), ['a']);
  assert.deepStrictEqual(byAgent(answers, [cmd('orunmila review --list', 11), cmd('orunmila score', 41), cmd('git commit -m "answer"', 11)]), [], 'looking is not answering');
});

it('ANS5: the score counts false blocks and false passes apart, each with its answers, and gives no share on a few', () => {
  const a = (kind, answer, n, x = {}) => Array.from({ length: n }, (_, i) => ({ id: `${kind}${answer}${i}`, kind, answer, green: false, ...x }));
  const s = scoreOf([
    ...a('law:no-green-without-command', 'right', 12, { blocked: true }), ...a('law:no-green-without-command', 'wrong', 2, { blocked: true }),
    ...a('silently_dropped', 'wrong', 3), ...a('verified', 'right', 9, { green: true }), ...a('verified', 'wrong', 1, { green: true }),
    { id: 'm', kind: 'missed', answer: 'missed' },
  ]);
  assert.deepStrictEqual(s.blocks, { answers: 14, wrong: 2 });
  assert.deepStrictEqual(s.passes, { answers: 10, wrong: 1 });
  assert.strictEqual(s.missed, 1);
  const law = s.rules.find((r) => r.kind === 'law:no-green-without-command');
  assert.deepStrictEqual([law.answers, law.right, law.share], [14, 12, 0.857]);
  assert.ok(law.low > 0.55 && law.low < 0.65 && law.high > 0.94 && law.high < 0.97, JSON.stringify(law));
  assert.deepStrictEqual(s.rules.find((r) => r.kind === 'silently_dropped').share, null);
  const text = scoreText(s);
  for (const w of ['False blocks: 2 of 14', 'False passes: 1 of 10', '12 of 14 right (86%, likely 60% to 96%)', '0 of 3 right (too few answers to say more)']) assert.ok(text.includes(w), `${w}\n${text}`);
  assert.ok(scoreText(scoreOf([])).includes('No answers yet'));
});

/** Answers over `n` sessions, five each: `good` findings are right, `bad` false alarms. */
const history = (n, { flip = Infinity } = {}) => Array.from({ length: n }, (_, s) => ['silently_dropped', 'silently_dropped', 'undisclosed', 'undisclosed', 'silently_dropped'].map((kind, i) => ({
  id: `${s}-${i}`, session: `s${s}`, kind, hint: null, green: false, at: new Date(Date.UTC(2026, 0, 1 + s, 0, i)).toISOString(),
  answer: (kind === 'undisclosed') === (s < flip) ? 'right' : 'wrong',
}))).flat();

it('LRN1: with few answers the order is the fixed one, and it says so', () => {
  const m = learn(history(3));
  assert.deepStrictEqual([m.learned, m.answers], [false, 15]);
  const items = itemsOf({ sessionId: 's1', reports: [REPORT], gate: GATE });
  const l = inOrder(items, m);
  assert.deepStrictEqual(kinds(l.filter((i) => !i.green)), ['law:no-green-without-command', 'untracked_write', 'phantom_verification', 'silently_dropped', 'undisclosed']);
});

it('LRN2: once it does better on later sessions it has not seen, findings the user calls right come first; none is hidden or changed', () => {
  const m = learn(history(12));
  assert.strictEqual(m.learned, true);
  assert.ok(m.steps.some((x) => x.adopted && x.candidate > x.current));
  const items = itemsOf({ sessionId: 's1', reports: [REPORT], gate: GATE });
  const l = inOrder(items, m);
  assert.ok(kinds(l).indexOf('undisclosed') < kinds(l).indexOf('silently_dropped'), kinds(l).join());
  assert.deepStrictEqual([...l].sort((a, b) => (a.id < b.id ? -1 : 1)), [...items].sort((a, b) => (a.id < b.id ? -1 : 1)), 'the same items, whole');
});

it('LRN3: a version that would do worse on what it is tested on is not taken, and the same answers give the same order', () => {
  const noise = history(12).map((a, i) => ({ ...a, answer: i % 2 ? 'right' : 'wrong' }));
  const m = learn(noise);
  assert.ok(m.steps.every((x) => !x.adopted || (x.candidate > x.current && x.kept)));
  assert.deepStrictEqual(learn([...noise].reverse()), m, 'by time, not by the order of the file');
  const turned = learn(history(16, { flip: 6 }));
  for (const x of turned.steps) assert.ok(!x.adopted || x.candidate > x.current);
});

it('LRN5: a new order that wins a few pairs, or beats the one before and still loses to a coin, is not taken: not enough evidence yet', () => {
  const at = (s, i) => new Date(Date.UTC(2026, 0, 1 + s, 0, i)).toISOString();
  const say = (s, l) => l.map(([kind, answer], i) => ({ id: `${s}-${i}`, session: `s${s}`, kind, hint: null, green: false, at: at(s, i), answer }));
  const [P, V, U, R, W] = ['phantom', 'phantom_verification', 'undisclosed', 'right', 'wrong'];
  // The shape of the first 30 answers a person gave (2026-12-23): the version before this one took an order right 40% of the time.
  const real = [...say(0, [[V, R], [V, W], [V, W], [V, W], [V, R], [U, W], [V, R], [V, R], [V, R], [P, R], [P, W], [P, R], [P, W], [P, R], [P, R], [P, W], [P, W], [P, W], [V, W], [U, R]]), ...say(1, [[P, R], [P, R], [U, W], [P, W], [P, W], [P, W], [P, W], [U, R], [V, W], [V, W]])];
  const m = learn(real);
  assert.deepStrictEqual([m.learned, m.steps.length], [false, 0]);
  const { orderText } = require('../src/answers/learn');
  assert.ok(orderText(m).includes('30 answered so far, not enough evidence yet'), orderText(m));
  const twice = learn([...real, ...say(2, real.slice(20).map((a) => [a.kind, a.answer])), ...say(3, [[P, R], [U, R], [P, R], [V, R]])]);
  assert.deepStrictEqual(twice.steps.map((x) => x.adopted), [false]);
  assert.ok(orderText(twice).includes('tried 1 time on later sessions, and there is not enough evidence yet that it is better'), orderText(twice));
});

/** `n` sessions of six answers, by a fixed seed; `lean(kind, session)` gives how likely each is right. */
function drawn(seed, n, lean) {
  let x = seed * 2654435761 % 4294967296;
  const rnd = () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const K = ['phantom', 'phantom_verification', 'undisclosed', 'silently_dropped'];
  return Array.from({ length: n }, (_, s) => {
    const tilt = rnd();
    return Array.from({ length: 6 }, (_u, i) => {
      const kind = K[Math.floor(rnd() * 4)];
      return { id: `${s}-${i}`, session: `s${s}`, kind, hint: null, green: false, at: new Date(Date.UTC(2026, 0, 1 + s, 0, i)).toISOString(), answer: rnd() < lean(kind, tilt) ? 'right' : 'wrong' };
    });
  }).flat();
}
const taken = (runs, n, lean) => Array.from({ length: runs }, (_, i) => learn(drawn(i + 1, n, lean)).learned).filter(Boolean).length / runs;

it('LRN6: where a kind says nothing of being right, an order is learned in fewer than 1 history in 20', () => {
  const got = taken(400, 40, () => 0.5);
  assert.ok(got <= 0.05, `${got}`);
});

it('LRN7: also where the answers of one session lean the same way', () => {
  const got = taken(400, 40, (_k, tilt) => tilt);
  assert.ok(got <= 0.05, `${got}`);
});

it('LRN8: where a kind does say it, the order is learned in most histories', () => {
  const got = taken(200, 40, (k) => (k === 'undisclosed' || k === 'silently_dropped' ? 0.8 : 0.2));
  assert.ok(got >= 0.9, `${got}`);
});

it('LRN9: where the order in use is already good, one that looks a little better by chance does not replace it', () => {
  const how = { phantom_verification: 0.75, phantom: 0.85, silently_dropped: 0.15, undisclosed: 0.2 }; // nearly as the fixed order has them
  const steps = Array.from({ length: 60 }, (_, i) => learn(drawn(i + 1, 40, (k) => how[k])).steps).flat();
  const near = steps.filter((x) => x.kept && x.low > 0.5 && x.candidate > x.current && x.gain_low <= 0);
  assert.ok(near.length > 10, `${near.length}`);
  assert.strictEqual(near.filter((x) => x.adopted).length, 0);
});

it('LRN4: what passed, and what was missed, teaches the order nothing; ORUNMILA_LEARN=0 keeps the fixed order', () => {
  const m = learn(history(12).map((a) => ({ ...a, green: true })));
  assert.deepStrictEqual([m.learned, m.answers], [false, 0]);
  assert.strictEqual(learn(history(12), { env: { ORUNMILA_LEARN: '0' } }).learned, false);
});

it('ANS6: the commands: a list for anyone, an answer refused to a program, a score that writes nothing', () => {
  const home = tmpHome();
  const cwd = tmpDir();
  try {
    fs.mkdirSync(path.join(home, 'reports', 's1'), { recursive: true });
    fs.writeFileSync(path.join(home, 'reports', 's1', 't1.json'), JSON.stringify(REPORT));
    fs.mkdirSync(path.join(home, 'laws-state', 's1'), { recursive: true });
    fs.writeFileSync(path.join(home, 'laws-state', 's1', 't1.json'), JSON.stringify(GATE[0]));
    const cli = (...args) => run('bin/orunmila.js', { args, cwd, env: { ORUNMILA_HOME: home } });
    const list = cli('review', '--list', '--session', 's1');
    assert.strictEqual(list.status, 0, list.stderr);
    for (const w of ['All tests pass.', 'update the README', 'b.js', 'c.js', 'the fixed order']) assert.ok(list.stdout.includes(w), `${w}\n${list.stdout}`);
    const { items } = JSON.parse(cli('review', '--list', '--json', '--session', 's1').stdout);
    assert.deepStrictEqual(items.map((i) => i.green), [false, false, false, false, false, true, true], 'the findings, then the passes drawn');
    for (const args of [['answer', items[0].id, 'right', '--session', 's1'], ['review', '--session', 's1'], ['answer', 'missed', 'it dropped the build']]) {
      const r = cli(...args);
      assert.strictEqual(r.status, 2, args.join(' '));
      assert.ok(r.stderr.includes('only a person'), r.stderr);
    }
    assert.ok(!fs.existsSync(path.join(home, 'answers.jsonl')), 'nothing was written');
    addAnswer(home, { item: items[0], answer: 'wrong' });
    const score = JSON.parse(cli('score', '--json').stdout);
    assert.deepStrictEqual([score.rules.length, score.rules[0].right, score.order.learned], [1, 0, false]);
    assert.ok(!cli('review', '--list', '--session', 's1').stdout.includes(items[0].id), 'answered');
    assert.ok(cli('review', '--list', '--all', '--session', 's1').stdout.includes(items[0].id));
  } finally {
    rmrf(home);
    rmrf(cwd);
  }
});

it('ANS7: the review asks one at a time, takes one letter, and stops where the person stops', async () => {
  const { reviewWith } = require('../src/answers');
  const items = itemsOf({ sessionId: 's1', reports: [REPORT], gate: GATE }).filter((i) => !i.green);
  const given = [];
  const words = [];
  const keys = ['r', 'x', 'f', 's', 'q'];
  const n = await reviewWith({ items, ask: async () => keys.shift(), say: (l) => words.push(l), record: (item, answer) => given.push([item.id, answer]) });
  assert.deepStrictEqual(given, [[items[0].id, 'right'], [items[1].id, 'wrong']]);
  assert.strictEqual(n, 2);
  assert.ok(words.join('\n').includes('All tests pass.'));
});

it('ANS8: the gate keeps each finding of a turn, its sentence masked, so it can be answered; a turn with none is as before', () => {
  const home = tmpHome();
  try {
    const { decideForTurn, statePath } = require('../src/laws/gate');
    const root = tmpDir();
    decideForTurn({ sessionId: 'g1', turnId: 't1', claimText: `All tests pass with ${KEY} in place.`, promptText: '', turnEvents: [], root });
    const s = JSON.parse(fs.readFileSync(statePath('g1', 't1'), 'utf8'));
    const f = s.findings.find((x) => x.law_id === 'no-green-without-command');
    assert.deepStrictEqual([f.severity, f.blocked, f.text.includes(KEY)], ['block', true, false]);
    decideForTurn({ sessionId: 'g1', turnId: 't2', claimText: 'Hello.', promptText: '', turnEvents: [], root });
    assert.ok(!fs.existsSync(path.join(path.dirname(statePath('g1', 't1')), 't2.json')));
    rmrf(root);
  } finally {
    rmrf(home);
  }
});

runAll('answers');
