// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/fs-sentinel/quiet.js — how long a Sentinel waits for a changed file to be quiet before it reads it (QW,
 * 1.3.0; both Sentinels). An editor's save is a burst, read once at its end. A file written again and again with no pause
 * has no end to wait for: it is read a minute after its first change, and each minute it goes on, not only when it stops.
 *
 *   quietIn(quietMs, maxMs, waited) -> ms to wait from this change on; `waited`: ms since the first not yet read
 */

const MAX_WAIT_MS = 60000;

function quietIn(quietMs, maxMs, waited) {
  const max = Number.isInteger(maxMs) && maxMs > 0 ? maxMs : MAX_WAIT_MS;
  return Math.max(0, Math.min(quietMs, max - waited));
}

module.exports = { quietIn, MAX_WAIT_MS };
