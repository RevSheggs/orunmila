// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/capture/sleep-meter.js — how long the computer slept (1.3.0). While it sleeps nothing runs: no agent, no change, no
 * heartbeat. A heartbeat missing for that long is not a hole in the record, and one missing while the computer was
 * awake is. The two are told apart from the system's own counters, never from the length of the hole alone.
 *
 *   createSleepMeter({ platform, cpus, uptime })  (each for tests; the system's own unless given)
 *     .look(monoNs)  reads the counters and gives { ms, clockMs }, totals since the first look: how long the computer
 *                    slept, and how much of that the monotonic clock counted (all of it, or none, by the system and the
 *                    Node version). To be called often: a sleep is measured from the look before it.
 *   sleptDetail(now, before)  the fields a heartbeat carries for the sleep between two looks: { slept_ms, slept_on_clock },
 *                    or {} for under a second
 *   sleptWords(ms)   the one sentence the report and the pages give
 *
 * Two ways to see a sleep, by whether the monotonic clock ran on through it:
 *   it stopped (Linux; macOS under an older Node): the time since the system started grew by more than the clock did
 *   it ran on (macOS, Windows): the clock grew by more than the busiest-counted processor did. Every processor's
 *     counters (idle time included) grow with the time awake and stand still in a sleep. The most any one counted is
 *     used, so a processor switched off for a while never makes time awake look like sleep.
 * A program stopped or starved while the computer is awake is no sleep by either.
 */

const os = require('os');

const NS_PER_MS = 1000000n;
const LEAST_MS = 1000; // a shorter sleep is not told from the counters' own steps
const COARSE_MS = 2000; // the time since the start is given in whole seconds on some systems

function createSleepMeter({ platform = process.platform, cpus = os.cpus, uptime = os.uptime } = {}) {
  let last = null;
  const total = { ms: 0, clockMs: 0 };
  const read = (monoNs) => {
    let ran = [];
    let up = null;
    try {
      if (platform !== 'linux') ran = cpus().map((c) => Object.values(c.times).reduce((a, b) => a + b, 0));
    } catch {
      /* not given: no sleep is told from it */
    }
    try {
      up = uptime() * 1000;
    } catch {
      /* as above */
    }
    return { mono: BigInt(monoNs), ran, up };
  };
  function look(monoNs) {
    const now = read(monoNs);
    if (last !== null && now.mono >= last.mono) {
      const clock = Number((now.mono - last.mono) / NS_PER_MS);
      const off = now.up !== null && last.up !== null ? now.up - last.up - clock : 0;
      if (off >= COARSE_MS) total.ms += off;
      else if (clock >= LEAST_MS && now.ran.length && now.ran.length === last.ran.length) {
        const slept = clock - Math.max(...now.ran.map((x, i) => x - last.ran[i]));
        if (slept >= LEAST_MS && slept <= clock) {
          total.ms += slept;
          total.clockMs += slept;
        }
      }
    }
    last = now;
    return { ...total };
  }
  return { look };
}

function sleptDetail(now, before) {
  const ms = Math.floor(now.ms - before.ms);
  return ms >= LEAST_MS ? { slept_ms: ms, slept_on_clock: now.clockMs > before.clockMs } : {};
}

function sleptWords(ms) {
  const min = Math.round(ms / 60000);
  const [h, m] = [Math.floor(min / 60), min % 60];
  const long = min < 1 ? 'under a minute' : [h ? `${h} h` : null, m ? `${m} min` : null].filter(Boolean).join(' ');
  return `The computer slept for ${long} during this session. Nothing runs while it sleeps, so that time is no gap in the watch.`;
}

module.exports = { createSleepMeter, sleptDetail, sleptWords };
