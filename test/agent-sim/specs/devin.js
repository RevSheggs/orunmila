// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Devin's command-line tool (Devin CLI, Devin Local; Windsurf's hooks page redirects to it). Docs:
 * https://docs.devin.ai/cli/extensibility/hooks/overview.md and .../hooks/lifecycle-hooks.md, read 2026-12-07. Claude
 * Code's group shape; the project file .devin/hooks.v1.json "is the hooks object" (no wrapper key); lowercase tool names
 * (exec, write, edit, apply_patch); tool_response { success, output, error }. No payload carries cwd, a transcript path or
 * the final text (Stop has only stop_hook_active). Devin also reads .claude/settings.json's hooks by default.
 */

const path = require('path');
const { readJson, groupHandlers, regexMatch, emptyOrJson } = require('../sim');

const OVERVIEW = 'https://docs.devin.ai/cli/extensibility/hooks/overview.md';
const LIFECYCLE = 'https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks.md';

// doc: the eight events.
const EVENTS = ['PreToolUse', 'PostToolUse', 'PermissionRequest', 'UserPromptSubmit', 'Stop', 'PostCompaction', 'SessionStart', 'SessionEnd'];
// doc: a matcher applies to PreToolUse, PostToolUse and PermissionRequest only.
const MATCHED = new Set(['PreToolUse', 'PostToolUse', 'PermissionRequest']);

/**
 * doc: .devin/hooks.v1.json (no wrapper key), .devin/config.json and .devin/config.local.json ("hooks" key), searched
 * from the working folder up to the repository root; the user's ~/.config/devin/config.json, on Windows %APPDATA%\devin\config.json ("hooks" key; read 2026-12-23). The .claude
 * files are read too; Orunmila's Claude Code hooks are not installed in this simulation, so they are not played.
 */
function readDevinHooks(w) {
  const handlers = [];
  const errors = [];
  const flatFile = path.join(w.project, '.devin', 'hooks.v1.json');
  const keyed = [path.join(w.project, '.devin', 'config.json'), path.join(w.project, '.devin', 'config.local.json'), process.platform === 'win32' ? path.join(w.env.APPDATA, 'devin', 'config.json') : path.join(w.user, '.config', 'devin', 'config.json')];
  const add = (list) => {
    for (const h of list) {
      if (h.hook && !['command', 'prompt'].includes(h.hook.type)) errors.push(`${h.event}: type must be "command" or "prompt"`);
      // doc: "Timeout in seconds (optional)".
      if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout > 0 && h.hook.timeout <= 3600)) errors.push(`${h.event}: timeout is seconds (got ${h.hook.timeout})`);
      if (!MATCHED.has(h.event) && h.matcher !== undefined && h.matcher !== '') errors.push(`${h.event}: takes no matcher`);
      handlers.push(h);
    }
  };
  const flat = readJson(flatFile);
  if (flat) add(groupHandlers(flat, null));
  for (const f of keyed) {
    const cfg = readJson(f);
    if (cfg) add(groupHandlers(cfg, 'hooks'));
  }
  return { handlers, errors, files: [flatFile, ...keyed] };
}

module.exports = {
  adapter: 'devin',
  product: "Devin's command-line tool",
  docs: [{ url: OVERVIEW, read: '2026-12-07' }, { url: LIFECYCLE, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'UserPromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  readHooks: readDevinHooks,
  matches(h, names, event) {
    if (!MATCHED.has(event)) return true;
    // doc: a regular expression on tool_name, unanchored ("exec" matches tool names containing exec); "" or omitted, all.
    return regexMatch(h.matcher, names);
  },
  // not stated: the hook's working folder (DEVIN_PROJECT_DIR names the project root). assumed: the project folder.
  hookCwd: (w) => w.project,
  hookEnv: (w) => ({ DEVIN_PROJECT_DIR: w.project }),
  // doc: exit 0 continues, exit 2 blocks; JSON on stdout is read for decisions and additionalContext. An observer
  // prints nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    // doc: session_id ("Stable id for the agent session"), prompt_id ("Per-turn id"); hook_event_name in its example.
    common: (ctx, event) => ({ session_id: ctx.session, prompt_id: 'p1', hook_event_name: event }),
    prompt(ctx, text) {
      return { ...this.common(ctx, 'UserPromptSubmit'), prompt: text };
    },
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), tool_name: t.name, tool_input: t.input };
    },
    postTool(ctx, t) {
      return { ...this.common(ctx, 'PostToolUse'), tool_name: t.name, tool_input: t.input, tool_response: t.response };
    },
    // doc: Stop has stop_hook_active only.
    stop(ctx) {
      return { ...this.common(ctx, 'Stop'), stop_hook_active: false };
    },
  },
  tools: {
    // doc: the tool `write`. assumed: its input { file_path, content } (not stated) and its response.
    edit: (ctx, file, _before, after) => ({ name: 'write', names: ['write'], input: { file_path: file, content: after }, response: { success: true, output: 'written', error: null } }),
    // doc: exec { command, shell_id }; tool_response { success, output, error }. assumed: a command that exits non-zero
    // fires PostToolUse with success false and an error text (not stated; no code is given).
    shell: (ctx, command, code, output) => ({
      name: 'exec',
      names: ['exec'],
      input: { command, shell_id: 's1' },
      response: code ? { success: false, output, error: `exit status ${code}` } : { success: true, output, error: null },
    }),
  },
  // No final text and no transcript; no code stated; a failure is flagged by success false.
  expect: { finalText: false, exitCode: false, beforeSnapshot: true, promptText: true, failedCommand: 'flagged' },
  assumed: [
    "write's input is { file_path, content } (Devin names the tool, not its parameters)",
    'a command that exits non-zero fires PostToolUse with success false (whether PostToolUse fires on a failure is not stated)',
    'the hook runs in the project folder through a shell that can run `node "<path>" ...` (neither is stated)',
    "Orunmila's Claude Code hooks are not in .claude/settings.json here; where they are, Devin runs them too and they step aside for Devin's own",
  ],
};
