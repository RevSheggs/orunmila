// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * OpenAI Codex. Docs: https://developers.openai.com/codex/hooks (308 to https://learn.chatgpt.com/docs/hooks), and the
 * generated input schemas in the codex repository (codex-rs/hooks/schema/generated: user-prompt-submit, pre-tool-use,
 * post-tool-use, stop), read 2026-12-07.
 */

const path = require('path');
const { readJson, groupHandlers, regexMatch, emptyOrJson } = require('../sim');

const DOC = 'https://learn.chatgpt.com/docs/hooks';
const SCHEMAS = 'https://github.com/openai/codex/tree/main/codex-rs/hooks/schema/generated';

// doc: 14 events.
const EVENTS = ['SessionStart', 'SessionEnd', 'SubagentStart', 'SubagentStop', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PreModelRequest', 'PostModelRequest', 'PreCompact', 'PostCompact', 'UserPromptSubmit', 'Stop', 'Interrupt'];
// doc: events whose matcher is applied to tool_name; "Matcher: not supported" for UserPromptSubmit, Stop and others.
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse', 'PermissionRequest']);

module.exports = {
  adapter: 'codex',
  product: 'OpenAI Codex',
  docs: [{ url: DOC, read: '2026-12-07' }, { url: SCHEMAS, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'UserPromptSubmit', preTool: 'PreToolUse', postTool: 'PostToolUse', stop: 'Stop' },
  // doc: user $CODEX_HOME/hooks.json or ~/.codex/hooks.json, and a trusted project's .codex/hooks.json, each
  // { hooks: { <Event>: [{ matcher, hooks: [{ type: 'command', command, timeout, commandWindows }] }] } }. (Inline
  // [hooks] in config.toml too; Orunmila writes hooks.json.) The project layer loads once the user trusts it: assumed here.
  readHooks(w) {
    const files = [path.join(w.project, '.codex', 'hooks.json'), path.join(w.user, '.codex', 'hooks.json')];
    const handlers = [];
    const errors = [];
    for (const f of files) {
      const cfg = readJson(f);
      if (!cfg) continue;
      if (cfg.hooks && (typeof cfg.hooks !== 'object' || Array.isArray(cfg.hooks))) errors.push(`${f}: hooks is not an object`);
      for (const h of groupHandlers(cfg, 'hooks')) {
        if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout > 0)) errors.push(`${h.event}: timeout must be whole seconds`);
        handlers.push(h);
      }
    }
    return { handlers, errors, files };
  },
  // doc: matchers are regular expressions on tool_name; "*", "" or none match all. apply_patch is also matched as
  // Edit or Write; Bash also covers exec_command.
  matches(h, names, event) {
    if (!TOOL_EVENTS.has(event)) return true;
    return regexMatch(h.matcher, names);
  },
  // doc: commandWindows (or command_windows) replaces command on Windows.
  commandFor: (h) => (process.platform === 'win32' && h.hook && (h.hook.commandWindows || h.hook.command_windows)) || h.command,
  // doc: commands run with the session cwd as their working folder.
  hookCwd: (w) => w.project,
  // doc: exit 2 blocks. Plain stdout "is added as developer context" for SessionStart and UserPromptSubmit (text put
  // before the model), is "invalid" for Stop ("exit 0 requires JSON"), and JSON with a field an event does not support
  // marks the run failed. An observer says nothing: empty stdout everywhere.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, false);
  },
  payload: {
    // doc (schemas): session_id, transcript_path (string or null), cwd, hook_event_name, model, permission_mode, turn_id.
    common: (ctx, event) => ({ session_id: ctx.session, transcript_path: null, cwd: ctx.project, hook_event_name: event, model: 'gpt-5-codex', permission_mode: 'default', turn_id: 'turn-1' }),
    prompt(ctx, text) {
      return { ...this.common(ctx, 'UserPromptSubmit'), prompt: text };
    },
    // doc (schemas): pre-tool-use also has review_only, tool_target_is_remote and workspace_cwd; post-tool-use the last two.
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), tool_name: t.name, tool_use_id: t.id, tool_input: t.input, review_only: false, tool_target_is_remote: false, workspace_cwd: ctx.project };
    },
    postTool(ctx, t) {
      return { ...this.common(ctx, 'PostToolUse'), tool_name: t.name, tool_use_id: t.id, tool_input: t.input, tool_response: t.response, tool_target_is_remote: false, workspace_cwd: ctx.project };
    },
    // doc (schema): Stop carries stop_hook_active and last_assistant_message.
    stop(ctx, text) {
      return { ...this.common(ctx, 'Stop'), stop_hook_active: false, last_assistant_message: text };
    },
  },
  tools: {
    // doc: file edits are apply_patch, matched as apply_patch, Edit or Write; "apply_patch use[s] tool_input.command".
    // assumed: tool_input.command is the patch text in Codex's patch format, a path relative to the session's folder;
    // tool_response is the model-facing text.
    edit: (ctx, file, _before, _after) => ({
      name: 'apply_patch',
      names: ['apply_patch', 'Edit', 'Write'],
      id: `call_${++ctx.seq}`,
      input: { command: ['*** Begin Patch', `*** Update File: ${path.basename(file)}`, '@@', ' function login(user) {', "+  if (!user) throw new Error('user required');", '   return user;', ' }', '*** End Patch', ''].join('\n') },
      response: `Success. Updated the following files:\nM ${path.basename(file)}\n`,
    }),
    // doc: shell commands are matched as Bash; tool_input.command; PostToolUse "also runs after commands that exit with
    // a non-zero status". source (context.rs, read by the cold verify 2026-12-07): unified exec's tool_response is the
    // rendered output only; the "Process exited with code N" header is the model's, not the hook's. So no exit code.
    shell: (ctx, command, code, output) => ({ name: 'Bash', names: ['Bash'], id: `call_${++ctx.seq}`, input: { command }, response: output }),
  },
  // AS1b: no exit code in a shell call's response (the cold verify, F-AS1-1), so none is expected: Orunmila must record
  // the code as unknown, never invent one.
  expect: { finalText: true, exitCode: false, beforeSnapshot: true, promptText: true },
  assumed: [
    "the project's .codex/ layer is trusted (Codex skips it until the user trusts it with /hooks)",
    "apply_patch's tool_input.command is the patch text, '*** Update File: <path>' with a path relative to the session's folder (from Codex's source, apply_patch.rs, not its docs)",
    "a Bash call's tool_response is its rendered output with no exit code (from Codex's source, context.rs, not its docs, which say only \"model-facing output\")",
  ],
};
