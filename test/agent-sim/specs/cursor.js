// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Cursor, now Grok Build (its changelog, 2026-12-07: "Cursor is now Grok Build"), agents window: the control spec.
 * Docs: https://docs.grok.com/build/agents-window/hooks (cursor.com/docs/hooks 308-redirects there), read 2026-12-07.
 * Orunmila's Cursor adapter was measured on real sessions (CU1, test/cursor.js), so this spec passing shows a spec built
 * from the docs agrees with what the agent was measured to send.
 */

const path = require('path');
const { readJson, emptyOrJson } = require('../sim');

const DOC = 'https://docs.grok.com/build/agents-window/hooks';

// doc: the 21 events, verbatim.
const EVENTS = ['sessionStart', 'sessionEnd', 'preToolUse', 'postToolUse', 'postToolUseFailure', 'subagentStart', 'subagentStop', 'beforeShellExecution', 'afterShellExecution', 'beforeMCPExecution', 'afterMCPExecution', 'beforeReadFile', 'afterFileEdit', 'beforeSubmitPrompt', 'preCompact', 'stop', 'afterAgentResponse', 'afterAgentThought', 'beforeTabFileRead', 'afterTabFileEdit', 'workspaceOpen'];

module.exports = {
  adapter: 'cursor',
  product: 'Grok Build (was Cursor)',
  docs: [{ url: DOC, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'beforeSubmitPrompt', preTool: 'preToolUse', postTool: 'postToolUse', stop: 'afterAgentResponse' },
  // doc: project <root>/.cursor/hooks.json and user ~/.cursor/hooks.json, { version: 1, hooks: { <event>: [{ command }] } }.
  readHooks(w) {
    const files = [path.join(w.project, '.cursor', 'hooks.json'), path.join(w.user, '.cursor', 'hooks.json')];
    const handlers = [];
    const errors = [];
    for (const f of files) {
      const cfg = readJson(f);
      if (!cfg) continue;
      if (cfg.version !== 1) errors.push(`${f}: version is not 1`);
      for (const [event, list] of Object.entries(cfg.hooks || {})) {
        if (!Array.isArray(list)) {
          handlers.push({ event, command: null, malformed: `${event} is not a list` });
          continue;
        }
        for (const h of list) handlers.push({ event, matcher: h && h.matcher, command: h && h.command });
      }
    }
    return { handlers, errors, files };
  },
  // doc: a matcher filters by tool name; none matches all.
  matches(h, names) {
    if (!h.matcher) return true;
    return names.some((n) => new RegExp(h.matcher).test(n));
  },
  // doc: project hooks run from the project root.
  hookCwd: (w) => w.project,
  // doc: exit 0 with JSON stdout, exit 2 blocks (same as permission "deny"). The before-hooks' stdout is a decision;
  // assumed (measured CU1): an empty answer decides nothing, and afterAgentResponse's stdout is not read.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    if (/^before|^preToolUse$|^stop$|^subagentStart$/.test(event)) return emptyOrJson(stdout, true);
    return null;
  },
  payload: {
    // doc: the common input of every hook.
    common: (ctx, event) => ({ conversation_id: ctx.session, generation_id: `gen-${ctx.session}`, model: 'default', model_id: 'default', hook_event_name: event, cursor_version: '2026.12.07', workspace_roots: [ctx.project], user_email: null, transcript_path: null }),
    // assumed (measured CU1): beforeSubmitPrompt carries `prompt` and `attachments`.
    prompt(ctx, text) {
      return { ...this.common(ctx, 'beforeSubmitPrompt'), prompt: text, attachments: [] };
    },
    // doc: preToolUse tool_name, tool_input, tool_use_id, cwd, agent_message.
    preTool(ctx, t) {
      return { ...this.common(ctx, 'preToolUse'), tool_name: t.name, tool_input: t.input, tool_use_id: t.id, cwd: ctx.project, agent_message: '' };
    },
    // doc: postToolUse tool_name, tool_input, tool_output ("JSON-stringified result payload"), tool_use_id, cwd, duration.
    postTool(ctx, t) {
      return { ...this.common(ctx, 'postToolUse'), tool_name: t.name, tool_input: t.input, tool_output: JSON.stringify(t.output), tool_use_id: t.id, cwd: ctx.project, duration: 12 };
    },
    // doc: afterAgentResponse { text }.
    stop(ctx, text) {
      return { ...this.common(ctx, 'afterAgentResponse'), text };
    },
  },
  tools: {
    // doc: the tool names Write and Shell. assumed (measured CU1): Write's input { file_path, content }.
    edit: (ctx, file, before, after) => ({ name: 'Write', names: ['Write'], id: `call-${++ctx.seq}`, input: { file_path: file, content: after }, output: { file_path: file, success: true } }),
    // doc: the example tool_output for Shell, {"exitCode":0,"stdout":...}. assumed: Shell's input { command }; a command
    // that exits non-zero is still a tool that ran, so postToolUse (postToolUseFailure is for error, timeout, denial).
    shell: (ctx, command, code, output) => ({ name: 'Shell', names: ['Shell'], id: `call-${++ctx.seq}`, input: { command }, output: { exitCode: code, stdout: output } }),
  },
  expect: { finalText: true, exitCode: true, beforeSnapshot: true, promptText: true },
  assumed: [
    'beforeSubmitPrompt carries `prompt` (measured CU1; not on the page)',
    "Write's tool_input is { file_path, content } (measured CU1)",
    "Shell's tool_input is { command }; a non-zero exit fires postToolUse, not postToolUseFailure",
    'an empty stdout from a before-hook decides nothing (measured CU1)',
  ],
};
