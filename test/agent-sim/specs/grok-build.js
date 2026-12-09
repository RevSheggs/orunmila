// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Grok Build's terminal UI (Cursor is now named Grok Build). Docs: https://docs.grok.com/build/features/hooks, read
 * 2026-12-07. Claude Code's group shape under "hooks" in .grok/hooks/*.json (project and ~/.grok/hooks/), seconds,
 * camelCase payloads ("hookEventName, sessionId, cwd, workspaceRoot, and for tool events toolName and toolInput"), and
 * GROK_HOOK_EVENT, GROK_HOOK_NAME, GROK_SESSION_ID and GROK_WORKSPACE_ROOT in every hook's environment. It reads
 * .claude/settings.json and .cursor/hooks.json as well.
 */

const fs = require('fs');
const path = require('path');
const { readJson, groupHandlers, regexMatch, emptyOrJson } = require('../sim');

const REF = 'https://docs.grok.com/build/features/hooks';

// doc: the event list.
const EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'Stop', 'StopFailure', 'Notification', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact'];
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied']);

/** doc: every .json in <project>/.grok/hooks/ and ~/.grok/hooks/; the .claude and .cursor files too (not played here). */
function readGrokHooks(w) {
  const handlers = [];
  const errors = [];
  const files = [];
  for (const dir of [path.join(w.project, '.grok', 'hooks'), path.join(w.user, '.grok', 'hooks')]) {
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
      if (!cfg) continue;
      for (const h of groupHandlers(cfg, 'hooks')) {
        if (h.hook && !['command', 'http'].includes(h.hook.type)) errors.push(`${h.event}: type must be "command" or "http"`);
        // doc: timeouts in seconds; SessionEnd clipped to 60.
        if (h.hook && h.hook.timeout !== undefined && !(typeof h.hook.timeout === 'number' && h.hook.timeout > 0 && h.hook.timeout <= 3600)) errors.push(`${h.event}: timeout is seconds (got ${h.hook.timeout})`);
        handlers.push(h);
      }
    }
  }
  return { handlers, errors, files };
}

module.exports = {
  adapter: 'grok-build',
  product: "Grok Build's terminal UI",
  docs: [{ url: REF, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'UserPromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  readHooks: readGrokHooks,
  matches(h, names, event) {
    if (!TOOL_EVENTS.has(event)) return true;
    // doc: "a regular expression tested against the tool name". assumed: unanchored.
    return regexMatch(h.matcher, names);
  },
  // doc: cwd and workspaceRoot are in the payload. assumed: the hook runs in the project folder.
  hookCwd: (w) => w.project,
  hookEnv: (w) => ({ GROK_HOOK_EVENT: 'x', GROK_HOOK_NAME: 'orunmila', GROK_SESSION_ID: 'sim-grok-build', GROK_WORKSPACE_ROOT: w.project }),
  // doc: exit 2 denies a tool or blocks a prompt; a passive event's stdout is ignored. An observer prints nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 denies or blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    common: (ctx, event) => ({ hookEventName: event, sessionId: ctx.session, cwd: ctx.project, workspaceRoot: ctx.project }),
    // assumed: the prompt's text is `prompt` (the docs list only the common fields).
    prompt(ctx, text) {
      return { ...this.common(ctx, 'UserPromptSubmit'), prompt: text };
    },
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), toolName: t.name, toolInput: t.input };
    },
    // assumed: the result is `toolOutput` text, and a failure names its error (neither is stated).
    postTool(ctx, t) {
      const ev = t.postEvent || 'PostToolUse';
      return { ...this.common(ctx, ev), toolName: t.name, toolInput: t.input, ...(ev === 'PostToolUseFailure' ? { error: t.error } : { toolOutput: t.output }) };
    },
    // doc: no final text is stated for Stop.
    stop(ctx) {
      return this.common(ctx, 'Stop');
    },
  },
  tools: {
    // assumed: the payload names Claude's tools (Edit, Bash) with Claude's inputs; Grok's own names are not stated.
    edit: (ctx, file, before, after) => ({ name: 'Edit', names: ['Edit'], input: { file_path: file, old_string: before, new_string: after }, output: 'edited' }),
    shell: (ctx, command, code, output) => (code ? { name: 'Bash', names: ['Bash'], input: { command }, postEvent: 'PostToolUseFailure', error: `exit status ${code}` } : { name: 'Bash', names: ['Bash'], input: { command }, output }),
  },
  expect: { finalText: false, exitCode: false, beforeSnapshot: true, promptText: true, failedCommand: 'flagged' },
  assumed: [
    'the folder is trusted (/hooks-trust or --trust)',
    "the prompt's text is `prompt`, a tool's result `toolOutput`, a failure's `error` (the docs list only the common fields)",
    "the payload names Claude's tools (Edit, Bash) with Claude's inputs; Grok's own names are not stated",
    'a command that exits non-zero ends in PostToolUseFailure (not stated)',
    'the hook runs in the project folder',
  ],
};
