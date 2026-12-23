// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/** src/promises/words.js — its own file, so the turn-end hook, which prints a turn's report, loads nothing that runs a check. */

/** What a report says beside the claim. */
function laterWords(l) {
  if (l.state === 'held') return `held when checked on ${l.on}`;
  if (l.state === 'broken') return `did not hold: checked on ${l.on}`;
  if (l.state === 'refused') return `due ${l.by}: its check was set by an agent's own command, so it is not run`;
  return l.state === 'due' ? `due since ${l.by}, not checked yet` : `to be checked on ${l.by}`;
}

module.exports = { laterWords };
