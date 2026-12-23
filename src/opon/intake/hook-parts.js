// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/hook-parts.js: the part of an agent's settings file that can change the hooks, as one fingerprint
 * (1.3.0). The hooks sit in the same file as the model, the permissions and the look of the screen, so an everyday change
 * (switching the model, "don't ask again") read as the hooks tampered with.
 *
 *   partsFingerprint(buf)  `sha256:` of the file's settings less NO_BEARING, keys sorted, or null for a file that is not a
 *                          JSON object (what it says is not known). No file (null) says what an empty one does.
 *
 * What is left out is named, and all else counts: `hooks`, `disableAllHooks`, `allowManagedHooksOnly`,
 * `allowedHttpHookUrls`, `sandbox`, `env` and `enabledPlugins`, and any key this version does not know, so a setting
 * Claude Code adds later is tampering until it is known to be none.
 */

const crypto = require('crypto');
const { canonicalize } = require('../../verify/canonical');

const NO_BEARING = new Set([
  '$schema', 'model', 'availableModels', 'modelOverrides', 'effortLevel', 'alwaysThinkingEnabled', 'fastMode', 'fastModePerSessionOptIn',
  'permissions', 'skipDangerousModePermissionPrompt', 'enableAllProjectMcpServers', 'enabledMcpjsonServers', 'disabledMcpjsonServers',
  'theme', 'outputStyle', 'language', 'statusLine', 'spinnerTipsEnabled', 'spinnerTipsOverride', 'spinnerVerbs', 'prefersReducedMotion',
  'terminalProgressBarEnabled', 'showTurnDuration', 'editorMode', 'verbose', 'voiceEnabled', 'companyAnnouncements', 'feedbackSurveyRate',
  'includeCoAuthoredBy', 'attribution', 'respectGitignore', 'autoUpdatesChannel', 'plansDirectory',
]);

function partsFingerprint(buf) {
  let v;
  try {
    v = buf === null ? {} : JSON.parse(buf.toString('utf8'));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
    const left = Object.fromEntries(Object.entries(v).filter(([k]) => !NO_BEARING.has(k)));
    return 'sha256:' + crypto.createHash('sha256').update(canonicalize(left)).digest('hex');
  } catch {
    return null; // not JSON, or not to be written one way (a lone half of a character)
  }
}

module.exports = { partsFingerprint, NO_BEARING };
