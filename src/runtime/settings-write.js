// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/runtime/settings-write.js — AW (1.3.0): an agent's settings file, replaced whole or left as it was. It holds the
 * user's own permissions and hooks beside Orunmila's, and written in place, a stop partway leaves it cut short. So the
 * text is written beside it and renamed over it. What the file is stays as it was: a link is followed, its mode is kept,
 * and one that may not be written is refused, as before. Where a rename would change more than the text (a second name for
 * the file, another owner), or the folder takes no new file (or Windows holds the file open), it is written in place.
 * A full disk is an error and never a reason to write in place: that would empty the file first.
 */

const crypto = require('crypto');
const fs = require('fs');
const { writeFileNow } = require('../store/no-wait');

const IN_PLACE = ['EACCES', 'EPERM', 'EBUSY', 'EROFS'];

const isLink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

function writeSettings(file, settings) {
  const text = JSON.stringify(settings, null, 2);
  let at = file;
  let was = null;
  try {
    if (isLink(file)) at = fs.realpathSync(file);
    was = fs.statSync(at);
  } catch {
    if (isLink(file)) return writeFileNow(file, text); // a link to a file not there yet: made where it points
  }
  if (was) fs.accessSync(at, fs.constants.W_OK);
  if (was && (was.nlink > 1 || (process.getuid && was.uid !== process.getuid()))) return writeFileNow(at, text);
  const tmp = `${at}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx' });
    if (was) fs.chmodSync(tmp, was.mode & 0o777);
    fs.renameSync(tmp, at);
  } catch (e) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* it was never made */
    }
    if (!IN_PLACE.includes(e.code)) throw e;
    writeFileNow(at, text);
  }
  return undefined;
}

module.exports = { writeSettings };
