// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

const fs = require('fs');
const path = require('path');

// Capture the alias while it still refers to the observed file. Replaying a
// receipt must not depend on where a workspace link points later.
function fileAlias(filePath, cwd) {
  try {
    if (!path.isAbsolute(filePath) && !cwd) return {};
    const resolved = fs.realpathSync.native(path.isAbsolute(filePath) ? filePath : path.resolve(cwd, filePath));
    if (resolved !== filePath) return { resolved_path: resolved };
  } catch {
    // Removed or inaccessible files keep the original spelling.
  }
  return {};
}

module.exports = { fileAlias };
