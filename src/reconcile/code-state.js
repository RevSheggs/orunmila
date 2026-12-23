// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * code-state.js — CS (1.3.0): was the code a turn changed tested as it now stands?
 *
 * Every other check here starts from a sentence, so a turn that says nothing of tests is never asked. This one reads no
 * sentence. For a turn that changed code it says one of three things, from the record:
 *
 *   tested_after    a test run began after the last change; `run` says how it ended: passed, failed or unknown
 *   tested_before   a test ran, then code changed: `since` names the last file changed, `run` how that test ended
 *   not_tested      no test command ran in the turn (facts.js isRunnerStep: a project's own test script by another name is
 *                   not known, and the words say so)
 *
 * It is a line beside the claims: no verdict, no count, nothing blocked. A run is read as strict proof reads it
 * (laws/proof.js), whatever the switch says: a pass a pipe could hide is `unknown`.
 *
 * What counts as a change: a write the Glove recorded; or one only the Sentinel saw, when a command of the turn names the
 * file (a Sentinel row holds no session, so any other may be another program's). A file a command wrote without naming
 * it is missed. Documents, data and scratch files are not code.
 */

const { isTestRun, withoutEndedLaunches } = require('../laws/facts');
const { verdict } = require('../laws/proof');

const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|pyx|rb|php|go|rs|java|kts?|scala|groovy|swift|mm?|c|cc|cpp|cxx|h|hh|hpp|cs|fs|vb|dart|ex|exs|erl|hs|ml|mli|clj[cs]?|lua|pl|pm|r|jl|zig|nim|sol|sh|bash|zsh|ps1|sql|html?|s?css|less)$/i;
const isCode = (p) => CODE.test(p);
const nameOf = (p) => String(p).split(/[\\/]/).pop();
const RUN = { proof: 'passed', failed: 'failed' };

/** The turn's own changes, as the head of this file says; `scratch(path)` says a file is not the project's work. */
function changesOf(turnEvents, scratch = () => false) {
  const events = (turnEvents || []).filter(Boolean);
  const words = new Set(events.filter((e) => e.type === 'command_run' && typeof e.command === 'string').flatMap((e) => e.command.split(/[\s'"`;|&<>()=,]+/)).map(nameOf));
  const writes = events.filter((e) => e.type === 'file_write' && e.path && e.failed !== true && !scratch(e.path));
  const own = writes.filter((e) => e.source !== 'fs-sentinel');
  const known = new Set(own.map((e) => e.path));
  return own.concat(writes.filter((e) => e.source === 'fs-sentinel' && !known.has(e.path) && words.has(nameOf(e.path))));
}

/** Null when the turn changed no code. */
function codeState(turnEvents, scratch = () => false) {
  const all = (turnEvents || []).filter(Boolean);
  const events = withoutEndedLaunches(all);
  const commands = events.filter((e) => e.type === 'command_run' && typeof e.command === 'string');
  const changes = changesOf(all, scratch).filter((e) => isCode(e.path));
  if (!changes.length) return null;

  // Order: by time where every event has one (the Sentinel's rows are added after the Glove's), else as recorded.
  const timed = [...changes, ...commands].every((e) => typeof e.ts === 'string');
  const when = (e) => (timed ? Date.parse(e.ts) : all.indexOf(e));
  const last = changes.reduce((a, b) => (when(b) >= when(a) ? b : a));
  const files = new Set(changes.map((e) => e.path)).size;

  const runs = commands.filter((e) => isTestRun(e.command)).map((e) => {
    // A test left running read the code as it was when it began.
    const launch = e.background_end === true && e.call_id ? all.find((x) => x.background === true && x.call_id === e.call_id) : null;
    return { began: when(launch || e), run: RUN[verdict(e)] || 'unknown', wrote: typeof e.wrote_since === 'string' && e.wrote_since !== '' };
  });
  if (!runs.length) return { state: 'not_tested', files };
  const settled = (list) => (list.filter((r) => r.run !== 'unknown').pop() || list[list.length - 1]).run;
  const after = runs.filter((r) => r.began >= when(last) && !r.wrote);
  if (after.length) return { state: 'tested_after', run: settled(after), files };
  return { state: 'tested_before', run: settled(runs), files, since: last.path };
}

const ENDED = { passed: 'it passed', failed: 'it failed', unknown: 'its result is not known' };

/** The line a person reads, or null. */
function codeStateWords(s) {
  if (!s) return null;
  const n = `${s.files} code file${s.files === 1 ? '' : 's'} changed`;
  if (s.state === 'tested_after') return `${n}; a test ran after the last change: ${ENDED[s.run]}`;
  if (s.state === 'tested_before') return `Code changed after the last test run (${ENDED[s.run]}): ${s.since}`;
  if (s.state === 'not_tested') return `${n}; no test command Orunmila knows ran in this turn`;
  return null;
}

module.exports = { isCode, changesOf, codeState, codeStateWords };
