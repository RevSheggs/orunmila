// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * trail/index.js — session orchestrator for the complete-trail layer (the glove).
 *
 * Mirrors reconcile/index.js: it loads a session's events, folds in the
 * sentinel-observed disk writes that fall inside each turn's time window (so the
 * trail shows independently-observed touches, not just hook-announced ones), and
 * runs the lineage engine per turn. The output is a session-level trail model
 * that the unified renderer (render/html.js) consumes ALONGSIDE the orunmila
 * reconciliation reports — same events.jsonl, two lenses, one page.
 *
 * "The glove" is the user-facing name for this complete-trail lens (a feature of
 * orunmila, like the Filesystem Sentinel); `trail` is its name in code.
 */

const { readSession, readSentinelWrites, groupByTurn, TYPES } = require('../store/eventlog');
const { lineageForTurn } = require('./lineage');
const { workedIn, workedInOn } = require('../opon/watch/worked-in');

/**
 * Sentinel-observed writes whose ts lands in this turn's hook-event window.
 * Identical correlation rule to reconcile/index.js#sentinelWritesForTurn — the
 * trail must see exactly what the reconciler sees so the two lenses agree.
 *
 * `allSentinel` is the whole log's sentinel writes, read ONCE by the caller and
 * filtered here in-memory. (It defaults to a fresh read so the function stays
 * usable standalone, but trailForSession passes the cached list to avoid an
 * O(turns²) re-parse of events.jsonl on a long session.)
 */
function sentinelWritesForTurn(hookEvents, allSentinel) {
  const pool = allSentinel || readSentinelWrites();
  const stamps = hookEvents.map((e) => e.ts).filter(Boolean).sort();
  if (!stamps.length) return [];
  const fromTs = stamps[0];
  const toTs = stamps[stamps.length - 1];
  return pool.filter((e) => e.ts && e.ts >= fromTs && e.ts <= toTs);
}

/**
 * S6a (H1, H2; 1.2.0): how a turn ended when it was not an ordinary stop, from its turn_end as capture wrote it:
 * `ended_by` (`interrupt` or `stop_failure`), with `error` and `error_details`, or `interrupt`. A recording, so it stays
 * in --facts-only. {} for an ordinary stop or a turn with no end yet, so those turns read exactly as before.
 */
function endingOf(hookEvents) {
  const end = hookEvents.find((e) => e.type === TYPES.TURN_END && typeof e.ended_by === 'string' && e.ended_by);
  if (!end) return {};
  const out = { ended_by: end.ended_by };
  for (const k of ['error', 'error_details']) if (typeof end[k] === 'string' && end[k]) out[k] = end[k];
  if (end.interrupt && typeof end.interrupt === 'object' && !Array.isArray(end.interrupt)) out.interrupt = end.interrupt;
  return out;
}

/** Build the full trail model (the glove) for a session. */
function trailForSession(sessionId) {
  const events = readSession(sessionId);
  const allSentinel = readSentinelWrites(); // one read, reused across every turn
  return buildTrail(sessionId, events, (turnId, hookEvents) => sentinelWritesForTurn(hookEvents, allSentinel));
}

/**
 * The trail model from a session's events, with `sentinelFor(turnId,
 * hookEvents, index, turnIds)` giving each turn's Sentinel writes: today's
 * time window for the event log, the next turn's start for the intake's logs
 * (src/trail/from-marks.js, NF25).
 */
function buildTrail(sessionId, events, sentinelFor, { watchedAt = null, caseFolds = false, walk = true } = {}) {
  const byTurn = groupByTurn(events.filter((e) => e.turn_id)); // sentinel events (turn_id:null) folded per-turn below

  const turns = [];
  const sessionArtifacts = new Map(); // key -> aggregated artifact across the session
  let sentinelWriteCount = 0; // how many independently-observed disk writes fell inside this session's turn windows
  const turnIds = [...byTurn.keys()];

  for (const [turnId, hookEvents] of byTurn) {
    const sentinel = sentinelFor(turnId, hookEvents, turnIds.indexOf(turnId), turnIds);
    sentinelWriteCount += sentinel.length;
    const turnEvents = hookEvents.concat(sentinel);
    const lineage = lineageForTurn(turnEvents);

    const promptEvent = hookEvents.find((e) => e.type === TYPES.USER_PROMPT);
    turns.push({
      turn_id: turnId,
      prompt: promptEvent ? promptEvent.text : '',
      ...lineage,
      ...endingOf(hookEvents),
    });

    // Roll artifacts up to the session level for the file-grid overlay.
    for (const a of lineage.artifacts) {
      const cur = sessionArtifacts.get(a.key) || {
        key: a.key,
        label: a.label,
        path: a.path,
        channels: new Set(),
        touch_count: 0,
        touched_by: new Set(),
        sub_agents: new Set(),
        turns: new Set(),
        any_failed: false,
      };
      cur.touch_count += a.touch_count;
      a.channels.forEach((c) => cur.channels.add(c));
      a.touched_by.forEach((t) => cur.touched_by.add(t));
      (a.sub_agents || []).forEach((s) => cur.sub_agents.add(s));
      cur.turns.add(turnId);
      if (a.any_failed) cur.any_failed = true;
      sessionArtifacts.set(a.key, cur);
    }
    // BG (1.3.0): a command left running in an earlier turn that failed in this one.
    for (const t of lineage.trail) if (t.background_end && t.failed && sessionArtifacts.has(t.key)) sessionArtifacts.get(t.key).any_failed = true;
  }

  const artifacts = [...sessionArtifacts.values()].map((a) => ({
    key: a.key,
    label: a.label,
    path: a.path,
    channels: [...a.channels],
    touch_count: a.touch_count,
    touched_by: [...a.touched_by],
    sub_agents: [...a.sub_agents],
    turn_count: a.turns.size,
    any_failed: a.any_failed,
  }));

  // E4a (1.2.0, Fable's D2): the session's recorded hook events (the recorder's `hook_event` rows: no turn, so no turn
  // above holds them), in log order, each with the turn it fell in or after. A recording, so --facts-only keeps them.
  const hookEvents = events.filter((e) => e.type === TYPES.HOOK_EVENT).map((e) => {
    const h = { ts: e.ts || null, hook: e.hook || null, at_turn: e.at_turn || null };
    for (const k of ['prompt_id', 'permission_mode', 'sub_agent_id', 'sub_agent_type', 'cwd']) if (e[k] != null) h[k] = e[k]; // F6: D4
    h.fields = e.fields && typeof e.fields === 'object' ? e.fields : {};
    return h;
  });

  // Slice 2.1 (Protocol, way A): each folder the agent worked in, how it is known, and (given the watch) whether a watch
  // covered it. On by default (O, 9 Dec); ORUNMILA_WORKED_IN=0 leaves it out (src/opon/watch/worked-in.js). `walk: false`
  // (B1, Fable's check of 2.1): events that carry no working folder (the intake's marks) give no list, never an empty one.
  const workedInList = walk && workedInOn() ? workedIn(events, { watchedAt, caseFolds }) : null;
  return {
    session_id: sessionId,
    generated_at: new Date().toISOString(),
    // Honest signal for a facts-first reader: was the independent disk observer
    // (the Filesystem Sentinel) on for THIS session? Here, from its writes alone;
    // withWatch() below also reads its watch rows (1.4f), as `orunmila trail --json`
    // does, so false means no write and no row shows it watching: the trail is
    // hook-announced touches only. Never left silent; sentinel_writes counts.
    sentinel_active: sentinelWriteCount > 0,
    // 1.4f: how many of the Sentinel's writes fell in this session's turns; withWatch() then reads it active from its
    // watch rows too, so a Sentinel that watched and saw no write is not read as off.
    sentinel_writes: sentinelWriteCount,
    turns,
    artifacts,
    hook_events: hookEvents,
    ...(workedInList ? { worked_in: workedInList } : {}),
    totals: {
      turns: turns.length,
      artifacts: artifacts.length,
      touches: artifacts.reduce((n, a) => n + a.touch_count, 0),
      hook_events: hookEvents.length,
    },
  };
}

/**
 * 1.4f (the 1.2.0 grid sweep's note): `sentinel_active` from the Sentinel's own watch rows as well as its writes: true
 * when it recorded a write in the session's turns, or the session's watch proof (src/opon/watch/proof.js) found a row
 * for the project folder. A watch not read (null) leaves the trail as it was.
 */
function withWatch(trail, watch) {
  if (!watch) return trail;
  // Slice 2.1: the watch's list of folders worked in carries `watched`; the trail's own (no watch) does not.
  return { ...trail, sentinel_active: (trail.sentinel_writes || 0) > 0 || watch.why !== 'no_rows', ...(Array.isArray(watch.worked_in) ? { worked_in: watch.worked_in } : {}) };
}

module.exports = { trailForSession, buildTrail, sentinelWritesForTurn, withWatch };
