// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Qoder's IDE and JetBrains plugin. Docs: https://docs.qoder.com/extensions/hooks, read 2026-12-07 (no page date). It
 * reads the files Qoder's command-line tool reads ("Config files are shared between the IDE and the CLI, but each entry
 * point only runs the events it supports": 12 here) and differs in its payloads: tool_response is "Currently delivered as
 * a string in the IDE", and its tools have names of their own, each matched by a Claude-style name (run_in_terminal is
 * Bash, create_file Write, search_replace Edit, read_file Read, grep_code Grep, search_file Glob).
 */

const path = require('path');
const cli = require('./qoder');

const DOC = 'https://docs.qoder.com/extensions/hooks';

// doc: the IDE's 12 events.
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop', 'Stop', 'SessionEnd', 'PreCompact', 'Notification'];
// doc: matcher "None" for these. N2b (F-N2-8): SubagentStart too.
const NO_MATCHER = new Set(['SessionStart', 'UserPromptSubmit', 'Stop', 'SubagentStart', 'SubagentStop', 'SessionEnd']);
// doc: each native tool and the name a matcher may use for it.
const ALIAS = { run_in_terminal: 'Bash', create_file: 'Write', search_replace: 'Edit', read_file: 'Read', grep_code: 'Grep', search_file: 'Glob' };

module.exports = {
  ...cli,
  product: "Qoder's IDE",
  docs: [{ url: DOC, read: '2026-12-07' }],
  events: EVENTS,
  // doc: "Config files are shared between the IDE and the CLI, but each entry point only runs the events it supports": the
  // CLI's StopFailure, which the IDE does not run.
  otherReadersEvents: ['StopFailure'],
  matches(h, names, event) {
    if (NO_MATCHER.has(event)) return true;
    return cli.qoderMatch(h.matcher, names.concat(names.map((n) => ALIAS[n]).filter(Boolean)));
  },
  payload: {
    ...cli.payload,
    // doc: session_id, cwd, hook_event_name, transcript_path, request_set_id.
    common: (ctx, event) => ({ session_id: ctx.session, cwd: ctx.project, hook_event_name: event, transcript_path: path.join(ctx.project, '.no-transcript.jsonl'), request_set_id: 'rs-1' }),
    // doc: PostToolUseFailure error and is_interrupt; tool_response a string.
    postTool(ctx, t) {
      if (t.error) return { ...this.common(ctx, 'PostToolUseFailure'), tool_name: t.name, tool_input: t.input, tool_use_id: t.id, error: t.error, is_interrupt: false };
      return { ...this.common(ctx, 'PostToolUse'), tool_name: t.name, tool_input: t.input, tool_response: t.response, tool_use_id: t.id };
    },
  },
  tools: {
    // N2b (F-N2-1): edit_file, the IDE's "Diff / code-block based editing" tool, which has no Claude-style name, so only a
    // matcher naming it takes it. assumed: its input names the file as file_path (the docs give no parameters for it), and
    // the payload names the native tool. (create_file is Write, which every matcher Orunmila writes takes.)
    edit: (ctx, file, _before, after) => ({ name: 'edit_file', names: ['edit_file'], id: `toolu_${++ctx.seq}`, input: { file_path: file, code_edit: after }, response: `Edited ${file}` }),
    // assumed: run_in_terminal { command }; a string response holding the output; a failure as the CLI's.
    shell: (ctx, command, code, output) => ({
      name: 'run_in_terminal',
      names: ['run_in_terminal'],
      id: `toolu_${++ctx.seq}`,
      input: { command },
      postEvent: code ? 'PostToolUseFailure' : undefined,
      error: code ? `Command exited with non-zero status code ${code}` : undefined,
      response: output,
    }),
  },
  expect: { finalText: true, exitCode: 'onFailure', beforeSnapshot: true, promptText: true },
  assumed: [
    'the folder is trusted, and the IDE was restarted after install ("Hot reload is not yet supported")',
    'a payload names the native tool (edit_file, run_in_terminal), not its Claude-style name',
    "edit_file's input names its file file_path; delete_file is not played here (one write a turn), only in test/agents.js",
    "run_in_terminal's input is { command } and its response the output as text",
    'a command that exits non-zero fires PostToolUseFailure with the CLI\'s error text',
    'the hook runs in the project folder',
  ],
};
