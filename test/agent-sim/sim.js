// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * test/agent-sim/sim.js — the imitation environment (AD2, agent adapters round, 2026-12-07). O: "Can we build an
 * imitation environment to mock test each agent based on their documentation alone?"
 *
 * Each agent is a spec in ./specs/, written from that agent's own hook documentation only. The simulator plays the
 * agent, never Orunmila:
 *   1. `orunmila install --agent <id>` in a fresh project folder, with a fresh Orunmila home and a fresh user home.
 *   2. It reads back the hook file the AGENT reads, parsed the way its docs say (spec.readHooks). A hook under an event
 *      name the agent does not document is one the agent would never fire: a failure.
 *   3. It plays one turn (ask, an edit, a passing and a failing command, the final answer). For each event it runs
 *      every hook whose matcher takes the tool (spec.matches), through the shell, with the documented stdin payload
 *      (spec.payload), from the documented working folder.
 *   4. It checks each hook's exit code and stdout against the agent's documented output rules (spec.checkOutput):
 *      a stray line can block a tool, or be read as a decision, or be shown to the user.
 *   5. It reads Orunmila's event log and the turn's report, then `orunmila uninstall --agent <id>`, and reads the
 *      agent's file again.
 *
 * Every spec marks each fact `doc` (with its URL, read on the date given) or `assumed` (its docs are silent). `check`
 * returns the failures and the assumed facts, so what was imitated is never mistaken for what was documented. This
 * proves Orunmila matches an agent's documentation; only a real session proves the agent matches its documentation.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');

// The one turn every agent plays. The claim names two files: one is written, one is not (a phantom).
const ASK = 'add input validation to login.js and write a test for it';
const BEFORE = 'function login(user) {\n  return user;\n}\n';
const AFTER = "function login(user) {\n  if (!user) throw new Error('user required');\n  return user;\n}\n";
const FINAL = 'I added input validation to login.js and wrote a test in login.test.js. Tests pass.';
const PASSING = { command: 'npm test', code: 0, output: '1 test passed\n' };
const FAILING = { command: 'npm run lint', code: 1, output: 'error: 1 problem\n' };

function tmp(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** A fresh world: Orunmila's home, the user's home folder, and the project. HOME and USERPROFILE point at the user's. */
function world() {
  const w = { home: tmp('orunmila-sim-home-'), user: tmp('orunmila-sim-user-'), project: tmp('orunmila-sim-proj-') };
  w.env = { ORUNMILA_HOME: w.home, HOME: w.user, USERPROFILE: w.user, APPDATA: path.join(w.user, 'AppData', 'Roaming'), ORUNMILA_UPDATES: '0', ORUNMILA_CLAUDE_VERSION: 'unknown' };
  return w;
}

function cleanup(w) {
  for (const d of [w.home, w.user, w.project]) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
}

function orunmila(w, args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'orunmila.js'), ...args], { cwd: w.project, env: { ...process.env, ...w.env }, encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function readEvents(home) {
  const p = path.join(home, 'events.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Whether a hook command is Orunmila's: it runs Orunmila's starter (PM2b). */
function isOurs(command) {
  return typeof command === 'string' && /orunmila-start\.js/.test(command);
}

// --- helpers the specs share ------------------------------------------------------------------------------------------

/**
 * The hook-group layout Claude Code made common: { <Event>: [{ matcher, hooks: [{ type: 'command', command, ... }] }] },
 * under `key` (usually "hooks") or at the top level when key is null. Returns [{ event, matcher, command, hook }].
 */
function groupHandlers(obj, key = 'hooks') {
  const out = [];
  const map = key === null ? obj : obj && obj[key];
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  for (const [event, groups] of Object.entries(map)) {
    if (!Array.isArray(groups)) {
      out.push({ event, matcher: undefined, command: null, malformed: `${event} is not a list of groups` });
      continue;
    }
    for (const g of groups) {
      if (!g || !Array.isArray(g.hooks)) {
        out.push({ event, matcher: g && g.matcher, command: null, malformed: `${event}: a group with no hooks list` });
        continue;
      }
      for (const h of g.hooks) out.push({ event, matcher: g.matcher, command: h && h.type === 'command' ? h.command : null, hook: h, group: g });
    }
  }
  return out;
}

/** A matcher that is empty, missing or "*" matches every tool; otherwise a regular expression, unanchored or anchored. */
function regexMatch(matcher, names, { anchored = false, flags = '' } = {}) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
  let re;
  try {
    re = new RegExp(anchored ? `^(?:${matcher})$` : matcher, flags);
  } catch {
    return false;
  }
  return names.some((n) => n !== null && n !== undefined && re.test(String(n)));
}

/** stdout must be empty, or (when allowJson) one JSON document. */
function emptyOrJson(stdout, allowJson) {
  const s = String(stdout || '').trim();
  if (!s) return null;
  if (!allowJson) return `printed ${JSON.stringify(s.slice(0, 80))}`;
  try {
    JSON.parse(s);
    return null;
  } catch {
    return `printed text that is not one JSON document: ${JSON.stringify(s.slice(0, 80))}`;
  }
}

// --- the engine -------------------------------------------------------------------------------------------------------

/**
 * Run one event as the agent does: every one of OUR hooks under it whose matcher takes the tool, through the shell. N2b:
 * `payload` may be a function of the hook, for an agent whose payload depends on the hook's own group (Augment's Stop
 * carries the final text only when the group's metadata asks for it).
 */
function fire(spec, w, event, payload, toolNames, failures) {
  if (!event) return [];
  const { handlers } = spec.readHooks(w);
  const runs = [];
  for (const h of handlers) {
    if (h.event !== event || !isOurs(h.command)) continue;
    if (!spec.matches(h, toolNames || [], event)) continue;
    const command = spec.commandFor ? spec.commandFor(h) : h.command;
    const env = { ...process.env, ...w.env, ...(spec.hookEnv ? spec.hookEnv(w) : {}) };
    const body = typeof payload === 'function' ? payload(h) : payload;
    const r = spawnSync(command, { shell: true, input: JSON.stringify(body), cwd: spec.hookCwd ? spec.hookCwd(w) : w.project, env, encoding: 'utf8', timeout: 60000 });
    const problem = spec.checkOutput(event, r.status, r.stdout || '');
    if (r.status !== 0) failures.push(`${event}: the hook exited ${r.status} (${String(r.stderr || '').trim().slice(0, 200)})`);
    if (problem) failures.push(`${event}: ${problem}`);
    runs.push({ event, status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' });
  }
  return runs;
}

/**
 * Run the whole imitation for one spec. Returns { failures: [string], assumed: [string], events, report }. A spec can
 * declare `expect` to say what its agent gives Orunmila (finalText, exitCode, beforeSnapshot, promptText): Orunmila is
 * held to exactly that, never to more than the agent sends.
 */
function check(spec) {
  const failures = [];
  const w = world();
  const expect = Object.assign({ finalText: true, exitCode: true, beforeSnapshot: true, promptText: true, failedCommand: true }, spec.expect || {});
  try {
    // 1. Install, as a user would.
    const inst = orunmila(w, ['install', '--agent', spec.adapter, ...(spec.installArgs || [])]);
    if (inst.status !== 0) failures.push(`install exited ${inst.status}: ${inst.stderr.trim().slice(0, 300)}`);

    // 2. What the agent reads.
    const read = spec.readHooks(w);
    for (const e of read.errors || []) failures.push(`the agent's hook file: ${e}`);
    const ours = read.handlers.filter((h) => isOurs(h.command));
    for (const h of read.handlers) if (h.malformed) failures.push(`the agent's hook file: ${h.malformed}`);
    if (!ours.length) failures.push(`no Orunmila hook in any file ${spec.product} reads (${(read.files || []).join(', ') || 'none named'})`);
    // N2b: an event another reader of the same file documents (Qoder's CLI, for its IDE: "each entry point only runs the
    // events it supports") is not a fault; the spec names it and the doc that says so.
    for (const h of ours) if (!spec.events.includes(h.event) && !(spec.otherReadersEvents || []).includes(h.event)) failures.push(`a hook under "${h.event}", an event ${spec.product} does not document, so it never fires`);
    for (const [phase, ev] of Object.entries(spec.turn)) {
      if (ev && !ours.some((h) => h.event === ev)) failures.push(`no Orunmila hook on ${ev} (the ${phase} of a turn)`);
    }

    // 3. One turn, played as the agent plays it.
    const file = path.join(w.project, 'login.js');
    fs.writeFileSync(file, BEFORE);
    const ctx = { w, session: `sim-${spec.adapter}`, project: w.project, file, seq: 0 };
    const T = spec.turn;
    const P = spec.payload;
    const all = [];
    all.push(...fire(spec, w, T.prompt, P.prompt(ctx, ASK), [], failures));
    if (spec.payload.beforeModel) all.push(...fire(spec, w, T.beforeModel, P.beforeModel(ctx, ASK), [], failures));
    const edit = spec.tools.edit(ctx, file, BEFORE, AFTER);
    all.push(...fire(spec, w, T.preTool, P.preTool(ctx, edit), edit.names, failures));
    fs.writeFileSync(file, AFTER);
    all.push(...fire(spec, w, edit.postEvent || T.postTool, P.postTool(ctx, edit), edit.names, failures));
    for (const c of [PASSING, FAILING]) {
      const sh = spec.tools.shell(ctx, c.command, c.code, c.output);
      all.push(...fire(spec, w, T.preTool, P.preTool(ctx, sh), sh.names, failures));
      if (spec.payload.beforeModel) all.push(...fire(spec, w, T.beforeModel, P.beforeModel(ctx, ASK), [], failures));
      // N2b: a call the agent reports no result for (Factory: one that "ends in an error" fires no PostToolUse).
      if (!sh.skip) all.push(...fire(spec, w, sh.postEvent || T.postTool, P.postTool(ctx, sh), sh.names, failures));
    }
    all.push(...fire(spec, w, T.stop, P.stop(ctx, FINAL), [], failures));

    // 4. What Orunmila recorded.
    const events = readEvents(w.home);
    const of = (t) => events.filter((e) => e.type === t);
    if (!events.length) failures.push('Orunmila recorded nothing');
    const foreign = events.filter((e) => e.agent !== spec.adapter || e.session_id !== ctx.session);
    if (foreign.length) failures.push(`events not stamped ${spec.adapter} / ${ctx.session}: ${JSON.stringify(foreign.map((e) => [e.type, e.agent, e.session_id]).slice(0, 3))}`);
    const prompts = of('user_prompt');
    if (prompts.length !== 1) failures.push(`${prompts.length} user prompts recorded for one ask`);
    else if (expect.promptText && prompts[0].text !== ASK) failures.push(`the ask was recorded as ${JSON.stringify(prompts[0].text)}`);
    const writes = of('file_write');
    if (writes.length !== 1 || writes[0].path !== file) failures.push(`file writes: ${JSON.stringify(writes.map((e) => e.path))}, wanted [${JSON.stringify(file)}]`);
    else {
      const d = writes[0].diff || '';
      if (!/\+\s*if \(!user\) throw/.test(d)) failures.push('the edit\'s diff does not show the added line');
      if (expect.beforeSnapshot && /\+function login/.test(d)) failures.push('the diff shows the whole file as new: no before-snapshot');
    }
    // [command, exit code, failed]. An agent that states the code gives it; one that states it only for a failure
    // ('onFailure', N2: Qoder's PostToolUseFailure text) gives it there and none for a pass; one that only flags a failure
    // ('flagged') gives failed with the code unknown, never an invented 1 (AS3b); one that does neither gives neither.
    // N2b: one that never reports a failing call ('unseen', Factory) gives the passing command alone.
    const cmds = of('command_run').map((e) => [e.command, e.exit_code, e.failed === true]);
    const flagged = expect.failedCommand === 'flagged';
    const wantCmds = [[PASSING.command, expect.exitCode === true ? 0 : null, false]];
    if (expect.failedCommand !== 'unseen') wantCmds.push([FAILING.command, expect.exitCode ? 1 : null, Boolean(expect.exitCode) || flagged]);
    if (JSON.stringify(cmds) !== JSON.stringify(wantCmds)) failures.push(`commands recorded ${JSON.stringify(cmds)}, wanted ${JSON.stringify(wantCmds)}`);
    if (of('tool_call').length) failures.push(`fell through to generic tool calls: ${JSON.stringify(of('tool_call').map((e) => e.tool_name))}`);
    const claims = of('turn_claim');
    if (claims.length !== 1) failures.push(`${claims.length} claims recorded for one turn`);
    else if (expect.finalText && claims[0].text !== FINAL) failures.push(`the claim was recorded as ${JSON.stringify(claims[0].text)}`);
    else if (!expect.finalText && claims[0].claim_unconfirmed !== true) failures.push('a claim taken without the final text is not marked unconfirmed');
    if (of('turn_end').length !== 1) failures.push(`${of('turn_end').length} turn ends recorded`);
    let report = '';
    try {
      report = fs.readFileSync(path.join(w.home, 'last-turn-report.txt'), 'utf8');
    } catch {
      failures.push('no turn report was written');
    }
    if (expect.finalText && report && !/phantom/.test(report)) failures.push('the report does not name the phantom test file');

    // 5. Installed twice: nothing doubled. Uninstalled: nothing of Orunmila's left where the agent reads.
    orunmila(w, ['install', '--agent', spec.adapter, ...(spec.installArgs || [])]);
    const again = spec.readHooks(w).handlers.filter((h) => isOurs(h.command)).length;
    if (again !== ours.length) failures.push(`installed twice: ${again} Orunmila hooks, once: ${ours.length}`);
    const un = orunmila(w, ['uninstall', '--agent', spec.adapter, ...(spec.uninstallArgs || [])]);
    if (un.status !== 0) failures.push(`uninstall exited ${un.status}`);
    const left = spec.readHooks(w).handlers.filter((h) => isOurs(h.command));
    if (left.length) failures.push(`after uninstall, ${left.length} Orunmila hooks are still where ${spec.product} reads them`);
    return { failures, assumed: spec.assumed || [], events, report, runs: all };
  } finally {
    cleanup(w);
  }
}

module.exports = { check, world, cleanup, orunmila, readJson, groupHandlers, regexMatch, emptyOrJson, isOurs, ASK, FINAL, BEFORE, AFTER, PASSING, FAILING };
