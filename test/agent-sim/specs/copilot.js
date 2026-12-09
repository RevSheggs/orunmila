// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * GitHub Copilot's command-line tool and cloud coding agent. Docs: https://docs.github.com/en/copilot/reference/hooks-reference,
 * read 2026-12-07. { version: 1, hooks: { <camelCase event>: [entry] } } in .github/hooks/*.json (repository) and
 * ~/.copilot/hooks/*.json (user); an entry is { type, bash, powershell, command, cwd, env, timeoutSec, matcher }, not a
 * group. camelCase events give camelCase payloads. No exit code is given; agentStop has no final text.
 */

const fs = require('fs');
const path = require('path');
const { readJson, regexMatch, emptyOrJson } = require('../sim');

const REF = 'https://docs.github.com/en/copilot/reference/hooks-reference';

// doc: the event table (camelCase).
const EVENTS = ['agentStop', 'errorOccurred', 'notification', 'permissionRequest', 'postToolUse', 'postToolUseFailure', 'preCompact', 'preToolUse', 'sessionEnd', 'sessionStart', 'subagentStart', 'subagentStop', 'userPromptSubmitted', 'userPromptTransformed'];
// doc: a matcher is tested against toolName for these.
const TOOL_MATCHED = new Set(['preToolUse', 'postToolUse', 'permissionRequest']);

/** doc: every .json in .github/hooks/ and ~/.copilot/hooks/; "a bad version or a non-array event list rejects the whole file". */
function readCopilotHooks(w) {
  const handlers = [];
  const errors = [];
  const files = [];
  for (const dir of [path.join(w.project, '.github', 'hooks'), path.join(w.user, '.copilot', 'hooks')]) {
    let names;
    try {
      names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    } catch {
      continue;
    }
    for (const f of names) {
      const p = path.join(dir, f);
      files.push(p);
      const cfg = readJson(p);
      if (!cfg || cfg.version !== 1 || !cfg.hooks || typeof cfg.hooks !== 'object') {
        errors.push(`${f}: not { version: 1, hooks }, so Copilot rejects the whole file`);
        continue;
      }
      for (const [event, list] of Object.entries(cfg.hooks)) {
        if (!Array.isArray(list)) {
          errors.push(`${f}: ${event} is not a list, so Copilot rejects the whole file`);
          continue;
        }
        for (const e of list) {
          if (e && e.type !== undefined && e.type !== 'command' && e.type !== 'http') errors.push(`${event}: type must be "command" or "http"`);
          // doc: timeoutSec, "Timeout in seconds. Default: 30".
          if (e && e.timeoutSec !== undefined && !(Number.isInteger(e.timeoutSec) && e.timeoutSec > 0)) errors.push(`${event}: timeoutSec is whole seconds (got ${e.timeoutSec})`);
          const command = e && (process.platform === 'win32' ? e.powershell || e.command : e.bash || e.command);
          handlers.push({ event, matcher: e && e.matcher, command: typeof command === 'string' ? command : null, hook: e });
        }
      }
    }
  }
  return { handlers, errors, files };
}

module.exports = {
  adapter: 'copilot',
  product: 'GitHub Copilot',
  docs: [{ url: REF, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'userPromptSubmitted', preTool: 'preToolUse', postTool: 'postToolUse', stop: 'agentStop' },
  readHooks: readCopilotHooks,
  matches(h, names, event) {
    if (!TOOL_MATCHED.has(event)) return true;
    // doc: compiled as ^(?:PATTERN)$. assumed: postToolUseFailure takes no matcher (not stated).
    return regexMatch(h.matcher, names, { anchored: true });
  },
  // doc: cwd is optional. assumed: the repository folder.
  hookCwd: (w) => w.project,
  // doc: one final JSON object, or nothing ("treated as having produced no output"); exit 2 denies preToolUse.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 is a warning, or a deny before a tool';
    return emptyOrJson(stdout, true);
  },
  payload: {
    // doc: camelCase events give camelCase fields and a numeric timestamp.
    common: (ctx) => ({ sessionId: ctx.session, timestamp: 1765100000000, cwd: ctx.project }),
    prompt(ctx, text) {
      return { ...this.common(ctx), prompt: text };
    },
    preTool(ctx, t) {
      return { ...this.common(ctx), toolName: t.name, toolArgs: t.input };
    },
    postTool(ctx, t) {
      return t.postEvent === 'postToolUseFailure'
        ? { ...this.common(ctx), toolName: t.name, toolArgs: t.input, error: t.error }
        : { ...this.common(ctx), toolName: t.name, toolArgs: t.input, toolResult: { resultType: 'success', textResultForLlm: t.output } };
    },
    // doc: transcriptPath, stopReason "end_turn", stop_hook_active; no final text.
    stop(ctx) {
      return { ...this.common(ctx), transcriptPath: path.join(ctx.project, '.no-transcript.jsonl'), stopReason: 'end_turn', stop_hook_active: false };
    },
  },
  tools: {
    // doc: the tool `edit`. assumed: its toolArgs { path, old_str, new_str } (not stated), as an object (string or object
    // is not stated; the connector test plays the string).
    edit: (ctx, file, before, after) => ({ name: 'edit', names: ['edit'], input: { path: file, old_str: before, new_str: after }, output: 'edited' }),
    // doc: the tool `bash`. assumed: toolArgs { command }; a command that exits non-zero ends in postToolUseFailure with
    // its error (whether a non-zero exit is a failure is not stated).
    shell: (ctx, command, code, output) => (code ? { name: 'bash', names: ['bash'], input: { command }, postEvent: 'postToolUseFailure', error: `exit status ${code}: ${output}` } : { name: 'bash', names: ['bash'], input: { command }, output }),
  },
  expect: { finalText: false, exitCode: false, beforeSnapshot: true, promptText: true, failedCommand: 'flagged' },
  assumed: [
    "edit's toolArgs { path, old_str, new_str } and bash's { command } (Copilot names the tools, not their arguments)",
    'a command that exits non-zero ends in postToolUseFailure with an error (not stated)',
    'postToolUseFailure takes no matcher (the matcher table names preToolUse, postToolUse and permissionRequest)',
    'the hook runs in the repository folder; on Windows the powershell field is played through cmd, as both run `node "<path>" ...` the same',
    "the transcript at transcriptPath is not read by this simulation (its format is not stated); the claim is unconfirmed",
  ],
};
