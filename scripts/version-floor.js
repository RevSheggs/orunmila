#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * scripts/version-floor.js — F7 (Fable's round 2, N1): refuses a publish whose package.json version is below the first
 * version of any hook script it ships (SCRIPT_SINCE in src/runtime/install.js). Install's refusal (F3) and status's
 * advice both read the version number: a copy holding a newer script under an older number would defeat both.
 * Runs first in prepublishOnly. Exit 0 at or above every floor; exit 1 below one, or when the version cannot be read.
 *
 *   node scripts/version-floor.js [--package <package.json>]
 */

const fs = require('fs');
const path = require('path');
const { SCRIPT_SINCE } = require('../src/runtime/install');
const { compareVersions, SEMVER } = require('../src/runtime/update');

const i = process.argv.indexOf('--package');
const file = i === -1 ? path.join(__dirname, '..', 'package.json') : process.argv[i + 1];
let version;
try {
  version = JSON.parse(fs.readFileSync(file, 'utf8')).version;
} catch (e) {
  console.error(`Refusing to publish: ${file} could not be read (${e.message}).`);
  process.exit(1);
}
if (typeof version !== 'string' || !SEMVER.test(version)) {
  console.error(`Refusing to publish: package.json's version (${JSON.stringify(version)}) is not a version this check reads.`);
  process.exit(1);
}
const below = Object.entries(SCRIPT_SINCE).filter(([, since]) => compareVersions(version, since) < 0);
if (below.length) {
  for (const [rel, since] of below) console.error(`Refusing to publish: package.json says ${version}, below ${since}, the first version to ship ${rel}.`);
  console.error('Raise the version in package.json (and the changelog\'s heading) before publishing.');
  process.exit(1);
}
console.log(`version floor: ${version} is at or above the first version of each of the ${Object.keys(SCRIPT_SINCE).length} hook script(s) SCRIPT_SINCE names.`);
