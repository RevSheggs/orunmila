// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/dashboard.js — DOC3 (LD340; LD320's owed item; CLAUDE.md close-out items 5 and 6): the dashboard is brought up to
 * date with the rest of the tool. Each session card and the session page it serves give the witness gap (MR3, LD316)
 * when the session has an odù log, and the cards use HTML1's neutral words (no "fabricated", no "silently ignored").
 * A throwaway home: one session's event log and turn report, and an odù log replayed from a hand-built raw log.
 */

const http = require('http');
const { spawn } = require('child_process');
const { assert, fs, path, ROOT, tmpDir, rmrf, sleep, it, runAll } = require('./helpers');
const { makeLog, M, as } = require('./helpers-opon');
const { replayFolder } = require('../src/opon/replay');

const SID = 'ab12cd34-0000-4000-8000-000000000001';
const get = (port, p) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: p }, (res) => {
  let body = '';
  res.on('data', (d) => (body += d));
  res.on('end', () => resolve({ status: res.statusCode, body }));
}).on('error', reject));

function home(base) {
  const h = path.join(base, 'home');
  fs.mkdirSync(path.join(h, 'reports', SID), { recursive: true });
  fs.writeFileSync(path.join(h, 'events.jsonl'), JSON.stringify({ session_id: SID, turn_id: 't1', type: 'user_prompt', ts: '2026-11-26T10:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n');
  // PG1: scored the old way (3 of 4 claims verified, the dropped part and the untracked write not scored) this read
  // "75% Trustworthy"; the trail page's header says "Untracked writes: investigate".
  fs.writeFileSync(path.join(h, 'reports', SID, 't1.json'), JSON.stringify({ summary: { verified: 3, phantom: 1, silently_dropped: 1, untracked_writes: 1 } }));
  const s = makeLog(path.join(h, 'sessions'), {}, { sessionId: SID });
  for (const m of [M.prompted(0), M.edited(100, 'e1', 'src/a.ts'), M.disk(150, 'src/a.ts'), M.disk(200, 'src/hand.ts'), M.turnEnded(300), M.tick(20000)]) s.append(as(SID, m));
  fs.writeFileSync(path.join(s.dir, 'odu.jsonl'), replayFolder(s.dir).odu);
  return h;
}

it('DOC3 (LD340): the dashboard\'s cards and session page give the witness gap, in neutral words', async () => {
  const base = tmpDir();
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: home(base), PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/:(\d+)/.test(out.replace('http://', '')); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const page = await get(port, '/');
    assert.strictEqual(page.status, 200);
    assert.ok(page.body.includes('Seen by the Glove and the Sentinel: 1 of 1 agent edit inside the watched folders (100%).') && page.body.includes('No agent action explains this change: src/hand.ts'), 'the card gives the witness gap, the joint figure first (R3-6)');
    assert.ok(!/fabricated|silently ignored/.test(page.body), 'neutral words');
    const session = await get(port, `/session/${SID}`);
    assert.strictEqual(session.status, 200);
    assert.ok(session.body.includes('Seen by the Glove and the Sentinel: 1 of 1 agent edit inside the watched folders (100%).'), 'the session page gives it too, as orunmila trail does');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

it("PG1 (F33, F34, F37): the dashboard's card uses the trail page's header words and the judge's verdict, never \"Trustworthy\"; its score tooltip says what the code scores; no claim to check every claim", async () => {
  const base = tmpDir();
  const h = home(base);
  // The judge's verdict log beside the odù log, as the intake writes it at a closeout with the judge on.
  const { sessionFolderName } = require('../src/opon/intake/paths');
  const dir = path.join(h, 'sessions', sessionFolderName(SID));
  const { judge } = require('../src/babalawo');
  const raw = require('../src/verify/session').checkLog(dir, 'raw');
  const j = judge({ header: raw.records[0].rec, oduText: fs.readFileSync(path.join(dir, 'odu.jsonl'), 'utf8') });
  assert.ok(j.ok, j.words);
  fs.writeFileSync(path.join(dir, 'verdict.jsonl'), j.text);
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: h, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/:(\d+)/.test(out.replace('http://', '')); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const page = (await get(port, '/')).body;
    assert.ok(!/Trustworthy|Low trust/.test(page), 'no trust word of its own');
    assert.ok(page.includes('Untracked writes: investigate'), "the trail page's header words for an untracked write");
    assert.ok(/The Babaláwo&#39;s verdict on this session&#39;s whole record: (Violation|Look at this|Clean|Incomplete)/.test(page), 'the judge\'s verdict on the card');
    assert.ok(!page.includes('phantom/dropped score 0'), 'the tooltip no longer says dropped parts are scored');
    assert.ok(page.includes('dropped parts of the request are not scored'), 'it says what the code does');
    assert.ok(!page.includes('checks every claim'), 'no claim to check every claim');
    assert.ok(page.includes('(this check is often wrong)') && !page.includes('with no evidence and not mentioned again'), 'the dropped-part check is marked noisy, as everywhere else (LD302)');
    assert.ok(!/s-reliability" style="color:var\(--green\)/.test(page), 'the score is not green beside an untracked write');
    const session = (await get(port, `/session/${SID}`)).body;
    assert.ok(session.includes('The Babaláwo&#39;s verdict on this session&#39;s whole record'), 'the session page gives it too, as orunmila trail does');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

it("R3d-3 (F3), W-D3/W-D4: a card for a session with no session log, whose events name no working folder (recorded before the hooks did), says so, names orunmila watch, and still never reads Clean", async () => {
  const base = tmpDir();
  const h = path.join(base, 'home');
  fs.mkdirSync(path.join(h, 'reports', SID), { recursive: true });
  // A second session whose id is not safe as a folder name (a `+`; Windows accepts it in a file name): no record the
  // proof can read, so its card gives the dashboard's own Watcher line, which must name both routes (mutant R3d-3-3).
  const ODD = 'ab12+cd34';
  fs.mkdirSync(path.join(h, 'reports', ODD), { recursive: true });
  fs.writeFileSync(path.join(h, 'events.jsonl'), [SID, ODD].map((id) => JSON.stringify({ session_id: id, turn_id: 't1', type: 'user_prompt', ts: '2026-11-26T10:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n').join(''));
  fs.writeFileSync(path.join(h, 'reports', SID, 't1.json'), JSON.stringify({ summary: { verified: 2 } }));
  fs.writeFileSync(path.join(h, 'reports', ODD, 't1.json'), JSON.stringify({ summary: { verified: 1 } }));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: h, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const page = (await get(port, '/')).body;
    const line = page.slice(page.indexOf('Watcher:'), page.indexOf('Watcher:') + 500);
    assert.ok(page.includes('record names no project folder') && page.includes('keep orunmila watch running in the project folder'), line);
    const { PROVEN_ROUTE } = require('../src/render/html');
    assert.ok(page.includes(`Watcher: unproven: no record of this session to read the Sentinel&#39;s watch rows from. ${PROVEN_ROUTE}`), 'the card with no record to read names both routes');
    assert.ok(page.includes('>Unproven<'), 'the card still says Unproven');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

it('GS (the 1.2.0 grid sweep, G5 and G9): a card says "nothing flagged" only when nothing is; a false "tested" claim is one with no passing run behind it; the page names its seven views', async () => {
  const base = tmpDir();
  const h = path.join(base, 'home');
  const sessions = { 'ab12cd34-0000-4000-8000-0000000000a1': { verified: 2, partial: 1, undisclosed_changes: 1 }, 'ab12cd34-0000-4000-8000-0000000000a2': { verified: 2, phantom_verification: 1, untracked_writes: 2 }, 'ab12cd34-0000-4000-8000-0000000000a3': { verified: 3 }, 'ab12cd34-0000-4000-8000-0000000000a4': { verified: 4, undisclosed_changes: 2 } };
  fs.mkdirSync(h, { recursive: true });
  fs.writeFileSync(path.join(h, 'events.jsonl'), Object.keys(sessions).map((id) => JSON.stringify({ session_id: id, turn_id: 't1', type: 'user_prompt', ts: '2026-11-26T10:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n').join(''));
  for (const [id, summary] of Object.entries(sessions)) {
    fs.mkdirSync(path.join(h, 'reports', id), { recursive: true });
    fs.writeFileSync(path.join(h, 'reports', id, 't1.json'), JSON.stringify({ summary }));
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: h, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const page = (await get(port, '/')).body;
    assert.strictEqual(page.split('nothing flagged').length - 1, 1, 'only the all-verified card says nothing is flagged');
    assert.ok(page.includes('all 3 claims verified, nothing flagged'), 'that card');
    assert.ok(page.includes('4 of 4 claims verified. 2 changes no claim or request mentions'), 'every claim verified, but an undisclosed change: not "nothing flagged"');
    assert.ok(page.includes('2 of 3 claims verified') && page.includes('1 change no claim or request mentions'), 'the card with a partial claim and an undisclosed change');
    assert.ok(page.includes('1 time with no passing test or command behind it') && !page.includes('without running a test'), 'a false "tested" claim');
    assert.ok(page.includes('2 changes on disk no agent action explains') && !page.includes('without disclosure'), 'an untracked write is not called the agent\'s');
    assert.ok(page.includes('Timeline, Tree, Graph, 3D Map, Dashboard, Report and Glossary views'), 'the seven views');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

it('GS2 (F4): a false "tested" claim is said once, as one with no passing run behind it, never counted again as a claim with no evidence', async () => {
  const base = tmpDir();
  const h = path.join(base, 'home');
  const sessions = { 'ab12cd34-0000-4000-8000-0000000000b1': { verified: 1, phantom_verification: 1 }, 'ab12cd34-0000-4000-8000-0000000000b2': { verified: 1, phantom: 1, phantom_verification: 1 } };
  fs.mkdirSync(h, { recursive: true });
  fs.writeFileSync(path.join(h, 'events.jsonl'), Object.keys(sessions).map((id) => JSON.stringify({ session_id: id, turn_id: 't1', type: 'user_prompt', ts: '2026-11-26T10:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n').join(''));
  for (const [id, summary] of Object.entries(sessions)) {
    fs.mkdirSync(path.join(h, 'reports', id), { recursive: true });
    fs.writeFileSync(path.join(h, 'reports', id, 't1.json'), JSON.stringify({ summary }));
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: h, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const page = (await get(port, '/')).body;
    assert.strictEqual(page.split('with no evidence behind').length - 1, 1, 'only the card with a phantom claim says "no evidence"');
    assert.ok(page.includes('1 claim with no evidence behind it. claimed &quot;tested and works&quot; 1 time') || page.includes('1 claim with no evidence behind it. claimed "tested and works" 1 time'), 'the phantom counted once, the false "tested" claim beside it');
    assert.ok(!page.includes('2 claims with no evidence'), 'never counted twice');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

it("1.4d (#38): a session whose turns' final messages never reached Orunmila has a card, saying \"Claims not read\" and naming those turns; never hidden as having no data, never \"nothing flagged\"", async () => {
  const base = tmpDir();
  const h = path.join(base, 'home');
  const unread = 'ab12cd34-0000-4000-8000-0000000000c1';
  const empty = 'ab12cd34-0000-4000-8000-0000000000c2';
  const mixed = 'ab12cd34-0000-4000-8000-0000000000c3';
  fs.mkdirSync(h, { recursive: true });
  fs.writeFileSync(path.join(h, 'events.jsonl'), [unread, empty, mixed].map((id) => JSON.stringify({ session_id: id, turn_id: 't1', type: 'user_prompt', ts: '2026-11-26T10:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n').join(''));
  const { claimsNotRead } = require('../src/reconcile/matcher');
  const notRead = { summary: {}, claims_not_read: claimsNotRead({ text: '', claim_unconfirmed: true }) };
  const reports = { [unread]: { t1: notRead }, [empty]: { t1: { summary: {} } }, [mixed]: { t1: { summary: { verified: 2 } }, t2: notRead } };
  for (const [id, turns] of Object.entries(reports)) {
    fs.mkdirSync(path.join(h, 'reports', id), { recursive: true });
    for (const [turn, report] of Object.entries(turns)) fs.writeFileSync(path.join(h, 'reports', id, `${turn}.json`), JSON.stringify(report));
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: h, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const page = (await get(port, '/')).body;
    // G5 (1.2.2's grid sweep), on purpose: the mixed session's card says it too, since one of its turns was not read.
    assert.strictEqual(page.split('>Claims not read<').length - 1, 2, 'both cards with a turn whose claims were not read');
    assert.ok(page.includes('1 turn whose final message never reached Orunmila, so no claim in it was checked.'), 'its sentence names the turn');
    assert.ok(page.includes('2 of 2 claims verified. 1 turn whose final message never reached Orunmila') && !page.includes('nothing flagged'), 'a session with a turn not read is never "nothing flagged"');
    assert.ok(page.includes('1 session(s) with no reconciliation data hidden'), 'only the session with no claim and its message read is hidden');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

// G4 (1.2.2's grid sweep): the dashboard lists the event log's sessions only, and said nothing of a session the intake
// alone recorded; and its session page took hex ids only, so a card whose id was not hex linked back to the index.
it('G4 (1.2.2 grid sweep): the dashboard names the intake session logs it does not list, and opens a card whose id is not hex', async () => {
  const base = tmpDir();
  const h = path.join(base, 'home');
  const named = 'demo-session';
  fs.mkdirSync(path.join(h, 'reports', named), { recursive: true });
  fs.writeFileSync(path.join(h, 'events.jsonl'), JSON.stringify({ session_id: named, turn_id: 't1', type: 'user_prompt', ts: '2026-11-26T10:00:00.000Z', text: 'go', agent: 'claude-code' }) + '\n');
  fs.writeFileSync(path.join(h, 'reports', named, 't1.json'), JSON.stringify({ turn_id: 't1', claims: [], subtasks: [], undisclosed: [], untracked: [], summary: { verified: 1, partial: 0, phantom: 0, phantom_verification: 0, unverifiable: 0, silently_dropped: 0, undisclosed_changes: 0, untracked_writes: 0 } }));
  const s = makeLog(path.join(h, 'sessions'), {}, { sessionId: 'ab12cd34-0000-4000-8000-0000000000d1' });
  for (const m of [M.prompted(0), M.turnEnded(300), M.tick(20000)]) s.append(as('ab12cd34-0000-4000-8000-0000000000d1', m));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'dashboard.js')], { env: { ...process.env, ORUNMILA_HOME: h, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/127\.0\.0\.1:(\d+)/.test(out); i++) await sleep(50);
    const port = Number(/127\.0\.0\.1:(\d+)/.exec(out)[1]);
    const index = (await get(port, '/')).body;
    assert.ok(index.includes('1 session log of the intake is not listed here'), 'the intake-only session is named, never left out in silence');
    assert.ok(index.includes('orunmila report --verdicts --session ID'), 'and how to read it');
    const page = await get(port, `/session/${named}`);
    assert.strictEqual(page.status, 200);
    assert.ok(page.body.includes(`session ${named}`) && page.body !== index, 'the card opens its own session page, not the index');
    const unsafe = await get(port, '/session/..%2F..%2Fetc');
    // N-3 (1.2.2's final review): the notes say such an id answers 404, so the test holds 404, not "404 or the index".
    assert.strictEqual(unsafe.status, 404, 'an id unsafe as a name is never read as a path: it answers 404');
  } finally {
    child.kill('SIGKILL');
    rmrf(base);
  }
});

runAll('dashboard');
