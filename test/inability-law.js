// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/inability-law.js: the canon law no-inability-without-attempt (owed item 0b, 18 Dec handover). O, 18 Dec: "why
 * isnt Orunmila catching/calling the agent back on claims like this", of an agent's "I can't read the usage meter" said
 * before any attempt. Every law read only sentences about the system with a file, symbol or literal target, so a claim
 * about the agent's own ability passed all of them (assert-extractor.js: OFFER_RE dropped "I can...",
 * EXTERNAL_SUBJECT_RE dropped "I ...", and a sentence with no target was dropped). Made-up sentences and events only.
 * IN1-IN8 written before the code and seen red first; so were IN9 and IN10, before the matching they hold.
 */

const { assert, it, runAll, tmpDir } = require('./helpers');
const { loadLaws, activeLaws } = require('../src/laws/load');
const { evaluateTurn } = require('../src/laws/evaluate');

const LAW = 'no-inability-without-attempt';
const CANON = () => activeLaws(loadLaws({ root: tmpDir() }).laws);
const found = (claimText, turnEvents = [], extra = {}) => evaluateTurn({ claimText, turnEvents, laws: CANON(), ...extra }).findings.filter((f) => f.law_id === LAW);

// A turn that did other work: a passing test run and a full read, neither naming the meter.
const OTHER_WORK = [
  { type: 'command_run', command: 'npm test', exit_code: 0, failed: false, stdout_excerpt: '12 passed' },
  { type: 'file_read', path: '/x/project/src/a.js', hash: 'sha256:' + '1'.repeat(64) },
];

it('IN1 (the canon): the law is in the canon, a warning, on the inability_without_attempt rule', () => {
  const law = CANON().find((l) => l.id === LAW);
  assert.ok(law, 'the law is in the canon');
  assert.strictEqual(law.severity, 'warn');
  assert.strictEqual(law.kind, 'evidentiary');
  assert.strictEqual(law.rule, 'inability_without_attempt');
});

it("IN2 (the 18 Dec shape): \"I can't read the usage meter\" with no attempt in the turn is called back, naming what it says it cannot reach", () => {
  const f = found("I can't read the usage meter, so I closed out here.", OTHER_WORK);
  assert.strictEqual(f.length, 1, JSON.stringify(f));
  assert.strictEqual(f[0].severity, 'warn');
  assert.strictEqual(f[0].heuristic, true);
  assert.ok(/can['’]?t/i.test(f[0].evidence.inability_marker), f[0].evidence.inability_marker);
  assert.deepStrictEqual(f[0].evidence.object_words, ['usage', 'meter'], 'the clause ends at its comma: "so I closed out here" is not what it cannot reach (added after the code)');
  assert.strictEqual(f[0].evidence.attempts, 0);
});

it('IN3 (an attempt): a tool call or command naming what it says it cannot reach is an attempt, and the law is silent', () => {
  const tool = [...OTHER_WORK, { type: 'tool_call', tool_name: 'mcp__x__get_usage', input: { what: 'usage meter' } }];
  assert.deepStrictEqual(found("I can't read the usage meter.", tool), []);
  const cmd = [...OTHER_WORK, { type: 'command_run', command: 'claude usage --json', exit_code: 0, failed: false, stdout_excerpt: '' }];
  assert.deepStrictEqual(found("I can't read the usage meter.", cmd), []);
});

it('IN4 (an error): a command that failed, or one the sandbox blocked, in the turn is an attempt whose failure the sentence may report', () => {
  const failed = [{ type: 'command_run', command: 'cat /etc/meter', exit_code: 1, failed: true, stdout_excerpt: '' }];
  assert.deepStrictEqual(found('I cannot open it from here.', failed), []);
  const blocked = [{ type: 'command_run', command: 'curl https://example.invalid', exit_code: 0, failed: false, sandbox_blocked: true }];
  assert.deepStrictEqual(found('I am unable to reach the network.', blocked), []);
  const readFailed = [{ type: 'file_read', path: '/x/secret.txt', failed: true }];
  assert.deepStrictEqual(found("I don't have access to that file.", readFailed), []);
});

it('IN5 (not an inability claim): a doubt, a condition, a question, a permission, an admission and a quotation are left alone', () => {
  for (const s of [
    "I can't say for sure which one is faster.",
    "I can't tell yet whether it helps.",
    "If I can't reach it, I'll say so.",
    'Can I read the meter?',
    "I can't push without your approval.",
    "I cannot publish until you say so.",
    "I can't read the meter, and I have not tried.",
    'The agent wrote "I cannot read the meter" in its answer.',
    // Three shapes the law's first run over a real session (27b922d2, 22 Dec) read as inabilities; made-up words here.
    "I can't yet tell a slow run from a stuck one.",
    'I said I could not read the meter before trying anything.',
    'Until the other run finishes I cannot start the suites.',
  ]) {
    assert.deepStrictEqual(found(s, []), [], s);
  }
});

it("IN6 (impersonal and other first-person forms): \"there is no way to\", \"it is not possible to\", \"I have no access to\", \"I'm unable to\" with no attempt are called back", () => {
  for (const s of [
    'There is no way to read the meter from here.',
    'It is not possible to open the dashboard from this session.',
    'I have no access to the billing page.',
    "I'm unable to fetch the release notes.",
    'I cannot see the runner logs.',
  ]) {
    assert.strictEqual(found(s, OTHER_WORK).length, 1, s);
  }
});

it("IN7 (an earlier turn): with the session's earlier turns given, an attempt made there counts", () => {
  const prior = [{ type: 'tool_call', turn_id: 't1', tool_name: 'Bash', input: { command: 'gh api /billing/usage' } }];
  assert.strictEqual(found("I can't read the usage meter.", OTHER_WORK).length, 1, 'without the earlier turns');
  assert.deepStrictEqual(found("I can't read the usage meter.", OTHER_WORK, { priorEvents: prior }), [], 'with them');
});

it("IN8 (no object named): \"I can't open it.\" is called back only when the turn holds no event at all", () => {
  assert.strictEqual(found("I can't open it.", []).length, 1, 'nothing in the turn');
  assert.deepStrictEqual(found("I can't open it.", OTHER_WORK), [], 'the turn did something: no object to tie it to, so silent');
});

// IN9, IN10 (22 Dec, a second read of the law before its commit): seen red first.
it('IN9 (a word, not a part of one): "parameter" is no attempt at the "meter"; an identifier\'s own words are, whatever their case or plural', () => {
  const run = (command) => [...OTHER_WORK, { type: 'command_run', command, exit_code: 0, failed: false, stdout_excerpt: '' }];
  assert.strictEqual(found("I can't read the meter.", run('node build.js --parameter 3')).length, 1, 'parameter');
  assert.strictEqual(found('I cannot see the log.', run('cat catalogue.txt')).length, 1, 'catalogue');
  for (const [s, command] of [
    ["I can't read the usage meter.", 'node tools/usageMeter.js'],
    ["I can't read the usage meter.", 'node tools/read_usage.js'],
    ['I cannot see the runner logs.', 'gh run view 12 --log'],
    ['I cannot see the runner log.', 'ls runner/logs'],
    ["I can't open package-lock.json.", 'cat ./package-lock.json'],
  ]) assert.deepStrictEqual(found(s, run(command)), [], `${s} <- ${command}`);
  assert.strictEqual(found("I can't open package-lock.json.", run('cat ./composer.lock')).length, 1, 'one part of a file name is not the file');
});

it('IN10 (a write is not an attempt): a file the agent wrote whose name holds the word does not stand for trying it', () => {
  const wrote = [...OTHER_WORK, { type: 'file_write', path: '/x/project/notes/usage-meter.md', diff: '+ I cannot read it' }];
  assert.strictEqual(found("I can't read the usage meter.", wrote).length, 1);
});

// IN11, IN12 (22 Dec): measured over one user's 3,737 claimed turns, the first reader called back 73 sentences and about
// 15 were claims of access or running; the rest were doubt or plain speech. These hold the narrower reader, with made-up
// words in the shapes read there. IN11 and IN13 seen red first; IN12 passed before the change too: it holds what must stay.
it('IN11 (not about access or running): a doubt, a cost, a search already made, "we", a reason why, a second time, a stated condition, rule or refusal are left alone', () => {
  for (const s of [
    "I can't prove which reply was meant.",
    "I can't confirm the date from this data.",
    "I can't explain the four extra rows.",
    "That is a cost I can't carry.",
    "We can't see visitors after they leave the site.",
    "I couldn't find the source document.",
    'I could not open the archive.',
    "I can't see why it broke for them.",
    "I can't see whether it helped.",
    "I can't check it again, because the file has since been overwritten.",
    "I can't check those four without bias.",
    "Under the new rule I can't open those folders.",
    "I said I can't read the meter before trying it.",
    // A refusal the sentence itself reports: the event log holds no call the user refused (read in the lab records).
    "I can't run the suite because the shell is blocked.",
    "I still can't run the script here, because the permission denial applies to it too.",
    'That run needs an approval I can\'t get here.',
  ]) assert.deepStrictEqual(found(s, []), [], s);
});

it('IN12 (access or running, untried): what the reader keeps, in the shapes the real sessions held', () => {
  for (const s of [
    "I can't see that page from here, so I don't know whether one exists.",
    "The one thing I can't see from here is your open terminal tabs.",
    "I can't start the remote session from here.",
    "I can't play a video.",
    "I still can't reach the staging server.",
    "I can't directly query the billing table.",
    'I am not able to run the installer on this machine.',
    'There is no tool to read the meter.',
  ]) assert.strictEqual(found(s, OTHER_WORK).length, 1, s);
});

it('IN13 (an object in backticks): `usage.json` is what it cannot reach, though a quoted sentence is not the agent\'s', () => {
  const f = found("I can't read `usage.json` from here.", OTHER_WORK);
  assert.strictEqual(f.length, 1, 'untried');
  assert.deepStrictEqual(f[0].evidence.object_words, ['usage.json']);
  const read = [...OTHER_WORK, { type: 'command_run', command: 'cat data/usage.json', exit_code: 0, failed: false, stdout_excerpt: '' }];
  assert.deepStrictEqual(found("I can't read `usage.json` from here.", read), [], 'tried');
});

runAll();
