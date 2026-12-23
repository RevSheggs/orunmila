// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/opon/watch/endings.js: Protocol 1.3.0, step 2.5 (the dye): how a program Orunmila did not start ended (O, 23 Dec
 * 2026). Asked of the system while the program still runs, as an ordinary user, with no administrator rights.
 *
 *   watchEndings(pids, onEnd) -> { stop }: one helper for the programs given. onEnd(pid, how) once for each: { code } as it
 *       exited, { signal } that ended it (macOS and Linux; Windows has no signals, and a program ended by another reads as
 *       its code), or null when that could not be learned. Never after stop()
 *   linuxTells(release) -> whether that Linux says it (6.15 and later)
 *
 * By system: macOS, a kqueue told of the exit with its status (run through the system's own perl; measured 23 Dec 2026 on
 * macOS 26.2); Linux 6.15 and later, a pidfd asked for PIDFD_INFO_EXIT once the program is reaped (perl too, where there is
 * one); Windows, PowerShell holding the process's handle until it ends, then its exit code. The helper only waits: it is
 * given process numbers, and says a number and how it ended.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PERL = '/usr/bin/perl';
// kqueue 362, kevent 363; struct kevent { ident, filter -5 (EVFILT_PROC), flags ADD|ONESHOT, NOTE_EXIT|NOTE_EXITSTATUS, data, udata }
const MAC = `$|=1;my $k=syscall(362);exit 1 if $k<0;my $n=0;for my $p(@ARGV){my $c=pack('Q s S L q Q',$p,-5,0x11,0x84000000,0,0);if(syscall(363,$k,$c,1,0,0,0)<0){print "$p ?\\n"}else{$n++}}while($n>0){my $e="\\0"x32;last if syscall(363,$k,0,0,$e,1,0)<=0;my @f=unpack('Q s S L q Q',$e);print "$f[0] $f[4]\\n";$n--}`;
// pidfd_open 434; readable once it has ended; PIDFD_GET_INFO (64 bytes) with PIDFD_INFO_EXIT (8), which is there once it is reaped. $f is
// declared before the `if`: inside it, perl drops it there, and the program is let go at once (EN3)
const LINUX = `$|=1;my %h;for my $p(@ARGV){my $d=syscall(434,$p+0,0);my $f;if($d<0||!open($f,"<&=",$d)){print "$p ?\\n";next}$h{$p}=$f}while(%h){my $r='';vec($r,fileno($_),1)=1 for values %h;select($r,undef,undef,undef);for my $p(keys %h){next unless vec($r,fileno($h{$p}),1);my $s='?';for(1..50){my $b=pack('Q',8)."\\0"x56;if(defined ioctl($h{$p},0xC040FF0B,$b)&&(unpack('Q',$b)&8)){$s=unpack('l',substr($b,60,4));last}select(undef,undef,undef,0.1)}print "$p $s\\n";delete $h{$p}}}`;
const winScript = (pids) => `$h=@{};foreach($i in ${pids.join(',')}){try{$p=[Diagnostics.Process]::GetProcessById($i);$null=$p.Handle;$h[$i]=$p}catch{[Console]::Out.WriteLine("$i ?")}};while($h.Count){foreach($i in @($h.Keys)){if($h[$i].HasExited){$c='?';try{$c=$h[$i].ExitCode}catch{};[Console]::Out.WriteLine("$i $c");$h.Remove($i)}};Start-Sleep -Milliseconds 250}`;

function linuxTells(release) {
  const [a, b] = String(release).split('.').map((x) => parseInt(x, 10));
  return a > 6 || (a === 6 && b >= 15);
}

const SIGNALS = new Map(Object.entries(os.constants.signals).map(([k, v]) => [v, k]).reverse());
/** What a helper said: Windows gives the code; the others the wait status, a signal in its low seven bits, else the code above them. */
function howOf(word, win) {
  if (!/^-?\d+$/.test(word)) return null;
  const n = Number(word);
  if (win) return { code: n >>> 0 };
  return n & 127 ? { signal: SIGNALS.get(n & 127) || `signal ${n & 127}` } : { code: (n >> 8) & 255 };
}

function watchEndings(pids, onEnd, { platform = process.platform } = {}) {
  const left = new Set(pids);
  const win = platform === 'win32';
  let child = null;
  let stopped = false;
  const say = (pid, how) => {
    if (stopped || !left.delete(pid)) return;
    onEnd(pid, how);
  };
  const rest = () => [...left].forEach((p) => say(p, null));
  let cmd = null;
  if (win) cmd = [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', winScript(pids.map(Number))]];
  else if (platform === 'darwin' || (platform === 'linux' && linuxTells(os.release()))) cmd = fs.existsSync(PERL) ? [PERL, ['-e', platform === 'darwin' ? MAC : LINUX, ...pids.map(String)]] : null;
  if (!cmd) setTimeout(rest, 0);
  else {
    child = spawn(cmd[0], cmd[1], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let text = '';
    child.stdout.on('data', (d) => {
      text += d;
      for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n')) {
        const [pid, word] = text.slice(0, i).trim().split(' ');
        text = text.slice(i + 1);
        say(Number(pid), howOf(word || '', win));
      }
    });
    child.on('error', rest);
    child.on('close', rest);
    child.unref(); // it never keeps the intake running
    if (child.stdout.unref) child.stdout.unref();
  }
  const stop = () => {
    stopped = true;
    if (child) child.kill('SIGKILL');
  };
  return { stop };
}

module.exports = { watchEndings, linuxTells, howOf, HELPERS: { macOS: MAC, Linux: LINUX } };
