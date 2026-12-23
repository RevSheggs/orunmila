// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * transcript.js — defensive JSONL transcript reader (agent-agnostic default).
 *
 * Many agents write a session transcript as JSONL and hand its path to the stop
 * hook. The exact per-line shape varies by agent and version and is rarely a
 * stable contract, so this reader is intentionally liberal: it tries several
 * known shapes ({role,content}, {message:{role,content}}, {type,content}) and a
 * content normalizer (string | array-of-blocks | {text}), falling back to null
 * rather than throwing. An agent with a genuinely different format can ship its
 * own transcript module on its adapter; this is the shared default.
 *
 * If extraction comes back empty on your install:
 *   node bin/orunmila.js debug-transcript <path>
 * dumps the raw lines so you can see what to add to EXTRACTORS.
 */

const fs = require('fs');
const { readFileNow } = require('../store/no-wait');

/** A transcript's text as its parsed lines; a line that is not JSON is skipped. */
function parseLines(text) {
  return String(text)
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function readLines(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return [];
  let text;
  try {
    text = readFileNow(transcriptPath, 'utf8');
  } catch {
    return []; // NP: there, and not to be read (a pipe, no permission): no line, and the hook goes on
  }
  return parseLines(text);
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && (b.type === 'text' || typeof b.text === 'string'))
      .map((b) => b.text || '')
      .join('\n');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return '';
}

const EXTRACTORS = [
  (line) => (line.role && line.content !== undefined ? { role: line.role, text: textOf(line.content) } : null),
  (line) =>
    line.message && line.message.role
      ? { role: line.message.role, text: textOf(line.message.content) }
      : null,
  (line) => (line.type === 'user' || line.type === 'assistant' ? { role: line.type, text: textOf(line.content) } : null),
  // Cursor (CU1, its agent 2026.11.22): { role, message: { content: [blocks] } }, the role outside the message.
  (line) => (typeof line.role === 'string' && line.message && line.message.content !== undefined ? { role: line.role, text: textOf(line.message.content) } : null),
  // Gemini CLI: type 'gemini' = assistant, content + thoughts + toolCalls
  (line) => {
    if (line.type === 'gemini') {
      const parts = [];
      if (line.content) parts.push(String(line.content));
      if (Array.isArray(line.thoughts)) {
        for (const t of line.thoughts) {
          if (t.description) parts.push(t.description);
        }
      }
      if (Array.isArray(line.toolCalls)) {
        for (const tc of line.toolCalls) {
          if (tc.description) parts.push(tc.description);
        }
      }
      return parts.length ? { role: 'assistant', text: parts.join('\n') } : null;
    }
    return null;
  },
];

function normalize(line) {
  for (const extract of EXTRACTORS) {
    const r = extract(line);
    if (r && r.text) return r;
  }
  return null;
}

/** Last assistant text block — the agent's "claim" for the turn. */
function lastAssistantText(transcriptPath) {
  const lines = readLines(transcriptPath).map(normalize).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].role === 'assistant') return lines[i].text;
  }
  return '';
}

/** Last user text block — the original ask this turn is responding to. */
function lastUserText(transcriptPath) {
  const lines = readLines(transcriptPath).map(normalize).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].role === 'user') return lines[i].text;
  }
  return '';
}

/**
 * W5 (fix round 3, R3-D23): what the transcript holds of the last turn besides its text: each thinking block (its text
 * where the transcript keeps it; a redacted one, or one whose text is empty, has none), each tool call, and whether its
 * result came back. The turn is every line after the last prompt from a person (a user line with text and no tool
 * result); a sub-agent's lines (isSidechain) are not the turn's. Field names are Claude Code's (message.content blocks:
 * thinking, redacted_thinking, tool_use, tool_result); another agent's transcript gives zero counts, not an error.
 *   turnBlocks(transcriptPath) -> { thinking, thinking_with_text, thinking_texts: [string], tool_uses, tool_results,
 *                                   without_result: [tool_use ids] } | null (no transcript, or no prompt in it)
 * The texts are returned raw: the caller redacts them before anything is kept (src/capture/core.js).
 */
function blocksOf(line) {
  const c = line.message && line.message.content !== undefined ? line.message.content : line.content;
  return Array.isArray(c) ? c.filter((b) => b && typeof b === 'object') : [];
}
function roleOf(line) {
  if (line.message && typeof line.message.role === 'string') return line.message.role;
  if (typeof line.role === 'string') return line.role;
  return line.type;
}
function isPersonPrompt(line) {
  if (roleOf(line) !== 'user') return false;
  const c = line.message && line.message.content !== undefined ? line.message.content : line.content;
  if (typeof c === 'string') return c.trim() !== '';
  const bs = blocksOf(line);
  return bs.some((b) => b.type === 'text') && !bs.some((b) => b.type === 'tool_result');
}
/** The main thread's lines (a sub-agent's, isSidechain, left out) and the index of its last prompt from a person (-1: none). */
function lastTurnIn(parsed) {
  const lines = parsed.filter((l) => typeof l === 'object' && l.isSidechain !== true);
  let start = -1;
  for (let i = lines.length - 1; i >= 0 && start === -1; i--) if (isPersonPrompt(lines[i])) start = i;
  return { lines, start };
}
function lastTurnOf(transcriptPath) {
  return lastTurnIn(readLines(transcriptPath));
}
function turnBlocks(transcriptPath) {
  const { lines, start } = lastTurnOf(transcriptPath);
  if (start === -1) return null;
  const out = { thinking: 0, thinking_with_text: 0, thinking_texts: [], tool_uses: 0, tool_results: 0, without_result: [] };
  const uses = [];
  const results = new Set();
  for (const line of lines.slice(start + 1)) {
    for (const b of blocksOf(line)) {
      if (b.type === 'thinking' || b.type === 'redacted_thinking') {
        out.thinking++;
        if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) {
          out.thinking_with_text++;
          out.thinking_texts.push(b.thinking);
        }
      } else if (b.type === 'tool_use') {
        out.tool_uses++;
        if (typeof b.id === 'string') uses.push(b.id);
      } else if (b.type === 'tool_result') {
        out.tool_results++;
        if (typeof b.tool_use_id === 'string') results.add(b.tool_use_id);
      }
    }
  }
  out.without_result = uses.filter((id) => !results.has(id));
  return out;
}

/**
 * H1 (1.2.0): the last turn's own last assistant text, for a turn whose hook carries no final text (Claude Code's
 * Interrupt). The turn is what turnBlocks reads: every main-thread line after the last prompt from a person. '' when
 * the turn has no assistant text yet (stopped before any); null with no transcript or no prompt from a person in it.
 * Never an earlier turn's text, which lastAssistantText can return. The transcript can still lag the turn (N10), so the
 * caller marks what this returns unconfirmed.
 */
function turnTextIn({ lines, start }) {
  if (start === -1) return null;
  for (let i = lines.length - 1; i > start; i--) {
    const n = normalize(lines[i]);
    if (n && n.role === 'assistant') return n.text;
  }
  return '';
}
function turnAssistantText(transcriptPath) {
  return turnTextIn(lastTurnOf(transcriptPath));
}
/**
 * S5a (D-S5-READ): the same, given the transcript's text: the intake reads the bytes itself, through readRegular with a
 * cap (src/opon/intake/router.js), so this reader opens no file.
 */
function turnAssistantTextOf(text) {
  return turnTextIn(lastTurnIn(parseLines(text)));
}

module.exports = { readLines, parseLines, lastTurnIn, normalize, lastAssistantText, lastUserText, turnBlocks, turnAssistantText, turnAssistantTextOf };
