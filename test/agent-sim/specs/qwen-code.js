// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Qwen Code. Docs: https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/ and the tools pages under
 * https://qwenlm.github.io/qwen-code-docs/en/developers/tools/ (each "Last updated on November 13, 2026"), read
 * 2026-12-07. Its hooks take Claude Code's shape: groups of command handlers in settings.json, JSON on stdin, exit 2
 * blocks, and Stop carries last_assistant_message. Its tools are Gemini CLI's lineage (write_file, edit,
 * run_shell_command), with their own parameter names.
 */

const path = require('path');
const { readJson, groupHandlers, emptyOrJson } = require('../sim');

const DOC = 'https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/';
const TOOLS = 'https://qwenlm.github.io/qwen-code-docs/en/developers/tools/introduction/';

// doc: 23 events.
const EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'UserPromptSubmit', 'UserPromptExpansion', 'SessionStart', 'SessionEnd', 'SessionDelete', 'MessageDisplay', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'Notification', 'PermissionRequest', 'PermissionDenied', 'TodoCreated', 'TodoCompleted', 'InstructionsLoaded', 'FileChanged'];
// doc: these ignore matchers.
const NO_MATCHER = new Set(['PostToolBatch', 'UserPromptSubmit', 'Stop', 'SessionDelete', 'TodoCreated', 'TodoCompleted', 'MessageDisplay']);

/**
 * doc: "matcher is a regular expression"; "", "*" and ".*" match all; an exact match is tried first; in a list joined
 * by |, entries match exactly unless the whole matcher starts with ^ or (; otherwise an unanchored regular expression
 * ("read" also matches read_file).
 */
function qwenMatch(matcher, names) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*' || matcher === '.*') return true;
  const m = String(matcher);
  if (names.some((n) => n === m)) return true;
  if (!m.startsWith('^') && !m.startsWith('(') && m.includes('|')) return m.split('|').some((part) => names.includes(part));
  try {
    const re = new RegExp(m);
    return names.some((n) => re.test(String(n)));
  } catch {
    return false;
  }
}

module.exports = {
  adapter: 'qwen-code',
  product: 'Qwen Code',
  docs: [{ url: DOC, read: '2026-12-07' }, { url: TOOLS, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'UserPromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  // doc: project .qwen/settings.json and the user's ~/.qwen/settings.json ("`userSettings` to `~/.qwen/settings.json`",
  // N1b, Fable's check); { hooks: { <Event>: [{ matcher, sequential, hooks: [{ type: 'command', command, name, timeout,
  // async, env, shell }] }] }, disableAllHooks? }; timeout in seconds, default 60 (a value of 1000 or more is still read
  // as milliseconds). StopFailure "Runs instead of `Stop`" on an API error or a loop_detected stop (not played here: the
  // turn it closes has no final text; test/agents.js N1b holds it).
  readHooks(w) {
    const files = [path.join(w.project, '.qwen', 'settings.json'), path.join(w.user, '.qwen', 'settings.json')];
    const handlers = [];
    const errors = [];
    for (const f of files) {
      const cfg = readJson(f);
      if (!cfg) continue;
      if (cfg.disableAllHooks === true) continue;
      if (cfg.hooks && (typeof cfg.hooks !== 'object' || Array.isArray(cfg.hooks))) errors.push(`${f}: hooks is not an object`);
      for (const h of groupHandlers(cfg, 'hooks')) {
        if (h.hook && h.hook.type !== 'command') errors.push(`${h.event}: type must be "command"`);
        if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout > 0 && h.hook.timeout < 1000)) errors.push(`${h.event}: timeout is seconds (got ${h.hook.timeout}; 1000 or more is read as milliseconds)`);
        if (h.hook && h.hook.shell !== undefined && !['bash', 'powershell'].includes(h.hook.shell)) errors.push(`${h.event}: shell must be "bash" or "powershell"`);
        handlers.push(h);
      }
    }
    return { handlers, errors, files };
  },
  matches(h, names, event) {
    if (NO_MATCHER.has(event)) return true;
    return qwenMatch(h.matcher, names);
  },
  // not stated: the hook's working folder. assumed: the project ($QWEN_PROJECT_DIR).
  hookCwd: (w) => w.project,
  // doc: exit 2 blocks. Plain stdout "is added to model context" on SessionStart, UserPromptSubmit and
  // UserPromptExpansion and "kept as a system message on other events". An observer prints nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    // doc: session_id, transcript_path, cwd, hook_event_name, timestamp, permission_mode, prompt_id (turn events).
    common: (ctx, event) => ({ session_id: ctx.session, transcript_path: path.join(ctx.project, '.no-transcript.jsonl'), cwd: ctx.project, hook_event_name: event, timestamp: '2026-12-07T10:00:00.000Z', permission_mode: 'default', prompt_id: 'p-1' }),
    // doc: UserPromptSubmit prompt (and an optional submitted_prompt).
    prompt(ctx, text) {
      return { ...this.common(ctx, 'UserPromptSubmit'), prompt: text };
    },
    // doc: PreToolUse tool_name, tool_input, tool_use_id.
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), tool_name: t.name, tool_input: t.input, tool_use_id: t.id };
    },
    // doc: PostToolUse adds tool_response (an object; its keys are not stated) and duration_ms.
    postTool(ctx, t) {
      return { ...this.common(ctx, 'PostToolUse'), tool_name: t.name, tool_input: t.input, tool_response: t.response, tool_use_id: t.id, duration_ms: 12 };
    },
    // doc: Stop stop_hook_active, last_assistant_message, context_usage, context_limit, background_tasks, crons.
    stop(ctx, text) {
      return { ...this.common(ctx, 'Stop'), stop_hook_active: false, last_assistant_message: text, context_usage: 1000, context_limit: 128000, background_tasks: [], crons: [] };
    },
  },
  tools: {
    // doc (file system tools): edit { file_path, old_string, new_string, replace_all }. assumed: file_path absolute;
    // tool_response's shape (the Gemini CLI lineage's llmContent and returnDisplay).
    edit: (ctx, file, _before, _after) => ({
      name: 'edit',
      names: ['edit'],
      id: `call_${++ctx.seq}`,
      input: { file_path: file, old_string: 'function login(user) {\n', new_string: "function login(user) {\n  if (!user) throw new Error('user required');\n", replace_all: false },
      response: { llmContent: `Successfully modified file: ${file} (1 replacements).`, returnDisplay: 'diff' },
    }),
    // doc (shell tool): run_shell_command { command, description, directory, is_background }. Not stated: how a hook
    // sees the exit code. assumed: tool_response carries the output and no code, and a non-zero exit still fires
    // PostToolUse (PostToolUseFailure, with `error`, may fire instead; Orunmila hooks both).
    shell: (ctx, command, code, output) => ({
      name: 'run_shell_command',
      names: ['run_shell_command', 'Bash'],
      id: `call_${++ctx.seq}`,
      input: { command, description: 'run it', is_background: false },
      response: { llmContent: output, returnDisplay: output },
    }),
  },
  expect: { finalText: true, exitCode: false, beforeSnapshot: true, promptText: true },
  assumed: [
    'project hooks are approved in Qwen Code (unapproved ones are not loaded; -p and --acp never ask)',
    "tool_response holds the tool's text as llmContent and returnDisplay, or as result_display, with no exit code unless an `Exit Code: N` line states one (its keys are not stated)",
    'a command that exits non-zero fires PostToolUse (PostToolUseFailure is documented for failed tool calls, without saying a non-zero exit is one)',
    'file_path is absolute; the hook runs in the project folder with the default shell able to run `node "<path>" ...`',
  ],
};
