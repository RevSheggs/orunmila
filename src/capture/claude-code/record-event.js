#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * record-event.js — the Claude Code recorder (1.2.0, all 34 hooks, E2; LD438).
 *
 * Thin wrapper over src/capture/core.js. Binds the 'record' phase (one hook_event row per event, the fields
 * src/capture/hook-event.js keeps) to the 'claude-code' adapter. `install` wires it, with `async: true`, to each of the
 * 26 events the six capture hooks do not take (src/capture/claude-events.js, RECORDED). It prints nothing.
 */

const { runHook } = require('../core');
const { getAdapter } = require('../agents');

runHook('record', getAdapter('claude-code'));
