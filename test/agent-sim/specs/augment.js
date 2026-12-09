// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Augment's command-line agent, Auggie (1.x, prerelease). Docs: https://docs.augmentcode.com/cli/hooks.md, read
 * 2026-12-07. Claude Code's group shape under "hooks" in .augment/settings.json, timeouts in milliseconds, a
 * case-insensitive regex matcher, lowercase tool names (bash, write, edit), PromptSubmit (not UserPromptSubmit) with
 * `user_prompt`, conversation_id (no session_id), and a Stop that carries the final text only when the group's metadata
 * asks for it (includeConversationData: conversation.agentTextResponse). Stop cannot block. No exit code is given.
 */

const path = require('path');
const { readJson, groupHandlers, emptyOrJson } = require('../sim');

const HOOKS = 'https://docs.augmentcode.com/cli/hooks.md';

// doc: the seven events.
const EVENTS = ['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'SessionEnd', 'PromptSubmit', 'Notification'];
const MATCHED = new Set(['PreToolUse', 'PostToolUse']);

/** doc: <workspace>/.augment/settings.local.json, <workspace>/.augment/settings.json, ~/.augment/settings.json, all read. */
function readAugmentHooks(w) {
  const files = [path.join(w.project, '.augment', 'settings.local.json'), path.join(w.project, '.augment', 'settings.json'), path.join(w.user, '.augment', 'settings.json')];
  const handlers = [];
  const errors = [];
  for (const f of files) {
    const cfg = readJson(f);
    if (!cfg) continue;
    for (const h of groupHandlers(cfg, 'hooks')) {
      if (h.hook && h.hook.type !== 'command') errors.push(`${h.event}: type must be "command"`);
      // doc: "Timeout in milliseconds (default: 60000ms)". Under a second is a unit mistake (seconds).
      if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout >= 1000)) errors.push(`${h.event}: timeout is milliseconds (got ${h.hook.timeout})`);
      handlers.push(h);
    }
  }
  return { handlers, errors, files };
}

module.exports = {
  adapter: 'augment',
  product: "Augment's Auggie",
  docs: [{ url: HOOKS, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'PromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  readHooks: readAugmentHooks,
  matches(h, names, event) {
    if (!MATCHED.has(event)) return true;
    // doc: "Pattern to match tool names (case-insensitive). Supports regex patterns."; omitted defaults to ".*".
    // assumed: unanchored (the docs' MCP note: "Use the $ anchor ... to avoid partial matches").
    const m = h.matcher === undefined || h.matcher === null || h.matcher === '' ? '.*' : String(h.matcher);
    try {
      const re = new RegExp(m, 'i');
      return names.some((n) => re.test(String(n)));
    } catch {
      return false;
    }
  },
  hookCwd: (w) => w.project,
  // doc: exit 2 blocks PreToolUse only; plain stdout is shown to the user (but for SessionStart). An observer prints
  // nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    // doc: hook_event_name, hook_type, cwd, conversation_id, workspace_roots.
    common: (ctx, event) => ({ hook_event_name: event, hook_type: event, cwd: ctx.project, conversation_id: ctx.session, workspace_roots: [ctx.project] }),
    prompt(ctx, text) {
      return { ...this.common(ctx, 'PromptSubmit'), user_prompt: text };
    },
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), tool_name: t.name, tool_input: t.input, is_mcp_tool: false };
    },
    // doc: tool_output (if successful), tool_error, tool_result, tool_is_error, file_changes (write and edit).
    postTool(ctx, t) {
      return { ...this.common(ctx, 'PostToolUse'), tool_name: t.name, tool_input: t.input, is_mcp_tool: false, ...t.response };
    },
    // doc: agent_stop_cause; with the group's metadata includeConversationData, conversation { userPrompt,
    // agentTextResponse, agentCodeResponse, timestamp }. So the payload is built per hook, from its own group.
    stop(ctx, text) {
      const base = { ...this.common(ctx, 'Stop'), agent_stop_cause: 'end_turn' };
      return (h) => (h.group && h.group.metadata && h.group.metadata.includeConversationData === true ? { ...base, conversation: { userPrompt: 'x', agentTextResponse: text, agentCodeResponse: [], timestamp: '2026-12-07T00:00:00Z' } } : base);
    },
  },
  tools: {
    // doc: write, with file_changes [{ path, changeType, content, oldContent }]. assumed: write's input { path, content }.
    edit: (ctx, file, before, after) => ({ name: 'write', names: ['write'], input: { path: file, content: after }, response: { tool_output: 'ok', tool_is_error: false, file_changes: [{ path: file, changeType: 'edit', content: after, oldContent: before }] } }),
    // doc: bash { command }. assumed: a command that exits non-zero gives tool_is_error true and tool_error (no code).
    shell: (ctx, command, code, output) => ({ name: 'bash', names: ['bash'], input: { command }, response: code ? { tool_error: output, tool_is_error: true } : { tool_output: output, tool_is_error: false } }),
  },
  expect: { finalText: true, exitCode: false, beforeSnapshot: true, promptText: true, failedCommand: 'flagged' },
  assumed: [
    "write's input is { path, content } (the docs give only edit's path and edits)",
    'a command that exits non-zero gives tool_is_error true (no exit code is given)',
    'a matcher is unanchored (only the MCP note implies it)',
    "the final text needs includeConversationData in the Stop group's metadata, as the docs give it; Orunmila sets it",
  ],
};
