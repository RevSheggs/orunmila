// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/support.js — DOC6 (Phase 7; brief v4 lines 727-733): how far each agent adapter is supported, stated
 * plainly, in one place, so the docs, `orunmila report` and a later test run read the same words. Not loaded by any
 * hook (capture's code is unchanged by it).
 *
 *   SUPPORT                 adapter id -> { status: 'supported' | 'experimental', words }
 *   supportOf(id)           that entry, or { status: 'none', words } for an agent with no adapter
 *   experimentalNote(id, label)  the line a session report opens with for an experimental adapter's session, or null
 *
 * Cursor's line is set from the result of the brief's real-session tests (test 49, CU2).
 */

const { renamedAgent } = require('./agents');

const SAMPLE = 'experimental: built, tested only with sample data; results may be wrong';
// AD3 (agent adapters round, 2026-12-07): an adapter rebuilt from its agent's hook docs and played through the imitation
// (test/agent-sim) passes against those docs; only a real session shows the agent does what its docs say.
const SIMULATED = 'experimental: tested against a simulation built from its hook documentation (read 2026-12-07); not yet run on a real session';
// G6 (1.2.2's grid sweep): Antigravity's adapter was fixed from one user's real session (#38, Windows 10 Pro) and its docs
// read again on 2026-12-16 (src/capture/agents.js), so its words say so.
const ANTIGRAVITY = "experimental: tested against a simulation built from its hook documentation (read 2026-12-16), and fixed from one user's report of a real session on Windows 10 Pro (#38); Orunmila's own tests have not run it on a real session";
// AS4: an agent with no hooks Orunmila can use; install writes nothing and names the Sentinel.
const SENTINEL_ONLY = (label) => `experimental, sentinel only (${label} has no hooks Orunmila can use; orunmila watch-fs records its file changes); results may be wrong`;

const SUPPORT = {
  'claude-code': { status: 'supported', words: 'fully supported, tested on real sessions' },
  // CU2 (test 49, 2026-11-28, session b4096a3b): four real sessions in Cursor's command-line agent 2026.11.22, every
  // check right and the false claim caught, after CU1. The editor's agent was not run.
  // CG1 (LD394, 2026-11-28, session 946e60e0): the Closeout Gate run in a real session of the same agent, a block answered
  // as an automatic follow-up message that the agent then acted on.
  // AS5 (2026-12-07): Cursor is now named Grok Build (its changelog); its Agents Window hooks page,
  // https://docs.grok.com/build/agents-window/hooks (cursor.com/docs/hooks 308-redirects there; read 2026-12-07,
  // F-AS4-9), describes the same .cursor/hooks.json, version 1. Grok Build's Terminal UI reads .grok/hooks/, and reads
  // Claude Code's (.claude/settings.json) and Cursor's (.cursor/hooks.json) hook files as well (N2b, F-N2-6: its hooks
  // page, docs.grok.com/build/features/hooks, read 2026-12-07).
  cursor: { status: 'supported', words: "supported, tested on real sessions in Cursor's command-line agent (test 49): the Stain Map, and the Closeout Gate, whose block arrives as an automatic follow-up message (advice is not shown); the editor's agent reads the same hooks file, not yet run there; Cursor is now named Grok Build, and its hooks page (read 2026-12-07) describes the same file" },
  'gemini-cli': { status: 'experimental', words: SIMULATED },
  codex: { status: 'experimental', words: SIMULATED },
  antigravity: { status: 'experimental', words: ANTIGRAVITY },
  'qwen-code': { status: 'experimental', words: SIMULATED },
  qoder: { status: 'experimental', words: SIMULATED },
  junie: { status: 'experimental', words: `${SIMULATED}; its install writes to your user file, so it reaches every project (orunmila uninstall --agent junie takes it out)` },
  factory: { status: 'experimental', words: SIMULATED },
  // DJ (1.3.0): from its hook docs (read 2026-12-07); the first real session settles both.
  devin: { status: 'experimental', words: `${SIMULATED}; the adapter is for Devin's command-line tool and for Devin Local in Devin Desktop (Windsurf's name since June 2026), which its docs say runs the same hooks (read 2026-12-23), though not while a workspace is open in Restricted Mode; those hooks give no closing message and no exit code, so a claim is not read and a passing test is not proven` },
  augment: { status: 'experimental', words: SIMULATED },
  copilot: { status: 'experimental', words: SIMULATED },
  'grok-build': { status: 'experimental', words: SIMULATED },
  generic: { status: 'experimental', words: SAMPLE },
  // AS4b (Fable's check): Continue's command-line tool has hooks in Claude Code's shape in its source, not its docs.
  continue: { status: 'experimental', words: "experimental, sentinel only (Continue is no longer maintained, its repository says (read 2026-12-23); its editor extensions have no hooks, and the hooks in its command-line tool, cn, are not in its docs: cn reads Claude Code's hook files, so Claude Code's install may record it, not yet run; orunmila watch-fs records its file changes); results may be wrong" },
  aider: { status: 'experimental', words: SENTINEL_ONLY('Aider') },
};

function supportOf(id) {
  if (Object.prototype.hasOwnProperty.call(SUPPORT, String(id || ''))) return SUPPORT[id];
  return { status: 'none', words: renamedAgent(id) || 'no adapter exists' };
}

function experimentalNote(id, label = id) {
  const s = supportOf(id);
  return s.status === 'experimental' ? `Experimental adapter (${label}): ${s.words}.` : null;
}

module.exports = { SUPPORT, supportOf, experimentalNote };
