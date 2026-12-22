// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * proof.js — does a turn's record PROVE that its tests passed?
 *
 * The green law (no-green-without-command) takes any command that did not fail
 * as the receipt for "tests pass" (NF40): `ls`, `npm test || true`, or a failed
 * run followed by `echo ok` all clear it. This module is the stricter reading,
 * built to be wired in behind a switch (plan slice 4) and measured first.
 *
 * A turn's tests are proven when its last test run that settles anything is a
 * proof, with no later failed run or captured edit. A command line proves a pass when:
 *
 *   - one of its steps is a test runner (facts.js RUNNERS, the same list the
 *     facts line uses);
 *   - the record holds a pass for the line, after the adapter's translation
 *     (Claude Code, Qoder and Factory Droid report a passing command with no
 *     code, by a success hook that fires only for a call that did not fail; for
 *     any other agent a missing code is unknown, and unknown proves nothing);
 *   - nothing after the runner decides the line's status: a later `;`, `||`
 *     or new line does, `&&` does not (it runs only after a pass);
 *   - the runner was certain to run: a `||` before it means it may not have;
 *   - its status is not laundered by a pipe after it, unless `set -o pipefail`
 *     (or `set -…o pipefail`, or zsh's `setopt pipefail`) is an earlier step on
 *     the same line. The word anywhere else, a comment or a PIPESTATUS echo,
 *     proves nothing (NF52);
 *   - it ended (BG, 1.3.0): a run left running in the background, by the agent,
 *     by Claude Code or by the shell's own `&`, proves nothing until its end is
 *     recorded, and one cut short proves nothing. A file written while it ran
 *     makes its pass stale.
 *
 * `echo`, `ls` and `cat` are not runners, so they never prove anything. A run
 * in another folder (`cd ../other && npm test`) still proves; recognising the
 * project's own test command is later work (plan item 10).
 */

const { isRunnerStep, status, unquoted, withoutEndedLaunches } = require('./facts');

const OPERATOR = /(\|\||&&|\|&|;|\||\n|(?<![&|<>])&(?![&>]))/;
const PIPEFAIL_STEP = /^(?:set\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*o\s+pipefail|setopt\s+pipefail)\b/;

/** One line as steps, each with the operator before and after it. */
function steps(command) {
  const parts = unquoted(command).split(OPERATOR);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    out.push({ text: parts[i].trim(), before: i ? parts[i - 1] : null, after: i + 1 < parts.length ? parts[i + 1] : null });
  }
  return out;
}

/**
 * The verdict on one test-run line: 'proof', 'failed', 'unknown', 'masked'
 * (a later step decides the status), 'guarded' (a `||` before the runner) or
 * 'piped' (a pipe after it, with no pipefail set first) or 'left running' (the
 * shell's own `&` after it).
 */
function verdict(e) {
  const s = status(e);
  if (s.startsWith('fail')) return 'failed';
  if (s !== 'pass') return 'unknown';
  const list = steps(e.command);
  const last = list.map((st) => isRunnerStep(st.text)).lastIndexOf(true);
  const runner = list[last];
  if (runner.before === '||') return 'guarded';
  const pipefail = list.slice(0, last).some((st) => PIPEFAIL_STEP.test(st.text));
  for (let i = last; i < list.length; i++) {
    const st = list[i];
    // A trailing `;` or new line with nothing after it decides nothing.
    const more = list.slice(i + 1).some((next) => next.text);
    if (st.after === '&') return 'left running'; // BG: the line went on without waiting for it
    if ((st.after === ';' || st.after === '||' || st.after === '\n') && more) return 'masked';
    if ((st.after === '|' || st.after === '|&') && !pipefail) return 'piped';
  }
  return 'proof';
}

/**
 * Read the turn's hook events in order. A successful observed write makes the
 * last pass stale. Capture does not know the runner's inputs, so even a write
 * to documentation may count. Sentinel writes are correlated by time only
 * and may have been appended out of order or come from another session.
 */
function proofOfPass(turnEvents) {
  const runs = [];
  let pass = null;
  let stale = null;
  const all = turnEvents || [];
  for (const e of withoutEndedLaunches(all)) {
    if (!e || e.source === 'fs-sentinel') continue;
    if (e.type === 'file_write' && pass && e.path && e.failed !== true) {
      stale = { run: pass, write: e };
      pass = null;
      continue;
    }
    if (e.type !== 'command_run' || typeof e.command !== 'string') continue;
    if (!unquoted(e.command).split(OPERATOR).some(isRunnerStep)) continue;
    const run = { command: e.command, verdict: verdict(e), event: e };
    runs.push(run);
    if (run.verdict === 'proof' || run.verdict === 'failed') {
      pass = run.verdict === 'proof' ? run : null;
      stale = null;
      const write = pass && e.background_end === true ? wroteWhileRunning(all, e) : null;
      if (write) {
        stale = { run, write, running: true }; // BG: it ran on the files as they were before this write
        pass = null;
      }
    }
  }
  return { proven: pass !== null, by: pass ? pass.command : null, event: pass ? pass.event : null, runs, stale };
}

/** BG (1.3.0): the first write between a run's launch and its end `e`: the end's own `wrote_since`, else one in `events`. */
function wroteWhileRunning(events, e) {
  if (typeof e.wrote_since === 'string' && e.wrote_since) return { type: 'file_write', path: e.wrote_since };
  const from = events.findIndex((x) => x && x.background === true && e.call_id && x.call_id === e.call_id);
  if (from === -1) return null;
  return events.slice(from, events.indexOf(e)).find((x) => x && x.type === 'file_write' && x.source !== 'fs-sentinel' && x.path && x.failed !== true) || null;
}

/**
 * The switch: ORUNMILA_STRICT_PROOF=1 and nothing else. On, the gate's green
 * law and the Stain Map take only a proof of pass. Off, both judge as before.
 */
function strictProofEnabled() {
  return process.env.ORUNMILA_STRICT_PROOF === '1';
}

module.exports = { proofOfPass, verdict, strictProofEnabled, PIPEFAIL_STEP };
