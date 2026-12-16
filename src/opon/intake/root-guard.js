// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/intake/root-guard.js — WB1 (step 1.1 of the 2026-12-16 plan, the watch budget): whether a session's folder
 * is too broad for the Sentinel to watch. On 10 Dec one line on the intake's command channel named `/tmp` as a
 * session's folder; the Sentinel walked it and held every file under it in memory, and the machine ran out. A session
 * folder comes from the payload, so it is judged before anything walks it: the Sentinel's watch, the baseline snapshot
 * and the closeout's rescan all skip a refused folder, and a gap names why (router.js).
 *
 *   refusedRoot(root, { home, tmp, orunmilaHome, platform, env, caseInsensitive, alsoAs }) -> null | { why, words }
 *     root          the session's folder, as a real path
 *     home          the user's home folder (real path); tmp, the temp folders (each spelling: os.tmpdir() and its real path)
 *     orunmilaHome  the folder Orunmila keeps its records in: watching one that holds it would feed the watch its own writes
 *     platform      process.platform; 'win32' judges Windows paths (path.win32), any other POSIX paths
 *     env           for Windows' own folders (SystemRoot, ProgramFiles, ProgramFiles(x86), ProgramData)
 *     caseInsensitive  compare folded; by default on macOS and Windows, whose usual file systems ignore case
 *     alsoAs        other spellings of the same folder (W-D10: on Windows, its long form when it came in the short 8.3 form)
 *   why: 'root' (the file system's root, a drive's or a share's on Windows), 'home', 'above_home', 'records', 'temp'
 *   (the temp folder itself; a folder inside it is watched), 'system' (a system folder; for a few, anything inside it too).
 *
 * The router's tooBroad (W2) is a different rule: it refuses the project itself, for folders followed outside it.
 */

const path = require('path');

const POSIX_TEMP = ['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/dev/shm'];
// Refused as the folder itself: a project may live inside one (/usr/local/src/app, /opt/app).
const POSIX_SYSTEM = ['/bin', '/boot', '/cores', '/etc', '/home', '/lib', '/lib32', '/lib64', '/media', '/mnt', '/nix', '/opt', '/private', '/private/etc', '/private/var', '/root', '/run', '/sbin', '/snap', '/srv', '/usr', '/usr/bin', '/usr/lib', '/usr/local', '/usr/sbin', '/usr/share', '/var', '/Applications', '/Library', '/Network', '/Users', '/Volumes'];
// Refused with everything inside: the system's own volume, and the kernel's views (reading them can block or never end).
const POSIX_SYSTEM_TREES = ['/System', '/proc', '/sys', '/dev', '/nix/store'];
const WIN_SYSTEM_NAMES = ['Users', 'ProgramData', 'Program Files', 'Program Files (x86)'];
const WIN_SYSTEM_TREE_NAMES = ['Windows', '$Recycle.Bin', 'System Volume Information'];

const WORDS = {
  root: "the file system's root",
  home: 'your home folder',
  above_home: 'a folder that holds your home folder',
  records: 'the folder Orunmila keeps its records in, or one that holds it or lies inside it',
  temp: 'the temporary folder itself (a folder inside it is watched)',
  system: 'a system folder',
};

function refusedRoot(root, { home = null, tmp = [], orunmilaHome = null, platform = process.platform, env = {}, caseInsensitive, alsoAs = [] } = {}) {
  const win = platform === 'win32';
  const P = win ? path.win32 : path.posix;
  const folds = caseInsensitive === undefined ? win || platform === 'darwin' : caseInsensitive;
  const norm = (p) => {
    let r = P.resolve(String(p));
    const top = P.parse(r).root;
    while (r.length > top.length && (r.endsWith('/') || (win && r.endsWith('\\')))) r = r.slice(0, -1);
    return folds ? r.toLowerCase() : r;
  };
  const holds = (outer, inner) => {
    const o = norm(outer);
    const i = norm(inner);
    if (i === o) return true;
    const top = P.parse(o).root;
    return i.startsWith(o === top ? o : o + P.sep);
  };
  const isSame = (a, b) => norm(a) === norm(b);
  const verdict = (why) => ({ why, words: WORDS[why] });
  const spellings = [root, ...alsoAs].filter((x) => typeof x === 'string' && x);
  const valid = (x) => typeof x === 'string' && x.length > 0;
  for (const r of spellings) {
    if (norm(r) === norm(P.parse(P.resolve(r)).root)) return verdict('root');
  }
  for (const r of spellings) {
    if (valid(home) && isSame(r, home)) return verdict('home');
    if (valid(home) && holds(r, home)) return verdict('above_home');
  }
  for (const r of spellings) {
    if (valid(orunmilaHome) && (holds(r, orunmilaHome) || holds(orunmilaHome, r))) return verdict('records');
  }
  const temps = [...(Array.isArray(tmp) ? tmp : [tmp]), ...(win ? [env.TEMP, env.TMP, env.SystemRoot && P.join(env.SystemRoot, 'Temp')] : POSIX_TEMP)].filter(valid);
  for (const r of spellings) if (temps.some((t) => isSame(r, t))) return verdict('temp');
  for (const r of spellings) {
    if (win) {
      const drive = P.parse(P.resolve(r)).root;
      const exact = [...WIN_SYSTEM_NAMES.map((n) => P.join(drive, n)), env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData].filter(valid);
      const trees = [...WIN_SYSTEM_TREE_NAMES.map((n) => P.join(drive, n)), env.SystemRoot].filter(valid);
      if (exact.some((s) => isSame(r, s)) || trees.some((s) => holds(s, r))) return verdict('system');
    } else if (POSIX_SYSTEM.some((s) => isSame(r, s)) || POSIX_SYSTEM_TREES.some((s) => holds(s, r))) {
      return verdict('system');
    }
  }
  return null;
}

module.exports = { refusedRoot };
