// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Qoder's command-line tool (qodercli). Docs: https://docs.qoder.com/cli/hooks, https://docs.qoder.com/cli/hooks-reference
 * and https://docs.qoder.com/cli/settings, read 2026-12-07 (no page shows a date). Its hooks take Claude Code's shape:
 * groups of command handlers under "hooks" in settings.json, snake_case JSON on stdin, exit 2 blocks, and Stop carries
 * last_assistant_message. A failed tool fires PostToolUseFailure with an `error` text. Qoder's IDE reads the same files
 * and differs in its payloads: ./qoder-ide.js.
 */

const path = require('path');
const { readJson, groupHandlers, emptyOrJson } = require('../sim');

const HOOKS = 'https://docs.qoder.com/cli/hooks';
const REFERENCE = 'https://docs.qoder.com/cli/hooks-reference';
const SETTINGS = 'https://docs.qoder.com/cli/settings';

// doc (the usage page's event reference, and four more in the reference page's table).
const EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'PreCompact', 'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'Notification', 'InstructionsLoaded', 'ConfigChange', 'CwdChanged', 'FileChanged', 'WorktreeCreate', 'WorktreeRemove', 'Elicitation', 'ElicitationResult', 'TaskCreated', 'TaskCompleted', 'TeammateIdle', 'Setup'];
// doc: the events whose matcher column is "—".
const NO_MATCHER = new Set(['UserPromptSubmit', 'Stop', 'CwdChanged', 'WorktreeCreate', 'WorktreeRemove']);

/**
 * doc: a matcher "Omitted or "*"" matches every tool; otherwise an exact value, values separated by "|", or a "Regular
 * expression". assumed (anchoring is not stated): Claude Code's rule, which these words follow: a matcher of only letters,
 * digits, _ and | is a list of exact names; anything else is an unanchored regular expression.
 */
function qoderMatch(matcher, names) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
  const m = String(matcher);
  if (names.some((n) => n === m)) return true;
  if (/^[A-Za-z0-9_|]+$/.test(m)) return m.split('|').some((part) => names.includes(part));
  try {
    const re = new RegExp(m);
    return names.some((n) => re.test(String(n)));
  } catch {
    return false;
  }
}

/**
 * doc: ~/.qoder/settings.json, <project>/.qoder/settings.json and <project>/.qoder/settings.local.json, "loaded and merged
 * together (hooks for the same event do not override each other)"; project files apply only in a trusted folder
 * (security.folderTrust.enabled, on by default). Entry: { type: "command", command, timeout (seconds), shell ("bash" or
 * "powershell"), ... }.
 */
function readQoderHooks(w) {
  const files = [path.join(w.user, '.qoder', 'settings.json'), path.join(w.project, '.qoder', 'settings.json'), path.join(w.project, '.qoder', 'settings.local.json')];
  const handlers = [];
  const errors = [];
  for (const f of files) {
    const cfg = readJson(f);
    if (!cfg) continue;
    if (cfg.hooks && (typeof cfg.hooks !== 'object' || Array.isArray(cfg.hooks))) errors.push(`${f}: hooks is not an object`);
    for (const h of groupHandlers(cfg, 'hooks')) {
      if (h.hook && h.hook.type !== 'command') errors.push(`${h.event}: type must be "command"`);
      // doc: seconds; the CLI's default is 600. A larger value is a unit mistake (milliseconds).
      if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout > 0 && h.hook.timeout <= 600)) errors.push(`${h.event}: timeout is seconds (got ${h.hook.timeout})`);
      if (h.hook && h.hook.shell !== undefined && !['bash', 'powershell'].includes(h.hook.shell)) errors.push(`${h.event}: shell must be "bash" or "powershell"`);
      handlers.push(h);
    }
  }
  return { handlers, errors, files };
}

module.exports = {
  adapter: 'qoder',
  product: "Qoder's command-line tool",
  docs: [{ url: HOOKS, read: '2026-12-07' }, { url: REFERENCE, read: '2026-12-07' }, { url: SETTINGS, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'UserPromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  readHooks: readQoderHooks,
  matches(h, names, event) {
    if (NO_MATCHER.has(event)) return true;
    return qoderMatch(h.matcher, names);
  },
  // not stated: the hook's working folder ($QODER_PROJECT_DIR is "Working directory of the current project"). assumed: it.
  hookCwd: (w) => w.project,
  // doc: exit 2 blocks; exit 0's stdout "is parsed": JSON, or plain text, which SessionStart and UserPromptSubmit add to
  // the conversation. An observer prints nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    // doc: session_id, transcript_path, cwd, hook_event_name, permission_mode (agent_id and agent_type inside a subagent).
    common: (ctx, event) => ({ session_id: ctx.session, transcript_path: path.join(ctx.project, '.no-transcript.jsonl'), cwd: ctx.project, hook_event_name: event, permission_mode: 'default' }),
    // doc: UserPromptSubmit `prompt`.
    prompt(ctx, text) {
      return { ...this.common(ctx, 'UserPromptSubmit'), prompt: text };
    },
    // doc: PreToolUse tool_name, tool_input, tool_use_id.
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), tool_name: t.name, tool_input: t.input, tool_use_id: t.id };
    },
    // doc: PostToolUse adds tool_response, "an object whose shape depends on the tool"; PostToolUseFailure has no
    // tool_response and adds error, error_type and is_interrupt.
    postTool(ctx, t) {
      if (t.error) return { ...this.common(ctx, 'PostToolUseFailure'), tool_name: t.name, tool_input: t.input, tool_use_id: t.id, error: t.error, error_type: 'execution_failed', is_interrupt: false };
      return { ...this.common(ctx, 'PostToolUse'), tool_name: t.name, tool_input: t.input, tool_response: t.response, tool_use_id: t.id };
    },
    // doc: Stop stop_hook_active, last_assistant_message.
    stop(ctx, text) {
      return { ...this.common(ctx, 'Stop'), stop_hook_active: false, last_assistant_message: text };
    },
  },
  tools: {
    // doc (PostToolUse's example): Write { file_path, content }, its response { success: true, bytes_written }.
    edit: (ctx, file, _before, after) => ({ name: 'Write', names: ['Write'], id: `toolu_${++ctx.seq}`, input: { file_path: file, content: after }, response: { success: true, bytes_written: Buffer.byteLength(after) } }),
    // doc: Bash { command }; a failure is PostToolUseFailure, as its example: error "Command exited with non-zero status
    // code 1". assumed: a non-zero exit always fires PostToolUseFailure with that text, and a passing run's response is
    // Claude Code's { stdout, stderr, interrupted } (its shape is not stated).
    shell: (ctx, command, code, output) => ({
      name: 'Bash',
      names: ['Bash'],
      id: `toolu_${++ctx.seq}`,
      input: { command },
      postEvent: code ? 'PostToolUseFailure' : undefined,
      error: code ? `Command exited with non-zero status code ${code}` : undefined,
      response: { stdout: output, stderr: '', interrupted: false },
    }),
  },
  // A code is stated only for a failure, in PostToolUseFailure's error text.
  expect: { finalText: true, exitCode: 'onFailure', beforeSnapshot: true, promptText: true },
  assumed: [
    'the folder is trusted, so project settings apply (security.folderTrust.enabled is on by default)',
    'a matcher of plain names joined by | is a list of exact names (the docs name "|"-separated values and regular expressions, not which wins)',
    'a command that exits non-zero fires PostToolUseFailure, its error reading "Command exited with non-zero status code N" (the docs\' example, not a stated rule)',
    "a passing Bash call's tool_response is { stdout, stderr, interrupted } (the docs say its shape depends on the tool)",
    'the hook runs in the project folder, through a shell that can run `node "<path>" ...` (bash -c, or PowerShell)',
    'a turn that ends on an error fires StopFailure ("when the Agent stops unexpectedly due to an error"), and may fire Stop too (not stated); Orunmila hooks both, and the second ending, carrying the same last_assistant_message, is skipped (N2b)',
  ],
  // For ./qoder-ide.js.
  qoderMatch,
  readQoderHooks,
};
