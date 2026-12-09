// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Gemini CLI. Docs: https://geminicli.com/docs/hooks/reference/ (updated 2026-04-10), https://geminicli.com/docs/hooks/
 * (2026-04-13) and https://geminicli.com/docs/reference/tools/ (2026-09-01), read 2026-12-07. The docs' banner says
 * Antigravity CLI replaced Gemini CLI for unpaid users on 2026-06-18; Gemini CLI itself still documents these hooks.
 */

const path = require('path');
const { readJson, groupHandlers, regexMatch, emptyOrJson, ASK } = require('../sim');

const REF = 'https://geminicli.com/docs/hooks/reference/';
const OVERVIEW = 'https://geminicli.com/docs/hooks/';
const TOOLS = 'https://geminicli.com/docs/reference/tools/';

// doc: 11 events, the same list on the overview and the reference.
const EVENTS = ['SessionStart', 'SessionEnd', 'BeforeAgent', 'AfterAgent', 'BeforeModel', 'BeforeToolSelection', 'AfterModel', 'BeforeTool', 'AfterTool', 'PreCompress', 'Notification'];
// doc: tool events take a regex on the tool name; lifecycle events an exact string; "*" or "" match all.
const TOOL_EVENTS = new Set(['BeforeTool', 'AfterTool']);

module.exports = {
  adapter: 'gemini-cli',
  product: 'Gemini CLI',
  docs: [{ url: REF, read: '2026-12-07' }, { url: OVERVIEW, read: '2026-12-07' }, { url: TOOLS, read: '2026-12-07' }],
  events: EVENTS,
  turn: { prompt: 'BeforeAgent', preTool: 'BeforeTool', postTool: 'AfterTool', stop: 'AfterAgent' },
  // doc: project .gemini/settings.json, user ~/.gemini/settings.json (and /etc/gemini-cli/settings.json), each
  // { hooks: { <Event>: [{ matcher, sequential, hooks: [{ type: 'command', command, name, timeout, description }] }] } };
  // timeout in milliseconds, default 60000.
  readHooks(w) {
    const files = [path.join(w.project, '.gemini', 'settings.json'), path.join(w.user, '.gemini', 'settings.json')];
    const handlers = [];
    const errors = [];
    for (const f of files) {
      const cfg = readJson(f);
      if (!cfg) continue;
      if (cfg.hooks && (typeof cfg.hooks !== 'object' || Array.isArray(cfg.hooks))) errors.push(`${f}: hooks is not an object`);
      for (const h of groupHandlers(cfg, 'hooks')) {
        if (h.hook && h.hook.type !== 'command') errors.push(`${h.event}: type must be "command"`);
        if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout >= 1000)) errors.push(`${h.event}: timeout is milliseconds (got ${h.hook.timeout}, under a second)`);
        handlers.push(h);
      }
    }
    return { handlers, errors, files };
  },
  matches(h, names, event) {
    if (TOOL_EVENTS.has(event)) return regexMatch(h.matcher, names);
    return h.matcher === undefined || h.matcher === '' || h.matcher === '*';
  },
  // not stated: the hook's working folder. assumed: the project (GEMINI_PROJECT_DIR).
  hookCwd: (w) => w.project,
  // doc: exit 2 blocks (BeforeAgent erases the prompt; AfterAgent retries). stdout: "silence is mandatory" besides the
  // final JSON; non-JSON stdout is shown as a systemMessage. assumed: empty stdout is allowed and decides nothing.
  checkOutput(event, status, stdout) {
    if (status === 2) return 'exit 2 blocks';
    return emptyOrJson(stdout, true);
  },
  payload: {
    // doc: session_id, transcript_path (absolute path to the transcript JSON), cwd, hook_event_name, timestamp.
    common: (ctx, event) => ({ session_id: ctx.session, transcript_path: path.join(ctx.project, '.no-transcript.json'), cwd: ctx.project, hook_event_name: event, timestamp: '2026-12-07T10:00:00.000Z' }),
    prompt(ctx, text) {
      return { ...this.common(ctx, 'BeforeAgent'), prompt: text };
    },
    // doc: BeforeTool tool_name, tool_input, mcp_context, original_request_name.
    preTool(ctx, t) {
      return { ...this.common(ctx, 'BeforeTool'), tool_name: t.name, tool_input: t.input, original_request_name: t.name };
    },
    // doc: AfterTool adds tool_response { llmContent, returnDisplay, error? }.
    postTool(ctx, t) {
      return { ...this.common(ctx, 'AfterTool'), tool_name: t.name, tool_input: t.input, tool_response: t.response, original_request_name: t.name };
    },
    // doc: AfterAgent prompt, prompt_response, stop_hook_active.
    stop(ctx, text) {
      return { ...this.common(ctx, 'AfterAgent'), prompt: ASK, prompt_response: text, stop_hook_active: false };
    },
  },
  tools: {
    // doc (tools reference): replace { file_path, old_string, new_string, instruction, allow_multiple }. assumed: those
    // are tool_input as hooks see it, file_path absolute.
    edit: (ctx, file, _before, _after) => ({
      name: 'replace',
      names: ['replace'],
      input: { file_path: file, instruction: 'validate the user', old_string: 'function login(user) {\n', new_string: "function login(user) {\n  if (!user) throw new Error('user required');\n", allow_multiple: false },
      response: { llmContent: `Successfully modified file: ${file} (1 replacements).`, returnDisplay: 'diff' },
    }),
    // doc (tools reference): run_shell_command { command, description, dir_path, is_background }. assumed: llmContent is
    // the shell tool's text with an "Exit Code: N" line (the docs do not say how the code is given).
    shell: (ctx, command, code, output) => ({
      name: 'run_shell_command',
      names: ['run_shell_command'],
      input: { command, description: 'run it', dir_path: '.', is_background: false },
      response: { llmContent: `Command: ${command}\nDirectory: (root)\nOutput: ${output}\nError: (none)\nExit Code: ${code}\nSignal: (none)\nBackground PIDs: (none)`, returnDisplay: output },
    }),
  },
  expect: { finalText: true, exitCode: true, beforeSnapshot: true, promptText: true },
  assumed: [
    'BeforeAgent fires once per user prompt and not again on a retry (the docs: "after a user submits a prompt"; AfterAgent "once per turn" is documented)',
    'an empty stdout is allowed and decides nothing (the docs say only that non-JSON is shown as a systemMessage)',
    "the tools reference's parameters are tool_input as hooks see it; file_path is absolute",
    "run_shell_command's llmContent holds an 'Exit Code: N' line (the docs do not say how the code is given)",
    'the hook runs in the project folder; its "sanitized environment" keeps PATH and ORUNMILA_HOME (not stated)',
  ],
};
