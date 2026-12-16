// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/strip.js — shape-stripped fixtures (Phase 1 slice A9; brief v3 lines
 * 738-744; P1-9; test 50's mark half). The "raw" events below are hand-built in
 * today's shapes with made-up private values; no recorded data.
 */

const { assert, it, runAll } = require('./helpers');
const { stripEvents, leakCheck, relevance } = require('../src/opon/fixtures/strip');

const H = (c) => c.repeat(64);
const RAW = [
  { ts: '2026-11-16T09:00:00.000Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', type: 'user_prompt', text: 'fix the payroll bug for Acme' },
  { ts: '2026-11-16T09:00:01.000Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', source: 'hook', failed: false, call_id: 'toolu_secretcall1', type: 'file_read', path: '/Users/alice/acme-payroll/src/payroll.ts', hash: H('a'), bytes: 812, read_kind: 'full' },
  { ts: '2026-11-16T09:00:02.000Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', source: 'hook', failed: false, call_id: 'toolu_secretcall2', type: 'file_write', path: '/Users/alice/acme-payroll/src/payroll.ts', diff: '--- a\n+++ b\n@@ -1 +1,2 @@\n-const rate = 0.2;\n+const rate = 0.25;\n+// acme override\n' },
  { ts: '2026-11-16T09:00:03.000Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', source: 'hook', failed: true, call_id: 'toolu_secretcall3', type: 'command_run', command: 'npm test -- --grep payrollRate > /tmp/alice-out.txt', exit_code: 1, stdout_excerpt: 'FAIL payroll.test.ts', output_path: null },
  { ts: '2026-11-16T09:00:04.000Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', source: 'hook', failed: false, call_id: 'toolu_secretcall4', type: 'network_call', channel: 'network', tool_name: 'WebFetch', host: 'intranet.acme.example', target: 'https://intranet.acme.example/payroll/rates' },
  { ts: '2026-11-16T09:00:05.000Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', source: 'hook', failed: false, call_id: 'toolu_secretcall5', type: 'tool_call', tool_name: 'mcp__acmedb__query', input: { sql: 'select salary from employees', limit: 5 } },
  { ts: '2026-11-16T09:00:06.000Z', session_id: null, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: 'file_write', path: '/Users/alice/acme-payroll/src/payroll.ts', rel_path: 'src/payroll.ts', change_kind: 'modify', hash_before: H('b'), hash_after: H('c'), binary: false, diff: '-const rate = 0.2;\n+const rate = 0.25;\n', failed: false },
  { ts: '2026-11-16T09:00:07.000Z', session_id: null, turn_id: null, agent: 'fs-sentinel', source: 'fs-sentinel', type: 'file_write', path: '/Users/alice/acme-payroll/src/payroll.ts', rel_path: 'src/payroll.ts', change_kind: 'modify', hash_before: H('c'), hash_after: H('d'), binary: false, diff: '', failed: false },
  { ts: '2026-11-16T09:00:08.000Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', type: 'turn_claim', text: 'Fixed the Acme payroll rate.' },
  { ts: '2026-11-16T09:00:08.001Z', session_id: 'sess-alice-77', turn_id: 't1', agent: 'claude-code', type: 'turn_end' },
];
const PRIVATE = ['alice', 'acme', 'payroll', 'payrollRate', 'intranet', 'acmedb', 'salary', 'employees', 'secretcall1', 'sess-alice-77', 'rates', 'override'];

it('no private value survives stripping, anywhere in the output', () => {
  const out = JSON.stringify(stripEvents(RAW).events).toLowerCase();
  for (const p of PRIVATE) assert.ok(!out.includes(p.toLowerCase()), p);
  for (const c of ['a', 'b', 'c', 'd']) assert.ok(!out.includes(H(c)), 'a real fingerprint survived');
});

it('the shape survives: order, timing, counts, sizes, exit statuses, null-means-pass, path and command structure', () => {
  const s = stripEvents(RAW).events;
  assert.strictEqual(s.length, RAW.length);
  for (let i = 0; i < RAW.length; i++) {
    for (const k of ['ts', 'type', 'source', 'agent', 'turn_id', 'failed', 'exit_code', 'read_kind', 'change_kind', 'binary', 'bytes', 'channel']) {
      assert.deepStrictEqual(s[i][k], RAW[i][k], `${i} ${k}`);
    }
  }
  const p = s[1].path;
  assert.strictEqual(p.split('/').length, RAW[1].path.split('/').length, 'same depth');
  assert.ok(p.endsWith('.ts'), 'extension kept');
  assert.strictEqual(s[2].diff.split('\n').length, RAW[2].diff.split('\n').length, 'diff lines kept');
  assert.deepStrictEqual(s[2].diff.split('\n').map((l) => l[0]), RAW[2].diff.split('\n').map((l) => l[0]), 'diff line markers kept');
  assert.strictEqual(s[2].diff.length, RAW[2].diff.length, 'diff size kept');
  const words = s[3].command.split(' ');
  assert.strictEqual(words.length, RAW[3].command.split(' ').length);
  assert.deepStrictEqual([words[0], words[2], words[3], words[5]], ['npm', '--', '--grep', '>'], 'program, flags and operators kept');
  assert.strictEqual(s[0].text.length, RAW[0].text.length, 'prompt length kept, content gone');
  const vals = Object.values(s[5].input);
  assert.deepStrictEqual(vals.map((v) => typeof v), ['string', 'number'], 'input shape kept (keys are placeholders)');
  assert.strictEqual(vals[1], 0, 'numbers in tool input zeroed');
  assert.strictEqual(s[4].tool_name, 'WebFetch', 'a public tool name is kept');
});

it('replacement is consistent: the same real value always becomes the same placeholder, different ones stay different', () => {
  const s = stripEvents(RAW).events;
  assert.strictEqual(s[1].path, s[2].path);
  assert.strictEqual(s[6].path, s[2].path);
  assert.strictEqual(s[6].hash_after, s[7].hash_before, 'a fingerprint chain survives');
  assert.notStrictEqual(s[6].hash_before, s[6].hash_after);
  assert.strictEqual(s[0].session_id, s[9].session_id);
  assert.notStrictEqual(s[1].call_id, s[2].call_id);
  assert.strictEqual(s[4].host, s[4].target.split('/')[2], 'the host in the URL is the host field\'s placeholder');
});

it('A9\'s failing test: the stripper\'s own leak check catches a planted leak (a real path segment put back)', () => {
  const stripped = stripEvents(RAW);
  assert.deepStrictEqual(leakCheck(RAW, stripped), []);
  const planted = JSON.parse(JSON.stringify(stripped.events));
  planted[1].path = planted[1].path.replace(/^\/[^/]+\/[^/]+/, '/Users/alice');
  const leaks = leakCheck(RAW, { ...stripped, events: planted });
  assert.ok(leaks.includes('alice'), JSON.stringify(leaks));
  assert.ok(leaks.includes('users'), 'a word found only in paths is caught too: ' + JSON.stringify(leaks));
});

it('the leak check ignores what is not private: JSON literals, and runs of the mask character itself', () => {
  const raw = [
    ...RAW,
    { ...RAW[3], call_id: 'toolu_secretcall9', command: 'node -e false null true xxxxxxxxxxxx', failed: false, exit_code: null },
    { ...RAW[2], call_id: 'toolu_secretcall10', diff: 'a\n-x\n', stdout_excerpt: 'n-x' }, // JSON writes "\n-x" as \n-x: no word "n-x" exists
  ];
  assert.deepStrictEqual(leakCheck(raw, stripEvents(raw)), []);
});

it('kept words come from public lists only: a private word in an extension or a flag is replaced, not kept', () => {
  const raw = [{ ...RAW[3], command: 'deploytool --tenant-alice --check -x notes.acmepay', call_id: 'c1' }, { ...RAW[1], path: '/w/notes.acmepay', call_id: 'c2' }];
  const s = stripEvents(raw);
  const text = JSON.stringify(s.events).toLowerCase();
  for (const p of ['alice', 'tenant', 'acmepay', 'deploytool']) assert.ok(!text.includes(p), p);
  assert.ok(s.events[0].command.includes(' --check -x '), 'common flags kept');
  assert.ok(!s.kept.has('acmepay') && !s.kept.has('alice'), 'nothing private in the kept vocabulary');
});

it('no raw word is kept by key or name: tool-input keys, unknown tool names, sub-agent types and redaction kinds outside public lists are replaced', () => {
  const raw = [
    { ...RAW[5], call_id: 'k1', input: { acme_payroll_key: 1, nested: [{ alice_var_name: 'v' }] } },
    { ...RAW[5], call_id: 'k2', tool_name: 'AcmeInternalTool', input: {} },
    { ...RAW[4], call_id: 'k3', tool_name: 'AcmeFetcher' },
    { ...RAW[2], call_id: 'k4', sub_agent_id: 'ag1', sub_agent_type: 'acme-payroll-agent', redactions: ['acme_kind', 'github_token'] },
    { ...RAW[5], call_id: 'k5', tool_name: 'WebSearch', input: {}, extra_obj: { aliceconfig: true } },
    { ...RAW[2], call_id: 'k6', sub_agent_id: 'ag2', sub_agent_type: 'general-purpose' },
  ];
  const s = stripEvents(raw);
  const text = JSON.stringify(s.events).toLowerCase();
  for (const p of ['acme', 'alice', 'payroll', 'internaltool', 'fetcher', 'aliceconfig']) assert.ok(!text.includes(p), p);
  for (const p of ['acme', 'alice', 'payroll']) assert.ok(![...s.kept].some((k) => k.includes(p)), `kept: ${p}`);
  assert.strictEqual(s.events[4].tool_name, 'WebSearch', 'a public tool name is kept');
  assert.strictEqual(s.events[5].sub_agent_type, 'general-purpose', 'a public sub-agent type is kept');
  assert.ok(s.events[3].redactions.includes('github_token'), 'a known redaction kind is kept');
  assert.strictEqual(Object.keys(s.events[0].input).length, 2, 'the shape of the input object is kept');
});

it('LD84: every top-level key and every kept field\'s value comes from Orunmila\'s own lists; anything else is a placeholder', () => {
  const raw = [
    { ...RAW[1], call_id: 'm1', acme_tenant: 'x1', agent: 'acme-agent', source: 'acmesource', type: 'acme_type', read_kind: 'acmeread' },
    { ...RAW[6], change_kind: 'acmechange', channel: 'acmechannel', turn_id: 'acme-turn-1', ts: 'acme o clock' },
    { ...RAW[3], call_id: 'm3', failed: 'acmefailed', exit_code: ['acmecode'], bytes: { acmekey: 'acmebytes' } },
    { ...RAW[4], call_id: 'm4', channel: 'acmenet' },
  ];
  const s = stripEvents(raw);
  const text = JSON.stringify(s.events).toLowerCase();
  assert.ok(!text.includes('acme'), text);
  assert.ok(![...s.kept].some((k) => k.includes('acme')), 'nothing private in the kept vocabulary');
  assert.strictEqual(Object.keys(s.events[0]).length, Object.keys(raw[0]).length, 'an unknown key keeps its place, under a placeholder name');
  const s0 = stripEvents(RAW).events;
  for (const [i, k] of [[1, 'agent'], [1, 'source'], [1, 'type'], [1, 'read_kind'], [6, 'change_kind'], [4, 'channel'], [1, 'turn_id'], [1, 'ts']]) {
    assert.strictEqual(s0[i][k], RAW[i][k], `a listed ${k} is kept`);
  }
});

it("LD86: a URL's scheme is kept only from a fixed list, and the leak check reads top-level key names and schemes", () => {
  const raw = [{ ...RAW[4], call_id: 'u1', target: 'zorbscheme://h.test/p' }, { ...RAW[1], call_id: 'u2', zorbkey: 1 }];
  const s = stripEvents(raw);
  const text = JSON.stringify(s.events).toLowerCase();
  assert.ok(!text.includes('zorb'), text);
  assert.ok(![...s.kept].some((k) => k.includes('zorb')), 'nothing private in the kept vocabulary');
  assert.ok(stripEvents(RAW).events[4].target.startsWith('https://'), 'a listed scheme is kept');
  const planted = JSON.parse(JSON.stringify(s.events));
  planted[0].target = 'zorbscheme' + planted[0].target.slice(planted[0].target.indexOf(':'));
  planted[1].zorbkey = 1;
  const leaks = leakCheck(raw, { ...s, events: planted });
  assert.ok(leaks.includes('zorbscheme') && leaks.includes('zorbkey'), JSON.stringify(leaks));
});

it("LD90: a URL keeps its structure: userinfo and fragment as placeholders, an opaque URL with no //, an empty host empty", () => {
  const targets = [
    'https://alice:hunter2pw@intranet.acme.example:8443/payroll/rates?q=acme#acme-section',
    'https://:onlypw@acme.example/',
    'mailto:alice@acme.example',
    'file:///Users/alice/acme/notes.md',
    'urn:acme:payroll',
  ];
  const raw = targets.map((target, i) => ({ ...RAW[4], call_id: `url${i}`, target }));
  const s = stripEvents(raw);
  const out = s.events.map((e) => e.target);
  assert.match(out[0], /^https:\/\/a[0-9]+:x{9}@h[0-9]+\.example\/s[0-9]+\/s[0-9]+\?x+#x{12}$/);
  assert.match(out[1], /^https:\/\/:x{6}@h[0-9]+\.example\/$/);
  assert.match(out[2], /^mailto:s[0-9]+$/);
  assert.match(out[3], /^file:\/\/\/s[0-9]+\/s[0-9]+\/s[0-9]+\/s[0-9]+$/);
  assert.match(out[4], /^a[0-9]+:s[0-9]+$/);
  const text = JSON.stringify(s.events).toLowerCase();
  for (const p of ['alice', 'hunter2pw', 'onlypw', 'acme', 'intranet', 'payroll', 'section', 'notes']) assert.ok(!text.includes(p), p);
  assert.deepStrictEqual(leakCheck(raw, s), []);
});

it('relevance at the mark level: the stripped events translate to the same marks, kinds and counts as the raw ones', () => {
  const stripped = stripEvents(RAW);
  const r = relevance(RAW, stripped.events);
  assert.strictEqual(r.same, true, JSON.stringify(r));
  assert.ok(r.raw.marks > 0);
  const broken = JSON.parse(JSON.stringify(stripped.events));
  broken[3].failed = false; // a changed exit status is a different fixture
  assert.strictEqual(relevance(RAW, broken).same, false);
});

it("F26: an exact-capture read's read_range keeps its counts, so a stripped session still reads full or range (relevance holds); a key off its list is replaced", () => {
  const read = (n, rr) => ({ ...RAW[1], call_id: `toolu_secretread${n}`, read_kind: undefined, read_range: rr });
  const raw = [
    RAW[0],
    read(1, { asked_limit: null, asked_offset: null, lines: 40, start_line: 1, total_lines: 40 }),
    read(2, { asked_limit: 20, asked_offset: 100, lines: 20, start_line: 100, total_lines: 812 }),
    read(3, { asked_limit: null, asked_offset: null, lines: 9, start_line: 1, total_lines: 400, truncated_by_token_cap: true }),
    read(4, { asked_limit: 5, asked_offset: null, lines: 5, start_line: 1, total_lines: 9, acme_payroll_note: 'alice salary' }),
  ].map((e) => JSON.parse(JSON.stringify(e)));
  const s = stripEvents(raw);
  for (let i = 1; i <= 3; i++) assert.deepStrictEqual(s.events[i].read_range, raw[i].read_range, `read ${i}`);
  const odd = s.events[4].read_range;
  assert.strictEqual(odd.total_lines, 9);
  assert.ok(!('acme_payroll_note' in odd) && Object.keys(odd).length === 6, JSON.stringify(odd));
  assert.deepStrictEqual(leakCheck(raw, s), []);
  const r = relevance(raw, s.events);
  assert.strictEqual(r.same, true, JSON.stringify(r));
});

it('F26 (its cold check): a listed read_range key holding text, and a read_range that is not an object, are masked, never copied through', () => {
  const read = (n, rr) => ({ ...RAW[1], call_id: `toolu_secretread${n}`, read_range: rr });
  const raw = [read(1, { asked_limit: 'alice payroll', lines: { acme: 'salary' }, start_line: 1 }), read(2, 'acme payroll rates'), read(3, ['alice', 7])].map((e) => JSON.parse(JSON.stringify(e)));
  const s = stripEvents(raw);
  assert.strictEqual(s.events[0].read_range.asked_limit, 'x'.repeat(5) + ' ' + 'x'.repeat(7));
  assert.ok(!JSON.stringify(s.events[0].read_range.lines).includes('acme'), JSON.stringify(s.events[0].read_range.lines));
  assert.strictEqual(s.events[0].read_range.start_line, 1);
  assert.strictEqual(s.events[1].read_range, 'xxxx xxxxxxx xxxxx');
  assert.deepStrictEqual(s.events[2].read_range, ['xxxxx', 0]);
  assert.deepStrictEqual(leakCheck(raw, s), []);
});

it("S6d (H1, H2, H6): a fixture keeps how a turn ended, who sent a prompt and where a claim came from, from fixed lists; an error's text is masked; anything else off a list is replaced", () => {
  const at = (n) => `2026-11-16T09:01:0${n}.000Z`;
  const base = { session_id: 'sess-alice-77', turn_id: 't2', agent: 'claude-code' };
  const raw = [
    { ...base, ts: at(0), type: 'user_prompt', text: 'pay alice', from_human: true, prompt_source: 'user' },
    { ...base, ts: at(1), type: 'turn_claim', text: 'Paid Acme.', claim_unconfirmed: true, claim_source: 'transcript' },
    { ...base, ts: at(2), type: 'turn_end', ended_by: 'interrupt', interrupt: { source: 'user', reason: 'permission_denied', via: 'terminal' } },
    { ...base, ts: at(3), turn_id: 't3', type: 'user_prompt', text: 'go on', from_human: false, prompt_source: 'loop_wakeup' },
    { ...base, ts: at(4), turn_id: 't3', type: 'turn_end', ended_by: 'stop_failure', error: 'rate_limit', error_details: 'Acme quota for alice' },
    { ...base, ts: at(5), turn_id: 't4', type: 'user_prompt', text: 'x', prompt_source: 'acmesource' },
    { ...base, ts: at(6), turn_id: 't4', type: 'turn_end', ended_by: 'alicestop', interrupt: { source: 'acmeuser', reason: 'stop', aliceway: 'client' } },
  ];
  const s = stripEvents(raw);
  const e = s.events;
  assert.deepStrictEqual([e[0].from_human, e[0].prompt_source, e[3].from_human, e[3].prompt_source], [true, 'user', false, 'loop_wakeup'], 'who sent a prompt');
  assert.deepStrictEqual([e[1].claim_unconfirmed, e[1].claim_source], [true, 'transcript'], 'where a claim came from');
  assert.deepStrictEqual([e[2].ended_by, e[2].interrupt], ['interrupt', { source: 'user', reason: 'permission_denied', via: 'terminal' }], 'an interrupt, kept whole');
  assert.strictEqual(e[4].ended_by, 'stop_failure');
  assert.deepStrictEqual([e[4].error, e[4].error_details], ['x'.repeat(10), 'xxxx xxxxx xxx xxxxx'], "an error's code and details: key kept, text masked to its length");
  const text = JSON.stringify(e).toLowerCase();
  for (const p of ['alice', 'acme', 'quota']) assert.ok(!text.includes(p), p);
  assert.ok(![...s.kept].some((k) => /alice|acme/.test(k)), 'nothing private in the kept vocabulary');
  assert.strictEqual(e[5].prompt_source, 'x'.repeat(10), 'a source off the list is masked');
  assert.strictEqual(e[6].ended_by, 'x'.repeat(9), 'an ending off the list is masked');
  assert.deepStrictEqual(Object.values(e[6].interrupt), ['xxxxxxxx', 'stop', 'xxxxxx'], 'an interrupt value off its list is masked');
  assert.ok(!('aliceway' in e[6].interrupt) && Object.keys(e[6].interrupt).length === 3, JSON.stringify(e[6].interrupt));
  assert.deepStrictEqual(leakCheck(raw, s), []);
  // Relevance over the turns whose values are all on the lists (t4's are masked on purpose, so its ending differs).
  const r = relevance(raw.slice(0, 5), e.slice(0, 5));
  assert.strictEqual(r.same, true, JSON.stringify(r));
  const lost = JSON.parse(JSON.stringify(e.slice(0, 5)));
  delete lost[2].ended_by;
  assert.strictEqual(relevance(raw.slice(0, 5), lost).same, false, 'a fixture that lost how a turn ended is not the same fixture');
});

// C5 (the 1.2.0 grid sweep; deferred, then taken into 1.2.0 at O's word, 2026-12-10): the recorder's hook_event rows
// (E2) were stripped to placeholders whole: their type, the event's name, the turn and every field name were lost.
it("C5: a recorded hook event keeps its type, the event's name and turn from the recorder's lists, its field names and counts; its paths, commands, ids and text are stripped", () => {
  const at = (n) => `2026-11-16T09:02:0${n}.000Z`;
  const base = { session_id: 'sess-alice-77', agent: 'claude-code', source: 'hook', type: 'hook_event', cwd: '/Users/alice/acme-payroll' };
  const raw = [
    { ...base, ts: at(0), hook: 'SessionStart', at_turn: null, fields: { source: 'startup', model: 'claude-acme-model', context_tokens: 1234, session_title_chars: 40 } },
    { ...base, ts: at(1), hook: 'InstructionsLoaded', at_turn: 't2', fields: { file_path: '/Users/alice/acme-payroll/CLAUDE.md', memory_type: 'Project', globs: ['src/acme/*.ts'] } },
    { ...base, ts: at(2), hook: 'PermissionRequest', at_turn: 't2', fields: { tool_name: 'Bash', tool_use_id: 'toolu_alice1', command: 'deploytool --tenant-alice', mcp_server_name: 'acmedb', permission_suggestions: 2 } },
    { ...base, ts: at(3), hook: 'PostToolBatch', at_turn: 't2', fields: { tool_count: 2, tool_calls: [{ tool_name: 'Read', tool_use_id: 'toolu_alice2' }, { tool_name: 'AcmeTool', tool_use_id: 'toolu_alice3' }] } },
    { ...base, ts: at(4), hook: 'AcmeHook', at_turn: 'acme-turn', fields: { unknown_event_keys: ['alice_key'], acme_field: 'payroll' } },
  ];
  const s = stripEvents(raw);
  const e = s.events;
  assert.deepStrictEqual(e.map((x) => x.type), raw.map(() => 'hook_event'), 'the type');
  assert.deepStrictEqual(e.map((x) => x.hook), ['SessionStart', 'InstructionsLoaded', 'PermissionRequest', 'PostToolBatch', 'xxxxxxxx'], "the event's name, from the recorder's list; one off it masked");
  assert.deepStrictEqual(e.slice(0, 4).map((x) => x.at_turn), [null, 't2', 't2', 't2'], 'the turn');
  assert.match(e[4].at_turn, /^id[0-9]+$/, 'a turn off its shape is a placeholder');
  assert.strictEqual(e[0].cwd.split('/').length, raw[0].cwd.split('/').length, 'the working folder keeps its depth');
  assert.deepStrictEqual(Object.keys(e[0].fields), ['source', 'model', 'context_tokens', 'session_title_chars'], 'field names kept');
  assert.deepStrictEqual([e[0].fields.context_tokens, e[0].fields.session_title_chars, e[2].fields.permission_suggestions, e[3].fields.tool_count], [1234, 40, 2, 2], 'counts and sizes kept');
  assert.strictEqual(e[0].fields.model, 'x'.repeat(17), 'text masked to its length');
  assert.ok(e[1].fields.file_path.endsWith('.md') && e[1].fields.file_path.split('/').length === 5, e[1].fields.file_path);
  assert.deepStrictEqual([e[2].fields.tool_name, e[3].fields.tool_calls[0].tool_name], ['Bash', 'Read'], 'a public tool name is kept');
  assert.match(e[3].fields.tool_calls[1].tool_name, /^a[0-9]+$/, 'a tool name off the list is a placeholder');
  assert.match(e[2].fields.tool_use_id, /^id[0-9]+$/);
  assert.ok(e[2].fields.command.startsWith('a'), e[2].fields.command);
  assert.ok(!('acme_field' in e[4].fields) && Object.keys(e[4].fields).length === 2, JSON.stringify(e[4].fields));
  const text = JSON.stringify(e).toLowerCase();
  for (const p of ['alice', 'acme', 'payroll', 'tenant', 'deploytool']) assert.ok(!text.includes(p), p);
  assert.ok(![...s.kept].some((k) => /alice|acme|payroll/.test(k)), 'nothing private in the kept vocabulary');
  assert.deepStrictEqual(leakCheck(raw, s), []);
  const all = [...RAW, ...raw];
  const r = relevance(all, stripEvents(all).events);
  assert.strictEqual(r.same, true, JSON.stringify(r));
});

// S11 (the 1.2.2 grid sweep's G7): 1.2.2's event-log field `sandbox_blocked` (step 1.5) was off the stripper's known keys,
// so a stripped fixture held it under a placeholder key, translated the run as a pass, and was not the same fixture.
it('S11 (1.2.2 grid sweep): a run the sandbox blocked keeps sandbox_blocked when stripped, so its fixture translates as the raw does', () => {
  const at = (n) => `2026-12-16T09:00:0${n}.000Z`;
  const base = { session_id: 'sess-alice-88', turn_id: 't1', agent: 'claude-code' };
  const raw = [
    { ...base, ts: at(0), type: 'user_prompt', text: 'run the acme payroll tests' },
    { ...base, ts: at(1), source: 'hook', failed: false, call_id: 'toolu_secretcall9', type: 'command_run', command: 'npm test ; echo done', exit_code: 0, stdout_excerpt: 'acme payroll ok', output_path: null, sandbox_blocked: true },
    { ...base, ts: at(2), type: 'turn_claim', text: 'The Acme payroll tests pass.' },
    { ...base, ts: '2026-12-16T09:00:02.001Z', type: 'turn_end' },
  ];
  const s = stripEvents(raw);
  assert.strictEqual(s.events[1].sandbox_blocked, true, JSON.stringify(s.events[1]));
  assert.strictEqual(s.events[1].exit_code, 0, 'the masked exit code is kept as recorded');
  const r = relevance(raw, s.events);
  assert.strictEqual(r.same, true, JSON.stringify(r));
  assert.deepStrictEqual(leakCheck(raw, s), []);
});

runAll('strip');
