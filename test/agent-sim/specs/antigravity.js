// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * Google Antigravity (App, CLI and IDE share one hooks.json). Docs: https://antigravity.google/docs/hooks, read
 * 2026-12-07. Its hooks differ from Claude Code's in four ways that matter to an observer: the prompt is no event of its
 * own (PreInvocation fires before every model call, each carrying lastUserInput); PreToolUse and Stop require a decision
 * in their JSON answer; PostToolUse carries no result, only an `error` string when the tool failed; and no payload
 * carries the agent's final message.
 */

const path = require('path');
const { readJson, regexMatch, ASK } = require('../sim');

const DOC = 'https://antigravity.google/docs/hooks';

// doc: the six supported events.
const EVENTS = ['SessionStart', 'PreToolUse', 'PostToolUse', 'PreInvocation', 'PostInvocation', 'Stop'];
// doc: PreToolUse and PostToolUse take [{ matcher, hooks: [handler] }]; the others a bare list of handlers ("the matcher
// is ignored").
const GROUPED = new Set(['PreToolUse', 'PostToolUse']);

function parse(stdout) {
  const s = String(stdout || '').trim();
  if (!s) return { empty: true };
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? { value: v } : { bad: `printed ${JSON.stringify(s.slice(0, 80))}, not a JSON object` };
  } catch {
    return { bad: `printed text that is not JSON: ${JSON.stringify(s.slice(0, 80))}` };
  }
}

module.exports = {
  adapter: 'antigravity',
  product: 'Google Antigravity',
  docs: [{ url: DOC, read: '2026-12-07' }],
  events: EVENTS,
  // PreInvocation is both the turn's prompt and every later model call (beforeModel). No pre-tool hook: PreToolUse needs a
  // decision ("Required"), which an observer must not give.
  turn: { prompt: 'PreInvocation', beforeModel: 'PreInvocation', preTool: null, postTool: 'PostToolUse', stop: 'Stop' },
  // doc: workspace .agents/hooks.json, global ~/.gemini/config/hooks.json, each { "<hook name>": { enabled?, "<Event>": [...] } }.
  // Handler: { type?: "command", command, timeout?: seconds (default 30) }.
  readHooks(w) {
    const files = [path.join(w.project, '.agents', 'hooks.json'), path.join(w.user, '.gemini', 'config', 'hooks.json')];
    const handlers = [];
    const errors = [];
    for (const f of files) {
      const cfg = readJson(f);
      if (!cfg) continue;
      for (const [name, block] of Object.entries(cfg)) {
        if (!block || typeof block !== 'object' || Array.isArray(block)) {
          errors.push(`${f}: "${name}" is not a hook block`);
          continue;
        }
        if (block.enabled === false) continue;
        for (const [event, list] of Object.entries(block)) {
          if (event === 'enabled') continue;
          if (!Array.isArray(list)) {
            handlers.push({ event, command: null, malformed: `${name}.${event} is not a list` });
            continue;
          }
          for (const item of list) {
            if (GROUPED.has(event)) {
              if (!item || !Array.isArray(item.hooks)) {
                handlers.push({ event, command: null, malformed: `${name}.${event}: a group with no hooks list` });
                continue;
              }
              for (const h of item.hooks) handlers.push({ event, matcher: item.matcher, command: h && h.command, hook: h });
            } else {
              if (item && Array.isArray(item.hooks)) handlers.push({ event, command: null, malformed: `${name}.${event} takes handlers directly, not matcher groups` });
              else handlers.push({ event, command: item && item.command, hook: item });
            }
          }
        }
      }
      for (const h of handlers) if (h.hook && h.hook.timeout !== undefined && !(Number.isInteger(h.hook.timeout) && h.hook.timeout > 0)) errors.push(`${h.event}: timeout must be whole seconds`);
    }
    return { handlers, errors, files };
  },
  // doc: tool-name matchers are compared verbatim, regular expressions such as "run_command|read_file"; "" or "*" all.
  matches(h, names, event) {
    if (!GROUPED.has(event)) return true;
    return regexMatch(h.matcher, names, { anchored: true });
  },
  // not stated: the hook process's working folder ("cwd" in the payload is the agent's, "not the hook process's").
  hookCwd: (w) => w.project,
  // doc: answers are JSON on stdout. PreToolUse and Stop require `decision`; on Stop, "continue" keeps the agent running.
  // PostToolUse answers "an empty JSON object {}". PreInvocation's terminationBehavior "terminate" stops before the model call.
  checkOutput(event, status, stdout) {
    if (status !== 0) return null; // the engine reports the exit itself; exit codes are not documented
    const r = parse(stdout);
    if (r.bad) return r.bad;
    if (event === 'PreToolUse') return 'an observer must not answer PreToolUse: it takes a decision';
    if (event === 'Stop') {
      if (r.empty || typeof r.value.decision !== 'string') return 'Stop requires a decision and got none';
      if (r.value.decision === 'continue') return 'Stop answered "continue": the agent would not stop';
      return null;
    }
    if (r.empty) return `${event}: printed nothing where the docs ask for JSON`;
    if (event === 'PreInvocation' && r.value.terminationBehavior === 'terminate') return 'PreInvocation answered terminate';
    if (r.value.injectSteps) return `${event}: injected steps into the conversation`;
    return null;
  },
  payload: {
    // doc: conversationId, workspacePaths, transcriptPath, artifactDirectoryPath, modelName, lastUserInput, hookEventName, cwd.
    common: (ctx, event) => ({ conversationId: ctx.session, workspacePaths: [ctx.project], transcriptPath: path.join(ctx.project, '.no-transcript.jsonl'), artifactDirectoryPath: path.join(ctx.project, '.artifacts'), modelName: 'gemini-3-pro', lastUserInput: ASK, hookEventName: event, cwd: ctx.project }),
    // doc: PreInvocation adds invocationNum (0-indexed) and initialNumSteps.
    prompt(ctx) {
      ctx.invocation = 0;
      return { ...this.common(ctx, 'PreInvocation'), invocationNum: 0, initialNumSteps: 0 };
    },
    beforeModel(ctx) {
      ctx.invocation = (ctx.invocation || 0) + 1;
      return { ...this.common(ctx, 'PreInvocation'), invocationNum: ctx.invocation, initialNumSteps: ctx.invocation * 2 };
    },
    preTool(ctx, t) {
      return { ...this.common(ctx, 'PreToolUse'), toolCall: { id: t.id, name: t.name, args: t.input }, stepIdx: ctx.seq };
    },
    // doc: PostToolUse adds toolCall, stepIdx and `error` ("Empty if successful"); no result.
    postTool(ctx, t) {
      return { ...this.common(ctx, 'PostToolUse'), toolCall: { id: t.id, name: t.name, args: t.input }, stepIdx: ctx.seq, error: t.error || '' };
    },
    // doc: Stop adds executionNum, terminationReason, error, fullyIdle, continuationActive; no final message.
    stop(ctx) {
      return { ...this.common(ctx, 'Stop'), executionNum: 0, terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false };
    },
  },
  tools: {
    // doc: edit_file { Path, Target, Replacement, ArtifactMetadata }. assumed: Path is absolute; Target occurs once.
    edit: (ctx, file) => ({ name: 'edit_file', names: ['edit_file'], id: `toolu_${++ctx.seq}`, input: { Path: file, Target: '  return user;\n', Replacement: "  if (!user) throw new Error('user required');\n  return user;\n" } }),
    // doc: run_command { CommandLine, WaitMsBeforeAsync, ... }; a failed call's error, e.g. "exit status 1".
    shell: (ctx, command, code) => ({ name: 'run_command', names: ['run_command'], id: `toolu_${++ctx.seq}`, input: { CommandLine: command, WaitMsBeforeAsync: 5000 }, error: code ? `exit status ${code}` : '' }),
  },
  // No final text in any payload; no exit code (a failure is flagged by `error`); the before-state of an edit_file is rebuilt
  // from its Target and Replacement.
  expect: { finalText: false, exitCode: false, failedCommand: 'flagged', beforeSnapshot: true, promptText: true },
  assumed: [
    'a command that exits non-zero fires PostToolUse with error set (the docs\' example error is "exit status 1")',
    'edit_file replaces Target once, with Path absolute, so the file before is the file after with Replacement put back to Target',
    "Stop's decision may be any value but \"continue\" to let the stop happen (the docs name only \"continue\")",
    'a different lastUserInput while a turn is open is a message sent mid-turn, which stays with that turn (the docs call lastUserInput "the most recent user prompt" and say nothing of mid-turn messages or when invocationNum resets)',
    'when several Stop hooks answer, another hook\'s "continue" still keeps the agent running whatever Orunmila answers (the docs do not say how their decisions combine)',
    'a hook runs in the project folder (the docs do not say)',
  ],
  // On the page and not played (AS3b, Fable's check): a Stop with continuationActive true or executionNum above 0 (a
  // continuation another hook asked for), and plugin hooks.json files. A continuation's PreInvocation repeats the ask, so
  // it opens a turn with that ask again.
  notPlayed: ['continuationActive and executionNum > 0 on Stop', 'plugin hooks.json locations'],
};
