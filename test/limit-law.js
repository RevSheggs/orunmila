// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/limit-law.js: the canon law no-limit-without-basis, and the gate reading what the agent says between its tool
 * calls (O, 23 Dec: "add statements like this to what orunmila looks out for and asks for confirmation, I caught this
 * because i was watching, what if I wasnt?"). The sentence was the agent's own, said mid-turn, untested, and wrong.
 *   LM1 the law is in the canon, a warning          LM5 a turn's words between its tool calls are read too
 *   LM2 that sentence is called back                LM6 each is told once; the closing message is not read twice
 *   LM3 a basis, or "not checked", is enough        LM7 no transcript, or one that is no file: the gate goes on
 *   LM4 plain speech is left alone                  LM8 a green claim said mid-turn is not judged by this path
 *   LM9 the transcript never blocks                 LM10 where each read starts and ends
 */

const { assert, fs, path, tmpDir, rmrf, it, runAll } = require('./helpers');
const { loadLaws, activeLaws } = require('../src/laws/load');
const { evaluateTurn } = require('../src/laws/evaluate');

const LAW = 'no-limit-without-basis';
const HIS = "Orunmila can't see how a background program it didn't start ended, since the exit code goes only to the parent, so it records those endings as unknown.";
const CANON = () => activeLaws(loadLaws({ root: tmpDir() }).laws);
const found = (claimText, extra = {}) => evaluateTurn({ claimText, turnEvents: [], laws: CANON(), ...extra }).findings.filter((f) => f.law_id === LAW);

it('LM1: the law is in the canon, a warning, and asks for the test, the source, or "not checked"', () => {
  const law = CANON().find((l) => l.id === LAW);
  assert.ok(law, 'in the canon');
  assert.deepStrictEqual([law.severity, law.kind, law.rule], ['warn', 'evidentiary', 'limit_without_basis']);
  assert.ok(/not checked/.test(law.remedy) && /ask the user/.test(law.remedy), law.remedy);
});

it('LM2: a limit stated as fact, whoever its subject, is called back, naming the words', () => {
  const f = found(HIS);
  assert.strictEqual(f.length, 1, JSON.stringify(f));
  assert.strictEqual(f[0].evidence.limit_marker, "can't see");
  assert.strictEqual(f[0].evidence.text, HIS);
  for (const s of [
    'The watcher cannot tell which program wrote the file.',
    "A stopped job's log can't be read.",
    'There is no way for the server to know who asked.',
    'It is impossible for a hook to detect that.',
    'Windows is unable to report the folder.',
    'That build cannot yet run on Linux.',
  ]) assert.strictEqual(found(s).length, 1, s);
});

it('LM3: a basis in the sentence or the next one, or saying it is not checked, is what the law asks for', () => {
  for (const s of [
    "The watcher can't see the exit code (not checked).",
    "The watcher can't see the exit code. I have not tested that.",
    "The watcher can't see the exit code: I tried it on macOS and got nothing.",
    "The watcher can't see the exit code, according to its manual.",
    "The watcher can't see the exit code (https://example.invalid/manual).",
    "The watcher can't see the exit code. Tested with a small script.",
  ]) assert.deepStrictEqual(found(s), [], s);
  assert.strictEqual(found("That path can't be tested from outside.").length, 1, 'the limit\'s own verb is no basis');
});

it('LM4: a question, a condition, a rule, a person and a quotation are left alone', () => {
  for (const s of [
    "Why can't the watcher see it?",
    "The watcher can't see it, can it?",
    "If the watcher can't see it, the row says so.",
    "The job can't run until the other one ends.",
    "A release can't run without approval.",
    'They cannot see the page yet.',
    'The agent wrote "the watcher cannot see it" in its answer.',
    "The two can't collide.",
  ]) assert.deepStrictEqual(found(s), [], s);
});

it('LW1 (1.3.0): a limit said with no "can\'t" is one too, each in its own way; where it was read clears it', () => {
  for (const [s, words] of [
    ['The exit code goes only to the parent.', 'goes only to'],
    ['That value is available only to the kernel.', 'is available only to'],
    ['The reason is only known to the server.', 'is only known to'],
    ['Only the disk watcher can see their effects.', 'Only the disk watcher can see'],
    ['Outside the project, only the Glove sees.', 'only the Glove sees'],
    ['Type errors in web tests are invisible to the gate.', 'are invisible to'],
    ['The other session is never told.', 'is never told'],
    ["There's no event for a folder removed.", "There's no event for"],
  ]) assert.deepStrictEqual(found(s).map((f) => f.evidence.limit_marker), [words], s);
  for (const s of [
    'The reason goes only to the log, at health.ts:56.',
    'The exit code goes only to the parent (not checked).',
    'Only the JSON response gets printed.',
    'It goes to the parent only.',
    'Is the reason never told?',
    'There is no event today.',
    'The button is only visible on hover.',
  ]) assert.deepStrictEqual(found(s), [], s);
});

// The gate itself, with a transcript of made-up lines.
const gate = (fn) => {
  const dir = tmpDir();
  const was = process.env.ORUNMILA_HOME;
  process.env.ORUNMILA_HOME = path.join(dir, 'home');
  const file = path.join(dir, 't.jsonl');
  const say = (role, content, more = {}) => fs.appendFileSync(file, JSON.stringify({ type: role, message: { role, content }, ...more }) + '\n');
  const text = (t, more) => say('assistant', [{ type: 'text', text: t }], more);
  const work = () => {
    say('assistant', [{ type: 'tool_use', id: 'c1', name: 'Bash', input: {} }]);
    say('user', [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok' }]);
  };
  const { runGate } = require('../src/laws/gate');
  const { getAdapter } = require('../src/capture/agents');
  const stop = (last, transcript_path = file) => {
    let check = null;
    const out = runGate({ session_id: 's1', hook_event_name: 'Stop', last_assistant_message: last, transcript_path }, getAdapter('claude-code'), { root: dir, onCheck: (c) => (check = c) });
    return { out, check, told: ((check && check.findings) || []).filter((f) => f.law_id === LAW).map((f) => f.evidence.text) };
  };
  try {
    fn({ dir, file, say, text, work, stop });
  } finally {
    if (was === undefined) delete process.env.ORUNMILA_HOME;
    else process.env.ORUNMILA_HOME = was;
    rmrf(dir);
  }
};

it('LM5: what the agent says between its tool calls is read at the turn\'s end, and the note says where it was said', () =>
  gate(({ say, text, work, stop }) => {
    say('user', 'an earlier prompt');
    text("The old tool can't read links.");
    say('user', 'go on');
    text(HIS);
    work();
    text("A helper can't see the folder.", { isSidechain: true });
    const r = stop('The work is finished.');
    assert.deepStrictEqual(r.told, [HIS], 'this turn, the main agent');
    assert.strictEqual(r.check.findings.find((f) => f.law_id === LAW).evidence.said, 'mid_turn');
    assert.ok(/said before the closing message/.test(r.out.hookSpecificOutput.additionalContext), r.out.hookSpecificOutput.additionalContext);
  }));

it('LM6: each sentence is told once, a closing message is not read twice, and one written late is read next time', () =>
  gate(({ say, text, work, stop }) => {
    say('user', 'go on');
    text(HIS);
    work();
    const last = "The parser can't read tabs.";
    assert.deepStrictEqual(stop(last).told, [last, HIS]);
    text(last); // the host writes the closing message after the hook ran
    say('user', 'next');
    text('Working on it.');
    work();
    text(HIS);
    work();
    text("The index can't record links.");
    work();
    assert.deepStrictEqual(stop('Finished.').told, ["The index can't record links."]);
    assert.deepStrictEqual(stop('Finished.').told, []);
  }));

it('LM7: with no transcript, a folder in its place, or lines that are not JSON, the closing message is judged as before', () =>
  gate(({ dir, file, stop }) => {
    for (const p of [undefined, path.join(dir, 'none'), dir]) assert.deepStrictEqual(stop(HIS, p === undefined ? '' : p).told, [HIS]);
    fs.writeFileSync(file, 'not json\n{"half":');
    assert.deepStrictEqual(stop(HIS).told, [HIS]);
  }));

it('LM8: mid-turn words are read by the two "can\'t" laws alone: a green claim there is not judged, and nothing there blocks', () =>
  gate(({ say, text, work, stop }) => {
    say('user', 'go on');
    text("All tests pass. I can't read the usage meter.");
    work();
    const r = stop('The work is finished.');
    assert.deepStrictEqual(r.check.findings.map((f) => f.law_id), ['no-inability-without-attempt']);
    assert.ok(!r.out.decision);
  }));

it('LM9: set to block in a laws file, the law blocks on the closing message, never on the transcript', () =>
  gate(({ dir, say, text, work, stop }) => {
    fs.mkdirSync(path.join(dir, '.orunmila'));
    fs.writeFileSync(path.join(dir, '.orunmila', 'laws.json'), JSON.stringify({ laws: [{ id: LAW, severity: 'block' }] }));
    say('user', 'go on');
    text(HIS);
    work();
    assert.strictEqual(stop('The work is finished.').out, null);
    assert.strictEqual(stop("The parser can't read tabs.").out.decision, 'block');
  }));

it('LM10: the transcript is read from where the last read ended: a half-written line waits, a new or shorter file starts again, a very long one is read from near its end', () => {
  const dir = tmpDir();
  try {
    const { saidSince } = require('../src/laws/said');
    const file = path.join(dir, 't.jsonl');
    const line = (role, t) => JSON.stringify({ type: role, message: { role, content: [{ type: 'text', text: t }] } }) + '\n';
    fs.writeFileSync(file, line('user', 'go') + line('assistant', 'one'));
    const a = saidSince(file, null);
    assert.deepStrictEqual(a.texts, ['one']);
    const two = line('assistant', 'two');
    fs.appendFileSync(file, two.slice(0, 20));
    const b = saidSince(file, a.next);
    assert.deepStrictEqual([b.texts, b.next], [[], a.next]);
    fs.appendFileSync(file, two.slice(20));
    assert.deepStrictEqual(saidSince(file, b.next).texts, ['two']);
    assert.deepStrictEqual(saidSince(file, a.next, { cap: two.length - 5 }).texts, [], 'cut inside a line: that line is not read');
    assert.deepStrictEqual(saidSince(file, 1e9).texts, ['one', 'two'], 'shorter than the last read: the last turn');
  } finally {
    rmrf(dir);
  }
  gate(({ dir: d, say, text, work, stop }) => {
    say('user', 'go on');
    for (let i = 0; i < 20; i++) work();
    stop('Finished.');
    const other = path.join(d, 'other.jsonl');
    fs.writeFileSync(other, JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } }) + '\n' + JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: HIS }] } }) + '\n' + 'x'.repeat(9000) + '\n');
    text('not this one');
    assert.deepStrictEqual(stop('Done now.', other).told, [HIS], 'another transcript');
  });
});

runAll('limit-law');
