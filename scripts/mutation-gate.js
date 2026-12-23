// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * scripts/mutation-gate.js — proves the 0.2.2 security tests, and the tests of
 * Phase 1's new modules (NF72), can fail.
 *
 * A test that stays green when its fix is undone guards nothing, and that is
 * silent everywhere else in the suite. So each mutant below undoes one fix in
 * a throwaway copy of the repo (never in the working tree), runs its suite
 * there (`test`, or test/secure.js when it names none), and names the tests
 * that must fail. The gate passes only when every suite a mutant names is
 * fully green unmutated and every mutant fails every test it names.
 *
 * Each mutant matches an exact snippet that must occur exactly once in its
 * file, so a mutant whose code has moved is a loud error, not a silent pass.
 *
 * F47 (LD404): a mutant whose code runs on some platforms only (macOS's launchd plist and ps; Linux's /proc) names them
 * in `platforms`, as process.platform names them. Elsewhere the gate does not run it: it is named by id with the reason,
 * its snippet is still checked, and it is never counted as killed. CI runs the platform-bound mutants on each platform
 * they name (ci.yml, mutation-gate-self), since the release publishes from Linux (release.yml) and run 46249888824
 * stopped there on four mutants no Linux test can kill. A run with no mutant for its platform is an error, not a pass.
 *
 * Run: npm run mutation:gate      (exit 0 = every mutant failed as predicted)
 *      node scripts/mutation-gate.js --baseline         every suite unmutated, to its end (F45)
 *      node scripts/mutation-gate.js --platform-bound   only the mutants that name platforms (F47; CI, per platform)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SKIP = new Set(['.git', 'node_modules', 'coverage', '.claude']);

// Test names, by the start of their title in test/secure.js.
const T = {
  folders: 'each of the seven places that creates a folder',
  bound: 'an unterminated PEM header removes its key',
  shapes: 'a cut-off key is removed whatever its lines look like',
  rsa16k: 'a cut-off key the size of an RSA-16384 key',
  runOn: 'a cut-off key does not run on to the END line',
  beyond: 'text beyond PEM_TAIL_MAX plus one line',
  count: 'a bare number is kept only under a count word',
  yaml: 'an indented key in long command output',
  snapshot: 'a file holding a secret is redacted in its before-snapshot',
  apiKey: 'a command containing an API key never reaches the log',
  doc: 'the limits table in SECURITY.md',
  newLog: 'a new log is created owner-only',
  tightenFiles: 'an existing world-readable log, laws.json',
  tightenDirs: 'existing world-readable data subfolders',
  newFiles: 'the event log, log state, last-turn report and command sidecar a hook cycle creates',
  defaultHome: 'the default ~/.orunmila of an existing install',
  warnOnce: 'a pre-0.2.2 log makes the Claude Code prompt hook warn',
  redact: 'orunmila log redact scrubs',
  remove: 'orunmila log delete lists',
  excerptCut: 'a complete key across the excerpt cut',
  toolCut: 'a complete key across the tool-result excerpt cut',
  sentinelDiff: 'a Sentinel diff of an edit inside a key file',
  witness: 'the Witness column of the limits table',
  prune: 'orunmila prune rewrites the log owner-only',
  lawsInit: 'orunmila laws --init writes your laws.json owner-only',
};

const SNAPSHOT_WRITE = 'writeFileNow(ensureCacheSlot(sessionId, filePath), redactString(before).text, { mode: 0o600 });';
const OWNED_FILES = "['events.jsonl', 'last-turn-report.txt', 'log-state.json', 'laws.json']";
const OWNED_DIRS = "['cache', 'output', 'reports', 'laws-state', 'archive', 'warned']";
const CONTENT_DIRS = "['output', 'cache', 'reports', 'archive', 'laws-state']";
const SIDECAR_WRITE = 'writeFileNow(slot, redactString(full).text, { mode: 0o600 });';

const MK = 'mkdirSync(dir, { recursive: true, mode: 0o700 });';
const MK_OPEN = 'mkdirSync(dir, { recursive: true });';
const PEM_RE = "new RegExp(String.raw`${PEM_HEADER}(?:${NOT_BEGIN}*?${PEM_FOOTER}|${NOT_BEGIN}{0,${PEM_TAIL_MAX}}${NOT_BEGIN_NOT_NL}{0,${PEM_LINE_MAX}})`, 'g')";
const KEEP = '(prefix, value) => BARE_NUMBER.test(value) && COUNT_WORD.test(prefix),';

const MUTANTS = [
  { id: 'strict proof freshness: later writes have no effect', file: 'src/laws/proof.js', test: 'test/laws.js',
    from: "    if (e.type === 'file_write' && pass && e.path && e.failed !== true) {",
    to: '    if (false) {', fails: ['strict proof freshness: the labelled edit', 'strict proof freshness: writes before the run'] },
  { id: 'M1 cache folder mode (core.js ensureCacheSlot)', file: 'src/capture/core.js',
    from: `${MK}\n  return path.join(dir, encodeURIComponent(filePath) + '.before');`,
    to: `${MK_OPEN}\n  return path.join(dir, encodeURIComponent(filePath) + '.before');`, fails: [T.folders] },
  { id: 'M2 output folder mode (core.js writeOutputSidecar)', file: 'src/capture/core.js',
    from: `${MK}\n    const slot`, to: `${MK_OPEN}\n    const slot`, fails: [T.folders] },
  { id: 'M3 cache folder mode (turnstate.js statePath)', file: 'src/capture/turnstate.js', from: MK, to: MK_OPEN, fails: [T.folders] },
  { id: 'M4 laws-state folder mode (gate.js statePath)', file: 'src/laws/gate.js', from: MK, to: MK_OPEN, fails: [T.folders] },
  { id: 'M5 reports folder mode (reconcile/index.js reportPath)', file: 'src/reconcile/index.js', from: MK, to: MK_OPEN, fails: [T.folders] },
  { id: 'M6 archive folder mode (rescore.js newArchiveDir)', file: 'src/reconcile/rescore.js', from: MK, to: MK_OPEN, fails: [T.folders] },
  { id: 'M7 archived session folder mode (rescore.js rescoreAll)', file: 'src/reconcile/rescore.js',
    from: 'mkdirSync(archDir, { recursive: true, mode: 0o700 });', to: 'mkdirSync(archDir, { recursive: true });', fails: [T.folders] },
  { id: 'M8 PEM_TAIL_MAX too small (8192)', file: 'src/store/secrets.js',
    from: 'const PEM_TAIL_MAX = 16384;', to: 'const PEM_TAIL_MAX = 8192;', fails: [T.rsa16k, T.doc] },
  { id: 'M9 unbounded tail after a cut-off header', file: 'src/store/secrets.js',
    from: PEM_RE, to: PEM_RE.replace('${NOT_BEGIN}{0,${PEM_TAIL_MAX}}', '${NOT_BEGIN}*'), fails: [T.bound, T.beyond] },
  { id: 'M10 the first-attempt numeric rule', file: 'src/store/secrets.js',
    from: KEEP, to: "(prefix, value) => BARE_NUMBER.test(value) && !/PASS(?:WORD|WD)|SECRET/.test(prefix),", fails: [T.count] },
  { id: 'M11 the pattern 0.2.2 started with (wipe to end of input)', file: 'src/store/secrets.js',
    from: PEM_RE, to: '/-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g', fails: [T.bound, T.runOn, T.beyond] },
  { id: 'M12 no numeric exemption at all', file: 'src/store/secrets.js', from: KEEP, to: '() => false,', fails: [T.count] },
  { id: 'M13 no end-of-line cap', file: 'src/store/secrets.js',
    from: PEM_RE, to: PEM_RE.replace('${NOT_BEGIN_NOT_NL}{0,${PEM_LINE_MAX}}', ''), fails: [T.bound] },
  { id: 'M14 snapshot written unredacted', file: 'src/capture/core.js',
    from: SNAPSHOT_WRITE, to: SNAPSHOT_WRITE.replace('redactString(before).text', 'before'), fails: [T.snapshot] },
  { id: 'M15 sidecar written unredacted', file: 'src/capture/core.js',
    from: SIDECAR_WRITE, to: SIDECAR_WRITE.replace('redactString(full).text', 'full'), fails: [T.yaml, T.apiKey] },
  { id: 'M16 events appended unredacted (eventlog.js append)', file: 'src/store/eventlog.js',
    from: 'const record = redactEvent(Object.assign({ ts: new Date().toISOString() }, event));',
    to: 'const record = Object.assign({ ts: new Date().toISOString() }, event);', fails: [T.apiKey] },
  { id: 'M17 SECURITY.md table drifts from the code', file: 'SECURITY.md',
    from: 'next 16384 characters', to: 'next 8192 characters', fails: [T.doc] },
  { id: 'M18 PEM_LINE_MAX far too large (100000)', file: 'src/store/secrets.js',
    from: 'const PEM_LINE_MAX = 128;', to: 'const PEM_LINE_MAX = 100000;', fails: [T.doc] },
  { id: 'M19 raw after-content passed to the diff tool', file: 'src/capture/core.js',
    from: "refused === null ? unifiedDiff(b.text, a.text, filePath)", to: "refused === null ? unifiedDiff(b.text, after, filePath)", fails: [T.snapshot] },
  { id: 'M20 secret_assignment drops the PASSWD and ACCESS_KEY names', file: 'src/store/secrets.js',
    from: 'SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY', to: 'SECRET|TOKEN|PASSWORD|API_KEY|APIKEY|PRIVATE_KEY', fails: [T.count] },
  // Permissions and the legacy commands: mutants that survived the whole suite
  // in the third cold pass, each now killed by a named test.
  { id: 'M21 before-snapshot written without mode 0600', file: 'src/capture/core.js',
    from: SNAPSHOT_WRITE, to: SNAPSHOT_WRITE.replace(', { mode: 0o600 }', ''), fails: [T.snapshot] },
  { id: 'M22 before-snapshot not removed after the edit', file: 'src/capture/core.js',
    from: 'fs.rmSync(cacheSlot(sessionId, filePath), { force: true });', to: 'void 0;', fails: [T.snapshot] },
  { id: 'M23 sidecar written without mode 0600', file: 'src/capture/core.js',
    from: SIDECAR_WRITE, to: SIDECAR_WRITE.replace(', { mode: 0o600 }', ''), fails: [T.apiKey, T.newFiles] },
  { id: 'M24 last-turn report written without mode 0600', file: 'src/capture/core.js',
    from: "writeFileNow(lastTurnReportPath(), out + '\\n', { mode: 0o600 });", to: "writeFileNow(lastTurnReportPath(), out + '\\n');", fails: [T.newFiles] },
  { id: 'M25 events.jsonl appended without mode 0600', file: 'src/store/eventlog.js',
    from: 'openForWriteNow(logPath(), { append: true, read: true, mode: FILE_MODE });', to: 'openForWriteNow(logPath(), { append: true, read: true });', fails: [T.newLog] },
  { id: 'M26 existing laws.json not tightened', file: 'src/store/eventlog.js',
    from: OWNED_FILES, to: OWNED_FILES.replace(", 'laws.json'", ''), fails: [T.tightenFiles] },
  { id: 'M27 existing last-turn report not tightened', file: 'src/store/eventlog.js',
    from: OWNED_FILES, to: OWNED_FILES.replace(", 'last-turn-report.txt'", ''), fails: [T.tightenFiles] },
  { id: 'M28 existing laws-state/ not tightened', file: 'src/store/eventlog.js',
    from: OWNED_DIRS, to: OWNED_DIRS.replace(", 'laws-state'", ''), fails: [T.tightenDirs] },
  { id: 'M29 existing archive/ not tightened', file: 'src/store/eventlog.js',
    from: OWNED_DIRS, to: OWNED_DIRS.replace(", 'archive'", ''), fails: [T.tightenDirs] },
  { id: 'M30 default ~/.orunmila never chmodded on an existing install', file: 'src/store/eventlog.js',
    from: 'if (isDefault || created) targets.push([dir, DIR_MODE]);', to: 'if (created) targets.push([dir, DIR_MODE]);', fails: [T.defaultHome] },
  { id: 'M31 log-state.json written without mode 0600', file: 'src/store/legacy.js',
    from: "writeFileNow(statePath(dir), JSON.stringify(state, null, 2) + '\\n', { mode: FILE_MODE });",
    to: "writeFileNow(statePath(dir), JSON.stringify(state, null, 2) + '\\n');", fails: [T.newFiles] },
  { id: 'M32 warned/ created without mode 0700', file: 'src/store/legacy.js',
    from: 'fs.mkdirSync(wdir, { recursive: true, mode: 0o700 });', to: 'fs.mkdirSync(wdir, { recursive: true });', fails: [T.warnOnce] },
  { id: 'M33 log redact and log delete skip cache/', file: 'src/store/legacy.js',
    from: CONTENT_DIRS, to: CONTENT_DIRS.replace(" 'cache',", ''), fails: [T.redact, T.remove] },
  { id: 'M34 log redact and log delete skip archive/', file: 'src/store/legacy.js',
    from: CONTENT_DIRS, to: CONTENT_DIRS.replace(" 'archive',", ''), fails: [T.redact, T.remove] },
  // Redact the whole text, then cut or diff it, on every path of both witnesses.
  { id: 'M35 command excerpt cut before redaction (Glove)', file: 'src/capture/core.js',
    from: 'stdout_excerpt: clean.text.slice(0, 2000),', to: 'stdout_excerpt: full.slice(0, 2000),', fails: [T.excerptCut] },
  { id: 'M36 tool-result excerpt cut before redaction (Glove)', file: 'src/capture/core.js',
    from: 'event.result_excerpt = clean.text.slice(0, 2000);', to: "event.result_excerpt = String(text || '').slice(0, 2000);", fails: [T.toolCut] },
  { id: 'M37 Sentinel diffs raw file content', file: 'src/capture/fs-sentinel/index.js',
    from: 'diff = unifiedDiff(b.text, a.text, relPath);', to: 'diff = unifiedDiff(change.before, change.after, relPath);', fails: [T.sentinelDiff] },
  { id: 'M39 a count word dropped from the code, not the doc', file: 'src/store/secrets.js',
    from: "'SECONDS', 'MS', 'DAYS']", to: "'SECONDS', 'MS']", fails: [T.count, T.doc] },
  { id: 'M38 command redaction kinds dropped (Glove)', file: 'src/capture/core.js',
    from: 'if (clean.kinds.length) run.redactions = clean.kinds;', to: 'void 0;', fails: [T.excerptCut] },
  // The Witness column: which witness a limit applies to is a tested claim.
  { id: 'M40 SECURITY.md names the wrong witness for the before-state row', file: 'SECURITY.md',
    from: "(it was only in the file's before-state) | Glove |", to: "(it was only in the file's before-state) | Glove and Sentinel |", fails: [T.witness] },
  { id: 'M41 Sentinel drops kinds found only in the before-state', file: 'src/capture/fs-sentinel/index.js',
    from: 'kinds = [...new Set(b.kinds.concat(a.kinds))];', to: 'kinds = a.kinds;', fails: [T.witness] },
  // Survivors of the fifth cold pass, each now killed by a named test.
  { id: 'M42 log redact skips the last-turn report', file: 'src/store/legacy.js',
    from: 'if (fs.existsSync(lastTurn)) scrub(lastTurn);', to: 'void 0;', fails: [T.redact] },
  { id: 'M43 log delete skips the last-turn report', file: 'src/store/legacy.js',
    from: "const CONTENT_FILES = ['events.jsonl', 'last-turn-report.txt', ", to: "const CONTENT_FILES = ['events.jsonl', ", fails: [T.remove] },
  { id: 'M44 log redact and log delete skip laws-state/', file: 'src/store/legacy.js',
    from: CONTENT_DIRS, to: CONTENT_DIRS.replace(", 'laws-state'", ''), fails: [T.redact, T.remove] },
  { id: 'M45 secret_assignment drops the PRIVATE_KEY name', file: 'src/store/secrets.js',
    from: 'SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY', to: 'SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|ACCESS_KEY', fails: [T.count] },
  { id: 'M46 prune writes its temp file without mode 0600', file: 'src/store/eventlog.js',
    from: "(survivors.length ? '\\n' : ''), { mode: FILE_MODE });", to: "(survivors.length ? '\\n' : ''));", fails: [T.prune] },
  { id: 'M47 warned/ marker written without mode 0600', file: 'src/store/legacy.js',
    from: "fs.writeFileSync(marker, '', { flag: 'wx', mode: FILE_MODE });", to: "fs.writeFileSync(marker, '', { flag: 'wx' });", fails: [T.warnOnce] },
  // Survivor of the sixth cold pass.
  { id: 'M49 log redact rewrites a stored file without mode 0600', file: 'src/store/legacy.js',
    from: 'fs.writeFileSync(tmp, out, { mode: FILE_MODE });', to: 'fs.writeFileSync(tmp, out);', fails: [T.redact] },
  // The NF35 fix: your laws.json is owner-only, a project laws file is not.
  { id: 'M48 laws --init writes laws.json without mode 0600 (NF35)', file: 'bin/orunmila.js',
    from: 'userFile ? { mode: 0o600 } : {}', to: '{}', fails: [T.lawsInit] },
  { id: 'M50 laws --init makes a project laws file owner-only too', file: 'bin/orunmila.js',
    from: 'userFile ? { mode: 0o600 } : {}', to: '{ mode: 0o600 }', fails: [T.lawsInit] },
  // NF72: Phase 1's verifier (src/verify). Each mutant runs the suite named in `test`.
  { id: 'V1 the hash covers the record\'s own hash member', file: 'src/verify/chain.js', test: 'test/chain.js',
    from: 'delete body.hash;', to: 'void body;',
    fails: ['hashRecord: the exact bytes hashed', 'seal links each record'] },
  { id: 'V2 prev_hash not checked', file: 'src/verify/chain.js', test: 'test/chain.js',
    from: "    if (rec.prev_hash !== (i === 0 ? start.prevHash : prev.hash)) return fail('does not follow');\n    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    prev = rec;",
    to: "    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    prev = rec;",
    fails: ['line 3 edited and its hash recomputed', 'line 3 deleted', 'lines 2 and 3 swapped', 'the header must start the chain'] },
  { id: 'V3 seq not checked', file: 'src/verify/chain.js', test: 'test/chain.js',
    from: "    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    prev = rec;", to: '    prev = rec;',
    fails: ['the header must start the chain'] },
  { id: 'V4 a line need not be canonical', file: 'src/verify/chain.js', test: 'test/chain.js',
    from: 'return canonicalize(rec) === line ? rec : null;', to: 'return rec;',
    fails: ['a line respelt with the same data'] },
  { id: 'V5 a last line with no final line feed is accepted', file: 'src/verify/chain.js', test: 'test/chain.js',
    from: 'const rec = !terminated && last ? null : readLine(lines[i]);', to: 'const rec = readLine(lines[i]);',
    fails: ['a line that is not a JSON object'] },
  { id: 'V6 properties not sorted', file: 'src/verify/canonical.js', test: 'test/canonical.js',
    from: 'const keys = Object.keys(v).sort();', to: 'const keys = Object.keys(v);',
    fails: ['sorting is recursive'] },
  { id: 'V7 a high surrogate with no low one is accepted', file: 'src/verify/canonical.js', test: 'test/canonical.js',
    from: 'if (!(d >= 0xdc00 && d <= 0xdfff)) throw', to: 'if (false) throw',
    fails: ['a lone surrogate'] },
  { id: 'V8 NaN and Infinity serialised (as null)', file: 'src/verify/canonical.js', test: 'test/canonical.js',
    from: 'if (!Number.isFinite(v)) throw', to: 'if (false) throw',
    fails: ['RFC 8785 Appendix B: NaN and Infinity'] },
  { id: 'V9 an object that is not plain is serialised', file: 'src/verify/canonical.js', test: 'test/canonical.js',
    from: "if (proto !== Object.prototype && proto !== null) throw new TypeError('not a plain object');", to: 'void proto;',
    fails: ['anything JSON cannot hold'] },
  { id: 'V10 an unknown schema keyword compiles', file: 'src/verify/schema.js', test: 'test/spec.js',
    from: 'if (!SUPPORTED.includes(k) && !ANNOTATIONS.includes(k)) throw', to: 'if (false) throw',
    fails: ['the checker refuses a schema keyword'] },
  { id: 'V11 additionalProperties: false ignored', file: 'src/verify/schema.js', test: 'test/spec.js',
    from: "else if (s.additionalProperties === false) err('additionalProperties'", to: "else if (false) err('additionalProperties'",
    fails: ['the checker: required, additionalProperties'] },
  { id: 'V12 required ignored', file: 'src/verify/schema.js', test: 'test/spec.js',
    from: "if (!Object.prototype.hasOwnProperty.call(v, k)) err('required'", to: "if (false) err('required'",
    fails: ['the checker: required, additionalProperties', 'the checker: allOf, anyOf, oneOf'] },
  { id: 'V13 oneOf passes when two branches match', file: 'src/verify/schema.js', test: 'test/spec.js',
    from: "if (n !== 1) err('oneOf'", to: "if (n < 1) err('oneOf'",
    fails: ['the checker: allOf, anyOf, oneOf'] },
  { id: 'V14 verify skips the schema check', file: 'src/verify/session.js', test: 'test/verify.js',
    from: 'const errs = (part === 1 && line === 1 ? checkHeader : checkMark)(rec);', to: 'const errs = [];',
    fails: ['a line that chains correctly but is not a valid mark'] },
  { id: 'V15 verify does not compare a kept file with its fingerprint', file: 'src/verify/session.js', test: 'test/verify.js',
    from: 'if (`sha256:${hex}` !== ref) files.bad.push', to: 'if (false) files.bad.push',
    fails: ['test 65: a file kept beside the log'] },
  { id: 'V16 verify never names a broken quarantine log', file: 'src/verify/session.js', test: 'test/verify.js',
    from: '} else if (!quarantine.ok) {', to: '} else if (false) {',
    fails: ['the quarantine log is checked too'] },
  // Slice C1b: a log in parts after a crash (LD57).
  { id: 'V17 a part 2 need not name the cut exactly', file: 'src/verify/session.js', test: 'test/verify.js',
    from: '|| c.cut.fingerprint !== cut.fingerprint) {', to: ') {',
    fails: ['LD57: a part 2 whose first line does not name the cut exactly'] },
  { id: 'V18 a part after a part that was not cut accepted', file: 'src/verify/session.js', test: 'test/verify.js',
    from: 'if (part > 1 && !cut) {', to: 'if (false) {',
    fails: ['LD57: a part 2 that does not follow the last whole line'] },
  { id: 'V19 a continuation not checked against its schema', file: 'src/verify/session.js', test: 'test/verify.js',
    from: 'const errors = checkContinuation(c);', to: 'const errors = [];',
    fails: ['LD57: a part 2 that does not follow the last whole line'] },
  { id: 'V20 a cut no part continues reads as intact', file: 'src/verify/session.js', test: 'test/verify.js',
    from: '  if (cut) {\n    out.tail', to: '  if (false) {\n    out.tail',
    fails: ['LD57: a cut last line that no part continues is broken'] },
  { id: 'V21 the cut measured in characters, not bytes', file: 'src/verify/session.js', test: 'test/verify.js',
    from: 'bytes: frag.length,', to: "bytes: frag.toString('utf8').length,",
    fails: ['LD57: a raw log cut by a crash and continued in part 2 verifies'] },
  { id: 'V22 a later part checked as if it started the chain', file: 'src/verify/chain.js', test: 'test/verify.js',
    from: "(i === 0 ? start.prevHash : prev.hash)) return fail('does not follow');\n    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    records.push(rec);",
    to: "(i === 0 ? null : prev.hash)) return fail('does not follow');\n    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    records.push(rec);", // moved to verifyBuffer with LR2b (LD252)
    fails: ['LD57: a raw log cut by a crash and continued in part 2 verifies'] },
  // NF72: Phase 1's intake (src/opon/intake): redaction, paths, mono_ns, the session header.
  { id: 'I1 .env values not redacted', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'if (next !== out) {', to: 'if (false) {',
    fails: ['redactText: secrets.js patterns and .env values', 'quarantined input is redacted too', 'a kept file (a diff, full output) is redacted',
      'LD88: a short .env value is redacted only as a whole word', 'LD88: a short secret from a .env file'] },
  { id: 'I2 secrets.js patterns not applied at intake', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'const r = redactString(out);', to: 'const r = { text: out, kinds: [] };',
    fails: ['redactText: secrets.js patterns and .env values', 'test 33: an API key in a command', 'test 58: an MCP tool input holding a key'] },
  { id: 'I3 strings inside arrays not redacted', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'if (Array.isArray(value)) return value.map((v) => walk(v, envValues, kinds));', to: 'if (Array.isArray(value)) return value;',
    fails: ['redactMark walks every string of a mark'] },
  { id: 'I4 earlier redaction notes dropped', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'const before = Array.isArray(out.detail.redactions) ? out.detail.redactions : [];', to: 'const before = [];',
    fails: ['redactMark walks every string of a mark'] },
  // LD88: a short .env value only under a secret name, as a whole word, never under 4.
  { id: 'I5 a short .env value used under any name', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'if (v.length < MIN_SHORT_SECRET || !secretName(name)) return false;', to: 'if (v.length < MIN_SHORT_SECRET) return false;',
    fails: ['LD88: a .env value under 8 characters'] },
  { id: 'I8 a short .env value matched inside words', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: ': replaceWholeWord(out, v);', to: ': out.split(v).join(REDACTED);',
    fails: ['LD88: a short .env value is redacted only as a whole word'] },
  { id: 'I9 no floor for short values (MIN_SHORT_SECRET 1)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'const MIN_SHORT_SECRET = 4;', to: 'const MIN_SHORT_SECRET = 1;',
    fails: ['LD88: a .env value under 8 characters', 'LD88: a short .env value is redacted only as a whole word'] },
  { id: 'I10 a boolean or no-value word used (LD100: at any length)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '      if (NO_VALUE.test(core(v))) continue; // LD100: the core is a no-value word, at any length\n', to: '',
    fails: ['LD88: a .env value under 8 characters', 'LD100: a no-value word'] },
  { id: 'I14 an escape before a short value not a boundary', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'return !WORD.test(s[i - 1]) || escapeEndsAt(s, i);', to: 'return !WORD.test(s[i - 1]);',
    fails: ['LD88: a short .env value is redacted only as a whole word', "LD91: only JSON's own escapes are a boundary"] },
  { id: "I15 the boundary checked outside a value's non-word edge", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '(!needBefore || boundaryBefore(s, i))', to: 'boundaryBefore(s, i)',
    fails: ['LD88: a short .env value is redacted only as a whole word'] },
  { id: 'I16 null and none used (any name, any length: LD100)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'on|off|null|none|nil|undefined)$/i;', to: 'on|off)$/i;',
    fails: ['LD88: a .env value under 8 characters'] },
  { id: 'I17 any backslash and letter a boundary, not only JSON escapes', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: "('bfnrt'.includes(s[i - 1]) && escapedAt(s, i - 1))", to: '(/[A-Za-z]/.test(s[i - 1]) && escapedAt(s, i - 1))',
    fails: ["LD91: only JSON's own escapes are a boundary"] },
  { id: 'I18 \\u and four hex digits not a boundary', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: "\n  || (i >= 5 && s[i - 5] === 'u' && HEX4.test(s.slice(i - 4, i)) && escapedAt(s, i - 5));", to: ';',
    fails: ['LD88: a short .env value is redacted only as a whole word', 'LD92: an escape is a backslash run of odd length'] },
  { id: 'I19 a short value with no letter or digit used', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '(v.length >= MIN_SHORT_SECRET && /[A-Za-z0-9]/.test(v))', to: '(v.length >= MIN_SHORT_SECRET)',
    fails: ["LD91: only JSON's own escapes are a boundary"] },
  { id: 'I21 a digit-only short value (a PIN) not used', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '&& /[A-Za-z0-9]/.test(v))', to: '&& /[A-Za-z]/.test(v))',
    fails: ["LD91: only JSON's own escapes are a boundary"] },
  { id: "I20 the boundary checked outside a value's non-word end", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '(!needAfter || end === s.length || !WORD.test(s[end]))', to: '(end === s.length || !WORD.test(s[end]))',
    fails: ['LD88: a short .env value is redacted only as a whole word'] },
  // LD92: an escape is an odd backslash run; an escape's letter never starts a value.
  { id: 'I22 an escaped backslash read as starting an escape (run length ignored)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'return k % 2 === 1;', to: 'return k > 0;',
    fails: ['LD92: an escape is a backslash run of odd length'] },
  { id: "I23 an escape's own letter taken as a value's first", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '  if (escapedAt(s, i)) return !escapeLetterAt(s, i);\n', to: '',
    fails: ['LD92: an escape is a backslash run of odd length'] },
  { id: 'I24 a miss skips the whole value, hiding a later whole-word one', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'i = s.indexOf(v, i + 1);', to: 'i = s.indexOf(v, end);',
    fails: ['LD92: an escape is a backslash run of odd length'] },
  { id: "I25 \\u's letter not an escape's own", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: " || (s[i] === 'u' && HEX4.test(s.slice(i + 1, i + 5)))", to: '',
    fails: ['LD92: an escape is a backslash run of odd length'] },
  { id: 'I11 a count under a secret name used', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'return !KEEP_COUNT(`${name.toUpperCase()}=`, v);', to: 'return true;',
    fails: ['LD88: a .env value under 8 characters'] },
  { id: 'I12 a lower-case secret name missed', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'const prefix = `${name.toUpperCase()}=`;', to: 'const prefix = `${name}=`;',
    fails: ['LD88: a .env value under 8 characters'] },
  { id: 'I13 a long .env value matched only as a whole word', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'v.length >= MIN_ENV_VALUE ? out.split(v).join(REDACTED)', to: 'v.length >= MIN_ENV_VALUE ? replaceWholeWord(out, v)',
    fails: ['LD88: a short .env value is redacted only as a whole word'] },
  { id: 'I6 a .env file fingerprinted without the install key', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: "return 'hmac-sha256:' + crypto.createHmac('sha256', key).update(buf).digest('hex');",
    to: "return 'hmac-sha256:' + crypto.createHash('sha256').update(buf).digest('hex');",
    fails: ['test 54: a file on the redaction list'] },
  { id: 'I7 .env.* files left off the redaction list', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: "return base === '.env' || base.startsWith('.env.');", to: "return base === '.env';",
    fails: ['test 54: a file on the redaction list'] },
  { id: 'P1 case not folded on a case-insensitive file system', file: 'src/opon/intake/paths.js', test: 'test/paths.js',
    from: 'const fold = (s) => (caseInsensitive ? s.toLowerCase() : s);', to: 'const fold = (s) => s;',
    fails: ['test 14: ./src/A.ts and src/a.ts'] },
  { id: 'P2 symlinks not resolved', file: 'src/opon/intake/paths.js', test: 'test/paths.js',
    from: 'return path.join(fs.realpathSync(cur), ...tail);', to: 'return path.join(cur, ...tail);',
    fails: ['symlinks are resolved'] },
  { id: 'P3 a path outside the root not flagged', file: 'src/opon/intake/paths.js', test: 'test/paths.js',
    from: "const outside = rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);", to: 'const outside = false;',
    fails: ['a path outside the root keeps its absolute real path'] },
  { id: 'P4 any string accepted as a session folder name (NF3)', file: 'src/opon/intake/paths.js', test: 'test/paths.js',
    from: "if (typeof id !== 'string' || !SAFE_ID.test(id)) throw", to: "if (typeof id !== 'string') throw",
    fails: ['NF3: a session id becomes a folder name only when it is safe'] },
  { id: 'O1 a mono_ns number past 2^53 accepted', file: 'src/opon/intake/mono.js', test: 'test/mono.js',
    from: 'Number.isSafeInteger(v) && v >= 0', to: 'Number.isInteger(v) && v >= 0',
    fails: ['monoString refuses what is not an exact non-negative integer'] },
  { id: 'O2 a non-canonical decimal spelling accepted', file: 'src/opon/intake/mono.js', test: 'test/mono.js',
    from: 'const DECIMAL = /^(0|[1-9][0-9]*)$/;', to: 'const DECIMAL = /^[0-9]+$/;',
    fails: ['monoString refuses what is not an exact non-negative integer'] },
  { id: 'O3 nowMono returns a rounded number', file: 'src/opon/intake/mono.js', test: 'test/mono.js',
    from: 'const nowMono = () => process.hrtime.bigint().toString();', to: 'const nowMono = () => Number(process.hrtime.bigint());',
    fails: ["nowMono: the process's monotonic clock"] },
  { id: 'H1 law packs not fingerprinted', file: 'src/opon/intake/header.js', test: 'test/header.js',
    from: "lawPacks[name] = fingerprintOf(readFrozen(p));", to: "lawPacks[name] = null;",
    fails: ['frozen files are fingerprinted as they were', "A10's failing test: a changed law pack"] },
  { id: 'H2 the code fingerprint ignores file paths (a rename unseen)', file: 'src/opon/intake/header.js', test: 'test/header.js',
    from: "lines.push(`${relOf(p)}\\0${sum}\\n`)", to: "lines.push(`\\0${sum}\\n`)",
    fails: ["NF41: Orunmila's own code is fingerprinted"] },
  { id: 'H3 configuration given at session start ignored', file: 'src/opon/intake/header.js', test: 'test/header.js',
    from: 'const config = { ...DEFAULT_CONFIG, exclusions: [...DEFAULT_CONFIG.exclusions], ...(o.config || {}) };',
    to: 'const config = { ...DEFAULT_CONFIG, exclusions: [...DEFAULT_CONFIG.exclusions] };',
    fails: ["test 35's seed: replay reads configuration from the header"] },
  { id: 'H4 the header writes mono_ns as given, not as a decimal string', file: 'src/opon/intake/header.js', test: 'test/header.js',
    from: 'mono_ns: monoString(o.monoNs) || nowMono(),', to: 'mono_ns: o.monoNs || nowMono(),',
    fails: ['a built header is a valid session header'] },
  // NF72: the session log library (src/opon/ledger).
  { id: 'L1 a source may set seq, prev_hash or hash', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'for (const k of INTAKE_FIELDS) if (k in m) reasons.push(', to: 'for (const k of []) if (k in m) reasons.push(',
    fails: ['test 28: a badly formatted mark lands in the quarantine log'] },
  { id: "L2 another session's mark accepted", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (m.session_id !== header.session_id) reasons.push(', to: 'if (false) reasons.push(',
    fails: ['test 28: a badly formatted mark lands in the quarantine log'] },
  { id: 'L3 a mark naming a file not kept is accepted', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (!fs.existsSync(path.join(filesDir, ref.slice(7)))) reasons.push(', to: 'if (false) reasons.push(',
    fails: ['test 28: a badly formatted mark lands in the quarantine log'] },
  { id: 'L4 marks not checked against the schema', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'reasons.push(...describe(checkMark(sealed)));', to: 'void sealed;',
    fails: ['test 28: a badly formatted mark lands in the quarantine log'] },
  { id: 'L5 quarantined input never written (dropped)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'appendFileNow(qFile, line(sealed));', to: 'void 0;',
    fails: ['test 28: a badly formatted mark lands in the quarantine log', 'silence: over a fuzzed batch'] },
  { id: 'L6 an intake stamp not recorded as one', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "if (isObject(m.detail)) m.detail = { ...m.detail, stamped_by: 'intake' };", to: 'void 0;',
    fails: ['a mark with no mono_ns is stamped by intake'] },
  { id: 'L7 a kept file cut short (1 MB)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "fs.writeFileSync(file, buf, { flag: 'wx', mode: 0o600 });", to: "fs.writeFileSync(file, buf.subarray(0, 1048576), { flag: 'wx', mode: 0o600 });",
    fails: ['test 62, kept-whole half'] },
  { id: 'L8 the raw log created without mode 0600', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "fs.writeFileSync(rawFile, line(header), { flag: 'wx', mode: 0o600 });", to: "fs.writeFileSync(rawFile, line(header), { flag: 'wx' });",
    fails: ['a new session log is a folder holding the raw log'] },
  { id: 'L9 a kept text file not redacted', file: 'src/opon/ledger/session-log.js', test: 'test/redact-intake.js',
    from: 'const r = redactText(text, envValues);', to: 'const r = { text, kinds: [] };',
    fails: ['a kept file (a diff, full output) is redacted'] },
  { id: 'L10 quarantined text not redacted', file: 'src/opon/ledger/session-log.js', test: 'test/redact-intake.js',
    from: "const r = redactText(typeof input === 'string' ? input : String(input), envValues);",
    to: "const r = { text: typeof input === 'string' ? input : String(input), kinds: [] };",
    fails: ['quarantined input is redacted too'] },
  { id: 'L11 marks written unredacted', file: 'src/opon/ledger/session-log.js', test: 'test/redact-intake.js',
    from: 'const { mark: m, kinds: redactions } = redactMark(value, envValues);', to: 'const { mark: m, kinds: redactions } = { mark: value, kinds: [] };',
    fails: ['test 33: an API key in a command', 'test 58: an MCP tool input holding a key'] },
  // Track B slice B1c: reopening a session log after the intake restarts (test 84).
  { id: 'L12 a log that does not verify is reopened', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (!v.ok && !(chainsOk && v.schema.ok && v.files.bad.length === 0)) {', to: 'if (false) {',
    fails: ['a log that does not verify is never reopened'] },
  { id: 'L13 a reopened raw chain restarts from the header', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'last: rawEnd.last,', to: 'last: rawLog.records[0].rec,',
    fails: ['a reopened session log continues both chains'] },
  { id: 'L14 a reopened quarantine chain restarts from its header', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'qLast: qEnd.last,', to: 'qLast: qLog.records[0].rec,',
    fails: ['a reopened session log continues both chains'] },
  { id: 'L15 a reopened log counts from zero', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'const counts = { marks: v.counts.marks, quarantined: v.counts.quarantined };', to: 'const counts = { marks: 0, quarantined: 0 };',
    fails: ['a reopened session log continues both chains'] },
  { id: 'L16 a reopened log forgets the .env values', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: '    pin,\n    envValues,\n    onRecord,\n    guard,\n  });', to: '    pin,\n    envValues: [],\n    onRecord,\n    guard,\n  });',
    fails: ['a reopened log still checks marks and redacts'] },
  { id: "L17 last() names the header, not the raw log's last record", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: '({ seq: timed.seq, mono_ns: timed.mono_ns, observed_at: timed.observed_at })', to: '({ seq: header.seq, mono_ns: header.mono_ns, observed_at: header.observed_at })',
    fails: ["last() names the raw log's last record"] },
  // NF72: the fixture stripper (src/opon/fixtures). Fixtures go public, so each guard is a leak if it breaks.
  { id: 'S1 tool-input keys kept as written', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "for (const [k, x] of Object.entries(v)) o[ph('a', k)] = stripValue(x);", to: 'for (const [k, x] of Object.entries(v)) o[k] = stripValue(x);',
    fails: ['no raw word is kept by key or name'] },
  { id: 'S2 an unknown tool name kept', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "return TOOL_NAMES.has(s) ? keep(s) : ph('a', s);", to: 'return keep(s);',
    fails: ['no raw word is kept by key or name'] },
  { id: 'S3 path segments kept', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "return ph('s', seg);", to: 'return seg;',
    fails: ['no private value survives stripping'] },
  { id: 'S4 command arguments kept', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "return ph('a', w);", to: 'return w;',
    fails: ['no private value survives stripping'] },
  { id: 'S5 real fingerprints kept', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "o[k] = HEX.test(String(v)) ? ph('x', String(v)) : mask(v);", to: 'o[k] = v;',
    fails: ['no private value survives stripping'] },
  { id: 'S6 the leak check skips path fields', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: '|| KEEP_FIELDS.has(k)) continue;', to: '|| KEEP_FIELDS.has(k) || PATH_FIELDS.has(k)) continue;',
    fails: ["A9's failing test: the stripper's own leak check catches a planted leak"] },
  { id: 'S7 diff line markers masked', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: '.map((l) => (l ? l[0] + mask(l.slice(1)) : l))', to: '.map((l) => mask(l))',
    fails: ['the shape survives'] },
  { id: 'S8 a new placeholder on every use (inconsistent)', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: 'if (!m.has(real)) {', to: 'if (true) {',
    fails: ['replacement is consistent'] },
  { id: 'S9 relevance ignores mark kinds', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "a.kinds.join('\\n') === b.kinds.join('\\n')", to: 'true',
    fails: ['relevance at the mark level'] },
  { id: 'S10 numbers in tool input kept', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "if (typeof v === 'number') return 0;", to: "if (typeof v === 'number') return v;",
    fails: ['the shape survives'] },
  // NF72: the adapters (src/opon/intake/adapters): law gate, Claude Code hook payloads, today's event log.
  { id: 'G1 blocked with no blocking finding accepted', file: 'src/opon/intake/adapters/law-gate.js', test: 'test/adapter-law-gate.js',
    from: "if (!check.findings.some((f) => f.severity === 'block')) return reject('blocked with no blocking finding');", to: 'void 0;',
    fails: ['inconsistent input is rejected with a reason'] },
  { id: 'G2 an exhausted block budget left silent', file: 'src/opon/intake/adapters/law-gate.js', test: 'test/adapter-law-gate.js',
    from: 'if (check.exhausted) detail.budget_exhausted = true;', to: 'void 0;',
    fails: ['a blocking finding the budget no longer lets block'] },
  { id: 'G3 a missing quote becomes an empty string', file: 'src/opon/intake/adapters/law-gate.js', test: 'test/adapter-law-gate.js',
    from: "quote: f.evidence && typeof f.evidence.text === 'string' ? f.evidence.text : null,", to: "quote: f.evidence && typeof f.evidence.text === 'string' ? f.evidence.text : '',",
    fails: ['a finding with no sentence quotes null'] },
  { id: 'G4 a skipped check recorded as passed', file: 'src/opon/intake/adapters/law-gate.js', test: 'test/adapter-law-gate.js',
    from: "Object.assign(detail, { result: 'skipped', reason: check.skipped, findings: [] });", to: "Object.assign(detail, { result: 'passed', reason: check.skipped, findings: [] });",
    fails: ['test 61: a check that passes, one that warns'] },
  { id: 'C1 a background command passes (NF66)', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "if (!failed && f.leftRunning(input, response)) Object.assign(", to: "if (false) Object.assign(",
    fails: ['NF66: a command launched in the background, or interrupted'] },
  { id: 'C2 an interrupted command passes (NF66)', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'else if (!failed && response.interrupted === true)', to: 'else if (false)',
    fails: ['NF66: a command launched in the background, or interrupted'] },
  { id: 'C3 an exit code invented for Claude Code (NF22)', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'detail = { tool: toolName, exit_status: status, output_excerpt: out.slice(0, EXCERPT) };',
    to: 'detail = { tool: toolName, exit_status: status, exit_code: failed ? 1 : 0, output_excerpt: out.slice(0, EXCERPT) };',
    fails: ['test 43: a Bash result is exit_status pass with no exit_code'] },
  { id: 'C4 a Read with no range claimed whole', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "detail.read_kind = r ? r.kind : null;", to: "detail.read_kind = r ? r.kind : 'full';",
    fails: ['test 55: a Read with offset or limit is range'] },
  { id: 'C5 long output not kept beside the log', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "if (out.length > EXCERPT) keep.push({ slot: 'output_ref', text: out });", to: 'void 0;',
    fails: ['long output: the first 2,000 characters in the mark'] },
  { id: 'C6 a created file recorded as modified', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "if (file && file.existedBefore === false && file.existsAfter === true) says = 'created';", to: "if (false) says = 'created';",
    fails: ['a write: created, modified or deleted'] },
  { id: 'C7 every prompt marked from the human (NF54)', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'from_human: f.promptFromHuman(payload)', to: 'from_human: true',
    fails: ['a prompt: prompted on the turn'] },
  { id: 'C8 a Stop with no final text not marked unconfirmed (N10)', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'if (text === null) detail.claim_unconfirmed = true;', to: 'void 0;',
    fails: ["test 63, mark side: Stop gives the claimed mark"] },
  { id: 'C9 a web search given an invented host', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'const host = input.url || input.uri ? hostOf(raw) : null;', to: "const host = input.url || input.uri ? hostOf(raw) : 'unknown';",
    fails: ['test 57: a fetch names its host'] },
  { id: 'C10 the session end put in the turn (LD55)', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "agent: CC.id, turn: null, sub_agent: null,", to: "agent: CC.id, turn: ctx.turn || null, sub_agent: null,",
    fails: ["LD55: SessionEnd is the session's end"] },
  { id: 'C11 a session end with no reason given one (LD55)', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "typeof payload.reason === 'string' && payload.reason ? { reason: payload.reason } : {};", to: "{ reason: String(payload.reason) };",
    fails: ["LD55: SessionEnd is the session's end"] },
  { id: "E1 today's invented exit code carried (NF22)", file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "if (Number.isInteger(e.exit_code) && !(e.failed && e.exit_code === 1)) m.detail.exit_code = e.exit_code;",
    to: 'if (Number.isInteger(e.exit_code)) m.detail.exit_code = e.exit_code;',
    fails: ['test 43: a Claude Code command that passed', "NF22, LD121: a row's integer exit code"] },
  { id: "E2 today's \"full\" read carried as whole", file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "exact ? exact.kind : null,", to: "exact ? exact.kind : e.read_kind,",
    fails: ['test 55, mark side'] },
  { id: 'E3 a .env read keeps its plain fingerprint (line 249)', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: 'm.detail.fingerprint = onRedactionList(e.path) ? null : fp(e.hash);', to: 'm.detail.fingerprint = fp(e.hash);',
    fails: ['line 249: a plain fingerprint of a file on the redaction list'] },
  { id: 'E4 a Sentinel .env change keeps its plain fingerprints (line 249)', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: 'const listed = onRedactionList(e.rel_path || e.path);', to: 'const listed = false;',
    fails: ['line 249: a plain fingerprint of a file on the redaction list'] },
  { id: 'E5 a Sentinel record with no session translated anyway', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: 'if (!sessionId) {', to: 'if (false) {',
    fails: ['nothing is dropped'] },
  { id: 'E6 a git record with no command dropped silently', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: 'rejects.push({ event: e, reason: `a ${e.type} record with no command of its call id` });', to: 'void 0;',
    fails: ["test 60, mark side"] },
  { id: "E7 a diff's +++ header counted as an added line", file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "if (l.startsWith('+') && !l.startsWith('+++')) added++;", to: "if (l.startsWith('+')) added++;",
    fails: ['the Sentinel: created, modified and deleted'] },
  { id: 'E8 a Glove record with no turn accepted', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: 'if (!e.turn_id) {', to: 'if (false) {',
    fails: ['nothing is dropped'] },
  { id: 'E9 a failed write recorded as modified', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "return e.failed ? 'ended' : kind;", to: 'return kind;',
    fails: ['a hook write: modified'] },
  { id: "L18 the session's end not noted when written (LD55)", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (endsSession(sealed)) ended = true;', to: 'void 0;',
    fails: ["LD55: ended() is false until the session's end mark is written"] },
  { id: "L19 a reopened log forgets the session's end (LD55)", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'ended: marks.some(endsSession),', to: 'ended: false,',
    fails: ["LD55: ended() is false until the session's end mark is written"] },
  { id: 'L20 the pin not noted when written (LD58)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (pinOf(sealed) !== null) pin = pinOf(sealed); // D12 (a): a re-pin moves it', to: 'void 0;',
    fails: ['LD58, D12 A4 (LD523): pin() is the sender_pid of the last HTTP Glove mark'] },
  { id: 'L21 a reopened log forgets the pin (LD58)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: '  for (const r of marks) if (pinOf(r) !== null) pin = pinOf(r);', to: '',
    fails: ['LD58, D12 A4 (LD523): pin() is the sender_pid of the last HTTP Glove mark'] },
  { id: "L22 a command-channel mark's sender_pid taken as the pin (LD58)", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "rec.detail.channel === 'http' && Number.isInteger", to: 'Number.isInteger',
    fails: ["LD58, D12 A4 (LD523): pin() is the sender_pid of the last HTTP Glove mark"] },
  // Slice C1c: a crash-cut log continued in a new part on reopen (LD57).
  { id: 'L23 a cut log refused rather than continued', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'const chainsOk = (rawLog.ok || rawLog.tail) && (qLog.ok || qLog.tail);', to: 'const chainsOk = rawLog.ok && qLog.ok;',
    fails: ['LD57: a log whose last line a crash cut is reopened', 'LD57: both logs cut at once'] },
  { id: 'L24 a refusal beside a cut names the cut, not the changed file', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'const why = chainsOk && v.schema.ok ? fileWords(v.files.bad[0]) : v.words;', to: 'const why = v.words;',
    fails: ['a log that does not verify is never reopened'] },
  { id: 'L25 last() after a continuation names the continuation', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'timed: timedRecs[timedRecs.length - 1],', to: 'timed: rawEnd.last,',
    fails: ['LD57: a log whose last line a crash cut is reopened'] },
  { id: "L26 a new part not owner-only", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "fs.writeFileSync(file, line(cont), { flag: 'wx', mode: 0o600 });", to: "fs.writeFileSync(file, line(cont), { flag: 'wx' });",
    fails: ['LD57: a log whose last line a crash cut is reopened'] },
  // Slice R1: a kept file goes in with its mark (LD59).
  { id: "L27 a kept file's redaction kinds not noted on its mark", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (k.kinds.length) m.detail.redactions =', to: 'if (false) m.detail.redactions =',
    fails: ['LD59: append(mark, keep) keeps each file redacted', 'LD59: the note survives a restart'] },
  { id: "L28 a quarantined mark's kept files not listed", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (kept.length) entry.kept = kept;', to: 'void 0;',
    fails: ["LD59: a quarantined mark's files are still kept"] },
  { id: 'L29 a file kept for a slot that holds none accepted', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'const reasons = kept.filter((k) => !REF_SLOTS.includes(k.slot))', to: 'const reasons = kept.filter(() => false)',
    fails: ["LD59: a quarantined mark's files are still kept"] },
  { id: "L30 a caller's slot name echoed into a quarantine reason (a secret could ride it)", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: ".map(() => 'a kept file is named for a detail slot that holds no kept file');", to: ".map((k) => `a kept file is named for detail.${k.slot}`);",
    fails: ["LD59: a quarantined mark's files are still kept"] },
  // W1: the leak check after redaction, in the session log (LD101).
  { id: 'L31 a raw line not checked (LD101)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "check(line(sealed), { log: 'raw', seq: sealed.seq }, found);", to: 'void found;',
    fails: ['LD101: a .env value that survives redaction'] },
  { id: 'L32 a quarantine line not checked (LD101)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "check(line(sealed), { log: 'quarantine', seq: sealed.seq }, found);", to: 'void found;',
    fails: ['LD101: a value in a quarantined input'] },
  { id: 'L33 a kept file not checked (LD101)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "check(buf, { log: 'files', ref: `sha256:${hex}` }, found);", to: 'void found;',
    fails: ['LD101: a value in a quarantined input'] },
  { id: 'L34 the header not checked (LD101)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "if (headerLine !== null) check(headerLine, { log: 'raw', seq: 0 }, []);", to: 'void headerLine;',
    fails: ['LD101: the header is checked'] },
  { id: 'L35 values the redactor never uses looked for (LD101)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'if (!usedValue(value)) return;', to: 'void usedValue;',
    fails: ['LD101: the check runs after redaction'] },
  { id: "L36 the entries' values not redacted (LD101)", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'envValues = [...envValues, ...envEntries.map((e) => e.value)];', to: 'void envEntries;',
    fails: ['LD101: the check runs after redaction', 'LD101: a reopened log redacts and checks'] },
  { id: 'L37 a reopened log forgets the entries (LD101)', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: '    ended: marks.some(endsSession),\n    envEntries,\n', to: '    ended: marks.some(endsSession),\n',
    fails: ['LD101: a reopened log redacts and checks'] },
  { id: "L38 leaks() hands out the log's own record (LD101)", file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: 'leaks: () => leaks.map(copy)', to: 'leaks: () => leaks',
    fails: ['LD101: the header is checked'] },
  // Track B, built unwired: the intake engine (src/opon/intake/engine.js).
  { id: 'B1 ticks while busy', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (BigInt(now.mono) - s.last < quiet) continue;', to: 'if (false) continue;',
    fails: ['test 53: a busy session', 'test 53: a session idle for 10 minutes'] },
  { id: 'B2 a mark does not reset the silence', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (r.ok) s.last = BigInt(now.mono);', to: "if (r.ok && m.says === 'tick') s.last = BigInt(now.mono);",
    fails: ['silence is measured from the last mark written', 'test 53: a busy session'] },
  { id: 'B3 an arrival stamp not noted as one', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "m.detail = { ...m.detail, stamped_by: 'intake' };", to: 'void 0;',
    fails: ['a mark with no mono_ns is stamped with the intake clock'] },
  { id: 'B4 a tick stamped with the last write, not now', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (write(s, tickAt(id, now, s), now).ok) written++;', to: 'if (write(s, { ...tickAt(id, now, s), mono_ns: String(s.last) }, now).ok) written++;',
    fails: ['a tick is a process mark'] },
  { id: "B5 the caller's mark changed in place", file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'const m = JSON.parse(JSON.stringify(input));', to: 'const m = input;',
    fails: ["a session the intake has not seen gets no tick; the caller's mark object is not changed"] },
  { id: "B6 a foreign sender's payload written as the session's mark (I-2)", file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: '        if (!(checkSender(pid, m) && pinGone(s.pin))) return foreign(s, id, m, pid, now);', to: '        if (false) return foreign(s, id, m, pid, now);',
    fails: ['test 82: a payload for a pinned session from another process', "pins are per session"] },
  { id: 'B7 command-hook payloads pin and are refused', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "if (glove && from.channel === 'http' && pid !== null) {", to: 'if (glove && pid !== null) {',
    fails: ['decision I-3: Glove marks say how they reached intake'] },
  { id: 'B8 Glove marks not labelled with their channel (I-3)', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (glove && CHANNELS.includes(from.channel) && isObject(m.detail)) m.detail = { ...m.detail, channel: from.channel };', to: 'void 0;',
    fails: ['decision I-3: Glove marks say how they reached intake'] },
  { id: 'B9 every source treated as the Glove (labelled, pinning)', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'const glove = GLOVE_SOURCES.includes(m.source);', to: 'const glove = true;',
    fails: ['only Glove marks are labelled with a channel'] },
  { id: "B10 a foreign payload's evidence dropped", file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'received: JSON.stringify(m) }', to: "received: '' }",
    fails: ['test 82: a payload for a pinned session from another process'] },
  // Track B slice B1c-2: the restart gap (test 84).
  { id: 'B11 the gap starts at the earliest last record, not the latest', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: '(BigInt(b.mono_ns) > BigInt(a.mono_ns) ? b : a)', to: '(BigInt(b.mono_ns) < BigInt(a.mono_ns) ? b : a)',
    fails: ['test 84: intake stopped for a while mid-session'] },
  { id: 'B12 a reboot (clock below the last record) not flagged', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (BigInt(now.mono) < BigInt(since.mono_ns)) detail.clock_reset = true;', to: 'void 0;',
    fails: ['a restart after the machine rebooted'] },
  { id: 'B13 resume allowed after the intake holds sessions', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (sessions.size) throw', to: 'if (false) throw',
    fails: ['resume comes first'] },
  { id: 'B14 a session resumed twice (two gaps)', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (new Set(ids).size !== ids.length) throw', to: 'if (false) throw',
    fails: ['resume comes first'] },
  { id: 'B15 a gap the log refuses dropped silently', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (r.ok) out.gaps.push({ id, seq: r.seq });\n      else out.failed.push(', to: 'if (r.ok) out.gaps.push({ id, seq: r.seq });\n      else void (',
    fails: ['a gap a log refuses is reported'] },
  { id: 'B16 the gap names only its own session', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'sessions: named,', to: 'sessions: [id],',
    fails: ['test 84: intake stopped for a while mid-session'] },
  { id: 'B17 resumed sessions not held (the next mark makes a new log)', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: '// re-pinned from the record (LD58)\n      sessions.set(id, s);', to: '// re-pinned from the record (LD58)\n      void sessions;',
    fails: ['after a resume the intake carries on'] },
  // Track B slice B1d-2: the session's end (LD55).
  { id: 'B18 an ended session still ticks', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (s.ended) continue; // an ended session never ticks', to: 'void 0; //',
    fails: ['LD55: an ended session gets no tick', 'LD55: on restart, a session that ended'] },
  { id: "B19 the session's end not noted on arrival", file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "      s.ended = true;\n    }\n    if (r.ok && glove && m.says === 'prompted')", to: "      void 0;\n    }\n    if (r.ok && glove && m.says === 'prompted')",
    fails: ['LD55: an ended session gets no tick'] },
  { id: 'B20 an ended session given a restart gap', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "out.skipped.push({ id, reason: 'the session ended' });\n        continue;", to: "out.skipped.push({ id, reason: 'the session ended' });",
    fails: ['LD55: on restart, a session that ended'] },
  { id: 'B21 an ended session named in the others\' gaps', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'const named = live.map((e) => e.id).sort();', to: 'const named = [...ids].sort();',
    fails: ['LD55: on restart, a session that ended'] },
  // Track B slice B1e: the closing note on a planned stop (LD56).
  { id: 'B22 an ended session given a closing note', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (s.ended) continue;\n      if (first) {', to: 'if (first) {', // TE2 (LD283): the stop's loop now writes `first` before the note
    fails: ['LD56: a planned stop writes one closing note'] },
  { id: 'B23 marks still accepted after a stop', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "if (stopped) return { ok: false, reason: 'intake has stopped:", to: "if (false) return { ok: false, reason: 'intake has stopped:",
    fails: ['LD56: a planned stop writes one closing note'] },
  { id: 'B24 ticks after a stop', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (stopped) return 0;', to: 'void 0;',
    fails: ['LD56: a planned stop writes one closing note'] },
  { id: 'B25 a second stop writes a second note', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (stopped) return out;', to: 'void 0;',
    fails: ['LD56: a planned stop writes one closing note'] },
  { id: 'B26 a closing note the log refuses dropped silently', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (r.ok) out.notes.push({ id, seq: r.seq });\n      else out.failed.push(', to: 'if (r.ok) out.notes.push({ id, seq: r.seq });\n      else void (',
    fails: ['LD56: a closing note a log refuses is reported'] },
  // Track B slice B1f: the pin kept in the record (LD58).
  { id: 'B27 the pin not written into the record', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (pins && isObject(m.detail)) m.detail = { ...m.detail, sender_pid: pid, ...(was !== null ? { pinned_pid: was } : {}) };', to: 'void 0;',
    fails: ['LD58: the mark that pins a session carries', 'LD58: a restarted intake re-pins from the record'] },
  { id: "B28 a source's own sender_pid kept", file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (glove && isObject(m.detail) && INTAKE_ONLY.some((k) => k in m.detail)) {', to: 'if (false) {',
    fails: ['LD58: the mark that pins a session carries'] },
  { id: 'B29 a restarted intake does not re-pin from the record', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'pin: log.pin() }; // re-pinned', to: 'pin: null }; // re-pinned',
    fails: ['LD58: a restarted intake re-pins from the record'] },
  { id: 'B30 any first sender pins (the sender check ignored)', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (!checkSender(pid, m)) return foreign(s, id, m, pid, now);', to: 'void 0;',
    fails: ["LD58: a first sender the check refuses"] },
  { id: 'B31 an intake built without a sender check', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "if (typeof checkSender !== 'function') throw", to: 'if (false) throw',
    fails: ['LD58: an intake built without a sender check throws'] },
  // Track B slice O1: overlap told from the session logs (LD63).
  { id: 'O1 mono_ns compared as text', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 'BigInt(s.from) <= t && t <= BigInt(s.to)', to: 'String(s.from) <= String(mono) && String(mono) <= String(s.to)',
    fails: ['concurrent: mono_ns compares as an integer'] },
  { id: 'O2 a session in another folder named', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: ".filter((s) => (sharesFiles(s.root, root) || here(s)) && ", to: ".filter((s) => ",
    fails: ['concurrent: a session in another folder is never named'] },
  { id: 'O3 a late mark extends an ended span', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 'break; // a later mark is a late delivery', to: 'void 0; //',
    fails: ["spanOf: the session's end mark ends the span", 'concurrent: an ended session is not active'] },
  { id: 'O4 any ended mark ends the session', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: "const endsSession = (rec) => rec.says === 'ended' && isObject(rec.target) && rec.target.kind === 'session';", to: "const endsSession = (rec) => rec.says === 'ended';",
    fails: ['spanOf: an ended mark about something other'] },
  { id: 'O5 a continuation record taken as a time', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 'if (rec.mono_ns === undefined) continue;', to: 'void 0;',
    fails: ['spanOf: a continuation record'] },
  { id: 'O6 records with no header accepted', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: "if (!isObject(header) || header.record !== 'session_header') throw", to: 'if (false) throw',
    fails: ['spanOf refuses records'] },
  { id: 'O7 the last record not active', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 't <= BigInt(s.to)', to: 't < BigInt(s.to)',
    fails: ['concurrent: names every session active', 'concurrent: a header-only session'] },
  { id: 'O8 the header not active', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 'BigInt(s.from) <= t', to: 'BigInt(s.from) < t',
    fails: ['concurrent: names every session active', 'concurrent: a header-only session'] },
  // Track B slice O2: the three test gaps the O1 cold verify found.
  { id: 'O9 mono_ns compared as a float', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 'BigInt(s.from) <= t && t <= BigInt(s.to)', to: 'Number(s.from) <= Number(mono) && Number(mono) <= Number(s.to)',
    fails: ['concurrent: mono_ns past 2^53 stays exact'] },
  { id: 'O10 a root matched by prefix', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: "child.startsWith(parent + '/')", to: 'child.startsWith(parent)',
    fails: ["concurrent: a folder whose name extends another's", 'concurrent: a session in a subfolder and one in its parent', 'concurrent: Windows roots nest'] },
  { id: 'O11 an ended mark with no target read as the end', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: "rec.says === 'ended' && isObject(rec.target) && ", to: "rec.says === 'ended' && ",
    fails: ['spanOf: an ended mark with a null target'] },
  // Track B slice O3: nested project roots share files (NF80, LD69).
  { id: 'O12 roots matched exactly again', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 'return within(x, y) || within(y, x);', to: 'return x === y;',
    fails: ['concurrent: a session in a subfolder and one in its parent', 'concurrent: Windows roots nest'] },
  { id: 'O13 only sessions below the root named', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: 'return within(x, y) || within(y, x);', to: 'return within(x, y);',
    fails: ['concurrent: a session in a subfolder and one in its parent'] },
  { id: 'O14 a trailing separator kept', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: ".replace(/\\/+$/, '')", to: '',
    fails: ['concurrent: a session in a subfolder and one in its parent'] },
  { id: 'O15 a backslash not read as a separator', file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: ".replace(/\\\\/g, '/')", to: '',
    fails: ['concurrent: Windows roots nest'] },
  // Track B slice B6: retention, whole sessions, recorded first (LD66).
  { id: 'R1 the folder removed before its record', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: '  if (created) fs.writeFileSync(logFile', to: '  remove(dir);\n  if (created) fs.writeFileSync(logFile',
    fails: ['a removal cut short after its record'] },
  { id: 'R2 a broken session removed', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: 'if (!v.ok) return { ok: false, reason: `${v.words}', to: 'if (false) return { ok: false, reason: `${v.words}',
    fails: ['a session that does not verify is never removed'] },
  { id: 'R3 a cut-short removal finished for any session of that id', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: 'r.session_id === id && (hh === null || r.header === hh)', to: 'r.session_id === id',
    fails: ['a new session under an id removed before'] },
  { id: 'R4 a broken retention log extended', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: 'if (!log.ok) throw', to: 'if (false) throw',
    fails: ['a retention log whose chain is broken'] },
  { id: 'R5 a symbolic link followed', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: 'st = fs.lstatSync(dir)', to: 'st = fs.statSync(dir)',
    fails: ['retire refuses an unsafe id'] },
  { id: 'R6 a session exactly at the setting removed', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: 'if (at < cutoff)', to: 'if (at <= cutoff)',
    fails: ['plan names, sorted'] },
  { id: 'R7 the record without the raw log\'s final hash', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: "raw: headOf(dir, 'raw'),", to: 'raw: null,',
    fails: ['retire removes the whole session folder'] },
  { id: 'R8 any retention setting accepted', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: 'if (!Number.isInteger(keepDays) || keepDays < 1) throw', to: 'if (false) throw',
    fails: ['plan refuses a setting'] },
  { id: 'R9 a later folder removed before its record', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: 'else appendFileNow(logFile, line(rec));', to: 'else { remove(dir); appendFileNow(logFile, line(rec)); }',
    fails: ['a later removal cut short is recorded first too'] },
  // Slice B6c: the delta check's omission of session 02880d0d, and the records against spec/ (LD77).
  { id: 'R10 a finish with the folder intact recorded again', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: "    remove(dir);\n    if (shadowDir) remove(path.join(shadowDir, sessionFolderName(id))); // WB7: a cut-short removal's copy too\n    return { ok: true, seq: prior.seq, finished: true };",
    to: "    if (hh !== null) fs.appendFileSync(logFile, line(seal({ ...prior, seq: log.records.length }, log.records[log.records.length - 1].hash)));\n    remove(dir);\n    if (shadowDir) remove(path.join(shadowDir, sessionFolderName(id))); // WB7: a cut-short removal's copy too\n    return { ok: true, seq: prior.seq, finished: true };",
    fails: ['a later removal cut short is recorded first too'] },
  { id: 'R11 a removal written under another schema version', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: "      schema_version: 1,\n      record: 'removed',", to: "      schema_version: 2,\n      record: 'removed',",
    fails: ['every line retire writes is valid by its schema'] },
  { id: 'R12 the log header written without its time', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: "record: 'retention_header', seq: 0, created_at: now }", to: "record: 'retention_header', seq: 0 }",
    fails: ['every line retire writes is valid by its schema'] },
  // Track B slice B9a: receipts from marks, open question 3 as O decided it (LD67).
  { id: 'RC1 a failed call graded by its read_kind (NF26)', file: 'src/opon/gate/receipts.js', test: 'test/receipts.js',
    from: "if (d.exit_status !== 'pass') continue;", to: "if (d.exit_status === 'fail' && m.says !== 'read') continue;",
    fails: ['a read mark that did not pass is no receipt'] },
  { id: 'RC2 a range or null read graded weak', file: 'src/opon/gate/receipts.js', test: 'test/receipts.js',
    from: "const searched = d.read_kind === 'pattern';", to: "const searched = d.read_kind !== 'full';",
    fails: ['test 80: a range read'] },
  { id: 'RC3 a folder covers a name that extends it', file: 'src/opon/gate/receipts.js', test: 'test/receipts.js',
    from: "p.startsWith(dir.endsWith('/') ? dir : dir + '/')", to: 'p.startsWith(dir)',
    fails: ['test 81: a folder listing'] },
  { id: 'RC4 the last grade wins, not the strongest', file: 'src/opon/gate/receipts.js', test: 'test/receipts.js',
    from: "if (RANK[grade] > RANK[map.get(key) || 'none']) map.set(key, grade);", to: 'map.set(key, grade);',
    fails: ['the strongest receipt wins'] },
  { id: 'RC5 a Sentinel mark gives a receipt', file: 'src/opon/gate/receipts.js', test: 'test/receipts.js',
    from: "if (!isObject(m) || m.source !== 'hook' || !isObject(m.target) || typeof m.target.path !== 'string') continue;", to: "if (!isObject(m) || !isObject(m.target) || typeof m.target.path !== 'string') continue;",
    fails: ['only the Glove gives receipts'] },
  { id: 'RC6 a failed write gives a receipt (NF69)', file: 'src/opon/gate/receipts.js', test: 'test/receipts.js',
    from: "if (d.exit_status !== 'pass') continue;", to: "if (d.exit_status !== 'pass' && !WRITES.includes(m.says)) continue;",
    fails: ['test 79: a turn whose only edit'] },
  // Track B slice B9b: a turn's prompts, open question 2 as O decided it (LD68).
  { id: 'PM1 a prompt borrowed from another turn', file: 'src/opon/gate/prompts.js', test: 'test/prompts.js',
    from: "m.says === 'prompted' && m.turn === turn && isObject(m.target) && m.target.kind === 'turn' && m.target.id === turn", to: "m.says === 'prompted'",
    fails: ['test 75: a continuation turn', 'only a Glove prompt mark about this turn'] },
  { id: 'PM2 a tool-written prompt refills the budget', file: 'src/opon/gate/prompts.js', test: 'test/prompts.js',
    from: 'refillsBudget: prompts.some((p) => p.from_human)', to: 'refillsBudget: prompts.length > 0',
    fails: ['test 77: a prompt Claude Code wrote itself'] },
  { id: 'PM3 a prompt mark from another source counted', file: 'src/opon/gate/prompts.js', test: 'test/prompts.js',
    from: "m.source === 'hook' && ", to: '',
    fails: ['only a Glove prompt mark about this turn'] },
  // Track B slice B8: the project's test command, frozen at session start (LD70).
  { id: 'TC1 a scripts value that is not an object accepted', file: 'src/opon/intake/test-command.js', test: 'test/test-command.js',
    from: 'if (!isObject(pkg) || !isObject(pkg.scripts)) return null;', to: 'if (!isObject(pkg)) return null;',
    fails: ['no package.json, one that is not JSON'] },
  { id: 'TC2 scripts not redacted', file: 'src/opon/intake/test-command.js', test: 'test/test-command.js',
    from: "typeof v === 'string' ? redactText(v, envValues).text : v", to: 'v',
    fails: ['a secret in a script never reaches the header'] },
  { id: 'TC3 .env values not used', file: 'src/opon/intake/test-command.js', test: 'test/test-command.js',
    from: 'redactText(v, envValues)', to: 'redactText(v)',
    fails: ['a secret in a script never reaches the header'] },
  { id: 'TC6 a block JCS cannot hold kept', file: 'src/opon/intake/test-command.js', test: 'test/test-command.js',
    from: "return none; // a block JCS cannot hold", to: "canonical = ''; // a block JCS cannot hold",
    fails: ['no package.json, one that is not JSON'] },
  { id: 'TC7 a source named with no command', file: 'src/opon/intake/test-command.js', test: 'test/test-command.js',
    from: "source: text === null ? null : { path: FILE, key: 'scripts.test' },", to: "source: { path: FILE, key: 'scripts.test' },",
    fails: ['a scripts block with no test script'] },
  {"id":"TC8 the block fingerprinted in its written order","file":"src/opon/intake/test-command.js","test":"test/test-command.js","from":"Buffer.from(canonical, 'utf8')","to":"Buffer.from(JSON.stringify(scripts), 'utf8')","fails":["the fingerprint holds through"]},
  { id: 'TC10 no size limit', file: 'src/opon/intake/test-command.js', test: 'test/test-command.js',
    from: 'readRegular(path.join(root, FILE), MAX_BYTES)', to: 'readRegular(path.join(root, FILE))',
    fails: ['only a regular file of at most 1 MiB is read'] },
  { id: "TC12 package.json checked, then read by name (B8's read, NF84)", file: 'src/opon/intake/test-command.js', test: 'test/test-command.js',
    from: 'readRegular(path.join(root, FILE), MAX_BYTES)',
    to: "(() => { try { const fs = require('fs'); const p = path.join(root, FILE); const st = fs.statSync(p); return st.isFile() && st.size <= MAX_BYTES ? fs.readFileSync(p) : null; } catch { return null; } })()",
    fails: ['NF84: package.json is judged and read through one descriptor'] },
  {"id":"TC11 a script named __proto__ dropped","file":"src/opon/intake/test-command.js","test":"test/test-command.js","from":"return Object.fromEntries(Object.entries(pkg.scripts).map(([k, v]) => [k, typeof v === 'string' ? redactText(v, envValues).text : v]));","to":"const out = {};\n  for (const [k, v] of Object.entries(pkg.scripts)) out[k] = typeof v === 'string' ? redactText(v, envValues).text : v;\n  return out;","fails":["the fingerprint holds through"]},
  { id: 'TC9 the header leaves the test command out', file: 'src/opon/intake/header.js', test: 'test/header.js',
    from: 'test_command: testCommandFrom(o.root, o.envValues),', to: 'test_command: { text: null, source: null, scripts_fingerprint: null },',
    fails: ["B8: the header freezes the project's test command"] },
  // Slice A10b: only a regular file is read into the header (NF83, LD73). The test runs
  // buildHeader in a child with a deadline, so a mutant that blocks fails instead of hanging.
  { id: 'H5 a frozen file read whatever it is', file: 'src/store/no-wait.js', test: 'test/header.js',
    from: '  if (!st.isFile()) throw notRegular(p, st);\n  return st;\n', to: '  return st;\n',
    fails: ['NF83: a frozen file that is not a regular file'] },
  {"id":"H10 only a FIFO refused (a device read)","file":"src/store/no-wait.js","test":"test/header.js","from":"  if (!st.isFile()) throw notRegular(p, st);\n  return st;\n","to":"  if (st.isFIFO()) throw notRegular(p, st);\n  return st;\n","fails":["NF83: a frozen file that is not a regular file"]},
  { id: 'RF1 a file that grew after the fstat read whole (NF84)', file: 'src/opon/intake/regular-file.js', test: 'test/test-command.js',
    from: 'return buf.length > maxBytes ? null : buf;', to: 'return buf;',
    fails: ['NF84: a package.json that grows past 1 MiB after the check'] },
  // The fstat size check has no mutant: the length check after the read gives the same output; it only spares the memory.
  { id: 'H6 a FIFO opened blocking', file: 'src/store/no-wait.js', test: 'test/named-pipes.js',
    from: 'const NOW = C.O_NONBLOCK || 0;', to: 'const NOW = 0;',
    fails: ['NP4: ', 'NP22: ', 'NP23: '] },
  {"id":"H7 a descriptor left open","file":"src/opon/intake/regular-file.js","test":"test/header.js","from":"    return buf.length > maxBytes ? null : buf;\n  } finally {\n    fs.closeSync(fd);","to":"    return buf.length > maxBytes ? null : buf;\n  } finally {\n    void fd;","fails":["NF83: readRegular closes every file it opens"]},
  { id: "H8 frozen files read by name again (A10's read)", file: 'src/opon/intake/header.js', test: 'test/header.js',
    from: "      return read(() => regularBytes(p));",
    to: "      return fs.readFileSync(p);",
    fails: ['NF83: a frozen file that is not a regular file'] },
  { id: 'H9 hook settings read by name again', file: 'src/opon/intake/header.js', test: 'test/header.js',
    from: "const buf = readFrozen(p); //", to: "const buf = (() => { try { return fs.readFileSync(p); } catch { return null; } })(); //",
    fails: ['NF83: a frozen file that is not a regular file'] },
  // LD84: the stripper's fixed lists for top-level keys and kept-field values.
  { id: 'S11 an unknown top-level key kept by name', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "o[ph('a', k)] = v === null || v === undefined ? v : stripValue(v);", to: 'o[k] = v === null || v === undefined ? v : stripValue(v);',
    fails: ["LD84: every top-level key and every kept field's value"] },
  { id: 'S12 a kept field keeps any string', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: 'if (KEEP_STRINGS[k] ? KEEP_STRINGS[k].has(v) : KEEP_SHAPES[k] ? KEEP_SHAPES[k].test(v) : false) return keep(v);', to: 'return keep(v);',
    fails: ["LD84: every top-level key and every kept field's value"] },
  { id: "S13 a kept field's object value kept raw", file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "return v !== null && typeof v === 'object' ? stripValue(v) : v;", to: 'return v;',
    fails: ["LD84: every top-level key and every kept field's value"] },
  { id: "S14 a kept field's array kept raw", file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: 'Array.isArray(v) ? v.map((x) => keepField(k, x)) : keepField(k, v)', to: 'Array.isArray(v) ? v : keepField(k, v)',
    fails: ["LD84: every top-level key and every kept field's value"] },
  { id: 'S15 any ts kept', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: 'ts: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,9})?Z$/,', to: 'ts: /./,',
    fails: ["LD84: every top-level key and every kept field's value"] },
  // LD86: URL schemes from a fixed list; the leak check reads top-level key names.
  { id: 'S16 any URL scheme kept', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "const scheme = SCHEMES.has(url.protocol) ? keep(url.protocol) : ph('a', url.protocol.slice(0, -1)) + ':';", to: 'const scheme = keep(url.protocol);',
    fails: ["LD86: a URL's scheme is kept only from a fixed list"] },
  { id: 'S17 the leak check skips key names', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: 'if (!EVENT_KEYS.has(k)) for (const w of words(k)) privateWords.add(w);', to: 'void EVENT_KEYS;',
    fails: ["LD86: a URL's scheme is kept only from a fixed list"] },
  // LD90: a URL keeps its structure (userinfo, fragment, opaque form, empty host).
  { id: 'S18 userinfo dropped', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "const user = url.username || url.password ? `${url.username ? ph('a', url.username) : ''}${url.password ? ':' + mask(url.password) : ''}@` : '';", to: "const user = '';",
    fails: ['LD90: a URL keeps its structure'] },
  { id: 'S19 a URL user name kept raw', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "url.username ? ph('a', url.username) : ''", to: 'url.username',
    fails: ['LD90: a URL keeps its structure'] },
  { id: 'S20 a URL password kept raw', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "':' + mask(url.password)", to: "':' + url.password",
    fails: ['LD90: a URL keeps its structure'] },
  { id: 'S21 the fragment dropped', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "${url.hash ? '#' + mask(url.hash.slice(1)) : ''}", to: '',
    fails: ['LD90: a URL keeps its structure'] },
  { id: 'S22 an opaque URL given //', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "if (!url.href.slice(url.protocol.length).startsWith('//')) return `${scheme}${tail}`;", to: 'void 0;',
    fails: ['LD90: a URL keeps its structure'] },
  { id: 'S23 an empty host given a placeholder', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "${url.host ? ph('h', url.host) : ''}", to: "${ph('h', url.host)}",
    fails: ['LD90: a URL keeps its structure'] },
  // LD85: fields the spec does not declare are named, and leave a record intact.
  { id: 'U1 closed() closes nothing', file: 'src/verify/schema.js', test: 'test/spec.js',
    from: "if (o.properties && !('additionalProperties' in o)) o.additionalProperties = false;", to: 'void o;',
    fails: ['LD85: every good fixture of every format names only fields its schema declares'] },
  { id: 'U2 closed() skips definitions', file: 'src/verify/schema.js', test: 'test/verify.js',
    from: 'for (const x of Object.values(o.definitions || {})) visit(x);', to: 'void 0;',
    fails: ['LD85: a mark naming a field the spec does not declare stays intact'] },
  { id: 'U3 undeclared fields left out of the answer', file: 'src/verify/session.js', test: 'test/verify.js',
    from: 'unbroken${[...cuts, ...gapAt, ...other, ...tampers, ...fields, ...base, ...oduWords, ...judged, ...foot]', to: 'unbroken${[...cuts, ...gapAt, ...other, ...tampers, ...base, ...oduWords, ...judged, ...foot]', // moved with CR1 (LD250)
    fails: ['LD85: a mark naming a field the spec does not declare stays intact'] },
  { id: 'U4 a continuation record checked as a mark for undeclared fields', file: 'src/verify/session.js', test: 'test/verify.js',
    from: 'if (isContinuation({ part, line })) continue;\n      for (const e of', to: 'for (const e of',
    fails: ['LD57: a raw log cut by a crash and continued in part 2 verifies'] },
  // LD95: the leak check (LD93) and `orunmila leak-check`.
  { id: 'LC1 the JSON spellings dropped', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: '[...new Set([value, j, json(j), scriptSafe(j, /</g), scriptSafe(j, /[<>&]/g), html(value), html(j)])]', to: '[...new Set([value, html(value)])]',
    fails: ['a value is found as written, JSON-escaped once and twice, and HTML-escaped', 'orunmila leak-check names each leaked value'] },
  { id: 'LC2 the HTML spellings dropped', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: '[...new Set([value, j, json(j), scriptSafe(j, /</g), scriptSafe(j, /[<>&]/g), html(value), html(j)])]', to: '[...new Set([value, j, json(j), scriptSafe(j, /</g), scriptSafe(j, /[<>&]/g)])]',
    fails: ['a value is found as written, JSON-escaped once and twice, and HTML-escaped'] },
  { id: "LC11 the report page's script-safe spellings dropped", file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: '[...new Set([value, j, json(j), scriptSafe(j, /</g), scriptSafe(j, /[<>&]/g), html(value), html(j)])]', to: '[...new Set([value, j, json(j), html(value), html(j)])]',
    fails: ['a value is found as written, JSON-escaped once and twice, and HTML-escaped', 'orunmila leak-check names each leaked value'] },
  { id: 'LC12 overlapping spellings counted twice', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'if (prev !== undefined && pos + i < prev) {', to: 'if (prev === null) {',
    fails: ['two spellings of one occurrence count once'] },
  { id: 'LC13 one file reached twice read twice', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'const real = fs.realpathSync(file);', to: 'const real = file;',
    fails: ['orunmila leak-check exits 0 when clean'] },
  // LD98: the dotenv cut lives in redact.js; the leak check imports it.
  { id: "LC14 dotenv's inline comment kept", file: 'src/opon/intake/redact.js', test: 'test/leak-check.js',
    from: "values = [v.slice(0, v.indexOf('#')).trimEnd(), v.slice(0, v.search(/\\s#|$/)).trimEnd()];", to: 'values = [v];',
    fails: ["dotenv's rules"] },
  { id: "I26 dotenv's inline comment kept in the redacted value", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: "values = [v.slice(0, v.indexOf('#')).trimEnd(), v.slice(0, v.search(/\\s#|$/)).trimEnd()];", to: 'values = [v];',
    fails: ["LD98: a .env line is cut by dotenv's rules"] },
  { id: "I27 a shell's ` #` cut dropped (dotenv's any-# cut only)", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: ", v.slice(0, v.search(/\\s#|$/)).trimEnd()];", to: '];',
    fails: ["LD98: a .env line is cut by dotenv's rules"] },
  { id: 'I28 a quoted value kept with its quotes and comment', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'values = [v.slice(1, end)];', to: 'values = [v];',
    fails: ["LD98: a .env line is cut by dotenv's rules"] },
  { id: 'I29 a backtick not a quote', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: " || v[0] === '`'", to: '',
    fails: ["LD98: a .env line is cut by dotenv's rules"] },
  { id: 'I30 a value that is all comment used', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'values = []; // `NAME= # comment`', to: 'values = [v]; // `NAME= # comment`',
    fails: ["LD98: a .env line is cut by dotenv's rules"] },
  { id: 'I31 a value starting with # read as a comment (no space needed)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '} else if (/^\\s+#/.test(after)) {', to: "} else if (v[0] === '#') {",
    fails: ["LD98: a .env line is cut by dotenv's rules"] },
  { id: "I32 a value's core not kept", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'values.flatMap((x) => [x, core(x)])', to: 'values',
    fails: ["LD98: a .env line is cut by dotenv's rules"] },
  { id: 'I33 a padded no-value word used (no trim)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'if (NO_VALUE.test(core(v))) continue;', to: 'if (NO_VALUE.test(v)) continue;',
    fails: ['LD100: a no-value word'] },
  { id: 'I34 a no-value word inside a second pair of quotes used', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'if (NO_VALUE.test(core(v))) continue;', to: 'if (NO_VALUE.test(v.trim())) continue;',
    fails: ['LD100: a no-value word'] },
  // LD102: object keys are redacted as strings are; a clash keeps every value.
  { id: 'I35 object keys not redacted (LD102)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '.map((k) => [k, redactText(k, envValues)]);', to: '.map((k) => [k, { text: k, kinds: [] }]);',
    fails: ['LD102: an object key is redacted'] },
  { id: 'I36 a redacted key that clashes overwrites a value (LD102)', file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'for (let n = 2; taken.has(name); n++)', to: 'for (let n = 2; false; n++)',
    fails: ['LD102: an object key is redacted'] },
  { id: "I39 a clash name built from the key's text (LD102, LD103)", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'name = `[REDACTED#${n}]`;', to: 'name = `${r.text}#${n}`;',
    fails: ['LD102: an object key is redacted'] },
  { id: "I37 a plain key's name not reserved, so a later plain key overwrites a redacted one (LD102)", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: 'const taken = new Set(keys.filter(([k, r]) => r.text === k).map(([k]) => k));', to: 'const taken = new Set();',
    fails: ['LD102: an object key is redacted'] },
  { id: "I38 a key's redaction kinds not noted (LD102)", file: 'src/opon/intake/redact.js', test: 'test/redact-intake.js',
    from: '        for (const kd of r.kinds) kinds.add(kd);\n', to: '',
    fails: ['LD102: an object key is redacted'] },
  { id: 'L39 object keys not redacted, seen from the session log (LD102)', file: 'src/opon/intake/redact.js', test: 'test/session-log.js',
    from: '.map((k) => [k, redactText(k, envValues)]);', to: '.map((k) => [k, { text: k, kinds: [] }]);',
    fails: ['LD102: a .env value held in an object key'] },
  // Slice K2: LD102 and LD103 in live capture's src/store/secrets.js.
  { id: 'K2a object keys not redacted in live capture (LD102)', file: 'src/store/secrets.js', test: 'test/secure.js',
    from: '.map((k) => [k, redactString(k)]);', to: '.map((k) => [k, { text: k, kinds: [] }]);',
    fails: ['K2: an object key is redacted', 'K2: a secret held in a tool input key'] },
  { id: 'K2b a redacted key that clashes overwrites a value (LD102)', file: 'src/store/secrets.js', test: 'test/secure.js',
    from: 'while (taken.has(name)) name', to: 'while (false) name',
    fails: ['K2: an object key is redacted'] },
  { id: "K2c a clash name built from the key's text (LD103)", file: 'src/store/secrets.js', test: 'test/secure.js',
    from: 'name = `[REDACTED#${next++}]`;', to: 'name = `${r.text}#${next++}`;',
    fails: ['K2: an object key is redacted'] },
  { id: "K2d a plain key's name not reserved, so it overwrites a redacted one (LD102)", file: 'src/store/secrets.js', test: 'test/secure.js',
    from: 'const taken = new Set(keys.filter(([k, r]) => r.text === k).map(([k]) => k));', to: 'const taken = new Set();',
    fails: ['K2: an object key is redacted'] },
  { id: "K2e a key's redaction kinds not noted (LD102)", file: 'src/store/secrets.js', test: 'test/secure.js',
    from: '        for (const kd of r.kinds) kinds.add(kd);\n', to: '',
    fails: ['K2: an object key is redacted'] },
  { id: 'LC19 the short-value message omits the no-value words', file: 'bin/orunmila.js', test: 'test/leak-check.js',
    from: '; true, false, null, undefined and the like are not looked for).', to: ').',
    fails: ['orunmila leak-check exits 0 when clean'] },
  { id: 'LC15 a symbolic link in a scanned folder skipped in silence', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: '      else unreadable.push(p);\n', to: '',
    fails: ['orunmila leak-check exits 0 when clean'] },
  { id: 'LC16 no file read exits 0', file: 'bin/orunmila.js', test: 'test/leak-check.js',
    from: 'if (!r.files) {', to: 'if (r.files < 0) {',
    fails: ['orunmila leak-check exits 0 when clean'] },
  { id: 'LC18 an argument not understood taken as --root', file: 'bin/orunmila.js', test: 'test/leak-check.js',
    from: "if ((args[i] !== '--path' && args[i] !== '--root') || !value", to: 'if (!value',
    fails: ['orunmila leak-check exits 0 when clean'] },
  { id: 'LC17 an unreadable .env skipped in silence', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: '      unreadable.push(p);\n      continue;', to: '      continue;',
    fails: ['a .env that is a link to a file is read'] },
  { id: 'LC3 chunks read with no overlap', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'const overlap = Math.max(1, ...needles.map((n) => n.buf.length)) - 1;', to: 'const overlap = 0;',
    fails: ['a value across a chunk boundary is found once'] },
  { id: 'LC4 a match in the overlap counted again', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'i !== -1 && i < primary;', to: 'i !== -1;',
    fails: ['a value across a chunk boundary is found once'] },
  { id: "LC5 newlines after a chunk's last match not counted", file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: '      advance(primary);\n', to: '',
    fails: ['a value across a chunk boundary is found once'] },
  { id: 'LC6 the .env files scanned', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'const seen = new Set(opts.skip || []);', to: 'const seen = new Set();',
    fails: ['orunmila leak-check exits 0 when clean'] },
  { id: 'LC7 a missing --path ignored', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'if (t.required) unreadable.push(t.path);', to: 'void t;',
    fails: ['orunmila leak-check exits 0 when clean'] },
  { id: 'LC8 folders not walked', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'if (d.isDirectory()) walk(p);', to: 'if (d.isDirectory()) void p;',
    fails: ['orunmila leak-check names each leaked value'] },
  { id: 'LC9 a folder named .env.* read as a file', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'if (fs.statSync(p).isDirectory()) continue;', to: 'void p;',
    fails: ["readEnvEntries reads only the root's own .env files"] },
  { id: 'LC10 a hit exits 0', file: 'bin/orunmila.js', test: 'test/leak-check.js',
    from: "not these values.');\n    process.exitCode = 1;", to: "not these values.');",
    fails: ['orunmila leak-check names each leaked value'] },
  { id: 'LC20 scanBuffer counts overlapping spellings twice (LD101)', file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'if (from >= reach) count++;', to: 'count++;',
    fails: ['scanBuffer reports what scanFile reports'] },
  { id: "LC21 scanBuffer looks only for the value as written (LD101)", file: 'src/opon/intake/leak-check.js', test: 'test/leak-check.js',
    from: 'for (const s of spellings(e.value)) {', to: 'for (const s of [e.value]) {',
    fails: ['scanBuffer reports what scanFile reports'] },
  // ORUNMILA_EXACT_CAPTURE (NF22, LD94): live capture, off by default.
  { id: 'XC1 the exact-capture flag never read', file: 'src/capture/core.js', test: 'test/hooks.js',
    from: "return process.env.ORUNMILA_EXACT_CAPTURE === '1';", to: 'return false;',
    fails: ['NF22 flag on: the exit code comes from the error line', 'LD94 flag on: a read that returned part of the file'] },
  { id: 'XC2 the exact-capture flag on by default', file: 'src/capture/core.js', test: 'test/hooks.js',
    from: "return process.env.ORUNMILA_EXACT_CAPTURE === '1';", to: 'return true;',
    fails: ['NF22 flag off:', 'LD94 flag off:'] },
  { id: 'XC3 "Error: Exit code N" not read', file: 'src/capture/agents.js', test: 'test/hooks.js',
    from: '/^(?:Error: )?Exit code (\\d{1,9})\\s*$/', to: '/^Exit code (\\d{1,9})\\s*$/',
    fails: ['NF22 flag on: the exit code comes from the error line'] },
  { id: 'XC4 the code line kept in the output', file: 'src/capture/agents.js', test: 'test/hooks.js',
    from: "output: nl === -1 ? '' : p.error.slice(nl + 1) }", to: 'output: p.error }',
    fails: ['NF22 flag on: a failed command keeps its output'] },
  { id: 'XC5 a code invented when none is stated', file: 'src/capture/agents.js', test: 'test/hooks.js',
    from: 'if (!m) return { code: null, output: p.error };', to: 'if (!m) return { code: 1, output: p.error };',
    fails: ['NF22 flag on: no code line means the code was not observed'] },
  { id: "XC6 a failure's output dropped", file: 'src/capture/core.js', test: 'test/hooks.js',
    from: "if (!full) full = String(stated.output || '');", to: 'void stated;',
    fails: ['NF22 flag on: a failed command keeps its output', "NF22 flag on: a secret in a failed command's output"] },
  { id: 'XC7 a token-cap cut read as full', file: 'src/capture/agents.js', test: 'test/hooks.js',
    from: 'range.lines < range.total_lines || cut', to: 'range.lines < range.total_lines',
    fails: ['LD94 flag on: content cut by the token cap'] },
  { id: 'XC8 the flat result shape not read', file: 'src/capture/agents.js', test: 'test/hooks.js',
    from: "const f = r.file && typeof r.file === 'object' ? r.file : r;", to: "const f = r.file && typeof r.file === 'object' ? r.file : {};",
    fails: ['LD94 flag on: the flat result shape is read too'] },
  { id: 'XC9 a bounded request with no counts read as full', file: 'src/capture/agents.js', test: 'test/hooks.js',
    from: ': (asked || cut);', to: ': cut;',
    fails: ['LD94 flag on: with no extent in the result'] },
  { id: 'XC10 a folder listing recorded as a file read', file: 'src/capture/core.js', test: 'test/hooks.js',
    from: "const listing = exact && kind === 'read' && LISTING_TOOLS.test(String(toolName));", to: 'const listing = false;',
    fails: ['LD94 flag on: a folder listing is recorded as a listing'] },
  { id: 'XC11 an extent recorded when nothing is known', file: 'src/capture/agents.js', test: 'test/hooks.js',
    from: '  if (!counted && !asked && !cut && range.start_line === null) return null;\n', to: '',
    fails: ['LD94 flag on: with no extent in the result'] },
  // Slice W0 (LD121): the mark adapters carry a stated exit code and a read's extent.
  { id: 'W0a the Claude Code adapter drops a stated exit code', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'if (code !== null) detail.exit_code = code;', to: 'void code;',
    fails: ['NF22, LD121: a failure that states its code'] },
  { id: "W0b the Claude Code adapter drops a failure's output", file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "if (!out) out = String(stated.output || '');", to: 'void 0;',
    fails: ['test 43: a Bash result is exit_status pass', 'NF22, LD121: a failure that states its code'] },
  { id: "W0c the Claude Code adapter ignores the Read result's counts", file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'const r = readRange(input, f.readExtent(f.toolResponse(payload)));', to: 'const r = readRange(input, null);',
    fails: ['LD94, LD121: a Read records the extent its own result states'] },
  { id: "W0e the events adapter ignores a row's read_range", file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: 'const exact = pattern || listing ? null : exactRead(e);', to: 'const exact = null;',
    fails: ["LD94, LD121: a read row with exact capture's read_range"] },
  { id: 'W0f the events adapter reads a listing as a file read', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "const listing = e.read_kind === 'listing';", to: 'const listing = false;',
    fails: ["LD94, LD121: a read row with exact capture's read_range"] },
  { id: "W0g the events adapter trusts a row's read_kind and copies its extent whole", file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: 'return readRange({ offset: r.asked_offset, limit: r.asked_limit }, extent);', to: 'return { kind: e.read_kind, range: r };',
    fails: ["LD94, LD121: a read row with exact capture's read_range"] },
  // Slice B1d: the intake's router, and the engine's kept files, release and re-pin (LD122-LD124).
  { id: 'B1d-1 a prompt mid-turn opens a new turn', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '      if (!s.open) {\n        s.n++;', to: '      if (true) {\n        s.n++;',
    fails: ['test 63: two prompts, three tool calls'] },
  { id: 'B1d-2 Stop never closes the turn', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "if (ev === 'Stop' || ev === 'StopFailure' || ev === 'Interrupt') s.open = false;", to: "if (ev === 'StopFailure' || ev === 'Interrupt') s.open = false;", // S5a: the line names three ends now
    fails: ['test 63: two prompts, three tool calls'] },
  { id: "B1d-3 a .env file's diff kept", file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: 'if (onRedactionList(abs)) return f;', to: 'void 0;',
    fails: ['test 54, mark side'] },
  // RF1 (round 3): snap() reads a file whole only within the limit since 5e8c955, so the length check after it never
  // fires and its fault survived; the fault now sits on the check that does fire, held here by the router's test 62.
  { id: 'B1d-4 the diff size limit ignored', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "if (pre.big || post.big) return { ...f, noDiff: 'too_large' };", to: 'void pre;',
    fails: ['test 62, mark side'] },
  { id: 'B1d-5 a lost diff left silent', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: 'if (file && file.diffLost) {', to: 'if (false) {',
    fails: ['NF30: a changed text file whose diff comes back empty'] },
  { id: 'B1d-6 paths not normalised', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "      const m = normalise(s, mark);\n", to: "      const m = mark;\n",
    fails: ['test 14: two spellings of one file', 'a write: before measured at PreToolUse'] },
  { id: 'B1d-7 an adapter reject dropped', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: 'for (const r of t.rejects) results.push(', to: 'for (const r of []) results.push(',
    fails: ['test 28, LD124'] },
  { id: 'B1d-8 a quiet session never released', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: 'if (now - s.last < releaseNs) continue;', to: 'continue;',
    fails: ['LD123: a session with no payload for releaseMs'] },
  { id: 'B1d-9 a restart resumes nothing', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: 'for (const id of Array.isArray(ids) ? ids : []) {', to: 'for (const id of []) {',
    fails: ['test 84 at the router'] },
  { id: 'B1d-10 the turn count not recovered from the log', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: 'if (m) n = Math.max(n, Number(m[1]));', to: 'void m;',
    fails: ['test 84 at the router'] },
  { id: "B1d-11 a read's file facts not measured", file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: 'if (n.regular) file = { size: n.size, fingerprint: n.fingerprint };', to: 'void n;',
    fails: ['test 55: a read carries the size and fingerprint'] },
  { id: 'B1d-12 the engine drops kept files', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'const r = s.log.append(m, files);', to: 'const r = s.log.append(m);',
    fails: ['LD124: files kept with a mark reach the log'] },
  { id: 'B1d-13 release writes no note', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'const r = s.ended ? { ok: true, seq: null } : write(s, note(id, reason, now), now);', to: 'const r = { ok: true, seq: null };',
    fails: ['LD123: release writes one closing note'] },
  { id: 'B1d-14 a session held again loses its pin', file: 'src/opon/intake/engine.js', test: 'test/intake-router.js',
    from: "pin: typeof log.pin === 'function' ? log.pin() : null,", to: 'pin: null,',
    fails: ['LD123: a session with no payload for releaseMs'] },
  // Slice B1e: the intake server (LD132).
  { id: 'B1e-1 a live lock does not refuse a second server', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'if (alive(pid)) {', to: 'if (false) {',
    fails: ['B1e: status answers with the pid'] },
  { id: 'B1e-2 a squat goes unrecorded', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'const squat = pr.listening;', to: 'const squat = false;',
    fails: ['test 83 (socket form)'] },
  { id: "B1e-3 the downtime gap does not name the squat", file: 'src/opon/intake/engine.js', test: 'test/intake-server.js',
    from: "+ (also ? `; ${also}` : '')", to: "+ ''",
    fails: ['test 83 (socket form)'] },
  { id: 'B1e-4 a line that is not JSON is dropped in silence', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: "error('a line that is not JSON reached the intake\\'s socket', line);", to: 'void line;',
    fails: ['B1e: a line that is not JSON'] },
  { id: 'B1e-5 the server never polls', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'router.poll();', to: 'void 0;',
    fails: ['B1e: a held session gets ticks while idle'] },
  { id: 'B1e-6 a stop writes no closing note', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'const out = router.stop(reason, opts);', to: 'const out = null;', // TE2 (LD283): the stop's options
    fails: ['B1e CLI: intake start, status and stop'] },
  { id: 'B1e-7 command payloads not labelled with their channel', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: "router.payload(r.payload, { channel: 'command' });", to: 'router.payload(r.payload, {});',
    fails: ['B1e: payload lines over the socket reach the session log'] },
  { id: 'B1e-8 a socket path left by a crash blocks the start', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: '      if (!p.pipe) fs.rmSync(p.sock, { force: true }); // W2a: a named pipe leaves no file behind\n', to: '', // TE2, W2a: the line moved
    fails: ['B1e: a stale lock (a dead pid)', 'test 83 (socket form)'] },
  // Slice B1f: the lock race (LD136). The whole-file placement itself and the
  // takeover's same-pid recheck are timing races: only the silence tests (eight
  // starters, twelve key readers) can see them, and not every run, so they have
  // no mutant here.
  { id: 'B1f-1 a lock with no pid is taken as dead', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'if (pid === null) return {', to: 'if (false) return {',
    fails: ['B1f: a lock with no pid in it'] },
  { id: 'B1f-2 the takeover lock is not taken', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'if (!placeWhole(p.takeover, mine)) {', to: 'if (false) {',
    fails: ["B1f: a dead pid's lock is not taken while another starter holds the takeover lock"] },
  { id: "B1f-3 a dead takeover holder's lock is cleared", file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: "return { ok: false, code: 'error', reason: `${p.takeover} is left by", to: "fs.rmSync(p.takeover, { force: true }); return null; void { ok: false, code: 'error', reason: `${p.takeover} is left by",
    fails: ["B1f: a dead pid's lock is not taken while another starter holds the takeover lock"] },
  // Slice LC1 (LD135): leopard-check windows by shared files.
  { id: 'LC1-1 every earlier Slice commit is a boundary', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'const sharing = earlier.filter((p) => p.files.some((f) => files.includes(f)));', to: 'const sharing = earlier;',
    fails: ['--pending (LD135)', 'report (LD135)'] },
  { id: 'LC1-2 no commit is a boundary', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'return sharing.length ? sharing[sharing.length - 1].t + 999 : span.from;', to: 'return span.from;',
    fails: ["--pending: an earlier slice's red run of the same Test", 'report (LD135)'] },
  // Slice H1 (LD139): the HTTP channel, pinned to the posting process. Not covered by
  // a mutant: the error-log line for a tampered mark the log refuses (no test makes one).
  { id: 'H1-1 HTTP payloads labelled as the command channel', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: "router.payload(payload, { channel: 'http', pid: who.pid,", to: "router.payload(payload, { channel: 'command', pid: who.pid,",
    fails: ['H1: a POST to the HTTP port', 'test 82 (over HTTP)'] },
  { id: 'H1-2 the posting pid is never looked up', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'lookup = lookUp(sock);', to: 'lookup = Promise.resolve({ pid: null, why: null });',
    fails: ['H1: a POST to the HTTP port'] },
  { id: 'H1-3 an unnamed HTTP sender passes a pinned session', file: 'src/opon/intake/engine.js', test: 'test/intake-server.js',
    from: "} else if (glove && from.channel === 'http' && pid === null) {", to: '} else if (false) {',
    fails: ['H1: for a pinned session, an HTTP payload whose sender cannot be named'] },
  { id: 'H1-4 a squat on the HTTP port goes unrecorded', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: '} else if (httpState.squat === false) {', to: '} else if (false) {',
    fails: ['test 83 (TCP form)'] },
  { id: 'H1-5 no gap names the HTTP squat', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: 'router.gap(`HTTP hook payloads', to: 'void (`HTTP hook payloads',
    fails: ['test 83 (TCP form)'] },
  { id: 'H1-6 every pid runs the agent', file: 'src/opon/intake/peer.js', test: 'test/intake-server.js',
    from: 'return AGENT_PROGRAMS.has(path.basename(comm));', to: 'return true;',
    fails: ['H1: the agent-program check accepts'] },
  { id: "H1-7 the lookup takes the server's end of the connection", file: 'src/opon/intake/peer.js', test: 'test/intake-server.js',
    from: 'r.names.includes(`${client}->${server}`)', to: 'r.names.includes(`${server}->${client}`)',
    fails: ['test 82 (over HTTP)'] },
  // Slice H2 (LD140): intake run's port and agent check; install --intake's HTTP hooks.
  { id: 'H2-1 an HTTP event keeps its old command sender', file: 'bin/orunmila.js', test: 'test/intake-send.js',
    from: 'const kept = (settings.hooks[ev] || []).map((e) => ({ ...e, hooks: (e.hooks || []).filter((h) => !ours(h)) })).filter((e) => e.hooks.length);', to: 'const kept = settings.hooks[ev] || [];',
    fails: ['H2 CLI: install --intake registers HTTP hooks'] },
  { id: 'H2-2 intake run refuses every sender', file: 'bin/orunmila.js', test: 'test/intake-server.js',
    from: "checkSender: require('../src/opon/intake/peer').isAgentProgram,", to: 'checkSender: () => false,',
    fails: ['H2 CLI: intake run listens on ORUNMILA_INTAKE_PORT'] },
  { id: 'H2-3 ORUNMILA_INTAKE_PORT ignored', file: 'src/opon/intake/server.js', test: 'test/intake-send.js',
    from: "if (v === undefined || v === '') return DEFAULT_HTTP_PORT;", to: 'return DEFAULT_HTTP_PORT;',
    fails: ['H2 CLI: install --intake registers HTTP hooks'] },
  { id: 'H2-4 the HTTP hook has no timeout (Claude Code waits 600 s)', file: 'bin/orunmila.js', test: 'test/intake-send.js',
    from: "{ type: 'http', url, timeout: 2 }", to: "{ type: 'http', url }",
    fails: ['H2 CLI: install --intake registers HTTP hooks'] },
  // Slice LC2 (LD137): only this session's Slice commits are judged.
  { id: "LC2-1 another session's Slice commit is judged", file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'if (owner !== session) {', to: 'if (false) {',
    fails: ["report (LC2): another session's Slice commit", 'report (LC2): a Slice commit no recorded run made'] },
  { id: 'LC2-2 --gate passes over a Slice commit nobody is recorded making', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: ' && r.others.every((o) => o.session !== null) ? 0 : 1;', to: ' ? 0 : 1;',
    fails: ['report (LC2): a Slice commit no recorded run made'] },
  { id: 'LC2-3 a commit run with a heredoc message is not read', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'if (!skipHeredocs) return null;', to: 'return null;',
    fails: ['report (LC2): a commit run is read through a heredoc'] },
  { id: 'LC2-4 a commit run that ended before the commit is its maker', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'if (d >= 0 && d <= COMMIT_RUN_MAX_MS', to: 'if (d <= COMMIT_RUN_MAX_MS',
    fails: ['report (LC2): a commit run is read through a heredoc'] },
  { id: "LC2-5 git's own options are not skipped", file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'if (GIT_VALUE_OPTS.has(argv[k])) k++;', to: 'void GIT_VALUE_OPTS;',
    fails: ['report (LC2): a commit run is read through a heredoc'] },
  { id: 'LC2-6 a VAR=value prefix hides the commit', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'while (k < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[k])) k++;', to: 'void 0;',
    fails: ['report (LC2): a commit run is read through a heredoc'] },
  // Slice LA: the per-user launch agent (LD143).
  { id: 'LA-1 kept alive after every exit (a signal stop restarts)', file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: "    '    <key>SuccessfulExit</key>',\n    '    <false/>',", to: "    '    <key>SuccessfulExit</key>',\n    '    <true/>',",
    fails: ['LA: the plist runs'] },
  { id: 'LA-2 any environment variable is copied', file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: "const set = ENV_KEYS.filter((k) => typeof env[k] === 'string' && env[k] !== '');", to: "const set = Object.keys(env);",
    fails: ['LA: the plist carries ORUNMILA_HOME'] },
  { id: 'LA-3 an earlier agent is not booted out', file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: "    run(['bootout', service]); // an earlier agent", to: "    void service; // an earlier agent",
    fails: ['LA: install writes the plist'] },
  { id: 'LA-4 a refused bootstrap leaves the plist', file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: "      fs.rmSync(plist, { force: true });\n      return { ok: false, reason: `launchctl bootstrap", to: "      return { ok: false, reason: `launchctl bootstrap",
    fails: ['LA: a failed bootstrap'] },
  { id: 'LA-5 the agent runs on another platform', file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: "    if (platform !== 'darwin') return refuse();\n    fs.mkdirSync", to: "    fs.mkdirSync",
    fails: ['LA: on another platform'] },
  { id: 'LA-6 the CLI installs a plist for another script', file: 'bin/orunmila.js', test: 'test/launch-agent.js', platforms: ['darwin'],
    // PM2c3 (LD334): the plist takes intakeArgv's list; with no starter in the home, this copy's own script.
    // F47 (LD404): the plist is launchd's, written on macOS only (launch-agent.js refuses elsewhere before reading args).
    from: ": [__filename, 'intake', sub];", to: ": ['orunmila', 'intake', sub];", // W2b gave intakeArgv its subcommand
    fails: ['LA CLI: intake agent install'] },
  { id: 'LA-6b intake start runs another script', file: 'bin/orunmila.js', test: 'test/intake-server.js',
    // F47 (LD404): the same list is what `intake start` runs, on every platform: node finds no such script, so the intake
    // never answers. LA-6 proved the plist only; run 46249888824 showed nothing proved the list where no plist is written.
    from: ": [__filename, 'intake', sub];", to: ": ['orunmila', 'intake', sub];",
    fails: ['B1e CLI: intake start'] },
  // Slice LC3: a file put back to its committed bytes starts its slice's count again (LD150).
  { id: 'LC3-1 a restore is never seen', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: "w.hash !== undefined && w.hash === committedHash(rev, w.rel)) putBack.set(w.rel, w.t);", to: "false) putBack.set(w.rel, w.t);",
    fails: ['--pending (LC3): writes undone', '--pending (LC3): a new file deleted again'] },
  { id: 'LC3-2 any Sentinel write is a restore', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: "w.hash !== undefined && w.hash === committedHash(rev, w.rel)) putBack.set(w.rel, w.t);", to: "w.hash !== undefined) putBack.set(w.rel, w.t);",
    fails: ['--pending (LC3): a write to other bytes'] },
  // Slice G3: a command whose exit the intake's downtime lost (LD160).
  { id: 'G3-1 a command whose exit was lost runs forever', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "          c.lost = true;\n          c.exitAt = at;\n", to: "",
    fails: ['G3 (found replaying a real session)'] },
  { id: "G3-2 the hold ignores a lost exit", file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "=== 'ended') && !g.lost) return 'process';", to: "=== 'ended')) return 'process';",
    fails: ['G3 (found replaying a real session)'] },
  // Slice G2: parents and children (LD159).
  { id: 'G2-1 a command has no children', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "        if (running.length === 1) {", to: "        if (false) {",
    fails: ['test 2:'] },
  { id: 'G2-2 a change while two commands run is given to one', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "        if (running.length === 1) {", to: "        if (running.length >= 1) {",
    fails: ['G2: a change tied to a direct edit'] },
  { id: "G2-3 a child is not held by its running parent", file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "if (p && holdOf(p) === 'process') return 'process'; // a child", to: "if (false) return 'process'; // a child",
    fails: ['test 2:'] },
  { id: "G2-4 a child does not wait from its parent's exit", file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "const fromMarks = parent && parent.exitAt !== null && parent.exitAt > g.last ? parent.exitAt : g.last;", to: "const fromMarks = g.last;",
    fails: ['test 2:'] },
  { id: 'G2-5 a parent does not wait for its last child', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "          else for (const k of kids) if (k.settledAt > byQuiet) byQuiet = k.settledAt;", to: "          else void kids;",
    fails: ['G2: a parent settles no earlier'] },
  { id: 'G2-6 a Glove edit does not detach a child', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "      if (p) p.childIds = p.childIds.filter((c) => c !== g.id);\n      g.parentId = null;", to: "      void p;",
    fails: ['G2: a change tied to a direct edit'] },
  // Slice G1: grouping keys and each group's witness status (LD158).
  { id: 'G1-1 two searches of one folder are one event', file: 'src/opon/group/keys.js', test: 'test/group.js',
    from: "if (t.kind === 'dir' && typeof t.path === 'string') return m.cause_hint ? `dir:${t.path}|${m.cause_hint}` : alone;", to: "if (t.kind === 'dir' && typeof t.path === 'string') return `dir:${t.path}`;",
    fails: ['test 70:'] },
  { id: 'G1-2 a write outside the root: the Sentinel saw nothing', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "      if (g.target && g.target.outside && !inWatchedExtra(g.target.path, g.first)) return { status: 'out_of_scope', scope: 'outside_root' };\n", to: "",
    fails: ['test 67 (group half)'] },
  { id: "G1-3 the header's exclusions are not read", file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "if (g.target && isIgnored(asWatched, exclusions) && ", to: "if (false && ",
    fails: ["a Glove write to a path the Sentinel does not watch"] },
  { id: 'G1-4 a read: the Sentinel saw nothing', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "      if (!disk) return { status: 'out_of_scope', scope: 'not_a_disk_event' };\n", to: "",
    fails: ['test 70:'] },
  { id: 'G1-5 a gap is taken in after time moves on', file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "if (m.says === 'gap') registerGap(m); // before time moves on", to: "void registerGap; // before time moves on",
    fails: ["the intake's downtime gap"] },
  { id: "G1-6 a merge drops the absorbed group's tool call ids", file: 'src/opon/settle/engine.js', test: 'test/group.js',
    from: "    for (const c of a.causes) b.causes.add(c);\n", to: "",
    fails: ['rule 8 after a merge'] },
  // Slice S6: rule 8, late marks amend, never reopen (LD157).
  { id: 'S6-1 a late mark amends nothing', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const amends = s && ((m.cause_hint && s.causes.has(m.cause_hint)) || BigInt(m.mono_ns) <= s.at) ? s.id : null;", to: "const amends = null;",
    fails: ['test 8 (rule 8)', "rule 8: a slow source's mark"] },
  { id: "S6-2 a late mark's tool call id is not read", file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "(m.cause_hint && s.causes.has(m.cause_hint)) || BigInt", to: "false || BigInt",
    fails: ['test 8 (rule 8)'] },
  { id: "S6-3 a late mark's own observation time is not read", file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "|| BigInt(m.mono_ns) <= s.at) ? s.id : null;", to: "|| false) ? s.id : null;",
    fails: ["rule 8: a slow source's mark"] },
  { id: 'S6-4 any later mark for the target amends', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const amends = s && ((m.cause_hint && s.causes.has(m.cause_hint)) || BigInt(m.mono_ns) <= s.at) ? s.id : null;", to: "const amends = s ? s.id : null;",
    fails: ['test 8 (rule 8)'] },
  // Slice S5: rules 5 and 6, delete-then-recreate and folders folding down (LD156).
  { id: "S5-1 a folder's change never joins the file beneath it", file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const host = firstOpenUnder(m.target.path);", to: "const host = null;",
    fails: ["rule 6: a folder's changes fold"] },
  { id: 'S5-2 a waiting folder change is not folded into a later file', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "if (d.state === 'open' && d.key.startsWith('dirchange:') && target.path.startsWith(", to: "if (false && target.path.startsWith(",
    fails: ["rule 6: a folder's changes fold"] },
  { id: "S5-3 a folder's mark counts for the action", file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "        target = host.target;\n        real = false;\n      }\n    }", to: "        target = host.target;\n        real = true;\n      }\n    }",
    fails: ["rule 6: a folder's changes fold"] },
  { id: "S5-4 a folder's change is keyed with reads of it", file: 'src/opon/group/keys.js', test: 'test/settle.js',
    from: "if (t.kind === 'dir' && typeof t.path === 'string' && DISK.has(m.says)) return `dirchange:${t.path}`;", to: "void DISK;",
    fails: ["rule 6: a folder's changes fold"] },
  // Slice S4: rule 4, renames and editors' temp files (LD155).
  { id: 'S4-1 a temp file is an event of its own', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "} else if (aliasPath(p) !== p) {", to: "} else if (false) {",
    fails: ['test 1 (rule 4)', "rule 4: an editor's temp names"] },
  { id: "S4-2 a temp file's own creation counts for the action", file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "actionOf(g.realSays.length ? g.realSays : g.says)", to: "actionOf(g.says)",
    fails: ['test 1 (rule 4)'] },
  { id: "S4-3 vim's 4913 always stands alone", file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const host = latestOpenIn(path.posix.dirname(p));", to: "const host = null;",
    fails: ["rule 4: an editor's temp names"] },
  { id: 'S4-4 a rename is not followed', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "if (m.says === 'renamed' && m.detail && typeof m.detail.from === 'string') rename(", to: "if (false) rename(",
    fails: ['rule 4: a rename moves'] },
  { id: "S4-5 vim's .x.swp keeps its dot", file: 'src/opon/group/keys.js', test: 'test/settle.js',
    from: "base.startsWith('.') && base.length > 5 ? base.slice(1, -4) : base.slice(0, -4)", to: "base.slice(0, -4)",
    fails: ["rule 4: an editor's temp names"] },
  // Slice S3: rule 3, the process-aware hold (LD154).
  { id: 'S3-1 a running command is not held', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "=== 'ended') && !g.lost) return 'process';", to: "=== 'ended') && !g.lost) return null;",
    fails: ["rule 3: a running command's group"] },
  { id: 'S3-2 the ceiling cuts a running command', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const byCeiling = hold === 'call' || hold === 'sweep' || (g.isCommand && g.says.includes('started')) ? null : cut;", to: "const byCeiling = hold === 'call' || hold === 'sweep' ? null : cut;",
    fails: ["rule 3: a running command's group"] },
  { id: 'S3-3 a turn is not held for its end', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "if (g.isTurn && !g.turnEnded) return 'turn';", to: "if (false) return 'turn';",
    fails: ["rule 3: a turn's group holds"] },
  { id: "S3-4 a held turn's late mark is not its continuation", file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const continues = f && (f.held || now - f.at < quiet) ? f.id : null;", to: "const continues = f && now - f.at < quiet ? f.id : null;",
    fails: ['rule 3 with rule 2'] },
  // Slice S2: rule 2, the ceiling and its continuation (LD153).
  { id: 'S2-1 no ceiling: a busy target never settles until it goes quiet', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const at = byQuiet === null ? byCeiling : byCeiling === null || byQuiet <= byCeiling ? byQuiet : byCeiling;", to: "const at = byQuiet === null ? byCeiling : byQuiet;",
    fails: ['test 7 (rule 2)'] },
  { id: 'S2-2 a continuation names nothing', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const continues = f && (f.held || now - f.at < quiet) ? f.id : null;", to: "const continues = null;",
    fails: ['test 7 (rule 2)', 'rule 2: a group quiet'] },
  { id: 'S2-3 a continuation however late the next mark', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "const continues = f && (f.held || now - f.at < quiet) ? f.id : null;", to: "const continues = f ? f.id : null;",
    fails: ['rule 2: a group quiet'] },
  { id: 'S2-4 a force-settled group keeps taking marks', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: "            if (live.get(g.key) === g) live.delete(g.key);\n            forcedLast.set", to: "            forcedLast.set",
    fails: ['test 7 (rule 2)'] },
  // Slice R1: the replay harness and the event-time engine, rules 1 and 7 (LD152).
  { id: 'R1-1 processing time, not event time', file: 'src/opon/settle/engine.js', test: 'test/replay.js',
    from: "    const t = BigInt(m.mono_ns);\n", to: "    const t = process.hrtime.bigint();\n",
    fails: ['rules 1 and 7:', 'rule 1:'] },
  { id: 'R1-2 settled when noticed, not a quiet window after the last mark', file: 'src/opon/settle/engine.js', test: 'test/replay.js',
    from: "          g.settledAt = at;\n", to: "          g.settledAt = t;\n",
    fails: ['rules 1 and 7:'] },
  { id: 'R1-3 sealed with no lag grace', file: 'src/opon/settle/engine.js', test: 'test/replay.js',
    from: "if (g.state === 'settled' && t - g.settledAt >= grace + stalledAfter(g.settledAt)) {", to: "if (g.state === 'settled') {",
    fails: ['rules 1 and 7:'] },
  { id: 'R1-4 replay uses the default settings', file: 'src/opon/replay/index.js', test: 'test/replay.js',
    from: "const config = configFromHeader(header);", to: "const config = require('../intake/header').DEFAULT_CONFIG;",
    fails: ['test 35:'] },
  { id: 'R1-5 lost evidence not named', file: 'src/opon/replay/index.js', test: 'test/replay.js',
    from: "lost_evidence: [...v.files.bad.map(", to: "lost_evidence: [...[].map(",
    fails: ['open question 4:'] },
  { id: 'R1-6 a broken log is replayed', file: 'src/opon/replay/index.js', test: 'test/replay.js',
    from: "if (!raw.ok || !v.schema.ok) return", to: "if (false) return",
    fails: ['a raw log whose chain is broken'] },
  { id: 'R1-7 a mark in the grace starts a new group', file: 'src/opon/settle/engine.js', test: 'test/replay.js',
    from: "    let g = live.get(key);\n", to: "    let g = live.get(key);\n    if (g && g.state === 'settled') g = null;\n",
    fails: ['rule 1:'] },
  // Slice B7: trail --json from the intake's session logs (LD149).
  { id: "B7-1 a turn's Sentinel window ends at its last hook event (NF25)", file: 'src/trail/from-marks.js', test: 'test/trail-marks.js',
    from: "return sentinel.filter((e) => e.ts >= from && (to === null || e.ts < to));", to: "return sentinel.filter((e) => e.ts >= from && e.ts <= hookEvents[hookEvents.length - 1].ts);",
    fails: ['NF25:'] },
  { id: 'B7-2 a write outside the project is not marked so', file: 'src/trail/from-marks.js', test: 'test/trail-marks.js',
    from: "if (e && e.outside) r.outside = true;", to: "void e;",
    fails: ['test 64:'] },
  { id: 'B7-3 a Sentinel row always says the Glove saw it', file: 'src/trail/from-marks.js', test: 'test/trail-marks.js',
    from: "r.witnesses = { glove: { status: glovePaths.has(r.path) ? 'saw' : 'saw_nothing' }, sentinel: { status: 'saw' } };", to: "r.witnesses = { glove: { status: 'saw' }, sentinel: { status: 'saw' } };",
    fails: ['NF25:'] },
  { id: 'B7-4 a command row says the Sentinel saw nothing', file: 'src/trail/from-marks.js', test: 'test/trail-marks.js',
    from: "else r.witnesses = { glove: { status: 'saw' }, sentinel: { status: 'out_of_scope', scope: 'not_a_disk_event' } };", to: "else r.witnesses = { glove: { status: 'saw' }, sentinel: { status: 'saw_nothing' } };",
    fails: ['test 64:'] },
  { id: 'B7-5 trail --marks reads the event log', file: 'bin/orunmila.js', test: 'test/trail-marks.js',
    from: "if (args.includes('--marks')) return cmdTrailMarks();", to: "void cmdTrailMarks;",
    fails: ['B7 CLI:'] },
  // Slice B9: the gate's receipts and prompts from marks (LD148).
  { id: 'B9-1 a failed read is a receipt (NF26)', file: 'src/opon/gate/receipts.js', test: 'test/gate-from-marks.js',
    from: "    if (!(d.exit_status === 'pass')) continue; // NF26, NF69: a call that did not pass is no receipt\n", to: "",
    fails: ['test 78 (NF26)'] },
  { id: 'B9-2 a listing grades no file under it', file: 'src/laws/evaluate.js', test: 'test/gate-from-marks.js',
    from: "  if (receipts.weak.some((r) => covers(r.text, target))) return 'weak';\n  return byPath;", to: "  if (receipts.weak.some((r) => covers(r.text, target))) return 'weak';\n  return 'none';",
    fails: ['test 81:'] },
  { id: 'B9-3 a path is graded by its basename', file: 'src/opon/gate/receipts.js', test: 'test/gate-from-marks.js',
    from: "receiptFor(graded, String(target.raw || target.value || '')", to: "receiptFor(graded, String(target.value || '')",
    fails: ['test 81:'] },
  { id: 'B9-4 a piped pass proves a pass', file: 'src/opon/gate/receipts.js', test: 'test/gate-from-marks.js',
    from: "if (d.exit_status === 'pass' && !laundered) passingCommands.push", to: "if (d.exit_status === 'pass') passingCommands.push",
    fails: ['B9: commands from marks'] },
  { id: "B9-5 a continuation borrows the last turn's prompt", file: 'src/opon/gate/turn-marks.js', test: 'test/gate-from-marks.js',
    from: "const p = promptsOf(own, turn);", to: "const p = promptsOf(glove, glove.find((m) => m.says === 'prompted') ? glove.find((m) => m.says === 'prompted').turn : turn);",
    fails: ['test 75 (gate half)'] },
  { id: 'B9-6 the gate ignores the marks', file: 'src/laws/gate.js', test: 'test/gate-from-marks.js',
    from: "if (process.env.ORUNMILA_GATE_FROM_MARKS === '1') {", to: "if (false) {",
    fails: ['B9 gate: with ORUNMILA_GATE_FROM_MARKS=1'] },
  { id: 'B9-7 the gate reads the marks with the flag off', file: 'src/laws/gate.js', test: 'test/gate-from-marks.js',
    from: "if (process.env.ORUNMILA_GATE_FROM_MARKS === '1') {", to: "if (true) {",
    fails: ['B9 gate: with ORUNMILA_GATE_FROM_MARKS=1'] },
  // Slice N1a: the baseline snapshot (LD169).
  { id: 'N1a-1 a large file hashed from its first chunk only', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: '      size += n;\n    }', to: '      size += n;\n      break;\n    }',
    fails: ['N1a: a large file is hashed in chunks'] },
  { id: 'N1a-2 a .env hashed with no key', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: '  if (onRedactionList(rel)) {', to: '  if (false) {',
    fails: ['N1a: a file on the redaction list'] },
  { id: 'N1a-3 the exclusions ignored', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: "if (isIgnored(e.isDirectory() ? rel + '/' : rel, exclusions)) continue;", to: '',
    fails: ['N1a: every file under the root'] },
  { id: 'N1a-4 entries in walk order', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: '  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));\n', to: '',
    fails: ['N1a: every file under the root'] },
  { id: 'N1a-5 a link not listed as a link', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: "if (e.isSymbolicLink()) entries.push({ path: r.text, kind: 'link', ...noted });", to: 'if (e.isSymbolicLink()) continue;',
    fails: ['N1a: every file under the root'] },
  { id: 'N1a-6 case never folded', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: 'const name = ci ? rel.toLowerCase() : rel;', to: 'const name = rel;',
    fails: ['N1a: every file under the root'] },
  // Slice N1b: the baseline beside the log, its fingerprint in the header, behind ORUNMILA_OPON_LIVE=1 (LD170).
  { id: 'N1b-1 the router never takes the baseline', file: 'src/opon/intake/router.js', test: 'test/baseline.js',
    from: '    if (o.baseline && !refused && !baselineOver) {', to: '    if (false) {',
    fails: ['N1b: with the baseline on', 'N1b: verify says so', 'N1b: `orunmila intake run`'] },
  { id: 'N1b-2 the router always takes the baseline', file: 'src/opon/intake/router.js', test: 'test/baseline.js',
    from: '    if (o.baseline && !refused && !baselineOver) {', to: '    if (true) {',
    fails: ['N1b: with the baseline off', 'N1b: `orunmila intake run`'] },
  { id: 'N1b-3 the intake never passes the flag', file: 'bin/orunmila.js', test: 'test/baseline.js',
    from: '      baseline: livePath.on,', to: '      baseline: false,',
    fails: ['N1b: `orunmila intake run`'] },
  { id: 'N1b-4 any value turns the live path on', file: 'src/opon/intake/switches.js', test: 'test/baseline.js',
    from: "if (v === '1' || v === '0') return { on: v === '1', from: 'environment' }; // set: it decides",
    to: "if (v) return { on: v !== '0', from: 'environment' }; // set: it decides",
    fails: ['N1b: with the judge off'] },
  { id: "N1b-5 a baseline path not redacted", file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: 'const r = redactText(name, envValues);', to: "const r = { text: name, kinds: [] };",
    fails: ['N1b: with the baseline on'] },
  { id: "N1b-6 the baseline ignores the header's exclusions", file: 'src/opon/intake/router.js', test: 'test/baseline.js',
    from: 'snapshot(root, { exclusions: header.config.exclusions,', to: 'snapshot(root, { exclusions: [],',
    fails: ['N1b: with the baseline on'] },
  { id: 'N1b-7 a changed baseline verifies', file: 'src/verify/session.js', test: 'test/baseline.js',
    from: "if (buf !== null && sha256(buf) !== ref) files.bad.push({ ref, seq: 0, problem: 'changed', baseline: true });\n    else ", to: '',
    fails: ['N1b: verify says so'] },
  { id: 'N1b-8 a missing baseline verifies', file: 'src/verify/session.js', test: 'test/baseline.js',
    from: "files.bad.push({ ref, seq: 0, problem: 'missing', baseline: true });", to: '',
    fails: ['N1b: verify says so'] },
  { id: "N1b-9 a baseline that does not match the header is written", file: 'src/opon/ledger/session-log.js', test: 'test/baseline.js',
    from: 'if (named && `sha256:', to: 'if (false && `sha256:',
    fails: ['N1b: the session log refuses'] },
  { id: 'N1b-10 a baseline without its header field, or the field without it, is written', file: 'src/opon/ledger/session-log.js', test: 'test/baseline.js',
    from: 'if (named !== (baseline !== null)) throw', to: 'if (false) throw',
    fails: ['N1b: the session log refuses'] },
  { id: 'N1b-11 the baseline never placed', file: 'src/opon/ledger/session-log.js', test: 'test/baseline.js',
    from: "    fs.renameSync(tmp, path.join(dir, 'baseline.jsonl'));\n", to: '',
    fails: ['N1b: with the baseline on', 'N1b: the session log refuses', 'N1b: `orunmila intake run`'] },
  { id: 'N1b-12 the baseline open to other users', file: 'src/opon/ledger/session-log.js', test: 'test/baseline.js',
    from: "fs.writeFileSync(tmp, String(baseline), { flag: 'wx', mode: 0o600 });", to: "fs.writeFileSync(tmp, String(baseline), { flag: 'wx', mode: 0o644 });",
    fails: ['N1b: with the baseline on'] },
  { id: 'N1b-13 the leak check skips the baseline', file: 'src/opon/ledger/session-log.js', test: 'test/baseline.js',
    from: "  if (baselineText !== null) check(baselineText, { log: 'baseline' }, []);\n", to: '',
    fails: ['N1b: the session log refuses'] },
  { id: 'N1b-14 verify does not say the baseline matched', file: 'src/verify/session.js', test: 'test/baseline.js',
    from: "const base = baseline ? [`the baseline snapshot of", to: "const base = false ? [`the baseline snapshot of",
    fails: ['N1b: with the baseline on'] },
  // Slice N1c: an unreadable entry is listed, never fatal (LD172; the cold pass of N1b).
  { id: 'N1c-1 an unreadable file stops the walk', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: "      if (!err || typeof err.code !== 'string') throw err;", to: '      throw err;',
    fails: ['N1c: a file or folder that cannot be read', 'N1c: with the baseline on'] },
  { id: 'N1c-2 a missing install key is swallowed', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: "      if (!err || typeof err.code !== 'string') throw err;", to: '      if (false) throw err;',
    fails: ['N1a: a file on the redaction list'] },
  { id: 'N1c-3 an unreadable entry is left out', file: 'src/opon/net/baseline.js', test: 'test/baseline.js',
    from: "      push(rel, { kind: 'unreadable', error: err.code });\n", to: '',
    fails: ['N1c: a file or folder that cannot be read'] },
  // Slice N2: net change in the engine, through replay (LD171).
  { id: 'N2-2 a fingerprint moves its group\'s clock', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: '    if (!fingerprint) g.last = now;', to: '    g.last = now;',
    fails: ['N2: a fingerprint that arrives while its group is still open'] },
  { id: 'N2-3 a fingerprint taken before the last mark is the after', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: 'const after = g.fp && g.fp.seq > g.lastOther ? g.fp.state : null;', to: 'const after = g.fp ? g.fp.state : null;',
    fails: ['N2: unknown is null'] },
  { id: "N2-4 before is always the baseline's", file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: '    if (lastState.has(g.key)) return lastState.get(g.key);\n', to: '',
    fails: ["N2: before is the baseline's"] },
  { id: 'N2-5 a path the baseline does not list is unknown, not absent', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: "return baseline.has(t.path) ? baseline.get(t.path) : 'absent';", to: 'return baseline.has(t.path) ? baseline.get(t.path) : null;',
    fails: ['N2: a file not in the baseline was absent before'] },
  { id: 'N2-6 an excluded path is absent', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: 'if (!baseline || !t || t.outside || isIgnored(t.path, exclusions)) return null;', to: 'if (!baseline || !t || t.outside) return null;',
    fails: ['N2: unknown is null'] },
  { id: 'N2-7 a rename leaves its old path as it was', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: "    if (!waiting.length) lastState.set(fromKey, 'absent');\n", to: '',
    fails: ['N2: after a rename'] },
  { id: "N2b-1 a waiting group's after overwrites the rename", file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: "lastState.set(g.key, g.renamedAway ? 'absent' : after);", to: 'lastState.set(g.key, after);',
    fails: ['N2b: a rename while'] },
  { id: 'N2b-2 the rename sets the path before its waiting group seals', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: "    if (!waiting.length) lastState.set(fromKey, 'absent');\n", to: "    lastState.set(fromKey, 'absent');\n",
    fails: ['N2b: a rename while'] },
  { id: 'N2-8 a read-only file group gets a net change', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: "if (!g.key.startsWith('file:') || !g.says.some((v) => DISK.has(v))) return undefined;", to: "if (!g.key.startsWith('file:')) return undefined;",
    fails: ['N2: odùs of marks that change nothing'] },
  { id: 'N2-9 changed compares unknowns', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: 'changed: before === null || after === null ? null : before !== after', to: 'changed: before !== after',
    fails: ['N2: unknown is null'] },
  { id: 'N2-10 a fingerprint of nothing is read as unknown', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: "  if (d.exists === false) return 'absent';\n", to: '',
    fails: ['N2: a file not in the baseline was absent before'] },
  { id: 'N2-11 a group the ceiling settled loses its fingerprint', file: 'src/opon/settle/engine.js', test: 'test/net.js',
    from: '      if (f && unsealed.has(f.id)) g = unsealed.get(f.id);\n', to: '',
    fails: ['N2: a group the ceiling settled'] },
  { id: 'N2-12 replay never reads the baseline', file: 'src/opon/replay/index.js', test: 'test/net.js',
    from: 'baseline: baselineOf(dir, header, v), root:', to: 'baseline: null, root:',
    fails: ['N2 test 3:', "N2: before is the baseline's", 'N2: a file not in the baseline was absent before'] },
  { id: 'N2-13 replay trusts a changed baseline', file: 'src/opon/replay/index.js', test: 'test/net.js',
    from: 'if (!header.baseline || v.files.bad.some((b) => b.baseline)) return null;', to: 'if (!header.baseline) return null;',
    fails: ['N2: a baseline beside the log that was changed'] },
  { id: 'N2-14 the odù leaves net_change out', file: 'src/opon/ledger/odu-log.js', test: 'test/net.js',
    from: '    ...(g.net_change ? { net_change: { ...g.net_change } } : {}),\n', to: '',
    fails: ['N2 test 3:', 'N2 test 13:'] },
  // Slice O1: the odù record and log (LD167).
  { id: 'O1-1 an unsealed group written to the odù log', file: 'src/opon/ledger/odu-log.js', test: 'test/odu.js',
    from: "    if (g.state !== 'sealed') return null;\n", to: "",
    fails: ['O1: a continuation names'] },
  { id: "O1-2 the odù log not tied to its raw log", file: 'src/opon/ledger/odu-log.js', test: 'test/odu.js',
    from: 'raw_header: header.hash }', to: 'raw_header: header.prev_hash }',
    fails: ['O1: replay writes an odù log'] },
  { id: 'O1-3 a child does not name its parent', file: 'src/opon/ledger/odu-log.js', test: 'test/odu.js',
    from: 'parent_id: oduId(g.parent_id),', to: 'parent_id: null,',
    fails: ['O1: every odù points to marks'] },
  { id: 'O1-4 a continuation names nothing', file: 'src/opon/ledger/odu-log.js', test: 'test/odu.js',
    from: 'continues: oduId(g.continues),', to: 'continues: null,',
    fails: ['O1: a continuation names'] },
  { id: "O1-5 a witness's own marks dropped", file: 'src/opon/ledger/odu-log.js', test: 'test/odu.js',
    from: 'mark_seqs: Array.isArray(w.mark_seqs) ? [...w.mark_seqs] : []', to: 'mark_seqs: []',
    fails: ['O1: every odù points to marks'] },
  { id: 'O1-6 minItems never checked', file: 'src/verify/schema.js', test: 'test/odu.js',
    from: "  if (t === 'array' && 'minItems' in s && v.length < s.minItems)", to: "  if (false)",
    fails: ['O1: replay writes an odù log'] },
  { id: 'O1-7 the odù chain not linked', file: 'src/opon/ledger/odu-log.js', test: 'test/odu.js',
    from: 'seq: prev.seq + 1 }, prev.hash);', to: 'seq: prev.seq + 1 }, null);',
    fails: ['O1: replay writes an odù log'] },
  // Slice B6w: retention wired (LD165).
  { id: 'B6w-1 retention removes without --yes', file: 'bin/orunmila.js', test: 'test/retention.js',
    from: "  if (!args.includes('--yes')) {\n    console.log(`These session logs", to: "  if (false) {\n    console.log(`These session logs",
    fails: ['B6w: orunmila retention lists'] },
  { id: 'B6w-2 a held session is removed', file: 'bin/orunmila.js', test: 'test/retention.js',
    from: 'const due = old.filter((x) => !holding.has(x));', to: 'const due = old;',
    fails: ['B6w: orunmila retention lists'] },
  { id: 'B6w-3 no period means 30 days', file: 'bin/orunmila.js', test: 'test/retention.js',
    from: "const given = flag('keep-days', process.env.ORUNMILA_RETENTION_DAYS || null);", to: "const given = flag('keep-days', process.env.ORUNMILA_RETENTION_DAYS || '30');",
    fails: ['B6w: orunmila retention lists'] },
  { id: 'B6w-4 prune names no successor', file: 'bin/orunmila.js', test: 'test/retention.js',
    from: 'by \\`orunmila retention\\`, which replaces prune for them.', to: 'by hand.', // step 1.10: in a template string now
    fails: ['B6w: orunmila prune names retention'] },
  // Slice Q4: SECURITY.md's response times (LD164).
  { id: 'Q4-1 SECURITY.md promises no time', file: 'SECURITY.md',
    from: '- an acknowledgement within 7 days of your report;', to: "- an acknowledgement as soon as the maintainer sees it;",
    fails: ['SECURITY.md says how fast a report is answered'] },
  // Slice B9b: only a turn the log shows is this Stop's, and whole (LD163).
  { id: "B9b-1 a turn ended with another claim is judged", file: 'src/opon/gate/turn-marks.js', test: 'test/gate-from-marks.js',
    from: 'if (!last || !last.detail || last.detail.text !== claimText) return', to: 'if (false) return',
    fails: ['B9b (LD163): a turn the log shows ended', 'B9b gate (LD163)'] },
  { id: 'B9b-2 a capture gap since the last turn ended is ignored', file: 'src/opon/gate/turn-marks.js', test: 'test/gate-from-marks.js',
    from: 'if (marks.slice(from).some((m) => m && losesGlove(m))) return', to: 'if (false) return',
    fails: ['B9b (LD163): a capture gap'] },
  { id: 'B9b-3 a Sentinel watch gap counts as lost Glove marks', file: 'src/opon/gate/turn-marks.js', test: 'test/gate-from-marks.js',
    from: "m.says === 'gap' && !(m.detail && typeof m.detail === 'object' && m.detail.root)", to: "m.says === 'gap'",
    fails: ['B9b (LD163): a capture gap'] },
  { id: 'B9b-4 the gate takes the latest turn unchecked', file: 'src/laws/gate.js', test: 'test/gate-from-marks.js',
    from: 'const t = all && confirmedTurn(all, String(claimText));', to: "const t = all && require('../opon/gate/turn-marks').turnFromMarks(all);",
    fails: ['B9b gate (LD163)'] },
  // Slice B3: tampering marks for what was frozen at session start (LD147).
  { id: 'B3-1 frozen items never checked again', file: 'src/opon/intake/router.js', test: 'test/tamper.js',
    from: "const tampered = s.tamper.check(p.hook_event_name === 'SessionEnd').map(", to: "const tampered = [].map(",
    fails: ['test 52:', 'test 30:', 'test 42:', 'A3 (NF41)'] },
  { id: 'B3-2 every payload repeats the mark', file: 'src/opon/intake/tamper.js', test: 'test/tamper.js',
    from: "    if (refused === null) last.set(abs, after);\n    else saidUnread.add(abs);", to: "    if (refused !== null) saidUnread.add(abs);",
    fails: ['test 52:'] },
  { id: 'B3-3 hook settings not checked', file: 'src/opon/intake/tamper.js', test: 'test/tamper.js',
    from: "for (const [p, fp] of Object.entries(fz.hook_settings || {})) items.push(", to: "for (const [p, fp] of Object.entries({})) items.push(",
    fails: ['test 42:'] },
  { id: "B3-4 Orunmila's code not checked", file: 'src/opon/intake/tamper.js', test: 'test/tamper.js',
    from: "if (codeRoot && header.orunmila) items.push(", to: "if (false) items.push(",
    fails: ['A3 (NF41)'] },
  { id: 'B3-5 a restart forgets what was recorded', file: 'src/opon/intake/tamper.js', test: 'test/tamper.js',
    from: "  for (const m of prior) {", to: "  for (const m of []) {",
    fails: ['B3: after a restart'] },
  { id: 'B3-6 a .orunmila/ write waits for the next payload', file: 'src/opon/intake/router.js', test: 'test/tamper.js',
    from: "if (s.watched && s.root === root && (rel === '.orunmila' || rel.startsWith('.orunmila/'))) {", to: "if (false) {",
    fails: ['test 10:'] },
  { id: 'B3-7 the law packs not checked', file: 'src/opon/intake/tamper.js', test: 'test/tamper.js',
    from: "if (lawPacks && lawPacks[name]) items.push(", to: "if (false) items.push(",
    fails: ['test 52:'] },
  // Slice B5: the law gate's checks as law_gate marks (LD146).
  { id: 'B5-1 a law check opens a new turn', file: 'src/opon/intake/router.js', test: 'test/gate-marks.js',
    from: "turn: s.n > 0 ? `t${s.n}` : null,", to: "turn: `t${s.n + 1}`,",
    fails: ['test 61: a check that passed'] },
  { id: 'B5-2 a block is not reported', file: 'src/laws/gate.js', test: 'test/gate-marks.js',
    from: "    onCheck({ findings: res.findings, blocked: true, lawErrors });\n", to: "",
    fails: ['B5 hook: with ORUNMILA_GATE_MARKS=1'] },
  { id: 'B5-3 an unconfirmed turn is not reported as a skip', file: 'src/laws/gate.js', test: 'test/gate-marks.js',
    from: "      report({ skipped: 'could not confirm the current turn: the Stop payload carried no final message' });\n", to: "",
    fails: ['B5 hook: a Stop with no final text'] },
  { id: "B5-4 the loader's errors dropped (NF6)", file: 'src/opon/intake/adapters/law-gate.js', test: 'test/gate-marks.js',
    from: "if (Array.isArray(check.lawErrors) && check.lawErrors.length) detail.law_errors = check.lawErrors.map(String);", to: "void check.lawErrors;",
    fails: ['B5 (NF6)'] },
  { id: 'B5-5 the gate sends with the flag off', file: 'src/capture/claude-code/law-gate.js', test: 'test/gate-marks.js',
    from: "const marks = process.env.ORUNMILA_GATE_MARKS === '1' || process.argv.includes('--marks');", to: "const marks = true;",
    fails: ['B5 hook: with ORUNMILA_GATE_MARKS=1'] },
  // Slice B4: the Sentinel inside the intake (LD145).
  { id: 'B4-1 .orunmila/ not watched (N3)', file: 'src/opon/intake/sentinel.js', test: 'test/intake-sentinel.js',
    from: "const ignoreFor = (root) => effectiveIgnore(root).filter((e) => String(e).replace(/\\/+$/, '') !== WATCHED_ANYWAY);", to: "const ignoreFor = (root) => effectiveIgnore(root);",
    fails: ["B4 (N3): a write in the project's .orunmila/"] },
  { id: 'B4-2 no root on a sentinel mark (NF11)', file: 'src/opon/intake/sentinel.js', test: 'test/intake-sentinel.js',
    from: '    const detail = { root };\n    if (next) detail.size', to: '    const detail = {};\n    if (next) detail.size',
    fails: ['B4: a write under the root'] },
  { id: 'B4-3 a watch failure only printed (N2)', file: 'src/opon/intake/sentinel.js', test: 'test/intake-sentinel.js',
    from: "onError: (err) => gap(root,", to: "onError: (err) => void (root,",
    fails: ['B4 (N2): a folder the Sentinel cannot watch'] },
  { id: 'B4-4 the watcher never stops', file: 'src/opon/intake/sentinel.js', test: 'test/intake-sentinel.js',
    from: 'if (--w.users <= 0) close(root, w);', to: '--w.users;',
    fails: ['B4: two sessions on one root'] },
  { id: 'B4-5 a big file diffed (no too_large)', file: 'src/opon/intake/sentinel.js', test: 'test/intake-sentinel.js',
    from: "buf: null, binary, big: size > limit, ...times };", to: "buf: null, binary, big: false, ...times };", // WB4: a big file is now read in chunks
    fails: ['B4: a file over the diff size limit'] },
  { id: 'B4-6 intake run without the Sentinel', file: 'bin/orunmila.js', test: 'test/intake-sentinel.js',
    from: 'sentinel: true, // the Sentinel runs inside the intake', to: 'sentinel: false, // the Sentinel runs inside the intake',
    fails: ['B4 CLI: intake run watches'] },
  { id: 'B4-7 a sentinel mark reaches one session of the root', file: 'src/opon/intake/router.js', test: 'test/intake-sentinel.js',
    from: 'if (s.watched && s.root === root) engine.receive(normalise(s, { ...mark, session_id: id }), {}, keep);', to: 'if (s.watched && s.root === root) { engine.receive(normalise(s, { ...mark, session_id: id }), {}, keep); break; }',
    fails: ['B4: two sessions on one root'] },
  { id: "B4-8 the header does not list what the Sentinel does not watch", file: 'src/opon/intake/router.js', test: 'test/intake-sentinel.js',
    from: 'exclusions: sentinels.ignoreFor(root), ', to: 'exclusions: [], ',
    fails: ["B4 (N3): a write in the project's .orunmila/"] },
  // Slice B2: the hooks' sender and install --intake (LD133).
  { id: 'B2-1 the sender has no deadline', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: 'setTimeout(done, DEADLINE_MS).unref();', to: 'void DEADLINE_MS;',
    fails: ['test 85: a listener that never takes the line'] },
  { id: 'B2-2 a payload that is not JSON is dropped by the sender', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: '      payload = text;', to: '      return done();',
    fails: ['B2: a payload that is not JSON'] },
  { id: 'B2-3 the sender prints when there is no intake', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: 'done(); // no intake: nothing to send to', to: 'console.log(e && e.code); done(); // no intake',
    fails: ['test 85: with no intake running'] },
  { id: 'B2-4 the sender loads a repo file', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "const net = require('net');", to: "const net = require('net');\nrequire('../agents');",
    fails: ['LD122, LD133: the sender loads no repo file'] },
  { id: 'B2-5 install --intake covers edits only', file: 'bin/orunmila.js', test: 'test/intake-send.js',
    from: "for (const ev of INTAKE_COMMAND_EVENTS) mergeClaudeHook(settings, ev, '*', sender);", to: "for (const ev of INTAKE_COMMAND_EVENTS) mergeClaudeHook(settings, ev, 'Write|Edit|MultiEdit', sender);",
    fails: ['H2 CLI: install --intake registers HTTP hooks'] },
  { id: 'B2-6 install --intake misses SessionEnd', file: 'bin/orunmila.js', test: 'test/intake-send.js',
    from: "const INTAKE_COMMAND_EVENTS = ['SessionStart', 'PostToolUseFailure', 'SessionEnd'];", to: "const INTAKE_COMMAND_EVENTS = ['SessionStart', 'PostToolUseFailure'];",
    fails: ['H2 CLI: install --intake registers HTTP hooks'] },
  // Slice A1b: attribution, station 5 (LD176).
  { id: 'A1-1 no command child (step 3 dropped)', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "    if (!during && g.atChange && g.atChange.length) return explained('agent_command', g.atChange);\n", to: '',
    fails: ['A1 test 9'] },
  { id: 'A1-2 a time match with no end bound', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: 'c.end !== null && c.start <= lo && hi <= c.end', to: 'c.end !== null && c.start <= lo',
    fails: ['A1 step 2'] },
  { id: 'A1-3 a path outside the root is a byproduct', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: 'if (byproducts && g.target && !g.target.outside) {', to: 'if (byproducts && g.target) {',
    fails: ['A1 test 9'] },
  { id: 'A1-4 a read causes a change', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "const CHANGES_A_FILE = new Set(['created', 'modified', 'deleted']);", to: "const CHANGES_A_FILE = new Set(['created', 'modified', 'deleted', 'read']);",
    fails: ['A1 tests 6 and 67'] },
  { id: 'A1-5 a time match with any tool call, on any path', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "c.keys.has(g.key) && (c.writes || !protocol) && c.start !== null", to: "c.start !== null",
    fails: ['A1 step 2'] },
  { id: 'A1-6 the other causes at one step dropped', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: 'cause: ids.length > 1 ? { kind, ref: ids[0], also: ids.slice(1) } : { kind, ref: ids[0] }', to: 'cause: { kind, ref: ids[0] }',
    fails: ['A1 step 3'] },
  { id: 'A1-7 a started tool call is explained by itself', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "const own = glove((v) => v !== 'started');", to: 'const own = glove(() => true);',
    fails: ['A1 line 413'] },
  { id: 'A1-8 replay never hands the engine the byproducts list', file: 'src/opon/replay/index.js', test: 'test/attribute.js',
    from: 'byproducts: Array.isArray(config.byproducts) ? config.byproducts : null,', to: 'byproducts: null,',
    fails: ['A1 test 9', 'A1 step 4'] },
  // Slice A1c: what an unexplained change's neighbours were not credited for (LD178).
  { id: 'A1c-1 not_credited on an explained odù too', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "g.notCredited = (disk || g.stains.length || g.moved) && g.attr.attribution === 'unexplained' ? notCreditedOf(g) : undefined;", to: "g.notCredited = (disk || g.stains.length || g.moved) ? notCreditedOf(g) : undefined;",
    fails: ['A1c'] },
  { id: 'A1c-2 a command beside a change however long before it exited', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: 'c.exitAt < seen && seen - c.exitAt <= quiet', to: 'c.exitAt < seen',
    fails: ['A1c'] },
  { id: 'A1c-3 the gap after a call\'s end dropped', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "rel = { seen: 'after_end', gap_ms: ms(lo - c.end) };", to: "rel = { seen: 'after_end' };",
    fails: ['A1c'] },
  { id: 'A1c-4 a call with no outcome read as no start', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "else if (c.start === null) rel = { seen: 'no_start' };", to: "else if (c.end === null) rel = { seen: 'no_start' };",
    fails: ['A1c'] },
  { id: 'A1c-7 a change seen before the call started not told apart', file: 'src/opon/settle/engine.js', test: 'test/attribute.js',
    from: "        else if (c.start !== null && hi < c.start) rel = { seen: 'before_start', gap_ms: ms(c.start - hi) };\n", to: '',
    fails: ['A1c'] },
  { id: 'A1c-5 the odù log drops not_credited', file: 'src/opon/ledger/odu-log.js', test: 'test/attribute.js',
    from: '    ...(g.not_credited ? { not_credited: g.not_credited.map((e) => ({ ...e, ...(e.says ? { says: [...e.says] } : {}) })) } : {}),\n', to: '',
    fails: ['A1c'] },
  { id: 'A1c-6 the schema allows not_credited on any label', file: 'spec/odu.schema.json', test: 'test/attribute.js',
    from: '"if": {\n        "required": [\n          "not_credited"\n        ]\n      },', to: '"if": {\n        "required": [\n          "not_credited_never"\n        ]\n      },',
    fails: ['A1c'] },
  // Slice A2: overlapping sessions (LD179-LD181).
  { id: 'A2-1 a time match credits during overlap', file: 'src/opon/settle/engine.js', test: 'test/attribute-overlap.js',
    from: 'if (!during && g.changeSeen.length) {', to: 'if (g.changeSeen.length) {',
    fails: ['A2 line 404'] },
  { id: 'A2-2 a running command credits during overlap', file: 'src/opon/settle/engine.js', test: 'test/attribute-overlap.js',
    from: 'if (!during && g.atChange && g.atChange.length)', to: 'if (g.atChange && g.atChange.length)',
    fails: ['A2 test 37'] },
  { id: 'A2-3 no concurrent_sessions conflict', file: 'src/opon/settle/engine.js', test: 'test/attribute-overlap.js',
    from: "    if (during) return { ...UNEXPLAINED, conflicts: [conflictOf(g, 'concurrent_sessions', g.sources, { sessions: [...new Set([sessionId, ...g.overlap])].sort() })] };\n", to: '',
    fails: ['A2 test 37', 'A2 test 38'] },
  { id: 'A2-4 the conflict leaves this session out', file: 'src/opon/settle/engine.js', test: 'test/attribute-overlap.js',
    from: '[...new Set([sessionId, ...g.overlap])]', to: '[...new Set([...g.overlap])]',
    fails: ['A2 test 37'] },
  { id: 'A2-5 replay never reads the other sessions', file: 'src/opon/replay/index.js', test: 'test/attribute-overlap.js',
    from: 'root: header.project_root, others: others.spans });', to: 'root: header.project_root, others: null });',
    fails: ['A2 test 37', 'A2 test 38'] },
  { id: 'A2-6 a session whose log does not verify is skipped', file: 'src/opon/replay/index.js', test: 'test/attribute-overlap.js',
    from: '      spans.push({ id: name, ...ALWAYS });\n', to: '',
    fails: ['A2 LD179'] },
  { id: 'A2-7 the odù log drops conflicts', file: 'src/opon/ledger/odu-log.js', test: 'test/attribute-overlap.js',
    from: '    conflicts: g.conflicts.map((c) => ({ ...c, sources: [...c.sources], said: Object.fromEntries(Object.entries(c.said).map(([k, v]) => [k, [...v]])), ...(c.sessions ? { sessions: [...c.sessions] } : {}) })),\n', to: '',
    fails: ['A2 test 37'] },
  { id: 'A2-8 the commands running at an overlapped change not named', file: 'src/opon/settle/engine.js', test: 'test/attribute-overlap.js',
    from: "    for (const ref of g.overlap && g.overlap.length ? g.atChange || [] : []) out.push({ kind: 'agent_command', ref, seen: 'while_running' });\n", to: '',
    fails: ['A2 test 37'] },
  // Slice C1: confidence from the cause kinds (LD185).
  { id: 'C1-1 a direct cause lowered when the Sentinel has no mark for it', file: 'src/opon/settle/engine.js', test: 'test/confidence.js',
    from: "if (kind && kind !== 'byproduct') return 'high';", to: "if (kind && kind !== 'byproduct') return g.sources.includes('sentinel') || !g.key.startsWith('file:') ? 'high' : 'medium';",
    fails: ['C1 test 44', 'C1 line 427'] },
  { id: 'C1-2 a time match is high', file: 'src/opon/settle/engine.js', test: 'test/confidence.js',
    from: "if (kind === 'time_match' || kind === 'agent_command') return 'medium';", to: "if (kind === 'agent_command') return 'medium';",
    fails: ['C1 line 423'] },
  { id: 'C1-3 a claim alone is not low', file: 'src/opon/settle/engine.js', test: 'test/confidence.js',
    from: "    if (g.sources.every((s) => s === 'agent_claim')) return 'low';\n", to: '',
    fails: ['C1 line 425'] },
  { id: 'C1-4 an uncredited change no Sentinel or git saw is high', file: 'src/opon/settle/engine.js', test: 'test/confidence.js',
    from: "if (disk) return g.sources.some((s) => s === 'sentinel' || s === 'git') ? 'high' : 'medium';", to: "if (disk) return 'high';",
    fails: ['C1 LD185 (5)'] },
  { id: 'C1-5 a call with only started is high', file: 'src/opon/settle/engine.js', test: 'test/confidence.js',
    from: "return g.sources.some((s) => GLOVE.has(s)) ? 'medium' : 'high';", to: "return 'high';",
    fails: ['C1 line 413'] },
  { id: 'C1-6 the odù log drops confidence', file: 'src/opon/ledger/odu-log.js', test: 'test/confidence.js',
    from: '    confidence: g.confidence,\n', to: '',
    fails: ['C1 test 44', 'C1 test 67', 'C1 test 68'] },
  { id: 'C1-7 the schema does not require confidence', file: 'spec/odu.schema.json', test: 'test/confidence.js',
    from: '"confidence",\n    "conflicts",', to: '"conflicts",',
    fails: ['C1: the odù schema requires confidence'] },
  // Slice C2: claim capture without AI (LD186).
  { id: 'C2-1 a path lent by an earlier sentence makes a file claim', file: 'src/opon/corroborate/claims.js', test: 'test/claims.js',
    from: 'c.verbs.length && !c.inheritedTargets ?', to: 'c.verbs.length ?',
    fails: ['C2 file claims and command claims'] },
  { id: 'C2-2 a mentioned path makes a file claim with no verb used', file: 'src/opon/corroborate/claims.js', test: 'test/claims.js',
    from: 'c.verbs.length && !c.inheritedTargets ?', to: '!c.inheritedTargets ?',
    fails: ['C2: a path only mentioned'] },
  { id: 'C2-3 an unconfirmed claim is read', file: 'src/opon/corroborate/claims.js', test: 'test/claims.js',
    from: " || d.claim_unconfirmed === true || typeof d.text !== 'string'", to: " || typeof d.text !== 'string'",
    fails: ['C2 guarantee 10'] },
  { id: 'C2-4 every verification word is a command claim', file: 'src/opon/corroborate/claims.js', test: 'test/claims.js',
    from: 'const commands = [...new Set(findExecutionClaims(c.text))];', to: 'const commands = [...new Set(c.verificationWords)];',
    fails: ['C2 file claims and command claims'] },
  { id: 'C2-5 every target is a file', file: 'src/opon/corroborate/claims.js', test: 'test/claims.js',
    from: "c.targets.filter((t) => t.kind === 'path')", to: 'c.targets',
    fails: ['C2 file claims and command claims'] },
  // Slice C3a: the fields every conflict shares, and unconfirmed_by_filesystem (LD188).
  { id: 'C3a-1 no unconfirmed_by_filesystem conflict', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if (g.key.startsWith('file:') && gloveEdit &&", to: 'if (false && gloveEdit &&',
    fails: ['C3a test 44'] },
  { id: 'C3a-2 unconfirmed while the Sentinel was down or out of scope', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "witness(g, 'sentinel').status === 'saw_nothing'", to: "witness(g, 'sentinel').status !== 'saw'",
    fails: ['C3a test 69'] },
  { id: 'C3a-3 a conflict says nothing of what each source said', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'for (const s of names) said[s] = g.says.filter((v, i) => g.sources[i] === s);', to: 'for (const s of names) said[s] = [];',
    fails: ['C3a test 44'] },
  { id: 'C3a-4 the schema does not require conflicts', file: 'spec/odu.schema.json', test: 'test/conflicts.js',
    from: '"conflicts",\n    "lease",', to: '"lease",',
    fails: ['C3a: the odù schema requires conflicts'] },
  // Slice C3b: outcome missing, judged at the end of the call's turn; the call's group waits for it (LD189).
  { id: 'C3b-1 no wait for a call in flight', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if (startedIn(g).some((id) => inFlight.get(id).end === null)) return 'call';", to: "if (false) return 'call';",
    fails: ['C3b: no verdict before the end of its turn', 'C3b, the late report'] },
  { id: "C3b-2 the turn's end does not end a call's wait", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "      endCalls((c) => c.turn !== null && c.turn === (m.target.id || m.turn), now, denied);\n", to: "",
    fails: ['C3b test 71'] },
  { id: "C3b-3 the session's end does not end a call's wait", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if (m.says === 'ended' && m.target && m.target.kind === 'session') endCalls(", to: 'if (false) endCalls(',
    fails: ["C3b: the session's end"] },
  { id: "C3b-4 the intake's downtime does not end a call's wait", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'endCalls((t) => t.start <= from, from);', to: 'void 0;',
    fails: ['C3b: "gap" only'] },
  { id: 'C3b-5 a covering gap never named', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: " : covered ? 'gap' : t.denied", to: ' : t.denied',
    fails: ['C3b: "gap" only', '1.5 (D2a): a call of a refused turn'] },
  { id: "C3b-6 the payload's interrupted not read", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'if (m.detail && m.detail.interrupted === true) c.interrupted = true;', to: 'void 0;',
    fails: ['C3b test 71'] },
  { id: 'C3b-7 the ceiling cuts a call in flight', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "hold === 'call' || hold === 'sweep' || (g.isCommand", to: "hold === 'sweep' || (g.isCommand",
    fails: ['C3b, the late report'] },
  { id: 'C3b-8 the ceiling not restarted after a wait that outlasted it', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'released !== null && released > g.first + ceiling ? released + ceiling + stalledAfter(released) : g.first + ceiling + stalledAfter(g.first)', to: 'g.first + ceiling',
    fails: ['C3b, the late report'] },
  { id: 'C3b-9 a released group does not wait from its release', file: 'src/opon/settle/engine.js', test: 'test/settle.js',
    from: 'released !== null && released > fromMarks ? released : fromMarks', to: 'fromMarks',
    fails: ['test 8 (rule 8)'] },
  { id: 'C3b-10 the schema does not ask an outcome_missing for its call', file: 'spec/odu.schema.json', test: 'test/conflicts.js',
    from: '"ref",\n            "why"', to: '"why"',
    fails: ['C3b: a call with its outcome'] },
  // Slice C3a2: a late Glove edit confirmed by the Sentinel's sighting in the odù of its call it amends (LD190).
  { id: 'C3a2-1 the amended odù\'s sighting never counts', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'const seenBefore = g.amended && g.amended.seen &&', to: 'const seenBefore = false &&',
    fails: ['C3a2'] },
  { id: 'C3a2-2 an amended odù counts as seen though no witness saw it change', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'g.amended && g.amended.seen && g.hints', to: 'g.amended && g.hints',
    fails: ['C3a2'] },
  { id: "C3a2-3 another call's sighting confirms the edit", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: '&& g.amended.causes.has(h));', to: ');',
    fails: ['C3a2'] },
  // Slice C3c: phantom command claims and the pipe rule (LD191).
  { id: 'C3c-1 a pass through a pipe proves it (no pipe rule)', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "const piped = (r) => r.outcome !== null && r.outcome.status === 'pass' && hasUnguardedPipe(r.text);", to: 'const piped = () => false;',
    fails: ['C3c test 39'] },
  { id: 'C3c-2 any command backs a claim about tests', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: '.filter((r) => !tests || isTestRun(r.text));', to: '.filter(() => true);',
    fails: ['C3c test 4b: "tests pass" with no test run'] },
  { id: 'C3c-3 a failed run after a pass does not undo it', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if (runStatus(r) !== 'unknown') backed = runStatus(r) === 'pass';", to: "if (runStatus(r) === 'pass') backed = true; else if (backed === null && runStatus(r) === 'fail') backed = false;",
    fails: ['C3c test 4b: "tests pass" after'] },
  { id: "C3c-4 a capture gap leaves the Glove healthy", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "!gaps.some((x) => (x.who === 'both' || x.who === 'glove') && x.from <= at)", to: 'true',
    fails: ['C3c: a command claim not about tests'] },
  { id: 'C3c-5 a turn that never ended leaves the Glove healthy', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: ' && [...turnsSeen].every((t) => turnsEnded.has(t) || turnStart.get(t) > by);', to: ';',
    fails: ['C3c line 352'] },
  { id: 'C3c-6 a change to the hook settings leaves the Glove healthy', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'const gloveHealthy = (at, by) => !hooksChanged &&', to: 'const gloveHealthy = (at, by) =>',
    fails: ['C3c line 352'] },
  { id: 'C3c-7 every phantom claim at high', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "const confidence = why !== 'unknown' && gloveHealthy(g.sealedAt, g.last) ? 'high' : 'low';", to: "const confidence = 'high';",
    fails: ['C3c test 39', 'C3c: a command claim not about tests', 'C3c line 352'] },
  { id: 'C3c-8 a claim with no failed run reads as failed', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "backed === false ? 'failed' : 'unknown'", to: "'failed'",
    fails: ['C3c test 39'] },
  { id: "C3c-9 the schema does not ask a phantom_claim for its fields", file: 'spec/odu.schema.json', test: 'test/conflicts.js',
    from: '"phrases",\n                  "runs"', to: '"phrases"',
    fails: ['C3c: the schema asks'] },
  // Slice C3c2: a turn begun after a claim's turn ended does not count against the Glove's health (LD193).
  { id: 'C3c2-1 a turn begun after the claim counts against the Glove', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: '|| turnStart.get(t) > by);', to: ');',
    fails: ['C3c2'] },
  // Slice C3d1: phantom file claims (LD192).
  { id: 'C3d1-1 file claims are never judged', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'const f = fileVerdict(at.turn, w);', to: 'const f = null;',
    fails: ['C3d1 test 4', 'C3d1 line 432'] },
  { id: 'C3d1-2 a change still settling does not back the claim', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if ([...unsealed.values()].some((u) => u.key.startsWith('file:') &&", to: "if (false && [...unsealed.values()].some((u) => u.key.startsWith('file:') &&",
    fails: ['C3d1: a change this session'] },
  { id: 'C3d1-3 a bare name matches no path', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "target === p || target.endsWith('/' + p)", to: 'target === p',
    fails: ['C3d1: a change this session'] },
  { id: 'C3d1-4 an absolute path under the root is not made relative', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if (ci === true ? p.toLowerCase().startsWith(r.toLowerCase() + '/') : p.startsWith(r + '/')) p = p.slice(r.length + 1);", to: '', // W3b: claimPath
    fails: ['C3d1: a change this session'] },
  { id: "C3d1-5 an earlier turn's change backs this turn's claim", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'const ofTurn = (h) => Boolean(h) && callTurn.get(h) === turn;', to: 'const ofTurn = (h) => Boolean(h);',
    fails: ['C3d1 line 432'] },
  { id: 'C3d1-6 a net change of false backs the claim', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'if (mine.some((ch) => ch.changed !== false)) return null;', to: 'if (mine.length) return null;',
    fails: ['C3d1 line 432'] },
  { id: "C3d1-7 another session's change is no_event, low", file: 'src/opon/settle/engine.js', test: 'test/attribute-overlap.js',
    from: "const why = mine.length ? 'unchanged' : others.length ? 'not_credited' : 'no_event';", to: "const why = mine.length ? 'unchanged' : 'no_event';",
    fails: ['C3d1 test 38'] },
  { id: 'C3d1-8 no concurrent_sessions note on the claim', file: 'src/opon/settle/engine.js', test: 'test/attribute-overlap.js',
    from: '...(f.sessions.length ? [conflictOf(cg', to: '...(false ? [conflictOf(cg',
    fails: ['C3d1 test 38'] },
  { id: 'C3d1-9 the schema does not ask a file phantom_claim for its path', file: 'spec/odu.schema.json', test: 'test/conflicts.js',
    from: '"path",\n                  "targets"', to: '"targets"',
    fails: ['C3d1: the schema asks'] },
  // Slice C3d2: silent change (LD194).
  { id: 'C3d2-1 a silent change is never judged', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'const silent = g.judged.length ? silentOf(g) : null;', to: 'const silent = null;',
    fails: ['C3d2 test 5'] },
  { id: "C3d2-2 a change does not wait for its turn's end", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'if (g.after.length || g.judged.some((x) => overAt(x) === null)) {', to: 'if (g.after.length) {',
    fails: ['C3d2 test 5', 'C3d2: no verdict'] },
  { id: 'C3d2-3 a mention in the claims is ignored', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'if (!read.length || read.some((c) => c.paths.some((w) => named(g.target.path, asWritten(w))))) return null;', to: 'if (!read.length) return null;',
    fails: ['C3d2: a change its turn'] },
  { id: 'C3d2-4 no claim read still gives a verdict', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'if (!read.length || read.some(', to: 'if (read.some(',
    fails: ['C3d2: no verdict'] },
  { id: 'C3d2-5 a claim that could not be confirmed is read', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "typeof d.text === 'string' && d.claim_unconfirmed !== true) heard.set", to: "typeof d.text === 'string') heard.set",
    fails: ['C3d2: no verdict'] },
  { id: "C3d2-6 the session's end does not end a turn", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if (m.says === 'ended' && m.target && m.target.kind === 'session' && sessionOver === null) sessionOver = now; // C3d2", to: '',
    fails: ['C3d2: no verdict'] },
  // C3d2-7 retired by Q29 (LD245): it guarded the rule Q29 reverses (the intake's downtime ended a turn). Q29-1 guards the reverse.
  { id: "Q29-1 the intake's downtime ends a turn again", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "    if (who === 'both') endCalls((t) => t.start <= from, from);", to: "    if (who === 'both') { endCalls((t) => t.start <= from, from); for (const [t, at] of turnStart) if (at <= from && !turnOver.has(t)) turnOver.set(t, from); }",
    fails: ['C3d2 Q29'] },
  { id: 'Q29-2 the verdict names no downtime', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: ', ...(downtime.length ? { downtime } : {}) });', to: ' });',
    fails: ['C3d2 Q29'] },
  { id: "Q29-3 a downtime outside the turn is named", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "gaps.filter((x) => x.who === 'both' && inside(x))", to: "gaps.filter((x) => x.who === 'both')",
    fails: ['C3d2 Q29'] },
  { id: 'Q29-4 the schema takes any downtime', file: 'spec/odu.schema.json', test: 'test/conflicts.js',
    from: '"downtime": {\n                  "type": "array",\n                  "items": {\n                    "type": "integer",', to: '"downtime": {\n                  "type": "array",\n                  "items": {',
    fails: ['C3d2: the schema asks a silent_change'] },
  { id: 'Q29-5 the feedback drops the downtime', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: ', ...(c.downtime ? { downtime: [...c.downtime] } : {}) });', to: ' });',
    fails: ['Q30 (LD246)'] },
  { id: 'Q30-1 a change outside the project is counted as undisclosed', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: "o.target.outside === true ? 'undisclosed_outside' : 'undisclosed_changes'", to: "'undisclosed_changes'",
    fails: ['Q30 (LD246)'] },
  { id: 'Q30-2 the summary does not count the changes outside', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: '    t.summary.undisclosed_outside = t.undisclosed_outside.length;\n', to: '',
    fails: ['Q30 (LD246)'] },
  { id: 'C3d2-8 a change shown unchanged is judged, and waits', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "if (!g.key.startsWith('file:') || g.net === undefined || g.net.changed === false ||", to: "if (!g.key.startsWith('file:') || g.net === undefined ||",
    fails: ['C3d2: grouping is unchanged'] },
  { id: 'C3d2-9 an odù that amends a waiting one comes before it', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'g.after = [g.amends, g.continues].filter((x) => x !== null && waiting.some((w) => w.id === x));', to: 'g.after = [];',
    fails: ['C3d2: an odù that amends'] },
  { id: 'C3d2-10 only a claim with an action verb mentions a path', file: 'src/opon/corroborate/claims.js', test: 'test/conflicts.js',
    from: 'if (text === null) return [];\n  const own', to: 'return [...new Set(claimsOf(mark).flatMap((c) => c.files))];\n  const own',
    fails: ['C3d2: a change its turn'] },
  { id: 'C3d2-11 the schema does not ask a silent_change for its turns', file: 'spec/odu.schema.json', test: 'test/conflicts.js',
    from: '"turns",\n                "claim_seqs"', to: '"claim_seqs"',
    fails: ['C3d2: the schema asks'] },
  // Slice C3e: contradiction (LD199).
  { id: 'C3e-1 a contradiction is never recorded', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "out.push(conflictOf(g, 'contradiction', ['hook', 'sentinel']));", to: 'void 0;',
    fails: ['C3e line 435'] },
  { id: 'C3e-2 an account holding the other\'s still contradicts it', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: '![...hookEnds].some((e) => sentinelEnds.has(e))', to: "[...hookEnds].join() !== [...sentinelEnds].join()",
    fails: ['C3e: accounts that follow'] },
  { id: "C3e-3 a temp file's or a folder's mark counts as the file's account", file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'g.real[i] && g.sources[i] === s && DISK.has(v)', to: 'g.sources[i] === s && DISK.has(v)',
    fails: ['C3e: accounts that follow'] },
  // Slice L1a: the odù log one record at a time (LD200).
  { id: 'L1a-1 the writer writes a group not sealed', file: 'src/opon/ledger/odu-log.js', test: 'test/opon-live.js',
    from: "if (g.state !== 'sealed') return null;", to: '',
    fails: ['L1a'] },
  { id: "L1a-2 the writer's seq skips", file: 'src/opon/ledger/odu-log.js', test: 'test/opon-live.js',
    from: 'seal({ ...oduRecord(g, sourceOf), seq: prev.seq + 1 }, prev.hash);', to: 'seal({ ...oduRecord(g, sourceOf), seq: prev.seq + 2 }, prev.hash);',
    fails: ['L1a'] },
  // Slice L1b: the engine's fingerprint queue (LD200 (2)).
  { id: 'L1b-1 a group asks again for its own fingerprint', file: 'src/opon/settle/engine.js', test: 'test/opon-live.js',
    from: ' && g.fpAsked !== g.lastOther) {', to: ') {',
    fails: ['L1b'] },
  { id: 'L1b-2 an excluded path is due a fingerprint', file: 'src/opon/settle/engine.js', test: 'test/opon-live.js',
    from: '!g.target.outside && !isIgnored(g.target.path, exclusions) && g.fpAsked', to: '!g.target.outside && g.fpAsked',
    fails: ['L1b'] },
  { id: 'L1b-3 a path outside the root is due a fingerprint', file: 'src/opon/settle/engine.js', test: 'test/opon-live.js',
    from: '&& !g.target.outside && !isIgnored(g.target.path, exclusions) && g.fpAsked', to: '&& !isIgnored(g.target.path, exclusions) && g.fpAsked',
    fails: ['L1b'] },
  { id: 'L1b-4 a read is due a fingerprint', file: 'src/opon/settle/engine.js', test: 'test/opon-live.js',
    from: "if (g.key.startsWith('file:') && g.says.some((v) => DISK.has(v)) && !g.target.outside", to: "if (g.key.startsWith('file:') && !g.target.outside",
    fails: ['L1b'] },
  // Slice L1c: the router's live path (LD200).
  { id: 'L1c-1 no fingerprinted mark is written', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: 'while (st.on && st.due.length) receive(', to: 'while (false) receive(',
    fails: ['L1c guarantee 3'] },
  { id: 'L1c-2 no odù is written to odu.jsonl', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: '          appendFileNow(st.file, text);\n', to: '', // TE1's rest (LD285): the append now names its text for the guard
    fails: ['L1c guarantee 3'] },
  { id: 'L1c-3 a live failure breaks capture', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: "stop(st, `its odù log could not be begun (${e.code || e.message})`);", to: 'throw e;',
    fails: ['L1c: a failure'] },
  { id: 'L1c-4 the live path runs with the flag off', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'const live = o.baseline ? createLive(', to: 'const live = true ? createLive(',
    fails: ['L1c: with the flag off'] },
  { id: "L1c-5 the live engine has no baseline", file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'baseline === null ? null : baselineMap(baseline)', to: 'null',
    fails: ['L1c guarantee 3'] },
  { id: 'L1c-6 a failure mid-session breaks capture', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: 'stop(st, e.message);', to: 'throw e;',
    fails: ['L1c: an odù log that stops'] },
  { id: "L1c-7 an ended session's span never closes", file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: 'st.span.to = rec.mono_ns;', to: 'void 0;',
    fails: ['L2 Q11 (2) (a)'] },
  // Slice L1d: a reopened session replayed into a fresh engine (LD200 (6)).
  { id: 'L1d-1 a reopened session has no live engine', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'lv = live.resume(dir, header,', to: 'lv = null && live.resume(dir, header,',
    fails: ['L1d guarantee 3'] },
  { id: "L1d-2 an odù log that is not replay's start is appended to", file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: 'if (!start) stop(st,', to: 'if (false) stop(st,', // LD287: the resume compares a line at a time
    fails: ['L1d: an odù log on disk'] },
  { id: 'L1d-3 an odù log a crash cut short is not caught up', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: '          for (; i < lines.length; i++) fs.writeSync(fd, lines[i]);\n', to: '', // LD287
    fails: ['L1d guarantee 3'] },
  // Slice L2: overlap from the session's own log (Q11 (2) (a), LD202).
  { id: 'L2-1 replay reads the folders though the log names its peers', file: 'src/opon/replay/index.js', test: 'test/opon-live.js',
    from: "const marked = recs.slice(1).some((m) => m.says === 'overlapped');", to: 'const marked = false;',
    fails: ['L2 Q11 (2) (a)'] },
  { id: 'L2-2 replay does not apply the marks', file: 'src/opon/replay/index.js', test: 'test/opon-live.js',
    from: "if (marked && m.says === 'overlapped') applyOverlapped(others.spans, m);", to: 'void 0;',
    fails: ['L2 Q11 (2) (a)'] },
  { id: 'L2-3 the live engine ignores the marks', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: "if (rec.says === 'overlapped') applyOverlapped(st.others, rec);", to: 'void 0;',
    fails: ['L2 Q11 (2) (a)'] },
  { id: "L2-4 a session's end is not named to its peers", file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: '    if (ended) {\n      for (const t of held.values())', to: '    if (false) {\n      for (const t of held.values())', // AT1b braced it
    fails: ['L2 Q11 (2) (a)', 'L2 through the router'] },
  { id: 'L2-5 a new session is not named to its peers', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    // AT1b (LD330) folded the two directions into one loop: the new session's own log no longer names its peers.
    from: "if ((!known && near) || (known", to: "if ((!known && near && into !== st) || (known",
    fails: ['L2 Q11 (2) (a)', 'L2 through the router'] },
  { id: 'L2-6 the router never pairs', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'if (s.lv) live.pair(s.lv); // L2 (LD202)', to: 'void 0; // L2 (LD202)', // SN1's finish pairs too, without the comment
    fails: ['L2 through the router'] },
  { id: 'L2-7 an ended session may be named without its end', file: 'spec/mark.schema.json', test: 'test/opon-live.js',
    from: '"then": { "required": ["to"] },\n            "else": { "not": { "required": ["to"] } }', to: '"then": {},\n            "else": { "not": { "required": ["to"] } }',
    fails: ['L2 through the router'] },
  // Slice L1e: a reopened session's arms (LD200 (6)), from the Phase 3 close-out's cold verify.
  { id: "L1e-1 a reopened session's replay writes its fingerprints", file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: '      st.opon.fingerprintsDue();\n', to: '      st.due.push(...st.opon.fingerprintsDue());\n',
    fails: ['L1e'] },
  { id: 'L1e-2 a missing odù log is not written at a reopen', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: '      else {\n        const fd = disk === null ?', to: '      else if (disk !== null) {\n        const fd = disk === null ?', // LD287
    fails: ['L1e'] },
  // Slice K1: the closeout's force-seal (LD204; provisional, Q17).
  { id: "K1-1 the closeout's end mark seals nothing", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'out.push(...closeoutNow()); // K1 (LD204)', to: 'void 0; // K1 (LD204)',
    fails: ['K1 lines 451-452', 'K1 test 13'] },
  { id: 'K1-2 a change waiting for its turn is left unsealed', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'const sealing = [...waiting.splice(0, waiting.length), ...rest]', to: 'const sealing = [...rest]',
    fails: ['K1 lines 451-452'] },
  { id: "K1-3 a call's wait does not end at the closeout", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: '    endCalls(() => true, now);\n    const rest = [...unsealed.values()];', to: '    const rest = [...unsealed.values()];',
    fails: ['K1 lines 451-452'] },
  // Slice L1f: a reopen whose odù log cannot be read (from the Phase 3 prose cold pass).
  { id: 'L1f-1 an unreadable odù log at a reopen breaks the restart', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: 'stop(st, `it could not be resumed (${e.code || e.message})`);', to: 'throw e;',
    fails: ['L1f'] },
  // Slice K2: the full rescan through replay (LD207; provisional, Q17).
  { id: 'K2-1 a change only the rescan saw is never an odù', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'if (before !== null && after !== null && before !== after) missed = { before, after };', to: 'if (false) missed = { before, after };',
    fails: ['K2 line 450'] },
  { id: 'K2-2 an unknown before is read as a change', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'if (before !== null && after !== null && before !== after) missed', to: 'if (before !== after) missed',
    fails: ['K2 line 450'] },
  { id: "K2-3 the sweep's group is not held open", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "if (g.sweep) return 'sweep';", to: 'void 0;',
    fails: ['K2 line 450'] },
  { id: 'K2-4 no missed_live conflict', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "if (g.missed && g.net.changed === true) out.push(conflictOf(g, 'missed_live',", to: "if (false) out.push(conflictOf(g, 'missed_live',",
    fails: ['K2 line 450'] },
  { id: 'K2-5 a change only the rescan saw is high', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "if (g.missed) return g.sources.includes('git') ? 'high' : 'medium';", to: 'void 0;',
    fails: ['K2 line 450'] },
  // Slice K5: the live intake runs the closeout (LD208; provisional, Q17).
  { id: 'K5-1 the intake never runs the closeout', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: '        s.closeoutAt = true; // once per session\n        (o.asyncStart ? sweepOffThread : sweep)(id, s);', to: '        s.closeoutAt = true; // once per session\n        void 0;', // LD286, SN2: the closeout's call names both paths
    fails: ["K5 lines 445-452"] },
  { id: 'K5-2 an unchanged file is rescanned', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "          if (s.baseMap.get(e.path) === e.fingerprint && last(e.path) === e.fingerprint) continue;\n", to: '',
    fails: ["K5 lines 445-452"] },
  { id: 'K5-3 a baseline file now gone is not rescanned', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "for (const p of gone) {", to: "for (const p of []) {",
    fails: ["K5 lines 445-452"] },
  { id: 'K5-4 the sweep never ends', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "    engine.receive(mark(who, 'exited', end), {});\n", to: '',
    fails: ["K5 lines 445-452"] },
  // Slice K4: the session footer (LD209; provisional, Q17).
  { id: 'K4-1 no footer is written', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: 'writeFooter(st, rec); // K4', to: 'void 0; // K4',
    fails: ['K4 line 454'] },
  { id: "K4-2 verify does not compare the footer's hashes", file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: 'return r.hash === line.hash ? null :', to: 'return true ? null :',
    fails: ['K4 line 454'] },
  { id: 'K4-3 a broken footer still verifies', file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: ' && (!footer || footer.ok) && !(!footer && closedOut),', to: ',', // SEC2 (LD415): the ok line gained the closedOut guard and moved onto its own line
    fails: ['K4 line 454'] },
  { id: "K4-4 verify never checks the footer's odù line", file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: '  if (f.odu) {\n', to: '  if (false) {\n',
    fails: ['K4 line 454'] },
  // Slice K5b: the closeout across a restart (LD210 (1)).
  { id: 'K5b-1 a session swept before a restart is swept again', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: '    if (t.swept) facts.closeoutAt = true;\n    else if', to: '    if',
    fails: ['K5b'] },
  { id: 'K5b-2 a restart inside the lag grace never sweeps', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'else if (t.ended && lv) facts.closeoutAt = BigInt(clock().mono) + facts.graceNs;', to: 'else if (false) void 0;',
    fails: ['K5b'] },
  // Slice K2r: a missed change reads its latest rescan (LD210 (6), which names it K2b).
  { id: "K2r-1 a missed change keeps its first rescan", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'const after = g.fp ? g.fp.state : g.missed.after;', to: 'const after = g.missed.after;',
    fails: ["K2r (LD210 (6)"] },
  // Slice K4b: the footer pinned, the odù log chain-checked (LD210 (5)).
  { id: "K4b-1 a footer of another session verifies", file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: 'if (recs[0] && f.session_id !== recs[0].session_id) return', to: 'if (false) return',
    fails: ['K4b'] },
  { id: "K4b-2 a footer naming another line than the closeout's end verifies", file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: "const closes = end.says === 'exited'", to: "const closes = true || end.says === 'exited'", // SEC2 (LD415): the closeout-end check is now a named `closes` (closeout or intake)
    fails: ['K4b'] },
  { id: 'K4b-3 the odù log the footer names is not chain-checked', file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: 'if (!chain.ok && (!chain.cut || chain.line <= f.odu.seq + 1)) return', to: 'if (false) return',
    fails: ['K4c (LD211 (4), LD214'] },
  // Slice C3d3b: a mention in a table row or a code block (LD210 (4)).
  { id: 'C3d3b-1 the text is cleaned before mentions are read', file: 'src/opon/corroborate/claims.js', test: 'test/conflicts.js',
    from: 'const own = stripWrapperTags(text);', to: "const own = require('../../reconcile/sanitize').sanitize(text);",
    fails: ['C3d3b'] },
  // Slice K1b: no fingerprint after the closeout (LD210 (3)).
  { id: 'K1b-1 a fingerprint is asked after the closeout', file: 'src/opon/settle/engine.js', test: 'test/opon-live.js',
    from: '    due.length = 0; // K1b', to: '    void 0; // K1b',
    fails: ['K1b'] },
  // Slice K5c: the rescan against what the session last knew (LD210 (2)).
  { id: 'K5c-1 the rescan reads the baseline only', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'const known = s.lv && s.lv.on ? s.lv.opon.lastStates() : new Map();', to: 'const known = new Map();',
    fails: ['K5c'] },
  // Slice K2r2: a rescan mark keeps its own path (LD211 (1), (6); LD214).
  { id: 'K2r2-1 a rescan of a temp or swap file is read as the file it stands for', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "typeof m.target.path === 'string' && !rescanned && !fromGit) {", to: "typeof m.target.path === 'string' && !fromGit) {",
    fails: ['K2r2'] },
  // Slice K2r3: a missed change's action and conflict read its latest rescan (LD211 (3), LD214).
  { id: "K2r3-1 a missed change's action follows its first rescan", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "net.after === 'absent' ? 'deleted' : 'modified') : g.stains", to: "g.missed.after === 'absent' ? 'deleted' : 'modified') : g.stains",
    fails: ['K2r3'] },
  { id: 'K2r3-2 a missed change back to its before is still missed_live', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'if (g.missed && g.net.changed === true) out.push(', to: 'if (g.missed) out.push(',
    fails: ['K2r3'] },
  // Slice K4c: a crash cut excused only after the footer's line (LD211 (4), LD214).
  { id: "K4c-1 a cut at the footer's own odù line is excused", file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: '(!chain.cut || chain.line <= f.odu.seq + 1)', to: '!chain.cut',
    fails: ['K4c'] },
  // Slice Q22a: the checklist's renamed-away path (LD213).
  { id: 'Q22-A7-1 a renamed-away path keeps its old state', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "if (!waiting.length) lastState.set(fromKey, 'absent');", to: 'void 0;',
    fails: ['Q22 A7'] },
  // Slice C3d3: a mention read in any sentence (LD203).
  { id: 'C3d3-1 only a sentence the reader takes as a claim mentions a path', file: 'src/opon/corroborate/claims.js', test: 'test/conflicts.js',
    from: 'const pathsIn = (t) => extractTargets(t).filter(', to: 'const pathsIn = (t) => extractClaims(t).flatMap((c) => c.targets).filter(',
    fails: ["C3d3 line 434"] },
  // Slice K7: a phantom file claim waits for the closeout's rescan (Q21 (a), LD216).
  { id: 'K7-1 a waiting claim is never rated high', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "a.make(walkedUnchanged(a.path) ? 'high' : 'low')", to: "a.make('low')",
    fails: ['K7 tests 4 and 73'] },
  { id: 'K7-2 a failed walk still rates a claim high', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'return baseline !== null && sweepPassed && ', to: 'return baseline !== null && ',
    fails: ['K7 tests 4 and 73'] },
  { id: 'K7-3 an excluded path is rated high', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "!p.startsWith('../') && !isIgnored(p, exclusions) && ", to: "!p.startsWith('../') && ",
    fails: ['K7 tests 4 and 73'] },
  { id: 'K7-4 a path the rescan found changed is rated high', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: ' && ![...rescannedPaths].some((t) => named(fold(t), fold(p)));', to: ';',
    fails: ['K7 tests 4 and 73'] },
  { id: 'K7-5 a phantom file claim seals at its turn, not the closeout', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'else awaiting.push({ make, path: w });', to: "else out.push(make('low'));",
    fails: ['K7 tests 4 and 73'] },
  { id: 'K7-6 a sweep whose walk threw still says pass', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "        walked = 'fail';\n", to: '',
    fails: ['K7 tests 4 and 73 live'] },
  // Slice K3: git as the closeout's last witness (LD217).
  { id: "K3-1 a git mark of a temp file is aliased to its file", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: '&& !rescanned && !fromGit) {', to: '&& !rescanned) {',
    fails: ['K3 step 3 (LD217)'] },
  { id: 'K3-2 a git mark with no group opens an odù of its own', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "if (fromGit && key.startsWith('file:') && !live.get(key)", to: "if (false && key.startsWith('file:') && !live.get(key)",
    fails: ['K3 step 3 (LD217)'] },
  { id: 'K3-3 a missed change git saw stays medium', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "if (g.missed) return g.sources.includes('git') ? 'high' : 'medium';", to: "if (g.missed) return 'medium';",
    fails: ['K3 step 3 (LD217)'] },
  { id: 'K3-4 no git witness on the group record', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "{ git: witness(g, 'git') }", to: '{}',
    fails: ['K3 step 3 (LD217)'] },
  { id: 'K3-5 the odù log drops the git witness', file: 'src/opon/ledger/odu-log.js', test: 'test/closeout.js',
    from: ', ...(g.witness_status.git ? { git: witnessEntry(g.witness_status.git) } : {})', to: '',
    fails: ['K3 step 3 (LD217)'] },
  { id: "K3-6 a git receipt makes the sweep's action", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "      real = false; // a receipt never makes the sweep's action\n", to: '',
    fails: ['K3 step 3 (LD217)'] },
  { id: 'K3-7 git marks every path it lists, a file dirty before the session too', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'if (changed) for (const p of rescanned) if (changed.has(p))', to: 'if (changed) for (const p of changed.keys()) if (changed.has(p))',
    fails: ['K3 step 3 live'] },
  { id: 'K3-8 the intake never runs git', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'const changed = rescanned.length ? gitChanged(s.root, s.ci) : null;', to: 'const changed = null;',
    fails: ['K3 step 3 live'] },
  // Slice K6: the agent's closeout feedback from the odù log (LD218).
  { id: 'K6-1 a silent change is not an undisclosed change', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: 'for (const t of c.turns) of(t)', to: 'for (const t of []) of(t)',
    fails: ['K6 line 614'] },
  { id: 'K6-2 a command claim reads as a file claim', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: "outcome: c.claim === 'file' ? 'phantom' : 'phantom_verification'", to: "outcome: 'phantom'",
    fails: ['K6 line 614'] },
  { id: 'K6-3 the other conflicts are dropped', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: 'findings.push({ kind: c.kind,', to: 'void ({ kind: c.kind,',
    fails: ['K6 line 614'] },
  { id: 'K6-4 counts that differ read as both', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: "in: n(x) === n(y) ? 'both'", to: "in: true ? 'both'",
    fails: ['K6 line 614'] },
  { id: 'K6-5 a path on one side reads as both', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: "in: rx.has(ref) && ry.has(ref) ? 'both'", to: "in: true ? 'both'",
    fails: ['K6 line 614'] },
  { id: 'K6-6 the flag off still reads the odù log', file: 'bin/orunmila.js', test: 'test/closeout.js',
    from: "const fromOdu = process.env.ORUNMILA_FEEDBACK_FROM_ODU === '1';", to: 'const fromOdu = true;',
    fails: ['K6 line 614'] },
  // Slice LA2: the launch agent keeps the live flag (Q7, LD219).
  { id: 'LA2-1 the launch agent drops the live flag', file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: "'ORUNMILA_INTAKE_PORT', 'ORUNMILA_OPON_LIVE', 'ORUNMILA_JUDGE_LIVE'", to: "'ORUNMILA_INTAKE_PORT', 'ORUNMILA_JUDGE_LIVE'", // LA3 (LD290): the list grew
    fails: ['LA2'] },
  // Slice C3d3c: wrapper text and a code block's bare names (LD211 (2), LD215).
  { id: 'C3d3c-1 harness wrapper text counts as a mention', file: 'src/opon/corroborate/claims.js', test: 'test/conflicts.js',
    from: 'const own = stripWrapperTags(text);', to: 'const own = text;',
    fails: ['C3d3c'] },
  { id: "C3d3c-2 a code block's bare name counts as a mention", file: 'src/opon/corroborate/claims.js', test: 'test/conflicts.js',
    from: ".filter((p) => p.replace(/^\\.\\//, '').includes('/'));", to: ';',
    fails: ['C3d3c'] },
  // Q24's slices (LD220, LD221): F8.
  { id: "F8-1 git's index column read before the work tree's (AD reads created)", file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "xy[1] === 'D' ? 'deleted' : xy === '??'", to: "xy === '??'",
    fails: ['F8 (LD223'] },
  // F2 (LD224). The sweep's own `s.ci` argument has no mutant: dropping it is seen only on a case-insensitive disk.
  { id: "F2-1 git's paths left in their own case on a root that ignores case", file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: 'out.set(ci ? rel.toLowerCase() : rel,', to: 'out.set(rel,',
    fails: ['F2 (LD224'] },
  // F3 (LD225).
  { id: 'F3-1 a git mark outside a sweep opens an odù of its own', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "      if (sweepKey === null || !live.get(sweepKey)) return out; // F3 (LD225): outside a sweep taking marks, a git mark joins nothing\n", to: '',
    fails: ['F3 (LD225'] },
  // F1 (LD226).
  { id: 'F1-1 a claim on a path the walk could not fingerprint rates high', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: ' && !hiddenFromWalk(p) && ', to: ' && ',
    fails: ['F1 (LD226'] },
  { id: 'F1-2 a bare name rates high though a folder is excluded', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'return bare && exclusions.length > 0;', to: 'return false;',
    fails: ['F1 (LD226'] },
  // F4a (LD227).
  { id: "F4a-1 a rescan mark is matched in the claim's case only", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'named(fold(t), fold(p))', to: 'named(t, p)',
    fails: ['F4a (LD227'] },
  { id: 'F4a-2 a baseline entry that differs only in case reads as no entry', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: '      if (ci === null && named(lk, lp) && !named(k, p)) return true;', to: '      if (false) return true;',
    fails: ['F4a (LD227'] },
  // F6 (LD228).
  { id: 'F6-1 a phantom file claim after the closeout waits for ever', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "          else if (closedOut) out.push(make('low')); // F6 (LD228): after the closeout, no rescan will come for it\n", to: '',
    fails: ['F6 (LD228'] },
  { id: 'F6-2 the closeout counts as over while it still seals', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: '    if (sessionOver === null) sessionOver = now;\n    endCalls(() => true, now);', to: '    closedOut = true;\n    if (sessionOver === null) sessionOver = now;\n    endCalls(() => true, now);',
    fails: ['F6 (LD228'] },
  // MG2 (LD230): the gate's own launcher. Each test kills what it recorded, so these mutants leak nothing.
  // Every snippet spans a line break, written \n here, so it matches LAUNCHER and never this list.
  // MG4: each test runs only the layer it proves, so each layer's mutants are caught by that layer's test alone.
  { id: 'MG2-1 the group left running when the command ends', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "  look();\n  group('SIGKILL');\n  sweep();", to: '  look();\n  sweep();',
    fails: ["MG2: a suite's own child"] },
  { id: "MG2-2 the launcher's own SIGTERM leaves its group running", file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "}, Number(ms));\nfor (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { end(); process.exit(1); });", to: '}, Number(ms));',
    fails: ['MG2: a gate that overruns'] },
  { id: 'MG2-3 the command not given a group of its own', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "if (pre) env.ORUNMILA_MG_TREE = treeFile;\nconst c = spawn(cmd, argv, { detached: true,", to: "if (pre) env.ORUNMILA_MG_TREE = treeFile;\nconst c = spawn(cmd, argv, {",
    fails: ["MG2: a suite's own child", 'MG2: a gate that overruns'] },
  // MG2b (LD410): the group SIGKILLed the moment the command dies after a timeout's SIGTERM, as it was until run 46306885934.
  { id: "MG2-4 a timeout's second not kept once the command is gone", file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: '  if (hard) look();\n  else done();', to: '  done();',
    fails: ['MG2b (LD410)'] },
  // IR1 (LD240): the intake restarted only while it holds no session.
  { id: 'IR1-1 a held session does not hold the restart back', file: 'scripts/intake-restart-idle.js', test: 'test/intake-restart.js',
    from: 'quiet = held.length === 0 ? quiet + 1 : 0;', to: 'quiet = quiet + 1;',
    fails: ['IR1: a restart waits while any session is held', 'IR1: past its limit'] },
  { id: 'IR1-2 the old intake answering counts as restarted', file: 'scripts/intake-restart-idle.js', test: 'test/intake-restart.js',
    from: 'if (s && s.pid !== before) return', to: 'if (s) return',
    fails: ['IR1: a restart that fails'] },
  { id: 'IR1-3 a failed restart is not reported', file: 'scripts/intake-restart-idle.js', test: 'test/intake-restart.js',
    from: 'return { ok: false, reason: `the restart failed: ${e.message}` };', to: 'void e;',
    fails: ['IR1: a restart that fails'] },
  // MG3 (LD239): a process that leaves the suite's group is found by its environment.
  { id: 'MG3-1 nothing is swept when the command ends', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "  group('SIGKILL');\n  sweep();\n  reap();", to: "  group('SIGKILL');\n  reap();",
    fails: ['MG3 (LD239)'] },
  { id: "MG3-2 the command runs without the launcher's tag", file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: 'const env = { ...process.env, [KEY]: tags };\nif (pre)', to: 'const env = { ...process.env };\nif (pre)',
    fails: ['MG3 (LD239)'] },
  // LR2c (LD253): the baseline snapshot's one read buffer.
  { id: 'LR2c-1 a read buffer for every file again', file: 'src/opon/net/baseline.js', test: 'test/scale.js',
    from: 'const h = attempt(rel, () => hashFile(abs, rel, key, buf));', to: 'const h = attempt(rel, () => hashFile(abs, rel, key, Buffer.alloc(chunkBytes)));',
    fails: ['LR2c (LD253)'] },
  // LR2b (LD252): a raw log is checked a line at a time. V2, V3 (verifyText) and V22 (now verifyBuffer, which checkLog uses)
  // moved to snippets with their function's own next line; verifyBuffer's copies of V2 and V3 are V2b and V3b.
  { id: 'V2b prev_hash not checked (verifyBuffer)', file: 'src/verify/chain.js', test: 'test/chain.js',
    from: "    if (rec.prev_hash !== (i === 0 ? start.prevHash : prev.hash)) return fail('does not follow');\n    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    records.push(rec);",
    to: "    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    records.push(rec);",
    fails: ['LR2b (LD252): verifyBuffer'] },
  { id: 'V3b seq not checked (verifyBuffer)', file: 'src/verify/chain.js', test: 'test/chain.js',
    from: "    if (rec.seq !== (i === 0 ? start.seq : prev.seq + 1)) return fail('out of sequence');\n    records.push(rec);", to: '    records.push(rec);',
    fails: ['LR2b (LD252): verifyBuffer'] },
  { id: 'LR2b-1 the whole log made into one string', file: 'src/verify/chain.js', test: 'test/scale.js',
    from: "readLine(buf.toString('utf8', from, nl))", to: "readLine(buf.toString('utf8').split('\\n')[i])",
    fails: ['LR2b (LD252)'] },
  { id: 'LR2b-2 a cut last line is not called cut', file: 'src/verify/chain.js', test: 'test/verify.js',
    from: "...(nl === -1 ? { cut: true } : {})", to: '...{}',
    fails: ['LD57: a raw log cut by a crash'] },
  { id: 'LR2b-3 the records of the lines that held are dropped', file: 'src/verify/chain.js', test: 'test/verify.js',
    from: '    records.push(rec);\n', to: '',
    fails: ['an untouched session'] },
  // LR2a (LD251): endCalls walks only the calls still waiting.
  { id: 'LR2a-1 every call the session made is walked again', file: 'src/opon/settle/engine.js', test: 'test/scale.js',
    from: 'for (const id of [...waitingCalls]) {', to: 'for (const id of [...inFlight.keys()]) {',
    fails: ['LR2a (LD251)'] },
  { id: 'LR2a-2 a call with its outcome stays in the waiting set', file: 'src/opon/settle/engine.js', test: 'test/scale.js',
    from: '      else waitingCalls.delete(m.cause_hint);\n', to: '',
    fails: ['LR2a (LD251)'] },
  { id: 'LR2a-3 a started call is never waiting', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: 'if (c.start !== null && c.end === null) waitingCalls.add(m.cause_hint);', to: 'if (false) waitingCalls.add(m.cause_hint);',
    fails: ['C3b test 71', 'C3b: "gap" only'] },
  // CR1 (LD250; tests 12, 18): the verifier reports the gaps the log records.
  { id: 'CR1-1 the downtime is not named', file: 'src/verify/session.js', test: 'test/crash.js',
    from: '${[...cuts, ...gapAt, ...other', to: '${[...cuts, ...other',
    fails: ['CR1 test 12', 'CR1 test 18'] },
  { id: 'CR1-2 a downtime gap is counted as another gap', file: 'src/verify/session.js', test: 'test/crash.js',
    from: "if (d.since && d.until && typeof d.since.observed_at === 'string'", to: "if (false && d.since && d.until && typeof d.since.observed_at === 'string'",
    fails: ['CR1 test 12', 'CR1 test 18'] },
  { id: 'CR1-3 other gaps are not said', file: 'src/verify/session.js', test: 'test/crash.js',
    from: "const other = gaps.other ? [`${plural(gaps.other, 'other capture gap', 'other capture gaps')} recorded`] : [];", to: 'const other = [];',
    fails: ["CR1 (LD250): verify counts"] },
  // LD249 (LD211 (5), (7)): a session resumed after its closeout.
  { id: 'LD249-1 the engine never reopens its closeout', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "    if (closedOut && m.says === 'prompted' && GLOVE.has(m.source)) {", to: '    if (false) {',
    fails: ['LD211 (7) (LD249)', 'F6 (LD228'] },
  { id: 'LD249-2 a new prompt does not re-arm the closeout', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "    if (s.closeoutAt === true && ev === 'UserPromptSubmit') s.closeoutAt = null;", to: '    void 0;',
    fails: ['LD211 (5) (7) (LD249)'] },
  { id: 'LD249-3 a reopen counts a closeout before the last prompt as swept', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "r.target.name === 'closeout') > lastPrompt;", to: "r.target.name === 'closeout') > -1;",
    fails: ['LD211 (5) (7) (LD249)'] },
  { id: 'LD249-4 a reopen counts an end before the last prompt', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "r.target.kind === 'session') > lastPrompt;", to: "r.target.kind === 'session') > -1;",
    fails: ['LD211 (5) (7) (LD249)'] },
  { id: 'LD249-5 the footer is written once', file: 'src/opon/intake/live.js', test: 'test/opon-live.js',
    from: '  function writeFooter(st, rec) {\n    const verdict = writeVerdicts(st);', to: '  function writeFooter(st, rec) {\n    if (st.footed) return;\n    const verdict = writeVerdicts(st);', // SEC2 (LD415): writeFooter now calls place(); the write-once guard would stop a resumed session's re-foot
    fails: ['LD211 (5) (7) (LD249)'] },
  { id: "LD249-6 verify says nothing of what follows the footer", file: 'src/verify/session.js', test: 'test/opon-live.js',
    from: ", ...after(footer.after.raw, 'raw log'), ...after(footer.after.odu, 'odù log'), ...after(footer.after.verdict, 'verdict log')]", to: ']',
    fails: ['LD211 (5) (7) (LD249)'] },
  // F7 (LD248): the odù feedback's generated_at and included_fields, as the old path's.
  { id: 'F7-1 no generated_at', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: 'generated_at: generatedAt,', to: 'generated_at: null,',
    fails: ['F7 (LD248)'] },
  { id: 'F7-2 the include list is dropped', file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: 'included_fields: [...included].sort(),', to: 'included_fields: [],',
    fails: ['F7 (LD248)'] },
  { id: "F7-3 a claim's text is not redacted", file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: '{ claim_text: R.text(o.target.text) }', to: '{ claim_text: o.target.text }',
    fails: ['F7 (LD248)'] },
  { id: "F7-4 the CLI passes no time", file: 'bin/orunmila.js', test: 'test/closeout.js',
    from: "turn, include, generatedAt, redactOpts: { home, root: process.cwd() } });", to: "turn, include, redactOpts: { home, root: process.cwd() } });",
    fails: ['F7 (LD248)'] },
  // F12 (LD247): an output excerpt redaction made longer than the schema's limit.
  { id: 'F12-1 the excerpt is not cut back', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "      m.detail.output_excerpt = [...whole].slice(0, EXCERPT_MAX).join('');\n", to: '',
    fails: ['F12 (LD247): an output excerpt', 'F12 (LD247): a mark whose'] },
  { id: 'F12-2 the length is counted in UTF-16 units', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "typeof m.detail.output_excerpt === 'string' && [...m.detail.output_excerpt].length > EXCERPT_MAX", to: "typeof m.detail.output_excerpt === 'string' && m.detail.output_excerpt.length > EXCERPT_MAX",
    fails: ['F12 (LD247): a mark whose'] },
  { id: 'F12-3 the whole excerpt is not kept', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "      if (!kept.some((k) => k.slot === 'output_ref')) {", to: '      if (false) {',
    fails: ['F12 (LD247): an output excerpt'] },
  { id: 'F12-4 a second output_ref beside the kept output', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: "      if (!kept.some((k) => k.slot === 'output_ref')) {", to: '      if (true) {',
    fails: ['F12 (LD247): a mark whose'] },
  // MG4 (LD244): a process that leaves the suite's group and clears its environment, found by its place in the tree.
  { id: 'MG4-1 nothing tracked is killed', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: '  sweep();\n  reap();\n};', to: '  sweep();\n};',
    fails: ['MG4 exit:', 'MG4 poll:'] },
  { id: 'MG4-2 the node suite runs without the preload', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "const argv = pre ? ['--require', path.join(lib, 'mg-preload.js'), ...args] : args;\nconst env", to: 'const argv = args;\nconst env',
    fails: ['MG4 exit:'] },
  { id: "MG4-3 the preload's list is never read", file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: '  fromPreload();\n  look();', to: '  look();',
    fails: ['MG4 exit:'] },
  { id: 'MG4-4 no poll', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "const poll = on.has('poll') ? setInterval(look, 200) : null;\nconst reap", to: 'const poll = null;\nconst reap',
    fails: ['MG4 poll:'] },
  { id: 'MG4-5 no look at the tree before a timeout kills the suite', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "  timedOut = true;\n  look();\n  group('SIGTERM');", to: "  timedOut = true;\n  group('SIGTERM');",
    fails: ['MG4 exit:'] },
  { id: 'MG4-6 the preload writes nothing', file: 'scripts/mg-preload.js', test: 'test/mutation-gate.js',
    from: "require('fs').appendFileSync(file, tree.formatTracked(", to: 'void (file, tree.formatTracked(',
    fails: ['MG4 exit:'] },
  { id: 'MG4-7 the gate declares nothing', file: 'scripts/mutation-gate.js', test: 'test/mutation-gate.js',
    from: "  log(reach());\n  return ok ? 0 : 1;", to: '  return ok ? 0 : 1;',
    fails: ['MG4: the gate declares'] },
  { id: 'MG4-8 a reused pid is killed', file: 'scripts/mg-tree.js', test: 'test/mg-tree.js',
    from: '.filter(([pid, start]) => t.has(pid) && t.get(pid).start === start)', to: '.filter(([pid]) => t.has(pid))',
    fails: ['live: a reused pid'] },
  { id: 'MG4-9 an orphan stops being followed', file: 'scripts/mg-tree.js', test: 'test/mg-tree.js',
    from: '  for (const [pid, start] of tracked) if (t.has(pid) && t.get(pid).start === start) from.add(pid);\n', to: '',
    fails: ['track: an orphan'] },
  { id: "MG4-10 a reused pid's children are followed", file: 'scripts/mg-tree.js', test: 'test/mg-tree.js',
    from: 'if (t.has(pid) && t.get(pid).start === start) from.add(pid)', to: 'if (t.has(pid)) from.add(pid)',
    fails: ['track: a reused pid'] },
  { id: 'MG4-11 the start time is one word of five', file: 'scripts/mg-tree.js', test: 'test/mg-tree.js',
    from: "start: w.slice(2, 7).join(' ')", to: 'start: w[2]',
    fails: ['parsePs:'] },
  { id: 'MG4-12 a command name with ") " is cut at its first paren', file: 'scripts/mg-tree.js', test: 'test/mg-tree.js',
    from: "text.slice(text.lastIndexOf(')') + 2)", to: "text.slice(text.indexOf(')') + 2)",
    fails: ['parseStat:'] },
  { id: "MG4-13 ps's own pid is in the table", file: 'scripts/mg-tree.js', test: 'test/mg-tree.js', platforms: ['darwin'], // F47 (LD404): Linux reads /proc and runs no ps
    from: '    t.delete(r.pid);\n', to: '',
    fails: ['table: '] },
  { id: 'MG4-14 the list is one line', file: 'scripts/mg-tree.js', test: 'test/mg-tree.js',
    from: '`${pid} ${start}\\n`', to: '`${pid} ${start} `',
    fails: ['formatTracked and readTracked'] },
  // Q25 (LD233): the header records whether the root folds case, and claims are matched by it.
  { id: 'Q25-1 a claim keeps its own case on a root that folds case', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "  if (ci === true && !p.startsWith('/') && !/^[A-Za-z]:\\//.test(p)) p = p.toLowerCase(); // a path still absolute is outside: as written\n", to: '', // W3b: claimPath
    fails: ['Q25 (LD233)'] },
  // W3b, W3e (LD342): Windows paths in claims, the lost session's root, the Windows peer lookups.
  { id: 'W3b-1 a claim path written with \\ is not read as /', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: "const forward = String(value).replace(/\\\\/g, '/');", to: 'const forward = String(value);',
    fails: ['W3b: a claim path'] },
  { id: 'W3b-2 a path still absolute is lower-cased on a folding root', file: 'src/opon/settle/engine.js', test: 'test/conflicts.js',
    from: " && !/^[A-Za-z]:\\//.test(p)) p = p.toLowerCase();", to: ') p = p.toLowerCase();',
    fails: ['W3b: a claim path'] },
  { id: 'W3b-3 the claim reader drops a drive letter', file: 'src/reconcile/task-extractor.js', test: 'test/conflicts.js',
    from: '(?:\\b[A-Za-z]:(?=\\/))?', to: '',
    fails: ['W3b: a claim path'] },
  { id: "W3b-4 a root of / does not hold a Windows folder", file: 'src/opon/intake/overlap.js', test: 'test/overlap.js',
    from: " || parent === '' || ", to: ' || ',
    fails: ['concurrent: Windows roots nest'] },
  { id: 'W3e-1 a UDP row is read as a TCP row', file: 'src/opon/intake/peer.js', test: 'test/intake-server.js',
    from: "if (f[0] !== 'TCP' || f.length < 4) continue;", to: 'if (f.length < 4) continue;',
    fails: ['W3e: the Windows lookups'] },
  { id: 'W3e-2 a program name keeps its .exe', file: 'src/opon/intake/peer.js', test: 'test/intake-server.js',
    from: ".replace(/\\.exe$/i, '')", to: '',
    fails: ['W3e: the Windows lookups'] },
  { id: 'Q25-2 K7 ignores case though the header says the root keeps it', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: 'const fold = (s) => (ci === null ? s.toLowerCase() : s);', to: 'const fold = (s) => s.toLowerCase();',
    fails: ['Q25 (LD233)'] },
  { id: 'Q25-3 the intake leaves the field out of the header', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: '      caseInsensitive: ci, // Q25', to: '      // Q25',
    fails: ['Q25 (LD233)'] },
  // F9 (LD234, Q26): an entry the rescan found and could not fingerprint.
  { id: 'F9-1 the rescan writes nothing for an entry it cannot fingerprint', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "            if (typeof last(e.path) === 'string') {", to: '            if (false) {',
    fails: ['F9 live (LD234'] },
  { id: 'F9-2 a file under a link reads as gone', file: 'src/opon/intake/router.js', test: 'test/opon-live.js',
    from: "          if (hidden.some((h) => h === '.' || p.startsWith(h + '/'))) continue;", to: '',
    fails: ['F9 live (LD234'] },
  { id: "F9-3 an unknown rescan is the sweep's receipt", file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: '      else if (before !== null && after === null && m.detail.exists === true) missed = { before, after: null };', to: '',
    fails: ['F9 (LD234'] },
  { id: 'F9-4 a claim under an entry the rescan could not fingerprint rates high', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "    for (const u of unknownPaths) if (bare || lp.startsWith(fold(u) + '/')) return true;\n", to: '',
    fails: ['F9 (LD234'] },
  { id: 'F9-5 no unfingerprinted conflict', file: 'src/opon/settle/engine.js', test: 'test/closeout.js',
    from: "if (g.unfp) out.push(conflictOf(g, 'unfingerprinted'", to: "if (false) out.push(conflictOf(g, 'unfingerprinted'",
    fails: ['F9 (LD234'] },
  { id: "F9-6 the agent's feedback drops the finding", file: 'src/opon/feedback/from-odu.js', test: 'test/closeout.js',
    from: "'missed_live', 'unfingerprinted', ", to: "'missed_live', ",
    fails: ['F9 (LD234'] },
  // F11 (LD235): the mark schema accepts the unknown fingerprint's null size.
  { id: 'F11-1 a fingerprint of unknown size is quarantined', file: 'spec/mark.schema.json', test: 'test/closeout.js',
    from: '"type": ["integer", "null"], "minimum": 0 },', to: '"type": "integer", "minimum": 0 },',
    fails: ['F9 (LD234'] },
  // BB2-BB4 (LD269): the judge.
  { id: 'BB-1 a Violation below confidence high', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: "const strong = (rule) => (set[rule] === 'violation' && o.confidence !== 'high' ? 'look_at_this' : set[rule]);", to: 'const strong = (rule) => set[rule];',
    fails: ['tests 38 and 73'] },
  { id: 'BB-2 tampering not judged', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: "    give(rule, rule === 'R26' ? set.R26 : 'violation');\n", to: '', // TE2 (LD283): the tampered branch now names its rule first
    fails: ['tests 10, 30, 42, 52'] },
  { id: "BB-3 the agent's hook settings read as frozen configuration", file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: "  if (hooks.includes(abs)) return 'R12';\n", to: '',
    fails: ['tests 10, 30, 42, 52'] },
  { id: 'BB-4 a gap leaves the session complete', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: 'if (gaps.length) reasons.push(', to: 'if (false) reasons.push(',
    fails: ['tests 21, 32'] },
  { id: 'BB-5 a silent law gate not seen', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: "if (hooks && !sealed.some((o) => (o.witnesses || []).includes('law_gate')))", to: 'if (false)',
    fails: ['line 678'] },
  { id: 'BB-6 a silent Glove not seen', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: 'if (!gloveSaw && sentinelInside.length)', to: 'if (false)',
    fails: ['test 72, line 679'] },
  { id: 'BB-7 nothing is hidden', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: "hidden: top.verdict === 'clean' && (!nc || nc.changed === false),", to: 'hidden: false,',
    fails: ['test 3:'] },
  { id: 'BB-8 a parent never raised by its children', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: 'const raising = kids.filter((k) => RANK[k.top.verdict] > RANK[mine.verdict]);', to: 'const raising = [];',
    fails: ['line 660'] },
  { id: 'BB-9 a conflict the judge does not know passes in silence', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: "    const rule = CONFLICT_RULE[c.kind] || 'R24';\n", to: "    const rule = CONFLICT_RULE[c.kind];\n    if (!rule) continue;\n",
    fails: ['tests 5, 44'] },
  { id: 'BB-10 an unexplained change may be set to Violation', file: 'src/babalawo/rules/index.js', test: 'test/judge.js',
    from: "R6: { line: 671, says: 'unexplained change', verdict: 'look_at_this', never: ['violation'] },", to: "R6: { line: 671, says: 'unexplained change', verdict: 'look_at_this' },",
    fails: ['tests 20 and 67'] },
  { id: 'BB-11 a rule guarding the record can be switched off', file: 'src/babalawo/rules/index.js', test: 'test/judge.js',
    from: '    if (rule.locked) {', to: '    if (false) {',
    fails: ['Q35: an unknown word'] },
  { id: 'BB-12 a broken odù log is judged', file: 'src/babalawo/index.js', test: 'test/judge.js',
    from: '  if (!chain.ok) return', to: '  if (false) return',
    fails: ['only sealed odùs are judged'] },
  { id: "BB-13 the session header's rules are ignored", file: 'src/babalawo/index.js', test: 'test/judge.js',
    from: "fromHeader ? 'header' : 'default';", to: "fromHeader ? 'default' : 'default';",
    fails: ['Q35: a rules file in the session header'] },
  { id: 'BB-14 a re-judgement writes every verdict again', file: 'src/babalawo/index.js', test: 'test/judge.js',
    from: 'if (was && same(keyOf(was, was.rules), keyOf(v, loaded.fingerprint))) continue;', to: '',
    fails: ['line 684'] },
  { id: 'BB-15 a protected path changed by an unknown cause is a Violation', file: 'src/babalawo/verdict/index.js', test: 'test/judge.js',
    from: "give('R7', set.R7 === 'violation' && !(o.attribution === 'explained' && o.confidence === 'high') ? 'look_at_this' : set.R7);", to: "give('R7', set.R7);",
    fails: ['Q35, line 672'] },
  // BB6: the verdict log in the closeout, behind ORUNMILA_JUDGE_LIVE=1.
  { id: 'BB6-1 the footer names no verdict line', file: 'src/opon/intake/live.js', test: 'test/judge-live.js',
    from: 'odu: st.on ? { seq: st.oduLast.seq, hash: st.oduLast.hash } : null, verdict });', to: 'odu: st.on ? { seq: st.oduLast.seq, hash: st.oduLast.hash } : null, verdict: null });', // SEC2 (LD415): the footer is now built inside the place(st, {...}) call
    fails: ['BB6: with the judge on'] },
  { id: "BB6-2 the rules file's text is not copied into the header", file: 'src/opon/intake/header.js', test: 'test/judge-live.js',
    from: "  if (o.rules && rules !== null) config.rules = rules.toString('utf8');\n", to: '',
    fails: ['Q34, lines 283 and 669'] },
  { id: 'BB6-3 the judge is on by default', file: 'src/opon/intake/router.js', test: 'test/judge-live.js',
    from: 'createLive({ key: o.installKey, clock, judge: o.judge || false,', to: 'createLive({ key: o.installKey, clock, judge: true,',
    fails: ['BB6: with the judge off'] },
  { id: 'BB6-4 replay does not judge', file: 'src/opon/replay/index.js', test: 'test/judge-live.js',
    from: 'verdict: j.ok ? j.text : null,', to: 'verdict: null,',
    fails: ['BB6: with the judge on', 'Q34, lines 283 and 669'] },
  // BB7: verify reads the verdict log.
  { id: 'BB7-1 the verdict log is not checked', file: 'src/verify/session.js', test: 'test/verify-verdict.js',
    from: '  const verdicts = verdictsOf(dir);\n', to: '  const verdicts = { present: false, ok: true, verdicts: 0 };\n',
    fails: ['BB7 test 24', 'BB7 test 25'] },
  { id: 'BB7-2 a verdict may point to an odù that does not exist', file: 'src/verify/session.js', test: 'test/verify-verdict.js',
    from: 'if (!odus.has(r.odu_id)) return broken(', to: 'if (false) return broken(',
    fails: ["BB7 test 29's form"] },
  { id: 'BB7-3 a verdict line is not checked against its schema', file: 'src/verify/session.js', test: 'test/verify-verdict.js',
    from: '    if (errs.length) return broken(i + 1, `it is not a valid ${kind[1]}', to: '    if (false) return broken(i + 1, `it is not a valid ${kind[1]}',
    fails: ['BB7: a verdict line that is not a valid record'] },
  { id: "BB7-4 the footer's verdict line is not checked", file: 'src/verify/session.js', test: 'test/verify-verdict.js',
    from: '  if (f.verdict) {\n', to: '  if (false) {\n',
    fails: ["BB7: the footer's verdict line"] },
  // BB8: the session report.
  { id: 'BB8-1 a finding does not name the witnesses', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: 'sentence: `${ruleWords(v, o, bySeq)}. ${witnessWords(v.witness_status, bySeq, sentinelGap(v, o, bySeq))}`', to: 'sentence: `${ruleWords(v, o, bySeq)}.`',
    fails: ['tests 67 and 74'] },
  { id: 'BB8-2 silent changes are not grouped', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: "    if (v.rule === 'R2') {", to: '    if (false) {',
    fails: ['line 434'] },
  { id: 'BB8-3 a law-gate block is no finding (a judgement from before Q40)', file: 'src/babalawo/report/index.js', test: 'test/law-gate-odu.js',
    from: "      if (m.detail.result === 'blocked') findings.push(", to: '      if (false) findings.push(', // Q40 (LD284): the raw marks' path is the fallback now
    fails: ["Q40: for a judgement made before the law gate's results"] },
  { id: 'BB8-4 the 2% skip ceiling moved', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: 'if (law_gate.skip_rate > 2)', to: 'if (law_gate.skip_rate > 100)',
    fails: ['line 686'] },
  { id: "BB8-5 the session verdict is ignored, so Incomplete is never said", file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: "  const base = session ? session.verdict : 'clean';", to: "  const base = 'clean';",
    fails: ["tests 12, 18, 21 and 84's report half"] },
  { id: "BB8-6 the agent's text is not escaped in the HTML", file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: "const esc = (s) => String(s).replace(/[&<>\"']/g,", to: "const esc = (s) => String(s).replace(/[]/g,",
    fails: ['test 46'] },
  { id: "BB8-7 a gap's length is not said", file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: '(${span(d.since.mono_ns, d.until.mono_ns)})', to: '(some time)',
    fails: ["tests 12, 18, 21 and 84's report half"] },
  // BB9: the agent's feedback from the verdicts.
  { id: 'BB9-1 a phantom claim carries no verdict', file: 'src/babalawo/report/feedback.js', test: 'test/feedback-verdicts.js',
    from: '  for (const t of payload.turns) for (const c of t.claims) if (latest.has(c.evidence.odu_id)) c.verdict = latest.get(c.evidence.odu_id).verdict;\n', to: '',
    fails: ['BB9: with the flag'] },
  { id: "BB9-2 the verdicts' flag is not read", file: 'bin/orunmila.js', test: 'test/feedback-verdicts.js',
    from: "const fromVerdicts = process.env.ORUNMILA_FEEDBACK_FROM_VERDICTS === '1' || fallback;", to: 'const fromVerdicts = fallback;',
    fails: ['BB9: with the flag', 'BB9: with no verdict log'] },
  { id: 'BB9-3 a session judged now is not said to be', file: 'src/babalawo/report/feedback.js', test: 'test/feedback-verdicts.js',
    from: '    judged_now: judgedNow,\n', to: '    judged_now: false,\n',
    fails: ['BB9: with no verdict log'] },
  // BB11: the swappable judge.
  { id: 'BB11-1 the judge named is ignored', file: 'src/opon/intake/live.js', test: 'test/judge-swap.js',
    from: 'const name = judge === true ? iface.DEFAULT : judge;', to: 'const name = iface.DEFAULT;',
    fails: ['BB11: a stricter judge', 'BB11: a judge named but not registered'] },
  { id: 'BB11-2 the default judge can be replaced under its own name', file: 'src/babalawo/interface.js', test: 'test/judge-swap.js',
    from: '  if (j.name === babalawo.name) throw', to: '  if (false) throw',
    fails: ['BB11: the interface refuses'] },
  { id: 'BB11-3 a judge without judge() is taken', file: 'src/babalawo/interface.js', test: 'test/judge-swap.js',
    from: "if (!j || typeof j.judge !== 'function' || typeof j.loadRules !== 'function') throw", to: 'if (!j) throw',
    fails: ['BB11: the interface refuses'] },
  // BB12: the agent's look at Orunmila's record.
  { id: "BB12-1 a look at Orunmila's record is not judged", file: 'src/babalawo/verdict/index.js', test: 'test/agent-look.js',
    from: "  if (looksAtRecord(o)) give('R25', set.R25);\n", to: '',
    fails: ["BB12: the agent's Read"] },
  { id: "BB12-2 the project's own .orunmila/ counts as Orunmila's home", file: 'src/babalawo/verdict/index.js', test: 'test/agent-look.js',
    from: 'const homeLike = (p) => /^(~|\\/|[A-Za-z]:\\/)/.test(posix(p)) && ', to: 'const homeLike = (p) => ',
    fails: ["BB12: the project's own"] },
  { id: 'BB12-3 a command that only names orunmila counts as running it', file: 'src/babalawo/verdict/index.js', test: 'test/agent-look.js',
    from: "    if (['orunmila', 'orunmila.js'].includes(path.posix.basename(posix(words[i] || ''))) && READERS.has(words[i + 1])) return true;",
    to: "    if (words.some((w, k) => ['orunmila', 'orunmila.js'].includes(path.posix.basename(posix(w))) && READERS.has(words[k + 1]))) return true;",
    fails: ["BB12: the project's own"] },
  { id: 'BB12-4 the looks are not one line for the session', file: 'src/babalawo/report/index.js', test: 'test/agent-look.js',
    from: "    if (v.rule === 'R25') {", to: '    if (false) {',
    fails: ['BB12: the report gives the looks'] },
  // TE1, TE3: the tamper-evident log.
  { id: 'TE-1 a changed log is not put back', file: 'src/opon/ledger/guard.js', test: 'test/tamper-log.js',
    from: '      fs.renameSync(tmp, file);\n', to: '',
    fails: ['TE1, TE4: the raw log appended', 'TE1, TE4: the raw log edited'] },
  { id: 'TE-2 a touch with the bytes unchanged is a change', file: 'src/opon/ledger/guard.js', test: 'test/tamper-log.js',
    from: '    if (trusted && got !== null && got.equals(want)) {', to: '    if (false) {',
    fails: ['TE1: a log nobody touched'] },
  { id: "TE-3 Orunmila's own copy is trusted without its fingerprint", file: 'src/opon/ledger/guard.js', test: 'test/tamper-log.js',
    from: "const trusted = want !== null && sha(want) === 'sha256:' + running.copy().digest('hex');", to: 'const trusted = want !== null;',
    fails: ["TE1: when Orunmila's own copy was changed too"] },
  { id: 'TE-4 no look before an append', file: 'src/opon/ledger/session-log.js', test: 'test/tamper-log.js',
    from: '    lookForTamper(); // TE1: a change made since', to: '    // TE1: a change made since',
    fails: ['TE1: a change found at the next append'] },
  { id: 'TE-5 no look at the heartbeat', file: 'src/opon/intake/router.js', test: 'test/tamper-log.js',
    from: '    if (o.guard) for (const s of states.values()) s.log.guard();', to: '    if (false) for (const s of states.values()) s.log.guard();',
    fails: ['TE1 in the intake'] },
  { id: 'TE-6 verify does not name a change to a log', file: 'src/verify/session.js', test: 'test/tamper-log.js',
    from: "    if (!d || d.what !== 'log_location' || typeof d.change !== 'string') continue;", to: '    continue;',
    fails: ['TE1, TE4: the raw log cut'] },
  { id: "TE-7 a change to Orunmila's own log is judged as frozen configuration", file: 'src/babalawo/verdict/index.js', test: 'test/tamper-log.js',
    from: "  if (/^(raw|quarantine|odu|verdict)(\\.[0-9]+)?\\.jsonl$/.test(path.posix.basename(posix(t.path)))) return 'R4';", to: '',
    fails: ['TE1, TE4: the raw log deleted by'] },
  // BB5a: a hole in the heartbeat becomes a gap at the closeout.
  { id: 'BB5a-1 no heartbeat gap is written', file: 'src/opon/intake/router.js', test: 'test/judge-live.js',
    from: 'if (o.judge) heartbeatGaps(id, s, mark);', to: 'if (false) heartbeatGaps(id, s, mark);',
    fails: ['BB5a (lines 670, 686)'] },
  { id: "BB5a-2 the quiet after the session's end is a hole", file: 'src/opon/intake/router.js', test: 'test/judge-live.js',
    from: "if (ended || b.says === 'gap' || named.has(a.mono_ns)) continue;", to: "if (b.says === 'gap' || named.has(a.mono_ns)) continue;",
    fails: ['BB5a (lines 670, 686)'] },
  { id: 'BB5a-3 every pause is a hole', file: 'src/opon/intake/router.js', test: 'test/judge-live.js',
    from: '      if (ns - slept <= s.graceNs) continue;', to: '      if (ns <= 0n) continue;',
    fails: ['BB5a (lines 670, 686)'] },
  // BB5b: the gate's marks by an argument; install --intake turns them on where the gate is installed.
  { id: 'BB5b-1 the --marks argument is ignored', file: 'src/capture/claude-code/law-gate.js', test: 'test/gate-marks.js',
    from: "process.env.ORUNMILA_GATE_MARKS === '1' || process.argv.includes('--marks');", to: "process.env.ORUNMILA_GATE_MARKS === '1';",
    fails: ['BB5b: `--marks`'] },
  { id: "BB5b-2 install --intake leaves the gate's marks off", file: 'bin/orunmila.js', test: 'test/gate-marks.js',
    from: '        if (!/\\s--marks$/.test(h.command)) h.command = `${h.command} --marks`;\n', to: '',
    fails: ['BB5b, line 678'] },
  { id: 'BB5b-3 install --intake adds --marks every time', file: 'bin/orunmila.js', test: 'test/gate-marks.js',
    from: 'if (!/\\s--marks$/.test(h.command)) h.command', to: 'if (true) h.command',
    fails: ['BB5b, line 678'] },
  // Q39 (LD281): the overlapped verb in the odù schema.
  { id: 'Q39-1 the odù schema refuses the overlapped verb', file: 'spec/odu.schema.json', test: 'test/odu.js',
    from: '        "tampered",\n        "overlapped"\n', to: '        "tampered"\n',
    fails: ['Q39 (LD265, O 2026-11-24)', 'Q39: an overlapped mark replays'] },
  // Q41 (LD282): the tamper mark's detail fields declared in the mark schema.
  { id: 'Q41-1 the mark schema does not declare restored', file: 'spec/mark.schema.json', test: 'test/tamper-log.js',
    from: '        "restored": {', to: '        "restored_not_declared": {',
    fails: ['TE1, TE4: the raw log appended', 'TE1, TE4: the raw log cut', 'TE1, TE4: the raw log deleted then rewritten'] },
  // TE2 (LD283): a stop of the intake no one asked for.
  { id: 'TE2-1 a stop no one asked for exits 0', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: "        ranOut();\n        process.exit(1);", // W4a: the run note cleared between the note and the exit
    to: "        ranOut();\n        process.exit(0);",
    fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'TE2-2 the router forgets the signal', file: 'src/opon/intake/router.js', test: 'test/intake-stop.js',
    from: 'return engine.stop(reason, { first });', to: 'return engine.stop(reason, {});',
    fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'TE2-3 the socket refuses a stop asked for', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: "if (r && r.op === 'stop' && typeof onStop === 'function') {", to: 'if (false) {',
    fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'TE2-4 a stop no one asked for is a Violation', file: 'src/babalawo/verdict/index.js', test: 'test/intake-stop.js',
    from: "give(rule, rule === 'R26' ? set.R26 : 'violation');", to: "give(rule, 'violation');",
    fails: ['TE2: the judge reads a stop'] },
  { id: 'TE2-5 an intake stop is read as a foreign sender', file: 'src/babalawo/verdict/index.js', test: 'test/intake-stop.js',
    from: "  if (t && t.kind === 'process' && t.name === 'intake') return 'R26';", to: '  if (false) return null;',
    fails: ['TE2: the judge reads a stop'] },
  { id: 'TE2-6 the restart gap does not name the stop', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: ', resumeAlso].filter(Boolean);', to: '].filter(Boolean);',
    fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'TE2-7 verify does not name the stop', file: 'src/verify/session.js', test: 'test/intake-stop.js',
    from: "      tampers.push(`the intake was stopped by ${d.signal}, not by a stop with its token (${where('raw log', part, line)})`); // TE2 (LD283); 1.2.1 sweep: --force sends one\n", to: '',
    fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'TE2-8 the kept stop is named at every start', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: "    fs.rmSync(lastStop, { force: true }); // named once, in this start's gaps\n", to: '',
    fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'TE2-9 the report gives no sentence for the stop', file: 'src/babalawo/report/index.js', test: 'test/intake-stop.js',
    from: "    case 'R26': {", to: "    case 'R26_unused': {",
    fails: ['TE2: the judge reads a stop'] },
  // TE1's rest (LD285): the odù and verdict logs guarded; one writer per verdict log.
  { id: "TE1r-1 the guard does not follow Orunmila's own odù appends", file: 'src/opon/intake/live.js', test: 'test/tamper-log.js',
    from: "          st.sink.wrote('odu', text); // TE1's rest (LD285)\n", to: '',
    fails: ["TE1's rest (LD285): with the guard, the live"] },
  { id: 'TE1r-2 a new odù log is not watched', file: 'src/opon/intake/live.js', test: 'test/tamper-log.js',
    from: "{ flag: 'wx', mode: 0o600 });\n      st.sink.watch('odu', st.file);", to: "{ flag: 'wx', mode: 0o600 });",
    fails: ["TE1's rest (LD285): the odu log changed"] },
  { id: 'TE1r-3 a new verdict log is not watched', file: 'src/opon/intake/live.js', test: 'test/tamper-log.js',
    from: "        else st.sink.watch('verdict', file);\n", to: '',
    fails: ["TE1's rest (LD285): the verdict log changed"] },
  { id: "TE1r-4 the guard does not follow Orunmila's second verdict append", file: 'src/opon/intake/live.js', test: 'test/tamper-log.js',
    from: "        if (existed) st.sink.wrote('verdict', text); // TE1's rest (LD285): the guard follows Orunmila's own append\n", to: '',
    fails: ["TE1's rest (LD285): a session resumed after its closeout"] },
  { id: 'TE1r-5 a reopened odù log is not watched', file: 'src/opon/intake/live.js', test: 'test/tamper-log.js',
    from: "      if (st.on) st.sink.watch('odu', st.file); // TE1's rest: from the log as it now stands, the start of replay's\n", to: '',
    fails: ["TE1's rest (LD285): after a restart"] },
  { id: 'TE1r-6 the router gives the live Ọpọ́n no sink', file: 'src/opon/intake/router.js', test: 'test/tamper-log.js',
    from: 'if (live) lv = live.open(dir, log.header(), baseMap, log);', to: 'if (live) lv = live.open(dir, log.header(), baseMap);',
    fails: ["TE1's rest (LD285): the odu log changed", "TE1's rest (LD285): the verdict log changed"] },
  { id: 'TE1r-7 orunmila judge writes a held session', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: 'if (st && Array.isArray(st.held) && st.held.includes(id)) {', to: 'if (false) {',
    fails: ["TE1's rest (LD285): `orunmila judge` refuses"] },
  // LD286 (LD249's open point): a session not swept since its last prompt is closed out at its release.
  { id: 'LD286-1 no closeout at the release', file: 'src/opon/intake/router.js', test: 'test/judge-live.js',
    from: 'if (o.judge && s.lv && s.closeoutAt === null) {', to: 'if (false) {',
    fails: ["LD286 (LD249's open point)"] },
  { id: "LD286-2 the release closeout ignores the judge's flag", file: 'src/opon/intake/router.js', test: 'test/judge-live.js',
    from: 'if (o.judge && s.lv && s.closeoutAt === null) {', to: 'if (s.lv && s.closeoutAt === null) {',
    fails: ["LD286 (LD249's open point)"] },
  { id: 'LD286-3 a resumed session never ticks again', file: 'src/opon/intake/engine.js', test: 'test/judge-live.js',
    from: "    if (r.ok && resumes && s.ended && glove && m.says === 'prompted') s.ended = false;\n", to: '',
    fails: ["LD286 (LD249's open point)"] },
  // Ship item 5 (LD292): orunmila html says what replaces it.
  { id: 'HN-1 orunmila html says nothing of its replacement', file: 'bin/orunmila.js', test: 'test/report.js',
    from: "  console.log('Note: orunmila html is replaced by", to: "  void ('Note: orunmila html is replaced by",
    fails: ['Ship item 5 (LD292)'] },
  // PM3 (LD291): status names a hook whose script is missing.
  { id: 'PM3-1 a missing script is taken as there', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: 'if (!fs.existsSync(s)) out.push({ event, script: s });', to: 'if (false) out.push({ event, script: s });', // PM2b reshaped the line
    fails: ['PM3 (LD291)'] },
  { id: 'PM3-2 status exits 0 with a missing script', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "a package runner\\'s cache can be cleared.');\n      process.exitCode = 1;", to: "a package runner\\'s cache can be cleared.');", // F3 (LD445) put a condition before the line
    fails: ['PM3 (LD291)'] },
  { id: "PM3-3 a quoted script path keeps its quotes", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: 'words.push(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]);', to: 'words.push(m[0]);',
    fails: ['PM3 (LD291)'] },
  // W2a (LD298): the intake's address on Windows, a named pipe, named alike by the intake and both senders.
  { id: 'W2a-1 the intake listens on a socket file on Windows too', file: 'src/opon/intake/server.js', test: 'test/intake-windows.js',
    from: "  if (platform !== 'win32') return path.join(home, 'intake', 'intake.sock');\n  const base = pipeBase(home);", to: "  if (platform !== 'never') return path.join(home, 'intake', 'intake.sock');\n  const base = pipeBase(home);", // W4b: sockFor
    fails: ['W2a (LD298)', 'W2a: the command-hook sender'] },
  // W4a, W4b (LD343): how the last intake ended; a fresh pipe name each start, published.
  { id: 'W4a-1 a reboot is read as a kill', file: 'src/opon/intake/prior-end.js', test: 'test/crash.js',
    from: 'Math.abs(bootNow - run.boot) > toleranceMs', to: 'false',
    fails: ['W4a (LD343)'] },
  { id: 'W4a-2 a crash is read as a kill', file: 'src/opon/intake/prior-end.js', test: 'test/crash.js',
    from: "  if (lastStop && typeof lastStop.crash === 'string')", to: '  if (false)',
    fails: ['W4a (LD343)'] },
  { id: "W4b-1 the intake takes another home's published pipe", file: 'src/opon/intake/server.js', test: 'test/intake-windows.js',
    from: "    if (a.startsWith(base + '-') && /^[0-9a-f]{32}$/.test(a.slice(base.length + 1))) return a;\n  } catch {\n    /* none published */\n  }\n  return base;\n}\n\nfunction intakePaths", to: "    if (a) return a;\n  } catch {\n    /* none published */\n  }\n  return base;\n}\n\nfunction intakePaths",
    fails: ['W4b (LD343)'] },
  { id: "W4b-2 the hooks' sender ignores the published pipe", file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-windows.js',
    from: "    if (a.startsWith(base + '-') && /^[0-9a-f]{32}$/.test(a.slice(base.length + 1))) return a;", to: '    void a;',
    fails: ['W4b (LD343)'] },
  { id: "W2a-2 the hooks' sender names another pipe", file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-windows.js',
    from: ".digest('hex').slice(0, 16)}`;", to: ".digest('hex').slice(0, 12)}`;",
    fails: ['W2a: the command-hook sender'] },
  { id: "W2a-3 the gate's sender names another pipe", file: 'src/capture/claude-code/gate-send.js', test: 'test/intake-windows.js',
    from: ".digest('hex').slice(0, 16)}`;", to: ".digest('hex').slice(0, 12)}`;",
    fails: ['W2a: the command-hook sender'] },
  // W1 (LD297): the hooks, installed into a path with a space and run as written.
  // PM2b (LD331): every hook names the starter, whose path (in a home with a space, in the smoke test) is the quoted one.
  { id: 'W1-1 the hook command leaves its script path unquoted', file: 'src/runtime/install.js', test: 'test/smoke-hooks.js',
    from: "const hookCommand = (home, rel) => `node \"${path.join(home, 'bin', STARTER)}\" ${rel}`;", to: "const hookCommand = (home, rel) => `node ${path.join(home, 'bin', STARTER)} ${rel}`;",
    fails: ['W1 (LD297)'] },
  // SN1 (LD294): a session's start off the intake's thread.
  { id: 'SN1-1 the start never leaves the thread', file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: "if (o.asyncStart && typeof id === 'string' && id && !states.has(id)) {", to: "if (false && typeof id === 'string' && id && !states.has(id)) {",
    fails: ['SN1 (LD294)', 'SN1: the real worker thread'] },
  { id: "SN1-2 a queued payload's file is measured when it is written, not when it arrived", file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: 'const measured = () => (item ? item.snap : snap(abs, o.installKey, s.limit));', to: 'const measured = () => snap(abs, o.installKey, s.limit);',
    fails: ['SN1 (LD294)'] },
  { id: 'SN1-3 a queued payload is stamped when it is written', file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: 'const now = item ? item.at : clock(); // SN1', to: 'const now = clock(); // SN1',
    fails: ['SN1 (LD294)'] },
  { id: "SN1-4 the worker's later read of a file the agent wrote stands as its start state", file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: 'baseline: (base && earliestWins(base, q.f, q.queue)) || base', to: 'baseline: base',
    fails: ['SN1 (LD294)'] },
  { id: "SN1-6 the worker's baseline loses its entries", file: 'src/opon/intake/start-worker.js', test: 'test/start-thread.js',
    from: 'return { baseline: b ? { text: b.text, fingerprint: b.fingerprint } : null, baselineOver, store };', to: "return { baseline: b ? { text: '', fingerprint: b.fingerprint } : null, baselineOver, store };",
    fails: ['SN1: the real worker thread'] }, // the first test's earliest-wins rule rebuilds its one entry, so only this one reads the worker's
  { id: "SN1-5 the queued payloads are dropped", file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: '    for (const item of q.queue) apply(item.p, item.from, item);\n  }', to: '  }', // SN2's own loop sits deeper
    fails: ['SN1 (LD294)', 'SN1: the real worker thread'] },
  // SN2 (LD295): the closeout's rescan off the intake's thread.
  { id: 'SN2-1 the closeout always walks in the thread', file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: '(o.asyncStart ? sweepOffThread : sweep)(id, s);', to: 'sweep(id, s);',
    fails: ['SN2 (LD295)'] },
  { id: "SN2-2 the session's payloads are written inside its sweep", file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: 'if (sweeping) return enqueue(sweeping, p, from);', to: 'if (false) return enqueue(sweeping, p, from);',
    fails: ['SN2 (LD295)'] },
  { id: 'SN2-3 the payloads queued during a sweep are dropped', file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: '      for (const item of q.queue) apply(item.p, item.from, item);\n    };', to: '    };',
    fails: ['SN2 (LD295)'] },
  // LA3 (LD290): the launch agent keeps every flag the intake reads.
  { id: "LA3-1 the plist drops the judge's, the guard's and the extra folders' flags", file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: ", 'ORUNMILA_JUDGE_LIVE', 'ORUNMILA_LOG_GUARD', 'ORUNMILA_WATCH_EXTRA', 'ORUNMILA_ASYNC_START', 'ORUNMILA_PEER_BUSY', 'ORUNMILA_UPDATES', 'ORUNMILA_REGISTRY',\n", to: ", 'ORUNMILA_PEER_BUSY', 'ORUNMILA_UPDATES', 'ORUNMILA_REGISTRY',\n", // SN1, AT1b (LD330) and PM2c2 (LD333) added keys
    fails: ['LA3 (LD290)'] },
  // Q12 (a) (LD289): extra folders the Sentinel watches.
  { id: 'Q12-1 the extra folders are not watched', file: 'src/opon/intake/router.js', test: 'test/intake-sentinel.js',
    from: "    for (const x of s.extras) join(x, s.limit);\n", to: "",
    fails: ['Q12 (a) (LD212, LD289)'] },
  { id: "Q12-2 an extra folder's mark keeps its path relative to that folder", file: 'src/opon/intake/router.js', test: 'test/intake-sentinel.js',
    from: '{ ...mark, target: { ...mark.target, path: path.join(root, mark.target.path) } }', to: 'mark',
    fails: ['Q12 (a) (LD212, LD289)'] },
  { id: 'Q12-3 a missing extra folder is not named', file: 'src/opon/intake/router.js', test: 'test/intake-sentinel.js',
    from: "      error(`an extra folder to watch could not be found, so it is not watched: ${x} (${e.code || e.message})`, null);\n", to: '',
    fails: ['Q12 (a) (LD212, LD289)'] },
  // The verb list (LD203 (b), LD288): the edit verbs, behind ORUNMILA_EDIT_VERBS=1.
  { id: 'VL-1 the edit verbs never read', file: 'src/reconcile/claim-extractor.js', test: 'test/claims.js',
    from: "  ...(process.env.ORUNMILA_EDIT_VERBS === '1' ? EDIT_VERBS : []),\n", to: '',
    fails: ['the verb list (LD203 (b), LD288)'] },
  { id: 'VL-2 the edit verbs on without the flag', file: 'src/reconcile/claim-extractor.js', test: 'test/claims.js',
    from: "process.env.ORUNMILA_EDIT_VERBS === '1' ? EDIT_VERBS : []", to: 'EDIT_VERBS',
    fails: ['the verb list (LD203 (b), LD288)'] },
  // F15 and the one-string odù log (LD287).
  {
  "id": "F15-1 the raw log's latest observed_at is not read",
  "file": "src/verify/session.js",
  "test": "test/scale.js",
  "from": "return { header: recs.length ? recs[0] : null, latest };",
  "to": "return { header: recs.length ? recs[0] : null, latest: null };",
  "fails": [
    "F15 (LD287)"
  ]
},
  {
  "id": "F15-2 orunmila json's generated_at is null",
  "file": "bin/orunmila.js",
  "test": "test/closeout.js",
  "from": "const { header, latest: generatedAt } =",
  "to": "const generatedAt = null; const { header } =",
  "fails": [
    "F7 (LD248)"
  ]
},
  { id: 'OS1-1 the resume reads the odù log as one string', file: 'src/opon/intake/live.js', test: 'test/scale.js',
    from: 'disk = readFileNow(st.file);', to: "disk = Buffer.from(readFileNow(st.file, 'utf8'));",
    fails: ['the one-string odù log (LD287)'] },
  { id: 'OS1-2 a cut line is not completed at the resume', file: 'src/opon/intake/live.js', test: 'test/scale.js',
    from: '          if (disk !== null && at < disk.length) fs.writeSync(fd, lines[i++].subarray(disk.length - at)); // the cut line, completed\n', to: '',
    fails: ['the one-string odù log (LD287)'] },
  // Q40 (LD284): the law gate's results in the odù record, judged and counted.
  { id: 'Q40-1 the settle engine leaves the law gate out of witness_status', file: 'src/opon/settle/engine.js', test: 'test/law-gate-odu.js',
    from: "...(g.sources.includes('law_gate') ? { law_gate: witness(g, 'law_gate') } : {})", to: '',
    fails: ['Q40: an odù with a law-gate check', 'Q40: the judge counts the checks'] },
  { id: 'Q40-2 the odù log drops the law gate witness', file: 'src/opon/ledger/odu-log.js', test: 'test/law-gate-odu.js',
    from: '...(g.witness_status.law_gate ? { law_gate: witnessEntry(g.witness_status.law_gate) } : {})', to: '',
    fails: ['Q40: an odù with a law-gate check', 'Q40: the judge counts the checks'] },
  { id: 'Q40-3 a block is no verdict of its own', file: 'src/babalawo/verdict/index.js', test: 'test/law-gate-odu.js',
    from: "(lg.slots || []).some((s) => s.result === 'blocked')) give('R21', set.R21);", to: "(lg.slots || []).some((s) => s.result === 'never')) give('R21', set.R21);",
    fails: ['Q40: the judge counts the checks'] },
  { id: 'Q40-4 a skip rate over 2% does not raise the session', file: 'src/babalawo/verdict/index.js', test: 'test/law-gate-odu.js',
    from: "const skips = law_gate.over_ceiling && rules.verdict.R22 !== 'off' ? rules.verdict.R22 : 'clean';", to: "const skips = 'clean';",
    fails: ['Q40: a skip rate over 2%'] },
  { id: 'Q40-5 the report ignores the verdict log for the law gate', file: 'src/babalawo/report/index.js', test: 'test/law-gate-odu.js',
    from: '  if (session && session.law_gate && (session.law_gate.checked || !gateMarks)) {', to: '  if (false) {',
    fails: ["Q40: the report reads the law gate's counts"] },
  { id: 'Q40-6 the session verdict does not carry the counts', file: 'src/babalawo/index.js', test: 'test/law-gate-odu.js',
    from: 'counts: session.counts, law_gate: session.law_gate, judged:', to: 'counts: session.counts, judged:',
    fails: ['Q40: the judge counts the checks', 'Q40: a skip rate over 2%', "Q40: the report reads the law gate's counts"] },
  // V3D (LD300 (2)): the 3D Map, Orunmila's own WebGL2 engine.
  { id: 'V3D-1 the layout is not seeded', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'const rand = rng(opts.seed == null ? 1 : opts.seed);', to: 'const rand = Math.random;',
    fails: ['V3D: the layout is the same on every load'] },
  { id: 'V3D-2 links do not pull', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'const s = (((d - dist) / d) * 0.9) / Math.min(deg[a], deg[b]);', to: 'const s = 0;',
    fails: ['V3D: linked things sit closer together'] },
  { id: 'V3D-3 repulsion has no reach limit', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'const reach = opts.distanceMax || dist * 9;', to: 'const reach = Infinity;',
    fails: ['V3D: a thing with no links settles near the graph'] },
  { id: 'V3D-4 the octree takes every cell as far away', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'if (d2 > 0 && (w * w) / d2 < t2) {', to: 'if (d2 > 0) {',
    fails: ["V3D: the octree's repulsion agrees"] },
  { id: 'V3D-5 the replay flies from nowhere', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'from: prev ? prev.node : -1,', to: 'from: -1,',
    fails: ['V3D: the replay walks every touch in order'] },
  { id: 'V3D-6 the replay never marks a new turn', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'newTurn: !prev || prev.turn !== r.turn,', to: 'newTurn: !prev,',
    fails: ['V3D: the replay walks every touch in order'] },
  { id: 'V3D-7 the camera looks the wrong way', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'const z = norm3([e[0] - cam.target[0], e[1] - cam.target[1], e[2] - cam.target[2]]);', to: 'const z = norm3([cam.target[0] - e[0], cam.target[1] - e[1], cam.target[2] - e[2]]);',
    fails: ['V3D: the camera looks at its target'] },
  { id: 'V3D-8 the tab is not on the page', file: 'src/render/trail-visual.js', test: 'test/graph3d.js',
    from: '    <div class="gv-view" data-view="map3d" id="gv-map3d"></div>\n', to: '',
    fails: ['V3D: the trail page has the 3D Map tab'] },
  // V3D3 (LD307): the replay builds from a blank canvas.
  { id: 'V3D3-1 links grow from either end', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: '      const older = first[a] <= first[b] ? a : b;', to: '      const older = a;',
    fails: ['V3D3: the replay builds from a blank canvas'] },
  { id: 'V3D3-2 a link appears with its first end', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: 'step: Math.max(first[a], first[b]) });', to: 'step: Math.min(first[a], first[b]) });',
    fails: ['V3D3: the replay builds from a blank canvas'] },
  // V3D2 (LD304): the 3D Map opens calm.
  { id: 'V3D2-1 the map opens vivid', file: 'src/render/graph3d.js', test: 'test/graph3d.js',
    from: "const DEFAULT_LOOK = 'calm';", to: "const DEFAULT_LOOK = 'vivid';",
    fails: ['V3D2: the map opens calm'] },
  // G2D (LD304): the Graph tab as levels.
  { id: 'G2D-1 reads sit in the middle level', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: "if (ch === 'read') return 0;", to: "if (ch === 'read') return 1;",
    fails: ['G2D: three levels by what the agent did'] },
  { id: 'G2D-2 no cap on a level', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: '        .slice(0, cap);', to: '        ;',
    fails: ['G2D: a level holds at most `cap` rows'] },
  { id: 'G2D-3 no project prefix', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: 'const prefix = projectPrefix(nodes.filter((n) => n.path).map(folderOf));', to: 'const prefix = null;',
    fails: ['G2D: one folder written two ways'] },
  { id: 'G2D-4 no merge of one file written two ways', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: '      if (list.length < 2) continue;', to: '      continue;',
    fails: ['G2D: one file written two ways in one level'] },
  { id: 'G2D-5 links start at the dot, over the names', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: 'const x1 = port(s),', to: 'const x1 = s.x + s.r,',
    fails: ["G2D, CV1: a link leaves from its column's right edge"] },
  { id: 'G2D-6 flagged things not first in their folder', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: 'list: list.sort((a, b) => Number(isFlagged(b)) - Number(isFlagged(a)) || ', to: 'list: list.sort((a, b) => ',
    fails: ['G2D: inside a level, grouped by folder'] },
  { id: 'G2D-7 the Graph tab keeps the ring', file: 'src/render/trail-visual.js', test: 'test/graph2d.js',
    from: 'var Lay = orunmilaGraph2DCore.layered(visible,', to: 'var Lay = orunmilaGraph2DCore.ring(visible,',
    fails: ["G2D: the trail page's Graph tab uses the levels"] },
  // HTML1 (LD306): the trail page says what it checked.
  { id: 'HTML1-1 the header reads clean with nothing checked', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: '  if (!turnCount) {', to: '  if (false) {',
    fails: ['HTML1 (F17): with no turn reports nothing reads as clean'] },
  { id: 'HTML1-2 no checkable claim reads as checked', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: "    : totalClaims === 0 ? 'No checkable claims'", to: "    : totalClaims === -1 ? 'No checkable claims'",
    fails: ['HTML1: turns checked with no checkable claim'] },
  { id: 'HTML1-3 the header keeps its own palette', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: '    unverifiable_ask: STAIN_COLORS.unverifiable,\n  },\n  STAIN_COLORS\n);', to: '    unverifiable_ask: STAIN_COLORS.unverifiable,\n  },\n  {}\n);',
    fails: ['HTML1: one palette'] },
  { id: 'HTML1-4 the tabs are told every session was checked', file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: 'checked: !!(reports && reports.length),', to: 'checked: true,',
    fails: ['HTML1 (F17): with no turn reports nothing reads as clean'] },
  { id: 'HTML1-5 the ranked bars are inline again', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: '  .rank-bar span { display:block; height:100%; }', to: '  .rank-bar span { height:100%; }',
    fails: ['HTML1: the ranked file bars draw'] },
  { id: 'HTML1-6 Flagged may grow to everything', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: ' && flagged.length + near.size <= Math.max(12, nodes.length / 2);', to: ';',
    fails: ['HTML1: "Flagged" adds linked things only while they do not swamp it'] },
  { id: 'HTML1-7 the Timeline folds nothing', file: 'src/render/graph2d.js', test: 'test/graph2d.js',
    from: 'if (last && last.turn === r.turn && last.node === r.node) last.count++;', to: 'if (false) last.count++;',
    fails: ['HTML1: the Timeline folds touches'] },
  { id: "HTML1-8 the judge's report repeats every line", file: 'src/babalawo/report/index.js', test: 'test/trail-page.js',
    from: '    if (at.has(key)) {', to: '    if (false) {',
    fails: ["HTML1: the judge's report shows a finding repeated 89 times as one line"] },
  // MR3 (LD316): the witness gap.
  { id: 'MR3-1 an agent edit seen by both is not counted as both', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: "    if (s && (g || cause === 'agent_tool_call')) c.both_edit++;", to: '    if (false) c.both_edit++;',
    fails: ['MR3 (LD316): the second line is the witness gap'] },
  { id: 'MR3-2 the trail page is silent with no odù log', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: '  if (witnesses === null) return', to: '  if (witnesses === 7) return',
    fails: ['MR3 (LD316): the trail page carries the witness gap'] },
  // MR2 (LD317): R27, tests weakened.
  { id: 'MR2-1 a deleted test file is not weakening', file: 'src/babalawo/weakened.js', test: 'test/weakened.js',
    from: "  if (o.action === 'deleted') return { deleted: true,", to: '  if (false) return { deleted: true,',
    fails: ['MR2 (line 176)'] },
  { id: 'MR2-2 skips added are not counted', file: 'src/babalawo/weakened.js', test: 'test/weakened.js',
    from: '  if (skips > 0 || removed > added)', to: '  if (removed > added)',
    fails: ['MR2: skip and only markers added'] },
  { id: "MR2-3 a change no agent action explains is R27's", file: 'src/babalawo/weakened.js', test: 'test/weakened.js',
    from: "  return o.attribution === 'explained';", to: '  return true;',
    fails: ["MR2: a change no agent action explains is R6's"] },
  { id: 'MR2-4 a kept diff is used whatever its bytes', file: 'src/opon/ledger/beside.js', test: 'test/weakened.js',
    from: "digest('hex') === m[1]", to: "digest('hex') !== ''",
    fails: ['MR2 (line 267, open question 4)'] },
  {"id":"MR2-5 the judge never fires R27","file":"src/babalawo/verdict/index.js","test":"test/weakened.js","from":"  if (weakening(o, diffs[o.odu_id] || [], header)) give('R27', strong('R27'));","to":"","fails":["MR2 (line 176)","MR2: skip and only markers added"]},
  { id: 'MR2-6 the live closeout has no diffs', file: 'src/opon/intake/live.js', test: 'test/judge-live.js',
    from: 'st.refs.set(rec.seq, rec.detail.diff_ref);', to: 'void 0;',
    fails: ['MR2 (LD317): the closeout judges R27'] },
  { id: 'MR2-7 R27 beside another rule vanishes from the report', file: 'src/babalawo/report/index.js', test: 'test/weakened.js',
    from: "    if (v.rule === 'R27' || v.also.includes('R27')) weakened.push({ v, o });", to: "    if (v.rule === 'R27') weakened.push({ v, o });",
    fails: ['MR2 (line 176)'] },
  // MR4 (LD318): orunmila trailer.
  { id: 'MR4-1 a closed, unjudged session reads open', file: 'src/render/trailer.js', test: 'test/trailer.js',
    from: "  else if (footer) out.push('Orunmila-Verdict: not judged", to: "  else if (false) out.push('Orunmila-Verdict: not judged",
    fails: ['MR4: the trailers say the session'] },
  { id: 'MR4-2 an old Orunmila trailer is kept beside the new one', file: 'src/render/trailer.js', test: 'test/trailer.js',
    from: "  const kept = text.split('\\n').filter((l) => !KEYS.some((k) => l.startsWith(`${k}:`)));", to: "  const kept = text.split('\\n');",
    fails: ["MR4: appended as the message's trailers"] },
  { id: 'MR4-3 a verdict log that does not verify still gives a verdict', file: 'bin/orunmila.js', test: 'test/trailer.js',
    from: '    if (!verifyText(text).ok) return refuse(`the verdict log of ${id} does not verify (orunmila verify ${dir}), so no verdict is given`);', to: '',
    fails: ['MR4: `orunmila trailer --session ID`'] },
  // MR1 (LD319): the claims block.
  { id: 'MR1-1 a run with || proves a declared command', file: 'src/reconcile/claims-block.js', test: 'test/claims-block.js',
    from: "      return !last.includes('||') && ", to: '      return ',
    fails: ["MR1: a run proves a declared command only when the run's exit status is that command's"] },
  { id: "MR1-4 a command before a ; is proved by the run's status", file: 'src/reconcile/claims-block.js', test: 'test/claims-block.js',
    from: '      const last = segments[segments.length - 1] || ' + "'';", to: "      const last = segments.join(' && ');",
    fails: ["MR1: a run proves a declared command only when the run's exit status is that command's"] },
  { id: 'MR1-2 the first block counts, not the last', file: 'src/reconcile/claims-block.js', test: 'test/claims-block.js',
    from: '    if (j < lines.length) block = body;', to: '    if (j < lines.length && !block) block = body;',
    fails: ['MR1: the block is read'] },
  { id: 'MR1-3 the gate never reads the block', file: 'src/laws/evaluate.js', test: 'test/claims-block.js',
    from: '  const block = claimsBlock ? parseClaimsBlock(claimText) : null;', to: '  const block = null;',
    fails: ['MR1 (ORUNMILA_CLAIMS_BLOCK=1)'] },
  // The standalone watcher's proof (2026-12-03, LD429; research/fix-watch-2026-12-03 W-D1 to W-D9).
  { id: 'WS-1 the proof never reads the standalone rows', file: 'src/opon/watch/from-events.js', test: 'test/watch-standalone.js',
    from: "    if (e.type === 'sentinel_watch' && typeof e.root === 'string'", to: "    if (false && e.type === 'sentinel_watch' && typeof e.root === 'string'",
    fails: ['W-D4: a hooks-only session whose writes fall inside the rows', 'the Quickstart route end to end'] },
  { id: "WS-2 the hooks record the working folder as given, not its real path", file: 'src/capture/core.js', test: 'test/watch-standalone.js',
    from: '      return fs.realpathSync.native(c);\n    } catch {\n      return path.resolve(c);', to: '      return path.resolve(c);\n    } catch {\n      return path.resolve(c);',
    fails: ["W-D3: the hooks record the payload's working folder"] },
  { id: 'WS-3 the pages read the watch only from an intake log', file: 'src/render/session-facts.js', test: 'test/watch-standalone.js',
    from: "fs.existsSync(path.join(dir, 'raw.jsonl')) ? watchOf(dir, { worked: workedFor(home, sessionId) }) : watchOfEvents(home, sessionId)", to: "watchOf(dir, { worked: workedFor(home, sessionId) })",
    fails: ['W-D4: with no intake log, the session facts'] },
  { id: 'WS-4 a broken intake log is traded for the event log', file: 'src/render/session-facts.js', test: 'test/watch-standalone.js',
    from: "fs.existsSync(path.join(dir, 'raw.jsonl')) ? watchOf(dir, { worked: workedFor(home, sessionId) }) : watchOfEvents(home, sessionId)", to: "watchOf(dir, { worked: workedFor(home, sessionId) }) || watchOfEvents(home, sessionId)",
    fails: ['W-D4: a session whose intake log is there but does not verify'] },
  { id: 'WS-5 the standalone Sentinel writes no heartbeat', file: 'src/capture/fs-sentinel/index.js', test: 'test/watch-standalone.js',
    from: "    beat = setInterval(() => row('tick'), rows.beatMs);", to: '    beat = setInterval(() => {}, rows.beatMs);',
    fails: ['W-D1/W-D2: startSentinel with rows'] },
  { id: 'WS-6 prune drops the watch rows of the kept sessions', file: 'src/store/eventlog.js', test: 'test/watch-standalone.js',
    from: '(e.type === TYPES.SENTINEL_WATCH && (from === null || !e.ts || e.ts >= from || openers.has(e)))', to: 'false',
    fails: ['W-D9: prune keeps the watch rows'] },
  { id: 'WS-7 a failed write decides the proof', file: 'src/opon/watch/from-events.js', test: 'test/watch-standalone.js',
    from: "e.source === 'hook' && !e.failed && typeof e.path", to: "e.source === 'hook' && typeof e.path",
    fails: ['W-D4/W-D6: edits outside the project'] },
  { id: "WS-9 the watch route checks no command's time", file: 'src/opon/watch/proof.js', test: 'test/watch-standalone.js',
    from: '  if (project) {', to: '  if (false && project) {',
    fails: ['W-D11: on the watch route a command the agent ran'] },
  { id: 'WS-10 prune drops the row that opens the kept window', file: 'src/store/eventlog.js', test: 'test/watch-standalone.js',
    from: 'e.ts >= from || openers.has(e)', to: 'e.ts >= from',
    fails: ['W-D9 (corrected): after a prune the kept session stays proven', 'W-D9: prune keeps the watch rows'] },
  { id: 'WS-8 orunmila watch-fs writes no rows', file: 'bin/orunmila.js', test: 'test/watch-standalone.js',
    from: '  const sentinel = startSentinel({ root, verbose: true, rows: choice.rows });', to: '  const sentinel = startSentinel({ root, verbose: true, rows: null });',
    fails: ['the Quickstart route end to end'] },
  // H6 (1.2.0): the UserPromptSubmit payload's `source` says who sent the prompt.
  { id: 'HK6-1 the source is ignored and the opening tags decide', file: 'src/capture/agents.js', test: 'test/laws.js',
    from: '        if (source !== undefined) return source;\n', to: '',
    fails: ['gate hook: a prompt whose source is a wakeup'] },
  { id: 'HK6-2 the intake ignores the source', file: 'src/capture/agents.js', test: 'test/prompts.js',
    from: '        if (source !== undefined) return source;\n', to: '',
    fails: ["H6: the intake marks a prompt from_human by the payload's source"] },
  { id: 'HK6-3 capture does not record the source', file: 'src/capture/core.js', test: 'test/laws.js',
    from: '  if (source) event.prompt_source = source;', to: '',
    fails: ['gate hook: a prompt whose source is a wakeup'] },
  { id: 'HK6-4 an sdk prompt is not counted as a message', file: 'src/capture/agents.js', test: 'test/laws.js',
    from: '  sdk: true,', to: '  sdk: false,',
    fails: ['gate hook: a prompt whose source is a wakeup'] },
  // H1 (1.2.0), its transcript part: the turn's own last text, never an earlier turn's.
  { id: "HK1-T1 the turn's text is read from the whole file", file: 'src/capture/transcript.js', test: 'test/transcript.js',
    from: '  for (let i = lines.length - 1; i > start; i--) {', to: '  for (let i = lines.length - 1; i >= 0; i--) {',
    fails: ['H1: turnAssistantText is the last assistant text'] },
  { id: "HK1-T2 a sub-agent's lines count as the turn's", file: 'src/capture/transcript.js', test: 'test/transcript.js',
    from: "  const lines = parsed.filter((l) => typeof l === 'object' && l.isSidechain !== true);\n  let start = -1;", // S5a: lastTurnIn takes parsed lines
    to: "  const lines = parsed.filter((l) => typeof l === 'object');\n  let start = -1;",
    fails: ['H1: turnAssistantText is the last assistant text'] },
  { id: 'HK1-T3 a tool result starts the turn', file: 'src/capture/transcript.js', test: 'test/transcript.js',
    from: '  for (let i = lines.length - 1; i >= 0 && start === -1; i--) if (isPersonPrompt(lines[i])) start = i;',
    to: "  for (let i = lines.length - 1; i >= 0 && start === -1; i--) if (roleOf(lines[i]) === 'user') start = i;",
    fails: ['H1: turnAssistantText is the last assistant text'] },
  // H1, H2 (1.2.0): an Interrupt and a StopFailure close their turn, each said so on its turn_end.
  { id: "HK1-1 an interrupted turn's claim is the whole file's last text", file: 'src/capture/core.js', test: 'test/turn-boundaries.js',
    from: "const read = typeof transcript.turnAssistantText === 'function' ? transcript.turnAssistantText : defaultTranscript.turnAssistantText;",
    to: 'const read = defaultTranscript.lastAssistantText;',
    fails: ['H1: an Interrupt closes its own turn'] },
  { id: "HK1-2 an interrupted turn's claim is not marked unconfirmed", file: 'src/capture/core.js', test: 'test/turn-boundaries.js',
    from: '    claim.claim_unconfirmed = true;\n    claim.claim_source', to: '    claim.claim_source',
    fails: ['H1: an Interrupt closes its own turn'] },
  { id: 'HK1-3 the turn_end does not say how the turn ended', file: 'src/capture/core.js', test: 'test/turn-boundaries.js',
    from: 'type: TYPES.TURN_END }, ending ? ending.fields : {}));', to: 'type: TYPES.TURN_END }, {}));',
    fails: ['H1: an Interrupt closes its own turn', 'H2: a StopFailure closes its turn'] },
  { id: 'HK1-4 the report is printed on an interrupt or an API error', file: 'src/capture/core.js', test: 'test/turn-boundaries.js',
    from: "if (!adapter.silent && !(phase === 'stop' && adapter.fields.turnEnding(payload))) process.stdout.write(out + '\\n');", to: "if (!adapter.silent) process.stdout.write(out + '\\n');",
    fails: ['H1: an Interrupt closes its own turn', 'H2: a StopFailure closes its turn'] },
  // AS1 (agent adapters round, 2026-12-07): Codex's hooks print nothing, and one apply_patch is every file it touches.
  { id: 'AS1-1 a silent adapter prints its report', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "if (!adapter.silent && !(phase === 'stop'", to: "if (!(phase === 'stop'",
    fails: ['AS1 connector: one Codex apply_patch that adds, updates, deletes and moves gives one file_write per file, each against its own before'] },
  { id: 'AS1-2 a patch is only its first file', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "return Array.isArray(list) ? list.filter((f) => typeof f === 'string' && f) : [];", to: "return Array.isArray(list) ? list.filter((f) => typeof f === 'string' && f).slice(0, 1) : [];",
    fails: ['AS1 connector: one Codex apply_patch that adds, updates, deletes and moves gives one file_write per file, each against its own before'] },
  { id: 'AS1-3 an exit code read from anywhere in the text', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'const m = /^Exit code: (\\d{1,9})\\s*(?:\\r?\\n|$)/.exec(r);', to: 'const m = /Exit code: (\\d{1,9})\\s*(?:\\r?\\n|$)/.exec(r);',
    fails: ['AS1 agents: codexResponse reads an "Exit code: N" opening, and invents no code without one'] },
  // AS2: Gemini CLI's exit code is a line of its own in llmContent, and its hooks are named for /hooks.
  { id: 'AS2-1 a Gemini exit code read from inside a line', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'const m = /^Exit Code: (\\d{1,9})\\s*$/m.exec(text);', to: 'const m = /Exit Code: (\\d{1,9})/.exec(text);',
    fails: ['AS2 agents: geminiResponse reads an "Exit Code: N" line of llmContent, keeps error as stderr, and invents no code'] },
  // AS1b, AS2b (the cold verifies of AS1 and AS2): Codex's remote and review-only calls, a user's non-list value kept,
  // Gemini's tool error as a failure, and a retried AfterAgent's ask from its payload.
  { id: 'AS1b-1 a remote patch read as a local one', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'if (payload && (payload.review_only === true || payload.tool_target_is_remote === true)) return [];', to: 'if (false) return [];',
    fails: ['AS1b connector: a Codex patch on a remote target is a tool call, not a local diff; a review-only call takes no snapshot; a rendered output states no code'] },
  { id: "AS1b-2 a user's non-list value replaced", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: "      // never replaced in silence; Orunmila's hook for the event is not written, and install says so.\n      if (hooks[ev] !== undefined && !Array.isArray(hooks[ev])) {",
    to: "      // never replaced in silence; Orunmila's hook for the event is not written, and install says so.\n      if (false) {",
    fails: ["AS1b cli: install --agent codex keeps a user's value that is not a list, writes no hook there, and says so"] },
  { id: "AS2b-1 a Gemini tool's error not a failure", file: 'src/capture/core.js', test: 'test/agents.js',
    from: "if (typeof adapter.fields.toolFailed === 'function' && adapter.fields.toolFailed(payload)) return true;", to: '',
    fails: ['AS2b connector: a Gemini tool that errs is failed; list_directory and read_many_files name what they read; web_fetch names its host; a retried AfterAgent takes its ask from the payload'] },
  { id: "AS2b-2 a retried AfterAgent's ask from the transcript", file: 'src/capture/core.js', test: 'test/agents.js',
    from: "(typeof adapter.fields.stopPrompt === 'function' && adapter.fields.stopPrompt(payload)) || ", to: '',
    fails: ['AS2b connector: a Gemini tool that errs is failed; list_directory and read_many_files name what they read; web_fetch names its host; a retried AfterAgent takes its ask from the payload'] },
  // AS4: an agent with no hooks gets no hooks file.
  { id: 'AS4-1 a hooks file written for an agent with no hooks', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '  if (adapter.hookless) {\n    console.log(', to: '  if (false) {\n    console.log(',
    fails: ["AS4 cli: install --agent aider or continue writes nothing, names the Sentinel, and points at uninstall for an earlier install's file"] },
  // AS3: Antigravity's ask once a turn, an edit's before-state from the edit, its JSON answers, its unconfirmed claim.
  { id: 'AS3-1 every PreInvocation records the ask', file: 'src/capture/core.js', test: 'test/agents.js',
    from: 'if (adapter.promptOncePerTurn && isTurnOpen(sessionId)', to: 'if (false && isTurnOpen(sessionId)',
    fails: ['AS3 connector: Antigravity records its ask once a turn though PreInvocation fires before every model call, answers JSON, and marks its transcript claim unconfirmed'] },
  { id: 'AS3-2 no before-state from the edit', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "if (before === null && !failed && typeof adapter.fields.beforeFromInput === 'function') {", to: 'if (false) {',
    fails: ['AS3 connector: Antigravity records its ask once a turn though PreInvocation fires before every model call, answers JSON, and marks its transcript claim unconfirmed'] },
  // AS3b (Fable's check of AS3, AS1b and AS2b): what it found unkilled or wrong.
  { id: 'AS3b-1 a failed edit rebuilt into a diff', file: 'src/capture/core.js', test: 'test/agents.js',
    from: 'if (before === null && !failed && typeof', to: 'if (before === null && typeof',
    fails: ['AS3b connector: an Antigravity edit that failed is never rebuilt into a diff, and a before-state capture cannot tell is marked unknown; a Claude Code write is as before'] },
  { id: 'AS3b-2 an unknown before-state not marked', file: 'src/capture/core.js', test: 'test/agents.js',
    from: 'if (beforeUnknown) event.before_unknown = true;', to: '',
    fails: ['AS3b connector: an Antigravity edit that failed is never rebuilt into a diff, and a before-state capture cannot tell is marked unknown; a Claude Code write is as before'] },
  { id: 'AS3b-3 editBefore takes the first of several Replacements', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'if (at === -1 || after.indexOf(repl, at + 1) !== -1) return null;', to: 'if (at === -1) return null;',
    fails: ["AS3 agents: editBefore puts an edit_file's Replacement back to its Target, and gives up when that cannot be told"] },
  { id: 'AS3b-4 Antigravity events wrapped in groups (the AS3 defect)', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: "block[eventName] = grouped.has(eventName) ? [{ matcher: '*', hooks: [handler] }] : [handler];", to: "block[eventName] = [{ matcher: '*', hooks: [handler] }];",
    fails: ["AS3 cli: install --agent antigravity writes its block as Antigravity reads it, keeps the user's blocks, replaces an earlier install whole, and uninstall takes only its block"] },
  { id: 'AS3b-5 a different mid-turn ask dropped', file: 'src/capture/core.js', test: 'test/agents.js',
    from: 'e.type === TYPES.USER_PROMPT && e.text === text)) return;', to: 'e.type === TYPES.USER_PROMPT)) return;',
    fails: ['AS3b connector: a different Antigravity ask while a turn is open is recorded, in that turn; the same ask again is not; a Stop with no readable input still answers'] },
  { id: 'AS3b-6 no answer when stdin does not parse', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "      process.stdout.write(adapter.answers[phase] + '\\n');\n      exitAfterOutput(0);\n      return;", to: '      process.exit(0);',
    fails: ['AS3b connector: a different Antigravity ask while a turn is open is recorded, in that turn; the same ask again is not; a Stop with no readable input still answers'] },
  { id: "AS3b-7 Gemini's dir_path replaces a pattern", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: '(defaultFields.pattern(input) ? null : input.dir_path)', to: 'input.dir_path',
    fails: ["AS3b connector: Gemini CLI's grep_search and glob keep their pattern as the path, though they name a dir_path; list_directory keeps its folder"] },
  { id: 'AS3b-8 an exit code invented for a new adapter', file: 'src/capture/core.js', test: 'test/agents.js',
    from: 'code === null && failed && !adapter.exitNeverInvented ? 1 : code;', to: 'code === null && failed ? 1 : code;',
    fails: ['AS3 connector: Antigravity records its ask once a turn though PreInvocation fires before every model call, answers JSON, and marks its transcript claim unconfirmed'] },
  // N1: Qwen Code.
  { id: "ASN1-1 a Qwen grep_search's path replaces its pattern", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'filePath: (input) => (defaultFields.pattern(input) ? null : defaultFields.filePath(input)),', to: 'filePath: (input) => defaultFields.filePath(input),',
    fails: ['N1 connector: Qwen Code pattern reads keep their pattern, read_many_files is a pattern read, a PostToolUseFailure is failed with no invented code, and no hook prints'] },
  { id: 'ASN1-2 no Qwen hook on PostToolUseFailure', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "postTool: ['PostToolUse', 'PostToolUseFailure'],\n      stop: ['Stop', 'StopFailure'],\n    },\n    // Anchored", to: "postTool: 'PostToolUse',\n      stop: ['Stop', 'StopFailure'],\n    },\n    // Anchored",
    fails: ['N1 cli: install --agent qwen-code writes .qwen/settings.json groups, named, in seconds, an anchored write matcher, keeps other settings, and says hooks need approval'] },
  // N1b: what Fable's check of N1 and AS4b found.
  { id: "ASN1b-1 a Qwen notebook_edit not a write", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^notebook_edit$/i.test(n)) return 'write';", to: '',
    fails: ['N1b connector: a Qwen notebook_edit is a write; StopFailure closes the turn with its claim from the transcript; the ask is submitted_prompt; result_display is read'] },
  { id: 'ASN1b-2 no Qwen hook on StopFailure', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      stop: ['Stop', 'StopFailure'],\n    },\n    // Anchored, since", to: "      stop: 'Stop',\n    },\n    // Anchored, since",
    fails: ['N1 cli: install --agent qwen-code writes .qwen/settings.json groups, named, in seconds, an anchored write matcher, keeps other settings, and says hooks need approval'] },
  { id: "ASN1b-3 a Qwen StopFailure's error text taken as the claim", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "return { fields: { ended_by: 'stop_failure', ...given }, claimFromTranscript: true };", to: "return { fields: { ended_by: 'stop_failure', ...given }, claimFromTranscript: false };",
    fails: ['N1b connector: a Qwen notebook_edit is a write; StopFailure closes the turn with its claim from the transcript; the ask is submitted_prompt; result_display is read'] },
  { id: "ASN1b-4 Qwen's expanded prompt taken for the ask", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "prompt: (p) => (typeof p.submitted_prompt === 'string' && p.submitted_prompt ? p.submitted_prompt : defaultFields.prompt(p)),", to: 'prompt: (p) => defaultFields.prompt(p),',
    fails: ['N1b connector: a Qwen notebook_edit is a write; StopFailure closes the turn with its claim from the transcript; the ask is submitted_prompt; result_display is read'] },
  { id: "ASN1b-5 Qwen's result_display not read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "        if (r && typeof r === 'object' && typeof r.result_display === 'string') return geminiResponse({ llmContent: r.result_display, error: r.error });\n", to: '',
    fails: ['N1b connector: a Qwen notebook_edit is a write; StopFailure closes the turn with its claim from the transcript; the ask is submitted_prompt; result_display is read'] },
  { id: 'ASN1b-6 the strict proof\'s finding says "exit null"', file: 'src/laws/evaluate.js', test: 'test/agents.js',
    from: '        failed_commands: receipts.failedCommands.map((c) => `${exitLabel(c.exit_code)}: ${c.command}`),', to: '        failed_commands: receipts.failedCommands.map((c) => `exit ${c.exit_code}: ${c.command}`),',
    fails: ['N1b laws: a failed command with no stated code is "exit unknown" in each of the green law\'s three findings'] },
  { id: 'ASN1b-7 the green law\'s finding says "exit null"', file: 'src/laws/evaluate.js', test: 'test/agents.js',
    from: 'passing_commands: 0,\n      failed_commands: receipts.failedCommands.map((c) => `${exitLabel(c.exit_code)}: ${c.command}`),', to: 'passing_commands: 0,\n      failed_commands: receipts.failedCommands.map((c) => `exit ${c.exit_code}: ${c.command}`),',
    fails: ['N1b laws: a failed command with no stated code is "exit unknown" in each of the green law\'s three findings'] },
  { id: 'ASN1b-8 the claims block\'s finding says "exit null"', file: 'src/laws/evaluate.js', test: 'test/agents.js',
    from: 'failed_commands: receipts.failedCommands.filter(named).map((c) => `${exitLabel(c.exit_code)}: ${c.command}`),', to: 'failed_commands: receipts.failedCommands.filter(named).map((c) => `exit ${c.exit_code}: ${c.command}`),',
    fails: ['N1b laws: a failed command with no stated code is "exit unknown" in each of the green law\'s three findings'] },
  { id: 'ASN1b-9 an adapter missing from the support table', file: 'docs/START.md', test: 'test/docs-surfaces.js',
    // N4: the row's first label, so a slice that adds an agent to the row's end leaves the snippet as it was.
    from: '| Codex, Gemini CLI,', to: '| Gemini CLI,',
    fails: ["DOC7 (N1): every adapter in the registry is in the support table by its label and in the guide's per-agent table by its id"] },
  // N2: Qoder.
  { id: "ASN2-1 a Qoder failure's stated code not read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: '          if (m) out.exit_code = Number(m[1]);\n', to: '',
    fails: ["N2 connector: Qoder's failure text gives its code and another text none; the IDE's string response, search_replace and grep_code are read; no hook prints"] },
  { id: 'ASN2-2 a code read from anywhere in a Qoder error', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: '/^Command exited with non-zero status code (\\d{1,9})\\s*$/', to: '/Command exited with non-zero status code (\\d{1,9})/',
    fails: ["N2 connector: Qoder's failure text gives its code and another text none; the IDE's string response, search_replace and grep_code are read; no hook prints"] },
  { id: "ASN2-3 the Qoder IDE's text response dropped", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "const out = r && typeof r === 'object' ? Object.assign({}, r) : (typeof r === 'string' ? { output: r } : {});", to: "const out = r && typeof r === 'object' ? Object.assign({}, r) : {};",
    fails: ["N2 connector: Qoder's failure text gives its code and another text none; the IDE's string response, search_replace and grep_code are read; no hook prints"] },
  { id: "ASN2-4 the Qoder IDE's search_replace not a write", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^(search_replace|delete_file)$/i.test(n)) return 'write';\n", to: '',
    fails: ["N2 connector: Qoder's failure text gives its code and another text none; the IDE's string response, search_replace and grep_code are read; no hook prints"] },
  { id: "ASN2-5 a name key Qoder's settings table does not list", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    timeout: 30, // seconds (Qoder's unit", to: "    hookName: true,\n    timeout: 30, // seconds (Qoder's unit",
    fails: ["N2 cli: install --agent qoder writes .qoder/settings.json groups in seconds with no name key (its settings table lists none), a write matcher with the IDE's own edit_file and delete_file, keeps other settings, and names folder trust"] },
  { id: 'ASN2-6 no Qoder pre-tool matcher', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit|edit_file|delete_file',\n    stopCarriesFinalText: true,\n    installNote: \"Qoder", to: "    stopCarriesFinalText: true,\n    installNote: \"Qoder",
    fails: ["N2 cli: install --agent qoder writes .qoder/settings.json groups in seconds with no name key (its settings table lists none), a write matcher with the IDE's own edit_file and delete_file, keeps other settings, and names folder trust"] },
  // N2b: what Fable's check of N2 and N1b found, and O's decisions D1a (the pass signal) and D2 (a stub before unknown).
  { id: "ASN2b-1 Qoder's matcher misses the IDE's edit_file and delete_file", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit|edit_file|delete_file',", to: "preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit',",
    fails: ["N2 cli: install --agent qoder writes .qoder/settings.json groups in seconds with no name key (its settings table lists none), a write matcher with the IDE's own edit_file and delete_file, keeps other settings, and names folder trust"] },
  { id: "ASN2b-2 Qoder's delete_file not a write", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "if (/^(search_replace|delete_file)$/i.test(n)) return 'write';", to: "if (/^search_replace$/i.test(n)) return 'write';",
    fails: ["N2b connector: the Qoder IDE's edit_file and delete_file are writes against their own before; search_web and fetch_content are network calls; a success flag states no exit code"] },
  { id: "ASN2b-3 Qoder's search_web and fetch_content generic tool calls", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "      if (/^(search_web|fetch_content)$/i.test(n)) return 'network';\n", to: "",
    fails: ["N2b connector: the Qoder IDE's edit_file and delete_file are writes against their own before; search_web and fetch_content are network calls; a success flag states no exit code"] },
  { id: "ASN2b-4 Qoder's success flag taken for exit 0", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "      exitCode: (response) => (typeof response.exit_code === 'number' ? response.exit_code : (typeof response.exitCode === 'number' ? response.exitCode : null)),\n", to: "",
    fails: ["N2b connector: the Qoder IDE's edit_file and delete_file are writes against their own before; search_web and fetch_content are network calls; a success flag states no exit code"] },
  { id: "ASN2b-5 no Qoder hook on StopFailure", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "      stop: ['Stop', 'StopFailure'],\n    },\n    preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit|edit_file", to: "      stop: 'Stop',\n    },\n    preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit|edit_file",
    fails: ["N2 cli: install --agent qoder writes .qoder/settings.json groups in seconds with no name key (its settings table lists none), a write matcher with the IDE's own edit_file and delete_file, keeps other settings, and names folder trust"] },
  { id: "ASN2b-6 a second ending for one stop recorded", file: "src/capture/core.js", test: 'test/agents.js',
    from: "  const closedBy = adapter.repeatEndingOnce ? closedEnding(sessionId) : null;\n", to: "  const closedBy = null;\n",
    fails: ["N2b connector: a Qoder StopFailure closes its turn with its error and final text; with a Stop for the same ending, in either order, the turn ends once"] },
  { id: "ASN2b-7 a Qoder StopFailure's ending not named", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "        return { fields: { ended_by: 'stop_failure', ...given }, claimFromTranscript: false };\n      },\n      // Numbers only", to: "        return null;\n      },\n      // Numbers only",
    fails: ["N2b connector: a Qoder StopFailure closes its turn with its error and final text; with a Stop for the same ending, in either order, the turn ends once"] },
  { id: "ASN2b-8 a code-only agent's code-less run a receipt in the Stain Map", file: "src/reconcile/provenance.js", test: 'test/agents.js',
    from: "const saysNothing = (c) => unobserved(c) && (codeOnly(c) || unsettled(c) === 'unknown');", to: "const saysNothing = (c) => unobserved(c) && unsettled(c) === 'unknown';",
    fails: ["N2b (D1a): a code-less test run nothing flagged passes only where the success hook is the pass signal (Claude Code, Qoder); for Codex, Gemini CLI, Antigravity, Qwen Code and Junie it proves nothing, in the Stain Map, the facts line, the green law and the strict proof"] },
  { id: "ASN2b-9 a code-less run that proves nothing read as a failure", file: "src/reconcile/provenance.js", test: 'test/agents.js',
    from: "      if (testCommands.every((c) => openHint(c) || saysNothing(c))) {", to: "      if (false) {",
    fails: ["N2b (D1a): a code-less test run nothing flagged passes only where the success hook is the pass signal (Claude Code, Qoder); for Codex, Gemini CLI, Antigravity, Qwen Code and Junie it proves nothing, in the Stain Map, the facts line, the green law and the strict proof"] },
  { id: "ASN2b-10 the green law files an unknown run as failed", file: "src/laws/evaluate.js", test: 'test/agents.js',
    from: "      else if (unknown) unknownCommands.push({ command });\n      else if (ok && !laundered)", to: "      else if (ok && !laundered)",
    fails: ["N2b (D1a): a code-less test run nothing flagged passes only where the success hook is the pass signal (Claude Code, Qoder); for Codex, Gemini CLI, Antigravity, Qwen Code and Junie it proves nothing, in the Stain Map, the facts line, the green law and the strict proof"] },
  { id: "ASN2b-11 the facts line passes Claude Code alone", file: "src/laws/facts.js", test: 'test/agents.js',
    from: "return passSignalOf(e.agent) === 'hook' ? 'pass' : 'status unknown';", to: "return e.agent === 'claude-code' ? 'pass' : 'status unknown';",
    fails: ["N2b (D1a): a code-less test run nothing flagged passes only where the success hook is the pass signal (Claude Code, Qoder); for Codex, Gemini CLI, Antigravity, Qwen Code and Junie it proves nothing, in the Stain Map, the facts line, the green law and the strict proof"] },
  { id: "ASN2b-12 Codex's pass signal taken as its hook", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "    passSignal: 'code', // N2b (D1a): PostToolUse fires for a failed command too", to: "    passSignal: 'hook', // N2b (D1a): PostToolUse fires for a failed command too",
    fails: ["N2b (D1a): a code-less test run nothing flagged passes only where the success hook is the pass signal (Claude Code, Qoder); for Codex, Gemini CLI, Antigravity, Qwen Code and Junie it proves nothing, in the Stain Map, the facts line, the green law and the strict proof"] },
  { id: "ASN2b-13 a row naming no agent given Claude Code's pass signal", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "  if (typeof agentId !== 'string' || !Object.prototype.hasOwnProperty.call(REGISTRY, agentId)) return null;\n  const signal = REGISTRY[agentId].passSignal;", to: "  const a = getAdapter(agentId);\n  const signal = a && a.passSignal;",
    fails: ["N2b (D1a): a code-less test run nothing flagged passes only where the success hook is the pass signal (Claude Code, Qoder); for Codex, Gemini CLI, Antigravity, Qwen Code and Junie it proves nothing, in the Stain Map, the facts line, the green law and the strict proof"] },
  { id: "ASN2b-14 a before-unknown stub not graded from its file", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "  if (stubBeforeUnknown(prov.evidence, infra)) return 'partial';\n", to: "",
    fails: ["N2b (D2) matcher: a write whose before-state is unknown and whose whole file is a stub of ten lines or fewer grades partial, marked stub-before-unknown; a real file, a one-line config and a longer stub do not; a not-implemented body is a stub in a new file too"] },
  { id: "ASN2b-15 a stub graded from its file alone not marked", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "causeHints: marked ? prov.causeHints.concat('stub-before-unknown') : prov.causeHints,", to: "causeHints: prov.causeHints,",
    fails: ["N2b (D2) matcher: a write whose before-state is unknown and whose whole file is a stub of ten lines or fewer grades partial, marked stub-before-unknown; a real file, a one-line config and a longer stub do not; a not-implemented body is a stub in a new file too"] },
  { id: "ASN2b-16 a longer file graded a stub from itself", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "const STUB_FILE_MAX_LINES = 10;", to: "const STUB_FILE_MAX_LINES = 20;",
    fails: ["N2b (D2) matcher: a write whose before-state is unknown and whose whole file is a stub of ten lines or fewer grades partial, marked stub-before-unknown; a real file, a one-line config and a longer stub do not; a not-implemented body is a stub in a new file too"] },
  { id: "ASN2b-18 a not-implemented body not a stub", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "|throw\\s+new\\s+Error\\(\\s*(['\"`])not\\s+(?:yet\\s+)?implemented\\.?\\1\\s*\\)\\s*;?", to: "",
    fails: ["N2b (D2) matcher: a write whose before-state is unknown and whose whole file is a stub of ten lines or fewer grades partial, marked stub-before-unknown; a real file, a one-line config and a longer stub do not; a not-implemented body is a stub in a new file too"] },
  // N3: Junie, the carried session, and install's refusal of a file it cannot read.
  { id: "ASN3-1 Junie's hooks in the project's file, which Junie ignores", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: '    userConfig: true,\n', to: '',
    fails: ["N3 cli: install --agent junie writes the user's ~/.junie/config.json, never the project's, in groups in seconds with an anchored write matcher, keeps the user's settings, and says it runs in every project"] },
  { id: 'ASN3-2 no session carried to payloads that name none', file: 'src/capture/core.js', test: 'test/agents.js',
    from: '    carrySession(phase, payload, adapter); // N3', to: '    // N3',
    fails: ["N3 connector: Junie's tool and Stop payloads, which name no session, take the prompt's; exit_code is read, a timed-out command's is unknown; apply_patch's files are writes; StopFailure closes its turn; no hook prints", "N3 connector: a carried session goes to the payload's folder's session, a payload that names its own keeps it, and an agent that does not carry is unchanged"] },
  { id: "ASN3-3 a carried session ignores the hook's folder", file: 'src/capture/core.js', test: 'test/agents.js',
    from: 'const sid = folders[real(process.cwd())] || kept.last;', to: 'const sid = kept.last;',
    fails: ["N3 connector: a carried session goes to the payload's folder's session, a payload that names its own keeps it, and an agent that does not carry is unchanged"] },
  { id: "ASN3-4 a tool payload's own session kept as the last prompt's", file: 'src/capture/core.js', test: 'test/agents.js',
    from: "      if (phase !== 'prompt') return;\n      for (const d of", to: '      for (const d of',
    fails: ["N3 connector: a carried session goes to the payload's folder's session, a payload that names its own keeps it, and an agent that does not carry is unchanged"] },
  { id: 'ASN3-5 no Junie hook on StopFailure', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      stop: ['Stop', 'StopFailure'],\n    },\n    // Anchored: Junie", to: "      stop: 'Stop',\n    },\n    // Anchored: Junie",
    fails: ["N3 cli: install --agent junie writes the user's ~/.junie/config.json, never the project's, in groups in seconds with an anchored write matcher, keeps the user's settings, and says it runs in every project"] },
  { id: "ASN3-6 a Junie patch read only in Codex's form", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'return anyPatchPaths(input && input.patch)', to: 'return patchPaths(input && input.patch)',
    fails: ["N3 connector: Junie's tool and Stop payloads, which name no session, take the prompt's; exit_code is read, a timed-out command's is unknown; apply_patch's files are writes; StopFailure closes its turn; no hook prints"] },
  { id: 'ASN3-7 install writes over a hooks file it cannot read', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '  process.exitCode = 1;\n  return null;\n}', to: '  process.exitCode = 1;\n  return {};\n}',
    fails: ["N3 cli: install leaves a hooks file it cannot read byte for byte, says so and exits 1 (Junie's groups, Cursor's, Antigravity's and the generic files)"] },
  { id: "ASN3-8 a plain uninstall takes out Junie's user-wide hooks", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '    if (!asked && !global && adapter.userConfig) continue;\n', to: '',
    fails: ["N3 cli: install --agent junie writes the user's ~/.junie/config.json, never the project's, in groups in seconds with an anchored write matcher, keeps the user's settings, and says it runs in every project"] },
  { id: "ASN3-9 a diff's deletion named /dev/null", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "const pick = plus === '/dev/null' ? name(lines[i]) : plus;", to: 'const pick = plus;',
    fails: ["N3: anyPatchPaths reads a Codex patch, else a unified diff's headers (a deletion by its old name), and nothing else"] },
  { id: "ASN3-10 a removed line taken for a diff's header", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "if (!lines[i].startsWith('--- ') || !lines[i + 1].startsWith('+++ ')) continue;", to: "if (!lines[i].startsWith('--- ')) continue;",
    fails: ["N3: anyPatchPaths reads a Codex patch, else a unified diff's headers (a deletion by its old name), and nothing else"] },
  // N4: Factory's Droid, and hooks.json's events named at install.
  { id: "ASN4-1 Factory's hooks in hooks.json, which would switch a user's own off", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    config: { dir: '.factory', file: 'settings.json' },\n", to: "    config: { dir: '.factory', file: 'hooks.json' },\n",
    fails: ["N4 cli: install --agent factory writes .factory/settings.json's hooks in groups in seconds with Droid's exact write names, keeps the user's settings and hooks, and names the hooks.json events that would switch Orunmila's off"] },
  { id: "ASN4-2 hooks.json's events never named", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '  sayShadowed(adapter, p);\n', to: '',
    fails: ["N4 cli: install --agent factory writes .factory/settings.json's hooks in groups in seconds with Droid's exact write names, keeps the user's settings and hooks, and names the hooks.json events that would switch Orunmila's off"] },
  { id: 'ASN4-3 every event named, defined in hooks.json or not', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: ".filter((ev) => events[ev] !== undefined && !holdsOurs(", to: ".filter((ev) => true && !holdsOurs(",
    fails: ["N4 cli: install --agent factory writes .factory/settings.json's hooks in groups in seconds with Droid's exact write names, keeps the user's settings and hooks, and names the hooks.json events that would switch Orunmila's off"] },
  { id: 'ASN4-4 a switched-off hook said with exit 0', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '  process.exitCode = 1;\n}\n\n/**\n * C1 (agent adapters round', to: '}\n\n/**\n * C1 (agent adapters round',
    fails: ["N4 cli: install --agent factory writes .factory/settings.json's hooks in groups in seconds with Droid's exact write names, keeps the user's settings and hooks, and names the hooks.json events that would switch Orunmila's off"] },
  { id: "ASN4-5 Droid's ApplyPatch not a write", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^(create|applypatch)$/i.test(n)) return 'write';", to: "      if (/^(create)$/i.test(n)) return 'write';",
    fails: ["N4 connector: Droid's Create, Edit and ApplyPatch are writes, Execute a command whose code-less run passed, LS a read and FetchUrl a network call; Stop's claim is the transcript's, unconfirmed; no hook prints"] },
  { id: "ASN4-6 Droid's Execute not a command", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^(execute)$/i.test(n)) return 'command';\n", to: '',
    fails: ["N4 connector: Droid's Create, Edit and ApplyPatch are writes, Execute a command whose code-less run passed, LS a read and FetchUrl a network call; Stop's claim is the transcript's, unconfirmed; no hook prints"] },
  { id: "ASN4-8 Droid's code-less run, which fired PostToolUse, not a pass", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    passSignal: 'hook',\n    events: {\n      prompt: 'UserPromptSubmit',\n      preTool: 'PreToolUse',\n      postTool: 'PostToolUse',\n      stop: 'Stop',\n    },\n    // A matcher of names only", to: "    passSignal: 'code',\n    events: {\n      prompt: 'UserPromptSubmit',\n      preTool: 'PreToolUse',\n      postTool: 'PostToolUse',\n      stop: 'Stop',\n    },\n    // A matcher of names only",
    fails: ["N4 connector: Droid's Create, Edit and ApplyPatch are writes, Execute a command whose code-less run passed, LS a read and FetchUrl a network call; Stop's claim is the transcript's, unconfirmed; no hook prints"] },
  { id: "ASN4-9 Droid's transcript claim taken as confirmed", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    transcriptClaimUnconfirmed: true,\n    installNote: \"Factory's", to: "    installNote: \"Factory's",
    fails: ["N4 connector: Droid's Create, Edit and ApplyPatch are writes, Execute a command whose code-less run passed, LS a read and FetchUrl a network call; Stop's claim is the transcript's, unconfirmed; no hook prints"] },
  { id: "ASN4-10 an ApplyPatch's files read from its patch key only", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "          const cwd = payload && typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();\n          return anyPatchPaths(input && (input.patch || input.input || input.command))", to: "          const cwd = payload && typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();\n          return anyPatchPaths(input && input.patch)",
    fails: ["N4 connector: Droid's Create, Edit and ApplyPatch are writes, Execute a command whose code-less run passed, LS a read and FetchUrl a network call; Stop's claim is the transcript's, unconfirmed; no hook prints"] },
  { id: "ASN4-11 Droid's write matcher without ApplyPatch", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    preToolMatcher: 'Create|Edit|ApplyPatch',\n", to: "    preToolMatcher: 'Create|Edit',\n",
    fails: ["N4 cli: install --agent factory writes .factory/settings.json's hooks in groups in seconds with Droid's exact write names, keeps the user's settings and hooks, and names the hooks.json events that would switch Orunmila's off"] },
  // N5: Devin, and Orunmila's Claude Code hooks stepping aside when Devin runs them.
  { id: "ASN5-1 Devin's hooks in a file it does not read for them", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    config: { dir: '.devin', file: 'config.json' },\n", to: "    config: { dir: '.devin', file: 'hooks.json' },\n",
    fails: ["N5 cli: install --agent devin writes .devin/config.json's hooks in groups in seconds with an anchored write matcher, keeps the user's settings and hooks, --global writes ~/.config/devin/config.json, and names Claude Code's hooks Devin also runs"] },
  { id: "ASN5-2 Devin's --global hooks in the project", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    globalConfig: { dir: '.config/devin', file: 'config.json' },\n", to: '',
    fails: ["N5 cli: install --agent devin writes .devin/config.json's hooks in groups in seconds with an anchored write matcher, keeps the user's settings and hooks, --global writes ~/.config/devin/config.json, and names Claude Code's hooks Devin also runs", "N5 connector: Orunmila's Claude Code hooks, run by Devin (which reads .claude/settings.json), step aside where Devin has Orunmila's own hooks, so a Devin turn is recorded once; elsewhere they record as before"] },
  { id: "ASN5-3 Devin's success false not a failure", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      toolFailed: (p) => Boolean(p && p.tool_response && typeof p.tool_response === 'object' && p.tool_response.success === false),\n", to: '',
    fails: ["N5 connector: Devin's write and edit are writes against their own before, apply_patch's files resolve against DEVIN_PROJECT_DIR; exec's success flag states no code, success false is a failure with its error; no hook prints"] },
  { id: "ASN5-4 Devin's success flag taken for an exit code", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      exitCode: (response) => (typeof response.exit_code === 'number' ? response.exit_code : null),\n      stderr:", to: '      stderr:',
    fails: ["N5 connector: Devin's write and edit are writes against their own before, apply_patch's files resolve against DEVIN_PROJECT_DIR; exec's success flag states no code, success false is a failure with its error; no hook prints"] },
  { id: "ASN5-5 Devin's error text not kept", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      stderr: (response) => (response && response.error ? String(response.error) : ''),\n", to: '',
    fails: ["N5 connector: Devin's write and edit are writes against their own before, apply_patch's files resolve against DEVIN_PROJECT_DIR; exec's success flag states no code, success false is a failure with its error; no hook prints"] },
  { id: "ASN5-6 a Devin patch's files resolved against the hook's folder", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'const cwd = process.env.DEVIN_PROJECT_DIR || process.cwd();', to: 'const cwd = process.cwd();',
    fails: ["N5 connector: Devin's write and edit are writes against their own before, apply_patch's files resolve against DEVIN_PROJECT_DIR; exec's success flag states no code, success false is a failure with its error; no hook prints"] },
  { id: "ASN5-7 Devin's write matcher unanchored", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    preToolMatcher: '^(write|edit|apply_patch|notebook_edit)$',\n", to: "    preToolMatcher: 'write|edit|apply_patch|notebook_edit',\n",
    fails: ["N5 cli: install --agent devin writes .devin/config.json's hooks in groups in seconds with an anchored write matcher, keeps the user's settings and hooks, --global writes ~/.config/devin/config.json, and names Claude Code's hooks Devin also runs"] },
  { id: "ASN5-8 Devin's code-less run taken as a pass", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    passSignal: 'code',\n    // Set in every hook Devin runs", to: "    passSignal: 'hook',\n    // Set in every hook Devin runs",
    fails: ["N5 connector: Devin's write and edit are writes against their own before, apply_patch's files resolve against DEVIN_PROJECT_DIR; exec's success flag states no code, success false is a failure with its error; no hook prints"] },
  { id: "ASN5-9 Claude Code's hooks never step aside", file: 'src/capture/core.js', test: 'test/agents.js',
    from: '  if (stepsAside(adapter)) {', to: '  if (false) {',
    fails: ["N5 connector: Orunmila's Claude Code hooks, run by Devin (which reads .claude/settings.json), step aside where Devin has Orunmila's own hooks, so a Devin turn is recorded once; elsewhere they record as before"] },
  { id: "ASN5-11 a step aside wherever Devin has a hooks file, Orunmila's or not", file: 'src/capture/core.js', test: 'test/agents.js',
    from: '        if (connectorFor(text, other.id)) return true;', to: '        return true;',
    fails: ["N5 connector: Orunmila's Claude Code hooks, run by Devin (which reads .claude/settings.json), step aside where Devin has Orunmila's own hooks, so a Devin turn is recorded once; elsewhere they record as before"] },
  { id: "ASN5-12 Devin's user file not looked at", file: 'src/capture/core.js', test: 'test/agents.js',
    from: '      if (other.globalConfig) files.push(', to: '      if (false) files.push(',
    fails: ["N5 connector: Orunmila's Claude Code hooks, run by Devin (which reads .claude/settings.json), step aside where Devin has Orunmila's own hooks, so a Devin turn is recorded once; elsewhere they record as before"] },
  // N6: Augment's Auggie, and the extra group fields install writes.
  { id: "ASN6-1 Auggie's Stop group not asked for the final text", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    groupExtra: { stop: { metadata: { includeConversationData: true } } },\n", to: '',
    fails: ["N6 cli: install --agent augment writes .augment/settings.json's hooks in groups in milliseconds, PromptSubmit not UserPromptSubmit, an anchored write matcher, and the Stop group's metadata that asks for the final text; keeps the user's settings"] },
  { id: "ASN6-2 install ignores an adapter's extra group fields", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '      if (adapter.groupExtra && adapter.groupExtra[phase]) Object.assign(', to: '      if (false) Object.assign(',
    fails: ["N6 cli: install --agent augment writes .augment/settings.json's hooks in groups in milliseconds, PromptSubmit not UserPromptSubmit, an anchored write matcher, and the Stop group's metadata that asks for the final text; keeps the user's settings"] },
  { id: "ASN6-3 Auggie's timeout in seconds", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    timeout: 30000, // milliseconds (Augment's unit", to: "    timeout: 30, // milliseconds (Augment's unit",
    fails: ["N6 cli: install --agent augment writes .augment/settings.json's hooks in groups in milliseconds, PromptSubmit not UserPromptSubmit, an anchored write matcher, and the Stop group's metadata that asks for the final text; keeps the user's settings"] },
  { id: "ASN6-4 Auggie's prompt hook on an event it does not have", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      prompt: 'PromptSubmit',\n", to: "      prompt: 'UserPromptSubmit',\n",
    fails: ["N6 cli: install --agent augment writes .augment/settings.json's hooks in groups in milliseconds, PromptSubmit not UserPromptSubmit, an anchored write matcher, and the Stop group's metadata that asks for the final text; keeps the user's settings"] },
  { id: "ASN6-5 Auggie's tool_is_error not a failure", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: '      toolFailed: (p) => Boolean(p && p.tool_is_error === true),\n', to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-6 Auggie's tool_error not kept", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "        if (typeof p.tool_error === 'string' && p.tool_error) out.stderr = p.tool_error;\n", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-7 Auggie's relative paths left relative", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "        const abs = (f) => (typeof f === 'string' && f && !path.isAbsolute(f) ? path.resolve(base, f) : f);", to: "        const abs = (f) => f;",
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-8 Auggie's older tool names not writes", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^(save-file|str-replace-editor|remove-files)$/i.test(n)) return 'write';\n", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-9 Auggie's web-search not a network call", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^(web-search)$/i.test(n)) return 'network';", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-10 an Auggie turn ended by an error not said so", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "        if (/error/i.test(cause)) return { fields: { ended_by: 'stop_failure', error: cause } };\n", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-11 Auggie's final text not read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      finalText: (p) => (p && p.conversation && typeof p.conversation.agentTextResponse === 'string' ? p.conversation.agentTextResponse : null),\n", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-12 Auggie's code-less run taken as a pass", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    passSignal: 'code',\n    groupExtra:", to: "    passSignal: 'hook',\n    groupExtra:",
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-13 Auggie's launch-process not a command", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^(launch-process)$/i.test(n)) return 'command';\n", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-14 Auggie's view not a read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^(view)$/i.test(n)) return 'read';\n", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  { id: "ASN6-15 an interrupted Auggie turn not said so", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "        if (/interrupt|cancel/i.test(cause)) return { fields: { ended_by: 'interrupt' } };\n", to: '',
    fails: ["N6 connector: Auggie's conversation is the session, its write, edit and older save-file are writes, bash's tool_is_error is a failure with no code, launch-process a command and view a read, web-fetch and web-search network calls, and Stop's agentTextResponse the claim; an error or interrupted stop cause ends the turn so; no hook prints"] },
  // C1: GitHub Copilot, Grok Build's terminal UI, and hooks stepping aside for Grok Build.
  { id: 'ASC1-1 Copilot entries written in the generic layout', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: "    else if (adapter.layout === 'entries') wrote = installEntries(adapter, root, p);\n", to: '',
    fails: ["C1 cli: install --agent copilot writes .github/hooks/orunmila.json, version 1, one entry per event with the same command for bash and PowerShell, a timeoutSec and an edit matcher; keeps a user's entry; --global writes ~/.copilot/hooks; uninstall takes out only Orunmila's"] },
  { id: "ASC1-2 uninstall misses a Copilot entry's bash command", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: "  return typeof h.bash === 'string' && ourCommand(h.bash);", to: '  return false;',
    fails: ["C1 cli: install --agent copilot writes .github/hooks/orunmila.json, version 1, one entry per event with the same command for bash and PowerShell, a timeoutSec and an edit matcher; keeps a user's entry; --global writes ~/.copilot/hooks; uninstall takes out only Orunmila's"] },
  { id: "ASC1-3 Copilot's file without version 1, which Copilot rejects", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '  settings.version = settings.version || 1;\n  settings.hooks = hooks;\n  fs.writeFileSync(p, JSON.stringify(settings, null, 2));\n  return true;\n}\n\n// Generic agents', to: '  settings.hooks = hooks;\n  fs.writeFileSync(p, JSON.stringify(settings, null, 2));\n  return true;\n}\n\n// Generic agents',
    fails: ["C1 cli: install --agent copilot writes .github/hooks/orunmila.json, version 1, one entry per event with the same command for bash and PowerShell, a timeoutSec and an edit matcher; keeps a user's entry; --global writes ~/.copilot/hooks; uninstall takes out only Orunmila's"] },
  { id: 'ASC1-4 no PowerShell command for Windows', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: "const entry = { type: 'command', bash: command, powershell: command };", to: "const entry = { type: 'command', bash: command };",
    fails: ["C1 cli: install --agent copilot writes .github/hooks/orunmila.json, version 1, one entry per event with the same command for bash and PowerShell, a timeoutSec and an edit matcher; keeps a user's entry; --global writes ~/.copilot/hooks; uninstall takes out only Orunmila's"] },
  { id: "ASC1-5 Copilot's toolArgs as a JSON string not read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: '            const v = JSON.parse(a);\n            return v && typeof v === \'object\' && !Array.isArray(v) ? v : {};', to: '            return {};',
    fails: ["C1 connector: Copilot's camelCase payloads: toolArgs as a JSON string or an object, edit and create are writes, view a read, bash's textResultForLlm its output, postToolUseFailure's error a failure with no code; agentStop's claim unconfirmed; no hook prints"] },
  { id: "ASC1-6 Copilot's textResultForLlm not read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "        if (typeof r.textResultForLlm === 'string') out.output = r.textResultForLlm;\n", to: '',
    fails: ["C1 connector: Copilot's camelCase payloads: toolArgs as a JSON string or an object, edit and create are writes, view a read, bash's textResultForLlm its output, postToolUseFailure's error a failure with no code; agentStop's claim unconfirmed; no hook prints"] },
  { id: "ASC1-7 Copilot's create not a write", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^create$/i.test(n)) return 'write';\n", to: '',
    fails: ["C1 connector: Copilot's camelCase payloads: toolArgs as a JSON string or an object, edit and create are writes, view a read, bash's textResultForLlm its output, postToolUseFailure's error a failure with no code; agentStop's claim unconfirmed; no hook prints"] },
  { id: "ASC1-8 Copilot's view not a read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      if (/^view$/i.test(n)) return 'read';\n", to: '',
    fails: ["C1 connector: Copilot's camelCase payloads: toolArgs as a JSON string or an object, edit and create are writes, view a read, bash's textResultForLlm its output, postToolUseFailure's error a failure with no code; agentStop's claim unconfirmed; no hook prints"] },
  { id: "ASC1-9 Copilot's code-less run taken as a pass", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    passSignal: 'code',\n    events: {\n      prompt: 'userPromptSubmitted',", to: "    passSignal: 'hook',\n    events: {\n      prompt: 'userPromptSubmitted',",
    fails: ["C1 connector: Copilot's camelCase payloads: toolArgs as a JSON string or an object, edit and create are writes, view a read, bash's textResultForLlm its output, postToolUseFailure's error a failure with no code; agentStop's claim unconfirmed; no hook prints"] },
  { id: "ASC1-10 Grok Build's PostToolUseFailure not a failure", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "p.hookEventName === 'PostToolUseFailure' || ", to: '',
    fails: ["C1 grok-build: install writes .grok/hooks/orunmila.json in groups with no tool matcher; camelCase payloads: Edit a write, PostToolUseFailure a failure with its error and no code, toolOutput the output; StopFailure ends the turn so; no hook prints"] },
  { id: "ASC1-11 a Grok Build StopFailure not said", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "      turnEnding: (p) => (p && p.hookEventName === 'StopFailure' ?", to: '      turnEnding: (p) => (false ?',
    fails: ["C1 grok-build: install writes .grok/hooks/orunmila.json in groups with no tool matcher; camelCase payloads: Edit a write, PostToolUseFailure a failure with its error and no code, toolOutput the output; StopFailure ends the turn so; no hook prints"] },
  { id: "ASC1-12 Grok Build's toolOutput not read", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "const out = typeof o === 'string' ? { output: o } :", to: "const out = typeof o === 'string' ? {} :",
    fails: ["C1 grok-build: install writes .grok/hooks/orunmila.json in groups with no tool matcher; camelCase payloads: Edit a write, PostToolUseFailure a failure with its error and no code, toolOutput the output; StopFailure ends the turn so; no hook prints"] },
  { id: "ASC1-13 hooks never step aside for Grok Build", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    senderEnv: 'GROK_WORKSPACE_ROOT',\n", to: '',
    fails: ["C1: Orunmila's Claude Code and Cursor hooks, run by Grok Build's terminal UI (it reads .claude/settings.json and .cursor/hooks.json), step aside where it has Orunmila's own hooks; Grok Build's own record"] },
  // FV: what Fable's checks of N2b and N4-N6 found.
  { id: 'ASFV-1 hooks step aside for an agent that does not run their files', file: 'src/capture/core.js', test: 'test/agents.js',
    from: '      if (!other.senderEnv || !Array.isArray(other.readsHooksOf) || !other.readsHooksOf.includes(adapter.id)) continue;\n', to: '      if (!other.senderEnv) continue;\n',
    fails: ["FV (Fable's check of N5): a hook steps aside only for an agent that runs its files, while that agent's variable names a folder that exists and the hook runs in it; otherwise it records"] },
  { id: "ASFV-2 the named folder not read as a real path", file: 'src/capture/core.js', test: 'test/agents.js',
    from: '        dir = fs.realpathSync.native(named); // a real path', to: '        dir = path.resolve(named); // a real path',
    fails: ["FV (Fable's check of N5): a hook steps aside only for an agent that runs its files, while that agent's variable names a folder that exists and the hook runs in it; otherwise it records"] },
  { id: 'ASFV-3 a hook run elsewhere steps aside', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "      if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue; // the hook runs elsewhere\n", to: '',
    fails: ["FV (Fable's check of N5): a hook steps aside only for an agent that runs its files, while that agent's variable names a folder that exists and the hook runs in it; otherwise it records"] },
  { id: 'ASFV-4 a hook run below the folder records twice', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "      if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) continue;", to: "      if (rel !== '') continue;",
    fails: ["FV (Fable's check of N5): a hook steps aside only for an agent that runs its files, while that agent's variable names a folder that exists and the hook runs in it; otherwise it records"] },
  { id: 'ASFV-5 any second ending skipped, whatever its kind', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "  if (closedBy && closedBy !== 'paired' && closedBy !== endingKind(payload)) {", to: "  if (closedBy && closedBy !== 'paired') {",
    fails: ["FV (Fable's check of N2b): a second Qoder Stop, or a second StopFailure, with nothing between is an ending of its own and recorded; a Stop after a StopFailure that carried no text ends that turn once"] },
  { id: "ASFV-6 the closing ending's kind not kept", file: 'src/capture/turnstate.js', test: 'test/agents.js',
    from: '  if (ending) next.ending = ending;', to: '  if (false) next.ending = ending;',
    fails: ["N2b connector: a Qoder StopFailure closes its turn with its error and final text; with a Stop for the same ending, in either order, the turn ends once"] },
  { id: "ASFV-7 a hooks.json event that runs Orunmila's hook named as shadowing", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: ' && !holdsOurs(events[ev]));\n', to: ');\n',
    fails: ["FV (Fable's check of N4): install names no hooks.json event whose entry already runs Orunmila's hook, so it can end at exit 0; uninstall names Orunmila's hooks left in hooks.json, exits 1 and never writes it"] },
  { id: "ASFV-8 uninstall silent on Orunmila's hooks left in hooks.json", file: 'bin/orunmila.js', test: 'test/agents.js',
    from: "    left += sayLeftIn(adapter, p); // FV: Orunmila's hooks a user copied into Factory's hooks.json\n", to: '',
    fails: ["FV (Fable's check of N4): install names no hooks.json event whose entry already runs Orunmila's hook, so it can end at exit 0; uninstall names Orunmila's hooks left in hooks.json, exits 1 and never writes it"] },
  { id: 'ASFV-9 uninstall says no hook was found while some are left', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '  if (!total && !left) console.log(`No Orunmila hook found in', to: '  if (!total) console.log(`No Orunmila hook found in',
    fails: ["FV (Fable's check of N4): install names no hooks.json event whose entry already runs Orunmila's hook, so it can end at exit 0; uninstall names Orunmila's hooks left in hooks.json, exits 1 and never writes it"] },
  { id: 'ASFV-10 a branch or a loop opens a declaration', file: 'src/reconcile/matcher.js', test: 'test/agents.js',
    from: '/\\{\\s*$/.test(l) && !CONTROL_LINE.test(l) &&', to: '/\\{\\s*$/.test(l) &&',
    fails: ["FV (Fable's check of N2b) D2: a short file that branches, loops or declares nothing is not a stub; a declaration on one line whose body is empty or a stub body is"] },
  { id: 'ASFV-11 a file that declares nothing graded a stub', file: 'src/reconcile/matcher.js', test: 'test/agents.js',
    from: '  return declares;\n}', to: '  return true;\n}',
    fails: ["FV (Fable's check of N2b) D2: a short file that branches, loops or declares nothing is not a stub; a declaration on one line whose body is empty or a stub body is"] },
  { id: 'ASFV-12 a one-line stub declaration missed', file: 'src/reconcile/matcher.js', test: 'test/agents.js',
    from: '    if (isDeclOpener(l) || isPyDeclOpener(l) || isOneLineStubDecl(l)) declares = true;', to: '    if (isDeclOpener(l) || isPyDeclOpener(l)) declares = true;',
    fails: ["FV (Fable's check of N2b) D2: a short file that branches, loops or declares nothing is not a stub; a declaration on one line whose body is empty or a stub body is"] },
  { id: 'ASFV-13 a TODO comment alone not a stub', file: 'src/reconcile/matcher.js', test: 'test/agents.js',
    from: '  if (!code.length) return added.some(', to: '  if (!code.length) return false && added.some(',
    fails: ["FV (Fable's check of N2b) D2: a short file that branches, loops or declares nothing is not a stub; a declaration on one line whose body is empty or a stub body is"] },
  { id: "ASFV-14 an Auggie workspace root that is not a string taken as the base", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "typeof p.workspace_roots[0] === 'string' ? p.workspace_roots[0] : ''", to: "p.workspace_roots[0] ? p.workspace_roots[0] : ''",
    fails: ["FV (Fable's check of N6): an Auggie write with no cwd and a workspace root that is not a string is still recorded, against the hook's own folder"] },
  { id: "ASFV-15 Orunmila's Cursor hooks not stepping aside for Grok Build", file: 'src/capture/agents.js', test: 'test/agents.js',
    from: "    readsHooksOf: ['claude-code', 'cursor'],", to: "    readsHooksOf: ['claude-code'],",
    fails: ["C1: Orunmila's Claude Code and Cursor hooks, run by Grok Build's terminal UI (it reads .claude/settings.json and .cursor/hooks.json), step aside where it has Orunmila's own hooks; Grok Build's own record"] },
  // FV2: what Fable's check of C1 and FV found.
  { id: "ASFV2-1 a relative folder names a project", file: "src/capture/core.js", test: 'test/agents.js',
    from: "      if (!named || !path.isAbsolute(named)) continue;\n", to: "      if (!named) continue;\n",
    fails: ["FV2 (Fable's check of FV): a relative or root folder in DEVIN_PROJECT_DIR names no project: a Claude Code hook anywhere records, with Devin's hooks installed globally"] },
  { id: "ASFV2-2 the root names a project", file: "src/capture/core.js", test: 'test/agents.js',
    from: "      if (path.dirname(dir) === dir) continue;\n", to: "",
    fails: ["FV2 (Fable's check of FV): a relative or root folder in DEVIN_PROJECT_DIR names no project: a Claude Code hook anywhere records, with Devin's hooks installed globally", "OWE2 (LD487, FV2's regressions): DEVIN_PROJECT_DIR spelled as the root ('//', '/.', '/..', a project followed by enough '..') names no project: a Claude Code hook records, with Devin's hooks installed globally"] },
  { id: "ASFV2-3 a paired ending skips the next one too", file: "src/capture/core.js", test: 'test/agents.js',
    from: "  if (closedBy && closedBy !== 'paired' && closedBy !== endingKind(payload)) {", to: "  if (closedBy && closedBy !== endingKind(payload)) {",
    fails: ["FV2 (Fable's check of FV): after a Qoder Stop and the StopFailure that pairs with it, a further StopFailure is an ending of its own, with its error"] },
  { id: "ASFV2-4 the pair not marked complete", file: "src/capture/core.js", test: 'test/agents.js',
    from: "    closeTurn(sessionId, { stop: closedStopKey(sessionId), ending: 'paired' });\n", to: "",
    fails: ["FV2 (Fable's check of FV): after a Qoder Stop and the StopFailure that pairs with it, a further StopFailure is an ending of its own, with its error"] },
  { id: "ASFV2-5 a call passing a callback opens a declaration", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "ASSIGNED_FN.test(l) || DEFAULT_ARROW.test(l));", to: "ASSIGNED_FN.test(l) || DEFAULT_ARROW.test(l) || /=>\\s*\\{\\s*$/.test(l));",
    fails: ["FV2 (Fable's check of FV) D2: a call whose callback is empty is not a declaration; a typed Python one-liner, a stub body with a trailing comment, an empty body holding a comment, and C#'s NotImplementedException are stubs"] },
  { id: "ASFV2-6 a function assigned to a name not a declaration", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: " || SIG_OPENER.test(l) || ASSIGNED_FN.test(l) || DEFAULT_ARROW.test(l));", to: " || SIG_OPENER.test(l) || DEFAULT_ARROW.test(l));",
    fails: ["FV2 (Fable's check of FV) D2: a call whose callback is empty is not a declaration; a typed Python one-liner, a stub body with a trailing comment, an empty body holding a comment, and C#'s NotImplementedException are stubs"] },
  { id: "ASFV2-7 C#'s NotImplementedException not a stub body", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "throw\\s+new\\s+NotImplementedException\\(", to: "throw\\s+new\\s+NotImplementedExceptionX\\(",
    fails: ["FV2 (Fable's check of FV) D2: a call whose callback is empty is not a declaration; a typed Python one-liner, a stub body with a trailing comment, an empty body holding a comment, and C#'s NotImplementedException are stubs"] },
  { id: "ASFV2-8 a typed Python one-liner missed", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "def\\s+[\\w$]+\\s*\\(.*\\)\\s*(?:->", to: "def\\s+[\\w$]+\\s*\\([^:]*\\)\\s*(?:->",
    fails: ["FV2 (Fable's check of FV) D2: a call whose callback is empty is not a declaration; a typed Python one-liner, a stub body with a trailing comment, an empty body holding a comment, and C#'s NotImplementedException are stubs"] },
  { id: "ASFV2-9 a comment at a line's end kept as code", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: ".filter((b) => !isComment(b)).map(strip).filter(", to: ".filter((b) => !isComment(b)).filter(",
    fails: ["FV2 (Fable's check of FV) D2: a call whose callback is empty is not a declaration; a typed Python one-liner, a stub body with a trailing comment, an empty body holding a comment, and C#'s NotImplementedException are stubs"] },
  { id: "ASFV2-10 a Copilot file whose version is not 1 written over", file: "bin/orunmila.js", test: 'test/agents.js',
    from: "  if (read.version !== undefined && read.version !== 1) {", to: "  if (false) {",
    fails: ["FV2 (Fable's check of C1): Copilot's install says the file names this machine's Orunmila folder; a file whose version is not 1 is left as it is, exit 1; disableAllHooks is named, exit 1"] },
  { id: "ASFV2-11 disableAllHooks kept in silence", file: "bin/orunmila.js", test: 'test/agents.js',
    from: "  if (read.disableAllHooks === true) {", to: "  if (false) {",
    fails: ["FV2 (Fable's check of C1): Copilot's install says the file names this machine's Orunmila folder; a file whose version is not 1 is left as it is, exit 1; disableAllHooks is named, exit 1"] },
  { id: "ASFV2-12 Copilot's note silent on the machine's own folder", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "The file names this machine's Orunmila folder, so keep it out of the repository's commits:", to: "It may be committed:",
    fails: ["FV2 (Fable's check of C1): Copilot's install says the file names this machine's Orunmila folder; a file whose version is not 1 is left as it is, exit 1; disableAllHooks is named, exit 1"] },
  // Close-out sweep and the Copilot wording (O, 2026-12-07).
  { id: "ASSW-1 every agent advised the Claude Code gate", file: "bin/orunmila.js", test: 'test/agents.js',
    from: "  } else if (adapter.id !== 'claude-code' && adapter.id !== 'cursor') {", to: "  } else if (false) {",
    fails: ["Close-out sweep (2026-12-07): install for an agent the Closeout Gate does not run for says so, and never advises the Claude Code gate; Junie, which picks up hooks in open sessions, is not told to restart"] },
  { id: "ASSW-2 a hooks reload ignored", file: "bin/orunmila.js", test: 'test/agents.js',
    from: "  if (adapter.reloadsHooks) console.log", to: "  if (false) console.log",
    fails: ["Close-out sweep (2026-12-07): install for an agent the Closeout Gate does not run for says so, and never advises the Claude Code gate; Junie, which picks up hooks in open sessions, is not told to restart"] },
  // OWE1, OWE2 (LD497, LD487): what Fable's final check of the adapters round owed, and FV2's two regressions.
  { id: "OWE1-1 a gate-less agent told \"The The\"", file: "bin/orunmila.js", test: 'test/agents.js',
    from: "console.log(`\\n${LENSES['closeout-gate'].name} runs for claude-code and cursor only;", to: "console.log(`\\nThe ${LENSES['closeout-gate'].name} runs for claude-code and cursor only;",
    fails: ["OWE1 (LD497, Fable's final check): install names the Closeout Gate once, never 'The The', with or without --with-gate"] },
  { id: "OWE1-2 --with-gate told \"The The\"", file: "bin/orunmila.js", test: 'test/agents.js',
    from: "console.log(`\\n${LENSES['closeout-gate'].name} is for claude-code and cursor;", to: "console.log(`\\nThe ${LENSES['closeout-gate'].name} is for claude-code and cursor;",
    fails: ["OWE1 (LD497, Fable's final check): install names the Closeout Gate once, never 'The The', with or without --with-gate"] },
  { id: "OWE1-3 the report says no exit code alone makes a claim unverifiable", file: "src/render/terminal.js", test: 'test/agents.js',
    from: "run with no exit code where only an exit code shows a pass, or by runs the sandbox blocked", to: "run with no exit code, or by runs the sandbox blocked",
    fails: ["OWE1 (LD497, Fable's final check): a run with no exit code makes a claim unverifiable only where only an exit code shows a pass, and every place that defines unverifiable says so"] },
  { id: "OWE1-4 the trail page says it too", file: "src/render/trail-visual.js", test: 'test/agents.js',
    from: "gave no exit code, from an agent where only an exit code shows a pass, or the runs", to: "gave no exit code (some agents report none), or the runs",
    fails: ["OWE1 (LD497, Fable's final check): a run with no exit code makes a claim unverifiable only where only an exit code shows a pass, and every place that defines unverifiable says so"] },
  { id: "OWE2-1 an exported default arrow not a declaration", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "ASSIGNED_FN.test(l) || DEFAULT_ARROW.test(l));", to: "ASSIGNED_FN.test(l));",
    fails: ["OWE2 (LD487, FV2's regressions): D2 finds the stubs the rule before FV2 caught: an exported default arrow, a typed or generic arrow, a typed name, C++ methods defined outside their class; a call passing a callback stays no declaration"] },
  { id: "OWE2-2 a C++ method outside its class not a declaration", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "(?:[\\w$]+::)*~?(?:operator\\s*(?:\\(\\)|[^\\s(]+)|[\\w$]+)\\s*\\([^()]*\\)\\s*(?:->", to: "(?:operator\\s*(?:\\(\\)|[^\\s(]+)|[\\w$]+)\\s*\\([^()]*\\)\\s*(?:->",
    fails: ["OWE2 (LD487, FV2's regressions): D2 finds the stubs the rule before FV2 caught: an exported default arrow, a typed or generic arrow, a typed name, C++ methods defined outside their class; a call passing a callback stays no declaration"] },
  { id: "OWE2-3 a typed name not a declaration", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "[\\w$.]+(?:\\s*:\\s*(?:[^=]|=>)+?)?\\s*=\\s*(?:async", to: "[\\w$.]+\\s*=\\s*(?:async",
    fails: ["OWE2 (LD487, FV2's regressions): D2 finds the stubs the rule before FV2 caught: an exported default arrow, a typed or generic arrow, a typed name, C++ methods defined outside their class; a call passing a callback stays no declaration"] },
  { id: "OWE2-4 type parameters not read", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "|(?:<[^<>()]*>\\s*)?(?:\\((?:[^()]|\\([^()]*\\))*\\)|[\\w$]+)\\s*(?::\\s*[^=]+?)?=>\\s*)\\{", to: "|(?:\\((?:[^()]|\\([^()]*\\))*\\)|[\\w$]+)\\s*(?::\\s*[^=]+?)?=>\\s*)\\{",
    fails: ["OWE2 (LD487, FV2's regressions): D2 finds the stubs the rule before FV2 caught: an exported default arrow, a typed or generic arrow, a typed name, C++ methods defined outside their class; a call passing a callback stays no declaration"] },
  { id: "OWE2-5 a return type not read", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "|(?:<[^<>()]*>\\s*)?(?:\\((?:[^()]|\\([^()]*\\))*\\)|[\\w$]+)\\s*(?::\\s*[^=]+?)?=>\\s*)\\{", to: "|(?:<[^<>()]*>\\s*)?(?:\\((?:[^()]|\\([^()]*\\))*\\)|[\\w$]+)\\s*=>\\s*)\\{",
    fails: ["OWE2 (LD487, FV2's regressions): D2 finds the stubs the rule before FV2 caught: an exported default arrow, a typed or generic arrow, a typed name, C++ methods defined outside their class; a call passing a callback stays no declaration"] },
  { id: "OWE2-6 a call passing a callback after export default a declaration", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "const DEFAULT_ARROW = /^\\s*export\\s+default\\s+(?:async\\s+)?", to: "const DEFAULT_ARROW = /^\\s*export\\s+default\\s+(?:[\\w$.]+\\(.*)?(?:async\\s+)?",
    fails: ["OWE2 (LD487, FV2's regressions): D2 finds the stubs the rule before FV2 caught: an exported default arrow, a typed or generic arrow, a typed name, C++ methods defined outside their class; a call passing a callback stays no declaration"] },
  // FV3 (LD509): what Fable's check of 1.2.0 found in OWE2.
  { id: "FV3-1 a namespaced return type not read", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "(?:[\\w$<>[\\],.?*&:]+\\s+)*", to: "(?:[\\w$<>[\\],.?*&]+\\s+)*",
    fails: ["FV3 (Fable's check of 1.2.0): D2 finds a C++ method with a namespaced return type or an operator name, and an arrow with a function-typed parameter or name; a call passing a callback stays no declaration"] },
  { id: "FV3-2 an operator's name not read", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "~?(?:operator\\s*(?:\\(\\)|[^\\s(]+)|[\\w$]+)", to: "~?(?:[\\w$]+)",
    fails: ["FV3 (Fable's check of 1.2.0): D2 finds a C++ method with a namespaced return type or an operator name, and an arrow with a function-typed parameter or name; a call passing a callback stays no declaration"] },
  { id: "FV3-3 a function-typed parameter not read", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "|(?:<[^<>()]*>\\s*)?(?:\\((?:[^()]|\\([^()]*\\))*\\)|[\\w$]+)\\s*(?::\\s*[^=]+?)?=>\\s*)\\{", to: "|(?:<[^<>()]*>\\s*)?(?:\\([^()]*\\)|[\\w$]+)\\s*(?::\\s*[^=]+?)?=>\\s*)\\{",
    fails: ["FV3 (Fable's check of 1.2.0): D2 finds a C++ method with a namespaced return type or an operator name, and an arrow with a function-typed parameter or name; a call passing a callback stays no declaration"] },
  { id: "FV3-4 a name typed as a function not read", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "(?:\\s*:\\s*(?:[^=]|=>)+?)?\\s*=\\s*", to: "(?:\\s*:\\s*[^=]+?)?\\s*=\\s*",
    fails: ["FV3 (Fable's check of 1.2.0): D2 finds a C++ method with a namespaced return type or an operator name, and an arrow with a function-typed parameter or name; a call passing a callback stays no declaration"] },
  { id: "FV3-5 a default arrow's function-typed parameter not read", file: "src/reconcile/matcher.js", test: 'test/agents.js',
    from: "export\\s+default\\s+(?:async\\s+)?(?:<[^<>()]*>\\s*)?(?:\\((?:[^()]|\\([^()]*\\))*\\)", to: "export\\s+default\\s+(?:async\\s+)?(?:<[^<>()]*>\\s*)?(?:\\([^()]*\\)",
    fails: ["FV3 (Fable's check of 1.2.0): D2 finds a C++ method with a namespaced return type or an operator name, and an arrow with a function-typed parameter or name; a call passing a callback stays no declaration"] },
  { id: "FV3-6 Qwen Code and Qoder read as a change for an upgrader", file: "CHANGELOG.md", test: 'test/agents.js',
    from: "  Qwen Code and Qoder, new in this release, record such a command the same way.", to: "  Qwen Code and Qoder record such a command the same way.",
    fails: ["FV3 (Fable's check of 1.2.0): 1.2.0's upgrading notes call every agent new in this release new wherever they name it, and name CASE16's change to what the joint lists hold"] },
  { id: "FV3-7 CASE16's change to the joint lists not in the upgrading notes", file: "CHANGELOG.md", test: 'test/agents.js',
    from: "`.down` and `.unproven`** (CASE16, below)", to: "`.down` and `.unproven`**",
    fails: ["FV3 (Fable's check of 1.2.0): 1.2.0's upgrading notes call every agent new in this release new wherever they name it, and name CASE16's change to what the joint lists hold"] },
  { id: "FV3-8 the help says --intake sends the recorder too", file: "bin/orunmila.js", test: 'test/agents.js',
    from: "                                                  above; the recorder's 26 are not sent\n", to: "                                                  above\n",
    fails: ["FV3 (Fable's check of 1.2.0): no help, README or guide line says install --intake sends every hook payload; the help says the recorder's 26 are not sent"] },
  // FV3 (LD509): OWE1's README, skill and /tmp lines, which acd4013's message said were planted and the gate never held.
  { id: "OWE1-5 the README's unverifiable row says no exit code alone", file: "README.md", test: 'test/agents.js',
    from: ", from an agent where only an exit code shows a pass, or by runs that Claude Code's sandbox blocked", to: ", or by runs that Claude Code's sandbox blocked",
    fails: ["OWE1 (LD497, Fable's final check): a run with no exit code makes a claim unverifiable only where only an exit code shows a pass, and every place that defines unverifiable says so"] },
  { id: "OWE1-6 the guide's unverifiable row says no exit code alone", file: "docs/GUIDE.md", test: 'test/agents.js',
    from: ", from an agent where only an exit code shows a pass, or by runs that Claude Code's sandbox blocked", to: ", or by runs that Claude Code's sandbox blocked",
    fails: ["OWE1 (LD497, Fable's final check): a run with no exit code makes a claim unverifiable only where only an exit code shows a pass, and every place that defines unverifiable says so"] },
  { id: "OWE1-7 the plugin skill's unverifiable row says no exit code alone", file: "skills/orunmila/SKILL.md", test: 'test/agents.js',
    from: ", from an agent where only an exit code shows a pass, or by runs that Claude Code's sandbox blocked", to: ", or by runs that Claude Code's sandbox blocked",
    fails: ["OWE1 (LD497, Fable's final check): a run with no exit code makes a claim unverifiable only where only an exit code shows a pass, and every place that defines unverifiable says so"] },
  { id: "OWE1-8 SKILL.md's unverifiable line says no exit code alone", file: "SKILL.md", test: 'test/agents.js',
    from: ", from an agent where only an exit code shows a pass, or by runs that Claude Code's sandbox blocked", to: ", or by runs that Claude Code's sandbox blocked",
    fails: ["OWE1 (LD497, Fable's final check): a run with no exit code makes a claim unverifiable only where only an exit code shows a pass, and every place that defines unverifiable says so"] },
  { id: "OWE1-9 the guide asks for a run outside a temp folder", file: "docs/GUIDE.md", test: 'test/agents.js',
    from: "(not under /tmp: Orunmila does not grade", to: "(not under a temp folder such as /tmp: Orunmila does not grade",
    fails: ["OWE1 (LD497): the docs ask for a first real run outside /tmp, the only temp folders Orunmila does not grade, not outside 'a temp folder'"] },
  { id: "OWE1-10 the changelog asks for a run outside a temp folder", file: "CHANGELOG.md", test: 'test/agents.js',
    from: "(not under /tmp: Orunmila does not grade", to: "(not under a temp folder such as /tmp: Orunmila does not grade",
    fails: ["OWE1 (LD497): the docs ask for a first real run outside /tmp, the only temp folders Orunmila does not grade, not outside 'a temp folder'"] },
  { id: "ASSW-3 Junie told to restart", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "    reloadsHooks: true,", to: "    reloadsHooks: false,",
    fails: ["Close-out sweep (2026-12-07): install for an agent the Closeout Gate does not run for says so, and never advises the Claude Code gate; Junie, which picks up hooks in open sessions, is not told to restart"] },
  { id: "ASCO-1 Copilot hook failure guessed again", file: "src/capture/agents.js", test: 'test/agents.js',
    from: "Copilot denies the tool call when a preToolUse command hook crashes or exits non-zero", to: "A preToolUse hook that fails may stop the tool",
    fails: ["FV2 (Fable's check of C1): Copilot's install says the file names this machine's Orunmila folder; a file whose version is not 1 is left as it is, exit 1; disableAllHooks is named, exit 1"] },
  // AS4b: what Fable's check of AS3b found.
  { id: 'AS4b-1 a mid-turn ask compared unredacted', file: 'src/capture/core.js', test: 'test/agents.js',
    from: "const text = redactString(String(adapter.fields.prompt(payload) || '')).text;", to: "const text = String(adapter.fields.prompt(payload) || '');",
    fails: ['AS4b connector: an Antigravity ask holding a secret is recorded once a turn; a failed write whose before-state is unknown shows no change'] },
  { id: 'AS4b-2 a failed write with no before-state shown as the whole file added', file: 'src/capture/core.js', test: 'test/agents.js',
    from: '    if (beforeUnknown && failed) before = after;\n', to: '',
    fails: ['AS4b connector: an Antigravity ask holding a secret is recorded once a turn; a failed write whose before-state is unknown shows no change'] },
  { id: 'AS4b-3 the trail entry drops before_unknown', file: 'src/trail/lineage.js', test: 'test/agents.js',
    from: '    if (e.before_unknown === true) trailEntry.before_unknown = true;\n', to: '',
    fails: ['AS4b trail: a write whose before-state is unknown says so on its trail entry and on the trail page row; the laws say "exit unknown"'] },
  { id: 'AS4b-4 the trail page row drops before_unknown', file: 'src/render/html.js', test: 'test/agents.js',
    from: "  if (t.before_unknown) meta.push(typeof t.diff_volume === 'number' ? 'before unknown: the whole file shown' : 'before unknown');\n", to: '',
    fails: ['AS4b trail: a write whose before-state is unknown says so on its trail entry and on the trail page row; the laws say "exit unknown"'] },
  { id: 'AS4b-5 the laws say "exit null"', file: 'src/laws/evaluate.js', test: 'test/agents.js',
    from: "return typeof code === 'number' ? `exit ${code}` : 'exit unknown';", to: 'return `exit ${code}`;',
    fails: ['AS4b trail: a write whose before-state is unknown says so on its trail entry and on the trail page row; the laws say "exit unknown"'] },
  { id: 'AS4b-6 a Codex failure given an invented exit 1', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: 'the strict proof reads it so (facts.js).\n    exitNeverInvented: true,\n', to: 'the strict proof reads it so (facts.js).\n',
    fails: ['AS4b connector: a Codex call that fails with no code stated is failed, its code unknown, never 1'] },
  { id: 'AS4b-7 the uninstall hint printed after uninstall emptied the file', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '    if (holdsOurs) console.log(', to: '    if (fs.existsSync(p)) console.log(',
    fails: ['AS4b cli: agents, lenses and status name no hooks file for a hookless agent; install names the cn note, and the uninstall hint only while Orunmila hooks remain'] },
  { id: 'AS4b-8 lenses waits on a hooks file a hookless agent never has', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: '    if (st.adapter.hookless) {\n      console.log(`\\n${bold', to: '    if (false) {\n      console.log(`\\n${bold',
    fails: ['AS4b cli: agents, lenses and status name no hooks file for a hookless agent; install names the cn note, and the uninstall hint only while Orunmila hooks remain'] },
  { id: 'AS4b-9 status names a hooks file for a hookless agent', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: 'console.log(ls.adapter.hookless ? `  config: none', to: 'console.log(false ? `  config: none',
    fails: ['AS4b cli: agents, lenses and status name no hooks file for a hookless agent; install names the cn note, and the uninstall hint only while Orunmila hooks remain'] },
  { id: 'AS3b-9 an unknown before-state graded as a new file', file: 'src/reconcile/matcher.js', test: 'test/agents.js',
    from: '  if (e && e.before_unknown === true) return false;\n', to: '',
    fails: ['AS3b matcher: a write whose before-state is unknown is not taken for a new file, so a small diff is not graded a stub'] },
  { id: 'AS3-3 Stop answered continue', file: 'src/capture/agents.js', test: 'test/agents.js',
    from: `stop: '{"decision":"allow"}'`, to: `stop: '{"decision":"continue"}'`,
    fails: ['AS3 connector: Antigravity records its ask once a turn though PreInvocation fires before every model call, answers JSON, and marks its transcript claim unconfirmed'] },
  { id: 'AS3-4 a transcript claim not marked unconfirmed', file: 'src/capture/core.js', test: 'test/agents.js',
    from: '    if (adapter.transcriptClaimUnconfirmed) {', to: '    if (false) {',
    fails: ['AS3 connector: Antigravity records its ask once a turn though PreInvocation fires before every model call, answers JSON, and marks its transcript claim unconfirmed'] },
  { id: 'AS2-2 hooks written without the name Gemini CLI lists', file: 'bin/orunmila.js', test: 'test/agents.js',
    from: 'if (adapter.hookName) hook.name', to: 'if (false) hook.name',
    fails: ['AS2 cli: install --agent gemini-cli writes the group layout with millisecond timeouts and named hooks, replacing an earlier flat install; --global writes ~/.gemini/settings.json'] },
  { id: "HK2-1 a StopFailure's claim is read from the transcript", file: 'src/capture/agents.js', test: 'test/turn-boundaries.js',
    from: "...given(['error', 'error_details']) }, claimFromTranscript: false };", to: "...given(['error', 'error_details']) }, claimFromTranscript: true };",
    fails: ['H2: a StopFailure closes its turn'] },
  // S4a (1.2.0, D-INST, D-VER): which events a Claude Code version has, and how install and status learn the version.
  { id: 'HK4a-1 version parts compared as strings', file: 'src/capture/claude-events.js', test: 'test/claude-events.js',
    from: "const a = v.split('.').map(Number);\n  const b = floor.split('.').map(Number);", to: "const a = v.split('.');\n  const b = floor.split('.');",
    fails: ['S4a: atLeast compares each part as a number'] },
  { id: 'HK4a-2 the environment wins over --claude-version', file: 'src/capture/claude-events.js', test: 'test/claude-events.js',
    from: '  if (given !== undefined && given !== null) {', to: '  if (given !== undefined && given !== null && env.ORUNMILA_CLAUDE_VERSION === undefined) {',
    fails: ["S4a: findClaudeVersion takes the user's --claude-version first"] },
  { id: 'HK4a-3 a claude that never answers is not named as such', file: 'src/capture/claude-events.js', test: 'test/claude-events.js',
    from: "  if (r.error && r.error.code === 'ETIMEDOUT') return", to: '  if (false) return',
    fails: ['S4a (every OS): a claude that fails, prints no version, or never answers'] },
  { id: 'HK4a-4 Interrupt written one version early', file: 'src/capture/claude-events.js', test: 'test/claude-events.js',
    from: "Interrupt: '2.1.335' }", to: "Interrupt: '2.1.334' }",
    fails: ['S4a: the first Claude Code with each event', 'S4a: gatedFor splits'] },
  { id: 'HK4a-5 a stated version with words after it is taken', file: 'src/capture/claude-events.js', test: 'test/claude-events.js',
    from: '  return v && v === String(value).trim() ? { version: v } : null;', to: '  return v ? { version: v } : null;',
    fails: ["S4a: findClaudeVersion takes the user's --claude-version first"] },
  { id: "HK4a-6 the suite reads this machine's claude", file: 'test/helpers.js', test: 'test/claude-events.js',
    from: "if (process.env.ORUNMILA_CLAUDE_VERSION === undefined) process.env.ORUNMILA_CLAUDE_VERSION = 'unknown';", to: '',
    fails: ['S4a: the suite pins ORUNMILA_CLAUDE_VERSION'] },
  // S4b (1.2.0, D-INST, D-SYNC): install writes StopFailure and Interrupt by version, fresh and on an upgrade.
  { id: "HK4b-1 a fresh install ignores the version's events", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: 'const res = installClaudeCode(root, p, { tolerateExisting: wantsGate, gated, recorded });', to: 'const res = installClaudeCode(root, p, { tolerateExisting: wantsGate, recorded });',
    fails: ['S4b: a fresh install for Claude Code 2.1.336', 'S4b: a fresh install for 2.1.100'] },
  { id: 'HK4b-2 an upgrade adds nothing', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    const sync = syncGatedEvents(settings, gated);', to: '    const sync = { added: [], removed: [] };',
    fails: ['S4b: install run again for 2.1.336'] },
  { id: 'HK4b-3 an older version keeps the events it lacks', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '  for (const ev of gated.lacks) {', to: '  for (const ev of []) {',
    fails: ['S4b: install run again for an older Claude Code'] },
  { id: "HK4b-4 the user's own hook on a lacking event is taken out too", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '        const left = e.hooks.filter((h) => !ourHook(h));', to: '        const left = [];',
    fails: ['S4b: install run again for an older Claude Code'] },
  { id: 'HK4b-5 an event already hooked is added again', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    if (list.some((e) => ((e && e.hooks) || []).some(runsStop))) continue;\n', to: '',
    fails: ['S4b: install run again for 2.1.336'] },
  { id: 'HK4b-6 a --claude-version that is not a version is taken', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    if (cv.error) {', to: '    if (false) {',
    fails: ['S4b: --claude-version wins over ORUNMILA_CLAUDE_VERSION'] },
  // S4c (1.2.0, D-STAT): status names the version and Orunmila's hooks against it.
  { id: 'HK4c-1 status says nothing of the Claude Code version', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "if (ls.adapter.id === 'claude-code' && ls.exists) sayClaudeEvents(", to: 'if (false) sayClaudeEvents(',
    fails: ['S4c: status names the Claude Code version', 'S4c: an install made with the version unknown', 'S4c: Orunmila hooking an event'] },
  { id: 'HK4c-2 an event the version lacks is not named', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '  const lacking = ours.filter((ev) => ce.lacksEvent(cv.version, ev));', to: '  const lacking = [];',
    fails: ['S4c: Orunmila hooking an event'] },
  { id: 'HK4c-3 an event the version has and Orunmila does not hook is not named', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    const unwired = ce.gatedFor(cv.version).wire.filter((ev) => !on(ev, r.test));', to: '    const unwired = [];', // S5b: per route
    fails: ['S4c: an install made with the version unknown', 'S5b (status): a file with the intake alone', 'S5b (status): with the Stain Map wired'] },
  { id: "HK4c-4 a user's own hook counts as Orunmila's", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '  const on = (ev, test) => Array.isArray(hooks[ev]) && hooks[ev].some((e) => ((e && e.hooks) || []).some((h) => ourHook(h) && test(h)));', to: '  const on = (ev, test) => Array.isArray(hooks[ev]) && hooks[ev].some((e) => ((e && e.hooks) || []).some((h) => test(h)));', // S5b
    fails: ["S4c: a user's own Interrupt hook"] },
  // S4e (1.2.0): the as-installed proofs CI runs on every OS cover StopFailure and Interrupt.
  { id: 'HK4e-1 the smoke install names no Claude Code version', file: 'scripts/smoke-hooks.js', test: 'test/smoke-hooks.js',
    from: "[cli, 'install', '--claude-version', '2.1.335']", to: "[cli, 'install']",
    fails: ['W1 (LD297)'] },
  { id: 'HK4e-2 the upgrade proof installs again with the version unknown', file: 'scripts/upgrade-proof.js', test: 'test/upgrade-proof.js',
    from: "run('orunmila', ['install', '--claude-version', '2.1.335'])", to: "run('orunmila', ['install'])",
    fails: ['EU2: from an earlier copy to this build'] },
  // S5a (1.2.0, H1, H2, D-S5-CLAIM, D-S5-READ, D-S5-SPEC): the intake reads StopFailure and Interrupt as the capture does.
  { id: 'HK5a-1 a queued Interrupt reads the transcript when written, not when it arrived', file: 'src/opon/intake/router.js', test: 'test/start-thread.js',
    from: "    if (p.hook_event_name === 'Interrupt') return turnTextNow(p); // S5a: the transcript as it was when the payload arrived\n", to: '',
    fails: ["S5a (SN1): a queued Interrupt's claim"] },
  { id: 'HK5a-2 an Interrupt leaves its turn open in the intake', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "if (ev === 'Stop' || ev === 'StopFailure' || ev === 'Interrupt') s.open = false;", to: "if (ev === 'Stop' || ev === 'StopFailure') s.open = false;",
    fails: ['S5a (H1): an Interrupt closes its turn', 'S5a (D-S5-READ)'] },
  { id: 'HK5a-3 a StopFailure leaves its turn open in the intake', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "if (ev === 'Stop' || ev === 'StopFailure' || ev === 'Interrupt') s.open = false;", to: "if (ev === 'Stop' || ev === 'Interrupt') s.open = false;",
    fails: ['S5a (H2): a StopFailure closes its turn'] },
  { id: 'HK5a-4 a transcript over the cap leaves no gap', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '    if (read && (read.tooLarge || read.refused)) {', to: '    if (false) {',
    fails: ['S5a (D-S5-READ)'] },
  { id: "HK5a-5 the transcript read ignores the caller's cap", file: 'src/capture/completeness.js', test: 'test/intake-router.js',
    from: '  const buf = readRegular(file, maxBytes);', to: '  const buf = readRegular(file, MAX_BYTES);',
    fails: ['S5a (D-S5-READ)'] },
  { id: "HK5a-6 the intake takes an Interrupt's claim from the payload", file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: '    if (ending && ending.claimFromTranscript) {', to: '    if (false) {',
    fails: ["S5a (H1): an Interrupt's claim"] },
  { id: "HK5a-7 the intake's transcript claim is not marked unconfirmed", file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: "detail = { text: typeof ctx.turnText === 'string' ? ctx.turnText : '', claim_unconfirmed: true, claim_source: 'transcript' };", to: "detail = { text: typeof ctx.turnText === 'string' ? ctx.turnText : '', claim_source: 'transcript' };",
    fails: ["S5a (H1): an Interrupt's claim"] },
  { id: "HK5a-8 the intake's ended mark names nothing", file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: 'detail: ending ? { ...ending.fields } : {} }', to: 'detail: {} }',
    fails: ['S5a (H2): a StopFailure gives', "S5a (H1): an Interrupt's claim"] },
  { id: 'HK5a-9 events-v0 drops the interrupt', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "      if (e.interrupt && typeof e.interrupt === 'object' && !Array.isArray(e.interrupt)) ending.interrupt = e.interrupt;\n", to: '',
    fails: ['S5a (H1, H2): a turn_end carries'] },
  { id: 'HK5a-10 events-v0 drops claim_source', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "      if (typeof e.claim_source === 'string' && e.claim_source) m.detail.claim_source = e.claim_source; // S5a (H1)\n", to: '',
    fails: ['S5a (H1, H2): a turn_end carries'] },
  { id: "HK5a-11 the text reader takes the whole transcript's last text", file: 'src/capture/transcript.js', test: 'test/transcript.js',
    from: '  return turnTextIn(lastTurnIn(parseLines(text)));', to: "  const l = parseLines(text).map(normalize).filter(Boolean);\n  for (let i = l.length - 1; i >= 0; i--) if (l[i].role === 'assistant') return l[i].text;\n  return l.length ? '' : null;",
    fails: ['S5a: turnAssistantTextOf(text)'] },
  { id: 'HK5a-12 the spec lets a transcript claim go unmarked', file: 'spec/mark.schema.json', test: 'test/spec.js',
    from: '          "then": { "required": ["claim_unconfirmed"] }', to: '          "then": { }',
    fails: ['mark: every bad fixture is rejected'] },
  // S5b (1.2.0, D-S5-INST, D-S5-CH): install --intake sends StopFailure and Interrupt by version; status reads each route.
  { id: 'HK5b-1 install --intake skips the version lookup', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "if (vi !== -1 || (adapter.id === 'claude-code' && !args.includes('--gate-only'))) {", to: "if (vi !== -1 || (adapter.id === 'claude-code' && !args.includes('--intake') && !args.includes('--gate-only'))) {",
    fails: ['S5b: install --intake for 2.1.336', 'S5b: install --intake for 2.1.100', 'S5b: install --intake with the version unknown'] },
  { id: 'HK5b-2 install --intake takes a --claude-version that is not a version', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    if (cv.error) {', to: "    if (cv.error && !args.includes('--intake')) {",
    fails: ['S5b: install --intake with a --claude-version that is not a version'] },
  { id: 'HK5b-3 the sender is not written on the events the version has', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "    for (const ev of gated.wire) mergeClaudeHook(settings, ev, '*', sender);\n", to: '',
    fails: ['S5b: install --intake for 2.1.336', 'S5b: install --intake for 2.1.100', 'S5d: uninstall takes the intake', 'S5b (status): a file with the intake alone'] },
  { id: 'HK5b-4 a run again doubles the sender on StopFailure and Interrupt', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: 'for (const ev of gated.known ? [...INTAKE_EVENTS, ...gated.wire] : INTAKE_EVENTS) {', to: 'for (const ev of INTAKE_EVENTS) {',
    fails: ['S5b: install --intake for 2.1.336'] },
  { id: 'HK5b-5 an unknown version takes the senders out', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: 'for (const ev of gated.known ? [...INTAKE_EVENTS, ...gated.wire] : INTAKE_EVENTS) {', to: 'for (const ev of [...INTAKE_EVENTS, ...GATED]) {',
    fails: ['S5b: install --intake with the version unknown'] },
  { id: 'HK5b-6 an older version keeps the event it lacks', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    const out = syncGatedEvents(settings, { known: gated.known, wire: [], lacks: gated.lacks }).removed;', to: '    const out = [];',
    fails: ['S5b: install --intake for 2.1.100'] },
  { id: "HK5b-7 install --intake writes the Stain Map's stop.js too", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    const out = syncGatedEvents(settings, { known: gated.known, wire: [], lacks: gated.lacks }).removed;', to: '    const out = syncGatedEvents(settings, gated).removed;',
    fails: ['S5b: install --intake for 2.1.336'] },
  { id: 'HK5b-8 the printed sender line names the seven alone', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "    console.log(`  the command sender for ${sent.join(', ')}`);", to: "    console.log(`  the command sender for ${INTAKE_COMMAND_EVENTS.join(', ')}`);",
    fails: ['S5b: install --intake for 2.1.336', 'S5b: install --intake for 2.1.100', 'S5b: install --intake with the version unknown'] },
  { id: 'HK5b-9 with the version unknown, the sender line forgets the kept senders', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '...(gated.known ? gated.wire : GATED.filter(', to: '...(true ? gated.wire : GATED.filter(',
    fails: ['S5b: install --intake with the version unknown'] },
  { id: 'HK5b-10 install --intake names plain install to add the events', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    console.log(`(claude --version prints it): ${cmd} --claude-version X.Y.Z\\n`);', to: "    console.log('(claude --version prints it): orunmila install --claude-version X.Y.Z\\n');",
    fails: ['S5b: install --intake with the version unknown'] },
  { id: 'HK5b-11 install --intake says nothing of what it took out', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    if (out.length) console.log(`  Taken out', to: '    if (false) console.log(`  Taken out',
    fails: ['S5b: install --intake for 2.1.100'] },
  { id: 'HK5b-12 status reads only a file with the Stain Map', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "if (ls.adapter.id === 'claude-code' && ls.exists) sayClaudeEvents(", to: "if (ls.adapter.id === 'claude-code' && ls.exists && ls.stainMap.length) sayClaudeEvents(",
    fails: ['S5b (status): a file with the intake alone', 'S5b (status): the intake alone with the version unknown'] },
  { id: "HK5b-13 status never reads the intake's route", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    { on: Object.keys(hooks).some((ev) => on(ev, intake)), test: intake,', to: '    { on: false, test: intake,',
    fails: ['S5b (status): a file with the intake alone', 'S5b (status): with the Stain Map wired'] },
  { id: 'HK5b-14 status reads the two routes as one', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "  const intake = (h) => h.type === 'http' || hookScript(h) === 'intake-send.js';", to: '  const intake = () => true;',
    fails: ['S5b (status): with the Stain Map wired'] },
  { id: 'HK5b-15 the Closeout Gate alone gets a version line', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '  if (!routes.length) return;\n', to: "  if (!routes.length) routes.push({ cmd: 'orunmila install' });\n",
    fails: ['S5b (status): the intake alone with the version unknown'] },
  { id: 'HK5b-16 status tells install to take PostToolUseFailure out', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '      gatedOut.length ? `${routes[0].cmd} takes ${gatedOut.length === lacking.length', to: '      lacking.length ? `${routes[0].cmd} takes ${lacking.length === lacking.length',
    fails: ['S5b (status, fixes S4c)'] },
  { id: 'HK5b-17 status names plain install for the intake', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '      gatedOut.length ? `${routes[0].cmd} takes', to: '      gatedOut.length ? `orunmila install takes',
    fails: ['S5b (status): a file with the intake alone'] },
  { id: 'HK5b-18 status names plain install to check an intake with no version', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: 'not checked against a version (${routes[0].cmd} --claude-version X.Y.Z)', to: 'not checked against a version (orunmila install --claude-version X.Y.Z)',
    fails: ['S5b (status): the intake alone with the version unknown'] },
  { id: 'HK5b-19 a hook run through the starter is named by the starter', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "  return path.basename(path.basename(words[at]) === 'orunmila-start.js' ? String(words[at + 1] || '') : words[at]);", to: '  return path.basename(words[at]);',
    fails: ['S4c: status names the Claude Code version'] },
  // S5c (1.2.0, H6): the intake's prompt marks record who the payload says sent the prompt, as the capture does.
  { id: "HK5c-1 the intake drops the prompt's source", file: 'src/opon/intake/adapters/claude-code.js', test: 'test/prompts.js',
    from: '    if (source) detail.prompt_source = source;', to: '',
    fails: ["S5c (H6): the intake's prompted mark"] },
  { id: 'HK5c-2 the intake takes the raw source, whatever it is', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/prompts.js',
    from: '    const source = f.promptSource(payload);', to: '    const source = payload.source;',
    fails: ["S5c (H6): the intake's prompted mark"] },
  { id: "HK5c-3 events-v0 drops a user_prompt's source", file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "      if (typeof e.prompt_source === 'string' && e.prompt_source) m.detail.prompt_source = e.prompt_source; // S5c (H6)\n", to: '',
    fails: ["S5c (H6): a user_prompt's prompt_source"] },
  { id: 'HK5c-4 events-v0 carries an empty or non-text source', file: 'src/opon/intake/adapters/events-v0.js', test: 'test/adapter-events-v0.js',
    from: "if (typeof e.prompt_source === 'string' && e.prompt_source) m.detail.prompt_source", to: 'if (e.prompt_source !== undefined) m.detail.prompt_source',
    fails: ["S5c (H6): a user_prompt's prompt_source"] },
  { id: 'HK5c-5 the spec lets any mark name who sent a prompt', file: 'spec/mark.schema.json', test: 'test/spec.js',
    from: '      "then": { "properties": { "says": { "const": "prompted" } } }', to: '      "then": { }',
    fails: ['mark: every bad fixture is rejected'] },
  // S6a (1.2.0, H1, H2): each trail turn names how it ended when not an ordinary stop, from either log.
  { id: 'HK6a-1 the trail never names how a turn ended', file: 'src/trail/index.js', test: 'test/trail-marks.js',
    from: "  const end = hookEvents.find((e) => e.type === TYPES.TURN_END && typeof e.ended_by === 'string' && e.ended_by);", to: '  const end = null;',
    fails: ['S6a (H1, H2): each trail turn'] },
  { id: "HK6a-2 the trail drops an interrupt's who and why", file: 'src/trail/index.js', test: 'test/trail-marks.js',
    from: "  if (end.interrupt && typeof end.interrupt === 'object' && !Array.isArray(end.interrupt)) out.interrupt = end.interrupt;\n", to: '',
    fails: ['S6a (H1, H2): each trail turn'] },
  { id: 'HK6a-3 the trail drops an error', file: 'src/trail/index.js', test: 'test/trail-marks.js',
    from: "  for (const k of ['error', 'error_details']) if (typeof end[k] === 'string' && end[k]) out[k] = end[k];\n", to: '',
    fails: ['S6a (H1, H2): each trail turn'] },
  { id: "HK6a-4 the intake's trail reads a turn's end bare", file: 'src/trail/from-marks.js', test: 'test/trail-marks.js',
    from: "    return { ...e, type: 'turn_end', ...ending };", to: "    return { ...e, type: 'turn_end' };",
    fails: ['S6a (H1, H2): each trail turn'] },
  { id: "HK6a-5 the intake's trail drops an interrupt's who and why", file: 'src/trail/from-marks.js', test: 'test/trail-marks.js',
    from: '    if (isObject(d.interrupt)) ending.interrupt = d.interrupt;\n', to: '',
    fails: ['S6a (H1, H2): each trail turn'] },
  // S6b (1.2.0, H1, H2): the trail page names how a turn ended: the Timeline, the trail section and the claim check.
  { id: 'HK6b-1 the page never names how a turn ended', file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: "  if (!t || typeof t.ended_by !== 'string' || !t.ended_by) return '';", to: "  return '';",
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: "HK6b-2 the page drops an interrupt's who and why", file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: "    return `Ended by an interrupt${named.length ? ` (${named.join(', ')})` : ''}`;", to: "    return 'Ended by an interrupt';",
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: "HK6b-3 the page drops an API error's code", file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: '${t.error ? ` (${t.error})` : \'\'}', to: '',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: "HK6b-4 the page drops an API error's details", file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: '${t.error_details ? `: ${t.error_details}` : \'\'}', to: '',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-5 the page hides an ending it does not know yet', file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: '  return `Ended by ${t.ended_by}`;', to: "  return '';",
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-6 the Timeline is never told how a turn ended', file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: '    if (ended) out.ended = ended;\n', to: '',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-7 every Timeline turn carries an ending, an ordinary stop too', file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: '    if (ended) out.ended = ended;', to: '    out.ended = ended;',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-8 the Timeline column shows no ending', file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: "(t.ended ? '<div class=\"ended\">'+escjs(t.ended)+'</div>' : '')", to: "''",
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-9 the Timeline shows the ending unescaped', file: 'src/render/trail-visual.js', test: 'test/trail-page.js',
    from: "'<div class=\"ended\">'+escjs(t.ended)+'</div>'", to: "'<div class=\"ended\">'+t.ended+'</div>'",
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-10 the trail section shows no ending', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: "    ${ended ? `<p class=\"ended\">${esc(ended)}</p>` : ''}\n", to: '',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-11 the trail section shows the ending unescaped', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: '<p class="ended">${esc(ended)}</p>', to: '<p class="ended">${ended}</p>',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-12 the claim check shows no ending', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: '    ${endingNote(ended)}\n', to: '',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: "HK6b-13 the claim check does not say an interrupted turn's claim came from the transcript", file: 'src/render/html.js', test: 'test/trail-page.js',
    from: "  const from = ended.startsWith('Ended by an interrupt') ?", to: '  const from = false ?',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-14 the claim check is never given its turn\'s ending', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: 'renderTurn(r, endings.get(r.turn_id))', to: 'renderTurn(r)',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: 'HK6b-15 the ending has no style outside the Timeline', file: 'src/render/html.js', test: 'test/trail-page.js',
    from: '  .ended { color:#e6c35c; font-size:0.85rem; margin:6px 0 4px; }\n', to: '',
    fails: ['S6b (H1, H2): the page names how a turn ended'] },
  { id: "HK6b-16 the shared copy keeps an API error's details raw", file: 'src/render/redact.js', test: 'test/redact.js',
    from: '      ...(t.error_details != null && { error_details: R.text(t.error_details) }),\n', to: '',
    fails: ["S6b (H2): an API error's code and details"] },
  { id: "HK6b-17 the shared copy keeps an API error's code raw", file: 'src/render/redact.js', test: 'test/redact.js',
    from: '      ...(t.error != null && { error: R.text(t.error) }),\n', to: '',
    fails: ["S6b (H2): an API error's code and details"] },
  { id: 'HK6b-18 the shared copy gives every turn an error key', file: 'src/render/redact.js', test: 'test/redact.js',
    from: '      ...(t.error != null && { error: R.text(t.error) }),', to: '      error: t.error != null ? R.text(t.error) : t.error,',
    fails: ["S6b (H2): an API error's code and details"] },
  // S6c (1.2.0, H2): the demo shows a turn that ended on an API error, in both logs.
  { id: "HK6c-1 the demo's event log ends every turn with an ordinary stop", file: 'src/demo/seed.js', test: 'test/demo.js',
    from: "  emit(t, { type: TYPES.TURN_END, ended_by: 'stop_failure', error: 'overloaded' });", to: '  emit(t, { type: TYPES.TURN_END });',
    fails: ['S6b (H2): the demo shows a turn that ended on an API error'] },
  { id: "HK6c-2 the demo's intake record drops a turn's ending", file: 'src/demo/seed.js', test: 'test/demo.js',
    from: "says: 'ended', detail: ended }));", to: "says: 'ended', detail: {} }));",
    fails: ['S6b (H2): the demo shows a turn that ended on an API error'] },
  { id: "HK6c-3 the demo's intake record ends turn 2 with an ordinary stop", file: 'src/demo/seed.js', test: 'test/demo.js',
    from: "turn(6000, 'turn-2', () => {}, { ended_by: 'stop_failure', error: 'overloaded' });", to: "turn(6000, 'turn-2', () => {});",
    fails: ['S6b (H2): the demo shows a turn that ended on an API error'] },
  // S6d (1.2.0, H1, H2, H6): a shape-stripped fixture keeps how a turn ended, who sent a prompt and where a claim came from.
  { id: 'HK6d-1 a fixture drops how a turn ended', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: ", 'ended_by', 'claim_source', 'prompt_source', 'from_human', 'hook', 'at_turn', 'sandbox_blocked', 'text_unread', 'background', 'background_end', 'interrupted']);", to: ", 'claim_source', 'prompt_source', 'from_human', 'hook', 'at_turn', 'sandbox_blocked', 'text_unread', 'background', 'background_end', 'interrupted']);",
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: 'HK6d-2 a fixture masks every ending', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "  ended_by: new Set(['interrupt', 'stop_failure']),", to: '  ended_by: new Set([]),',
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: "HK6d-3 a fixture masks where a claim came from", file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "  claim_source: new Set(['transcript']),", to: '  claim_source: new Set([]),',
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: 'HK6d-4 a fixture masks who sent a prompt', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: '  prompt_source: new Set(Object.keys(CLAUDE_PROMPT_SOURCES)),', to: '  prompt_source: new Set([]),',
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: 'HK6d-5 a fixture drops whether a person sent a prompt', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "'prompt_source', 'from_human', 'hook'", to: "'prompt_source', 'hook'",
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: "HK6d-6 a fixture drops an error's field names", file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "'diff', 'error', 'error_details']);", to: "'diff']);",
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: "HK6d-7 a fixture keeps an interrupt's value off its list", file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "typeof iv === 'string' && list.includes(iv) ? keep(iv) : stripValue(iv)", to: 'keep(String(iv))',
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: "HK6d-8 a fixture keeps an interrupt's key off its list", file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "          else r[ph('a', ik)] = iv === null ? iv : stripValue(iv);", to: '          else r[keep(ik)] = iv === null ? iv : stripValue(iv);',
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: "HK6d-9 a fixture strips an interrupt as any object", file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: "      else if (k === 'interrupt' && v && typeof v === 'object' && !Array.isArray(v)) {", to: '      else if (false) {',
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: 'HK6d-10 relevance ignores how a turn ended', file: 'src/opon/fixtures/strip.js', test: 'test/strip.js',
    from: ", m.detail && m.detail.ended_by].join('|'))", to: "].join('|'))",
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  { id: "HK6d-11 the interrupt's reasons lack permission_denied", file: 'src/capture/agents.js', test: 'test/strip.js',
    from: "  reason: Object.freeze(['stop', 'permission_denied', 'rewind', 'other']),", to: "  reason: Object.freeze(['stop', 'rewind', 'other']),",
    fails: ['S6d (H1, H2, H6): a fixture keeps'] },
  // S6e (1.2.0, H1, H2): scripts/measure-laws.js measures only the turns the live gate judges.
  { id: 'HK6e-1 measure-laws judges a turn the gate never judges', file: 'scripts/measure-laws.js', test: 'test/laws.js',
    from: "    if (turnEvents.some((e) => e.type === TYPES.TURN_END && typeof e.ended_by === 'string' && e.ended_by)) {", to: '    if (false) {',
    fails: ['S6e (H1, H2): scripts/measure-laws.js'] },
  { id: 'HK6e-2 measure-laws does not say what it left out', file: 'scripts/measure-laws.js', test: 'test/laws.js',
    from: 'console.log(`${stats.not_gated_turns} turn(s) ended by an interrupt or an API error, which the live gate does not judge: not measured.\\n`);', to: "console.log('');",
    fails: ['S6e (H1, H2): scripts/measure-laws.js'] },
  // WB1 (1.2.1, step 1.1 of the 2026-12-16 plan): a session folder too broad to watch is never walked, snapshotted or
  // rescanned, and replay reads the Sentinel as down where its rows say the watch held nothing.
  { id: 'WB1-1 the home folder is not refused', file: 'src/opon/intake/root-guard.js', test: 'test/watch-budget.js',
    from: "    if (valid(home) && isSame(r, home)) return verdict('home');", to: '    if (false) return null;',
    fails: ['WB1: the folders too broad'] }, // the home folder still holds itself: refused as above_home, so only the unit test tells
  { id: 'WB1-2 the temp folder is not refused', file: 'src/opon/intake/root-guard.js', test: 'test/watch-budget.js',
    from: "  for (const r of spellings) if (temps.some((t) => isSame(r, t))) return verdict('temp');", to: '',
    fails: ['WB1: the folders too broad'] },
  { id: "WB1-3 a folder holding Orunmila's records is not refused", file: 'src/opon/intake/root-guard.js', test: 'test/watch-budget.js',
    from: "    if (valid(orunmilaHome) && (holds(r, orunmilaHome) || holds(orunmilaHome, r))) return verdict('records');", to: '',
    fails: ['WB1: the folders too broad', "WB1: a session whose folder holds Orunmila's own record folder"] },
  { id: 'WB1-4 a refused folder is watched anyway', file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: "    if (!s.refused) join(s.root, s.limit, initial);", to: "    join(s.root, s.limit, initial);",
    fails: ["WB1: a session whose folder is the user's home folder", "WB1: a session whose folder holds Orunmila's own record folder"] },
  { id: 'WB1-5 a refused folder is snapshotted anyway', file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: '    if (o.baseline && !refused && !baselineOver) {', to: '    if (o.baseline && !baselineOver) {',
    fails: ["WB1: a session whose folder is the user's home folder"] },
  { id: 'WB1-6 replay reads a watch that held nothing as a witness that saw nothing', file: 'src/opon/settle/engine.js', test: 'test/watch-budget.js',
    from: "      if (!(g.target && g.target.outside) && inBlind(g)) return { status: 'down' };", to: '',
    fails: ["WB1: a session whose folder is the user's home folder"] },
  { id: 'WB1-7 the refusal is named in no gap', file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: '    nameRefusal(id, s); // WB1\n', to: '',
    fails: ["WB1: a session whose folder is the user's home folder", "WB1: a session whose folder holds Orunmila's own record folder"] },
  // WB2-WB6, #14 (1.2.1, step 1.1 of the 2026-12-16 plan, the watch budget): no walk, store, text or queue without a
  // limit, a limit met is said at once and read by replay as the Sentinel down, and a big file is never read whole.
  { id: 'WB2-1 the folders budget is never met', file: 'src/capture/fs-sentinel/walker.js', test: 'test/watch-budget.js',
    from: "    if (watchers.size >= cap) {\n      over('folders', cap);\n      return false;\n    }", to: '',
    fails: ['WB2: a folder holding more folders', 'WB2: the budget for every folder watched together', 'WB2: a folder made during the session', 'WB2 at the router'] },
  { id: 'WB2-2 the files budget is never met at a walk', file: 'src/capture/fs-sentinel/walker.js', test: 'test/watch-budget.js',
    from: '          if (files.length >= cap) {', to: '          if (false) {',
    fails: ['WB2: a folder holding more files', 'WB6: a folder past the files budget', "WB6 off the intake's thread"] },
  { id: 'WB2-3 the router is never told the watch stopped', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: '    if (onBlind) onBlind(root, kind);', to: '',
    fails: ['WB2: a folder holding more folders', 'WB2: a folder holding more files', 'WB2: the budget for every folder watched together', 'WB2: a folder made during the session', 'WB2 at the router', 'WB2: files made during the session'] },
  { id: 'WB2-4 a watch past its budget keeps its folders watched', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: '    w.walker.close();\n    closeSkips(w);\n    w.store.clear();', to: '    closeSkips(w);\n    w.store.clear();',
    fails: ['WB2: a folder holding more folders', 'WB2: a folder holding more files', 'WB2: a folder made during the session', 'WB2: files made during the session'] },
  { id: 'WB2-5 new files never take the watch past its budget', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: "    if (!prev && next && w.store.size > fileCap(w)) blindRoot(root, w, 'files', fileCap(w));", to: '',
    fails: ['WB2: files made during the session'] },
  { id: 'WB2-6 no budget for every folder watched together', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: 'const capOf = (w, own, all, k) => Math.max(0, Math.min(b[own], b[all] - (totals()[k] - mine(w)[k])));', to: 'const capOf = (w, own) => b[own];',
    fails: ['WB2: the budget for every folder watched together'] },
  { id: 'WB2-7 no row says a stopped watch holds nothing', file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: "      if (watchedRoots(s).some(([r]) => r === root)) engine.receive(rowMark(id, 'tick', { root, watchers: 0, ...summaryOf(root) }), {});", to: '',
    fails: ['WB2 at the router'] },
  { id: 'WB2-8 intake run never passes the budget', file: 'bin/orunmila.js', test: 'test/watch-budget.js',
    from: '      sentinelBudget: sentinelBudgetFrom(process.env), // WB2, WB3: the watch budget, raised by its switches\n', to: '',
    fails: ['WB2 CLI: intake run takes its budget'] },
  { id: 'WB2-9 the folders switch is ignored', file: 'bin/orunmila.js', test: 'test/watch-budget.js',
    from: '  if (folders !== null) Object.assign(out, { folders, intakeFolders: 2 * folders });', to: '',
    fails: ['WB2 CLI: intake run takes its budget'] },
  { id: 'WB2-10 the files switch is ignored', file: 'bin/orunmila.js', test: 'test/watch-budget.js',
    from: '  if (files !== null) Object.assign(out, { files, intakeFiles: 2 * files });', to: '',
    fails: ['WB2 CLI: intake run takes its budget'] },
  { id: 'WB2-11 the text switch is ignored', file: 'bin/orunmila.js', test: 'test/watch-budget.js',
    from: '  if (text !== null) Object.assign(out, { textBytes: text * 1024 * 1024, intakeTextBytes: 2 * text * 1024 * 1024 });', to: '',
    fails: ['WB2 CLI: intake run takes its budget'] },
  { id: 'WB2-12 the launch agent drops the budget switches', file: 'src/opon/intake/launch-agent.js', test: 'test/launch-agent.js',
    from: "  'ORUNMILA_SENTINEL_MAX_FOLDERS', 'ORUNMILA_SENTINEL_MAX_FILES', 'ORUNMILA_SENTINEL_MAX_TEXT_MB', // WB2, WB3\n", to: '',
    fails: ['C4: every ORUNMILA_ variable a real `intake run` reads'] },
  { id: 'WB3-1 the text budget is never full', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: '    if (w.bytes + s.buf.length <= cap) {', to: '    if (true) {',
    fails: ["WB3: past the Sentinel's text budget"] },
  { id: 'WB3-2 a diff lost to the text budget is named in no gap', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: '      unheld = true;\n', to: '',
    fails: ["WB3: past the Sentinel's text budget"] },
  { id: "WB3-3 a file's old text is still counted", file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: '    drop(w, abs);\n    if (next) w.store.set(abs, hold(root, w, next));', to: '    if (next) w.store.set(abs, hold(root, w, next));\n    else drop(w, abs);',
    fails: ["WB3: a file's text, replaced by its new text, is counted once"] },
  { id: 'WB3-4 the text budget is said full for every file past it', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: '    if (!w.textFull) {', to: '    if (true) {',
    fails: ["WB3: past the Sentinel's text budget"] },
  { id: 'WB4-1 the Sentinel reads a big file whole', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: "    if (st.size <= limit) {\n      const buf = regularBytes(abs, limit);\n      if (buf !== null) {", to: "    if (true) {\n      const buf = regularBytes(abs);\n      if (buf !== null) {",
    fails: ['WB4: a file over the diff size limit is fingerprinted in chunks', 'WB4 at the router'] },
  { id: 'WB4-2 a chunk is hashed past its end', file: "src/store/no-wait.js", test: 'test/watch-budget.js',
    from: "      onChunk(buf.subarray(0, n), size);", to: "      onChunk(buf, size);",
    fails: ['WB4: a file over the diff size limit is fingerprinted in chunks'] },
  { id: 'WB4-3 a file read in chunks is left open', file: "src/store/no-wait.js", test: 'test/watch-budget.js',
    from: "  } finally {\n    fs.closeSync(fd);\n  }\n}\n\nconst saysGone", to: "  } finally {\n    void fd;\n  }\n}\n\nconst saysGone",
    fails: ['WB4: a file over the diff size limit is fingerprinted in chunks'] },
  { id: 'WB4-4 a secret file read in chunks loses its keyed fingerprint', file: 'src/opon/intake/redact.js', test: 'test/watch-budget.js',
    from: "    h = crypto.createHmac('sha256', key);\n    prefix = 'hmac-sha256:';", to: "    h = crypto.createHash('sha256');\n    prefix = 'sha256:';",
    fails: ['WB4: a file over the diff size limit is fingerprinted in chunks'] },
  { id: "WB4-5 the hook's read takes a big file whole", file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: "    if (st.size <= limit) {\n      const buf = regularBytes(abs, limit);\n      if (buf !== null) return { exists: true, regular: true, buf,", to: "    if (true) {\n      const buf = regularBytes(abs);\n      if (buf !== null) return { exists: true, regular: true, buf,",
    fails: ['WB4 at the router'] },
  { id: 'WB4-6 a big file the agent wrote is not said too_large', file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: "    if (pre.big || post.big) return { ...f, noDiff: 'too_large' };", to: '',
    fails: ['WB4 at the router'] },
  { id: "WB4-7 the hook's read has no limit", file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: 'item.snap : snap(abs, o.installKey, s.limit));', to: 'item.snap : snap(abs, o.installKey));',
    fails: ['WB4 at the router'] },
  { id: 'WB5-1 the Sentinel has no limit on changes waiting', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: 'const MAX_PENDING = 20000; // WB5', to: 'const MAX_PENDING = Infinity; // WB5',
    fails: ['WB5: the Sentinel limits'] },
  { id: 'WB6-1 the baseline walks on past its limit', file: 'src/opon/net/baseline.js', test: 'test/watch-budget.js',
    from: '      if (entries.length > maxEntries) throw over(); // WB6: one past the budget, never at it', to: '',
    fails: ['WB6: a baseline snapshot is whole or not taken'] },
  { id: 'WB6-2 a baseline one past its limit is taken', file: 'src/opon/net/baseline.js', test: 'test/watch-budget.js',
    from: '  if (entries.length > maxEntries) throw over(); // WB6: the last entry walked', to: '',
    fails: ['WB6: a baseline snapshot is whole or not taken'] },
  { id: 'WB6-3 the worker hands over a store past the budget', file: 'src/opon/intake/start-worker.js', test: 'test/watch-budget.js',
    from: '    if (past) store = null; // WB6: the watch reads for itself, under its budget', to: '',
    fails: ['WB6: the start worker, past the budget'] },
  { id: "WB6-4 the worker's store ignores the text budget", file: 'src/opon/intake/start-worker.js', test: 'test/watch-budget.js',
    from: '          if (store.length > maxFiles || text > maxText) past = true;', to: '          if (store.length > maxFiles) past = true;',
    fails: ['WB6: the start worker, past the budget'] },
  { id: 'WB6-5 the worker does not say which limit it met', file: 'src/opon/intake/start-worker.js', test: 'test/watch-budget.js',
    from: '    baselineOver = e.overBudget; // WB6', to: '    baselineOver = null; // WB6',
    fails: ['WB6: the start worker, past the budget'] },
  { id: 'WB6-6 a baseline past the budget is named in no gap', file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: '    nameBaselineOver(id, s); // WB6\n', to: '',
    fails: ['WB6: a folder past the files budget', "WB6 off the intake's thread"] },
  { id: "WB6-7 the intake's own baseline has no limit", file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: 'envValues: entries.map((e) => e.value), maxEntries: budgetFiles() });', to: 'envValues: entries.map((e) => e.value) });',
    fails: ['WB6: a folder past the files budget'] },
  { id: 'WB6-8 the start worker is given no limit', file: 'src/opon/intake/router.js', test: 'test/watch-budget.js',
    from: 'envValues: f.entries.map((e) => e.value), maxEntries: bud.files, sentinel:', to: 'envValues: f.entries.map((e) => e.value), sentinel:',
    fails: ["WB6 off the intake's thread"] },
  { id: '#14-1 a skipped folder removed and made again is never watched again', file: 'src/opon/intake/sentinel.js', test: 'test/watch-budget.js',
    from: '      if (!anew && st && st.isDirectory() && have.every((x) => !x.ended) && have[0].id === identity(st)) return; // the same folder, still watched', to: '      return; // the same folder, still watched',
    fails: ['#14: a skipped folder removed and made again'] },
  // WB7 (1.2.1, step 1.1): the record's growth budget is a warning in status; retention removes the log guard's copies.
  { id: "WB7-1 retention leaves the log guard's copy", file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: "  if (shadowDir) remove(path.join(shadowDir, sessionFolderName(id))); // WB7: the log guard's copy goes with it", to: '',
    fails: ["WB7: retire removes the log guard's copy", "WB7: orunmila retention removes the guard's copies"] },
  { id: "WB7-2 a cut-short removal leaves the log guard's copy", file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: "    if (shadowDir) remove(path.join(shadowDir, sessionFolderName(id))); // WB7: a cut-short removal's copy too", to: '',
    fails: ["WB7: retire removes the log guard's copy"] },
  { id: 'WB7-3 a session made again under a removed id loses its copy', file: 'src/opon/ledger/retention.js', test: 'test/retention.js',
    from: '    if (fs.existsSync(path.join(sessionsDir, ent.name))) continue; // a session made again under that id: its copy is live', to: '',
    fails: ["WB7: orunmila retention removes the guard's copies"] },
  { id: "WB7-4 a held session's copy is removed", file: 'bin/orunmila.js', test: 'test/retention.js',
    from: "    if (holding.has(id)) {\n      console.log(`Kept the log guard's copy of", to: "    if (false) {\n      console.log(`Kept the log guard's copy of",
    fails: ["WB7: orunmila retention removes the guard's copies"] },
  { id: 'WB7-5 the retention command passes no guard folder', file: 'bin/orunmila.js', test: 'test/retention.js',
    from: '    const r = retire({ sessionsDir, id, logFile, reason: `older than ${keepDays} day(s)`, shadowDir });', to: '    const r = retire({ sessionsDir, id, logFile, reason: `older than ${keepDays} day(s)` });',
    fails: ["WB7: orunmila retention removes the guard's copies"] },
  { id: 'WB7-6 status says nothing of the disk', file: 'bin/orunmila.js', test: 'test/retention.js',
    from: '  sayDiskUse(orunmilaHome()); // WB7\n', to: '',
    fails: ['WB7: orunmila status says'] },
  { id: 'WB7-7 status never warns of the disk', file: 'bin/orunmila.js', test: 'test/retention.js',
    from: '  if (use.total > warnGb * 1e9) {', to: '  if (false) {',
    fails: ['WB7: orunmila status says'] },
  { id: "WB7-8 status counts the guard's copies as other", file: 'bin/orunmila.js', test: 'test/retention.js',
    from: "    if (top === 'intake' && rel.split(path.sep)[1] === 'keep') return 'keep';", to: '',
    fails: ['WB7: orunmila status says'] },
  // NL1 (1.2.1, step 1.2): no silent loss. The sender notes each line it could not hand over; the intake names the notes.
  { id: 'NL1-1 the sender leaves no note of a lost line', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: '      spool(home, payload, why, bytes);\n      if (payload', to: '      void spool;\n      if (payload',
    fails: ['NL1: with no intake running, the sender leaves one note', 'test 85: a listener that never takes the line'] },
  { id: 'NL1-2 the note holds the payload', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: 'call_id: s(p.tool_use_id) };', to: 'call_id: s(p.tool_use_id), payload: p };',
    fails: ['NL1: with no intake running, the sender leaves one note'] },
  { id: 'NL1-3 the spool has no limit', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: '    if (fs.readdirSync(dir).length >= SPOOL_MAX) {', to: '    if (false) {',
    fails: ['NL1: a spool at its limit'] },
  { id: 'NL1-4 a spool is made where Orunmila has no home', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: '    if (!fs.statSync(home).isDirectory()) return;', to: '    fs.mkdirSync(home, { recursive: true });',
    fails: ['test 85: with no intake running the sender returns at once'] },
  { id: 'NL1-5 every lost line is said to be the deadline', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "      why = e && (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') ? 'no_intake' : `error ${(e && e.code) || 'unknown'}`;", to: '',
    fails: ['NL1: with no intake running, the sender leaves one note'] },
  { id: 'NL1-6 a line is taken as handed over at the connect', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "    c.on('connect', () => c.end(line, () => (handed = true)));", to: "    c.on('connect', () => {\n      handed = true;\n      c.end(line);\n    });",
    fails: ['test 85: a listener that never takes the line'] },
  { id: 'NL1-7 the note is open to other users', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "JSON.stringify(note) + '\\n', { flag: 'wx', mode: 0o600 });", to: "JSON.stringify(note) + '\\n', { flag: 'wx', mode: 0o644 });",
    fails: ['NL1: with no intake running, the sender leaves one note'] },
  { id: "NL1-8 a session's notes are named before it is held", file: 'src/opon/intake/spool.js', test: 'test/spool.js',
    from: '    if (id && holding.has(id)) {', to: '    if (id) {',
    fails: ['NL1: a session the intake does not hold keeps its notes'] },
  { id: "NL1-9 an unheld session's notes wait for ever", file: 'src/opon/intake/spool.js', test: 'test/spool.js',
    from: "    } else if (!id || !(now - Date.parse(notes[notes.length - 1].at) <= holdMs)) {", to: "    } else if (!id) {",
    fails: ['NL1: a session the intake does not hold keeps its notes'] },
  { id: 'NL1-10 a note named is kept, so named again', file: 'src/opon/intake/spool.js', test: 'test/spool.js',
    from: '  for (const name of take) fs.rmSync(path.join(dir, name), { force: true });', to: '',
    fails: ["NL1: a held session's notes become one gap", 'NL1: a full spool with no note left is named in the error log, once'] },
  { id: 'NL1-11 a note that cannot be read is skipped in silence', file: 'src/opon/intake/spool.js', test: 'test/spool.js',
    from: '      out.unreadable.push(name); // a note half written, or not one: named in the error log, then removed', to: '',
    fails: ['NL1: a note that cannot be read'] },
  { id: 'NL1-12 a full spool is never named with the notes', file: 'src/opon/intake/spool.js', test: 'test/spool.js',
    from: '    const full = sp.full && !fullSaid;', to: '    const full = false;',
    fails: ['NL1: a full spool is named once'] },
  { id: 'NL1-13 a gap lists every event', file: 'src/opon/intake/spool.js', test: 'test/spool.js',
    from: '    return all.length > LIST_MAX ?', to: '    return false ?',
    fails: ['NL1: a gap names at most 20'] },
  { id: "NL1-14 the intake's spool limit is not the sender's", file: 'src/opon/intake/spool.js', test: 'test/spool.js',
    from: 'const SPOOL_MAX = 1000; // keep in step with intake-send.js', to: 'const SPOOL_MAX = 999;',
    fails: ["NL1: the spool limit is the sender's"] },
  { id: 'NL1-15 a spool gap names every held session', file: 'src/opon/intake/router.js', test: 'test/intake-send.js',
    from: "detail: { lost: String(lost), ...(only === null ? { sessions: named } : {}) }", to: 'detail: { lost: String(lost), sessions: named }',
    fails: ["NL1: a lost payload's note becomes a gap"] },
  { id: "NL1-16 a spool gap goes into every held session's log", file: 'src/opon/intake/router.js', test: 'test/intake-send.js',
    from: '    const to = only === null ? named : named.filter((id) => id === only);', to: '    const to = named;',
    fails: ["NL1: a lost payload's note becomes a gap"] },
  { id: 'NL1-17 the intake never reads the spool at its start', file: 'src/opon/intake/server.js', test: 'test/intake-send.js',
    from: '      readNotes(); // NL1: payloads lost while no intake ran, named in the sessions just resumed', to: '',
    fails: ['NL1: the intake reads the spool when it starts'] },
  { id: 'NL1-18 the intake never reads the spool as it runs', file: 'src/opon/intake/server.js', test: 'test/intake-send.js',
    from: '        if (Date.now() - spoolAt >= spoolMs) readNotes(); // NL1', to: '',
    fails: ["NL1: a lost payload's note becomes a gap"] },
  { id: 'NL1-19 status says nothing of the spool', file: 'bin/orunmila.js', test: 'test/spool.js',
    from: '  if (noted || spooled.full) {', to: '  if (false) {',
    fails: ['NL1: orunmila status names'] },
  { id: "NL1-20 the watcher's stop drops a change in its debounce", file: 'src/capture/fs-sentinel/index.js', test: 'test/watch-standalone.js',
    from: '      try {\n        emit(absPath, { at });\n      } catch (err) {', to: '      try {\n        void absPath;\n      } catch (err) {',
    fails: ['NL1: a change still in its debounce when the watcher stops'] }, // the SIGINT test's settle outlasts the debounce
  { id: "NL1-21 the watcher's debounce ignores its option", file: 'src/capture/fs-sentinel/index.js', test: 'test/watch-standalone.js',
    from: '      }, debounceMs)', to: '      }, DEBOUNCE_MS)',
    fails: ['NL1: a change still in its debounce when the watcher stops'] },
  {"id":"NL2-1 the folder the standalone Sentinel watches, removed whole, never acted on","file":"src/capture/fs-sentinel/index.js","test":"test/watch-standalone.js","from":"    if (id === undefined || id === rootId) return;","to":"    return;","fails":["NL2 ("]},
  {"id":"NL2-2 the check of the folder never runs","file":"src/capture/fs-sentinel/index.js","test":"test/watch-standalone.js","from":"  const checker = setInterval(rootCheck, rootCheckMs);","to":"  const checker = setInterval(() => {}, rootCheckMs);","fails":["NL2 ("]},
  {"id":"NL2-3 a folder made again in its place not watched anew (Linux: its watch ended with the folder)","file":"src/capture/fs-sentinel/index.js","test":"test/watch-standalone.js","platforms":["linux"],"from":"      walker.forget(); // its watches were on the folder removed\n      walker.sweep();","to":"      void 0;","fails":["NL2 ("]},
  {"id":"NL2-4 the standalone Sentinel does not say its folder was removed","file":"src/capture/fs-sentinel/index.js","test":"test/watch-standalone.js","from":"    if (was !== null) log(","to":"    if (false) log(","fails":["NL2 ("]},
  { id: 'NL1-22 a signal stops the watcher with no settle', file: 'bin/orunmila.js', test: 'test/watch-standalone.js',
    from: "function stopOnSignals(stop, say, settleMs = require('../src/capture/fs-sentinel').SETTLE_MS) {", to: 'function stopOnSignals(stop, say, settleMs = 0) {',
    fails: ['NL1: orunmila watch-fs, stopped by SIGINT'] },
  // D12 (1.2.1, step 1.3, LD523): (a) a resumed session re-pins, (b) an unnamed sender is unverified, not foreign,
  // (c) a stop needs the run's token, a command-channel end is held while the pin runs, and the user is told at start.
  { id: 'D12a-1 a pinned session re-pins while its process still runs', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (!(checkSender(pid, m) && pinGone(s.pin))) return foreign', to: 'if (!checkSender(pid, m)) return foreign',
    fails: ['D12 A2, A3', 'test 82: a payload for a pinned session from another process'] },
  { id: 'D12a-2 a resumed session re-pins to a sender that is not the agent', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'if (!(checkSender(pid, m) && pinGone(s.pin)))', to: 'if (!pinGone(s.pin))',
    fails: ['D12 A2, A3'] },
  { id: 'D12a-3 a re-pin does not name the old pin', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: 'sender_pid: pid, ...(was !== null ? { pinned_pid: was } : {}) }', to: 'sender_pid: pid }',
    fails: ['D12 A1'] },
  { id: 'D12a-4 a reopened log takes the first pin, not the last', file: 'src/opon/ledger/session-log.js', test: 'test/session-log.js',
    from: '  for (const r of marks) if (pinOf(r) !== null) pin = pinOf(r);', to: '  for (const r of marks) if (pin === null && pinOf(r) !== null) pin = pinOf(r);',
    fails: ['LD58, D12 A4 (LD523): pin() is the sender_pid of the last HTTP Glove mark'] },
  { id: 'D12a-5 an engine without pinGone is built', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "  if (typeof pinGone !== 'function') throw", to: '  if (false) throw',
    fails: ['D12 (a): an intake built without pinGone throws'] },
  { id: 'D12a-6 a pin running another program is not gone', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: '  return !running(pid) || !isAgent(pid);', to: '  return !running(pid);',
    fails: ['D12 (a), LD523: pinGone'] },
  { id: 'D12b-1 an unnamed sender on a pinned session is foreign again', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "if (s.pin !== null && (unnamed === null || unnamed === 'not_loopback')) return foreign", to: 'if (s.pin !== null) return foreign',
    fails: ['D12 B1, B2'] },
  { id: 'D12b-2 a sender not on loopback is the session\'s own', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "(unnamed === null || unnamed === 'not_loopback')", to: '(unnamed === null)',
    fails: ['D12 B2: on a pinned session, a sender the lookup saw come from elsewhere'] },
  { id: 'D12b-3 an unverified mark does not say why', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: '    if (unnamed !== null && isObject(m.detail)) m.detail = { ...m.detail, sender_lookup: unnamed };', to: '',
    fails: ['D12 B1, B2', 'D12 B3'] },
  { id: "D12b-4 a source's own sender_lookup is kept", file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: "const INTAKE_ONLY = ['sender_pid', 'pinned_pid', 'sender_lookup'];", to: "const INTAKE_ONLY = ['sender_pid', 'pinned_pid'];",
    fails: ['D12 A5'] },
  { id: 'D12b-5 the report counts no unverified row', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: '    unverified.rows++;', to: '',
    fails: ['D12 B6 (LD523)'] },
  { id: 'D12b-6 the report never says a row is unverified', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: '  if (uv && uv.rows) {', to: '  if (false) {',
    fails: ['D12 B6 (LD523)'] },
  { id: 'D12c-1 a stop without the token is taken', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: "      if (refused) {\n        c.end(JSON.stringify({ ok: false, refused }) + '\\n');", to: "      if (false) {\n        c.end(JSON.stringify({ ok: false, refused }) + '\\n');",
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-2 a stop with another token is taken', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: "    if (typeof t !== 'string' || stopToken === null) return false;", to: "    if (typeof t === 'string') return true;",
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-3 a token of another length throws', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: '  return a.length === b.length && crypto.timingSafeEqual(a, b);', to: '  return crypto.timingSafeEqual(a, b);',
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-4 the token is never placed', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: '      placeToken(); // D12 (c): before anything can ask for a stop', to: '',
    fails: ['D12 C1-C5 (LD523)', 'TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'D12c-5 the token outlives the stop', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: '    removeToken(); // D12 (c)\n    releaseLock();', to: '    releaseLock();',
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-6 the token is open to other users', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js', platforms: ['darwin', 'linux'],
    from: "fs.writeFileSync(tmp, stopToken + '\\n', { flag: 'wx', mode: 0o600 });", to: "fs.writeFileSync(tmp, stopToken + '\\n', { flag: 'wx', mode: 0o644 });",
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-7 a refused stop is not written', file: 'src/opon/intake/server.js', test: 'test/intake-stop.js',
    from: "          if (typeof router.refusedStop === 'function') router.refusedStop(refused);", to: '          void router;',
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-8 every refused stop writes a mark', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '    if (r && now - r.at < refuseNs) {', to: '    if (false) {',
    fails: ['D12 C5 at the router'] },
  { id: 'D12c-9 the refusals between marks are not counted', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '...(m ? { reason: `${m} more stop requests', to: '...(false ? { reason: `${m} more stop requests',
    fails: ['D12 C5 at the router'] },
  { id: 'D12c-10 an ended session gets a refused stop', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '      if (s && s.ended) continue;\n      const m = due(id, mono);', to: '      const m = due(id, mono);',
    fails: ['D12 C5 at the router'] },
  { id: 'D12c-11 a refused stop reaches no error-log line', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '    if (more !== null) error(`a stop of the intake was asked', to: '    if (false) error(`a stop of the intake was asked',
    fails: ['D12 C5 at the router'] },
  { id: 'D12c-12 a command-channel end ends a session whose pin runs', file: 'src/opon/intake/engine.js', test: 'test/intake-router.js',
    from: "      if (from.channel === 'command' && s.pin !== null && !pinGone(s.pin)) {", to: '      if (false) {',
    fails: ['D12 C8 at the router (LD523): a SessionEnd from the command sender', 'D12 C8 at the router (LD523): a held end takes effect when'] },
  { id: "D12c-13 a held end survives the session's own prompt", file: 'src/opon/intake/engine.js', test: 'test/intake-router.js',
    from: "    if (r.ok && glove && m.says === 'prompted') s.endHeld = false;", to: '',
    fails: ['D12 C8 at the router (LD523): a held end is dropped'] },
  { id: 'D12c-14 endNow ends a session with no end held', file: 'src/opon/intake/engine.js', test: 'test/intake-engine.js',
    from: '    if (!s || !s.endHeld) return false;', to: '    if (!s) return false;',
    fails: ['D12 C8: an end is not held when'] },
  { id: 'D12c-15 the router ends a held end at once', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "    if (ev === 'SessionEnd' && results.some((r) => r && r.endHeld)) s.endHeld = true;\n    else if (ev === 'SessionEnd') endSession(id, s);", to: "    if (ev === 'SessionEnd') endSession(id, s);",
    fails: ['D12 C8 at the router (LD523): a SessionEnd from the command sender'] },
  { id: 'D12c-16 a held end never takes effect when its pin is gone', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '        if (pin === null || pinGone(pin)) endHeldNow(id, s);', to: '        if (pin === null) endHeldNow(id, s);',
    fails: ['D12 C8 at the router (LD523): a SessionEnd from the command sender'] },
  { id: 'D12c-17 a held end is looked at on every poll', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '        if (!s.endHeld || (s.endCheckAt !== undefined && at - s.endCheckAt < endCheckNs)) continue;', to: '        if (!s.endHeld) continue;',
    fails: ['D12 C8 at the router (LD523): a SessionEnd from the command sender'] },
  { id: 'D12c-18 a held end stays when its pin posts for another session', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '      for (const [other, t] of states) if (other !== id && t.endHeld && engine.pinOf(other) === from.pid) endHeldNow(other, t);', to: '',
    fails: ['D12 C8 at the router (LD523): a held end takes effect when'] },
  { id: 'D12c-19 the sender never tells the user', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "      if (payload !== null && typeof payload === 'object' && payload.hook_event_name === 'SessionStart') downNotice(why, home, refusedHome(process.env.ORUNMILA_HOME_REFUSED));", to: '',
    fails: ['D12 C7 (LD523): with no intake', 'D12 C7 (LD523): a SessionStart a listener never takes'] },
  { id: 'D12c-20 the sender tells the user at every event', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: " && payload.hook_event_name === 'SessionStart') downNotice(why, home,", to: ') downNotice(why, home,',
    fails: ['D12 C7 (LD523): with no intake', 'test 85: with no intake running the sender returns at once'] },
  { id: 'D12c-21 the notice is plain text, read by the agent', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "    fs.writeSync(1, JSON.stringify({ systemMessage: words }) + '\\n');", to: "    fs.writeSync(1, words + '\\n');",
    fails: ['D12 C7 (LD523): with no intake'] },
  { id: 'D12c-22 the notice names its cause by a code', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "  const said = Object.prototype.hasOwnProperty.call(WHY_WORDS, why) ? WHY_WORDS[why] : String(why).replace(/^error /, 'an error: ');", to: '  const said = why;',
    fails: ['D12 C7 (LD523): a SessionStart a listener never takes'] },
  { id: 'D12c-23 intake stop sends no token', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: "JSON.stringify({ op: 'stop', reason: 'orunmila intake stop', ...(token ? { token } : {}) })", to: "JSON.stringify({ op: 'stop', reason: 'orunmila intake stop' })",
    fails: ['TE2 (LD283): a SIGTERM no one asked for', 'D12 C1-C5 (LD523)'] },
  { id: 'D12c-24 intake stop sends SIGTERM unasked', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: '    if (!gone && force) {', to: '    if (!gone) {',
    fails: ['D12 C6 (LD523)', 'D12 C1-C5 (LD523)'] },
  { id: 'D12c-25 intake stop says nothing of a refusal', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: '    if (!gone && answer && answer.ok === false) {', to: '    if (false) {',
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-26 intake stop exits 0 when the intake did not stop', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: "    if (!gone) process.exitCode = 1;\n    return;\n  }\n  if (sub === 'agent'", to: "    return;\n  }\n  if (sub === 'agent'",
    fails: ['D12 C6 (LD523)', 'D12 C1-C5 (LD523)'] },
  { id: 'D12c-27 the report calls a refused stop a stop', file: 'src/babalawo/report/index.js', test: 'test/intake-stop.js',
    from: "      if (stop.detail && (stop.detail.refused === 'no_token' || stop.detail.refused === 'bad_token')) {", to: '      if (false) {',
    fails: ['D12 (LD523): a refused stop is R26'] },
  { id: 'D12c-28 verify calls a refused stop a stop', file: 'src/verify/session.js', test: 'test/intake-stop.js',
    from: "    if (d && d.what === 'intake_stop' && (d.refused === 'no_token' || d.refused === 'bad_token')) {", to: '    if (false) {',
    fails: ['D12 C1-C5 (LD523)'] },
  { id: 'D12c-29 a refused stop ends the kept intake', file: 'src/opon/intake/server.js', test: 'test/intake-keep.js',
    from: "      if (refused) {\n        c.end(JSON.stringify({ ok: false, refused }) + '\\n');", to: "      if (false) {\n        c.end(JSON.stringify({ ok: false, refused }) + '\\n');",
    fails: ['D12 C9 (LD523)'] },
  { id: "D12c-30 status says nothing of Linux's missing keeper", file: 'bin/orunmila.js', test: 'test/retention.js',
    from: "    if ((process.env.ORUNMILA_AGENT_PLATFORM || process.platform) === 'linux') {\n      console.log('Intake keeper", to: "    if (false) {\n      console.log('Intake keeper",
    fails: ['D12 (LD523): on Linux, where the intake has run, orunmila status says'] },
  // LD524 (step 1.3's look at LD412): the format checker a reopen runs over every held record does no work no rule asks for.
  { id: 'LD524-1 every string is split into characters', file: 'src/verify/schema.js', test: 'test/scale.js',
    from: "    if ('minLength' in s || 'maxLength' in s) {", to: '    if (true) {',
    fails: ['LD524: the format checker does no work per value that no rule asks for'] },
  { id: 'LD524-2 a pattern is compiled at every check', file: 'src/verify/schema.js', test: 'test/scale.js',
    from: '  if (!re) {', to: '  if (true) {',
    fails: ['LD524: the format checker does no work per value that no rule asks for'] },
  { id: 'LD524-3 a branch is checked whole', file: 'src/verify/schema.js', test: 'test/scale.js',
    from: '  const ok = (x) => validate(root, x, v, null, null);', to: '  const ok = (x) => validate(root, x, v, null, []).length === 0;',
    fails: ['LD524: the format checker does no work per value that no rule asks for'] },
  { id: 'LD524-4 every path is written', file: 'src/verify/schema.js', test: 'test/scale.js',
    from: '  const step = (k) => (probe ? null : { up: path, key: k });', to: '  const step = (k) => (probe ? null : { up: path, key: k, text: pointer({ up: path, key: k }) });',
    fails: ['LD524: the format checker does no work per value that no rule asks for'] },
  { id: "LD524-5 a yes/no check ignores a nested value's error", file: 'src/verify/schema.js', test: 'test/spec.js',
    from: '    else if (!validate(root, x, value, null, null)) bad = true;', to: '    else validate(root, x, value, null, null);',
    fails: ['the checker: allOf, anyOf, oneOf, not, if/then/else and $ref'] },
  { id: 'LD524-6 a yes/no check goes on past a missing key', file: 'src/verify/schema.js', test: 'test/scale.js',
    from: '    if (bad) return false;\n    const props = s.properties || {};', to: '    const props = s.properties || {};',
    fails: ['LD524: the format checker does no work per value that no rule asks for'] },
  // #13 (step 1.7 of the 2026-12-16 plan): a shell that sets another home, so the hooks never reach its intake, is named.
  { id: '#13-1 Windows compares homes with case', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: "  return platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;", to: '  return x === y;',
    fails: ['#13: on Windows the starter takes a home'] },
  { id: "#13-2 the starter compares by this machine's rule alone", file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: "  if (given !== undefined && given !== '' && !same(given, home, platform)) {", to: "  if (given !== undefined && given !== '' && !same(given, home)) {",
    fails: ['#13: on Windows the starter takes a home'] },
  { id: '#13-3 a planted refused home passes through', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: '  delete out[REFUSED_HOME];', to: '',
    fails: ['#13: a home the starter did not use reaches the script'] },
  { id: '#13-4 the lock off passes a planted refused home', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: "  if (lockVar === '0') return { env: out, refused: [] };", to: "  if (lockVar === '0') return { env, refused: [] };",
    fails: ['#13: a home the starter did not use reaches the script'] },
  { id: '#13-5 the script is not told the refused home', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: '    out[REFUSED_HOME] = JSON.stringify(', to: '    void (',
    fails: ['#13: a home the starter did not use reaches the script'] },
  { id: '#13-6 the refused home loses its file', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: 'value: r.value, file: r.file || null', to: 'value: r.value, file: null',
    fails: ['#13: a home the starter did not use reaches the script'] },
  { id: '#13-7 a control character is shown as is', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: 'ch.charCodeAt(0) < 32 || ', to: '',
    fails: ['#13: with no intake, a SessionStart whose starter did not use another home'] },
  { id: '#13-8 DEL is shown as is', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: ' || ch.charCodeAt(0) === 127', to: '',
    fails: ['#13: with no intake, a SessionStart whose starter did not use another home'] },
  { id: '#13-9 the home is not cut', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: ".join('').slice(0, 200);", to: ".join('');",
    fails: ['#13: with no intake, a SessionStart whose starter did not use another home'] },
  { id: "#13-10 any value is taken as the starter's", file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "  if (!o || typeof o.value !== 'string' || !o.value) return null;", to: '  if (!o) return null;',
    fails: ['#13: with no intake, a SessionStart whose starter did not use another home'] },
  { id: '#13-11 the notice drops the file that set the home', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: "file: typeof o.file === 'string' && o.file ? shown(o.file) : null", to: 'file: null',
    fails: ['#13: with no intake, a SessionStart whose starter did not use another home'] },
  { id: '#13-12 the notice never names a refused home', file: 'src/capture/claude-code/intake-send.js', test: 'test/intake-send.js',
    from: 'downNotice(why, home, refusedHome(process.env.ORUNMILA_HOME_REFUSED))', to: 'downNotice(why, home, null)',
    fails: ['#13: with no intake, a SessionStart whose starter did not use another home'] },
  { id: '#13-13 status exits 0 with the hooks on another home', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '    if (sayHomeMismatch(ls)) process.exitCode = 1;', to: '    sayHomeMismatch(ls);',
    fails: ['#13: status, intake start and intake status name a shell home'] },
  { id: '#13-14 intake start says nothing of another home', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "  if (sub === 'start' || sub === 'status') for (const ls of lensStatesShown()) sayHomeMismatch(ls);", to: "  if (sub === 'status') for (const ls of lensStatesShown()) sayHomeMismatch(ls);",
    fails: ['#13: status, intake start and intake status name a shell home'] },
  { id: '#13-15 intake status says nothing of another home', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "  if (sub === 'start' || sub === 'status') for (const ls of lensStatesShown()) sayHomeMismatch(ls);", to: "  if (sub === 'start') for (const ls of lensStatesShown()) sayHomeMismatch(ls);",
    fails: ['#13: status, intake start and intake status name a shell home'] },
  { id: "#13-16 the shell's own home is named too", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "  const others = hookHomes(settings).filter((h) => !same(h, mine));", to: "  const others = hookHomes(settings);",
    fails: ['#13: status, intake start and intake status name a shell home'] },
  { id: '#13-17 a home is read from any script a hook names', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '        if (at < 0 || path.basename(words[at]) !== STARTER || !path.isAbsolute(words[at])) continue;', to: '        if (at < 0 || !path.isAbsolute(words[at])) continue;',
    fails: ['#13: status, intake start and intake status name a shell home'] },
  { id: '#13-18 a relative starter is read as a home', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '        if (at < 0 || path.basename(words[at]) !== STARTER || !path.isAbsolute(words[at])) continue;', to: '        if (at < 0 || path.basename(words[at]) !== STARTER) continue;',
    fails: ['#13: status, intake start and intake status name a shell home'] },
  { id: '#13-19 a home is named once per hook', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '        if (!homes.includes(home)) homes.push(home);', to: '        homes.push(home);',
    fails: ['#13: status, intake start and intake status name a shell home'] },
  { id: "#13-20 Cursor's hooks are not read for a home", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "      const list = entry && Array.isArray(entry.hooks) ? entry.hooks : entry && typeof entry.command === 'string' ? [{ type: 'command', command: entry.command }] : [];\n      for (const h of list) {\n        if (!h || h.type !== 'command') continue;\n        const { words, at } = scriptOf(h.command);\n        if (at < 0 || path.basename",
    to: "      const list = entry && Array.isArray(entry.hooks) ? entry.hooks : [];\n      for (const h of list) {\n        if (!h || h.type !== 'command') continue;\n        const { words, at } = scriptOf(h.command);\n        if (at < 0 || path.basename",
    fails: ['#13: status, intake start and intake status name a shell home'] },
  // Item 6 of the 4 Dec list (step 1.7 of the 2026-12-16 plan): a folder whose sessions stopped reaching Orunmila is named.
  { id: 'I6-1 status exits 0 with sessions unrecorded', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "    if (ls.adapter.id === 'claude-code' && ls.exists && holdsOurHook(readJson(ls.configPath, {})) && sayFolderRecord(ls, sessions)) process.exitCode = 1;", to: "    if (ls.adapter.id === 'claude-code' && ls.exists && holdsOurHook(readJson(ls.configPath, {}))) sayFolderRecord(ls, sessions);",
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-2 a folder with none of Orunmila's hooks is read too", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: ' && holdsOurHook(readJson(ls.configPath, {})) && sayFolderRecord(', to: ' && sayFolderRecord(',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-3 a header past one read is not read", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '      if (i !== -1) break;\n      at += n;', to: '      break;\n      at += n;',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-4 a root under this folder is not this folder's", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  const under = (root) => fold(real(root)) === fold(here) || fold(real(root)).startsWith(fold(here) + path.sep);', to: '  const under = (root) => fold(real(root)) === fold(here);',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-5 every root is this folder's", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  const under = (root) => fold(real(root)) === fold(here) || fold(real(root)).startsWith(fold(here) + path.sep);', to: '  const under = () => true;',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-6 retention's removals are not read", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "    for (const r of require('../src/opon/ledger/retention').readRetentionLog(path.join(home, 'retention.jsonl')).removed) recorded.add(r.session_id);", to: '    void 0;',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-7 the event log's sessions are not read", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  const recorded = new Set(eventIds);', to: '  const recorded = new Set();',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-8 the session logs' ids are not read", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "    if (typeof h.session_id === 'string') recorded.add(h.session_id);", to: '',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'I6-9 every session file counts, however old', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '    if (m > since) missed.push({ id, m });', to: '    missed.push({ id, m });',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'I6-10 since is the last record here, not the first', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  let since = starts.length ? Math.min(...starts) : null;', to: '  let since = starts.length ? Math.max(...starts) : null;',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'I6-11 a folder never recorded counts every session file', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  if (since === null) since = fs.statSync(ls.configPath).mtimeMs;', to: '  if (since === null) since = 0;',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-12 Claude Code's folder name keeps every character but a separator", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "'projects', here.replace(/[^A-Za-z0-9]/g, '-'));", to: "'projects', here.replace(/[\\\\/]/g, '-'));",
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'I6-13 CLAUDE_CONFIG_DIR is not read', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')", to: "path.join(os.homedir(), '.claude')",
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'I6-14 one unrecorded session reads as none', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  if (!missed.length) return false;', to: '  if (missed.length < 2) return false;',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'I6-15 the oldest unrecorded session is named', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  const newest = missed.sort((a, b) => b.m - a.m)[0];', to: '  const newest = missed.sort((a, b) => a.m - b.m)[0];',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'I6-16 the oldest session here is named the last', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  const last = mine.sort((a, b) => b.m - a.m)[0];', to: '  const last = mine.sort((a, b) => a.m - b.m)[0];',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: "I6-17 no Claude Code folder says nothing", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "    console.log(`  Claude Code's sessions for this folder: none found in ${dir}`);", to: '',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  { id: 'W121-1 a root no longer there is read as given, not through its nearest folder', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '      return up === p ? path.resolve(p) : path.join(real(up), path.basename(p));', to: '      return path.resolve(p);',
    fails: ["item 6: in a folder with Orunmila's hooks"] },
  // Item 2 of the 10 Dec list (step 1.7, LD528): under Claude Code's sandbox the intake's hooks go by the command sender;
  // status names HTTP hooks the sandbox drops; a session that ends with no prompt while the agent replied gets a gap.
  { id: 'I2-1 the managed drop-in folder is not read', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "    names = fs.readdirSync(join(dir, 'managed-settings.d')).filter((n) => n.endsWith('.json')).sort();", to: '    names = [];',
    fails: ["item 2: the settings files in Claude Code's order"] },
  { id: 'I2-2 the drop-ins are read in the order the folder lists them', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "    names = fs.readdirSync(join(dir, 'managed-settings.d')).filter((n) => n.endsWith('.json')).sort();", to: "    names = fs.readdirSync(join(dir, 'managed-settings.d')).filter((n) => n.endsWith('.json')).sort().reverse();",
    fails: ["item 2: the settings files in Claude Code's order"] },
  { id: 'I2-3 a drop-in that is not JSON by name is read', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "    names = fs.readdirSync(join(dir, 'managed-settings.d')).filter((n) => n.endsWith('.json')).sort();", to: "    names = fs.readdirSync(join(dir, 'managed-settings.d')).sort();",
    fails: ["item 2: the settings files in Claude Code's order"] },
  { id: "I2-4 CLAUDE_CONFIG_DIR does not move the user's file", file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "  const user = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');", to: "  const user = path.join(home, '.claude', 'settings.json');",
    fails: ["item 2: the settings files in Claude Code's order"] },
  { id: "I2-5 --global reads the folder's files too", file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: '  if (!global) {', to: '  if (true) {',
    fails: ["item 2: the settings files in Claude Code's order"] },
  { id: 'I2-6 the project file outranks the local one', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "    out.push({ scope: 'local', file: path.join(cwd, '.claude', 'settings.local.json') });\n    out.push({ scope: 'project', file: path.join(cwd, '.claude', 'settings.json') });", to: "    out.push({ scope: 'project', file: path.join(cwd, '.claude', 'settings.json') });\n    out.push({ scope: 'local', file: path.join(cwd, '.claude', 'settings.local.json') });",
    fails: ["item 2: the settings files in Claude Code's order", 'item 2: the sandbox is on as the first file'] },
  { id: 'I2-7 a file that is JSON but no object is readable', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: '      return isObject(v) ? { scope, file, settings: v, unreadable: false } : { scope, file, settings: null, unreadable: true };', to: '      return isObject(v) ? { scope, file, settings: v, unreadable: false } : { scope, file, settings: null, unreadable: false };',
    fails: ['item 2: the sandbox is on as the first file'] },
  { id: 'I2-8 the lowest file setting sandbox.enabled decides', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: '      on = sb.enabled;\n      file = r.file;\n      break;', to: '      on = sb.enabled;\n      file = r.file;',
    fails: ['item 2: the sandbox is on as the first file'] },
  { id: 'I2-9 sandbox.enabled false decides nothing', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "    if (sb && typeof sb.enabled === 'boolean') {", to: '    if (sb && sb.enabled === true) {',
    fails: ['item 2: the sandbox is on as the first file'] },
  { id: "I2-10 the intake's port alone is not its host", file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "  const hosts = new Set(['127.0.0.1', ...(port === undefined ? [] : [`127.0.0.1:${port}`])]);", to: "  const hosts = new Set(['127.0.0.1']);",
    fails: ['item 2: the sandbox is on as the first file'] },
  { id: 'I2-11 an entry with spaces round it is not read', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "    if (allowFile === null && list.some((d) => typeof d === 'string' && hosts.has(d.trim()))) allowFile = r.file;", to: "    if (allowFile === null && list.some((d) => hosts.has(d))) allowFile = r.file;",
    fails: ['item 2: the sandbox is on as the first file'] },
  { id: 'I2-12 native Windows reads as sandboxed', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "  if (on && platform === 'win32') return", to: '  if (false) return',
    fails: ['item 2: the sandbox is on as the first file'] },
  { id: "I2-13 Linux's managed folder misnamed", file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "  linux: '/etc/claude-code',", to: "  linux: '/etc/claude',",
    fails: ["item 2: the settings files in Claude Code's order"] },
  { id: 'I2-14 install --intake writes HTTP hooks under the sandbox', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    const boxOk = !box.on || box.allowsIntake;', to: '    const boxOk = true;',
    fails: ["item 2: under Claude Code's sandbox"] },
  { id: "I2-15 install --intake ignores the intake's host on the sandbox's list", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    const boxOk = !box.on || box.allowsIntake;', to: '    const boxOk = !box.on;',
    fails: ["item 2: under Claude Code's sandbox"] },
  { id: 'I2-16 under the sandbox the four events get no hook at all', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "      else mergeClaudeHook(settings, ev, '*', sender);\n    }", to: '      else void 0;\n    }',
    fails: ["item 2: under Claude Code's sandbox"] },
  { id: 'I2-17 the command sender line leaves out the four events', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '...(byHttp ? [] : INTAKE_HTTP_EVENTS), ', to: '',
    fails: ["item 2: under Claude Code's sandbox"] },
  { id: 'I2-18 install says nothing of the sandbox', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "        boxOk ? null : `Claude Code's sandbox is on here", to: "        null && `Claude Code's sandbox is on here",
    fails: ["item 2: under Claude Code's sandbox"] },
  { id: "I2-19 install does not say the intake's host is let through", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "      if (box.on) console.log(`  Claude Code's sandbox is on here (sandbox.enabled in ${box.file}), and ${box.allowFile} lets", to: "      if (false) console.log(`  Claude Code's sandbox is on here (sandbox.enabled in ${box.file}), and ${box.allowFile} lets",
    fails: ["item 2: under Claude Code's sandbox"] },
  { id: 'I2-20 status exits 0 with the HTTP hooks dropped', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "saySandboxDrop(ls)) {\n      process.exitCode = 1;\n", to: "saySandboxDrop(ls)) {\n",
    fails: ["item 2 (status): the intake's HTTP hooks"] },
  { id: "I2-21 status names hooks the sandbox's list lets through", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '.find((x) => x.box.on && !x.box.allowsIntake);', to: '.find((x) => x.box.on);',
    fails: ["item 2 (status): the intake's HTTP hooks"] },
  { id: "I2-22 status names another port than the hooks'", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '        if (m) ports.add(Number(m[1]));', to: '        if (m) ports.add(0);',
    fails: ["item 2 (status): the intake's HTTP hooks"] },
  { id: 'I2-23 the managed folder for tests is not read', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "managedRoot: process.env.ORUNMILA_CLAUDE_MANAGED_DIR || null", to: 'managedRoot: null',
    fails: ["item 2: under Claude Code's sandbox"] },
  { id: 'I2-24 a prompt is not counted', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "    if (ev === 'UserPromptSubmit') s.prompts++; // step 1.7 (item 2): a prompt reached the intake", to: '',
    fails: ['item 2 at the router'] },
  { id: "I2-25 a reopened session's prompts are not counted", file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "  const prompts = recs.filter((r) => r.says === 'prompted' && ['hook', 'agent_claim'].includes(r.source)).length;", to: '  const prompts = 0;',
    fails: ['item 2 at the router'] },
  { id: 'I2-26 a second end names it again', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '    if (!s.prompts && !s.silenceNamed) nameSilence(id, s);', to: '    if (!s.prompts) nameSilence(id, s);',
    fails: ['item 2 at the router'] },
  { id: 'I2-27 a transcript over the cap says nothing', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "    if (r.transcript === 'too_large') {", to: '    if (false) {',
    fails: ['item 2 at the router'] },
  { id: 'I2-28 a session closed with no reply gets a gap', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '      if (n) lost = `${head}, yet', to: '      lost = `${head}, yet',
    fails: ['item 2 at the router'] },
  { id: 'I2-29 replies before the record began are counted', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '      const n = transcriptReplies(r.text, s.startedAt);', to: '      const n = transcriptReplies(r.text, null);',
    fails: ['item 2 at the router'] },
  { id: 'I2-30 one reply is said as many', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "${n === 1 ? 'reply' : 'replies'} from the agent since this record began", to: 'replies from the agent since this record began',
    fails: ['item 2 at the router'] },
  { id: "I2-31 the transcript is read past the intake's cap", file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: '    const r = readTranscriptText(s.transcriptPath, o.transcriptMaxBytes);\n    let lost = null;', to: '    const r = readTranscriptText(s.transcriptPath);\n    let lost = null;',
    fails: ['item 2 at the router'] },
  { id: "I2-32 a sub-agent's replies are counted", file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: "    if (!r || r.type !== 'assistant' || r.isSidechain === true || typeof r.timestamp !== 'string') continue;\n    if (sinceIso && r.timestamp < sinceIso) continue;\n    seen.add(", to: "    if (!r || r.type !== 'assistant' || typeof r.timestamp !== 'string') continue;\n    if (sinceIso && r.timestamp < sinceIso) continue;\n    seen.add(",
    fails: ["item 2 (step 1.7): the agent's replies"] },
  { id: 'I2-33 a streamed reply is counted per line', file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: "    seen.add(r.message && typeof r.message.id === 'string' && r.message.id ? `m:${r.message.id}`", to: "    seen.add(false ? `m:${r.message.id}`",
    fails: ["item 2 (step 1.7): the agent's replies"] },
  { id: "I2-34 a reply with no message id is counted per line", file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: ": typeof r.uuid === 'string' && r.uuid ? `u:${r.uuid}` : `l:${raw}`);", to: ': `l:${raw}`);',
    fails: ["item 2 (step 1.7): the agent's replies"] },
  { id: 'I2-35 replies before the time are counted', file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: "    if (sinceIso && r.timestamp < sinceIso) continue;\n    seen.add(", to: '    seen.add(',
    fails: ["item 2 (step 1.7): the agent's replies"] },
  { id: 'I2-36 a reply with no time is counted', file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: "    if (!r || r.type !== 'assistant' || r.isSidechain === true || typeof r.timestamp !== 'string') continue;\n    if (sinceIso && r.timestamp < sinceIso) continue;\n    seen.add(", to: "    if (!r || r.type !== 'assistant' || r.isSidechain === true) continue;\n    if (sinceIso && r.timestamp < sinceIso) continue;\n    seen.add(",
    fails: ["item 2 (step 1.7): the agent's replies"] },
  // Step 1.7, slice d (LD529): settings that switch Orunmila's hooks off, and Claude Code's allowedHttpHookUrls.
  { id: 'HO-1 a false read first is passed over', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "r.settings && typeof r.settings[key] === 'boolean');", to: 'r.settings && r.settings[key] === true);',
    fails: ['1.7d: disableAllHooks is as the first file'] },
  { id: 'HO-2 allowManagedHooksOnly counts in any file', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "first('allowManagedHooksOnly', (s) => s === 'managed');", to: "first('allowManagedHooksOnly', () => true);",
    fails: ['1.7d: disableAllHooks is as the first file'] },
  { id: 'HO-3 disableAllHooks false switches hooks off', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: 'disabledBy: d && d.settings.disableAllHooks ? d.file : null', to: 'disabledBy: d ? d.file : null',
    fails: ['1.7d: disableAllHooks is as the first file'] },
  { id: 'HO-4 allowManagedHooksOnly false switches hooks off', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: 'managedOnlyBy: m && m.settings.allowManagedHooksOnly ? m.file : null', to: 'managedOnlyBy: m ? m.file : null',
    fails: ['1.7d: disableAllHooks is as the first file'] },
  { id: 'HO-5 no list reads as an empty one', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: '  if (!set.length) return null;\n', to: '',
    fails: ['1.7d: allowedHttpHookUrls'] },
  { id: 'HO-6 a pattern that is not a string is kept', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "r.settings.allowedHttpHookUrls.filter((p) => typeof p === 'string')", to: 'r.settings.allowedHttpHookUrls',
    fails: ['1.7d: allowedHttpHookUrls'] },
  { id: "HO-7 a '*' must match a character", file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: ".join('.*')}$`).test(u)", to: ".join('.+')}$`).test(u)",
    fails: ['1.7d: allowedHttpHookUrls'] },
  { id: 'HO-8 a pattern matches a prefix', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: ".join('.*')}$`).test(u)", to: ".join('.*')}`).test(u)",
    fails: ['1.7d: allowedHttpHookUrls'] },
  { id: "HO-9 a pattern's dots match any character", file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: ".map((x) => x.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&'))", to: '',
    fails: ['1.7d: allowedHttpHookUrls'] },
  { id: 'HO-10 the path compares without case', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: 's.slice(0, end).toLowerCase() + s.slice(end)', to: 's.toLowerCase()',
    fails: ['1.7d: allowedHttpHookUrls'] },
  { id: 'HO-11 the scheme compares with case', file: 'src/capture/claude-code/settings-scopes.js', test: 'test/settings-scopes.js',
    from: "new RegExp(`^${fold(p).split('*')", to: "new RegExp(`^${p.split('*')",
    fails: ['1.7d: allowedHttpHookUrls'] },
  { id: 'HO-12 status exits 0 with the hooks off', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "      if (off.length) process.exitCode = 1;\n      hooksOff", to: "      hooksOff",
    fails: ['1.7d (status): disableAllHooks'] },
  { id: 'HO-13 a managed disableAllHooks is advised away', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    out.push(managed\n', to: '    out.push(false\n',
    fails: ['1.7d (status): disableAllHooks'] },
  { id: "HO-14 status reads no Codex requirements", file: 'bin/orunmila.js', test: 'test/codex-requirements.js',
    from: "    if (ls.adapter.id === 'codex' && ls.exists && ls.stainMap.length && sayCodexHooksOff(ls.configPath)) {\n      process.exitCode = 1;\n      hooksOff = true;\n    }\n", to: "",
    fails: ['1.7d (install, status)'] },
  { id: 'HO-15 allow_managed_hooks_only is never said', file: 'bin/orunmila.js', test: 'test/codex-requirements.js',
    from: '  if (!req.on) return false;', to: '  return false;',
    fails: ['1.7d (install, status)'] },
  { id: 'HO-16 status reads no allowedHttpHookUrls', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "    if (ls.adapter.id === 'claude-code' && ls.exists && sayHttpUrlDrop(ls)) {\n      process.exitCode = 1;\n      intakeDropped = true;\n    }\n", to: "",
    fails: ["1.7d (status): the intake's HTTP hooks whose URL"] },
  { id: 'HO-17 status names a URL the list lets through', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '.find((u) => !sc.urlAllowed(u, urls.patterns));', to: '.find(() => true);',
    fails: ["1.7d (status): the intake's HTTP hooks whose URL"] },
  { id: 'HO-18 install --intake ignores allowedHttpHookUrls', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '    const byHttp = boxOk && urlOk;', to: '    const byHttp = boxOk;',
    fails: ['1.7d: install --intake where allowedHttpHookUrls'] },
  { id: "HO-19 install --intake does not say the list's reason", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '        urlOk ? null : `allowedHttpHookUrls (in', to: '        null && `allowedHttpHookUrls (in',
    fails: ['1.7d: install --intake where allowedHttpHookUrls'] },
  { id: 'HO-20 the sender is said to run outside a sandbox that is off', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "the command sender${boxOk ? '' : ', which runs outside the sandbox'}.", to: 'the command sender, which runs outside the sandbox.',
    fails: ['1.7d: install --intake where allowedHttpHookUrls'] },
  { id: 'HO-21 the list is called the sandbox', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "Orunmila never changes your ${urlOk ? 'sandbox' : 'settings'}.", to: 'Orunmila never changes your sandbox.',
    fails: ['1.7d: install --intake where allowedHttpHookUrls'] },
  { id: 'HO-22 a list that lets the intake through is not said', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '      if (urls) console.log(`  allowedHttpHookUrls (in', to: '      if (false) console.log(`  allowedHttpHookUrls (in',
    fails: ['1.7d: install --intake where allowedHttpHookUrls'] },
  { id: 'HO-23 install --intake does not say the hooks are off', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "Add it with: orunmila install --gate-only');\n    for (const line of claudeHooksOff(p)) console.log(line);", to: "Add it with: orunmila install --gate-only');\n",
    fails: ['1.7d: install (plain, run again, and --intake)'] },
  { id: 'HO-24 install run again does not say the hooks are off', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: '${did}`);\n    for (const line of claudeHooksOff(p)) console.log(line);', to: '${did}`);\n',
    fails: ['1.7d: install (plain, run again, and --intake)'] },
  { id: 'HO-25 a plain install does not say the hooks are off', file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "  if (adapter.id === 'claude-code') for (const line of claudeHooksOff(p)) console.log(line);\n", to: '',
    fails: ['1.7d: install (plain, run again, and --intake)'] },
  { id: 'HO-26 a Codex install does not say its hooks are off', file: 'bin/orunmila.js', test: 'test/codex-requirements.js',
    from: "  if (adapter.id === 'codex') sayCodexHooksOff(p);\n", to: '',
    fails: ['1.7d (install, status)'] },
  { id: "HO-27 a file of the user's own hooks is named", file: 'bin/orunmila.js', test: 'test/install-events.js',
    from: "    if (ls.adapter.id === 'claude-code' && ls.exists && holdsOurHook(readJson(ls.configPath, {}))) {\n      const off", to: "    if (ls.adapter.id === 'claude-code' && ls.exists) {\n      const off",
    fails: ['1.7d (status): disableAllHooks'] },
  { id: 'HO-28 the requirements file for tests is not read', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: '  if (env.ORUNMILA_CODEX_REQUIREMENTS) return env.ORUNMILA_CODEX_REQUIREMENTS;\n', to: '',
    fails: ['1.7d: where Codex reads its requirements'] },
  { id: "HO-29 Windows' ProgramData is not read", file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "env.ProgramData || env.PROGRAMDATA || 'C:\\\\ProgramData'", to: "'C:\\\\ProgramData'",
    fails: ['1.7d: where Codex reads its requirements'] },
  { id: 'HO-30 a table does not end the top level', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "    if (t[0] === '[') break;", to: "    if (t[0] === '[') continue;",
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-31 a comment stays in a value', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "    if (c === '#') return i;\n", to: '',
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-32 a string over several lines is not passed over', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: '      st.multi = s.slice(i, i + 3);\n', to: '',
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-33 an array over several lines is not passed over', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: '    if (st.multi || st.depth > 0) {', to: '    if (st.multi) {',
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-34 a quoted key keeps its quotes', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "    const key = /^\"(.*)\"$|^'(.*)'$/.test(raw) ? raw.slice(1, -1) : raw;", to: '    const key = raw;',
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-35 an escaped quote ends a string', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "      while (j < s.length && s[j] !== c) j += c === '\"' && s[j] === '\\\\' ? 2 : 1;", to: '      while (j < s.length && s[j] !== c) j += 1;',
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-36 an = in a quoted key ends it', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "    if (c === '\"' || c === \"'\") q = c;\n    else if (c === '=') return i;", to: "    if (c === '=') return i;",
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-37 a key twice keeps the last', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: " && !Object.prototype.hasOwnProperty.call(out, key)) out[key]", to: ') out[key]',
    fails: ['1.7d: the top-level keys of a TOML file'] },
  { id: 'HO-38 a file not there is unreadable', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "unreadable: e.code !== 'ENOENT'", to: 'unreadable: true',
    fails: ['1.7d: allow_managed_hooks_only is on only'] },
  { id: 'HO-39 any value turns it on', file: 'src/capture/codex/requirements.js', test: 'test/codex-requirements.js',
    from: "topLevel(text).allow_managed_hooks_only === 'true'", to: 'topLevel(text).allow_managed_hooks_only !== undefined',
    fails: ['1.7d: allow_managed_hooks_only is on only'] },
  { id: 'HO-40 an unreadable requirements file is not named', file: 'bin/orunmila.js', test: 'test/codex-requirements.js',
    from: '  if (req.unreadable) console.log(', to: '  if (false) console.log(',
    fails: ['1.7d (install, status)'] },
  // Step 1.10 (1.2.2): the 1.2.0 grid sweep's notes 4, 6 and 9 (research/protocol-plan-2026-12-16/phase0-8-notes-shipped.md).
  { id: 'LG-1 prune names a fixed home', file: 'bin/orunmila.js', test: 'test/lags-1-10.js',
    from: 'prune trims the old event log (${eventlog.logPath()}).', to: 'prune trims the old event log (~/.orunmila/events.jsonl).',
    fails: ['LG9 (note 9)'] },
  // B-1 (1.2.2's final review): since G3's edge check, LG-2 gives the same edges, so LG6 let it live (2a1d562, unseen:
  // no full gate ran); what it changes is the time a long turn takes, which LG6e holds.
  { id: 'LG-2 a file read again unchanged is a source again', file: 'src/trail/lineage.js', test: 'test/lags-1-10.js',
    from: 'if (SOURCE_TYPES.has(e.type) && !sourceSeen.has(sourceKey)) {', to: 'if (SOURCE_TYPES.has(e.type)) {',
    fails: ['LG6e (1.2.2 final review, B-1)'] },
  { id: 'LG-3 a file read again after it changed is no source', file: 'src/trail/lineage.js', test: 'test/lags-1-10.js',
    from: 'const sourceKey = seenKey(key, e.type, e.hash || null);', to: 'const sourceKey = seenKey(key, e.type);',
    fails: ['LG6b (note 6)'] },
  { id: 'LG-4 the marks trail names the folded key', file: 'src/trail/from-marks.js', test: 'test/lags-1-10.js',
    from: "const t = typeof t0.path === 'string' && spelled.has(t0.path) ? { ...t0, path: spelled.get(t0.path) } : t0;", to: 'const t = t0;',
    fails: ['LG4 (note 4, CASE16)'] },
  { id: "LG-5 the agent's spelling wins over the disk's", file: 'src/trail/from-marks.js', test: 'test/lags-1-10.js',
    from: 'for (const [k, v] of disk) glove.set(k, v);', to: 'for (const [k, v] of disk) if (!glove.has(k)) glove.set(k, v);',
    fails: ['LG4 (note 4, CASE16)'] },
  { id: "LG-6 the Sentinel's scope is read on the spelling", file: 'src/trail/from-marks.js', test: 'test/lags-1-10.js',
    from: 'readAt(keyOf.get(p) || p, mono)', to: 'readAt(p, mono)',
    fails: ['LG4b (note 4)'] },
  { id: 'LG-7 orunmila dashboard starts nothing', file: 'bin/orunmila.js', test: 'test/lags-1-10.js',
    from: "  require('./dashboard.js');\n", to: '',
    fails: ['LG14 (note 14)'] },
  { id: 'LG-8 the dashboard has no command', file: 'bin/orunmila.js', test: 'test/lags-1-10.js',
    from: '  dashboard: cmdDashboard, // step 1.10 (note 14)\n', to: '',
    fails: ['LG14 (note 14)'] },
  // Step 1.8 (1.2.2; T34): install --dry-run writes nothing, and install refuses a flag it does not know.
  { id: 'DRY-1 a dry run writes for real', file: 'src/runtime/dry-run.js', test: 'test/install-dry-run.js',
    from: '      fs[k] = held[k];', to: '      fs[k] = real[k];',
    fails: ['DR1: install --dry-run writes nothing', 'DR6: a write the dry run does not plan for'] },
  { id: 'DRY-2 a second write does not read the first', file: 'src/runtime/dry-run.js', test: 'test/install-dry-run.js',
    from: '    if (files.has(p)) return Buffer.from(files.get(p));\n', to: '',
    fails: ['DR4: two writes in one run'] },
  { id: 'DRY-3 a write no one planned for is made', file: 'src/runtime/dry-run.js', test: 'test/install-dry-run.js',
    from: '      fs[k] = refuse(`fs.${k}`);', to: '      continue;',
    fails: ['DR6: a write the dry run does not plan for'] },
  { id: 'DRY-4 the file system is not put back', file: 'src/runtime/dry-run.js', test: 'test/install-dry-run.js',
    from: '    for (const k of Object.keys(real)) fs[k] = real[k];\n', to: '',
    fails: ['DR6: a write the dry run does not plan for'] },
  { id: "DRY-5 a dry run's exit code is lost", file: 'src/runtime/dry-run.js', test: 'test/install-dry-run.js',
    from: '    if (e instanceof Exit) out.exitCode = Number(e.message) || 0;', to: '    if (e instanceof Exit) out.exitCode = 0;',
    fails: ['DR5: a refusal in a dry run', 'DR6: a write the dry run does not plan for'] },
  { id: 'DRY-6 install takes a flag it does not know', file: 'bin/orunmila.js', test: 'test/install-dry-run.js',
    from: '    if (INSTALL_FLAGS.has(rest[i])) continue;', to: '    continue;',
    fails: ['DR1: install refuses a flag it does not know'] },
  { id: 'DRY-7 --json installs for real', file: 'bin/orunmila.js', test: 'test/install-dry-run.js',
    from: "  if (args.includes('--json') && !args.includes('--dry-run')) {", to: '  if (false) {',
    fails: ['DR1: install refuses a flag it does not know'] },
  { id: 'DRY-8 a runtime already there is said to be new', file: 'bin/orunmila.js', test: 'test/install-dry-run.js',
    from: 'fresh: p.copies.some((c) => c.dir === dir)', to: 'fresh: true',
    fails: ['DR7: a dry run where Orunmila is already installed'] },
  // Step 1.6 (1.2.2; D9 (a), LD542): a change credited to a running command by its time alone is named, with the doubt.
  { id: 'WD-1 the doubt is never said', file: 'src/babalawo/report/index.js', test: 'test/writer-doubt.js',
    from: '  if (byCommand.size) {', to: '  if (false) {',
    fails: ['1.6-1:', '1.6-3:', '1.6-5:', '1.6-6:'] },
  { id: "WD-2 a file the agent's tool changed gets the doubt too", file: 'src/babalawo/report/index.js', test: 'test/writer-doubt.js',
    from: "(cause === 'agent_command' || cause === 'time_match') && !toolChanged.has(name)", to: "(cause === 'agent_command' || cause === 'time_match')",
    fails: ['1.6-2:'] },
  { id: 'WD-3 a change the Glove did not see counts as the tool\'s', file: 'src/babalawo/report/index.js', test: 'test/writer-doubt.js',
    from: " && ((o.witness_status || {}).glove || {}).status === 'saw') toolChanged.add(", to: ') toolChanged.add(',
    fails: ['1.6-1:'] },
  { id: 'WD-4 several are each called it', file: 'src/babalawo/report/index.js', test: 'test/writer-doubt.js',
    from: "const them = byCommand.size === 1 ? 'it' : 'them';", to: "const them = 'it';",
    fails: ['1.6-3:'] },
  // HS (Protocol 1.3.0, step 2.6, 22 Dec 2026): the fingerprint handshake.
  {"id":"HS-1 what one of the agent's writes left is held against it","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"if (!known(r.state) || left.has(r.state)) continue;","to":"if (!known(r.state)) continue;","fails":["HS1: ","HS2: "]},
  {"id":"HS-2 a content not known is compared","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"if (!known(r.state) || left.has(r.state)) continue;","to":"if (left.has(r.state)) continue;","fails":["HS11: "]},
  {"id":"HS-3 a reading held against a write whose content is not known","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"if (!w || !known(w.after)) continue;","to":"if (!w) continue;","fails":["HS11: "]},
  {"id":"HS-4 a change before the agent's write held against it","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"own.filter((x) => x.at <= r.at && x.ref !== r.call).pop(); // none","to":"own.filter((x) => x.ref !== r.call).pop(); // none","fails":["HS12: "]},
  {"id":"HS-5 the agent's own call at work not looked at","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"    if (atWork(from, r.by, [w.ref, r.call])) continue;\n","to":"","fails":["HS8: ","HS8b: ","HS8c: "]},
  {"id":"HS-6 the write's own call taken as at work since it","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"atWork(from, r.by, [w.ref, r.call])","to":"atWork(from, r.by, [r.call])","fails":["HS9: "]},
  {"id":"HS-7 a look's own call taken as at work","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"atWork(from, r.by, [w.ref, r.call])","to":"atWork(from, r.by, [w.ref])","fails":["HS10: "]},
  {"id":"HS-8 a call begun before the file was read not looked at","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"atWork(from, r.by, [w.ref, r.call])","to":"atWork(from, r.at, [w.ref, r.call])","fails":["HS8b: "]},
  {"id":"HS-9 a settled reading read as of its own moment","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"const from = r.since ? w.at : r.at;","to":"const from = r.at;","fails":["HS7: ","HS8c: "]},
  {"id":"HS-10 every reading covers all the time since the write","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"const from = r.since ? w.at : r.at;","to":"const from = w.at;","fails":["HS7e: ","HS8c: "]},
  {"id":"HS-11 a command accounts for it with another session active too","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"if (during.length && !others.length) continue;","to":"if (during.length) continue;","fails":["HS7: "]},
  {"id":"HS-12 the agent's own command never accounts for a change","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"    if (during.length && !others.length) continue; // the agent's own command made it\n","to":"","fails":["HS7: ","HS7c: ","HS7f: "]},
  {"id":"HS-13 a command beside the change accounts for it","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"if (during.length && !others.length) continue;","to":"if (during.length + beside.length && !others.length) continue;","fails":["HS7d: ","HS7e: ","HS7g: "]},
  {"id":"HS-14 a command beside the change not named","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"commands: [...during, ...beside]","to":"commands: during","fails":["HS7d: ","HS7e: "]},
  {"id":"HS-15 the command that ran with another session active not named","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"commands: [...during, ...beside]","to":"commands: beside","fails":["HS7: "]},
  {"id":"HS-16 the write's own mark not named","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"[...new Set([write, ...marks])]","to":"[...new Set(marks)]","fails":["HS3: "]},
  {"id":"HS-17 a mark that is both the write's and a look's named twice","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"[...new Set([write, ...marks])]","to":"[write, ...marks]","fails":["HS10b: "]},
  {"id":"HS-18 the marks not in the record's order","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"[...new Set([write, ...marks])].sort((a, b) => a - b)","to":"[...new Set([write, ...marks])]","fails":["HS13b: "]},
  {"id":"HS-19 the writes in the order they came, not by their own clock","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"const own = [...writes].sort(early);","to":"const own = [...writes];","fails":["HS13b: "]},
  {"id":"HS-20 the readings not in time order, so the last told is not the last","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"[...reads, ...looks].sort(early)","to":"[...reads, ...looks]","fails":["HS10b: "]},
  {"id":"HS-21 the hook's look before a later write not read","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"[...reads, ...looks].sort(early)","to":"[...reads].sort(early)","fails":["HS10: "]},
  {"id":"HS-22 a command is no work of the agent's","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"m.target.kind === 'command' || /^(?:mcp__|Monitor$)/i","to":"/^(?:mcp__|Monitor$)/i","fails":["HS7: "]},
  {"id":"HS-23 an MCP tool is no work of the agent's","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"/^(?:mcp__|Monitor$)/i","to":"/^(?:Monitor$)/i","fails":["HS7f: "]},
  {"id":"HS-24 a Monitor is no work of the agent's","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"/^(?:mcp__|Monitor$)/i","to":"/^(?:mcp__)/i","fails":["HS7d: "]},
  {"id":"HS-25 any tool at all accounts for a change","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"/^(?:mcp__|Monitor$)/i.test(toolOf(m) || '')","to":"toolOf(m) !== null","fails":["HS7f: "]},
  {"id":"HS-26 a read that failed counts as a write at work","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"return m.says !== 'read' && !(agent && toolOf(m) !== null && agent.classifyTool(toolOf(m)) === 'read');","to":"return m.says !== 'read';","fails":["HS8d: "]},
  {"id":"HS-27 a read whose tool is not named counts as a write at work","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"return m.says !== 'read' && !(agent","to":"return !(agent","fails":["HS8d: "]},
  {"id":"HS-28 matched by the first write, not the last","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"const wrote = states(g).filter((x) => known(x.after)).pop();","to":"const wrote = states(g).filter((x) => known(x.after))[0];","fails":["HS16d: "]},
  {"id":"HS-29 the content read before the change it saw not counted","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"seen.some((x) => x.after === wrote.after || x.before === wrote.after)","to":"seen.some((x) => x.after === wrote.after)","fails":["HS16d: "]},
  {"id":"HS-30 a Sentinel that could not read it counted as compared","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"const seen = states(s).filter((x) => known(x.after));","to":"const seen = states(s);","fails":["HS16d: "]},
  {"id":"HS-31 a write whose content is not known counted as compared","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"const wrote = states(g).filter((x) => known(x.after)).pop();","to":"const wrote = states(g).pop();","fails":["HS16d: "]},
  {"id":"HS-32 a file gone in both accounts not counted as matched","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"after: (w.says || [])[i] === 'deleted' ? 'absent' : x.fingerprint","to":"after: x.fingerprint","fails":["HS16d: "]},
  {"id":"HS-33 what the agent read afterwards taken as what it wrote","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":".filter((x) => CHANGES.has(x.says));","to":";","fails":["HS16d: "]},
  {"id":"HS-40 a session from before 1.3.0 judged by the new rule","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"const protocol = config.protocol === true;","to":"const protocol = true;","fails":["HS17: "]},
  {"id":"HS-41 the witnesses' contradiction said a second time","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"    else if (protocol) {","to":"    if (protocol) {","fails":["HS6: "]},
  {"id":"HS-42 the finding names the hook alone","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"['hook', ...x.who]","to":"['hook']","fails":["HS3: ","HS9: "]},
  {"id":"HS-43 the commands not written","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"...(x.commands.length ? { commands: x.commands } : {}), ","to":"","fails":["HS7: ","HS7e: "]},
  {"id":"HS-44 the sessions not written","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"...(x.others.length ? { sessions: [sessionId, ...x.others].sort() } : {})","to":"","fails":["HS7: "]},
  {"id":"HS-45 this session left out of those active","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"[sessionId, ...x.others].sort()","to":"[...x.others].sort()","fails":["HS7: "]},
  {"id":"HS-46 the sessions not sorted","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"[sessionId, ...x.others].sort()","to":"[sessionId, ...x.others]","fails":["HS7: "]},
  {"id":"HS-47 a temp file's content held against the file's","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"if (!s || s.path !== g.target.path) return; // a temp file's","to":"if (!s) return; // a temp file's","fails":["HS14: "]},
  {"id":"HS-48 the Sentinel's sightings not read","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"reads.push({ ...row, state: s.after, who: 'sentinel' })","to":"reads.length","fails":["HS3: ","HS4: "]},
  {"id":"HS-49 the settling fingerprint not read","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"reads.push({ ...row, state: s.after, who: 'process', since: true })","to":"reads.length","fails":["HS9: "]},
  {"id":"HS-50 the settling fingerprint read as of its own moment","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"who: 'process', since: true })","to":"who: 'process' })","fails":["HS7: "]},
  {"id":"HS-51 the agent's own read of the file not used","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"reads.push({ ...row, state: s.after, who: 'hook', since: true, call })","to":"reads.length","fails":["HS8d: "]},
  {"id":"HS-52 the agent's own read read as of its own moment","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"who: 'hook', since: true, call })","to":"who: 'hook', call })","fails":["HS8d: "]},
  {"id":"HS-53 a settled reading held against a write though a later record judges it","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"reads: reads.filter((r) => !elsewhere(r)),","to":"reads,","fails":["HS15: "]},
  {"id":"HS-54 another file's record takes this one's reading away","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"changes.some((c) => c.path === g.target.path && c.first > wrote && c.first <= r.at)","to":"changes.some((c) => c.first > wrote && c.first <= r.at)","fails":["HS15: "]},
  {"id":"HS-55 a read of the file counts as a write at work on it","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"some(([id, c]) => c.writes && c.keys","to":"some(([id, c]) => c.keys","fails":["HS8d: "]},
  {"id":"HS-56 a call at work on another file accounts for it","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"c.writes && c.keys.has(g.key) && !except","to":"c.writes && !except","fails":["HS8e: "]},
  {"id":"HS-57 a command begun after the change accounts for it","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"c.start !== null && c.start <= to && (endOf","to":"c.start !== null && (endOf","fails":["HS7e: "]},
  {"id":"HS-58 a command whose start is not known accounts for it","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"const ranIn = (id, c, from, to) => c.start !== null && ","to":"const ranIn = (id, c, from, to) => ","fails":["HS7g: "]},
  {"id":"HS-59 a command still running does not account for it","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"(endOf(id, c) === null || endOf(id, c) >= from)","to":"(endOf(id, c) !== null && endOf(id, c) >= from)","fails":["HS7j: "]},
  {"id":"HS-60 a command that had ended accounts for it","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"(endOf(id, c) === null || endOf(id, c) >= from)","to":"true","fails":["HS7b: ","HS7e: "]},
  {"id":"HS-61 work left running in the background not named","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"((c.stays && c.over === null) || end === null || from - (c.over || end) <= quiet)","to":"(end === null || from - (c.over || end) <= quiet)","fails":["HS7d: "]},
  {"id":"HS-62 a command begun after the change and still running not named","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"((c.stays && c.over === null) || end === null || from - (c.over || end) <= quiet)","to":"((c.stays && c.over === null) || (end !== null && from - (c.over || end) <= quiet))","fails":["HS7j: "]},
  {"id":"HS-63 a command that ended long before named","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"((c.stays && c.over === null) || end === null || from - (c.over || end) <= quiet)","to":"true","fails":["HS7e: "]},
  {"id":"HS-64 a command that had just ended not named","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"((c.stays && c.over === null) || end === null || from - (c.over || end) <= quiet)","to":"((c.stays && c.over === null) || end === null || (c.over || end) >= from)","fails":["HS7e: "]},
  {"id":"HS-65 a command begun once the file had been read named","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"(c.start === null || c.start <= by) && ((c.stays","to":"((c.stays","fails":["HS7e: "]},
  {"id":"HS-66 a command whose end never came runs for ever","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"const endOf = (id, c) => (c.end !== null ? c.end : inFlight.get(id).end);","to":"const endOf = (id, c) => c.end;","fails":["HS7h: "]},
  {"id":"HS-67 the moment a reading was in the log not kept","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"g.shown.push(protocol ? shownBy(m, now) : null);","to":"g.shown.push(protocol ? shownBy(m, BigInt(m.mono_ns)) : null);","fails":["HS8b: "]},
  {"id":"HS-68 a command's start by when its mark came","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"      if (m.says === 'started') c.start = BigInt(m.mono_ns);\n      else if (m.detail && m.detail.background_end === true) {","to":"      if (m.says === 'started') c.start = now;\n      else if (m.detail && m.detail.background_end === true) {","fails":["HS7i: "]},
  {"id":"HS-69 a command's end by when its mark came","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"      } else c.end = BigInt(m.mono_ns);\n","to":"      } else c.end = now;\n","fails":["HS7i: "]},
  {"id":"HS-70 a file the agent made reads as there before","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"before: m.says === 'created' ? 'absent' : text(d.fingerprint_before)","to":"before: text(d.fingerprint_before)","fails":["HS10b: "]},
  {"id":"HS-71 a removed file's content reads as not known","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":": m.says === 'deleted' ? 'absent' : text(d.fingerprint)","to":": text(d.fingerprint)","fails":["HS6: "]},
  {"id":"HS-72 merged records lose what their marks showed","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"    b.shown = rows.map((r) => r[6]);\n","to":"","fails":["HS14b: "]},
  {"id":"HS-80 a background command read as ended with its call","file":"src/opon/intake/overlap.js","test":"test/handshake.js","from":"return d.background === true || (isObject","to":"return (isObject","fails":["HS7d: "]},
  {"id":"HS-81 a Monitor read as ended with its call","file":"src/opon/intake/overlap.js","test":"test/handshake.js","from":" || d.tool === 'Monitor';","to":";","fails":["HS7d: "]},
  {"id":"HS-82 a call asking for the background read as ended with its call","file":"src/opon/intake/overlap.js","test":"test/peer-busy.js","from":"(isObject(d.tool_input) && d.tool_input.run_in_background === true) || ","to":"","fails":["AT1b: B leaves a command running"]},
  {"id":"HS-83 the intake writes no protocol into a new header","file":"src/opon/intake/router.js","test":"test/handshake.js","from":"stall_hold: true, protocol: true },","to":"stall_hold: true },","fails":["HS18: "]},
  {"id":"HS-84 the judge has no rule for it","file":"src/babalawo/verdict/index.js","test":"test/handshake.js","from":"  fingerprint_mismatch: 'R28',\n","to":"","fails":["HS16: "]},
  {"id":"HS-85 a rules file may call it a Violation","file":"src/babalawo/rules/index.js","test":"test/handshake.js","from":"(Protocol 2.6, LD513)', verdict: 'look_at_this', never: ['violation'] },","to":"(Protocol 2.6, LD513)', verdict: 'look_at_this' },","fails":["HS16: "]},
  {"id":"HS-86 the report loses it behind another rule","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"if (v.rule === 'R28' || v.also.includes('R28')) findings","to":"if (v.rule === 'R28') findings","fails":["HS18: "]},
  {"id":"HS-87 the report says it twice","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"    if (v.rule === 'R28') continue;\n","to":"","fails":["HS16: "]},
  {"id":"HS-88 the report words it as the rule it stands behind","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"ruleWords({ ...v, rule: 'R28' }, o, bySeq)","to":"ruleWords(v, o, bySeq)","fails":["HS18: "]},
  {"id":"HS-89 the report compares an edit with nothing to compare","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"if (m !== null) j.compared++;","to":"j.compared++;","fails":["HS16d: "]},
  {"id":"HS-90 the report counts every edit as matched","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"if (m) j.matched++;","to":"if (m !== null) j.matched++;","fails":["HS16d: "]},
  {"id":"HS-91 the report does not say how many matched","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"  if (j.compared) {","to":"  if (false) {","fails":["HS16: ","HS16d: "]},
  {"id":"HS-92 the report names every command of a long list","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"ids.slice(0, 3).map(","to":"ids.map(","fails":["HS16c: "]},
  {"id":"HS-93 the report does not say how many more there were","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"${ids.length > 3 ? ` and ${ids.length - 3} more` : ''}","to":"","fails":["HS16c: "]},
  {"id":"HS-94 the report names a command by its id alone","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"`\\`${quoted(text.get(id))}\\` (tool call ${id})`","to":"`tool call ${id}`","fails":["HS16c: "]},
  {"id":"HS-95 the report quotes a command with every line","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"quoted(text.get(id))","to":"text.get(id)","fails":["HS16c: "]},
  {"id":"HS-96 the agent is not told","file":"src/opon/feedback/from-odu.js","test":"test/handshake.js","from":", 'concurrent_sessions', 'fingerprint_mismatch']","to":", 'concurrent_sessions']","fails":["HS16: "]},
  {"id":"HS-97 the format does not ask for the finding's parts","file":"spec/odu.schema.json","test":"test/handshake.js","from":"\"required\": [\n                \"ref\",\n                \"wrote\",\n                \"found\",\n                \"marks\"\n              ]","to":"\"required\": []","fails":["HS16b: "]},
  {"id":"HS-98 the format takes a finding with one mark","file":"spec/odu.schema.json","test":"test/handshake.js","from":"\"marks\": {\n                  \"minItems\": 2\n                }","to":"\"marks\": {}","fails":["HS16b: "]},
  {"id":"HS-99 the header takes any protocol value","file":"spec/session-header.schema.json","test":"test/spec.js","from":"\"$comment\": \"agent's design (Protocol 1.3.0, step 2.6; D2a, LD513), on stall_hold's precedent; written by the intake for every session it starts from 1.3.0\",\n          \"const\": true","to":"\"$comment\": \"agent's design (Protocol 1.3.0, step 2.6; D2a, LD513), on stall_hold's precedent; written by the intake for every session it starts from 1.3.0\"","fails":["session header: every bad fixture is rejected"]},
  // HS, the corner opon-live K5 found: one clock time for a call's start and end.
  {"id":"HS-34 a call's own look held against what it wrote","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"x.at <= r.at && x.ref !== r.call","to":"x.at <= r.at","fails":["HS10c: "]},
  {"id":"HS-35 a look at the same clock time as the write before it not compared","file":"src/opon/corroborate/handshake.js","test":"test/handshake.js","from":"x.at <= r.at && x.ref !== r.call","to":"x.at < r.at && x.ref !== r.call","fails":["HS10c: "]},
  // UR (1.3.0, 22 Dec 2026): a file that is there and cannot be read.
  {"id":"UR-1 a refused read says nothing is there","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"typeof err.code === 'string' && !saysGone(err) && !NOT_A_FILE.has(err.code);","to":"false;","fails":["UR1: ","UR13: ","UR22: "]},
  {"id":"UR-2 a modified time that moved is not a change","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"if (now.size !== known.size || now.mtimeMs !== known.mtimeMs)","to":"if (now.size !== known.size)","fails":["UR1b: "]},
  {"id":"UR-3 a change time alone says nothing","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"  return now.ctimeMs === known.ctimeMs ? '' : 'touched';","to":"  return '';","fails":["UR5: "]},
  {"id":"UR-4 a file only locked is named","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"  return now.ctimeMs === known.ctimeMs ? '' : 'touched';","to":"  return 'touched';","fails":["UR4: "]},
  {"id":"UR-5 a change read back as it was says nothing","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"says: u && u.marked ? 'modified' : null","to":"says: null","fails":["UR9b: "]},
  {"id":"UR-6 a file read at last never says its text before was unknown","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"owed: how !== '' && !u.named };","to":"owed: false };","fails":["UR8: "]},
  {"id":"UR-7 a refusal is said at the first look","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"if (u.told || all || ++u.looks >= looksMs.length) say.push([abs, u]);","to":"say.push([abs, u]);","fails":["UR2: "]},
  {"id":"UR-8 every refused file is read at each look","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"(u.told && ++told > most)","to":"false","fails":["UR21: "]},
  {"id":"UR-9 the same files are looked at each time","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"          entries.delete(abs); // to the end of the list, so the next look takes the others first\n","to":"","fails":["UR21: "]},
  {"id":"UR-10 a flush waits out the looks","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"settle: () => pass(true)","to":"settle: () => {}","fails":["UR7: ","UR13b: "]},
  {"id":"UR-11 a watch made whole forgets what it knew of a refused file","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"    if (entries.has(abs)) return; // a watch made whole","to":"    // a watch made whole","fails":["UR19: "]},
  {"id":"UR-12 a file waiting to be said is not waiting","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"(!u.told && moved(u.known, u) ? 1 : 0)","to":"0","fails":["UR7: "]},
  {"id":"UR-13 a later change to a file already said waits for the next look","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"    if (u.told) speak([[abs, u]]);\n","to":"","fails":["UR1c: "]},
  {"id":"UR-14 each change to a refused file has a gap of its own","file":"src/capture/fs-sentinel/unread.js","test":"test/unreadable.js","from":"      if (u.named) continue;\n","to":"","fails":["UR1c: "]},
  {"id":"UR-15 a refused file goes on as a change with no text","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"    if (next && next.unread) return w.unread.met(abs, at, next, prev); // UR: there, and refused: never a deletion\n","to":"","fails":["UR1: "]},
  {"id":"UR-16 a second change unread keeps the first text as its before","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"prev && !u.marked ? prev.fingerprint : null","to":"prev ? prev.fingerprint : null","fails":["UR1c: "]},
  {"id":"UR-17 the mark does not say why its text is unknown","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"{ fingerprint: null, entry: 'unreadable', lines_added","to":"{ fingerprint: null, lines_added","fails":["UR1: ","UR25: "]},
  {"id":"UR-18 a gap names every file of thousands","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"const names = list.slice(0, 10).map(([abs]) => relOf(root, abs))","to":"const names = list.map(([abs]) => relOf(root, abs))","fails":["UR6: "]},
  {"id":"UR-19 a file never read is not held","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"[...new Set([...w.store.keys(), ...w.unread.paths()])]","to":"[...w.store.keys()]","fails":["UR10d: "]},
  {"id":"UR-20 a file refused at the start is not held as there","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"      if (s && s.unread) w.unread.begin(f, s); // UR: there, and refused\n      else if (s)","to":"      if (s && !s.unread)","fails":["UR8: ","UR11b: "]},
  {"id":"UR-21 a folder that cannot be looked at is a folder removed","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"if (id === undefined || sameRoot(id, w.rootId)) continue;","to":"if (sameRoot(id || null, w.rootId)) continue;","fails":["UR10b: "]},
  {"id":"UR-22 the Sentinel's flush leaves a refused file unsaid","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"      w.unread.settle(); //","to":"      //","fails":["UR7: "]},
  {"id":"UR-23 what is not said yet is not in the watch's count","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"pending: w.pending.size + w.unread.waiting()","to":"pending: w.pending.size","fails":["UR7: "]},
  {"id":"UR-24 a touch that changed nothing is not taken in","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"      if (prev) Object.assign(prev, { mtimeMs: next.mtimeMs, ctimeMs: next.ctimeMs }); // a touch without a change\n      else w.store.set(","to":"      if (!prev) w.store.set(","fails":["UR4b: "]},
  {"id":"UR-25 a file a watch made whole no longer lists stays with the refused","file":"src/opon/intake/sentinel.js","test":"test/unreadable.js","from":"      w.unread.take(k);\n","to":"","fails":["UR19b: "]},
  {"id":"UR-26 the standalone records a refused file as gone","file":"src/capture/fs-sentinel/hasher.js","test":"test/unreadable.js","from":"    if (next && next.unread) return next;\n","to":"","fails":["UR13: "]},
  {"id":"UR-27 the standalone holds a refusal as the text","file":"src/capture/fs-sentinel/hasher.js","test":"test/unreadable.js","from":"if (snap && !snap.unread) map.set(absPath, snap);","to":"if (snap) map.set(absPath, snap);","fails":["UR13b: "]},
  {"id":"UR-28 the standalone takes its folder, out of reach, for removed","file":"src/capture/fs-sentinel/index.js","test":"test/unreadable.js","from":"    if (id === undefined || id === rootId) return;","to":"    if ((id || null) === rootId) return;","fails":["UR10c: "]},
  {"id":"UR-29 the standalone does not hold a file refused at the start","file":"src/capture/fs-sentinel/index.js","test":"test/unreadable.js","from":"    if (s && s.unread) unread.begin(f, s); // UR: there, and refused: held as there\n","to":"","fails":["UR13b: "]},
  {"id":"UR-30 the standalone's stop leaves a refused file unsaid","file":"src/capture/fs-sentinel/index.js","test":"test/unreadable.js","from":"      unread.settle(); //","to":"      //","fails":["UR13b: "]},
  {"id":"UR-31 its row does not say its text could not be read","file":"src/capture/fs-sentinel/index.js","test":"test/unreadable.js","from":"event.text_unread = true; // UR","to":"; // UR","fails":["UR13: "]},
  {"id":"UR-32 its row is stamped when it was looked at, not at its change","file":"src/capture/fs-sentinel/index.js","test":"test/unreadable.js","from":"    if (at) event.ts = at;\n","to":"","fails":["UR13b: "]},
  {"id":"UR-33 a hook that could not read the file before takes it for a new one","file":"src/capture/core.js","test":"test/unreadable.js","from":"before = saysGone(e) ? '' : null;","to":"before = '';","fails":["UR14: "]},
  {"id":"UR-34 a hook that could not read the file after shows it emptied","file":"src/capture/core.js","test":"test/unreadable.js","from":"      if (!saysGone(e)) refused = e.code || 'an error';\n","to":"","fails":["UR14: "]},
  {"id":"UR-35 the edit does not say its text before is unknown","file":"src/capture/core.js","test":"test/unreadable.js","from":" || !goneNow(unreadNote(cacheSlot(sessionId, filePath))))","to":")","fails":["UR14: "]},
  {"id":"UR-36 the note of a refused read outlives its edit","file":"src/capture/core.js","test":"test/unreadable.js","from":"      fs.rmSync(unreadNote(cacheSlot(sessionId, filePath)), { force: true });\n","to":"","fails":["UR14c: "]},
  {"id":"UR-37 an older edit's snapshot is taken for the text a read was refused","file":"src/capture/core.js","test":"test/unreadable.js","from":"        fs.rmSync(slot, { force: true }); // an older edit's, if its end never came\n","to":"","fails":["UR14b: "]},
  {"id":"UR-38 the intake: a path it cannot look at is not there","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":"return saysGone(e) ? { exists: false } : { exists: true, regular: false, unread: e.code };","to":"return { exists: false };","fails":["UR15: "]},
  {"id":"UR-39 the intake: a file it cannot read has no reason","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":"...(refusedBy(e) ? { unread: e.code } : {})","to":"...{}","fails":["UR15: "]},
  {"id":"UR-40 a settings file refused at the start is not named","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":"    nameUnreadFrozen(id, s); // UR\n","to":"","fails":["UR23: "]},
  {"id":"UR-41 its first reading is taken for a change","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":"unread: unreadFrozen.map(([abs]) => abs), ","to":"","fails":["UR23: "]},
  {"id":"UR-42 a restart forgets it was never read","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":" || (r.says === 'gap' && r.detail.entry === 'unreadable')","to":"","fails":["UR23: "]},
  {"id":"UR-43 a refusal still standing at the session's end is never said","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":"s.tamper.check(p.hook_event_name === 'SessionEnd')","to":"s.tamper.check()","fails":["UR22b: "]},
  {"id":"UR-44 the Sentinel refused a file of .orunmila/: said as removed","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":"mark.detail.entry === 'unreadable');","to":"false);","fails":["UR25: "]},
  {"id":"UR-45 a moment's lock is tampering","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"(!atEnd && now - refusedSince.get(i.abs) < BigInt(letGoMs) * 1000000n)","to":"false","fails":["UR22: "]},
  {"id":"UR-46 a refused file is a file removed","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"if (!refusedBy(e)) fp = null;","to":"if (true) fp = null;","fails":["UR22: ","UR24: "]},
  {"id":"UR-47 code refused since the start is a change","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"(i.anyway && i.anyway(i.abs) === was)","to":"false","fails":["UR24: "]},
  {"id":"UR-48 a restart takes a refusal for the text","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"    else if (m.detail.entry === 'unreadable') saidUnread.add(abs);","to":"    else if (false) ;","fails":["UR22: "]},
  {"id":"UR-49 the time of a refusal is counted from one that ended","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"      refusedSince.delete(i.abs);\n","to":"","fails":["UR22: "]},
  {"id":"UR-50 a second refusal is never said","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"      saidUnread.delete(i.abs);\n","to":"","fails":["UR24b: "]},
  {"id":"UR-51 the same, of a file the Sentinel saw","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"    saidUnread.delete(abs);\n","to":"","fails":["UR24b: "]},
  {"id":"UR-52 the first reading of a file never read is a change","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"if (was === undefined) last.set(i.abs, fp);","to":"if (false) ;","fails":["UR23: "]},
  {"id":"UR-53 the start does not wait out a moment's lock","file":"src/opon/intake/header.js","test":"test/unreadable.js","from":"if (!refusedBy(e) || left <= 0) throw e;","to":"throw e;","fails":["UR23b: "]},
  {"id":"UR-54 one file of the code refused stops the session's record","file":"src/opon/intake/header.js","test":"test/unreadable.js","from":"codeFingerprint(o.codeRoot, { refusals: true, read, onUnread: o.onUnread })","to":"codeFingerprint(o.codeRoot, { read })","fails":["UR24: "]},
  {"id":"UR-55 a row whose text could not be read is given line counts","file":"src/opon/intake/adapters/events-v0.js","test":"test/unreadable.js","from":"verb === 'modified' && e.hash_before !== null && e.hash_after !== null","to":"verb === 'modified'","fails":["UR13: "]},
  {"id":"UR-56 the translated mark does not say why","file":"src/opon/intake/adapters/events-v0.js","test":"test/unreadable.js","from":" detail.entry = 'unreadable'; // UR","to":" ; // UR","fails":["UR13: "]},
  {"id":"UR-57 the trail page counts lines of a text it never had","file":"src/trail/lineage.js","test":"test/unreadable.js","from":"    if (e.text_unread === true) trailEntry.text_unread = true;\n    else if (e.diff)","to":"    if (e.diff)","fails":["UR20: "]},
  {"id":"UR-58 the trail page does not say it","file":"src/render/html.js","test":"test/unreadable.js","from":"  if (t.text_unread) meta.push('there, but its text could not be read'); // UR\n","to":"","fails":["UR20: "]},
  {"id":"UR-59 the intake's marks lose it on the way to the page","file":"src/trail/from-marks.js","test":"test/unreadable.js","from":"if (d.entry === 'unreadable' || (m.says === 'modified' && d.fingerprint_before === null)) ev.text_unread = true;","to":"","fails":["UR20: "]},
  {"id":"UR-60 the tripwire: a path it cannot look at has nothing there","file":"src/capture/outside-tripwire.js","test":"test/unreadable.js","from":"return saysGone(e) ? null : [`unreadable ${e.code || ''}`];","to":"return null;","fails":["UR16: "]},
  {"id":"UR-61 out of reach is gone","file":"src/store/no-wait.js","test":"test/unreadable.js","from":"    return saysGone(e);\n","to":"    return true;\n","fails":["UR10: "]},
  {"id":"UR-62 the standalone reads a file whole","file":"src/capture/fs-sentinel/hasher.js","test":"test/unreadable.js","from":"    const { size, st } = chunksNow(absPath, (chunk, at) => {","to":"    require('fs').readFileSync(absPath);\n    const { size, st } = chunksNow(absPath, (chunk, at) => {","fails":["UR26: "]},
  {"id":"UR-63 the stain does not say why a file has no fingerprint","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"...(n.unread ? { entry: 'unreadable' } : {})","to":"","fails":["CS1b "]},
  {"id":"UR-64 a moment's lock as the session ends is tampering","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"const read = atEnd ? patient() : (fn) => fn();","to":"const read = (fn) => fn();","fails":["UR22c: "]},
  {"id":"UR-65 the wait at the session's end is not used for Orunmila's own code","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"now: (p, read) => codeFingerprint(p, { read }), anyway","to":"now: (p) => codeFingerprint(p), anyway","fails":["UR22c: "]},
  {"id":"UR-66 the wait at the session's end is not used for a settings file","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"const buf = read(() => regularBytes(p));","to":"const buf = regularBytes(p);","fails":["UR22c: "]},
  // UR and HS (23 Dec 2026): Orunmila's own code refused as a session starts; a command named by its hooks' marks alone.
  {"id":"UR-70 a file of the code refused at the start is not named","file":"src/opon/intake/header.js","test":"test/unreadable.js","from":"refusals: true, read, onUnread: o.onUnread }","to":"refusals: true, read }","fails":["UR24c: "]},
  {"id":"UR-71 the canon refused is named twice","file":"src/opon/intake/router.js","test":"test/unreadable.js","from":"unreadFrozen.some(([x]) => x === p) || unreadFrozen.push([p, code])","to":"unreadFrozen.push([p, code])","fails":["UR24c: "]},
  {"id":"UR-72 the first reading of a file of the code is a change","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"    if (rel !== null) unreadCode.add(rel);\n","to":"","fails":["UR24c: "]},
  {"id":"UR-73 one file of the code let go while another is held is a change","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"{ refusals: true, unread: unreadCode }","to":"{ refusals: true }","fails":["UR24c: "]},
  {"id":"UR-74 any change of the code is let by while one of its files was refused at the start","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"unreadCode.size && i.anyway && i.anyway(i.abs) === was) last.set","to":"unreadCode.size) last.set","fails":["UR24d: "]},
  {"id":"UR-75 a restart forgets which files of the code were refused","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"if (m.says === 'gap') neverRead(abs);","to":"if (m.says === 'gap') last.set(abs, undefined);","fails":["UR24c: ","UR24e: "]},
  {"id":"UR-76 the code reached by a link: the gap's path not found in it","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"of [codeRoot, real])","to":"of [codeRoot])","fails":["UR24e: "]},
  {"id":"UR-77 the gap's folded path taken for the file's name","file":"src/opon/intake/tamper.js","test":"test/unreadable.js","from":"m.says === 'gap' && m.target.as_written ? m.target.as_written : m.target.path","to":"m.target.path","fails":["UR24e: "]},
  {"id":"HS-100 a command named by Orunmila's own mark of what it changed","file":"src/babalawo/report/index.js","test":"test/handshake.js","from":"if (m.source === 'hook' && m.cause_hint && m.target) text.set","to":"if (m.cause_hint && m.target) text.set","fails":["HS16e: "]},
  // BG (1.3.0): a command left running in the background, or cut short, is never a pass (test/background.js).
  {"id":"BG-1 a launch in the background recorded as an ordinary command","file":"src/capture/core.js","test":"test/background.js","from":"if (!failed && adapter.fields.leftRunning(input, response)) run.background = true;","to":"if (false) run.background = true;","fails":["BG1 "]},
  {"id":"BG-2 a command Claude Code moved to the background read as ended","file":"src/capture/agents.js","test":"test/background.js","from":"defaultFields.leftRunning(input) || Boolean(response && typeof response.backgroundTaskId === 'string' && response.backgroundTaskId)","to":"defaultFields.leftRunning(input)","fails":["BG1 "]},
  {"id":"BG-3 the shell's own & not seen","file":"src/capture/agents.js","test":"test/background.js","from":" || endsInBackground(defaultFields.command(input))","to":"","fails":["BG1 ","BG2 "]},
  {"id":"BG-4 && or a redirect read as a command left running","file":"src/capture/agents.js","test":"test/background.js","from":"/(?:^|[^&|<>\\\\])&$/","to":"/&$/","fails":["BG2 "]},
  {"id":"BG-5 a comment ending in & read as a command left running","file":"src/capture/agents.js","test":"test/background.js","from":" && !/(?:^|\\s)#/.test(last)","to":"","fails":["BG2 "]},
  {"id":"BG-6 another agent's own background input not read","file":"src/capture/agents.js","test":"test/background.js","from":" || input.is_background === true","to":"","fails":["BG2 "]},
  {"id":"BG-7 an interrupted command recorded as an ordinary one","file":"src/capture/core.js","test":"test/background.js","from":"else if (!failed && response && response.interrupted === true) run.interrupted = true;","to":"","fails":["BG1 "]},
  {"id":"BG-8 a launch that failed recorded as left running","file":"src/capture/core.js","test":"test/background.js","from":"if (!failed && adapter.fields.leftRunning","to":"if (adapter.fields.leftRunning","fails":["BG1 "]},
  {"id":"BG-9 the command's own words taken for its exit code","file":"src/capture/agents.js","test":"test/background.js","from":"text.slice(at).slice(text.slice(at).lastIndexOf('\"') + 1)","to":"text.slice(at)","fails":["BG3 "]},
  {"id":"BG-10 completed with no code read as a pass","file":"src/capture/agents.js","test":"test/background.js","from":"status: code === null ? 'unknown' : code === 0 ? 'pass' : 'fail', code }","to":"status: code ? 'fail' : 'pass', code }","fails":["BG3 "]},
  {"id":"BG-11 two notices in one prompt read as one","file":"src/capture/agents.js","test":"test/background.js","from":"text.split(OPEN).length !== 2 || text.split(CLOSE).length !== 2","to":"false","fails":["BG3 "]},
  {"id":"BG-12 a person's own prompt read as a notice","file":"src/capture/agents.js","test":"test/background.js","from":"(CLAUDE_PROMPT_SOURCES[promptSourceOf(p)] === true ? [] : claudeTaskEnds(p))","to":"claudeTaskEnds(p)","fails":["BG3 "]},
  {"id":"BG-13 a stopped command read as unknown, not stopped","file":"src/capture/agents.js","test":"test/background.js","from":"status === 'killed' || status === 'stopped'","to":"status === 'stopped'","fails":["BG3 "]},
  {"id":"BG-14 the end never recorded by the hooks","file":"src/capture/core.js","test":"test/background.js","from":"  if (ends.length) taskEnded(","to":"  if (false) taskEnded(","fails":["BG4 "]},
  {"id":"BG-15 an end recorded twice","file":"src/capture/core.js","test":"test/background.js","from":" || events.some((e) => own(e) && e.background_end === true)","to":"","fails":["BG4 "]},
  {"id":"BG-16 an end recorded for a command never left running","file":"src/capture/core.js","test":"test/background.js","from":"events.findIndex((e) => own(e) && e.background === true)","to":"events.findIndex((e) => own(e))","fails":["BG4 "]},
  {"id":"BG-17 a stopped end not said to be stopped","file":"src/capture/core.js","test":"test/background.js","from":"    if (status === 'stopped') row.interrupted = true;\n","to":"","fails":["BG4 "]},
  {"id":"BG-18 the file written while it ran not named","file":"src/capture/core.js","test":"test/background.js","from":"    if (wrote) row.wrote_since = wrote.path;\n","to":"","fails":["BG5 "]},
  {"id":"BG-19 a file written before the launch named","file":"src/capture/core.js","test":"test/background.js","from":"events.slice(at + 1).find(","to":"events.find(","fails":["BG5 "]},
  {"id":"BG-20 a failed edit named as written","file":"src/capture/core.js","test":"test/background.js","from":"e.source === 'hook' && e.failed !== true && e.path);","to":"e.source === 'hook' && e.path);","fails":["BG5 "]},
  {"id":"BG-21 the end of a blocked launch a pass","file":"src/capture/core.js","test":"test/background.js","from":"    if (launch.sandbox_blocked === true) row.sandbox_blocked = true;\n","to":"","fails":["BG6 "]},
  {"id":"BG-22 the facts line calls a launch a pass","file":"src/laws/facts.js","test":"test/background.js","from":"  if (e.background === true) return 'left running in the background';\n","to":"","fails":["BG7 "]},
  {"id":"BG-23 the facts line calls a cut-short run a pass","file":"src/laws/facts.js","test":"test/background.js","from":"  if (e.interrupted === true) return e.background_end === true ?","to":"  if (false) return e.background_end === true ?","fails":["BG7 "]},
  {"id":"BG-24 an end with no code takes the success hook's pass","file":"src/laws/facts.js","test":"test/background.js","from":"  if (e.background_end === true) return 'status unknown';","to":"  if (false) return 'status unknown';","fails":["BG7 "]},
  {"id":"BG-25 one run shown twice","file":"src/laws/facts.js","test":"test/background.js","from":"return ended.size ? events.filter((e) => !(e && e.background === true && ended.has(e.call_id))) : events || [];","to":"return events || [];","fails":["BG7 "]},
  {"id":"BG-26 an end from an earlier turn not said so","file":"src/laws/facts.js","test":"test/background.js","from":"e.background_end === true && !launched.has(e.call_id) ?","to":"false ?","fails":["BG7 "]},
  {"id":"BG-27 a launch backs a green claim","file":"src/laws/evaluate.js","test":"test/background.js","from":"      else if (open === 'still-running') runningCommands.push({ command });\n","to":"","fails":["BG8 "]},
  {"id":"BG-28 a cut-short run backs a green claim","file":"src/laws/evaluate.js","test":"test/background.js","from":"      else if (open === 'run-interrupted') interruptedCommands.push({ command });\n","to":"","fails":["BG8 "]},
  {"id":"BG-29 an end with no code backs a green claim","file":"src/laws/evaluate.js","test":"test/background.js","from":"const unknown = open === 'unknown' || (","to":"const unknown = (","fails":["BG8 "]},
  {"id":"BG-30 the finding does not name the run still going","file":"src/laws/evaluate.js","test":"test/background.js","from":"    ...(running.length ?","to":"    ...(false ?","fails":["BG8 "]},
  {"id":"BG-31 the finding does not name the run cut short","file":"src/laws/evaluate.js","test":"test/background.js","from":"    ...(cut.length ?","to":"    ...(false ?","fails":["BG8 "]},
  {"id":"BG-32 the gate does not print it","file":"src/laws/gate.js","test":"test/background.js","from":"    if (ev.still_running_commands && ev.still_running_commands.length) {","to":"    if (false) {","fails":["BG8 "]},
  {"id":"BG-33 nor the one cut short","file":"src/laws/gate.js","test":"test/background.js","from":"    if (ev.interrupted_commands && ev.interrupted_commands.length) {","to":"    if (false) {","fails":["BG8 "]},
  {"id":"BG-34 a law on words finds one command twice","file":"src/laws/evaluate.js","test":"test/background.js","from":"e.command && e.background_end !== true) subjects","to":"e.command) subjects","fails":["BG10 "]},
  {"id":"BG-35 a run cut short is no attempt","file":"src/laws/evaluate.js","test":"test/background.js","from":" + (receipts.interruptedCommands || []).length + events","to":" + events","fails":["BG11 "]},
  {"id":"BG-36 a pass is not stale when a file was written while it ran","file":"src/laws/proof.js","test":"test/background.js","from":"const write = pass && e.background_end === true ? wroteWhileRunning(all, e) : null;","to":"const write = null;","fails":["BG12 "]},
  {"id":"BG-37 the end's own wrote_since not read","file":"src/laws/proof.js","test":"test/background.js","from":"  if (typeof e.wrote_since === 'string' && e.wrote_since) return { type: 'file_write', path: e.wrote_since };\n","to":"","fails":["BG12 "]},
  {"id":"BG-38 the finding says the pass came first","file":"src/laws/evaluate.js","test":"test/background.js","from":"          ...(ctx.proof.stale.running ? { while_running: true } : {}), // BG: written between its launch and its end\n","to":"","fails":["BG12 "]},
  {"id":"BG-39 a test run the line left behind proves a pass","file":"src/laws/proof.js","test":"test/background.js","from":"    if (st.after === '&') return 'left running'; // BG: the line went on without waiting for it\n","to":"","fails":["BG13 "]},
  {"id":"BG-40 a redirect read as leaving the run behind","file":"src/laws/proof.js","test":"test/background.js","from":"(?<![&|<>])&(?![&>])","to":"&","fails":["BG13 "]},
  {"id":"BG-41 a run still going is a receipt","file":"src/reconcile/provenance.js","test":"test/background.js","from":"  const open = unsettled(e);\n  return open === 'unknown' ? null : open;","to":"  return null;","fails":["BG14 "]},
  {"id":"BG-42 an end with no code is a receipt","file":"src/reconcile/provenance.js","test":"test/background.js","from":"(codeOnly(c) || unsettled(c) === 'unknown')","to":"codeOnly(c)","fails":["BG14 "]},
  {"id":"BG-43 an ended launch still weighs on the claim","file":"src/reconcile/provenance.js","test":"test/background.js","from":"withoutEndedLaunches(turnEvents).filter(isTestLikeCommand)","to":"turnEvents.filter((c) => c.background_end !== true).filter(isTestLikeCommand)","fails":["BG14 "]},
  {"id":"BG-44 an event-log launch a pass in the marks","file":"src/opon/intake/adapters/events-v0.js","test":"test/background.js","from":"      if (open) m.detail.exit_status = 'unknown';\n","to":"","fails":["BG15 "]},
  {"id":"BG-45 the marks lose what the row said","file":"src/opon/intake/adapters/events-v0.js","test":"test/background.js","from":"      for (const k of ['background', 'background_end', 'interrupted']) if (e[k] === true) m.detail[k] = true;\n","to":"","fails":["BG15 "]},
  {"id":"BG-46 a launch's git state put on its end","file":"src/opon/intake/adapters/events-v0.js","test":"test/background.js","from":" && e.background_end !== true) commands.set(","to":") commands.set(","fails":["BG15 "]},
  {"id":"BG-47 the trail loses it, from marks","file":"src/trail/from-marks.js","test":"test/background.js","from":"    for (const k of ['background', 'background_end', 'interrupted']) if (d[k] === true) ev[k] = true; // BG (1.3.0): so too\n","to":"","fails":["BG15 "]},
  {"id":"BG-48 a launch mark filed as a pipe","file":"src/opon/gate/receipts.js","test":"test/background.js","from":"      else if (d.background === true) runningCommands.push({ command });\n","to":"","fails":["BG16 "]},
  {"id":"BG-49 a cut-short mark filed as a pipe","file":"src/opon/gate/receipts.js","test":"test/background.js","from":"      else if (d.interrupted === true) interruptedCommands.push({ command });\n","to":"","fails":["BG16 "]},
  {"id":"BG-50 an ended launch still running, on marks","file":"src/opon/gate/receipts.js","test":"test/background.js","from":"d.background === true && ended.has(m.cause_hint)","to":"false","fails":["BG16 "]},
  {"id":"BG-51 a pass on marks reads status unknown","file":"src/opon/gate/receipts.js","test":"test/background.js","from":"Number.isInteger(d.exit_code) ? d.exit_code : d.exit_status === 'pass' ? 0 : null;","to":"Number.isInteger(d.exit_code) ? d.exit_code : null;","fails":["BG16 "]},
  {"id":"BG-52 an end is a new touch","file":"src/trail/lineage.js","test":"test/background.js","from":"    if (t.background_end) {\n","to":"    if (false) {\n","fails":["BG17 "]},
  {"id":"BG-53 an end draws its own edges","file":"src/trail/lineage.js","test":"test/background.js","from":"    if (e.background_end === true) continue;","to":"    if (false) continue;","fails":["BG17 "]},
  {"id":"BG-54 a launch's failure not shown on it","file":"src/trail/lineage.js","test":"test/background.js","from":"if (t.failed && artifacts.has(t.key)) artifacts.get(t.key).any_failed = true;","to":"","fails":["BG17 "]},
  {"id":"BG-55 the page does not say it was left running","file":"src/render/html.js","test":"test/background.js","from":"  if (t.background) meta.push('left running in the background: no pass');\n  else if","to":"  if","fails":["BG17 "]},
  {"id":"BG-56 the page counts an end as a touch","file":"src/render/html.js","test":"test/background.js","from":".filter((t) => !t.background_end).length","to":"","fails":["BG17 "]},
  {"id":"BG-57 the statistics count a command twice","file":"src/stats/index.js","test":"test/background.js","from":"e.background_end === true ? 0 : 1","to":"1","fails":["BG18 "]},
  {"id":"BG-58 the folders worked in count it twice","file":"src/opon/watch/worked-in.js","test":"test/background.js","from":" || ev.background_end === true) continue;","to":") continue;","fails":["BG18 "]},
  {"id":"BG-59 a stripped fixture reads a launch as a pass","file":"src/opon/fixtures/strip.js","test":"test/background.js","from":"'text_unread', 'background',","to":"'text_unread',","fails":["BG19 "]},
  {"id":"BG-60 a stripped fixture masks the file whole, so it is no path","file":"src/opon/fixtures/strip.js","test":"test/background.js","from":"'cwd', 'wrote_since']","to":"'cwd']","fails":["BG19 "]},
  {"id":"BG-61 a shared page shows the file's path","file":"src/render/redact.js","test":"test/background.js","from":"  if (row.wrote_since != null) out.wrote_since = R.path(row.wrote_since); // BG (1.3.0): a path like any other\n","to":"","fails":["BG20 "]},
  {"id":"BG-62 a claim's evidence shows it","file":"src/render/redact.js","test":"test/background.js","from":"  if (out.wrote_since != null) out.wrote_since = R.path(out.wrote_since); // BG (1.3.0)\n","to":"","fails":["BG20 "]},
  {"id":"BG-81 a law finding's lists of commands shown unmasked","file":"src/render/redact.js","test":"test/background.js","from":"  for (const [k, v] of Object.entries(out)) if (Array.isArray(v)) out[k] = v.map((x) => (typeof x === 'string' ? R.text(x) : x));\n","to":"","fails":["BG20 "]},
  {"id":"BG-82 the command and file of a stale pass shown unmasked","file":"src/render/redact.js","test":"test/background.js","from":"  if (out.stale_test_pass) out.stale_test_pass = redactEvidence(out.stale_test_pass, R);\n","to":"","fails":["BG20 "]},
  {"id":"BG-63 the trail page counts an end as a touch","file":"src/render/trail-visual.js","test":"test/background.js","from":"(t.trail || []).filter((r) => !r.background_end).length","to":"(t.trail || []).length","fails":["BG21 "]},
  {"id":"BG-64 the trail page loses a background command's failure","file":"src/render/trail-visual.js","test":"test/background.js","from":"if (row.failed && launches.has(row.call_id)) launches.get(row.call_id).failed = true;","to":"","fails":["BG21 "]},
  {"id":"BG-65 a failure in a later turn not shown on the session's artifact","file":"src/trail/index.js","test":"test/background.js","from":"if (t.background_end && t.failed && sessionArtifacts.has(t.key))","to":"if (false)","fails":["BG17 "]},
  {"id":"BG-66 the intake records no end","file":"src/opon/intake/router.js","test":"test/background.js","from":".filter((e) => s.running.has(e.call))","to":".filter(() => false)","fails":["BG22 "]},
  {"id":"BG-67 a restart forgets what still runs","file":"src/opon/intake/router.js","test":"test/background.js","from":"  for (const r of recs) noteRunning(running, r);\n","to":"","fails":["BG22 "]},
  {"id":"BG-68 the intake records an end twice","file":"src/opon/intake/router.js","test":"test/background.js","from":"    else if (m.detail.background_end === true) running.delete(m.cause_hint);\n","to":"","fails":["BG22 "]},
  {"id":"BG-69 the intake does not name the file written meanwhile","file":"src/opon/intake/router.js","test":"test/background.js","from":"    for (const r of running.values()) if (r.wrote === null) r.wrote = m.target.path;\n","to":"","fails":["BG22 "]},
  {"id":"BG-70 a blocked launch's end a pass, in the intake","file":"src/opon/intake/adapters/claude-code.js","test":"test/background.js","from":"exit_status: e.blocked ? 'blocked' : [","to":"exit_status: [","fails":["BG23 "]},
  {"id":"BG-71 a stopped end not said so, in the intake","file":"src/opon/intake/adapters/claude-code.js","test":"test/background.js","from":"      if (e.status === 'stopped') d.interrupted = true;\n","to":"","fails":["BG23 "]},
  {"id":"BG-72 a sub-agent's background command ends as the agent's own","file":"src/opon/intake/adapters/claude-code.js","test":"test/background.js","from":"cause_hint: e.call, sub_agent: e.sub_agent,","to":"cause_hint: e.call,","fails":["BG23 "]},
  {"id":"BG-73 a background install compared as it starts","file":"src/opon/intake/router.js","test":"test/background.js","from":"      else if (left) { /* BG (1.3.0): still installing; compared at its end, below */ }\n","to":"","fails":["BG24 "]},
  {"id":"BG-74 a background install's change never recorded","file":"src/opon/intake/adapters/claude-code.js","test":"test/background.js","from":"      if (e.packages) d.packages = e.packages; // CF3: an install's change to npm's lock file, whole only now\n","to":"","fails":["BG24 "]},
  {"id":"BG-75 a background command's folder left to the session's end","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"of o.commandStain === true ? ended : [])","to":"of [])","fails":["BG (1.3.0): a background command whose end"]},
  {"id":"BG-76 a moved command listed as it is moved","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (pre && background && ev === 'PostToolUse') pre.background = true; // BG (1.3.0): Claude Code moved it there itself\n","to":"","fails":["BG (1.3.0): a background command whose end"]},
  {"id":"BG-77 a background command excuses a change once its end is known","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"        c.over = BigInt(m.mono_ns);\n        if (c.end === null) c.end = c.over;\n","to":"        c.over = BigInt(m.mono_ns);\n        c.end = c.over;\n","fails":["BG (1.3.0): a background command is named"]},
  {"id":"BG-78 a background command named beside a change long after its end","file":"src/opon/settle/engine.js","test":"test/handshake.js","from":"(c.stays && c.over === null)","to":"c.stays","fails":["BG (1.3.0): a background command is named"]},
  {"id":"BG-79 a background command's end never makes its session idle","file":"src/opon/intake/live.js","test":"test/peer-busy.js","from":"    if (d.background_end === true) w.running.delete(rec.cause_hint);\n    else if","to":"    if","fails":["BG (1.3.0): B's background command ends"]},
  {"id":"BG-80 one command's end makes a session with another still running idle","file":"src/opon/intake/live.js","test":"test/peer-busy.js","from":"w.running.delete(rec.cause_hint);","to":"w.running.clear();","fails":["BG (1.3.0): B's background command ends"]},
  // SC (1.3.0, step 2.3): what a command changed where no watch looked is credited and shown (test/stain-credit.js).
  {"id":"SC-1 the listing's find credits no command","file":"src/opon/settle/engine.js","test":"test/stain-credit.js","from":"if (protocol && fingerprint && key.startsWith('file:')","to":"if (false && key.startsWith('file:')","fails":["SC1"]},
  {"id":"SC-2 a record from before Protocol replays otherwise","file":"src/opon/settle/engine.js","test":"test/stain-credit.js","from":"if (protocol && fingerprint && key.startsWith('file:')","to":"if (fingerprint && key.startsWith('file:')","fails":["SC5"]},
  {"id":"SC-3 two commands at work: the first is credited","file":"src/opon/settle/engine.js","test":"test/stain-credit.js","from":"g.stains.some((x) => x.refs.length > 1) ? UNEXPLAINED : ","to":"","fails":["SC2"]},
  {"id":"SC-4 two commands at work: neither named","file":"src/opon/settle/engine.js","test":"test/stain-credit.js","from":"(disk || g.stains.length || g.moved) && g.attr","to":"(disk || g.moved) && g.attr","fails":["SC2"]},
  {"id":"SC-5 the change does not back a claim","file":"src/opon/settle/engine.js","test":"test/stain-credit.js","from":"if (g.net !== undefined || g.stains.length) changes","to":"if (g.net !== undefined) changes","fails":["SC4"]},
  {"id":"SC-6 the record does not say what happened to the file","file":"src/opon/settle/engine.js","test":"test/stain-credit.js","from":"g.stains.length && !g.realSays.some((v) => DISK.has(v)) ? actionOf(g.stains.map((x) => x.says)) : ","to":"","fails":["SC1"]},
  {"id":"SC-7 the tool call's own write reads as the command's","file":"src/opon/settle/engine.js","test":"test/stain-credit.js","from":"    const direct = glove((v) => CHANGES_A_FILE.has(v));\n    if (direct.length)","to":"    const direct = glove((v) => CHANGES_A_FILE.has(v));\n    if (direct.length && !g.stains.length)","fails":["SC3"]},
  {"id":"SC-8 the other commands at work not recorded","file":"src/opon/intake/router.js","test":"test/stain-credit.js","from":"...(at.length ? { at_work: at } : {})","to":"","fails":["SC6"]},
  {"id":"SC-9 a command in another folder named as at work there","file":"src/opon/intake/router.js","test":"test/stain-credit.js","from":"others.filter(([, p]) => stainHolds(s, p, k))","to":"others","fails":["SC6"]},
  {"id":"SC-10 a file made read as changed","file":"src/opon/intake/router.js","test":"test/stain-credit.js","from":"stained: !pre.files.has(k) ? 'created' : ","to":"stained: ","fails":["SC6"]},
  {"id":"SC-11 the trail has no row for it","file":"src/trail/from-marks.js","test":"test/stain-credit.js","from":"&& CHANGE_KIND[d.stained])","to":"&& false)","fails":["SC7"]},
  {"id":"SC-12 its row counted as the agent's own tool's write","file":"src/trail/from-marks.js","test":"test/stain-credit.js","from":" && r.source !== 'command-stain').map","to":").map","fails":["SC7"]},
  {"id":"SC-13 its row says the Glove saw it","file":"src/trail/from-marks.js","test":"test/stain-credit.js","from":"glove: { status: glovePaths.has(r.path) ? 'saw' : 'saw_nothing' }, sentinel: r.outside","to":"glove: { status: 'saw' }, sentinel: r.outside","fails":["SC7"]},
  {"id":"SC-14 its row says the agent's tool wrote it, by its channel","file":"src/trail/lineage.js","test":"test/stain-credit.js","from":" || e.source === 'command-stain' ? 'disk'","to":" ? 'disk'","fails":["SC7"]},
  {"id":"SC-15 its row does not say what happened, nor who was at work","file":"src/trail/lineage.js","test":"test/stain-credit.js","from":"found by the listings of its command's folder\n      if (e.at_work) trailEntry.at_work = e.at_work;\n","to":"found by the listings of its command's folder\n","fails":["SC7"]},
  {"id":"SC-16 the page does not say how it was found","file":"src/render/html.js","test":"test/stain-credit.js","from":"  if (t.source === 'command-stain') {","to":"  if (false) {","fails":["SC7"]},
  {"id":"SC-17 a file only the listings found counted among the witnesses' edits","file":"src/babalawo/report/index.js","test":"test/stain-credit.js","from":"    if (byListing(o)) {","to":"    if (false) {","fails":["SC8"]},
  {"id":"SC-18 the report does not say more than one command was at work","file":"src/babalawo/report/index.js","test":"test/stain-credit.js","from":"      if (o.attribution !== 'explained') unsure++;\n","to":"","fails":["SC8"]},
  // RM (1.3.0, step 2.4): git's moves credited and shown (test/ref-moves.js).
  {"id":"RM-1 a git move makes no record","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"if (reflog) key = `ref:${m.seq}`;","to":"","fails":["RM1"]},
  {"id":"RM-2 two moves of one ref are one record","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"key = `ref:${m.seq}`","to":"key = `ref:${m.target.path}`","fails":["RM1"]},
  {"id":"RM-3 a record from before Protocol replays otherwise","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"const reflog = protocol && fromGit","to":"const reflog = fromGit","fails":["RM3"]},
  {"id":"RM-4 more than one command at work: the first is credited","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"timed && !peers && refs.length === 1 &&","to":"timed && !peers && refs.length > 0 &&","fails":["RM2"]},
  {"id":"RM-5 a move with no time to go by is credited","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"timed: !reflog.unlogged && !reflog.untimed,","to":"timed: true,","fails":["RM2"]},
  {"id":"RM-6 a move git did not log is credited","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"!reflog.unlogged && !reflog.untimed","to":"!reflog.untimed","fails":["RM2"]},
  {"id":"RM-7 another session named by the router does not stop the credit","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"Boolean(m.detail.sessions) || ","to":"","fails":["RM2"]},
  {"id":"RM-8 another session active then does not stop the credit","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":" || (others !== null && root !== null && times.some((at) => concurrent(others, root, at, grace).some((x) => x !== sessionId)))","to":"","fails":["RM2"]},
  {"id":"RM-9 those at work are not named","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":"g.stains.length || g.moved) && g.attr","to":"g.stains.length) && g.attr","fails":["RM2"]},
  {"id":"RM-10 an MCP tool at work is credited as a command","file":"src/opon/settle/engine.js","test":"test/ref-moves.js","from":" && commandCalls.has(refs[0])","to":"","fails":["RM2"]},
  {"id":"RM-11 the report counts a git move as a file change","file":"src/babalawo/report/index.js","test":"test/ref-moves.js","from":"    if (byGit(o)) {","to":"    if (false) {","fails":["RM3"]},
  {"id":"RM-12 the report does not say how many moves a command made","file":"src/babalawo/report/index.js","test":"test/ref-moves.js","from":"      if (o.attribution === 'explained') moved.credited++;\n","to":"","fails":["RM3"]},
  {"id":"RM-13 the trail has no row for a move","file":"src/trail/from-marks.js","test":"test/ref-moves.js","from":"if (m.source === 'git' && isObject(d.reflog) && t.kind === 'file')","to":"if (false)","fails":["RM4"]},
  {"id":"RM-14 a move is not put in its command's turn","file":"src/trail/from-marks.js","test":"test/ref-moves.js","from":"e.turn_id = own || (","to":"e.turn_id = (","fails":["RM4"]},
  {"id":"RM-15 the row names the witnesses wrongly","file":"src/trail/from-marks.js","test":"test/ref-moves.js","from":"if (r.type === 'ref_move') r.witnesses","to":"if (false) r.witnesses","fails":["RM4"]},
  {"id":"RM-16 the page does not say what git recorded","file":"src/render/html.js","test":"test/ref-moves.js","from":"  if (t.reflog) {","to":"  if (false) {","fails":["RM4"]},
  {"id":"RM-17 a shared page shows git's words unmasked","file":"src/render/redact.js","test":"test/ref-moves.js","from":"  if (row.reflog != null) out.reflog","to":"  if (false) out.reflog","fails":["RM4"]},
  {"id":"RM-18 the commands at work are not on the mark","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"...(mine.length ? { at_work: mine.map(([k]) => k) } : {})","to":"","fails":["RM5"]},
  {"id":"RM-19 a command that ended before the last reading is named","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"      s.atWork.delete(k);\n","to":"","fails":["RM5"]},
  {"id":"RM-20 a command that ended is still read as at work","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"    else c.to = at;\n    atWork.set","to":"    atWork.set","fails":["RM5"]},
  {"id":"RM-21 a time in the future is gone by","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"!(at <= now && mine.length","to":"!(mine.length","fails":["RM6"]},
  {"id":"RM-22 a time that cannot be right is not named","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"...(by.untimed ? { untimed: true } : {})","to":"","fails":["RM6"]},
  {"id":"RM-23 a session at work in another worktree of the repository is not named","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"...(peers.length ? { sessions: peers } : {})","to":"","fails":["RM7"]},
  {"id":"RM-24 a session elsewhere is named for a ref it does not share","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":" && x.file && t.rsAt && t.rsAt.has(x.file)","to":"","fails":["RM7"]},
  // CL (1.3.0, 23 Dec 2026): the ways of saying a run passed that no list held (test/claim-corpus.js).
  {"id":"CLR-1 a full count is not read as a pass","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"    FULL_COUNT,\n","to":"","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-2 a count with some missing is read as a pass","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"\\k<all>","to":"\\d+","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-3 gates and checks that passed are not read","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"    GATES_PASS,\n","to":"","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-4 checks still awaited are read as passed","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"(?<!\\b(?:when|once|if|until|unless)\\b[^.!?;,]{0,60})","to":"","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-5 a part of the checks is read as all of them","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"|(?!all\\b|each\\b)\\w+ of the","to":"","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-6 no gates passed is read as a pass","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"(?:no|none of|neither of","to":"(?:zzz","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-7 a test that failed, then passed, is not read","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"    FAILED_THEN_PASSED,\n","to":"","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-8 a flaky test is read as a pass","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"(?!\\s+(?:\\d+|\\w+)\\s+times?\\b)","to":"","fails":["the law gate reads every corpus sentence"]},
  {"id":"CLR-9 an expected count is read as a pass","file":"src/reconcile/verification-claim.js","test":"test/claim-corpus.js","from":"expect(?:s|ed|ing)?","to":"expect","fails":["the law gate reads every corpus sentence"]},
  // NP and IR (1.3.0, 22 Dec 2026): a pipe where a file should be; a settings file install cannot read.
  {"id":"NP-1 a pipe is opened before it is looked at, which ends the write of a program waiting on it","file":"src/store/no-wait.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  if (st) plain(p, st);\n","to":"","fails":["NP3: "]},
  {"id":"NP-2 the open file is not looked at again, so a pipe swapped in is read as an empty file","file":"src/store/no-wait.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"    return { fd, st: plain(p, fs.fstatSync(fd)) };\n","to":"    return { fd, st: fs.fstatSync(fd) };\n","fails":["NP4: "]},
  {"id":"NP-3 only a pipe is refused, so a device is read without end","file":"src/store/no-wait.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  if (!st.isFile()) throw notRegular(p, st);\n  return st;\n","to":"  if (st.isFIFO()) throw notRegular(p, st);\n  return st;\n","fails":["NP2: "]},
  {"id":"NP-4 a pipe opened to write to is said as fs says it, not as what it is","file":"src/store/no-wait.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"    if (st && !st.isFile() && !st.isDirectory()) throw notRegular(p, st);\n","to":"","fails":["NP22: ","NP23: "]},
  {"id":"NP-5 a folder at a file's path is said to be no regular file, not as fs says it","file":"src/store/no-wait.js","test":"test/named-pipes.js","from":"  if (st.isDirectory()) throw isFolder();\n","to":"","fails":["NP1: "]},
  {"id":"NP-6 writeFileNow keeps the old text's end","file":"src/store/no-wait.js","test":"test/named-pipes.js","from":"(append ? C.O_APPEND : C.O_TRUNC)","to":"(append ? C.O_APPEND : 0)","fails":["NP24: "]},
  {"id":"NP-7 the starter opens a settings file as fs does, so a pipe there holds every hook","file":"src/runtime/orunmila-start.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  const st = fs.statSync(p); // a pipe is never opened: that would wake a program that waits to write to it\n  if (!st.isFile() && !st.isDirectory()) throw irregular(p);\n  const fd = openFor(p, C.O_RDONLY);\n","to":"  const fd = fs.openSync(p, 'r');\n","fails":["NP10: "]},
  {"id":"NP-8 the starter appends its note as fs does, so a pipe there holds the hook","file":"src/runtime/orunmila-start.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  const fd = openFor(p, C.O_WRONLY | C.O_CREAT | C.O_APPEND, mode);\n","to":"  const fd = fs.openSync(p, 'a', mode);\n","fails":["NP33: "]},
  {"id":"NP-9 the verifier opens its files as fs does","file":"src/verify/session.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  plain(fs.statSync(file));\n  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));\n","to":"  const fd = fs.openSync(file, 'r');\n","fails":["NP28: "]},
  {"id":"NP-10 a redaction list that cannot be read hides nothing and says nothing","file":"src/render/redact.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return [];\n","to":"    return [];\n","fails":["NP7: ","NP30: ","NP31: "]},
  {"id":"NP-11 a file that stops a command is Node's to print, with a stack","file":"bin/orunmila.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"    if (!e || (e.code !== 'EREDACT' && e.code !== 'ENOTREG')) throw e;\n","to":"    throw e;\n","fails":["NP30: "]},
  {"id":"NP-12 the dashboard ends on a page it cannot make","file":"bin/dashboard.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  try {\n    answer(req, res);\n  } catch (e) {\n","to":"  answer(req, res);\n  try {\n    void 0;\n  } catch (e) {\n","fails":["NP31: "]},
  {"id":"NP-13 status says nothing of a .env it cannot read","file":"bin/orunmila.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  if (envUnread.length) console.log(","to":"  if (false) console.log(","fails":["NP29: "]},
  {"id":"NP-14 a .env that is a pipe passes as one that can be read","file":"src/opon/intake/leak-check.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"      if (!fs.statSync(p).isDirectory()) fs.closeSync(openNow(p).fd);\n","to":"      fs.accessSync(p, fs.constants.R_OK);\n","fails":["NP29: "]},
  {"id":"NP-15 a pipe the user names on the command line is refused","file":"bin/orunmila.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"const readNamed = (p) => fs.readFileSync(p, 'utf8');","to":"const readNamed = (p) => readFileNow(p, 'utf8');","fails":["NP32: "]},
  {"id":"NP-16 a transcript that cannot be read stops the hook that reads it","file":"src/capture/transcript.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  let text;\n  try {\n    text = readFileNow(transcriptPath, 'utf8');\n  } catch {\n    return []; // NP: there, and not to be read (a pipe, no permission): no line, and the hook goes on\n  }\n  return parseLines(text);\n","to":"  return parseLines(readFileNow(transcriptPath, 'utf8'));\n","fails":["NP18: "]},
  {"id":"NP-17 a laws file that could not be read is said to be no JSON","file":"src/laws/load.js","test":"test/named-pipes.js","platforms":["darwin","linux"],"from":"  } catch (e) {\n    return { entries: [], errors: [`${filePath}: could not be read (${e.message})`], present: true }; // NP: a pipe, or no permission\n  }\n","to":"  } catch {\n    text = '';\n  }\n","fails":["NP8: "]},
  {"id":"IR-1 install looks at the settings file only once it has written to Orunmila's home","file":"bin/orunmila.js","test":"test/install-events.js","from":"  if (!readAgentConfig(adapter, p)) return; // IR (1.3.0): before anything is written, by every route\n","to":"","fails":["IR1: a settings file install cannot read as JSON (a comment)","IR1: a settings file install cannot read as JSON (text cut short)"]},
  {"id":"IR-2 a settings file it may not read is taken for an empty one","file":"bin/orunmila.js","test":"test/install-events.js","platforms":["darwin","linux"],"from":"    return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? { settings: {} } : { settings: null, why: `could not be read (${e.code || e.message})` };\n","to":"    return void e, { settings: {} };\n","fails":["IR2: ","IR5: "]},
  {"id":"IR-3 a byte order mark makes a settings file unreadable","file":"bin/orunmila.js","test":"test/install-events.js","from":"    text = readFileNow(p, 'utf8').replace(/^\\uFEFF/, ''); // a byte order mark, as PowerShell writes one\n","to":"    text = readFileNow(p, 'utf8');\n","fails":["IR3: ","IR4: "]},
  {"id":"IR-4 a list is taken for a settings object","file":"bin/orunmila.js","test":"test/install-events.js","from":"    if (v && typeof v === 'object' && !Array.isArray(v)) return { settings: v };\n","to":"    if (v && typeof v === 'object') return { settings: v };\n","fails":["IR1: a settings file install cannot read as JSON (a list)"]},
  {"id":"IR-5 an empty settings file is refused","file":"bin/orunmila.js","test":"test/install-events.js","from":"  if (!text.trim()) return { settings: {} };\n","to":"","fails":["IR3: "]},
  {"id":"IR-6 status reads a settings file it cannot parse as one with no hooks, and says nothing","file":"bin/orunmila.js","test":"test/install-events.js","from":"    const unread = ls.adapter.hookless ? null : configAt(ls.configPath).why;\n","to":"    const unread = null;\n","fails":["IR5: "]},
  {"id":"IR-7 uninstall passes over a settings file it cannot read","file":"bin/orunmila.js","test":"test/install-events.js","from":"    const { settings, why } = configAt(p);\n    if (!settings) {\n      console.log(`${adapter.label}: ${p} ${why}, so it was left as it is; remove","to":"    const { why } = configAt(p);\n    const settings = readJson(p, {});\n    if (!settings) {\n      console.log(`${adapter.label}: ${p} ${why}, so it was left as it is; remove","fails":["IR4: "]},
];

function copyRepo(root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-mutants-'));
  fs.cpSync(root, dir, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) || src === root });
  return dir;
}

const DEFAULT_SUITE = 'test/secure.js';
const suiteOf = (m) => m.test || DEFAULT_SUITE;
// F47 (LD404): a mutant runs here unless it names platforms and this is not one of them.
const runsOn = (m, platform = process.platform) => !Array.isArray(m.platforms) || m.platforms.includes(platform);
const shortId = (m) => m.id.split(' ')[0];

const SUITE_TIMEOUT_MS = 300000; // MG1: one suite run's limit; a mutant that hangs its suite is caught, never waited on

// MG2 (LD230): the command runs in a process group of its own under this launcher. When the command ends,
// when it times out (SIGTERM to the group, SIGKILL a second later), and when the launcher itself gets
// SIGTERM, SIGINT or SIGHUP, the whole group is killed: no process the command started outlives it. MG2b (LD410): the
// second between a timeout's SIGTERM and its SIGKILL is kept even when the command dies at once. A launcher inside the
// group (the gate's own, when the gate runs under this one, as test/mutation-gate.js runs it) acts on that SIGTERM by
// killing its suite's group; a SIGKILL sent the moment the command died stopped it first, held off by as little as 3 ms,
// and the suite and its child lived on (run 46306885934, macOS node 18). The exit is reported once the second is up,
// or at once when the command ended on its own. MG3 (LD239):
// a process that leaves the group (spawned detached, or setsid) is reached by its environment: the command runs
// with ORUNMILA_MG_RUN holding every enclosing launcher's tag and this one's, and after each group kill every
// process whose ORUNMILA_MG_RUN names this tag is killed too (macOS: ps -E; Linux: /proc/<pid>/environ). MG4: a
// process that leaves the group and clears its environment is reached by its place in the process tree
// (scripts/mg-tree.js): the launcher tracks its descendants, by pid and start time, every 200 ms, before each kill, and
// (a node suite) from scripts/mg-preload.js at the suite's exit, while its children are still its own; on Linux the
// launcher is a subreaper when python3 can make it one, so every orphan comes back to it. Not reached, and declared by
// the gate's last line (reach()): a process run as another user. A timeout is reported on fd 3.
// Each way of reaching a process is a layer (LAYERS); the gate runs them all, and each test runs only the one it proves,
// so no layer's test passes on another layer's work.
const LAYERS = ['group', 'tag', 'exit', 'poll', 'reaper'];
const LAUNCHER = `'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const [ms, lib, layers, cmd, ...args] = process.argv.slice(1);
const on = new Set(layers.split(','));
const tree = require(path.join(lib, 'mg-tree.js'));
const TAG = process.pid + '-' + Date.now();
const KEY = 'ORUNMILA_MG_RUN';
const tags = [...(process.env[KEY] ? process.env[KEY].split(',') : []), TAG].join(',');
const treeFile = path.join(os.tmpdir(), 'orunmila-mg-' + TAG + '.tree');
const pre = on.has('exit') && (cmd === process.execPath || path.basename(cmd) === 'node');
const argv = pre ? ['--require', path.join(lib, 'mg-preload.js'), ...args] : args;
const env = { ...process.env, [KEY]: tags };
if (pre) env.ORUNMILA_MG_TREE = treeFile;
const c = spawn(cmd, argv, { detached: true, stdio: ['ignore', 'inherit', 'inherit'], env });
const group = (sig) => { try { process.kill(on.has('group') ? -c.pid : c.pid, sig); } catch (e) { void e; } };
const treeOn = on.has('exit') || on.has('poll') || on.has('reaper');
const tracked = new Map();
const look = () => { if (!treeOn) return; try { tree.track(tree.table(), [process.pid], tracked); } catch (e) { void e; } };
const poll = on.has('poll') ? setInterval(look, 200) : null;
const reap = () => { if (!treeOn) return; for (let i = 0; i < 5; i++) { let t; try { t = tree.table(); } catch (e) { return; } tree.track(t, [process.pid], tracked); const left = tree.live(t, tracked).filter((p) => p !== process.pid); if (!left.length) return; for (const p of left) { try { process.kill(p, 'SIGKILL'); } catch (e) { void e; } } } };
const fromPreload = () => { if (!pre) return; try { tree.readTracked(fs.readFileSync(treeFile, 'utf8'), tracked); } catch (e) { void e; } try { fs.rmSync(treeFile, { force: true }); } catch (e) { void e; } };
const mine = (v) => v.startsWith(KEY + '=') && v.slice(KEY.length + 1).split(',').includes(TAG);
function tagged() {
  const out = [];
  if (process.platform === 'darwin') {
    for (const row of execFileSync('ps', ['-axww', '-E', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\\n')) {
      const t = row.trim().split(/\\s+/);
      if (t.slice(1).some(mine)) out.push(Number(t[0]));
    }
  } else if (process.platform === 'linux') {
    for (const d of fs.readdirSync('/proc')) {
      if (!/^[0-9]+$/.test(d)) continue;
      try { if (fs.readFileSync('/proc/' + d + '/environ', 'utf8').split('\\0').some(mine)) out.push(Number(d)); } catch (e) { void e; }
    }
  }
  return out.filter((p) => p !== process.pid);
}
const sweep = () => { if (!on.has('tag')) return; for (let i = 0; i < 5; i++) { let left = []; try { left = tagged(); } catch (e) { return; } if (!left.length) return; for (const p of left) { try { process.kill(p, 'SIGKILL'); } catch (e) { void e; } } } };
const end = () => {
  clearInterval(poll);
  fromPreload();
  look();
  group('SIGKILL');
  sweep();
  reap();
};
let timedOut = false;
let hard = null;
let exited = null;
const done = () => {
  end();
  if (timedOut) fs.writeSync(3, 'timeout');
  process.exit(exited.code === null ? 128 + (os.constants.signals[exited.sig] || 0) : exited.code);
};
const t = setTimeout(() => {
  timedOut = true;
  look();
  group('SIGTERM');
  hard = setTimeout(() => { hard = null; look(); group('SIGKILL'); if (exited) done(); }, 1000);
}, Number(ms));
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { end(); process.exit(1); });
c.on('error', (e) => { process.stderr.write(String(e) + '\\n'); process.exit(127); });
c.on('exit', (code, sig) => {
  clearTimeout(t);
  exited = { code, sig };
  if (hard) look();
  else done();
});`;

// MG4, Linux: python3 makes the launcher a subreaper (prctl PR_SET_CHILD_SUBREAPER, 36, kept across exec), then
// runs it, so a process whose parent ends is reparented to the launcher, not to pid 1, and is found as its descendant.
const SUBREAPER_PY = 'import ctypes, os, sys\nctypes.CDLL(None).prctl(36, 1, 0, 0, 0)\nos.execv(sys.argv[1], sys.argv[1:])';
let subreaperOk;
/** True on Linux when python3 can make a process a subreaper (probed once). */
function subreaper() {
  if (process.platform !== 'linux') return false;
  if (subreaperOk === undefined) {
    const r = spawnSync('python3', ['-c', 'import ctypes, sys\nsys.exit(0 if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0) == 0 else 1)'], { stdio: 'ignore' });
    subreaperOk = r.status === 0;
  }
  return subreaperOk;
}

/** MG4: what the launcher cannot reach on this machine, printed as the gate's last line. */
function reach() {
  const user = 'not reached: a process run as another user (the gate kills only as the user it runs as)';
  if (process.platform === 'linux' && subreaper()) {
    return `reach: every process the suites start, by its group, its environment tag or its place in the process tree (the launcher is a subreaper, so orphans come back to it); ${user}.`;
  }
  if (process.platform === 'darwin' || process.platform === 'linux') {
    return `reach: every process the suites start, by its group, its environment tag or its place in the process tree (read at a node suite's exit, before each kill and every 200 ms); ${user}; nor one that leaves its group and clears its environment and whose parent, other than a node suite, ends less than 200 ms after starting it.`;
  }
  return `reach: the suites' process groups only (no process table is read on ${process.platform}); ${user}; nor one that leaves its suite's group.`;
}

/**
 * Run `cmd args` under LAUNCHER (MG2) with the reach `layers` (MG4; all of them by default); returns
 * { status, signal, stdout, stderr, error, timedOut }. A command killed by a signal exits 128 plus its number.
 * test/mutation-gate.js runs the gate itself this way.
 */
function spawnGroupSync(cmd, args, { cwd, env = process.env, timeoutMs = SUITE_TIMEOUT_MS, maxBuffer = 64 * 1024 * 1024, layers = LAYERS } = {}) {
  const launch = ['-e', LAUNCHER, String(timeoutMs), __dirname, layers.join(','), cmd, ...args];
  const [exe, argv] = layers.includes('reaper') && subreaper() ? ['python3', ['-c', SUBREAPER_PY, process.execPath, ...launch]] : [process.execPath, launch];
  const r = spawnSync(exe, argv, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer,
    stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    timeout: timeoutMs + 30000, // a backstop for the launcher; its SIGTERM still kills the group
    killSignal: 'SIGTERM',
  });
  const timedOut = (r.output && r.output[3]) === 'timeout' || Boolean(r.error && r.error.code === 'ETIMEDOUT');
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error, timedOut };
}

/** Run one suite in `dir`; returns its exit status, the titles that passed and failed, and whether it timed out. */
function runSuite(dir, suite, timeoutMs = SUITE_TIMEOUT_MS, layers = LAYERS) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orunmila-mutant-home-'));
  const r = spawnGroupSync('node', [path.join(dir, suite)], { cwd: dir, env: { ...process.env, ORUNMILA_HOME: home }, timeoutMs, layers });
  fs.rmSync(home, { recursive: true, force: true });
  if (r.timedOut) return { status: r.status, passed: [], failed: [], timedOut: true, stderr: r.stderr };
  // The runner prints one line per test: a coloured PASS or FAIL, two spaces, the title.
  const lines = (r.stdout || '')
    .split('\n')
    // eslint-disable-next-line no-control-regex -- strips the runner's ANSI colour codes
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
  const titled = (word) => lines.filter((l) => l.startsWith(word + '  ')).map((l) => l.slice(word.length + 2));
  // F46: under each FAIL line the runner (test/helpers.js runAll) prints the failure's message and stack, indented six
  // spaces, on stdout: each FAIL line with the indented lines after it, kept only when it has any.
  const said = [];
  lines.forEach((l, i) => {
    if (!l.startsWith('FAIL  ')) return;
    let j = i + 1;
    while (j < lines.length && lines[j].startsWith('      ')) j++;
    if (j > i + 1) said.push(lines.slice(i, j).join('\n'));
  });
  return { status: r.status, passed: titled('PASS'), failed: titled('FAIL'), said, stderr: r.stderr };
}

/**
 * Run the gate over a copy of `root` with `mutants`, printing through `log`;
 * returns the exit code (0 = every mutant failed as predicted). test/mutation-gate.js
 * runs it on a tiny synthetic repo. A suite run past `suiteTimeoutMs` (MG1) is
 * killed: unmutated, it fails the baseline; mutated, the mutant broke the suite,
 * so it is killed, and the line says it timed out.
 *
 * F45 (LD400): with `baselineOnly`, only the baseline runs, every suite to its end however many fail, each failure
 * followed by what its suite printed under each FAIL line (F46: the runner writes an assertion's message there, on
 * stdout, not to stderr, so F45's stderr alone showed nothing in run 46239651310) and the last lines it wrote to
 * stderr; no mutant runs. CI runs this on Linux, so every suite that fails only inside the gate shows in one run, not
 * one per release attempt.
 *
 * F47 (LD404): a mutant named for other platforms is listed as not run, after its snippet check, and counts for nothing;
 * the baseline runs the suites of the mutants that run here. With none for this platform the gate fails at once.
 */
function runGate({ root = ROOT, mutants = MUTANTS, log = console.log, suiteTimeoutMs = SUITE_TIMEOUT_MS, layers = LAYERS, baselineOnly = false } = {}) {
  const here = mutants.filter((m) => runsOn(m));
  const elsewhere = mutants.filter((m) => !runsOn(m));
  const notRun = elsewhere.length ? `; ${elsewhere.length} not run on ${process.platform}: ${elsewhere.map(shortId).join(', ')}` : '';
  if (!here.length) {
    log(`ERROR  no mutant runs on ${process.platform} (${mutants.length} named${elsewhere.length ? ', each for another platform' : ''})`);
    log('\nmutation gate: FAIL');
    log(reach());
    return 1;
  }
  const dir = copyRepo(root);
  let ok = true;
  try {
    // Every suite a mutant that runs here names must be fully green unmutated, or a mutant
    // could look killed by a test that was failing anyway.
    const suites = [...new Set(here.map(suiteOf))];
    const secs = `${Math.round(suiteTimeoutMs / 1000)} s`;
    for (const suite of suites) {
      const base = runSuite(dir, suite, suiteTimeoutMs, layers);
      let fail = null;
      if (base.timedOut) fail = `baseline: FAIL (${suite}, unmutated: timed out after ${secs})`;
      else if (base.status !== 0 || base.failed.length || !base.passed.length) {
        fail = `baseline: FAIL (${suite}, unmutated: exit ${base.status}, ${base.passed.length} passed, ${base.failed.length} failed${base.failed.length ? ': ' + base.failed.join('; ') : ''})`;
      }
      if (!fail) continue;
      log(fail);
      if (!baselineOnly) return 1;
      ok = false;
      if (base.said && base.said.length) log(`  what ${suite} printed under each failure:\n${base.said.join('\n')}`);
      const tail = (base.stderr || '').trimEnd().split('\n').slice(-40).join('\n');
      if (tail) log(`  stderr of ${suite}, its last lines:\n${tail}`);
    }
    if (baselineOnly) {
      log(ok ? `baseline: every test passes (${suites.length} suite(s))` : `\nbaseline: FAIL (${suites.length} suite(s) run)`);
      return ok ? 0 : 1;
    }
    log(`baseline: every test passes (${suites.length} suite(s): ${suites.join(', ')})`);
    for (const m of mutants) {
      const p = path.join(dir, m.file);
      const orig = fs.readFileSync(p, 'utf8');
      const hits = orig.split(m.from).length - 1;
      if (hits !== 1) {
        log(`ERROR  ${m.id}: its snippet occurs ${hits} times in ${m.file}, not once`);
        ok = false;
        continue;
      }
      if (!runsOn(m)) {
        log(`not run  ${m.id} (its code runs only on ${m.platforms.join(', ')}; this is ${process.platform})`);
        continue;
      }
      fs.writeFileSync(p, orig.replace(m.from, () => m.to));
      const run = runSuite(dir, suiteOf(m), suiteTimeoutMs, layers);
      fs.writeFileSync(p, orig);
      if (run.timedOut) {
        log(`killed  ${m.id} (timed out after ${secs}: the suite never ended)`);
        continue;
      }
      const failed = run.failed;
      const survived = m.fails.filter((name) => !failed.some((f) => f.startsWith(name)));
      if (survived.length) {
        log(`SURVIVED  ${m.id}: still passing: ${survived.join('; ')}`);
        ok = false;
      } else {
        log(`killed  ${m.id} (${failed.length} test(s) failed)`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  log(ok ? `\nmutation gate: PASS (${here.length} mutants, all killed as predicted${notRun})` : `\nmutation gate: FAIL${notRun}`);
  log(reach());
  return ok ? 0 : 1;
}

// BJ1 (LD326): the judge's install switch (src/opon/intake/switches.js) and `intake run` reading it.
MUTANTS.push(
  {
    id: 'BJ1-1 the environment no longer wins over the switch',
    file: 'src/opon/intake/switches.js',
    test: 'test/judge-switch.js',
    from: "  if (v === '1' || v === '0') return { on: v === '1', from: 'environment' };\n",
    to: '',
    fails: ['BJ1: the switch is off with no file', 'BJ1: intake run follows the switch'],
  },
  {
    id: 'BJ1-2 turning the judge on or off drops the other switches',
    file: 'src/opon/intake/switches.js',
    test: 'test/judge-switch.js',
    from: 'const next = problem ? { judge: on === true } : { ...obj, judge: on === true };',
    to: 'const next = { judge: on === true };',
    fails: ['BJ1: the switch is off with no file'],
  },
  {
    id: 'BJ1-3 intake run ignores the switch (the environment alone, as before BJ1)',
    file: 'bin/orunmila.js',
    test: 'test/judge-switch.js',
    from: '      judge: judge.on, //',
    to: "      judge: process.env.ORUNMILA_JUDGE_LIVE === '1', //",
    fails: ['BJ1: intake run follows the switch'],
  },
  // Q42 (LD328): the header's extra watched folders, written by the router and read by the engine's witness status.
  {
    id: 'Q42-1 the engine ignores the watched extra folders',
    file: 'src/opon/settle/engine.js',
    test: 'test/watch-extra.js',
    from: 'if (g.target && g.target.outside && !inWatchedExtra(g.target.path, g.first)) return',
    to: 'if (g.target && g.target.outside) return',
    fails: ['Q42: replay reads an outside file'],
  },
  {
    id: 'Q42-2 a folder name that only starts the same counts as inside',
    file: 'src/opon/settle/engine.js',
    test: 'test/watch-extra.js',
    from: "p.startsWith(x.endsWith('/') ? x : x + '/')",
    to: 'p.startsWith(x)',
    fails: ['Q42: replay reads an outside file'],
  },
  {
    id: 'Q42-3 the header never names the extra folders',
    file: 'src/opon/intake/router.js',
    test: 'test/watch-extra.js',
    from: '...(extras.length ? { watch_extra: extras } : {})',
    to: '...{}',
    fails: ['Q42: the header lists the extra folders'],
  },
  // PM2a (LD329): the update log; F18: the schemas it and verify read ship with the package.
  {
    id: 'PM2a-1 the update log is read without its schemas',
    file: 'src/opon/ledger/updates.js',
    test: 'test/updates-log.js',
    from: 'const errors = s[want](r);',
    to: 'const errors = [];',
    fails: ['PM2a: an edited line breaks the chain'],
  },
  {
    id: 'PM2a-2 an update that breaks its schema is written',
    file: 'src/opon/ledger/updates.js',
    test: 'test/updates-log.js',
    from: 'if (errors.length) return { ok: false, reason: `the update record',
    to: 'if (false) return { ok: false, reason: `the update record',
    fails: ['PM2a: an update that does not fit its schema'],
  },
  {
    id: 'PM2a-3 a broken update log is extended',
    file: 'src/opon/ledger/updates.js',
    test: 'test/updates-log.js',
    from: 'if (!log.ok) throw new Error(`the update log',
    to: 'if (false) throw new Error(`the update log',
    fails: ['PM2a: an edited line breaks the chain'],
  },
  {
    id: 'F18-1 the package ships without the schemas',
    file: 'package.json',
    test: 'test/updates-log.js',
    from: '    "spec/",\n',
    to: '',
    fails: ['F18 (LD329)'],
  },
  // AT1a (LD330): a peer's busy notes on the overlapped mark, read by overlap.js and the engine.
  {
    id: 'AT1-1 the engine reads busy windows with no lag grace',
    file: 'src/opon/settle/engine.js',
    test: 'test/attribute-overlap.js',
    from: "concurrent(others, root, t, grace, p)",
    to: "concurrent(others, root, t, 0n, p)",
    fails: ['AT1 (LD330): while B is busy, or inside the grace'],
  },
  {
    id: 'AT1-2 a first note of idle counts the peer idle from the start',
    file: 'src/opon/intake/overlap.js',
    test: 'test/overlap.js',
    from: "if (span.busy === null) span.busy = [{ from: '0', to: d.busy ? null : at }];",
    to: "if (span.busy === null) span.busy = d.busy ? [{ from: '0', to: null }] : [];",
    fails: ['AT1 (LD330): a peer whose overlapped marks carry busy'],
  },
  {
    id: 'AT1-3 busy notes are ignored (every peer busy all along, as before AT1)',
    file: 'src/opon/intake/overlap.js',
    test: 'test/attribute-overlap.js',
    from: "&& busyAt(s, t, g))",
    to: "&& true)",
    fails: ['AT1 (LD330; LD300 (3)): a change while B is open but idle'],
  },
  {
    id: 'AT1-4 a mark without a busy note forgets the windows',
    file: 'src/opon/intake/overlap.js',
    test: 'test/overlap.js',
    from: 'span.busy = i >= 0 ? spans[i].busy : null;',
    to: 'span.busy = null;',
    fails: ['AT1 (LD330): a note repeating the state changes nothing'],
  },
  // AT1b (LD330): the live intake writes the busy notes, behind ORUNMILA_PEER_BUSY=1.
  {
    id: 'AT1b-1 a turn\'s end never makes a peer idle',
    file: 'src/opon/intake/live.js',
    test: 'test/peer-busy.js',
    from: "else if (rec.says === 'ended' && t.kind === 'turn') w.busy = w.stays || w.running.size > 0;",
    to: "else if (rec.says === 'ended' && t.kind === 'turn') w.busy = true;",
    fails: ["AT1b: B prompts and its turn ends before A's command"],
  },
  {
    id: 'AT1b-2 work left running is not noticed',
    file: 'src/opon/intake/live.js',
    test: 'test/peer-busy.js',
    from: "    else if (leavesWorkRunning(rec)) w.stays = true;\n",
    to: "",
    fails: ['AT1b: B leaves a command running in the background'],
  },
  {
    id: 'AT1b-3 a call after a turn ended counts only until the next turn ends',
    file: 'src/opon/intake/live.js',
    test: 'test/peer-busy.js',
    from: '      if (w.seen) w.stays = true; // a call after its turn ended\n',
    to: '',
    fails: ['AT1b: B leaves a command running in the background'],
  },
  {
    id: 'AT1b-4 a restart never tells a pair already named the state again',
    file: 'src/opon/intake/live.js',
    test: 'test/peer-busy.js',
    from: "        else if (near && peerBusy && told(into, about) !== about.work.busy) receive(overlapMark(into, about));\n",
    to: "",
    fails: ["AT1b: after a restart, a pair already named is told the peer's state again"],
  },
  {
    id: 'AT1b-5 a change of state is never told',
    file: 'src/opon/intake/live.js',
    test: 'test/peer-busy.js',
    from: '} else if (moved && peerBusy) tell(st);',
    to: '}',
    fails: ["AT1b: B prompts and its turn ends before A's command"],
  },
  {
    id: 'AT1b-6 the router drops its peerBusy option',
    file: 'src/opon/intake/router.js',
    test: 'test/peer-busy.js',
    from: 'peerBusy: o.peerBusy === true,',
    to: 'peerBusy: false,',
    fails: ['AT1b: the router passes its peerBusy option'],
  },
  {
    id: 'AT1b-7 intake run ignores ORUNMILA_PEER_BUSY',
    file: 'bin/orunmila.js',
    test: 'test/peer-busy.js',
    from: '      peerBusy: peerBusy.on, //', // PB1: the switch now read by peerBusyOn
    to: '      peerBusy: false, //',
    fails: ['AT1b, PB1: intake run writes the busy notes'],
  },
  {
    id: 'AT1b-8 the launch agent does not keep ORUNMILA_PEER_BUSY',
    file: 'src/opon/intake/launch-agent.js',
    test: 'test/launch-agent.js',
    from: ", 'ORUNMILA_ASYNC_START', 'ORUNMILA_PEER_BUSY', 'ORUNMILA_UPDATES'",
    to: ", 'ORUNMILA_ASYNC_START', 'ORUNMILA_UPDATES'", // PM2c2 (LD333) added keys after it
    fails: ['LA3 (LD290)'],
  },
  // PM2b (LD331): the starter in Orunmila's home, and the copy of the package it runs.
  {
    id: 'PM2b-1 install writes the path of the copy that ran it, as before PM2b',
    file: 'bin/orunmila.js',
    test: 'test/starter.js',
    from: "const hookFor = (rel) => require('../src/runtime/install').hookCommand(orunmilaHome(), rel);",
    to: "const hookFor = (rel) => `node \"${path.join(__dirname, '..', ...rel.split('/'))}\"`;",
    fails: ["PM2b: installed from npx's cache", 'PM2b: with the cache cleared'],
  },
  {
    id: "PM2b-2 the starter drops the script's exit code",
    file: 'src/runtime/orunmila-start.js',
    test: 'test/starter.js',
    from: 'process.exit(r.status === null ? 1 : r.status);',
    to: 'process.exit(0);',
    fails: ['PM2b: the starter passes the payload'],
  },
  {
    id: 'PM2b-3 the starter runs any script it is given',
    file: 'src/runtime/orunmila-start.js',
    test: 'test/starter.js',
    from: 'if (!SCRIPTS.has(rel)) fail(',
    to: 'if (false) fail(',
    fails: ['PM2b: the starter refuses'],
  },
  {
    id: 'PM2b-4 the starter takes any text in current as a folder',
    file: 'src/runtime/orunmila-start.js',
    test: 'test/starter.js',
    from: 'if (!NAME.test(version)) fail(',
    to: 'if (false) fail(',
    fails: ['PM2b: the starter refuses'],
  },
  {
    id: 'PM2b-5 the version folder is named by the version alone',
    file: 'src/runtime/install.js',
    test: 'test/starter.js',
    from: 'const folder = `${version}_${fingerprintOf(from, files).slice(0, 12)}`;',
    to: 'const folder = version;',
    fails: ["PM2b: installed from npx's cache"],
  },
  {
    id: "PM2b-6 status does not follow the starter to the script it runs",
    file: 'bin/orunmila.js',
    test: 'test/starter.js',
    from: 'else if (path.basename(s) === STARTER) {',
    to: 'else if (false) {',
    fails: ['PM2b: orunmila status names a hook whose starter is gone'],
  },
  // PM2c1 (LD332): orunmila update, the registry, the integrity hash, the self-check and the switch.
  {
    id: 'PM2c1-1 a download is kept whatever its integrity',
    file: 'src/runtime/update.js',
    test: 'test/update.js',
    from: 'if (!matches(tgz, integrity)) return {',
    to: 'if (false) return {',
    fails: ['PM2c1: a download whose integrity'],
  },
  {
    id: 'PM2c1-2 the switch does not wait for a held session',
    file: 'src/runtime/update.js',
    test: 'test/update.js',
    from: 'if (await held()) {',
    to: 'if (false) {',
    fails: ['PM2c1: while a session is held'],
  },
  {
    id: "PM2c1-3 the self-check does not read the new CLI's version",
    file: 'src/runtime/update.js',
    test: 'test/update.js',
    from: "if (v.status !== 0 || String(v.stdout).trim() !== version) return",
    to: 'if (v.status !== 0) return',
    fails: ['PM2c1: a version whose self-check fails'],
  },
  {
    id: 'PM2c1-4 a switch is not recorded',
    file: 'src/runtime/update.js',
    test: 'test/update.js',
    from: "  recordUpdate(home, { from, to: latest, integrity, self_check: 'pass', switched: true, publisher: identity });\n",
    to: '',
    fails: ['PM2c1: a newer version offered'],
  },
  {
    id: 'PM2c1-5 the same version counts as newer',
    file: 'src/runtime/update.js',
    test: 'test/update.js',
    from: 'compareVersions(latest, from) <= 0',
    to: 'compareVersions(latest, from) < 0',
    fails: ['PM2c1: a newer version offered'],
  },
  {
    id: 'PM2c1-6 the unpacker lets a path leave the package',
    file: 'src/runtime/untar.js',
    test: 'test/update.js',
    from: "if (rel.split('/').some((seg) => seg === '..' || seg === '.')) throw",
    to: 'if (false) throw',
    fails: ['PM2c1: the unpacker'],
  },
  // PM2c2 (LD333): the daily update check and its switch.
  {
    id: 'PM2c2-1 the starter checks every hook, not once a day',
    file: 'src/runtime/orunmila-start.js',
    test: 'test/update-auto.js',
    from: '    if (Date.now() - last < 24 * 60 * 60 * 1000) return;\n',
    to: '',
    fails: ['PM2c2: with the switch on, a hook through the starter'],
  },
  {
    id: 'PM2c2-2 the starter checks with the switch off',
    file: 'src/runtime/orunmila-start.js',
    test: 'test/update-auto.js',
    from: '    if (!on) return;\n',
    to: '',
    fails: ['PM2c2: with the switch on, a hook through the starter'],
  },
  {
    id: 'PM2c2-3 update --auto runs with the switch off',
    file: 'bin/orunmila.js',
    test: 'test/update-auto.js',
    from: "    if (!require('../src/opon/intake/switches').updatesOn(process.env, home).on) return;\n",
    to: '',
    fails: ['PM2c2: update --auto does nothing'],
  },
  {
    id: 'PM2c2-4 update --auto runs beside another',
    file: 'bin/orunmila.js',
    test: 'test/update-auto.js',
    from: '        if (Date.now() - fs.statSync(lock).mtimeMs < 30 * 60 * 1000) return; // another update runs\n',
    to: '',
    fails: ['PM2c2: update --auto does nothing'],
  },
  {
    id: 'PM2c2-5 the intake never starts the daily check',
    file: 'bin/orunmila.js',
    test: 'test/update-auto.js',
    from: 'if (updatesOn(process.env, home).on && daily.due(home)) daily.startUpdate(home);',
    to: 'void 0;',
    fails: ['PM2c2: intake run says whether'],
  },
  {
    id: 'PM2c2-6 the environment does not win over the updates switch',
    file: 'src/opon/intake/switches.js',
    test: 'test/update-auto.js',
    from: "  if (v === '0' || v === '1') return { on: v === '1', from: 'environment' };\n  const { obj, problem } = readObject(home);\n  if (!problem && typeof obj.updates === 'boolean')",
    to: "  const { obj, problem } = readObject(home);\n  if (!problem && typeof obj.updates === 'boolean')",
    fails: ['PM2c2: the updates switch is off'],
  },
  {
    id: 'PM2c2-7 the launch agent drops the update keys',
    file: 'src/opon/intake/launch-agent.js',
    test: 'test/launch-agent.js',
    from: ", 'ORUNMILA_UPDATES', 'ORUNMILA_REGISTRY',\n",
    to: ",\n",
    fails: ['LA3 (LD290)'],
  },
  // PM2c3 (LD334): the intake through the starter, and its move onto a switched version.
  {
    id: 'PM2c3-1 the intake moves while a session is held',
    file: 'bin/orunmila.js',
    test: 'test/intake-update.js',
    from: " || router.held().length) return;",
    to: ') return;',
    fails: ['PM2c3: once current names a new version'],
  },
  {
    id: 'PM2c3-2 the intake never moves onto a switched version',
    file: 'bin/orunmila.js',
    test: 'test/intake-update.js',
    from: 'if (cur === ownFolder || ',
    to: 'if (true || ',
    fails: ['PM2c3: once current names a new version'],
  },
  {
    id: 'PM2c3-3 intake start runs the copy that started it',
    file: 'bin/orunmila.js',
    test: 'test/intake-update.js',
    from: 'spawn(process.execPath, intakeArgv(home), {',
    to: "spawn(process.execPath, [__filename, 'intake', 'run'], {",
    fails: ['PM2c3: once current names a new version'],
  },
  {
    id: 'PM2c3-4 the plist ignores the arguments it is given',
    file: 'src/opon/intake/launch-agent.js',
    test: 'test/intake-update.js',
    from: "[node, ...(Array.isArray(args) && args.length ? args : [script, 'intake', 'run'])]",
    to: "[node, script, 'intake', 'run']",
    fails: ['PM2c3: the launch agent runs the intake through the starter'],
  },
  {
    id: 'PM2c3-5 intake agent install does not name the starter',
    file: 'bin/orunmila.js',
    test: 'test/intake-update.js',
    platforms: ['darwin'], // F47 (LD404): the plist is written on macOS only; elsewhere install refuses before reading args
    from: 'args: intakeArgv(home) }); // PM2c3 (LD334)',
    to: '}); // PM2c3 (LD334)',
    fails: ['PM2c3: the launch agent runs the intake through the starter'],
  },
  // PM1 (LD335): every npm route, run and checked.
  {
    id: "PM1-1 the route's copy is never removed",
    file: 'scripts/install-routes.js',
    test: 'test/install-routes.js',
    from: '  for (const x of route.clear(m)) fs.rmSync(x, { recursive: true, force: true });\n',
    to: '',
    fails: ['PM1 (LD335)'],
  },
  {
    id: 'PM1-2 install names the copy that ran it (PM2b undone), seen on every route',
    file: 'bin/orunmila.js',
    test: 'test/install-routes.js',
    from: "const hookFor = (rel) => require('../src/runtime/install').hookCommand(orunmilaHome(), rel);",
    to: "const hookFor = (rel) => `node \"${path.join(__dirname, '..', ...rel.split('/'))}\"`;",
    fails: ['PM1 (LD335)'],
  },
  // F19 (LD336): install over this home's starter hooks is an upgrade; over another copy's, it refuses first.
  {
    id: 'F19-1 installing over this home\'s starter hooks is refused as a second install',
    file: 'bin/orunmila.js',
    test: 'test/starter.js',
    from: 'if (capturing && existing.length && !upgrade) {',
    to: 'if (capturing && existing.length) {',
    fails: ['F19 (LD336): install again, from a newer copy'],
  },
  {
    id: 'F19-2 a refused install copies and switches first (as before F19)',
    file: 'bin/orunmila.js',
    test: 'test/starter.js',
    from: 'if (capturing && existing.length && !upgrade) {',
    to: 'if (false) {',
    fails: ["F19 (LD336): an install refused because another copy's hooks"],
  },
  {
    id: "F19-3 any copy's hooks count as this home's starter",
    file: 'bin/orunmila.js',
    test: 'test/starter.js',
    from: 'return (at >= 0 && words[at] === thisStarter) || ownScript(e.command, root) !== null;',
    to: 'return at >= 0;',
    fails: ["F19 (LD336): an install refused because another copy's hooks"],
  },
  // PM4 (LD337): the README gives every route's install line.
  {
    id: 'PM4-1 the guide drops the dev-dependency route',
    file: 'docs/GUIDE.md',
    test: 'test/install-routes.js',
    from: 'npm install -D orunmila                  # then: npx orunmila install\n',
    to: '',
    fails: ['PM4 (LD337, DOC5)'],
  },
  // W2b (LD338): the intake kept running, and started at login on Windows. (No mutant makes the keeper restart after a
  // stop asked for: it would never end, and its suite would only time out.)
  {
    id: 'W2b-1 the keeper ends after any exit',
    file: 'bin/orunmila.js',
    test: 'test/intake-keep.js',
    from: '      if (r.status === 0) {\n        console.log(\'orunmila intake keep: the intake stopped as asked; keeping it ends\');',
    to: '      if (true) {\n        console.log(\'orunmila intake keep: the intake stopped as asked; keeping it ends\');',
    fails: ['W2b: intake keep starts the intake again'],
  },
  {
    id: 'W2b-2 the Startup script shows a console window',
    file: 'src/opon/intake/startup-win.js',
    test: 'test/intake-keep.js',
    from: '`sh.Run ${vb(command)}, 0, False`',
    to: '`sh.Run ${vb(command)}, 1, False`',
    fails: ['W2b: the Startup script runs node'],
  },
  {
    id: "W2b-3 the Startup script drops the intake's switches",
    file: 'src/opon/intake/startup-win.js',
    test: 'test/intake-keep.js',
    from: '    ...set.map((k) => `env(${vb(k)}) = ${vb(env[k])}`),\n',
    to: '',
    fails: ['W2b: the Startup script runs node', 'W2b: intake agent install on Windows'],
  },
  {
    id: 'W2b-4 intake agent install on Windows takes the macOS path',
    file: 'bin/orunmila.js',
    test: 'test/intake-keep.js',
    from: "if (sub === 'agent' && (process.env.ORUNMILA_AGENT_PLATFORM || process.platform) === 'win32') {",
    to: 'if (false) {',
    fails: ['W2b: intake agent install on Windows'],
  },
  {
    id: 'W2b-5 a kept intake moving onto an update starts its own copy instead of exiting 75',
    file: 'bin/orunmila.js',
    test: 'test/intake-keep.js',
    from: " || process.env.ORUNMILA_KEPT === '1') process.exit(75);",
    to: ') process.exit(75);',
    fails: ['W2b with PM2c3: a kept intake moving onto an update'],
  },
  // MR1b2 (LD339): the claims block's changed: lines, file claims and mentions in the Ọpọ́n.
  {
    id: "MR1b2-1 the block's changed: lines are not file claims",
    file: 'src/opon/corroborate/claims.js',
    test: 'test/claims-block-engine.js',
    from: "if (changed.length) out.push({ claim: 'block',",
    to: "if (false) out.push({ claim: 'block',",
    fails: ["MR1b2: a claimed mark's block", 'MR1b2: replayed'],
  },
  {
    id: "MR1b2-2 the block's paths are not mentions",
    file: 'src/opon/corroborate/claims.js',
    test: 'test/claims-block-engine.js',
    from: ', ...blockChanged(mark)])]; // MR1b2',
    to: '])]; // MR1b2',
    fails: ["MR1b2: a claimed mark's block", 'MR1b2: replayed'],
  },
  {
    id: 'MR1b2-3 a block in text that could not be confirmed is read',
    file: 'src/opon/corroborate/claims.js',
    test: 'test/claims-block-engine.js',
    from: 'const block = text === null ? null : parseClaimsBlock(text);',
    to: 'const block = parseClaimsBlock(mark.detail.text);',
    fails: ["MR1b2: a claimed mark's block"],
  },
  // MR1b1 (LD339): the prompt hook asks the agent for the claims block, behind ORUNMILA_CLAIMS_BLOCK=1.
  {
    id: 'MR1b1-1 the agent is never asked for the block',
    file: 'src/capture/core.js',
    test: 'test/claims-block.js',
    from: "if (process.env.ORUNMILA_CLAIMS_BLOCK === '1') answer.hookSpecificOutput =",
    to: 'if (false) answer.hookSpecificOutput =',
    fails: ['MR1b1 (LD339'],
  },
  {
    id: 'MR1b1-2 the agent is asked with the switch off',
    file: 'src/capture/core.js',
    test: 'test/claims-block.js',
    from: "if (process.env.ORUNMILA_CLAIMS_BLOCK === '1') answer.hookSpecificOutput =",
    to: "if (process.env.ORUNMILA_CLAIMS_BLOCK !== 'x') answer.hookSpecificOutput =",
    fails: ['MR1b1 (LD339'],
  },
  // MR1b3 (LD339): the agent's not done: lines in the session report.
  {
    id: 'MR1b3-1 the report lists no not done: line',
    file: 'src/babalawo/report/index.js',
    test: 'test/claims-block-engine.js',
    from: '    for (const text of b ? b.not_done : []) not_done.push({ turn: m.turn, text });\n',
    to: '',
    fails: ['MR1b3 (LD339)'],
  },
  {
    id: 'MR1b3-2 a claim that could not be confirmed is read for the report',
    file: 'src/babalawo/report/index.js',
    test: 'test/claims-block-engine.js',
    from: " || m.detail.claim_unconfirmed === true) continue;\n    const b = parseClaimsBlock",
    to: ') continue;\n    const b = parseClaimsBlock',
    fails: ['MR1b3 (LD339)'],
  },
  {
    id: 'MR1b3-3 the text report leaves the not done: line out',
    file: 'src/babalawo/report/index.js',
    test: 'test/claims-block-engine.js',
    from: 'if (rep.not_done && rep.not_done.length) out.push(',
    to: 'if (false) out.push(',
    fails: ['MR1b3 (LD339)'],
  },
  // DOC3 (LD340): the phase's surfaces brought up to date, each held by a test.
  {
    id: 'DOC3-1 the dashboard card drops the witness gap',
    file: 'bin/dashboard.js',
    test: 'test/dashboard.js',
    from: "        ${s.witnesses ? `<div class=\"s-narrative\">${esc(s.witnesses.sentence)}</div>` : ''}\n",
    to: '',
    fails: ['DOC3 (LD340)'],
  },
  {
    id: 'DOC3-2 spec/README.md drops a schema row',
    file: 'spec/README.md',
    test: 'test/spec.js',
    from: '| `update.schema.json` |',
    to: '| update schema |',
    fails: ['DOC3 (LD340)'],
  },
  {
    id: 'DOC3-3 SKILL.md drops the Babaláwo',
    file: 'SKILL.md',
    test: 'test/docs-surfaces.js',
    from: '| install | `npx orunmila install` | `npx orunmila install --with-gate` | `npx orunmila install --intake`, then `npx orunmila install --with-judge` |',
    to: '| install | `npx orunmila install` | `npx orunmila install --with-gate` | |',
    fails: ['DOC3 (LD340)'],
  },
  // SR1 (LD347): a record an intake older than Q40 wrote: the report counts the law gate's raw marks, never 0.
  {
    id: "SR1-1 the judge's zero counts win over the raw marks",
    file: 'src/babalawo/report/index.js',
    test: 'test/law-gate-odu.js',
    from: 'if (session && session.law_gate && (session.law_gate.checked || !gateMarks)) {',
    to: 'if (session && session.law_gate) {',
    fails: ['SR1: an odù log written by an intake older than Q40'],
  },
  // DOC4 (LD348): the phase's last surfaces brought up to date, held by test/docs-surfaces.js.
  {
    id: 'DOC4-1 the help drops intake keep',
    file: 'bin/orunmila.js',
    test: 'test/docs-surfaces.js',
    from: '  orunmila intake run|start|status|stop|keep      the intake server',
    to: '  orunmila intake run|start|status|stop           the intake server',
    fails: ['DOC4 (LD348): the help names every intake subcommand'],
  },
  {
    id: 'DOC4-2 SECURITY.md forgets the pipe on Windows',
    file: 'SECURITY.md',
    test: 'test/docs-surfaces.js',
    from: '  Unix socket in `~/.orunmila/intake/` (on Windows, a named pipe with a fresh\n  name at each start, published in `~/.orunmila/intake/address`) and on\n',
    to: '  Unix socket in `~/.orunmila/intake/` and on\n',
    fails: ['DOC4 (LD348): the README no longer says'],
  },
  // MR7, PB1, UD1 (O's word, 2026-11-27, with Q38): the log guard and the peer's busy notes on by default, the daily
  // update check turned on by a user's install.
  {
    id: 'MR7-1 the default is off',
    file: 'src/opon/intake/switches.js',
    test: 'test/tamper-log.js',
    from: ": { on: true, from: 'default' });",
    to: ": { on: false, from: 'default' });",
    fails: ['MR7: logGuardOn is on unless'],
  },
  {
    id: 'MR7-2 intake run ignores the log guard',
    file: 'bin/orunmila.js',
    test: 'test/tamper-log.js',
    from: '      guard: logGuard.on, //',
    to: '      guard: false, //',
    fails: ["MR7: intake run guards every session's raw log"],
  },
  {
    id: 'PB1-1 peerBusyOn reads the log guard variable',
    file: 'src/opon/intake/switches.js',
    test: 'test/peer-busy.js',
    from: 'onUnlessZero(env && env.ORUNMILA_PEER_BUSY)',
    to: 'onUnlessZero(env && env.ORUNMILA_LOG_GUARD)',
    fails: ['PB1: peerBusyOn is on unless'],
  },
  {
    id: 'PB1-2 a 0 no longer turns a switch off',
    file: 'src/opon/intake/switches.js',
    test: 'test/peer-busy.js',
    from: "(v === '0' || v === '1' ? { on: v === '1', from: 'environment' }",
    to: "(v === '1' ? { on: v === '1', from: 'environment' }",
    fails: ['AT1b, PB1: intake run writes the busy notes'],
  },
  {
    id: 'UD1-1 install never turns the daily check on',
    file: 'bin/orunmila.js',
    test: 'test/update-auto.js',
    from: "if (require('../src/opon/intake/switches').setUpdatesDefault(orunmilaHome()).written) {",
    to: 'if (false) {',
    fails: ['UD1: a plain install turns the daily check on'],
  },
  {
    id: 'UD1-2 install overwrites a choice already made',
    file: 'src/opon/intake/switches.js',
    test: 'test/update-auto.js',
    from: "if (problem || typeof obj.updates === 'boolean') return { written: false",
    to: 'if (problem) return { written: false',
    fails: ['UD1: a plain install turns the daily check on'],
  },
  // F20: `orunmila watch` crashed on its first tick once the event log held a disk watcher's row (session_id null), or
  // when it read a report the Stop hook was still writing.
  {
    id: "F20-1 watch takes the disk watcher's null session id",
    file: 'bin/orunmila.js',
    test: 'test/hooks.js',
    from: "for (const e of all) if (typeof e.session_id === 'string' && e.session_id) sessions.add(e.session_id);",
    to: 'for (const e of all) sessions.add(e.session_id);',
    fails: ["F20: watch keeps running when the event log holds the disk watcher's rows"],
  },
  {
    id: 'F20-2 watch reads reports with no allowance for one half-written',
    file: 'bin/orunmila.js',
    test: 'test/hooks.js',
    from: 'listSessionReports(sessionId, { onUnreadable })',
    to: 'listSessionReports(sessionId)',
    fails: ['F20: watch keeps running past a report caught half-written'],
  },
  {
    id: 'F20-3 watch names an unreadable report on every tick',
    file: 'bin/orunmila.js',
    test: 'test/hooks.js',
    from: '        if (told.has(key)) return;\n',
    to: '',
    fails: ['F20: watch keeps running past a report caught half-written'],
  },
  {
    id: 'F20-4 watch skips an unreadable report in silence',
    file: 'bin/orunmila.js',
    test: 'test/hooks.js',
    from: '        console.error(`orunmila watch: the report ${key} could not be read yet',
    to: '        String(`orunmila watch: the report ${key} could not be read yet',
    fails: ['F20: watch keeps running past a report caught half-written'],
  },
  // CV1 (the in-house dev, LD344 §1.1): the Graph tab as a flowchart on a canvas, zoomed and scrolled both ways.
  {
    id: 'CV1-1 a link ends at the dot, not at its box',
    file: 'src/render/graph2d.js',
    test: 'test/graph2d.js',
    from: 'const x1 = port(s), x2 = t.box.x, mid',
    to: 'const x1 = port(s), x2 = t.x - t.r, mid',
    fails: ["G2D, CV1: a link leaves from its column's right edge"],
  },
  {
    id: 'CV1-2 every arrow points right, whichever way the link went',
    file: 'src/render/graph2d.js',
    test: 'test/graph2d.js',
    from: "        if (s !== a) arrow = 'start';\n",
    to: '',
    fails: ['CV1: an arrow points the way the link went'],
  },
  {
    id: 'CV1-3 zoom has no limits',
    file: 'src/render/graph2d.js',
    test: 'test/graph2d.js',
    from: 'const next = clamp(scale * factor, lo, hi);',
    to: 'const next = scale * factor;',
    fails: ['CV1: zooming keeps the point under the cursor still'],
  },
  {
    id: 'CV1-4 zoom about the corner, not the cursor',
    file: 'src/render/graph2d.js',
    test: 'test/graph2d.js',
    from: 'return { x: wx - (wx - vb.x) * k, y: wy - (wy - vb.y) * k, w: vb.w * k, h: vb.h * k };',
    to: 'return { x: vb.x, y: vb.y, w: vb.w * k, h: vb.h * k };',
    fails: ['CV1: zooming keeps the point under the cursor still'],
  },
  {
    id: 'CV1-5 the pan never stops at the edge, so the page never scrolls on',
    file: 'src/render/graph2d.js',
    test: 'test/graph2d.js',
    from: 'const y = clamp(vb.y + dy, content.y0 - vb.h / 2, Math.max(content.y0 - vb.h / 2, content.y1 - vb.h / 2));',
    to: 'const y = vb.y + dy;',
    fails: ["CV1: the camera pans both ways, and at the picture's edge"],
  },
  {
    id: 'CV1-6 the first view blows a small picture up',
    file: 'src/render/graph2d.js',
    test: 'test/graph2d.js',
    from: 'const scale = Math.min((opts && opts.maxScale) || 1.25, view.width / Math.max(1, content.width));',
    to: 'const scale = view.width / Math.max(1, content.width);',
    fails: ["CV1: the camera fits the picture's width to the canvas"],
  },
  {
    id: 'CV1-7 a narrow picture sits against the left',
    file: 'src/render/graph2d.js',
    test: 'test/graph2d.js',
    from: 'return { x: Math.min(0, (content.width - w) / 2), y: 0, w, h: view.height / scale };',
    to: 'return { x: 0, y: 0, w, h: view.height / scale };',
    fails: ["CV1: the camera fits the picture's width to the canvas"],
  },
  {
    id: 'CV1-8 the canvas holds back all but 60 rows a level again',
    file: 'src/render/trail-visual.js',
    test: 'test/graph2d.js',
    from: '{ cap: Infinity, search: graphSearch, width: 960 }',
    to: '{ cap: 60, search: graphSearch, width: 960 }',
    fails: ["G2D: the trail page's Graph tab uses the levels"],
  },
  // DOC5 (the in-house dev, LD344 §1.2): the help sends a reader to the guide as well as the README.
  {
    id: 'DOC5-1 the help names only the README',
    file: 'bin/orunmila.js',
    test: 'test/docs-surfaces.js',
    from: 'README.md (the way in) · docs/GUIDE.md (every lens, law, switch and limit) · known issues',
    to: 'README.md · known issues',
    fails: ['DOC5 (LD358): the help sends a reader to the guide'],
  },
);

// V1 (Phase 7, test 29): verify checks the odù log whenever the folder holds one.
MUTANTS.push(
  {
    id: 'V1-1 an odù may point to marks that do not exist',
    file: 'src/verify/session.js',
    test: 'test/verify-odu.js',
    from: 'const missing = r.mark_seqs.find((s) => !seqs.has(s));',
    to: 'const missing = undefined;',
    fails: ['V1 test 29: an odù edited to list a mark that does not exist'],
  },
  {
    id: 'V1-2 an odù is never checked against its schema',
    file: 'src/verify/session.js',
    test: 'test/verify-odu.js',
    from: "odu: [load('odu.schema.json'), 'odù'],",
    to: "odu: [() => [], 'odù'],",
    fails: ['V1: an odù that is not a valid record of its kind'],
  },
  {
    id: 'V1-3 the odù header may name another raw log',
    file: 'src/verify/session.js',
    test: 'test/verify-odu.js',
    from: 'if (!head || r.raw_header !== head.hash) return broken(1,',
    to: 'if (!head) return broken(1,',
    fails: ['V1: an odù that is not a valid record of its kind'],
  },
  {
    id: 'V1-4 a broken odù chain reads intact when no footer names it',
    file: 'src/verify/session.js',
    test: 'test/verify-odu.js',
    from: "if (!chain.ok && !chain.cut) return broken(chain.line, chainWords(chain.reason, chain.line, 'odù log', 1));",
    to: '',
    fails: ['V1: one odù line edited after it was written'],
  },
  {
    id: 'V1-5 the odù records go uncounted',
    file: 'src/verify/session.js',
    test: 'test/verify-odu.js',
    from: '...(odus.present ? { odus: odus.odus } : {}),',
    to: '',
    fails: ['V1: an untouched session with an odù log'],
  },
);

// SP1 (Phase 7, brief v4 lines 703-709): the spec as a standalone v1 document, its field reference made from the schemas.
MUTANTS.push(
  {
    id: 'SP1-1 the field reference leaves out the shared shapes',
    file: 'scripts/spec-fields.js',
    test: 'test/spec.js',
    from: 'if (definitions && Object.keys(definitions).length) {',
    to: 'if (false) {',
    fails: ['SP1: every property of every schema'],
  },
  {
    id: 'SP1-2 the field reference stops at the top level',
    file: 'scripts/spec-fields.js',
    test: 'test/spec.js',
    from: "rows.push({ path: p, type: typeOf(sub), required: how === 'rule' ? (required.has(name) ? 'in this rule' : 'no') : required.has(name) ? 'yes' : 'no', what: sub && sub.description, source: sub && sub.$comment, how });\n    walk(sub, p, rows, rules, how);",
    to: "rows.push({ path: p, type: typeOf(sub), required: how === 'rule' ? (required.has(name) ? 'in this rule' : 'no') : required.has(name) ? 'yes' : 'no', what: sub && sub.description, source: sub && sub.$comment, how });",
    fails: ['SP1: every property of every schema'],
  },
  {
    id: 'SP1-3 the field reference skips the rules\' then and else branches',
    file: 'scripts/spec-fields.js',
    test: 'test/spec.js',
    from: "for (const k of ['then', 'else']) walk(node[k], prefix, rows, rules, 'rule');",
    to: '',
    fails: ['SP1: every property of every schema'],
  },
  {
    id: 'SP1-4 a schema changes and the field reference is not made again',
    file: 'spec/mark.schema.json',
    test: 'test/spec.js',
    from: '"description": "The tool\'s name, on both marks of a tool call;',
    to: '"description": "The name of the tool, on both marks of a tool call;',
    fails: ['SP1: spec/FIELDS.md is exactly what'],
  },
  {
    id: 'SP1-5 the spec no longer says it stays open',
    file: 'spec/README.md',
    test: 'test/spec.js',
    from: 'These formats and the verifier stay open in every future version of Orunmila: never paid, gated or closed.',
    to: 'These formats are open today.',
    fails: ['SP1: the README states the versioning rule'],
  },
);

// SP1b (Phase 7, test 27): the quarantine log's format published, and verify checking every line of it by its kind.
MUTANTS.push(
  {
    id: 'SP1b-1 a quarantine line that breaks its schema reads intact',
    file: 'src/verify/session.js',
    test: 'test/verify-odu.js',
    from: 'const qProblem = quarantine.ok ? quarantineProblem(quarantine) : null;',
    to: 'const qProblem = null;',
    fails: ['SP1b: every line of the quarantine log is checked against its schema'],
  },
  {
    id: 'SP1b-2 the quarantine header is checked as a record',
    file: 'src/verify/session.js',
    test: 'test/verify-odu.js',
    from: "quarantine_header: [load('quarantine-header.schema.json'), 'quarantine log header'],",
    to: "quarantine_header: [load('quarantine.schema.json'), 'quarantine log header'],",
    fails: ['SP1b: every line of the quarantine log is checked against its schema'],
  },
);

// F26 (Phase 7, found by EU1): the stripper keeps exact capture's read extent, so a stripped session's relevance holds.
MUTANTS.push(
  {
    id: 'F26-1 read_range dropped to placeholders again',
    file: 'src/opon/fixtures/strip.js',
    test: 'test/strip.js',
    from: "if (READ_RANGE_KEYS.has(rk)) r[keep(rk)] = plain ? rv : stripValue(rv);",
    to: "if (READ_RANGE_KEYS.has(rk)) r[ph('a', rk)] = plain ? rv : stripValue(rv);",
    fails: ["F26: an exact-capture read's read_range keeps its counts"],
  },
  {
    id: 'F26-2 a read_range key off the list is kept by name',
    file: 'src/opon/fixtures/strip.js',
    test: 'test/strip.js',
    from: "else r[ph('a', rk)] = rv === null ? rv : stripValue(rv);",
    to: 'else r[rk] = rv;',
    fails: ["F26: an exact-capture read's read_range keeps its counts"],
  },
  {
    id: 'F26-3 a listed read_range key keeps its text raw (found by the cold check)',
    file: 'src/opon/fixtures/strip.js',
    test: 'test/strip.js',
    from: "if (READ_RANGE_KEYS.has(rk)) r[keep(rk)] = plain ? rv : stripValue(rv);",
    to: 'if (READ_RANGE_KEYS.has(rk)) r[keep(rk)] = rv;',
    fails: ['F26 (its cold check): a listed read_range key holding text'],
  },
  {
    id: 'F26-4 a read_range that is not an object is copied through (found by the cold check)',
    file: 'src/opon/fixtures/strip.js',
    test: 'test/strip.js',
    from: "else if (k === 'read_range' && v && typeof v === 'object' && !Array.isArray(v)) {",
    to: "else if (k === 'read_range' && (typeof v !== 'object' || Array.isArray(v))) o[k] = v;\n      else if (k === 'read_range' && v && typeof v === 'object' && !Array.isArray(v)) {",
    fails: ['F26 (its cold check): a listed read_range key holding text'],
  },
);

// EU1 (Phase 7, test 47): the kept commands' output shapes against the published 0.2.4's.
MUTANTS.push({
  id: 'EU1-1 the shape comparison loses nothing whatever is lost',
  file: 'scripts/compat-shapes.js',
  test: 'test/compat-shapes.js',
  from: "return !(x.endsWith(':null') && paths.has(p));",
  to: 'return false;',
  fails: ['EU1: the comparison sees a lost field'],
});

// F28 (Phase 7, EU2): install over an earlier version's hooks that name this copy's own files is an upgrade.
MUTANTS.push(
  {
    id: "F28-1 hooks naming this copy's own files are another copy again",
    file: 'bin/orunmila.js',
    test: 'test/upgrade-install.js',
    from: "return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? { rel: rel.split(path.sep).join('/'), rest: words.slice(at + 1) } : null;",
    to: 'return null;',
    fails: ["F28: install over hooks an earlier version wrote, naming this copy's own files"],
  },
  {
    id: 'F28-2 a file outside this copy counts as its own',
    file: 'bin/orunmila.js',
    test: 'test/upgrade-install.js',
    from: "return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? {",
    to: 'return rel ? {',
    fails: ['F28: hooks that name a different copy are still refused'],
  },
);

// VC1 (Phase 7, test 60, LD372): the live path's detail.vcs, behind ORUNMILA_VCS_MARKS=1.
MUTANTS.push(
  {
    id: 'VC1-1 detail.vcs written with the switch off',
    file: 'src/opon/intake/adapters/claude-code.js',
    test: 'test/adapter-claude-code.js',
    from: 'if (ctx.vcs === true && !failed) {',
    to: 'if (!failed) {',
    fails: ['VC1 (LD372): no detail.vcs with the switch off'],
  },
  {
    id: 'VC1-2 a failed command carries detail.vcs',
    file: 'src/opon/intake/adapters/claude-code.js',
    test: 'test/adapter-claude-code.js',
    from: 'if (ctx.vcs === true && !failed) {',
    to: 'if (ctx.vcs === true) {',
    fails: ['VC1 (LD372): no detail.vcs with the switch off'],
  },
  {
    id: 'VC1-3 detail.vcs read from the excerpt, not the whole output',
    file: 'src/opon/intake/adapters/claude-code.js',
    test: 'test/adapter-claude-code.js',
    from: 'const vcs = deriveVcsEvents(f.command(input), out);',
    to: 'const vcs = deriveVcsEvents(f.command(input), out.slice(0, EXCERPT));',
    fails: ['test 60: git status -sb, then gh pr list'],
  },
  {
    id: 'VC1-4 the router never passes the switch',
    file: 'src/opon/intake/router.js',
    test: 'test/intake-router.js',
    from: "ended, vcs: o.vcsMarks === true, turnText", // S5a: the call names the Interrupt's turn text after it
    to: "ended, vcs: false, turnText",
    fails: ['test 60 at the router (VC1, LD372)'],
  },
  {
    id: 'VC1-5 the launch agent drops the switch',
    file: 'src/opon/intake/launch-agent.js',
    test: 'test/launch-agent.js',
    from: "  'ORUNMILA_HOME', 'ORUNMILA_VCS_MARKS', ",
    to: "  'ORUNMILA_HOME', ",
    fails: ['LA3 (LD290)'],
  },
);

// T66 (Phase 7, test 66, LD373): the gate never blocks a turn capture is still writing (ORUNMILA_GATE_FROM_MARKS=1).
MUTANTS.push(
  {
    id: 'T66-1 the gate blocks a turn capture is still writing',
    file: 'src/laws/gate.js',
    test: 'test/gate-from-marks.js',
    from: 'if (res.blocking.length && open > 0) {',
    to: 'if (false) {',
    fails: ['test 66: the gate runs while capture is still writing the turn'],
  },
  {
    id: 'T66-2 a turn with nothing blocking is skipped too',
    file: 'src/laws/gate.js',
    test: 'test/gate-from-marks.js',
    from: 'if (res.blocking.length && open > 0) {',
    to: 'if (open > 0) {',
    fails: ['test 66: the gate runs while capture is still writing the turn'],
  },
  {
    id: 'T66-3 the gate is never told of an open call',
    file: 'src/laws/gate.js',
    test: 'test/gate-from-marks.js',
    from: 'open = openCalls(t.marks).length;',
    to: 'open = 0;',
    fails: ['test 66: the gate runs while capture is still writing the turn'],
  },
  {
    id: 'T66-4 an answered call reads as open',
    file: 'src/opon/gate/turn-marks.js',
    test: 'test/gate-from-marks.js',
    from: "m.says === 'started' && !done.has(m.cause_hint)",
    to: "m.says === 'started'",
    fails: ['T66: openCalls names the tool calls'],
  },
  {
    id: 'T66-5 the skip is not counted',
    file: 'src/laws/gate.js',
    test: 'test/gate-from-marks.js',
    from: " || s.skipped_capture_writing || s.skipped_no_law",
    to: " || s.skipped_no_law",
    fails: ['test 66: the gate runs while capture is still writing the turn'],
  },
);

// T32 (Phase 7, test 32, LD374): a flooded Sentinel drops the rest of the flood and names it in one gap.
MUTANTS.push(
  {
    id: 'T32-1 the Sentinel never drops, whatever its limit',
    file: 'src/opon/intake/sentinel.js',
    test: 'test/intake-sentinel.js',
    from: 'if (!prev && w.pending.size >= maxPending) {',
    to: 'if (false) {',
    fails: ['test 32: a Sentinel flooded past its limit'],
  },
  {
    id: 'T32-2 a gap for every dropped path',
    file: 'src/opon/intake/sentinel.js',
    test: 'test/intake-sentinel.js',
    from: 'if (!w.dropping) gap(root, `changes under',
    to: 'gap(root, `changes under',
    fails: ['test 32: a Sentinel flooded past its limit'],
  },
  {
    id: 'T32-3 a second flood is never named',
    file: 'src/opon/intake/sentinel.js',
    test: 'test/intake-sentinel.js',
    from: 'if (!w.pending.size) w.dropping = false;',
    to: 'void 0;',
    fails: ['test 32: a Sentinel flooded past its limit'],
  },
  {
    id: 'T32-4 the router never passes the limit',
    file: 'src/opon/intake/router.js',
    test: 'test/intake-sentinel.js',
    from: 'maxPending: o.sentinelMaxPending,',
    to: 'maxPending: undefined,',
    fails: ['test 32 at the router (T32, LD374)'],
  },
  {
    id: 'T32-5 the launch agent drops the limit',
    file: 'src/opon/intake/launch-agent.js',
    test: 'test/launch-agent.js',
    from: "'ORUNMILA_VCS_MARKS', 'ORUNMILA_SENTINEL_MAX_PENDING', ",
    to: "'ORUNMILA_VCS_MARKS', ",
    fails: ['LA3 (LD290)'],
  },
);

// R50 (Phase 7, test 50, LD375): the comparison of a stripped fixture with its raw recording at the odù level.
MUTANTS.push(
  {
    id: 'R50-1 conflicts are not compared',
    file: 'scripts/relevance.js',
    test: 'test/relevance.js',
    from: "for (const k of ['odu', 'conflicts', 'verdicts', 'session']) {",
    to: "for (const k of ['odu', 'verdicts', 'session']) {",
    fails: ['R50 (F29, a stated limit)'],
  },
  {
    id: "R50-2 a witness's exit statuses are not compared",
    file: 'scripts/relevance.js',
    test: 'test/relevance.js',
    from: "`${w}:${s.status}:${(s.says || []).join('+')}:${s.scope || ''}:${slots(s)}`",
    to: "`${w}:${s.status}:${(s.says || []).join('+')}:${s.scope || ''}`",
    fails: ['R50: a planted difference is caught'],
  },
  {
    id: 'R50-3 no closeout seals the groups, so nothing is compared',
    file: 'scripts/relevance.js',
    test: 'test/relevance.js',
    from: "  log.append(sweep('exited', { exit_status: 'pass' }, 2), []);",
    to: '',
    fails: ['R50 test 50'],
  },
);

// R56 (Phase 7, test 56, LD376): no-grep-as-basis from the marks against the event log, each difference named.
MUTANTS.push(
  {
    id: 'R56-1 a failed read is no longer a reason',
    file: 'scripts/grading-compare.js',
    test: 'test/grading-compare.js',
    from: "    if (failed(READS)) return 'NF26: a failed read is no receipt';",
    to: '',
    fails: ['R56 test 56'],
  },
  {
    id: 'R56-2 every difference reads as explained',
    file: 'scripts/grading-compare.js',
    test: 'test/grading-compare.js',
    from: 'reasons: [...reasons].sort(), explained: unexplained === 0 };',
    to: 'reasons: [...reasons].sort(), explained: true };',
    fails: ['R56: the same evidence'],
  },
  {
    id: 'R56-3 the comparison judges nothing',
    file: 'scripts/grading-compare.js',
    test: 'test/grading-compare.js',
    from: "const law = () => loadLaws({ root: os.tmpdir() }).laws.filter((l) => l.id === LAW);",
    to: 'const law = () => [];',
    fails: ['R56 test 56'],
  },
);

// EU3 (Phase 7, LD378): a replaced command says what replaces it and when.
MUTANTS.push({
  id: 'EU3-1 the html notice no longer says when',
  file: 'bin/orunmila.js',
  test: 'test/upgrade-notes.js',
  from: 'this command keeps working in 1.x and is removed no sooner than 2.0.0.',
  to: 'this command stays for this release.',
  fails: ['EU3: orunmila html names what replaces it and when'],
});

// DOC6 (Phase 7): the support table in one place, and an experimental adapter's session labelled in its report.
MUTANTS.push(
  {
    id: 'DOC6-1 an experimental session is never labelled',
    file: 'bin/orunmila.js',
    test: 'test/support.js',
    from: "    if (note) console.log(note + '\\n');",
    to: '',
    fails: ['DOC6 (line 733), CU2:'],
  },
  {
    id: 'DOC6-2 an experimental adapter (Codex) reads as supported',
    file: 'src/capture/support.js',
    test: 'test/support.js',
    from: "codex: { status: 'experimental',",
    to: "codex: { status: 'supported',",
    fails: ['DOC6: every adapter has its support line'],
  },
);

// F31 (Phase 7, found by DOC6): a finding quotes a command by its first line, at most 120 characters.
MUTANTS.push(
  {
    id: 'F31-1 a long command is quoted whole',
    file: 'src/babalawo/report/index.js',
    test: 'test/report.js',
    from: 'if (first.length > 120) return `${first.slice(0, 120)}…`;',
    to: 'if (false) return first;',
    fails: ['F31: a command a finding quotes'],
  },
  {
    id: 'F31-2 a heredoc is quoted whole',
    file: 'src/babalawo/report/index.js',
    test: 'test/report.js',
    from: 'return first === text ? text : `${first} …`;',
    to: 'return text;',
    fails: ['F31: a command a finding quotes'],
  },
);

// EU2 (Phase 7, LD371, LD379): the upgrade proof fails when install refuses after the upgrade.
MUTANTS.push({
  id: 'EU2-1 install after the upgrade always reads as passed',
  file: 'scripts/upgrade-proof.js',
  test: 'test/upgrade-proof.js',
  from: "step('install-again', again.status === 0,",
  to: "step('install-again', true,",
  fails: ['EU2: a hook naming a different copy, planted before the upgrade'],
});

// PG1 (LD380, F33-F35, F37): one session, one set of words on the trail page and the dashboard.
MUTANTS.push(
  {
    id: "PG1-1 the trail page leaves out the judge's verdict",
    file: 'src/render/html.js',
    test: 'test/trail-page.js',
    from: '  ${renderJudge(judge, sessionId)}\n',
    to: '\n',
    fails: ['PG1 (F33): the trail page gives'],
  },
  {
    id: 'PG1-2 the dashboard card keeps its own trust words',
    file: 'bin/dashboard.js',
    test: 'test/dashboard.js',
    from: "  if (!s.sev) return { text: 'Not checked', color: 'var(--text3)' };\n  return { text: s.sev.txt, color: s.sev.c };",
    to: "  return { text: s.reliability >= 70 ? 'Trustworthy' : 'Low trust', color: s.reliability >= 70 ? 'var(--green)' : 'var(--red)' };",
    fails: ['PG1 (F33, F34, F37)'],
  },
  {
    id: 'PG1-3 an unflagged thing reads clean again',
    file: 'src/render/trail-visual.js',
    test: 'test/trail-page.js',
    from: "const LABEL = { clean: 'nothing flagged' };",
    to: 'const LABEL = {};',
    fails: ['PG1 (F35)'],
  },
  {
    id: 'PG1-4 the score is green whatever its label',
    file: 'bin/dashboard.js',
    test: 'test/dashboard.js',
    from: 'const rColor = v.color;',
    to: "const rColor = 'var(--green)';",
    fails: ['PG1 (F33, F34, F37)'],
  },
  {
    id: 'PG1-5 the verdict log is never read for the pages',
    file: 'src/render/session-facts.js',
    test: 'test/dashboard.js',
    from: 'judge: verdicts ? report.verdictLine(verdicts, { watch }) : null',
    to: 'judge: null',
    fails: ['PG1 (F33, F34, F37)'],
  },
);

// F32 (LD381, brief v4 line 747): a kept command on a session only in its session log reads it, or names what does.
MUTANTS.push(
  {
    id: 'F32-1 the trail never falls back to the session log',
    file: 'bin/orunmila.js',
    test: 'test/trail-marks.js',
    from: "if (old.totals.touches > 0 || (flag('archive', null) && !args.includes('--json'))) return old;",
    to: "return old;",
    fails: ['F32 (brief v4 line 747)'],
  },
  {
    id: 'F32-2 with no --session, only the old log is asked for a session',
    file: 'bin/orunmila.js',
    test: 'test/trail-marks.js',
    from: "return flag('session', null) || eventlog.latestSessionId() || latestLoggedSession();",
    to: "return flag('session', null) || eventlog.latestSessionId();",
    fails: ['F32 (brief v4 line 747)'],
  },
  {
    id: "F32-3 json never falls back to the verdicts' feedback",
    file: 'bin/orunmila.js',
    test: 'test/trail-marks.js',
    from: "const fromVerdicts = process.env.ORUNMILA_FEEDBACK_FROM_VERDICTS === '1' || fallback;",
    to: "const fromVerdicts = process.env.ORUNMILA_FEEDBACK_FROM_VERDICTS === '1';",
    fails: ['F32 (brief v4 line 747)'],
  },
);

// F38 (LD382): the record the judge reads comes on with the judge.
MUTANTS.push({
  id: 'F38-1 the live path ignores the judge',
  file: 'src/opon/intake/switches.js',
  test: 'test/judge-switch.js',
  from: "return judgeOn(env, home).on ? { on: true, from: 'judge' } : { on: false, from: 'default' };",
  to: "return { on: false, from: 'default' };",
  fails: ['F38 (LD382)'],
});

// CF1 (LD385): the hosts a command names and its sudo, on its mark and in the report.
MUTANTS.push(
  {
    id: 'CF1-1 no host is ever named',
    file: 'src/capture/command-facts.js',
    test: 'test/adapter-claude-code.js',
    from: '  return [...hosts].sort();\n}',
    to: '  return [];\n}',
    fails: ['CF1 (LD385)'],
  },
  {
    id: 'CF1-2 sudo is never seen',
    file: 'src/capture/command-facts.js',
    test: 'test/adapter-claude-code.js',
    from: 'return ELEVATORS.has(word) || runAsStep(word, rest);',
    to: 'return runAsStep(word, rest);',
    fails: ['CF1 (LD385)'],
  },
  {
    id: 'CF1-3 a sudo inside a word counts',
    file: 'src/capture/command-facts.js',
    test: 'test/adapter-claude-code.js',
    from: "  return { word: words[i] ? words[i].replace(/^.*[\\\\/]/, '') : '', rest: words.slice(i + 1) };",
    to: "  return { word: words.find((w) => ELEVATORS.has(w)) || words[i] || '', rest: words.slice(i + 1) };",
    fails: ['CF1 (LD385)'],
  },
  {
    id: 'CF1-4 the router never passes the switch',
    file: 'src/opon/intake/router.js',
    test: 'test/intake-router.js',
    from: 'facts: o.commandFacts === true, packages, file,',
    to: 'facts: false, packages, file,',
    fails: ['CF1 at the router (LD385)'],
  },
  {
    id: 'CF1-5 the report leaves the sudo out',
    file: 'src/babalawo/report/index.js',
    test: 'test/report.js',
    from: '    if (m.detail.elevated === true) commands.elevated.push(',
    to: '    if (false) commands.elevated.push(',
    fails: ['CF1 (LD385)'],
  },
  {
    id: 'CF1-6 the launch agent drops the switch',
    file: 'src/opon/intake/launch-agent.js',
    test: 'test/launch-agent.js',
    from: "'ORUNMILA_SENTINEL_MAX_PENDING', 'ORUNMILA_COMMAND_FACTS', ",
    to: "'ORUNMILA_SENTINEL_MAX_PENDING', ",
    fails: ['LA3 (LD290)'],
  },
  // CU1 (test 49): the Cursor adapter against the hook shapes Cursor's agent 2026.11.22 sends.
  {
    id: 'CU1-1 the hooks file goes back to one string per event',
    file: 'bin/orunmila.js',
    test: 'test/cursor.js',
    from: "      hooks[ev] = (Array.isArray(hooks[ev]) ? hooks[ev] : []).concat([{ command: `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}` }]);",
    to: "      hooks[ev] = `${hookFor('src/capture/connector.js')} ${adapter.id} ${phase}`;",
    fails: ['CU1: install --agent cursor writes the hooks file Cursor reads'],
  },
  {
    id: "CU1-2 an earlier install's entries are kept",
    file: 'bin/orunmila.js',
    test: 'test/cursor.js',
    from: "  const ours = (c) => scriptOf(c).words.some((w) => path.basename(w) === 'connector.js');",
    to: '  const ours = () => false;',
    fails: ['CU1: installing over an earlier one-string-per-event Cursor install'],
  },
  {
    id: "CU1-3 a tool's output is not parsed, so a command's exit is lost",
    file: 'src/capture/agents.js',
    test: 'test/cursor.js',
    from: '          const v = JSON.parse(r);',
    to: '          const v = null;',
    fails: ['CU1: a Cursor turn in the measured shapes is recorded'],
  },
  {
    id: 'CU1-4 sessionEnd closes a turn a response already closed',
    file: 'src/capture/core.js',
    test: 'test/cursor.js',
    from: '  if (!isTurnOpen(sessionId) || !readTurn(sessionId, turnId(sessionId)).length) return null;',
    to: '  if (!readTurn(sessionId, turnId(sessionId)).length) return null;',
    fails: ['CU1: sessionEnd closes a turn no response hook closed'],
  },
  {
    id: "CU1-5 Cursor's query tags stay on the ask",
    file: 'src/capture/agents.js',
    test: 'test/cursor.js',
    from: '        return m ? m[1] : t;',
    to: '        return t;',
    fails: ['CU1: sessionEnd closes a turn no response hook closed'],
  },
  {
    id: 'CU1-6 the claim takes the transcript whatever it says',
    file: 'src/capture/agents.js',
    test: 'test/cursor.js',
    from: '        return last && last !== p.text && p.text.endsWith(last) ? last : p.text;',
    to: '        return last || p.text;',
    fails: ['CU1: the claim is the final message'],
  },
  {
    id: "CU1-7 the transcript reader loses Cursor's line shape",
    file: 'src/capture/transcript.js',
    test: 'test/cursor.js',
    from: "  (line) => (typeof line.role === 'string' && line.message && line.message.content !== undefined ? { role: line.role, text: textOf(line.message.content) } : null),",
    to: '  () => null,',
    fails: ['CU1: sessionEnd closes a turn no response hook closed'],
  },
  {
    id: 'CU2-1 Cursor back to experimental after test 49',
    file: 'src/capture/support.js',
    test: 'test/support.js',
    from: "  cursor: { status: 'supported', words:",
    to: "  cursor: { status: 'experimental', words:",
    fails: ['DOC6: every adapter has its support line', 'DOC6 (line 733), CU2:'],
  },
  // DM1 (F36): the demo shows one of everything.
  {
    id: "DM1-1 the agent's edits have no Sentinel row",
    file: 'src/demo/seed.js',
    test: 'test/demo.js',
    from: '  return eventlog.append({ session_id: SESSION, turn_id: null, ts: ts(), type: TYPES.FILE_WRITE, agent: ',
    to: '  return path && diff && null && eventlog.append({ session_id: SESSION, turn_id: null, ts: ts(), type: TYPES.FILE_WRITE, agent: ',
    fails: ['DM1 (F36)'],
  },
  {
    id: 'DM1-2 no unverifiable claim',
    file: 'src/demo/seed.js',
    test: 'test/demo.js',
    from: ' The tests now pass and the feature is verified working. I fixed it.',
    to: ' The tests now pass and the feature is verified working.',
    fails: ['DM1 (F36)'],
  },
);

// CF2 (LD385): a test runner's own counts, on its mark and in the report.
MUTANTS.push(
  { id: 'CF2-1 no count is ever read', file: 'src/capture/test-counts.js', test: 'test/test-counts.js',
    from: '    if (r) found.push(', to: '    if (r && false) found.push(', fails: ["CF2 (LD385): each runner's own summary"] },
  { id: 'CF2-2 any command\'s output is read as a run', file: 'src/capture/test-counts.js', test: 'test/test-counts.js',
    from: "  if (typeof command !== 'string' || !isTestRun(command)) return [];", to: '', fails: ['CF2: colour codes are read through'] },
  { id: "CF2-3 node:test's todo is not a skip", file: 'src/capture/test-counts.js', test: 'test/test-counts.js',
    from: 'skipped: keys.skipped + keys.todo, summaries', to: 'skipped: keys.skipped, summaries', fails: ["CF2 (LD385): each runner's own summary"] },
  { id: "CF2-4 go's packages read as tests", file: 'src/capture/test-counts.js', test: 'test/test-counts.js',
    from: "      if (seenPkgs) return { ...pkgs, summaries: 1, unit: 'packages' };", to: '      if (seenPkgs) return { ...pkgs, summaries: 1 };', fails: ["CF2 (LD385): each runner's own summary"] },
  { id: 'CF2-5 only the last summary counts', file: 'src/capture/test-counts.js', test: 'test/test-counts.js',
    from: "        else keys[m[1]] += n(m[2]);", to: "        else keys[m[1]] = n(m[2]);", fails: ['CF2: two runs of node:test in one output are summed'] },
  { id: 'CF2-6 the adapter never writes the counts', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: '      if (counts.length) detail.test_counts = counts;', to: '', fails: ['CF2 (LD385)'] },
  { id: 'CF2-7 the adapter reads the excerpt only', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: '      const counts = testCounts(f.command(input), out);', to: '      const counts = testCounts(f.command(input), out.slice(0, EXCERPT));', fails: ['CF2 (LD385)'] },
  { id: 'CF2-8 the report leaves the counts out', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: '  if (cmds.test_counts && cmds.test_counts.length) {', to: '  if (false) {', fails: ['CF2 (LD385)'] },
);

// CF3 (LD385): an install's packages, from npm's lock file before and after it.
MUTANTS.push(
  { id: 'CF3-1 no command is an install', file: 'src/capture/package-lock.js', test: 'test/package-lock.js',
    from: '    if (VERBS[word].has(verb)) return word;', to: '', fails: ['CF3 (LD385): which commands install packages'] },
  { id: 'CF3-2 a version change is not seen', file: 'src/capture/package-lock.js', test: 'test/package-lock.js',
    from: '    else if (b.version !== a.version) d.changed.push(', to: '    else if (false) d.changed.push(', fails: ['CF3: the change between two lock files'] },
  { id: 'CF3-3 the install script is never named', file: 'src/capture/package-lock.js', test: 'test/package-lock.js',
    from: "install_script: v.hasInstallScript === true });", to: 'install_script: false });', fails: ['CF3: the change between two lock files'] },
  { id: 'CF3-4 package-lock.json wins over the shrinkwrap', file: 'src/capture/package-lock.js', test: 'test/package-lock.js',
    from: "const NPM_LOCKS = ['npm-shrinkwrap.json', 'package-lock.json'];", to: "const NPM_LOCKS = ['package-lock.json', 'npm-shrinkwrap.json'];", fails: ["CF3: npm's older lock (v1)"] },
  { id: 'CF3-5 an unknown start reads as an empty lock', file: 'src/capture/package-lock.js', test: 'test/package-lock.js',
    from: '  if (before === undefined || (before && before.file !== read)) return', to: '  if (before && before.file !== read) return', fails: ["CF3: another manager's lock is named"] },
  { id: 'CF3-6 the list is never cut', file: 'src/capture/package-lock.js', test: 'test/package-lock.js',
    from: '    if (d[k].length > room) {', to: '    if (false) {', fails: ["CF3: another manager's lock is named"] },
  { id: "CF3-7 another manager's lock is not named", file: 'src/capture/package-lock.js', test: 'test/package-lock.js',
    from: '    if (f !== read && isFile(path.join(root, f))) d.not_read.push(f);', to: '', fails: ['CF3: the change between two lock files', "CF3: another manager's lock is named"] },
  { id: 'CF3-8 the router reads the lock only after the command', file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "      if (ev === 'PreToolUse') s.lockPre.set(callId, lockNow());", to: "      if (false) s.lockPre.set(callId, lockNow());", fails: ['CF3 at the router (LD385)'] },
  { id: 'CF3-9 the adapter drops the packages', file: 'src/opon/intake/adapters/claude-code.js', test: 'test/adapter-claude-code.js',
    from: '      if (ctx.packages) detail.packages = ctx.packages;', to: '', fails: ['CF3 (LD385)'] },
  { id: 'CF3-10 the report leaves the install scripts out', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: '.filter((e) => e.install_script === true)', to: '.filter(() => false)', fails: ['CF3 (LD385)'] },
);

// CF4 (LD385): the outside tripwire, at session start and the closeout.
MUTANTS.push(
  { id: "CF4-1 a folder's links are not seen", file: 'src/capture/outside-tripwire.js', test: 'test/outside-tripwire.js',
    from: "        lines.push(`l ${r} -> ${to}`);", to: '', fails: ['CF4: fingerprints are keyed'] },
  { id: 'CF4-2 the fingerprint is plain SHA-256', file: 'src/capture/outside-tripwire.js', test: 'test/outside-tripwire.js',
    from: "      out[slash(p)] = 'hmac-sha256:' + h.digest('hex');", to: "      out[slash(p)] = 'sha256:' + crypto.createHash('sha256').update(parts.join('')).digest('hex');", fails: ['CF4: fingerprints are keyed'] },
  { id: "CF4-3 macOS's LaunchAgents left out", file: 'src/capture/outside-tripwire.js', test: 'test/outside-tripwire.js',
    from: "  if (platform === 'darwin') out.push(", to: "  if (false) out.push(", fails: ["CF4 (LD385): the files that run code as you"] },
  { id: "CF4-4 Windows's Startup folder left out", file: 'src/capture/outside-tripwire.js', test: 'test/outside-tripwire.js',
    from: "    out.push({ path: path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'), kind: 'dir' });", to: '', fails: ["CF4 (LD385): the files that run code as you"] },
  { id: 'CF4-5 a removed file is not a change', file: 'src/capture/outside-tripwire.js', test: 'test/outside-tripwire.js',
    from: '    if (a !== b) out.push(', to: '    if (a !== b && b !== null) out.push(', fails: ['CF4: fingerprints are keyed'] },
  { id: 'CF4-6 the header never holds the start', file: 'src/opon/intake/router.js', test: 'test/outside-tripwire.js',
    from: '      tripwire: o.commandFacts === true ? tripwireNow() : null, // CF4 (LD385)', to: '      tripwire: null,', fails: ['CF4 at the router'] },
  { id: 'CF4-7 the closeout never names a change', file: 'src/opon/intake/router.js', test: 'test/outside-tripwire.js',
    from: '        end.outside_changed = tripwireChanges(s.tripwire, tripwireFingerprints(Object.keys(s.tripwire), o.installKey));', to: '        end.outside_changed = [];', fails: ['CF4 at the router'] },
  { id: 'CF4-8 the report says none changed whatever changed', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: '  if (ow && ow.changed.length) out.push(', to: '  if (false) out.push(', fails: ['CF4 (LD385)'] },
);

// CF5 (LD385): the record checked against the agent's transcript at the closeout.
MUTANTS.push(
  { id: "CF5-1 a sub-agent's calls are counted", file: 'src/capture/completeness.js', test: 'test/completeness.js',
    // Step 1.7 (LD528): anchored on transcriptCalls' next line, since transcriptReplies has the same two lines.
    from: " || r.isSidechain === true || typeof r.timestamp !== 'string') continue;\n    if (sinceIso && r.timestamp < sinceIso) continue;\n    const content =", to: " || typeof r.timestamp !== 'string') continue;\n    if (sinceIso && r.timestamp < sinceIso) continue;\n    const content =", fails: ["CF5 (LD385): the transcript's tool calls"] },
  { id: "CF5-2 calls from before the session count", file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: '    if (sinceIso && r.timestamp < sinceIso) continue;\n    const content =', to: '    const content =', fails: ["CF5 (LD385): the transcript's tool calls"] },
  { id: 'CF5-3 a repeated id counts twice', file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: " || seen.has(b.id)) continue;", to: ') continue;', fails: ["CF5 (LD385): the transcript's tool calls"] },
  { id: 'CF5-4 the list is never cut', file: 'src/capture/completeness.js', test: 'test/completeness.js',
    from: 'unmarked: unmarked.slice(0, MAX_NAMED) };', to: 'unmarked };', fails: ['CF5: the calls with no mark are named'] },
  { id: 'CF5-5 the closeout never counts', file: 'src/opon/intake/router.js', test: 'test/completeness.js',
    from: '        end.completeness = completeness(readTranscriptCalls(s.transcriptPath, s.startedAt), marked);', to: '', fails: ['CF5 at the router'] },
  { id: 'CF5-6 the router never learns the transcript', file: 'src/opon/intake/router.js', test: 'test/completeness.js',
    from: "    if (typeof tp === 'string' && tp) s.transcriptPath = tp; // CF5: the transcript the closeout reads", to: '', fails: ['CF5 at the router'] },
  { id: 'CF5-7 the report says complete whatever is missing', file: 'src/babalawo/report/index.js', test: 'test/report.js',
    from: '  else if (cp && !cp.unmarked.length) out.push(', to: '  else if (cp) out.push(', fails: ['CF5 (LD385)'] },
);

// F24, F41: status, lenses and watch read the folder's own agent.
MUTANTS.push(
  { id: "F24-1 status reads Claude Code's settings only", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: '  return found.length ? found : [lensState({ agentId: \'claude-code\', global })];', to: "  return [lensState({ agentId: 'claude-code', global })];", fails: ['F24'] },
  { id: "F24-2 a Cursor hook's missing script is not named", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: " : entry && typeof entry.command === 'string' ? [{ type: 'command', command: entry.command }] : [];\n      for (const h of list) {\n        if (!h || h.type !== 'command') continue;\n        const { words, at } = scriptOf(h.command);\n        const s = at >= 0", to: " : [];\n      for (const h of list) {\n        if (!h || h.type !== 'command') continue;\n        const { words, at } = scriptOf(h.command);\n        const s = at >= 0", fails: ['F24'] },
  { id: 'F41-1 watch names Claude Code again', file: 'bin/orunmila.js', test: 'test/cursor.js',
    from: "work normally in ${agents.length ? agents.join(' or ') : 'your coding agent'}...", to: 'work normally in Claude Code...', fails: ['F41'] },
);

// F40 (LD392): a claim quoting its run's own count is a test claim, behind ORUNMILA_RUNNER_CLAIMS=1.
MUTANTS.push(
  { id: 'F40-1 a quoted count is never kept', file: 'src/reconcile/verification-claim.js', test: 'test/runner-claims.js',
    from: '    return ` ${words} `;\n  });', to: '    return whole;\n  });', fails: ['F40 (LD392)', 'F40 through the claim reader'] },
  { id: 'F40-2 a count with a failure is kept', file: 'src/reconcile/verification-claim.js', test: 'test/runner-claims.js',
    from: "    if (/\\b[1-9][0-9]*\\s+(?:failed|failing|errors?)\\b/i.test(words)) return whole; // a count with a failure", to: '', fails: ['F40: still not a claim'] },
  { id: "F40-3 someone else's count is kept", file: 'src/reconcile/verification-claim.js', test: 'test/runner-claims.js',
    from: '    if (REPORTED_BEFORE_RE.test(text.slice(0, at))) return whole;', to: '', fails: ['F40: still not a claim'] },
  { id: 'F40-4 the switch is ignored', file: 'src/reconcile/verification-claim.js', test: 'test/runner-claims.js',
    from: "  if (process.env.ORUNMILA_RUNNER_CLAIMS !== '1') return sentence;", to: '', fails: ['F40 (LD392)', 'F40 through the claim reader'] },
  { id: 'F40-5 wired is not a work verb', file: 'src/reconcile/claim-extractor.js', test: 'test/runner-claims.js',
    from: "'patched', 'wired']; // wired: F40 (LD392)", to: "'patched'];", fails: ['F40: with ORUNMILA_EDIT_VERBS=1'] },
);

// CG1 (LD394): the Closeout Gate in Cursor.
MUTANTS.push(
  { id: "CG1-1 any generation's text is judged", file: 'src/capture/cursor/law-gate.js', test: 'test/cursor.js',
    from: "update(String(generation)).digest('hex')", to: "update('any').digest('hex')", fails: ['CG1: with no text for this generation'] },
  { id: 'CG1-2 a block is never answered', file: 'src/capture/cursor/law-gate.js', test: 'test/cursor.js',
    from: "  if (out && out.decision === 'block') {", to: '  if (false) {', fails: ['CG1: the gate judges the turn'] },
  { id: 'CG1-3 an aborted turn is judged', file: 'src/capture/cursor/law-gate.js', test: 'test/cursor.js',
    from: "  if (mode !== 'stop' || payload.status !== 'completed') return;", to: "  if (mode !== 'stop') return;", fails: ['CG1: with no text for this generation'] },
  { id: 'CG1-4 the stop hook has no loop limit', file: 'bin/orunmila.js', test: 'test/cursor.js',
    from: "  hooks.stop = (hooks.stop || []).concat([{ command: `${gate} stop`, loop_limit: 2 }]);", to: "  hooks.stop = (hooks.stop || []).concat([{ command: `${gate} stop` }]);", fails: ['CG1 (LD394)'] },
  { id: 'CG1-5 the starter refuses the gate', file: 'src/runtime/orunmila-start.js', test: 'test/cursor.js',
    from: "  'src/capture/cursor/law-gate.js', // CG1 (LD394): the Closeout Gate's Cursor hooks\n", to: '', fails: ['CG1 (LD394)'] },
  { id: "CG1-6 status never sees Cursor's gate", file: 'bin/orunmila.js', test: 'test/cursor.js',
    from: " : adapter.id === 'cursor' ? findCursorGateHooks(settings) : [],", to: ' : [],', fails: ['CG1 (LD394)'] },
);

// F42, SW4 (the close-out's sweep): status's session count; the help's gate line.
MUTANTS.push(
  { id: "F42-1 the Sentinel's rows count as a session", file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "  const sessions = new Set(all.map((e) => e.session_id).filter((s) => typeof s === 'string' && s));", to: '  const sessions = new Set(all.map((e) => e.session_id));', fails: ['F42'] },
  { id: 'SW4-1 the help calls the gate claude-code only', file: 'bin/orunmila.js', test: 'test/docs-surfaces.js',
    from: '                     claude-code and cursor. 2 of its 6 laws block; the rest advise.', to: '                     claude-code only. 2 of its 6 laws block; the rest advise.', fails: ['SW4'] },
);

// DF1 (O's word, 2026-11-28; LD395): git state on a command's mark and the command facts, on by default for 1.0.0.
MUTANTS.push(
  { id: 'DF1-1 vcsMarksOn reads the command facts variable', file: 'src/opon/intake/switches.js', test: 'test/intake-defaults.js',
    from: 'onUnlessZero(env && env.ORUNMILA_VCS_MARKS)', to: 'onUnlessZero(env && env.ORUNMILA_COMMAND_FACTS)', fails: ['DF1: vcsMarksOn and commandFactsOn'] },
  { id: 'DF1-2 commandFactsOn reads the git state variable', file: 'src/opon/intake/switches.js', test: 'test/intake-defaults.js',
    from: 'onUnlessZero(env && env.ORUNMILA_COMMAND_FACTS)', to: 'onUnlessZero(env && env.ORUNMILA_VCS_MARKS)', fails: ['DF1: vcsMarksOn and commandFactsOn'] },
  { id: 'DF1-3 intake run never passes the git state switch', file: 'bin/orunmila.js', test: 'test/intake-defaults.js',
    from: '      vcsMarks: vcsMarks.on, //', to: '      vcsMarks: false, //', fails: ['DF1 test 60:', 'DF1: with each set to 1'] },
  { id: 'DF1-4 intake run never passes the command facts switch', file: 'bin/orunmila.js', test: 'test/intake-defaults.js',
    from: '      commandFacts: commandFacts.on, //', to: '      commandFacts: false, //', fails: ['DF1 test 60:', 'DF1: with each set to 1'] },
  { id: 'DF1-5 command facts off by default again', file: 'src/opon/intake/switches.js', test: 'test/intake-defaults.js',
    from: 'const commandFactsOn = (env) => onUnlessZero(env && env.ORUNMILA_COMMAND_FACTS);', to: "const commandFactsOn = (env) => ({ on: Boolean(env) && env.ORUNMILA_COMMAND_FACTS === '1', from: env && env.ORUNMILA_COMMAND_FACTS === '1' ? 'environment' : 'default' });", fails: ['DF1 test 60:', 'DF1: vcsMarksOn and commandFactsOn'] },
);

// F46 (LD401): a zombie lock holder is dead, so a killed intake's lock does not refuse the next start. F47 (LD404): the
// state is read from ps on macOS and /proc on Linux, one branch each, so each branch has its mutant, run on its platform.
MUTANTS.push(
  { id: 'F46-1 a zombie lock holder counts as alive', file: 'src/opon/intake/server.js', test: 'test/intake-server.js',
    from: '  return !zombie(pid);', to: '  return true;', fails: ['F46: a lock naming a zombie'] },
  { id: 'F46-2 every pid reads as a zombie (macOS: ps)', file: 'src/opon/intake/server.js', test: 'test/intake-server.js', platforms: ['darwin'],
    from: "      return out.trim().startsWith('Z');", to: '      return true;', fails: ['F46: a lock naming a zombie'] },
  { id: 'F46-3 every pid reads as a zombie (Linux: /proc)', file: 'src/opon/intake/server.js', test: 'test/intake-server.js', platforms: ['linux'],
    from: "      return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] === 'Z';", to: '      return true;', fails: ['F46: a lock naming a zombie'] },
);

// SW5 (the close-out's sweep, 2026-11-29): a link's #anchor names a heading its file has.
MUTANTS.push(
  { id: "SW5-1 the README's changelog link names 1.0.0's old date", file: 'README.md', test: 'test/docs-surfaces.js',
    from: '[Changelog](CHANGELOG.md#100--2026-11-29).', to: '[Changelog](CHANGELOG.md#100--2026-11-28).', fails: ['SW5'] },
);

// B1f on Windows (CI test (node 18 / windows-latest) on 838638f): a moment's failure on the lock path (EPERM on an open
// or a link while a removed name lingers, Windows only) is waited out, never a crash of the start. The moment is made on
// any OS by test/helpers-fs-fault.js, so both mutants die here; the real race stays the eight-starter silence test.
MUTANTS.push(
  { id: 'B1f-4 a moment on the lock crashes the start', file: 'src/opon/intake/server.js', test: 'test/intake-windows.js',
    from: '        if (!fsError(e)) throw e;', to: '        throw e;', fails: ['B1f on Windows'] },
  { id: "B1f-5 a moment on the takeover lock's removal is a crash, or a refusal of the winner", file: 'src/opon/intake/server.js', test: 'test/intake-windows.js',
    from: '        if (!fsError(e) || i >= FLUX_TRIES) throw e;', to: '        throw e;', fails: ['B1f on Windows'] },
);

// SEC1 (LD415; the red team's A2): a stop asked over the intake's socket is a mark in every held session, a note the
// next start names, a sentence in verify and in the report; and `intake stop` reads the intake's answer, so it waits.
MUTANTS.push(
  { id: 'SEC1-1 the router writes no mark for a socket stop', file: 'src/opon/intake/router.js', test: 'test/intake-stop.js',
    from: ": socket ? { what: 'intake_stop', asked: 'socket' } : null;", to: ': null;', fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'SEC1-2 intake run keeps no note of a socket stop', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: "writeFileNow(lastStop, JSON.stringify({ socket: true, at: new Date().toISOString(), held }) + '\\n', { mode: 0o600 });", to: 'void held;', fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'SEC1-3 the next start never names a socket stop', file: 'src/opon/intake/prior-end.js', test: 'test/intake-stop.js',
    from: 'if (lastStop && lastStop.socket === true) {', to: 'if (false) {', fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'SEC1-4 verify never names a socket stop', file: 'src/verify/session.js', test: 'test/intake-stop.js',
    from: "if (d && d.what === 'intake_stop' && d.asked === 'socket') {", to: 'if (false) {', fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'SEC1-5 the report calls a socket stop a signal', file: 'src/babalawo/report/index.js', test: 'test/intake-stop.js',
    from: "if (stop.detail && stop.detail.asked === 'socket') {", to: 'if (false) {', fails: ['TE2: the judge reads a stop no one asked for'] },
  { id: "SEC1-6 intake stop never reads the intake's answer, so it ends silent before the intake has stopped", file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: "      c.on('data', (d) => {\n        got += d;\n        const i = got.indexOf('\\n');",
    to: "      c.on('data-never', (d) => {\n        got += d;\n        const i = got.indexOf('\\n');", fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'SEC1-7 intake stop never says how many sessions were held', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: 'if (gone && held) console.log(', to: 'if (false) console.log(', fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
  { id: 'SEC1-8 intake run stops without saying the socket asked', file: 'bin/orunmila.js', test: 'test/intake-stop.js',
    from: 'await server.stop(`stopped as asked: ${reason}`, { socket: true });', to: 'await server.stop(`stopped as asked: ${reason}`);', fails: ['TE2 (LD283): a SIGTERM no one asked for'] },
);

// SEC2 (LD415; the red team's A1): a closeout with no footer is incomplete; the footer is written again at the intake's
// closing note and verify accepts it there; status names a held session whose log is gone.
MUTANTS.push(
  { id: 'SEC2-1 verify reads a closeout with no footer as intact', file: 'src/verify/session.js', test: 'test/verify.js',
    from: '} else if (!footer && closedOut) {', to: '} else if (false) {', fails: ["SEC2: a raw log holding a closeout's end"] },
  { id: "SEC2-2 verify refuses a footer naming the intake's closing note", file: 'src/verify/session.js', test: 'test/verify.js',
    from: "(end.target.name === 'closeout' || end.target.name === 'intake');", to: "end.target.name === 'closeout';", fails: ["SEC2: a footer naming the intake's closing note"] },
  { id: 'SEC2-3 the footer is never written again at the closing note', file: 'src/opon/intake/live.js', test: 'test/judge-live.js',
    from: "      else if (rec.target.name === 'intake' && st.footed) refoot(st, rec); // SEC2 (LD415): the intake let the session go\n", to: '', fails: ['SEC2: a session resumed after its closeout and released'] },
  { id: 'SEC2-4 status never names a held session with no log', file: 'bin/orunmila.js', test: 'test/status-hooks.js',
    from: "    const gone = held.filter((id) => typeof id !== 'string' || !sessionLogDir(id));", to: '    const gone = [];', fails: ['SEC2 (LD415): status names each session the intake holds'] },
);

// SEC3 (LD415; the red team's A3): verify cross-checks each odù's witness slots against the raw marks they name, so a
// raw mark edited after the odù sealed (the raw chain re-sealed) no longer verifies.
MUTANTS.push(
  { id: "SEC3-1 verify never cross-checks an odù slot against its raw mark", file: 'src/verify/session.js', test: 'test/verify-odu.js',
    from: 'if (k in slot && (!d || d[k] !== slot[k])) return broken(i + 1,', to: 'if (false) return broken(i + 1,', fails: ["SEC3 (LD415; the red team's A3): an odù whose witness slot"] },
);

// SEC6 (LD415; the red team's A14): the updater fetches over http only from a local mirror on loopback; any other http
// host, and a redirect onto one, is refused before a byte.
MUTANTS.push(
  { id: 'SEC6-1 the updater fetches over http from any host', file: 'src/runtime/registry.js', test: 'test/update.js',
    from: 'if (lib === http && !LOOPBACK.has(host)) return reject(', to: 'if (false) return reject(', fails: ["SEC6 (LD415; the red team's A14): an update over http"] }, // SEC6b: the host is unbracketed first
);

// SEC3b (LD415; the red team's A3, second half): with markUnrestored, a log whose copy was changed too is still marked.
MUTANTS.push(
  { id: 'SEC3b-1 a log not put back is never marked, flag or no flag', file: 'src/opon/ledger/session-log.js', test: 'test/tamper-log.js',
    from: 'if (!r.restored && !markUnrestored) continue;', to: 'if (!r.restored) continue;', fails: ['SEC3b (LD415): with markUnrestored', 'SEC3b (LD415) in the intake'] },
);

// SEC4 (LD415; the red team's A4): with ORUNMILA_VERIFY_RUNTIME=1 the starter refuses a runtime copy whose bytes do not
// match its folder's fingerprint; with ORUNMILA_TRIPWIRE_RUNTIME=1 the tripwire fingerprints the runtime copy and `current`.
MUTANTS.push(
  { id: 'SEC4-1 the starter never fingerprints the runtime copy, flag or no flag', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: "if (verifyRuntime(home, env)) {", to: 'if (false) {', fails: ['SEC4 (LD415): with ORUNMILA_VERIFY_RUNTIME=1 the starter refuses'] },
  { id: 'SEC4-2 the tripwire never lists the runtime copy, flag or no flag', file: 'src/capture/outside-tripwire.js', test: 'test/outside-tripwire.js',
    from: "if (env.ORUNMILA_TRIPWIRE_RUNTIME !== '0') {", to: 'if (false) {', fails: ['SEC4 (LD415), R3-3: unless ORUNMILA_TRIPWIRE_RUNTIME=0 the list adds', 'SEC4 (LD415) at the router: by default (R3-3)'] },
);

// SEC5 (LD415; the red team's A5): with ORUNMILA_LAWS_LOCK=1 a project law file cannot switch off, downgrade or redefine a
// canon blocking law, and the intake names the user's own law file in each session's header.
MUTANTS.push(
  { id: 'SEC5-1 the loader never locks the blocking laws, flag or no flag', file: 'src/laws/load.js', test: 'test/laws.js',
    from: "const lock = typeof lockGiven === 'boolean' ? lockGiven : process.env.ORUNMILA_LAWS_LOCK !== '0';", to: 'const lock = false;', fails: ['SEC5 (LD415): with ORUNMILA_LAWS_LOCK=1 a project file cannot'] },
  { id: "SEC5-2 the header never names the user's law file, flag or no flag", file: 'src/opon/intake/router.js', test: 'test/intake-router.js',
    from: "...(o.lawsLock === true ? { user: path.join(home, 'laws.json') } : {})", to: "...(false ? { user: path.join(home, 'laws.json') } : {})", fails: ['SEC5 (LD415): with lawsLock the header names'] },
);

// SEC5b (LD415; the cold verifier's r5): the lock refuses any `enabled` that is not exactly true, not only false.
MUTANTS.push(
  { id: 'SEC5b-1 the lock refuses enabled:false alone, so 0, null and "" switch a blocking law off', file: 'src/laws/load.js', test: 'test/laws.js',
    from: "(has('enabled') && entry.enabled !== true)", to: 'entry.enabled === false', fails: ['SEC5b (LD415): with ORUNMILA_LAWS_LOCK=1 a project file'] },
);

// SEC6b (LD415; the cold verifier's r4): an IPv6 loopback literal keeps its brackets in URL.hostname; they are stripped first.
MUTANTS.push(
  { id: 'SEC6b-1 the loopback set is asked with the brackets on, so [::1] is refused', file: 'src/runtime/registry.js', test: 'test/update.js',
    from: "const host = u.hostname.replace(/^\\[|\\]$/g, '');", to: 'const host = u.hostname;', fails: ["SEC6 (LD415; the red team's A14): an update over http"] },
);

// GATE1 (LD416; G6): the Leopard checker judges a sub-agent's rows as the session's own only with --include-sub-agents.
MUTANTS.push(
  { id: 'GATE1-1 the checker drops sub-agent rows, flag or no flag', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: 'const author = includeSubAgents ? own : own.filter((e) => !e.sub_agent_id);', to: 'const author = own.filter((e) => !e.sub_agent_id);', fails: ['G6 (LD416): with --include-sub-agents'] },
);

// GATE2 (LD416; G6): the checker's shell reader skips a heredoc body and reads the commit after it (how 0a19503 was made).
MUTANTS.push(
  { id: 'GATE2-1 a heredoc body is never skipped, so every heredoc command is not modelled', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: '        const body = skipHeredocBody(s, i + 1, heredoc);', to: '        const body = null;', fails: ['report (LC2): a commit run is read through a heredoc message', 'G6 (LD416): the reader skips'] },
  { id: 'GATE2-2 the reader stops at the first heredoc, as before, so a commit after it is not read', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: '        if (!skipHeredocs) return null;\n        if (s[i + 2] === \'<\') {',
    to: '        if (!skipHeredocs) return null;\n        if (argv.length) out.push({ op, argv });\n        return out.filter((st, k) => st.argv.length || k === 0);\n        // eslint-disable-next-line no-unreachable\n        if (s[i + 2] === \'<\') {', fails: ['report (LC2): a commit run is read through a heredoc message', 'G6 (LD416): the reader skips'] },
);

// GATE3 (LD416; G1): with ORUNMILA_GATE_SESSION_RECEIPTS=1 the earlier turns' reads, writes and command output count
// for the receipt, grep and absolute laws; never their commands for the green law; never a later turn's for an earlier claim.
MUTANTS.push(
  { id: 'GATE3-1 the earlier turns count, flag or no flag', file: 'src/laws/gate.js', test: 'test/laws.js',
    from: "  return process.env.ORUNMILA_GATE_SESSION_RECEIPTS === '1';", to: '  return true;', fails: ['G1 (LD416): through the gate'] },
  { id: "GATE3-2 an earlier turn's passing command licenses a green claim made now", file: 'src/laws/evaluate.js', test: 'test/laws.js',
    from: '    weak: receipts.weak.concat(prior.weak),', to: '    weak: receipts.weak.concat(prior.weak), passingCommands: receipts.passingCommands.concat(prior.passingCommands),', fails: ["G1 (LD416): an earlier turn's passing command"] },
  { id: "GATE3-3 a later turn's events count as earlier ones", file: 'src/laws/gate.js', test: 'test/laws.js',
    from: '    return m !== null && m < n;', to: '    return m !== null && m !== n;', fails: ['G1 (LD416): priorTurnEvents keeps', 'G1 (LD416): laws --check reads the same switch'] },
);

// GATE3b (LD416): with ORUNMILA_GATE_READ_CONTENT=1 a phrase quoted from a file the turn read in full is a receipt, only
// while the file's bytes still hash to the recorded hash, and never for a path target.
MUTANTS.push(
  { id: 'GATE3b-1 the files a turn read are opened for a phrase, flag or no flag', file: 'src/laws/gate.js', test: 'test/laws.js',
    from: "  return process.env.ORUNMILA_GATE_READ_CONTENT === '1';", to: '  return true;', fails: ['GATE3b (LD416): through the gate'] },
  { id: 'GATE3b-2 the bytes on disk count whatever their hash, so a file changed since the read is a receipt', file: 'src/laws/gate.js', test: 'test/laws.js',
    from: "        if (require('../capture/fs-sentinel/hasher').sha256(buf) === hash) text = buf.toString('utf8');", to: "        text = buf.toString('utf8');", fails: ['GATE3b (LD416): contentReader answers', 'GATE3b (LD416): through the gate'] },
  { id: 'GATE3b-3 a path named in a file the turn read counts as a read of that path', file: 'src/laws/evaluate.js', test: 'test/laws.js',
    from: "  if (target.kind !== 'path' && typeof receipts.contentReader === 'function' && receipts.full.some(", to: "  if (typeof receipts.contentReader === 'function' && receipts.full.some(", fails: ['GATE3b (LD416): with a content reader'] },
);

// GATE4 (LD416; G3, G4, G5 held): with ORUNMILA_GATE_ADMISSIONS=1 a sentence that says what was not checked, or opens as a
// guess, is graded by the green law alone; a negative quantifier alone is no admission, so an absolute read by eye stays a finding.
MUTANTS.push(
  { id: 'GATE4-1 admissions are skipped, flag or no flag', file: 'src/laws/gate.js', test: 'test/laws.js',
    from: "  return process.env.ORUNMILA_GATE_ADMISSIONS === '1';", to: '  return true;', fails: ['G3, G4 (LD416): through the gate'] },
  { id: 'GATE4-2 an admission is graded by every law anyway', file: 'src/laws/evaluate.js', test: 'test/laws.js',
    from: "      if (assertion.admission && law.rule !== 'verification_without_command') continue;", to: '      if (false) continue;', fails: ['G3, G4 (LD416): with admissions'] },
  { id: 'GATE4-3 an admission shields a green claim from the green law', file: 'src/laws/evaluate.js', test: 'test/laws.js',
    from: "      if (assertion.admission && law.rule !== 'verification_without_command') continue;", to: '      if (assertion.admission) continue;', fails: ['G3, G4 (LD416): a green claim beside an admission'] },
  { id: 'GATE4-4 any "neither" reads as an admission, so an absolute read by eye is no longer a finding (G5 lost)', file: 'src/laws/assert-extractor.js', test: 'test/laws.js',
    from: '    const admission = admissions && (ADMISSION_RE.test(masked) || OPENING_HEDGE_RE.test(sentence));', to: '    const admission = admissions && (ADMISSION_RE.test(masked) || OPENING_HEDGE_RE.test(sentence) || /\\bneither\\b/i.test(masked));', fails: ['G5 (LD416)'] },
);

// W5 (fix round 3, R3-D23): the turn's thinking text is kept only redacted, and a sub-agent's lines are not the turn's.
MUTANTS.push(
  { id: 'W5-1 the thinking text is kept as the transcript holds it, unredacted', file: 'src/capture/core.js', test: 'test/transcript.js',
    from: "writeFileNow(slot, redactString(b.thinking_texts.join('\\n\\n---\\n\\n')).text + '\\n', { mode: 0o600 });", to: "writeFileNow(slot, b.thinking_texts.join('\\n\\n---\\n\\n') + '\\n', { mode: 0o600 });", fails: ['W5: with ORUNMILA_TURN_BLOCKS=1'] },
  { id: "W5-2 a sub-agent's lines count as the turn's", file: 'src/capture/transcript.js', test: 'test/transcript.js',
    from: "filter((l) => typeof l === 'object' && l.isSidechain !== true)", to: "filter((l) => typeof l === 'object')", fails: ['W5: turnBlocks counts'] },
);

// R3-6 (LD423): the joint figure leaves out an inside edit at a time no watch row shows the Sentinel watching.
MUTANTS.push(
  { id: 'R3-6-1 an edit at an unwatched time counts as a Sentinel miss', file: 'src/babalawo/report/index.js', test: 'test/joint-coverage.js',
    from: '    } else if (noRows || unprovenAt.has(name)) j.unproven.push(shown);', to: '    } else if (false) j.unproven.push(shown);', fails: ['R3-6: the witness gap leads', 'R3-6: with no watch row at all'] },
);

// R3-9 (Q1; O, 2026-12-03): under the laws lock the project's .claude settings cannot set the starter's variables.
MUTANTS.push(
  { id: "R3-9-1 the project's ORUNMILA_VERIFY_RUNTIME is used", file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: '    if (fromProject.has(k) && out[k] !== undefined) {', to: '    if (false) {', fails: ["R3-9 (Q1): with the runtime check switched on", "R3-9 (Q1): the script always gets"] },
  { id: "R3-9-2 the script gets the environment's ORUNMILA_HOME", file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: '  out.ORUNMILA_HOME = home;\n', to: '', fails: ["R3-9 (Q1): the script always gets"] },
  // R3c-2: the folders above the working folder and CLAUDE_PROJECT_DIR are read, and a file not readable as JSON is unknown.
  { id: 'R3c-2-1 only the starting folders are read, never the folders above them', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: '      if (path.dirname(d) === d) break;', to: '      break;', fails: ['R3c-2 (Q1): a hook started in a subfolder'] },
  { id: 'R3c-2-2 a settings file not readable as JSON sets nothing', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: "if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') unsure.push(file);", to: 'if (false) unsure.push(file);', fails: ['R3c-2 (Q1): a hook started in a subfolder', 'R3-9 (Q1), R3c-2, in process'] },
);

// R3c-1 (R3-D32): the Sentinel's health counts the path events that reached it, so a test can wait on its state.
MUTANTS.push(
  { id: 'R3c-1-1 no path event is counted', file: 'src/opon/intake/sentinel.js', test: 'test/intake-sentinel.js',
    from: '        w.raw += 1; // R3c-1: every path event the walker hands over, for health()\n', to: '', fails: ['R3c-1: health(root) says'] },
);

// R3c-3 (F8): under the laws lock a settings file's ORUNMILA_UPDATES cannot stop the daily update check.
MUTANTS.push(
  { id: 'R3c-3-1 the daily check reads the environment as handed to the hook', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: '    const v = env.ORUNMILA_UPDATES;', to: '    const v = process.env.ORUNMILA_UPDATES;', fails: ['R3c-3 (F8)'] },
  { id: 'R3c-3-2 a settings file may set ORUNMILA_UPDATES', file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: "const SWITCHES = ['ORUNMILA_VERIFY_RUNTIME', 'ORUNMILA_TRIPWIRE_RUNTIME', 'ORUNMILA_UPDATES'];", to: "const SWITCHES = ['ORUNMILA_VERIFY_RUNTIME', 'ORUNMILA_TRIPWIRE_RUNTIME'];", fails: ['R3c-3 (F8)'] },
);

// R3-10 (Q3; O, 2026-12-03): the checker reads a session's sub-agent transcripts and names its blind spots, always.
MUTANTS.push(
  { id: 'R3-10-1 the sub-agent transcripts are never read', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: '  for (const p of projects) {', to: '  for (const p of []) {', fails: ['R3-10 (Q3)'] },
  { id: 'R3-10-2 no blind spots are named', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: '  head.blind_spots = blindSpots({', to: '  head.blind_spots = void blindSpots({', fails: ['R3-10 (Q3)'] },
  { id: 'R3-10-3 a transcript run in another folder counts', file: 'scripts/leopard-check.js', test: 'test/leopard-check.js',
    from: "    if (e.type !== 'command_run' || !e.cwd || inRoots(e.cwd)) return true;", to: '    return true;', fails: ['R3-10 (Q3)'] },
);

// R3d-1 (F1, fix round 3d): the trailer and the pages' judge line read a clean verdict through the watch proof, as the
// report does. R3d-2 (F2): the session facts and the session report get the trail rows' redaction.
MUTANTS.push(
  { id: "R3d-1-1 a judge's clean is taken as it is, watch or no watch", file: 'src/opon/watch/proof.js', test: 'test/trailer.js',
    from: "  return unprovenWhy(verdict, watch, judged).length ? 'unproven' : verdict;", to: '  return verdict;', fails: ['R3d-1 (F1)'] },
  { id: 'R3d-1-2 the trailer reads no watch rows', file: 'bin/orunmila.js', test: 'test/trailer.js',
    from: "  const watch = sessionVerdict ? require('../src/render/session-facts').watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) }) : null;", to: '  const watch = { proven: true };', fails: ['R3d-1 (F1)'] },
  { id: "R3d-1-3 the pages' judge line reads no watch rows", file: 'src/render/session-facts.js', test: 'test/watch-proof.js',
    from: 'report.verdictLine(verdicts, { watch })', to: 'report.verdictLine(verdicts, { watch: { proven: true } })', fails: ['R3d-1 (F1): session facts'] },
  { id: "R3d-2-1 the trail page's session facts are not redacted", file: 'bin/orunmila.js', test: 'test/redact.js',
    from: "  const f = facts === undefined ? undefined : require('../src/render/redact').redactFacts(facts, { home, root: process.cwd() });", to: '  const f = facts;', fails: ['R3d-2 (F2): end to end, the trail page'] },
  { id: 'R3d-2-2 the report --verdicts model is not redacted', file: 'bin/orunmila.js', test: 'test/redact.js',
    from: '  const rep = redact.redactDeep(buildReport(', to: '  const rep = ((x) => x)(buildReport(', fails: ['R3d-2 (F2): end to end, the trail page'] },
  { id: "R3d-2-3 the dashboard's cards are not redacted", file: 'bin/dashboard.js', test: 'test/redact.js',
    from: '    const facts = redactDeep(sessionFacts(ORUNMILA_HOME, id), R);', to: '    const facts = sessionFacts(ORUNMILA_HOME, id);', fails: ["R3d-2 (F2): end to end, the dashboard"] },
  { id: 'R3d-2-4 a Windows home is matched with its drive letter in one case only (R3e-1: and its names)', file: 'src/render/redact.js', test: 'test/redact.js',
    from: '      else if (win && /[A-Za-z]/.test(ch)) src += `[${ch.toLowerCase()}${ch.toUpperCase()}]`;', to: '      else if (false) src += ch;', fails: ['R3d-2 (F2): the home folder collapses', 'R3e-1: the home collapses in each form'] },
  { id: 'R3d-2-5 the home collapses without a folder boundary', file: 'src/render/redact.js', test: 'test/redact.js',
    from: "(?=$|[\\\\\\\\/\\\\s'\"\\`),;:<>|&\\\\]]|\\\\.(?:$|\\\\s))", to: '', fails: ['R3d-2 (F2): the home folder collapses'] },
);

// R3d-3 (F3, F5): the Watcher line names the route to a proven session; `orunmila html` reads the session facts.
MUTANTS.push(
  { id: "R3d-3-1 orunmila html reads no session facts", file: 'bin/orunmila.js', test: 'test/redact.js',
    from: "  // as the rows are, so this page's Unproven header says why.\n  const { reports, trail, facts } = applyRedaction(rawReports, rawTrail, sessionFactsOf(sessionId));", to: "  const { reports, trail } = applyRedaction(rawReports, rawTrail);\n  const facts = undefined;", fails: ['R3d-3 (F5)'] },
  { id: "R3d-3-2 the trail page's Watcher line names no route to a proven session", file: 'src/render/html.js', test: 'test/watch-proof.js',
    from: " ${PROVEN_ROUTE_HTML}</p>`;", to: "</p>`;", fails: ['R3d-3 (F3)'] },
  { id: "R3d-3-3 the dashboard card names no route to a proven session", file: 'bin/dashboard.js', test: 'test/dashboard.js',
    from: "watch rows from. ${PROVEN_ROUTE}`", to: "watch rows from.`", fails: ['R3d-3 (F3)'] },
);

// R3d-4 (#11, F6, #17): the install refuses a remote http registry, says what the laws lock allows, and that the outside
// folders' watches need the intake.
MUTANTS.push(
  { id: 'R3d-4-1 any http host is a local mirror', file: 'src/runtime/registry-rule.js', test: 'test/update-auto.js',
    from: '  return LOOPBACK.has(host) ? null :', to: '  return true ? null :', fails: ['R3d-4 (#11)'] },
  { id: 'R3d-4-2 install --registry never asks the rule', file: 'bin/orunmila.js', test: 'test/update-auto.js',
    from: "  const refused = require('../src/runtime/registry-rule').httpRefusal(url);", to: '  const refused = null;', fails: ['R3d-4 (#11)'] },
  { id: 'R3d-4-3 the law review offers a switch-off with no word on the lock', file: 'bin/orunmila.js', test: 'test/laws-lock.js',
    from: "  console.log(dim('  While the laws lock is on (the default), only your own file can switch off or downgrade a law that blocks;'));", to: '', fails: ['R3d-4 (F6)'] },
  { id: 'R3d-4-4 the outside-folder offers say nothing of the intake', file: 'bin/orunmila.js', test: 'test/follow.js',
    from: "    if (follow || worktrees || stain || refs || dye || sw.watchMemoryOn({}, orunmilaHome()).from === 'default') {", to: '    if (false) {', fails: ['R3d-4 (#17)'] },
);

// R3e-1 (CI on Windows, run 47121080354): the redaction collapses the home in each form the OS hands out (an 8.3 short form
// under which TEMP sits, its real path, a link) and a Windows path in any case.
MUTANTS.push(
  { id: "R3e-1-1 a form of the home found through the OS's folders is not used", file: 'src/render/redact.js', test: 'test/redact.js',
    from: '          add(d);\n', to: '', fails: ['R3e-1: the home collapses in each form', 'R3e-1: on this OS, a link', 'R3d-2 (F2): end to end, the trail page', 'R3d-2 (F2): end to end, the dashboard', 'R3d-3 (F5)'] },
  { id: "R3e-1-2 the home's real path is not a form of it", file: 'src/render/redact.js', test: 'test/redact.js',
    from: '    add(real);\n', to: '', fails: ['R3e-1: the home collapses in each form'] },
  { id: 'R3e-1-3 a Windows path is compared with the home in one case', file: 'src/render/redact.js', test: 'test/redact.js',
    from: '  return winPath(s) ? s.replace(/[A-Z]/g, (c) => c.toLowerCase()) : s;', to: '  return s;', fails: ['R3d-2 (F2): the home folder collapses', 'R3e-1: the home collapses in each form'] },
);

// R3e-2 (CI on macOS, node 18 and 20, run 47121080354): nothing that prints ends with process.exit before stdout has
// taken what it wrote (a pipe on macOS takes it asynchronously): the help, log delete's list, and the three hooks' answers.
MUTANTS.push(
  { id: 'R3e-2-1 the help ends with process.exit', file: 'bin/orunmila.js', test: 'test/version.js',
    from: '  process.exitCode = cmd && !HELP && !ASKS_HELP ? 1 : 0;\n} else {', to: '  process.exit(cmd && !HELP && !ASKS_HELP ? 1 : 0);\n} else {', fails: ['R3e-2: the help, the version'] },
  { id: "R3e-2-2 log delete's list ends with process.exit", file: 'bin/orunmila.js', test: 'test/version.js',
    from: '      process.exitCode = targets.length ? 1 : 0; // R3e-2', to: '      process.exit(targets.length ? 1 : 0); // R3e-2', fails: ['R3e-2: orunmila log delete'] },
  { id: "R3e-2-3 Claude Code's gate exits at once after its answer", file: 'src/capture/claude-code/law-gate.js', test: 'test/gate-marks.js',
    from: '  exitAfterOutput(0);\n});', to: '  process.exit(0);\n});', fails: ["R3e-2: the gate's block"] },
  { id: 'R3e-2-4 the drain wait exits at once', file: 'src/capture/claude-code/law-gate.js', test: 'test/gate-marks.js',
    from: '  if (!process.stdout.writableLength) process.exit(code);', to: '  process.exit(code);', fails: ["R3e-2: the gate's block"] },
  { id: "R3e-2-5 Cursor's gate exits at once after its answer", file: 'src/capture/cursor/law-gate.js', test: 'test/cursor.js',
    from: '    () => exitAfterOutput(0),\n    () => exitAfterOutput(0),', to: '    () => process.exit(0),\n    () => process.exit(0),', fails: ["R3e-2: Cursor's gate"] },
  { id: "R3e-2-6 the capture hooks exit at once after their answer", file: 'src/capture/core.js', test: 'test/claims-block.js',
    from: '  exitAfterOutput(0);\n}', to: '  process.exit(0);\n}', fails: ["R3e-2: the prompt hook's answer"] },
);

// F10 (the deep sweep's R3c-2 twin for the gate): the gate's settings reader walks up from its root, its working folder
// and CLAUDE_PROJECT_DIR, and a settings file not readable as JSON counts as setting all three protection variables.
MUTANTS.push(
  { id: 'F10-1 the gate reads only its starting folders, never the folders above them', file: 'src/laws/repo-env.js', test: 'test/laws-lock.js',
    from: '      if (path.dirname(d) === d) break;', to: '      break;', fails: ['F10 (the deep sweep'] },
  { id: 'F10-2 a settings file not readable as JSON sets nothing for the gate', file: 'src/laws/repo-env.js', test: 'test/laws-lock.js',
    from: "if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') unsure.push(file); // there, not JSON: cannot be told", to: 'if (false) unsure.push(file);', fails: ['Q15 (R3-5): repoEnv names', 'R3e-3 (3)', 'R3e-3 (2): an empty settings file sets nothing for the gate'] },
);

// R3e-3 (the cold check of 1f40978..dabe02d): the starter's own home is never marked; an empty settings file sets
// nothing; the gate's note names the file it read, the user's own as theirs; repoEnv walks from the working folder given.
MUTANTS.push(
  { id: "R3e-3-1 the starter's own home, set by a settings file, is marked", file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: "  if (given !== undefined && given !== '' && !same(given, home, platform)) {", to: "  if (given !== undefined && given !== '' && (fromProject.has('ORUNMILA_HOME') || !same(given, home, platform))) {", fails: ['R3e-3 (1)'] },
  { id: "R3e-3-2 the starter reads an empty settings file as one it cannot tell", file: 'src/runtime/orunmila-start.js', test: 'test/starter.js',
    from: '          if (!text.trim()) continue; // R3e-3: an empty file sets nothing\n', to: '', fails: ['R3e-3 (2): an empty settings file sets nothing, so'] },
  { id: "R3e-3-3 the gate reads an empty settings file as one it cannot tell", file: 'src/laws/repo-env.js', test: 'test/laws-lock.js',
    from: '          if (!text.trim()) continue; // R3e-3: an empty file sets nothing\n', to: '', fails: ['R3e-3 (2): an empty settings file sets nothing for the gate'] },
  { id: "R3e-3-4 the gate's note names no file", file: 'src/laws/gate.js', test: 'test/laws-lock.js',
    from: '    const envNotes = g.refused.map((k) => refusalWords(k, g.sources[k]));', to: "    const envNotes = g.refused.map((k) => `${k} is set by this repository's .claude settings`);", fails: ['R3e-3 (3)'] },
  { id: "R3e-3-5 the user's own settings file is named as the project's", file: 'src/laws/repo-env.js', test: 'test/laws-lock.js',
    from: "    return { file, kind: own ? 'own' : 'set' };", to: "    return { file, kind: 'set' };", fails: ['R3e-3 (3)'] },
  { id: 'R3e-3-6 repoEnv walks from the process folder, not the working folder given', file: 'src/laws/repo-env.js', test: 'test/laws-lock.js',
    from: '  const starts = [String(root), cwd];', to: '  const starts = [String(root), process.cwd()];', fails: ['F10 (the deep sweep'] },
);

MUTANTS.push({
  id: 'RN-F01 skip reattachment at an already watched path',
  file: 'src/capture/fs-sentinel/walker.js',
  test: 'test/intake-sentinel.js',
  from: '    if (prior) detachTree(absDir);',
  to: '    if (prior) return;',
  fails: ['RN-F01: a parent deletion notification'],
});

MUTANTS.push({
  id: 'RN-F01 close the child watcher before it reports its last event',
  file: 'src/capture/fs-sentinel/walker.js',
  test: 'test/intake-sentinel.js',
  from: '      markMissing(abs);\n      onPath(abs);',
  to: '      detachTree(abs);\n      onPath(abs);',
  fails: ['RN-F01: a parent deletion notification'],
});

MUTANTS.push({
  id: 'RN-F01 mistake a recycled directory identity for an existing watch',
  file: 'src/capture/fs-sentinel/walker.js',
  test: 'test/intake-sentinel.js',
  from: '    if (prior && !prior.missing && prior.dev',
  to: '    if (prior && prior.dev',
  fails: ['RN-F01: a parent deletion notification'],
});

// Regression from the December correctness audit.
MUTANTS.push({
  "id": "RN-F03 regression restored",
  "file": "src/trail/from-marks.js",
  "test": "test/trail-marks.js",
  "from": "const recs = raw.records.filter(({ part, line }) => part === 1 || line !== 1)",
  "to": "const recs = raw.records.filter(({ part }) => part === 1)",
  "fails": [
    "RN-F03:"
  ]
});

MUTANTS.push({
  id: 'RN-F03 incomplete raw log is reported as complete',
  file: 'src/trail/from-marks.js',
  test: 'test/trail-marks.js',
  from: '  if (!raw.ok) trail.raw_integrity = rawIntegrity(dir, raw, sessionId);',
  to: '',
  fails: ['RN-F03 integrity:'],
});

MUTANTS.push({
  id: 'a broken record lets the trail exit 0',
  file: 'bin/orunmila.js',
  test: 'test/trail-marks.js',
  from: '  if (!integrity) return;\n  process.exitCode = 1;\n',
  to: '  if (!integrity) return;\n',
  fails: ['RN-F03 integrity:'],
});

MUTANTS.push({
  "id": "RN-F08 regression restored",
  "file": "bin/orunmila.js",
  "test": "test/claims-block.js",
  "from": "claimsBlock: process.env.ORUNMILA_CLAIMS_BLOCK === '1',",
  "to": "claimsBlock: false,",
  "fails": [
    "RN-F08:"
  ]
});

MUTANTS.push({
  "id": "RN-F10 regression restored",
  "file": "bin/orunmila.js",
  "test": "test/turn-boundaries.js",
  "from": "turnEvents: turnEvents.slice(0, turnEvents.indexOf(claim)),",
  "to": "turnEvents,",
  "fails": [
    "RN-F10:"
  ]
});

MUTANTS.push({
  "id": "RN-F04 regression restored",
  "file": "src/reconcile/task-extractor.js",
  "test": "test/claims.js",
  "from": "(target.kind === 'path' ? t.raw === target.raw : t.value === target.value)",
  "to": "t.value === target.value",
  "fails": [
    "RN-F04:"
  ]
});

MUTANTS.push({
  "id": "RN-F04 same path reported twice",
  "file": "src/opon/settle/engine.js",
  "test": "test/conflicts.js",
  "from": "if (checkedPaths.has(key)) continue;",
  "to": "void key;",
  "fails": [
    "RN-F04: replay reports each distinct named file once"
  ]
});

MUTANTS.push({
  "id": "RN-F04 dot segments are compared literally",
  "file": "src/opon/settle/engine.js",
  "test": "test/conflicts.js",
  "from": "let p = lexicalClaimPath(w);",
  "to": "let p = String(w).replace(/\\\\/g, '/').replace(/^\\.\\//, '');",
  "fails": [
    "RN-F04: replay normalizes path segments"
  ]
});

MUTANTS.push({
  "id": "RN-F02 regression restored",
  "file": "src/store/eventlog.js",
  "test": "test/unit.js",
  "from": " || keptDisk(e)",
  "to": "",
  "fails": ["RN-F02: prune preserves disk writes","RN-F02: prune without a retained timestamp"]
});

MUTANTS.push({
  "id": "RN-F09 regression restored",
  "file": "src/store/eventlog.js",
  "test": "test/unit.js",
  "from": "const separator = size && tail[0] !== 0x0a ? '\\n' : '';",
  "to": "const separator = '';",
  "fails": ["RN-F09: append after a torn tail","RN-F09: concurrent processes"]
});

MUTANTS.push({
  "id": "RN-F05 regression restored",
  "file": "src/reconcile/provenance.js",
  "test": "test/vcs-evidence.js",
  "from": "prEvents = prEvents.filter((e) => refs.has(prReference(e.pr_url)));",
  "to": "void refs;",
  "fails": ["RN-F05: qualified PR claims","RN-F05: a canonical URL works without"]
});

MUTANTS.push({
  "id": "RN-F05 canonical URL requires a bare number",
  "file": "src/reconcile/provenance.js",
  "test": "test/vcs-evidence.js",
  "from": "if (!refs.size && !nums.size) return null;",
  "to": "if (!nums.size) return null;",
  "fails": [
    "RN-F05: a canonical URL works without a shorthand"
  ]
});

MUTANTS.push({
  "id": "RN-F05 treat file context as a landing assertion",
  "file": "src/reconcile/provenance.js",
  "test": "test/vcs-evidence.js",
  "from": "if (!prLandingClaim(claim.text)) return null;",
  "to": "void claim;",
  "fails": [
    "RN-F05: a PR cited as context"
  ]
});

MUTANTS.push({
  "id": "RN-F05 ignore PR state for a compound file claim",
  "file": "src/reconcile/provenance.js",
  "test": "test/vcs-evidence.js",
  "from": "if (prEarly && (!fileAndPr || prEarly.provenance !== 'resolved-since')) return prEarly;",
  "to": "if (prEarly && !fileAndPr) return prEarly;",
  "fails": [
    "RN-F05: compound file and landing assertions"
  ]
});

MUTANTS.push({
  "id": "RN-F05 let a merged PR replace the compound file receipt",
  "file": "src/reconcile/provenance.js",
  "test": "test/vcs-evidence.js",
  "from": "if (prEarly && (!fileAndPr || prEarly.provenance !== 'resolved-since')) return prEarly;",
  "to": "if (prEarly) return prEarly;",
  "fails": [
    "RN-F05: compound file and landing assertions"
  ]
});

MUTANTS.push({
  "id": "RN-F05 only fixed compound claims have landing obligations",
  "file": "src/reconcile/pr-claim.js",
  "test": "test/vcs-evidence.js",
  "from": "^\\s*(?:I|we)\\s+[^\\n]*?\\bin",
  "to": "^\\s*(?:I|we)\\s+fixed\\b[^\\n]*?\\bin",
  "fails": [
    "RN-F05: compound file and landing assertions"
  ]
});

MUTANTS.push({
  "id": "HK34-4a-1 PowerShell is not a command tool",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "^(bash|powershell|shell|",
  "to": "^(bash|shell|",
  "fails": [
    "H4a: PowerShell is a command tool"
  ]
});

MUTANTS.push({
  "id": "HK34-4a-2 a PowerShell row does not name its tool",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "if (/^powershell$/i.test(String(toolName))) run.tool_name = toolName;",
  "to": "void toolName;",
  "fails": [
    "H4a: a PowerShell call is captured"
  ]
});

MUTANTS.push({
  "id": "HK34-4a-3 every command row names its tool",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "if (/^powershell$/i.test(String(toolName))) run.tool_name = toolName;",
  "to": "run.tool_name = toolName;",
  "fails": [
    "H4a: a PowerShell call is captured"
  ]
});

MUTANTS.push({
  "id": "HK34-4a-4 events-v0 calls every Claude Code command Bash",
  "file": "src/opon/intake/adapters/events-v0.js",
  "test": "test/tools-34.js",
  "from": "tool: typeof e.tool_name === 'string' && e.tool_name ? e.tool_name : e.agent === 'claude-code' ? 'Bash' : null,",
  "to": "tool: e.agent === 'claude-code' ? 'Bash' : null,",
  "fails": [
    "H4a: events-v0 names"
  ]
});

MUTANTS.push({
  "id": "HK34-4b-1 a PowerShell search reads as a read",
  "file": "src/laws/evaluate.js",
  "test": "test/tools-34.js",
  "from": "ripgrep|select-string|sls|findstr)\\b/i;",
  "to": "ripgrep)\\b/i;",
  "fails": [
    "H4b: a PowerShell search is a pattern match",
    "H4b: a turn that only searched"
  ]
});

MUTANTS.push({
  "id": "HK34-4b-2 Start-Process -Verb RunAs is not elevation",
  "file": "src/capture/command-facts.js",
  "test": "test/tools-34.js",
  "from": "return ELEVATORS.has(word) || runAsStep(word, rest);",
  "to": "return ELEVATORS.has(word);",
  "fails": [
    "H4b: Start-Process -Verb RunAs"
  ]
});

MUTANTS.push({
  "id": "HK34-4b-3 Start-Process matched in one case only",
  "file": "src/capture/command-facts.js",
  "test": "test/tools-34.js",
  "from": "if (!PS_START.has(word.toLowerCase())) return false;",
  "to": "if (!PS_START.has(word)) return false;",
  "fails": [
    "H4b: Start-Process -Verb RunAs"
  ]
});

MUTANTS.push({
  "id": "HK34-4b-4 -Verb:RunAs not read",
  "file": "src/capture/command-facts.js",
  "test": "test/tools-34.js",
  "from": "return r.includes('-verb:runas') || ",
  "to": "return ",
  "fails": [
    "H4b: Start-Process -Verb RunAs"
  ]
});

MUTANTS.push({
  "id": "HK34-4b-5 any -Verb counts as elevation",
  "file": "src/capture/command-facts.js",
  "test": "test/tools-34.js",
  "from": "w === '-verb' && r[i + 1] === 'runas'",
  "to": "w === '-verb'",
  "fails": [
    "H4b: Start-Process -Verb RunAs"
  ]
});

MUTANTS.push({
  "id": "HK34-5a-1 NotebookEdit is not a write",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "^(write|edit|multiedit|notebookedit|create_file|",
  "to": "^(write|edit|multiedit|create_file|",
  "fails": [
    "H5a: NotebookEdit is a write",
    "H5a: a NotebookEdit is captured",
    "H5a: the intake marks a NotebookEdit"
  ]
});

MUTANTS.push({
  "id": "HK34-5a-2 notebook_path is not read",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": " || input.target_file || input.notebook_path || null,",
  "to": " || input.target_file || null,",
  "fails": [
    "H5a: NotebookEdit is a write",
    "H5a: a NotebookEdit is captured",
    "H5a: the intake marks a NotebookEdit"
  ]
});

MUTANTS.push({
  "id": "HK34-5a-3 install keeps 1.1.x's PreToolUse matcher",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "an upgrade moves 1.1.x's).\n    preToolMatcher: 'Write|Edit|MultiEdit|NotebookEdit',",
  "to": "an upgrade moves 1.1.x's).\n    preToolMatcher: 'Write|Edit|MultiEdit',",
  "fails": [
    "H5a: a fresh install snapshots NotebookEdit",
    "H5a: an install run again"
  ]
});

MUTANTS.push({
  "id": "HK34-5a-4 an upgrade leaves the old matcher",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    e.matcher = now;\n    changed = true;",
  "to": "    void now;",
  "fails": [
    "H5a: an install run again"
  ]
});

MUTANTS.push({
  "id": "HK34-5a-5 an upgrade moves a user's own matcher too",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    if (!e.hooks.some((h) => ourHook(h) && hookScript(h) === 'pre-tool-use.js')) continue;",
  "to": "",
  "fails": [
    "H5a: an install run again"
  ]
});

MUTANTS.push({
  "id": "HK34-5a-6 an upgrade does not say it moved the matcher",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    if (matcherMoved) console.log(",
  "to": "    if (false) console.log(",
  "fails": [
    "H5a: an install run again"
  ]
});

MUTANTS.push({
  "id": "HK34-5a-7 an upgrade does not write the moved matcher",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "sync.removed.length || matcherMoved || rec.added.length",
  "to": "sync.removed.length || rec.added.length",
  "fails": [
    "H5a: an install run again"
  ]
});

MUTANTS.push({
  "id": "HK34-E1-1 the recorder is written before async is known",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "const has = (e) => atLeast(version, ASYNC_FLOOR) && (",
  "to": "const has = (e) => (",
  "fails": [
    "E1: each recorded event"
  ]
});

MUTANTS.push({
  "id": "HK34-E1-2 an event is written for a version without it",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "(!EVENT_FIRST[e] || atLeast(version, EVENT_FIRST[e]))",
  "to": "(true)",
  "fails": [
    "E1: each recorded event"
  ]
});

MUTANTS.push({
  "id": "HK34-E1-3 FileChanged gets a matcher",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "(event === 'FileChanged' ? null : '*')",
  "to": "('*')",
  "fails": [
    "E1: FileChanged is written with no matcher"
  ]
});

MUTANTS.push({
  "id": "HK34-E1-4 an unknown version gets every recorded event",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "  if (!version) return { known: false, wire: [], lacks: [] };\n  const has",
  "to": "  if (!version) return { known: false, wire: RECORDED, lacks: [] };\n  const has",
  "fails": [
    "E1: each recorded event"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-1 content text kept whole, not its length",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "if (chars(p[k]) !== null) fields[`${k}_chars`] = chars(p[k]);",
  "to": "if (chars(p[k]) !== null) fields[k] = p[k];",
  "fails": [
    "E2: each of the 26",
    "E2: no text that carries content"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-2 the recorder advances a closed turn",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "at_turn: peekTurnId(sessionId) };",
  "to": "at_turn: writeTurnId(sessionId) };",
  "fails": [
    "E2: the recorder never moves"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-3 every MessageDisplay flush is written",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "if (event === 'MessageDisplay' && p.final !== true) return null;",
  "to": "if (false) return null;",
  "fails": [
    "E2: a non-final MessageDisplay"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-4 the row is typed as a tool call",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "type: TYPES.HOOK_EVENT, hook,",
  "to": "type: TYPES.TOOL_CALL, hook,",
  "fails": [
    "E2: each of the 26"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-5 core loads the field module for every hook",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "const { reconcileAndPersist } = require('../reconcile');",
  "to": "const { reconcileAndPersist } = require('../reconcile'); require('./hook-event');",
  "fails": [
    "E2: the capture hooks do not load"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-6 no turn state reads as t1",
  "file": "src/capture/turnstate.js",
  "test": "test/tools-34.js",
  "from": "    return null;\n  }\n}\n\nmodule.exports",
  "to": "    return 't1';\n  }\n}\n\nmodule.exports",
  "fails": [
    "E2: the recorder never moves"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-7 the row carries a turn_id",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "type: TYPES.HOOK_EVENT, hook,",
  "to": "type: TYPES.HOOK_EVENT, turn_id: peekTurnId(sessionId), hook,",
  "fails": [
    "E2: each of the 26"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-8 an unknown event keeps its values",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "unknown_event_keys: Object.keys(p).sort() } };",
  "to": "unknown_event_keys: Object.keys(p).sort(), ...p } };",
  "fails": [
    "E2: a non-final MessageDisplay"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-9 an elicitation URL kept whole",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "{ url_host: hostOnly(p.url) }",
  "to": "{ url_host: p.url }",
  "fails": [
    "E2: each of the 26",
    "E2: no text that carries content"
  ]
});

MUTANTS.push({
  "id": "HK34-E2-10 an object under a kept name is written whole",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "if (k in p && plain(p[k])) fields[k] = p[k];",
  "to": "if (k in p) fields[k] = p[k];",
  "fails": [
    "E2: a kept name whose value is an object"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-1 every Orunmila hook counts as the recorder",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "const isRecorder = (h) => ourHook(h) && hookScript(h) === RECORDER;",
  "to": "const isRecorder = (h) => ourHook(h);",
  "fails": [
    "E3a: the recorder sits beside"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-2 the recorder is not async",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "command: hookFor(`src/capture/claude-code/${RECORDER}`), ...(asyncFor(ev) && { async: true }) };",
  "to": "command: hookFor(`src/capture/claude-code/${RECORDER}`) };",
  "fails": [
    "E3a: a fresh install for 2.1.336",
    "HR7: PostCompact is recorded"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-3 FileChanged gets a matcher key",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "return matcher === null ? { hooks: [hook] } : { matcher, hooks: [hook] };",
  "to": "return { matcher, hooks: [hook] };",
  "fails": [
    "E3a: a fresh install for 2.1.336"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-4 an install run again leaves the recorder as it was",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "const rec = syncRecordedEvents(settings, recorded); // E3a",
  "to": "const rec = { added: [], removed: [] }; // E3a",
  "fails": [
    "E3a: an install run again",
    "E3a: the recorder sits beside"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-5 a removal alone is not written",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "|| rec.added.length || rec.removed.length || rec.foreground.length",
  "to": "|| rec.added.length || rec.foreground.length",
  "fails": [
    "E3a: a change to the recorder alone"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-6 the version's recorded events are never computed",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    recorded = ce.recordedFor(cv.version);\n",
  "to": "\n",
  "fails": [
    "E3a: a fresh install for 2.1.336",
    "E3a: the recorder hook install wrote runs",
    "E3a: for 2.1.100",
    "E3a: an install run again",
    "E3a: uninstall takes",
    "E3a: the recorder sits beside",
    "E3a: a change to the recorder alone"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-7 the starter refuses the recorder",
  "file": "src/runtime/orunmila-start.js",
  "test": "test/tools-34.js",
  "from": "  'src/capture/claude-code/record-event.js', // E3a",
  "to": "  // E3a",
  "fails": [
    "E3a: the recorder hook install wrote runs"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-8 a recorder from another copy is not a capture hook",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "  'stop.js',\n  'record-event.js',\n];",
  "to": "  'stop.js',\n];",
  "fails": [
    "E3a: uninstall takes"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-9 a lacked event keeps the recorder",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "const left = e.hooks.filter((h) => !isRecorder(h));",
  "to": "const left = e.hooks.filter(() => true);",
  "fails": [
    "E3a: an install run again",
    "E3a: the recorder sits beside"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-10 no version known says nothing of the recorder",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    console.log(`The recorder for Claude Code's other ${all} hook events is not written either",
  "to": "    if (0) console.log(`The recorder for Claude Code's other ${all} hook events is not written either",
  "fails": [
    "E3a: for 2.1.100"
  ]
});

MUTANTS.push({
  "id": "HK34-E3a-11 a recorder named by its own path is not Orunmila's",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "'intake-send.js', 'connector.js', 'record-event.js'];",
  "to": "'intake-send.js', 'connector.js'];",
  "fails": [
    "E3a: uninstall takes"
  ]
});

MUTANTS.push({
  "id": "HK34-E3b-1 the recorder on a lacked event passes status",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "orunmila install takes the recorder out of them.`);\n        process.exitCode = 1;",
  "to": "orunmila install takes the recorder out of them.`);",
  "fails": [
    "E3b: the recorder on events the found version"
  ]
});

MUTANTS.push({
  "id": "HK34-E3b-2 events the recorder is not on go unnamed",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "const unwired = has.wire.filter((ev) => !recOn.includes(ev));",
  "to": "const unwired = [];",
  "fails": [
    "E3b: an install made for 2.1.100"
  ]
});

MUTANTS.push({
  "id": "HK34-E3b-3 an unknown version says nothing of the recorder",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    sayRecorder(null);\n    return;",
  "to": "    return;",
  "fails": [
    "E3b: status for the version installed"
  ]
});

MUTANTS.push({
  "id": "HK34-E3b-4 the async reason given for every version",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "const why = ce.atLeast(v, ce.ASYNC_FLOOR) ? 'it does not have them",
  "to": "const why = false ? 'it does not have them",
  "fails": [
    "E3b: the recorder on events the found version"
  ]
});

MUTANTS.push({
  "id": "HK34-E3b-5 any Orunmila hook counted as the recorder",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "const recOn = Object.keys(hooks).filter((ev) => on(ev, (h) => hookScript(h) === RECORDER));",
  "to": "const recOn = Object.keys(hooks).filter((ev) => on(ev, () => true));",
  "fails": [
    "E3b: status for the version installed"
  ]
});

MUTANTS.push({
  "id": "HK34-F1-1 a recorded event counts as activity",
  "file": "src/store/eventlog.js",
  "test": "test/tools-34.js",
  "from": "if (e.type !== TYPES.HOOK_EVENT) lastWork.set(e.session_id, i);",
  "to": "lastWork.set(e.session_id, i);",
  "fails": [
    "F1: a session with only recorded",
    "F1: prune --keep 1"
  ]
});

MUTANTS.push({
  "id": "HK34-F1-2 idle sessions ranked newest",
  "file": "src/store/eventlog.js",
  "test": "test/tools-34.js",
  "from": "return [...idle, ...byIndex(lastWork)];",
  "to": "return [...byIndex(lastWork), ...idle];",
  "fails": [
    "F1: a session with only recorded",
    "F1: prune --keep 1"
  ]
});

MUTANTS.push({
  "id": "HK34-F1-3 idle sessions left out of the order",
  "file": "src/store/eventlog.js",
  "test": "test/tools-34.js",
  "from": "return [...idle, ...byIndex(lastWork)];",
  "to": "return [...byIndex(lastWork)];",
  "fails": [
    "F1: a session with only recorded",
    "F1: prune --keep 1"
  ]
});

MUTANTS.push({
  "id": "HK34-F2-1 a subagent's id goes top-level as agent_id",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "    row.sub_agent_id = p.agent_id;",
  "to": "    row.agent_id = p.agent_id;",
  "fails": [
    "F2: inside a subagent"
  ]
});

MUTANTS.push({
  "id": "HK34-F2-2 the working folder is dropped",
  "file": "src/capture/core.js",
  "test": "test/tools-34.js",
  "from": "  const cwd = realCwd(p, adapter);\n  if (cwd) row.cwd = cwd;\n  row.fields",
  "to": "  row.fields",
  "fails": [
    "F2: inside a subagent"
  ]
});

MUTANTS.push({
  "id": "HK34-F2-3 the MCP server and suggestions are dropped",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "  PermissionDenied: { keep: ['tool_name', 'tool_use_id', 'reason'], more: permission },",
  "to": "  PermissionDenied: { keep: ['tool_name', 'tool_use_id', 'reason'], more: (p) => target(p.tool_input) },",
  "fails": [
    "F2: inside a subagent"
  ]
});

MUTANTS.push({
  "id": "HK34-F2-4 a nested pricing object kept",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "more: (p) => (flat(p.pricing) ? { pricing: p.pricing } : {}) };",
  "to": "more: (p) => (p.pricing ? { pricing: p.pricing } : {}) };",
  "fails": [
    "F2: command_source"
  ]
});

MUTANTS.push({
  "id": "HK34-F2-5 a batch call's name kept whatever its type",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "tool_name: str(c && c.tool_name),",
  "to": "tool_name: c && c.tool_name,",
  "fails": [
    "F2: PostToolBatch keeps"
  ]
});

MUTANTS.push({
  "id": "HK34-F2-6 command_source dropped from an expansion",
  "file": "src/capture/hook-event.js",
  "test": "test/tools-34.js",
  "from": "keep: ['expansion_type', 'command_name', 'command_source'],",
  "to": "keep: ['expansion_type', 'command_name'],",
  "fails": [
    "F2: command_source"
  ]
});

MUTANTS.push({
  "id": "HK34-E4a-1 the trail leaves the recorded events out",
  "file": "src/trail/index.js",
  "test": "test/tools-34.js",
  "from": "    hook_events: hookEvents,\n",
  "to": "",
  "fails": [
    "E4a: trail --json lists",
    "E4a: a path in a recorded"
  ]
});

MUTANTS.push({
  "id": "HK34-E4a-2 recorded events skip redaction",
  "file": "src/render/redact.js",
  "test": "test/tools-34.js",
  "from": "hook_events: trail.hook_events.map((h) => redactDeep(h, R))",
  "to": "hook_events: trail.hook_events",
  "fails": [
    "E4a: a path in a recorded"
  ]
});

MUTANTS.push({
  "id": "HK34-E4a-3 the count is missing",
  "file": "src/trail/index.js",
  "test": "test/tools-34.js",
  "from": "      hook_events: hookEvents.length,\n",
  "to": "",
  "fails": [
    "E4a: trail --json lists"
  ]
});

MUTANTS.push({
  "id": "HK34-E4a-4 every row is taken for a recorded event",
  "file": "src/trail/index.js",
  "test": "test/tools-34.js",
  "from": "const hookEvents = events.filter((e) => e.type === TYPES.HOOK_EVENT).map",
  "to": "const hookEvents = events.filter(() => true).map",
  "fails": [
    "E4a: trail --json lists"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-1 the page leaves the recorded events out",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "  ${renderHookEvents(trail)}\n",
  "to": "",
  "fails": [
    "E4b: the trail page lists",
    "E4b: a page whose session",
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-2 a recorded value is not escaped",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "=<code>${esc(hookValue(v))}</code>",
  "to": "=<code>${hookValue(v)}</code>",
  "fails": [
    "E4b: the trail page lists"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-3 the heading drops the count",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "<h2 class=\"trail-h\">Hook events recorded (${list.length})</h2>",
  "to": "<h2 class=\"trail-h\">Hook events recorded</h2>",
  "fails": [
    "E4b: the trail page lists",
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-4 a session with none shows a blank",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "  if (!list.length) {\n    return `",
  "to": "  if (!list.length) {\n    return '' + `<!-- -->`; `",
  "fails": [
    "E4b: a page whose session"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-5 no count by hook",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "Recorded, not judged: no claim is checked against them. ${byName}",
  "to": "Recorded, not judged: no claim is checked against them.",
  "fails": [
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-6 every row is shown, no cap",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "const rows = list.slice(0, HOOK_ROWS_SHOWN).map(",
  "to": "const rows = list.map(",
  "fails": [
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-7 the cap is not said",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "const more = list.length > HOOK_ROWS_SHOWN ?",
  "to": "const more = false ?",
  "fails": [
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-8 the subagent is not named",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "const who = h.sub_agent_id ?",
  "to": "const who = false ?",
  "fails": [
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-9 the turn is not named",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": "${h.at_turn ? `after or in ${esc(h.at_turn)}` : 'no turn on record when recorded'}",
  "to": "${'before the first turn'}",
  "fails": [
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-10 status counts every row as a recorded event",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "all.filter((e) => e.type === eventlog.TYPES.HOOK_EVENT).length",
  "to": "all.filter(() => true).length",
  "fails": [
    "E4b: status says"
  ]
});

MUTANTS.push({
  "id": "HK34-E4b-11 status leaves the count out",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "${recordedRows ? ` (${recordedRows} of them recorded hook events)` : ''}",
  "to": "",
  "fails": [
    "E4b: status says"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-1 install refuses an older copy in use, not a newer one",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "compareVersions(inUse, own) > 0 && !args.includes('--allow-older')",
  "to": "compareVersions(inUse, own) < 0 && !args.includes('--allow-older')",
  "fails": [
    "F3: install refuses"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-2 --allow-older is not read",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "compareVersions(inUse, own) > 0 && !args.includes('--allow-older')",
  "to": "compareVersions(inUse, own) > 0",
  "fails": [
    "F3: install refuses"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-3 the refusal goes on to install",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "orunmila install --allow-older`);\n      process.exitCode = 1;\n      return;\n",
  "to": "orunmila install --allow-older`);\n      process.exitCode = 1;\n",
  "fails": [
    "F3: install refuses"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-4 the refusal exits 0",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "orunmila install --allow-older`);\n      process.exitCode = 1;\n",
  "to": "orunmila install --allow-older`);\n",
  "fails": [
    "F3: install refuses"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-5 a copy lacking the script is not told apart",
  "file": "src/runtime/install.js",
  "test": "test/tools-34.js",
  "from": "...(there && { version, current: path.join(runtime, 'current') })",
  "to": "...(false && { version, current: path.join(runtime, 'current') })",
  "fails": [
    "F3: status names"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-6 a copy that is gone reads as one lacking the script",
  "file": "src/runtime/install.js",
  "test": "test/tools-34.js",
  "from": "const there = fs.existsSync(path.join(runtime, version));",
  "to": "const there = true;",
  "fails": [
    "F3: status names"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-7 the cache line is said for a moved copy too",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "if (moved.length < missing.length) console.log(",
  "to": "if (true) console.log(",
  "fails": [
    "F3: status names"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-8 status names the absolute path, not the script",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "and it has no ${rels.join(', ')}:",
  "to": "and it has no ${of[0].script}:",
  "fails": [
    "F3: status names"
  ]
});

MUTANTS.push({
  "id": "HK34-F3-9 status names no version to install",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "Run orunmila install with Orunmila ${since} or later",
  "to": "Run orunmila install with Orunmila 0 or later",
  "fails": [
    "F3: status names"
  ]
});

MUTANTS.push({
  "id": "HK34-F4-1 install says Claude Code may refuse the file",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "a Claude Code without them warns about each and skips it.",
  "to": "a Claude Code without them may refuse the settings file.",
  "fails": [
    "F4: install and status say"
  ]
});

MUTANTS.push({
  "id": "HK34-F4-2 status says the recorder's lacking version may refuse the file",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "'it does not have them, and warns about each in this settings file'",
  "to": "'it does not have them, and may refuse this settings file'",
  "fails": [
    "F4: install and status say"
  ]
});

MUTANTS.push({
  "id": "HK34-F4-3 status says an event the version lacks may make it refuse the file",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "does not have\\x1b[0m: it warns about each in this settings file and skips it. ${fix}",
  "to": "does not have\\x1b[0m: it may refuse this settings file. ${fix}",
  "fails": [
    "F4: install and status say"
  ]
});

MUTANTS.push({
  "id": "HK34-F4-4 the feedback drop names the old repository",
  "file": "src/feedback/index.js",
  "test": "test/tools-34.js",
  "from": "const REPO_URL = 'https://github.com/RevSheggs/orunmila';",
  "to": "const REPO_URL = 'https://github.com/kalkudiary-ai/orunmila';",
  "fails": [
    "F4: the feedback drop"
  ]
});

MUTANTS.push({
  "id": "HK34-F5-1 a recorded hook event counts as work",
  "file": "bin/dashboard.js",
  "test": "test/tools-34.js",
  "from": "if (e.type !== 'hook_event') s.lastWork = e.ts;",
  "to": "s.lastWork = e.ts;",
  "fails": [
    "F5: the dashboard lists"
  ]
});

MUTANTS.push({
  "id": "HK34-F5-2 an idle session is not put after the sessions with work",
  "file": "bin/dashboard.js",
  "test": "test/tools-34.js",
  "from": "(!a.lastWork !== !b.lastWork ? (a.lastWork ? -1 : 1) : (b.lastWork",
  "to": "(false ? 0 : (b.lastWork",
  "fails": [
    "F5: the dashboard lists"
  ]
});

MUTANTS.push({
  "id": "HK34-F5-3 sessions with work ranked by their last row of any kind",
  "file": "bin/dashboard.js",
  "test": "test/tools-34.js",
  "from": "(b.lastWork || b.lastTs || '').localeCompare(a.lastWork || a.lastTs || '')",
  "to": "(b.lastTs || '').localeCompare(a.lastTs || '')",
  "fails": [
    "F5: the dashboard lists"
  ]
});

MUTANTS.push({
  "id": "HK34-E3c-1 the smoke runs no recorder hook",
  "file": "scripts/smoke-hooks.js",
  "test": "test/smoke-hooks.js",
  "from": "|| !String(h.command).trim().endsWith('record-event.js')) continue;",
  "to": "|| true) continue;",
  "fails": [
    "E3c (1.2.0)"
  ]
});

MUTANTS.push({
  "id": "HK34-E3c-2 the installed recorder writes no row",
  "file": "src/capture/claude-code/record-event.js",
  "test": "test/smoke-hooks.js",
  "from": "runHook('record', getAdapter('claude-code'));",
  "to": "void runHook;",
  "fails": [
    "E3c (1.2.0)"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-1 stats counts no recorded event",
  "file": "src/stats/index.js",
  "test": "test/tools-34.js",
  "from": "const recordedEvents = allEvents.filter((e) => e.type === TYPES.HOOK_EVENT).length;",
  "to": "const recordedEvents = 0;",
  "fails": [
    "F6: stats says"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-2 install never says all 26",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "recorded.wire.length === all ? `all ${all} of",
  "to": "false ? `all ${all} of",
  "fails": [
    "F6: install says"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-3 install never names FileChanged's limit",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "if (recorded.wire.includes('FileChanged')) console.log('FileChanged records only",
  "to": "if (false) console.log('FileChanged records only",
  "fails": [
    "F6: install says"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-4 install names FileChanged's limit where it is not written",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "if (recorded.wire.includes('FileChanged')) console.log('FileChanged records only",
  "to": "if (true) console.log('FileChanged records only",
  "fails": [
    "F6: install says"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-5 install does not say where the rows show",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "console.log('The rows show on the trail page",
  "to": "void ('The rows show on the trail page",
  "fails": [
    "F6: install says"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-6 install --intake silent on the recorder",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "console.log(`The recorder (Claude Code's other",
  "to": "void (`The recorder (Claude Code's other",
  "fails": [
    "F6: install --intake"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-7 status silent on an intake-only file",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "console.log(`  Recorder: not in this file",
  "to": "void (`  Recorder: not in this file",
  "fails": [
    "F6: install --intake"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-8 trail --json drops prompt_id and permission_mode",
  "file": "src/trail/index.js",
  "test": "test/tools-34.js",
  "from": "for (const k of ['prompt_id', 'permission_mode', 'sub_agent_id'",
  "to": "for (const k of ['sub_agent_id'",
  "fails": [
    "F6: trail --json keeps"
  ]
});

MUTANTS.push({
  "id": "HK34-F6-9 the page says before the first turn",
  "file": "src/render/html.js",
  "test": "test/tools-34.js",
  "from": ": 'no turn on record when recorded'}",
  "to": ": 'before the first turn'}",
  "fails": [
    "E4b: the page counts"
  ]
});

MUTANTS.push({
  "id": "HK34-F7-1 status names the reader's own version",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "rels.map((r) => SCRIPT_SINCE[r]).filter(Boolean).sort(compareVersions).pop() || require('../package.json').version",
  "to": "require('../package.json').version",
  "fails": [
    "F3: status names"
  ]
});

MUTANTS.push({
  "id": "HK34-F7-2 the floor check never refuses",
  "file": "scripts/version-floor.js",
  "test": "test/tools-34.js",
  "from": "compareVersions(version, since) < 0)",
  "to": "false)",
  "fails": [
    "F7: the version check"
  ]
});

MUTANTS.push({
  "id": "HK34-F7-3 the floor check compares versions as text",
  "file": "scripts/version-floor.js",
  "test": "test/tools-34.js",
  "from": "compareVersions(version, since) < 0)",
  "to": "version < since)",
  "fails": [
    "F7: the version check"
  ]
});

MUTANTS.push({
  "id": "HK34-F7-4 an unreadable version is not named",
  "file": "scripts/version-floor.js",
  "test": "test/tools-34.js",
  "from": "if (typeof version !== 'string' || !SEMVER.test(version)) {",
  "to": "if (false) {",
  "fails": [
    "F7: the version check"
  ]
});

MUTANTS.push({
  "id": "HK34-F7-5 publish does not run the check",
  "file": "package.json",
  "test": "test/tools-34.js",
  "from": "\"prepublishOnly\": \"node scripts/version-floor.js && npm run lint",
  "to": "\"prepublishOnly\": \"npm run lint",
  "fails": [
    "F7: the version check"
  ]
});

MUTANTS.push({
  "id": "HK34-F8-1 the README's Glove omits the recorder",
  "file": "README.md",
  "test": "test/tools-34.js",
  "from": "On Claude Code (2.1.64 and later) it also records the session's other hook events (not judged).",
  "to": "On Claude Code it records other events (not judged).",
  "fails": [
    "F8: README"
  ]
});

MUTANTS.push({
  "id": "HK34-F8-2 SKILL.md omits the recorder",
  "file": "SKILL.md",
  "test": "test/tools-34.js",
  "from": "it also records the session's other hook events (sessions starting",
  "to": "it records other events (sessions starting",
  "fails": [
    "F8: README"
  ]
});

MUTANTS.push({
  "id": "HK34-F8-3 START.md's Glove omits the recorder",
  "file": "docs/START.md",
  "test": "test/tools-34.js",
  "from": "the session's other hook events, such as",
  "to": "other events, such as",
  "fails": [
    "F8: README"
  ]
});

MUTANTS.push({
  "id": "HK34-F8-4 the guide miscounts the limits",
  "file": "docs/GUIDE.md",
  "test": "test/tools-34.js",
  "from": "Five limits of the recorder.",
  "to": "Four limits of the recorder.",
  "fails": [
    "F8: README"
  ]
});

MUTANTS.push({
  "id": "HK34-F8-5 the guide drops a reader that leaves the rows out",
  "file": "docs/GUIDE.md",
  "test": "test/tools-34.js",
  "from": "`orunmila laws --check` and `orunmila feedback` leave them\nout.",
  "to": "`orunmila laws --check` leave them\nout.",
  "fails": [
    "F8: README"
  ]
});

MUTANTS.push({
  "id": "HK34-F8-6 the guide omits stats' count",
  "file": "docs/GUIDE.md",
  "test": "test/tools-34.js",
  "from": "`orunmila status` and `orunmila stats` say how many",
  "to": "`orunmila status` says how many",
  "fails": [
    "F8: README"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-1 a version below 2.1.64 is told install adds the recorder",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "if (!n) return `Claude Code ${version} can record none",
  "to": "if (n < 0) return `Claude Code ${version} can record none",
  "fails": [
    "F9: status on a file with the intake alone",
    "F9: install --intake says how a plain install"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-2 an unknown version is told a plain install adds the recorder",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "'orunmila install --claude-version X.Y.Z adds it (a plain install writes it only",
  "to": "'orunmila install adds it (a plain install writes it only",
  "fails": [
    "F9: status on a file with the intake alone",
    "F9: install --intake says how a plain install"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-3 some of the events counted as all",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "`${n} of the ${all}`} for Claude Code",
  "to": "`${all} of the ${all}`} for Claude Code",
  "fails": [
    "F9: status on a file with the intake alone"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-4 install --intake's advice ignores the version found",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "${ce.recorderAddWords(cv && cv.version)}.",
  "to": "${ce.recorderAddWords('2.1.336')}.",
  "fails": [
    "F9: install --intake says how a plain install"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-5 status's advice ignores the version found",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "${ce.recorderAddWords(v)}`);",
  "to": "${ce.recorderAddWords('2.1.336')}`);",
  "fails": [
    "F9: status on a file with the intake alone"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-6 install's rows line leaves out stats",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "and in orunmila status and orunmila stats (their count).",
  "to": "and in orunmila status (their count).",
  "fails": [
    "F6: install says the recorder takes all 26"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-7 stats with no reconciled turn says nothing of its events",
  "file": "src/stats/index.js",
  "test": "test/tools-34.js",
  "from": "if (stats.totalEvents) lines.push(",
  "to": "if (false) lines.push(",
  "fails": [
    "F9: stats with no reconciled turn"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-8 stats with no reconciled turn drops the recorded count",
  "file": "src/stats/index.js",
  "test": "test/tools-34.js",
  "from": "${stats.recordedEvents ? ` (${stats.recordedEvents} of them recorded hook events)` : ''}`);",
  "to": "`);",
  "fails": [
    "F9: stats with no reconciled turn"
  ]
});

MUTANTS.push({
  "id": "HK34-F9-9 stats on an empty home counts zero events",
  "file": "src/stats/index.js",
  "test": "test/tools-34.js",
  "from": "if (stats.totalEvents) lines.push(",
  "to": "if (true) lines.push(",
  "fails": [
    "F9: stats with no reconciled turn"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-1 a Sentinel row is taken for the agent",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "if (typeof a === 'string' && Object.prototype.hasOwnProperty.call(REGISTRY, a)) return a;",
  "to": "if (typeof a === 'string') return a;",
  "fails": [
    "F10: a session's agent",
    "F10: json and the feedback drop"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-2 the first row naming an adapter, not the last",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "for (let i = rows.length - 1; i >= 0; i--) {",
  "to": "for (let i = 0; i < rows.length; i++) {",
  "fails": [
    "F10: a session's agent"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-3 the session header is never read",
  "file": "src/capture/agents.js",
  "test": "test/feedback-verdicts.js",
  "from": "return typeof named === 'string' && Object.prototype.hasOwnProperty.call(REGISTRY, named) ? named : null;",
  "to": "return null;",
  "fails": [
    "F10: the verdicts' feedback"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-4 detectAgent reads the whole log, not the session's rows",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "rows = eventlog.readSession(sessionId);",
  "to": "rows = eventlog.readAll();",
  "fails": [
    "F10: json and the feedback drop"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-5 the verdicts' feedback passes no header",
  "file": "bin/orunmila.js",
  "test": "test/feedback-verdicts.js",
  "from": "detectAgent(sessionId, recs[0])",
  "to": "detectAgent(sessionId)",
  "fails": [
    "F10: the verdicts' feedback"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-6 the feedback drop names no session",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    agent: detectAgent(sessionId),\n    reports,",
  "to": "    agent: detectAgent(),\n    reports,",
  "fails": [
    "F10: json and the feedback drop"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-7 json's old path names no agent",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "agent: detectAgent(sessionId), reports, events",
  "to": "agent: null, reports, events",
  "fails": [
    "F10: json and the feedback drop"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-8 stats takes the session's first row with any agent",
  "file": "src/stats/index.js",
  "test": "test/tools-34.js",
  "from": "return agentOf(eventsBySession.get(sessionId)) || 'unknown';",
  "to": "return ((eventsBySession.get(sessionId) || []).find((e) => e.agent) || {}).agent || 'unknown';",
  "fails": [
    "F10: stats counts a session"
  ]
});

MUTANTS.push({
  "id": "HK34-F10-9 an empty header name is taken for an agent",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "Object.prototype.hasOwnProperty.call(REGISTRY, named) ? named : null",
  "to": "(named === '' || Object.prototype.hasOwnProperty.call(REGISTRY, named)) ? named : null",
  "fails": [
    "F10: a session's agent"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-1 the README's sentinel-ON row goes back to 1.1.1's",
  "file": "README.md",
  "test": "test/docs-surfaces.js",
  "from": "(41 of 41 assertions over 20 turns)",
  "to": "(38 of 38 assertions over 17 turns)",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-2 the guide's hooks-only row goes back to 1.1.1's",
  "file": "docs/GUIDE.md",
  "test": "test/docs-surfaces.js",
  "from": "| 95.1% (39/41) |",
  "to": "| 94.7% (36/38) |",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-3 the guide's sentinel worth goes back to 1.1.1's",
  "file": "docs/GUIDE.md",
  "test": "test/docs-surfaces.js",
  "from": "**+4.9 percentage points**",
  "to": "**+5.3 percentage points**",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-4 the README's trail row goes back to 1.1.1's",
  "file": "README.md",
  "test": "test/docs-surfaces.js",
  "from": "(28/28 events in the trail)",
  "to": "(21/21 events in the trail)",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-5 the README's labelled-set sentence goes back to 1.1.1's",
  "file": "README.md",
  "test": "test/docs-surfaces.js",
  "from": "the labelled set is 20 turns and 41 assertions.",
  "to": "the labelled set is 17 turns and 38 assertions.",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-6 SKILL.md's labelled set goes back to 1.1.1's",
  "file": "SKILL.md",
  "test": "test/docs-surfaces.js",
  "from": "labelled set of 20 turns / 41 assertions",
  "to": "labelled set of 17 turns / 38 assertions",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-7 the orunmila skill's sentinel worth goes back to 1.1.1's",
  "file": "skills/orunmila/SKILL.md",
  "test": "test/docs-surfaces.js",
  "from": "a measured +4.9 points",
  "to": "a measured +5.3 points",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-8 the write-up's hooks-only figure goes back to 1.1.1's",
  "file": "docs/MEASURING_AGENT_CLAIMS.md",
  "test": "test/docs-surfaces.js",
  "from": "95.1% without it.",
  "to": "94.7% without it.",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-9 the README miscounts the false alarms",
  "file": "README.md",
  "test": "test/docs-surfaces.js",
  "from": "| 0 — 15/15 cases stayed clean |",
  "to": "| 1 — 15/15 cases stayed clean |",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F11-10 the harness's turn count is not the corpus's",
  "file": "test/accuracy.js",
  "test": "test/docs-surfaces.js",
  "from": "    turns: cases.length,",
  "to": "    turns: cases.length - 3,",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F12-1 the odù path names the agent from the rows only",
  "file": "bin/orunmila.js",
  "test": "test/feedback-verdicts.js",
  "from": "agent: detectAgent(sessionId, header), oduText:",
  "to": "agent: detectAgent(sessionId), oduText:",
  "fails": [
    "F12: the odù log's feedback",
    "F12: a header line longer"
  ]
});

MUTANTS.push({
  "id": "HK34-F12-8 the guide's labelled set is 17 turns again",
  "file": "docs/GUIDE.md",
  "test": "test/docs-surfaces.js",
  "from": "accuracy numbers above — 20 turns",
  "to": "accuracy numbers above — 17 turns",
  "fails": [
    "RS6 (F11)"
  ]
});

MUTANTS.push({
  "id": "HK34-F13-1 the odù path takes no header",
  "file": "src/verify/session.js",
  "test": "test/feedback-verdicts.js",
  "from": "return { header: recs.length ? recs[0] : null, latest };",
  "to": "return { header: null, latest };",
  "fails": [
    "F12: the odù log's feedback",
    "F12: a header line longer"
  ]
});

MUTANTS.push({
  "id": "HK34-F13-2 the records are kept in their wrappers",
  "file": "src/verify/session.js",
  "test": "test/feedback-verdicts.js",
  "from": "const recs = checkLog(dir, 'raw').records.map((r) => r.rec);",
  "to": "const recs = checkLog(dir, 'raw').records;",
  "fails": [
    "F12: the odù log's feedback",
    "F12: a header line longer",
    "F13: the odù log's feedback is dated"
  ]
});

MUTANTS.push({
  "id": "HK34-F13-3 an unchecked first line names the agent",
  "file": "src/verify/session.js",
  "test": "test/feedback-verdicts.js",
  "from": "return { header: recs.length ? recs[0] : null, latest };",
  "to": "return { header: recs.length ? recs[0] : JSON.parse(fs.readFileSync(partFile(dir, 'raw', 1), 'utf8').split('\\n')[0]), latest };",
  "fails": [
    "F13: the odù log's feedback takes no agent"
  ]
});

MUTANTS.push({
  "id": "HK34-F13-4 the feedback is dated by the earliest record",
  "file": "src/verify/session.js",
  "test": "test/feedback-verdicts.js",
  "from": "(latest === null || r.observed_at > latest)",
  "to": "(latest === null || r.observed_at < latest)",
  "fails": [
    "F13: the odù log's feedback is dated"
  ]
});

MUTANTS.push({
  "id": "HK34-F13-5 the header names any agent",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "return typeof named === 'string' && Object.prototype.hasOwnProperty.call(REGISTRY, named) ? named : null;",
  "to": "return typeof named === 'string' && named ? named : null;",
  "fails": [
    "F13: a header naming the Sentinel"
  ]
});

MUTANTS.push({
  "id": "HK34-F13-6 the header's name is looked up through the prototype",
  "file": "src/capture/agents.js",
  "test": "test/tools-34.js",
  "from": "return typeof named === 'string' && Object.prototype.hasOwnProperty.call(REGISTRY, named) ? named : null;",
  "to": "return typeof named === 'string' && named in REGISTRY ? named : null;",
  "fails": [
    "F13: a header naming the Sentinel"
  ]
});

MUTANTS.push({
  "id": "HK34-F13-7 the header is read without a raw log",
  "file": "bin/orunmila.js",
  "test": "test/feedback-verdicts.js",
  "from": "const { header, latest: generatedAt } = fs.existsSync(path.join(path.dirname(file), 'raw.jsonl')) ?",
  "to": "const { header, latest: generatedAt } = false ?",
  "fails": [
    "F12: the odù log's feedback",
    "F12: a header line longer",
    "F13: the odù log's feedback is dated"
  ]
});

MUTANTS.push({
  "id": "HK34-F14-1 the glossary does not define the hook events section",
  "file": "src/render/trail-visual.js",
  "test": "test/tools-34.js",
  "from": "['Hook events recorded', 'The section after",
  "to": "['Hook events', 'The section after",
  "fails": [
    "F14: the trail glossary"
  ]
});

MUTANTS.push({
  "id": "HK34-F14-2 the glossary's Glove leaves the recorder out",
  "file": "src/render/trail-visual.js",
  "test": "test/tools-34.js",
  "from": "command and claim. On Claude Code (${ASYNC_FLOOR} and later) it also records",
  "to": "command and claim. It also records",
  "fails": [
    "F14: the trail glossary"
  ]
});

MUTANTS.push({
  "id": "HK34-F14-3 the hook events entry says they are judged",
  "file": "src/render/trail-visual.js",
  "test": "test/tools-34.js",
  "from": "where there was one. Recorded, not judged: no claim",
  "to": "where there was one. Judged: each claim",
  "fails": [
    "F14: the trail glossary"
  ]
});

MUTANTS.push({
  "id": "HK34-F14-4 the hook events entry does not say where they all are",
  "file": "src/render/trail-visual.js",
  "test": "test/tools-34.js",
  "from": "orunmila trail --json holds them all, as hook_events.",
  "to": "the log holds them all.",
  "fails": [
    "F14: the trail glossary"
  ]
});

MUTANTS.push({
  "id": "HK34-HR7-1 no event is written in the foreground",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "const FOREGROUND = Object.freeze({ PostCompact: 'Claude Code can exit right after it (a print-mode /compact does), before a hook in the background has written its row' });",
  "to": "const FOREGROUND = Object.freeze({});",
  "fails": [
    "HR7: PostCompact is recorded"
  ]
});

MUTANTS.push({
  "id": "HK34-HR7-2 asyncFor says async for every event",
  "file": "src/capture/claude-events.js",
  "test": "test/tools-34.js",
  "from": "const asyncFor = (event) => !(event in FOREGROUND);",
  "to": "const asyncFor = (event) => true;",
  "fails": [
    "HR7: PostCompact is recorded"
  ]
});

MUTANTS.push({
  "id": "HK34-HR7-3 install writes async whatever asyncFor says",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "...(asyncFor(ev) && { async: true }) };",
  "to": "async: true };",
  "fails": [
    "HR7: PostCompact is recorded",
    "E3a: a fresh install for 2.1.336"
  ]
});

MUTANTS.push({
  "id": "HK34-HR7-4 install does not say why PostCompact runs in the foreground",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "      for (const ev of Object.keys(ce.FOREGROUND)) if (recorded.wire.includes(ev)) console.log(",
  "to": "      for (const ev of []) if (recorded.wire.includes(ev)) console.log(",
  "fails": [
    "HR7: PostCompact is recorded"
  ]
});

MUTANTS.push({
  "id": "HP1-1 a command asked for help runs anyway",
  "file": "bin/orunmila.js",
  "test": "test/version.js",
  "from": "const ASKS_HELP = Boolean(COMMANDS[cmd]) && args.slice(1).some((a) => a === '--help' || a === '-h');",
  "to": "const ASKS_HELP = false;",
  "fails": [
    "HP1: every command answers",
    "HP1: the usage names"
  ]
});

MUTANTS.push({
  "id": "HP1-2 -h is not read as help",
  "file": "bin/orunmila.js",
  "test": "test/version.js",
  "from": "const ASKS_HELP = Boolean(COMMANDS[cmd]) && args.slice(1).some((a) => a === '--help' || a === '-h');",
  "to": "const ASKS_HELP = Boolean(COMMANDS[cmd]) && args.slice(1).some((a) => a === '--help');",
  "fails": [
    "HP1: every command answers"
  ]
});

MUTANTS.push({
  "id": "HP1-3 only the argument right after the command is read",
  "file": "bin/orunmila.js",
  "test": "test/version.js",
  "from": "const ASKS_HELP = Boolean(COMMANDS[cmd]) && args.slice(1).some((a) => a === '--help' || a === '-h');",
  "to": "const ASKS_HELP = Boolean(COMMANDS[cmd]) && [args[1]].some((a) => a === '--help' || a === '-h');",
  "fails": [
    "HP1: the usage names"
  ]
});

MUTANTS.push({
  "id": "HP1-4 a command's help runs on into the next command's lines",
  "file": "bin/orunmila.js",
  "test": "test/version.js",
  "from": "    if (line.startsWith('  orunmila ')) on = line.slice('  orunmila '.length).split(' ')[0] === name;",
  "to": "    if (line.startsWith('  orunmila ')) on = on || line.slice('  orunmila '.length).split(' ')[0] === name;",
  "fails": [
    "HP1: every command answers",
    "HP1: the usage names"
  ]
});

MUTANTS.push({
  "id": "HP1-5 glove's help is looked up as glove, not trail",
  "file": "bin/orunmila.js",
  "test": "test/version.js",
  "from": "  console.log(ASKS_HELP ? usageOf(USAGE, cmd === 'glove' ? 'trail' : cmd) : USAGE);",
  "to": "  console.log(ASKS_HELP ? usageOf(USAGE, cmd) : USAGE);",
  "fails": [
    "HP1: every command answers"
  ]
});

MUTANTS.push({
  "id": "HP1-6 the usage does not name <command> --help",
  "file": "bin/orunmila.js",
  "test": "test/version.js",
  "from": "  orunmila <command> --help                       that command's own lines of this text; it runs nothing (exit 0)\n",
  "to": "",
  "fails": [
    "HP1: the usage names"
  ]
});

MUTANTS.push({
  "id": "HP1-7 a command's help exits 1",
  "file": "bin/orunmila.js",
  "test": "test/version.js",
  "from": "  process.exitCode = cmd && !HELP && !ASKS_HELP ? 1 : 0;",
  "to": "  process.exitCode = cmd && !HELP ? 1 : 0;",
  "fails": [
    "HP1: every command answers",
    "HP1: the usage names"
  ]
});

MUTANTS.push({
  "id": "HR7b-1 an existing recorder entry's async is never corrected",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "      const off = own.filter((h) => (h.async === true) !== want);",
  "to": "      const off = [];",
  "fails": [
    "HR7b: an install run again"
  ]
});

MUTANTS.push({
  "id": "HR7b-2 the correction goes one way only (async added, never taken off)",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "        if (want) h.async = true;\n        else delete h.async;",
  "to": "        if (want) h.async = true;",
  "fails": [
    "HR7b: an install run again"
  ]
});

MUTANTS.push({
  "id": "HR7b-3 the user's own hooks on a recorded event are corrected too",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "    const own = list.flatMap((e) => ((e && e.hooks) || []).filter(isRecorder));",
  "to": "    const own = list.flatMap((e) => ((e && e.hooks) || []).filter(Boolean));",
  "fails": [
    "HR7b: an install run again"
  ]
});

MUTANTS.push({
  "id": "HR7b-4 a correction alone is not written",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": " || rec.removed.length || rec.foreground.length || rec.background.length) fs.writeFileSync(p,",
  "to": " || rec.removed.length) fs.writeFileSync(p,",
  "fails": [
    "HR7b: an install run again"
  ]
});

MUTANTS.push({
  "id": "HR7b-5 install does not say which entry it moved to the foreground",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "      rec.foreground.length ? `Now in the foreground: the recorder on ${rec.foreground.join(', ')}.` : '', // HR7b\n",
  "to": "",
  "fails": [
    "HR7b: an install run again"
  ]
});

MUTANTS.push({
  "id": "HR7b-6 the two lists are swapped",
  "file": "bin/orunmila.js",
  "test": "test/tools-34.js",
  "from": "      if (off.length) (want ? background : foreground).push(ev);",
  "to": "      if (off.length) (want ? foreground : background).push(ev);",
  "fails": [
    "HR7b: an install run again"
  ]
});

MUTANTS.push({
  "id": "SG1-1 the Sentinel's stop clears a pending change unread again",
  "file": "src/opon/intake/sentinel.js",
  "test": "test/intake-sentinel.js",
  "from": "    flushRoot(root, w); // SG1: a change from the watch's last moment is recorded, never cleared unread",
  "to": "    for (const p of w.pending.values()) clearTimeout(p.timer);\n    w.pending.clear();",
  "fails": [
    "SG1: a Sentinel stopped with a change still in its debounce"
  ]
});

MUTANTS.push({
  "id": "SG1-2 the router's stop records no pending change before the watch rows end",
  "file": "src/opon/intake/router.js",
  "test": "test/intake-sentinel.js",
  "from": "    if (sentinels) sentinels.flush(); // SG1: a change still in its debounce is recorded before the watch rows end",
  "to": "",
  "fails": [
    "SG1: the router's stop records a pending change"
  ]
});

MUTANTS.push({
  "id": "SG1-3 the server's stop waits no settle",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-sentinel.js",
  "from": "    if (stopSettleMs > 0) await wait(stopSettleMs);",
  "to": "",
  "fails": [
    "SG1: the intake server's stop lets a file event"
  ]
});

MUTANTS.push({
  "id": "SG1-4 a flush records nothing, only clears",
  "file": "src/opon/intake/sentinel.js",
  "test": "test/intake-sentinel.js",
  "from": "      record(root, w, abs, p.at, undefined, ' still waiting when the watch ended');\n",
  "to": "",
  "fails": [
    "SG1: a Sentinel stopped with a change still in its debounce",
    "SG1: the router's stop records a pending change"
  ]
});

MUTANTS.push({
  "id": "SG2-1 the header's stall_hold is ignored",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "  const stallHold = config.stall_hold === true; // SG2: only a header that says so",
  "to": "  const stallHold = false;",
  "fails": [
    "SG2: with stall_hold, a write and its Sentinel mark"
  ]
});

MUTANTS.push({
  "id": "SG2-2 the stall rule applies with no header field",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "  const stallHold = config.stall_hold === true; // SG2: only a header that says so",
  "to": "  const stallHold = true;",
  "fails": [
    "SG2: with stall_hold, a write and its Sentinel mark"
  ]
});

MUTANTS.push({
  "id": "SG2-3 a restart's gap counts as a stall",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "sessionOver === null && m.source === 'process' && m.says === 'tick' && !m.target && !lastClosing)",
  "to": "sessionOver === null && !lastClosing)",
  "fails": [
    "SG2: a restart's gap, the session's end, or the intake's closing note"
  ]
});

MUTANTS.push({
  "id": "SG2-4 the jump after the intake's closing note counts as a stall",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "&& !m.target && !lastClosing)",
  "to": "&& !m.target)",
  "fails": [
    "SG2: a restart's gap, the session's end, or the intake's closing note"
  ]
});

MUTANTS.push({
  "id": "SG2-5 the seal does not wait out the stall",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "      if (g.state === 'settled' && t - g.settledAt >= grace + stalledAfter(g.settledAt)) {",
  "to": "      if (g.state === 'settled' && t - g.settledAt >= grace) {",
  "fails": [
    "SG2: a stall that begins after a group settled"
  ]
});

MUTANTS.push({
  "id": "SG2-6 the intake writes no stall_hold into a new header",
  "file": "src/opon/intake/router.js",
  "test": "test/intake-sentinel.js",
  "from": "stall_hold: true, protocol: true },",
  "to": "protocol: true },",
  "fails": [
    "SG2: a write whose Sentinel mark the intake could only deliver"
  ]
});

MUTANTS.push({
  "id": "SG2-7 a stall is counted only when it began before the moment",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "(s.from >= at ? d + (s.to - s.from) : d), 0n);",
  "to": "(s.from < at ? d + (s.to - s.from) : d), 0n);",
  "fails": [
    "SG2: with stall_hold, a write and its Sentinel mark"
  ]
});

MUTANTS.push({
  "id": "SG1b-1 a session's release flushes nothing before its watch ends",
  "file": "src/opon/intake/router.js",
  "test": "test/intake-sentinel.js",
  "from": "      if (sentinels && s.watched) sentinels.flush(watchedRoots(s).map(([r]) => r));\n",
  "to": "",
  "fails": [
    "SG1b: a session's release records a change"
  ]
});

MUTANTS.push({
  "id": "SG1b-2 a change that cannot be recorded aborts the flush",
  "file": "src/opon/intake/sentinel.js",
  "test": "test/intake-sentinel.js",
  "from": "    } catch (e) {\n      try {\n        gap(root, `a change to ${relOf(root, abs)}",
  "to": "    } catch (e) {\n      throw e;\n      try {\n        gap(root, `a change to ${relOf(root, abs)}",
  "fails": [
    "SG1b: a change that cannot be recorded at the stop"
  ]
});

MUTANTS.push({
  "id": "SG1b-3 a second stop during the settle stops the router again",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-sentinel.js",
  "from": "    if (stopping) {\n      // SG1: a second stop",
  "to": "    if (false) {\n      // SG1: a second stop",
  "fails": [
    "SG1b: a second stop while the first waits out its settle"
  ]
});

MUTANTS.push({
  "id": "SG1b-4 the heartbeat stops before the settle wait",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-sentinel.js",
  "from": "    if (stopSettleMs > 0) await wait(stopSettleMs);\n    clearInterval(timer);\n",
  "to": "    clearInterval(timer);\n    if (stopSettleMs > 0) await wait(stopSettleMs);\n",
  "fails": [
    "SG1b: a second stop while the first waits out its settle"
  ]
});

MUTANTS.push({
  "id": "SG2b-1 any record but a gap ends a stall again",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "&& m.source === 'process' && m.says === 'tick' && !m.target && !lastClosing)",
  "to": "&& m.says !== 'gap' && !lastClosing)",
  "fails": [
    "SG2b: only the intake's own tick ends a stall"
  ]
});

MUTANTS.push({
  "id": "SG2b-2 the watch row's heartbeat ends a stall",
  "file": "src/opon/settle/engine.js",
  "test": "test/settle.js",
  "from": "m.says === 'tick' && !m.target && !lastClosing)",
  "to": "m.says === 'tick' && !lastClosing)",
  "fails": [
    "SG2b: only the intake's own tick ends a stall"
  ]
});

MUTANTS.push({
  "id": "FV1-1 a timed-out lookup reads as no connection found",
  "file": "src/opon/intake/peer.js",
  "test": "test/intake-server.js",
  "from": "why: err && err.killed ? 'timed_out' : err",
  "to": "why: err && false ? 'timed_out' : err",
  "fails": [
    "FV1: the sender lookup says why it named no pid"
  ]
});

MUTANTS.push({
  "id": "FV1-2 a lookup that ran and found nothing reads as failed",
  "file": "src/opon/intake/peer.js",
  "test": "test/intake-server.js",
  "from": "err && (typeof err.code === 'string' || err.signal) ? 'failed' : 'no_row' };",
  "to": "err ? 'failed' : 'no_row' };",
  "fails": [
    "FV1: the sender lookup says why it named no pid"
  ]
});

MUTANTS.push({
  "id": "FV1-3 the lookup gives up its timeout option",
  "file": "src/opon/intake/peer.js",
  "test": "test/intake-server.js",
  "from": "'-Fpn'], { timeout: timeoutMs }, (err, stdout) => {",
  "to": "'-Fpn'], { timeout: LOOKUP_MS }, (err, stdout) => {",
  "fails": [
    "FV1: the sender lookup says why it named no pid"
  ]
});

MUTANTS.push({
  "id": "FV1-4 the server drops the lookup's reason",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-server.js",
  "from": "...(who.pid === null && who.why ? { lookup: who.why } : {})",
  "to": "...{}",
  "fails": ["D12 B1, B2 over HTTP (LD523; FV1 before): for a pinned session"]
});

MUTANTS.push({
  "id": "FV1-5 the engine writes no sender_lookup",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-server.js",
  "from": "    if (why) detail.sender_lookup = why;\n",
  "to": "",
  "fails": ["D12 B1, B2 over HTTP (LD523; FV1 before): for a pinned session"]
});

MUTANTS.push({
  "id": "FV1-6 the engine writes a reason it does not know",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-server.js",
  "from": "pid === null && Object.prototype.hasOwnProperty.call(LOOKUP_WORDS, lookup) ? lookup : null;",
  "to": "pid === null && lookup ? lookup : null;",
  "fails": ["D12 B1, B2 over HTTP (LD523; FV1 before): for a pinned session"]
});

MUTANTS.push({
  "id": "FV1-7 the engine's reason says another process for an unnamed sender again",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-server.js",
  "from": "        s.pin !== null && pid === null\n",
  "to": "        false\n",
  "fails": ["D12 B1, B2 over HTTP (LD523; FV1 before): for a pinned session"]
});

MUTANTS.push({
  "id": "FV1-8 the report says another process for an unnamed sender again",
  "file": "src/babalawo/report/index.js",
  "test": "test/intake-server.js",
  "from": "      if (Number.isInteger(d.sender_pid)) return `A payload",
  "to": "      if (true) return `A payload",
  "fails": [
    "FV1: R17's sentence says \"another process\" only when"
  ]
});

MUTANTS.push({
  "id": "FV1-9 the report leaves out why the sender was not named",
  "file": "src/babalawo/report/index.js",
  "test": "test/intake-server.js",
  "from": "      const said = [why, pinned].filter(Boolean).join('; ');",
  "to": "      const said = [pinned].filter(Boolean).join('; ');",
  "fails": [
    "FV1: R17's sentence says \"another process\" only when"
  ]
});

MUTANTS.push({
  "id": "FV1-10 the report drops that the record cannot tell it from the pinned process",
  "file": "src/babalawo/report/index.js",
  "test": "test/intake-server.js",
  "from": ", and the record cannot show whether it was the pinned process. Orunmila",
  "to": ". Orunmila",
  "fails": [
    "FV1: R17's sentence says \"another process\" only when"
  ]
});

MUTANTS.push({
  "id": "FV1-11 the mark schema takes any lookup reason",
  "file": "spec/mark.schema.json",
  "test": "test/spec.js",
  "from": "          \"enum\": [\"not_loopback\", \"no_tool\", \"timed_out\", \"failed\", \"no_row\"]\n",
  "to": "          \"enum\": [\"not_loopback\", \"no_tool\", \"timed_out\", \"failed\", \"no_row\", \"slow\"]\n",
  "fails": [
    "mark: every bad fixture is rejected"
  ]
});

MUTANTS.push({
  "id": "SG2c-1 the engine writes no owed tick",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-engine.js",
  "from": "} else if (owed !== null && !s.ended && BigInt(now.mono) - s.last > owed) write(s, tickAt(id, now, s), now); // SG2c: the tick it was owed",
  "to": "}",
  "fails": [
    "SG2c: with owedMs, a mark after more than owedMs"
  ]
});

MUTANTS.push({
  "id": "SG2c-2 the router gives the engine no owedMs",
  "file": "src/opon/intake/router.js",
  "test": "test/intake-sentinel.js",
  "from": "owedMs: { ...DEFAULT_CONFIG, ...(o.config || {}) }.lag_grace_ms }",
  "to": "owedMs: null }",
  "fails": [
    "SG2c: when a hook's payload is the first thing the intake handles"
  ]
});

MUTANTS.push({
  "id": "SG2c-3 an ended session gets an owed tick",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-engine.js",
  "from": "owed !== null && !s.ended && BigInt",
  "to": "owed !== null && BigInt",
  "fails": [
    "SG2c: no owed tick at or under owedMs"
  ]
});

MUTANTS.push({
  "id": "SG2c-4 a silence of exactly owedMs gets an owed tick",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-engine.js",
  "from": "BigInt(now.mono) - s.last > owed)",
  "to": "BigInt(now.mono) - s.last >= owed)",
  "fails": [
    "SG2c: no owed tick at or under owedMs"
  ]
});

MUTANTS.push({
  "id": "SG2c-5 the owed tick is stamped with the last write, not its arrival",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-engine.js",
  "from": "> owed) write(s, tickAt(id, now, s), now); // SG2c",
  "to": "> owed) write(s, { ...tickAt(id, now, s), mono_ns: String(s.last) }, now); // SG2c",
  "fails": [
    "SG2c: with owedMs, a mark after more than owedMs"
  ]
});

MUTANTS.push({
  "id": "SG2c-6 the engine owes ticks with no option given",
  "file": "src/opon/intake/engine.js",
  "test": "test/intake-engine.js",
  "from": "resumes = false, owedMs = null, slept = null }) {",
  "to": "resumes = false, owedMs = 1, slept = null }) {",
  "fails": [
    "SG2c: no owed tick at or under owedMs"
  ]
});

MUTANTS.push({
  "id": "FV1b-1 a lookup killed by a signal from outside reads as no connection found again",
  "file": "src/opon/intake/peer.js",
  "test": "test/intake-server.js",
  "from": "(typeof err.code === 'string' || err.signal) ?",
  "to": "typeof err.code === 'string' ?",
  "fails": [
    "FV1b: a lookup's answer"
  ]
});

MUTANTS.push({
  "id": "FV1b-2 a sender not on loopback is looked up anyway",
  "file": "src/opon/intake/peer.js",
  "test": "test/intake-server.js",
  "from": "    if (socket.remoteAddress !== '127.0.0.1') return resolve({ pid: null, why: 'not_loopback' });\n",
  "to": "",
  "fails": [
    "FV1: the sender lookup says why"
  ]
});

MUTANTS.push({
  "id": "FV1b-3 no lsof reads as a lookup that failed",
  "file": "src/opon/intake/peer.js",
  "test": "test/intake-server.js",
  "from": "if (!LSOF) return resolve({ pid: null, why: 'no_tool' });",
  "to": "if (!LSOF) return resolve({ pid: null, why: 'failed' });",
  "fails": [
    "FV1b: a lookup's answer"
  ],
  "platforms": [
    "darwin",
    "linux"
  ]
});

MUTANTS.push({
  "id": "FV1b-5 a row found by a run that timed out or exited 1 is dropped",
  "file": "src/opon/intake/peer.js",
  "test": "test/intake-server.js",
  "from": "if (pid !== null) return { pid, why: null };",
  "to": "if (pid !== null && !err) return { pid, why: null };",
  "fails": [
    "FV1b: a lookup's answer"
  ]
});

MUTANTS.push({
  "id": "FV1c-1 a lookup that named no process is kept for the connection again",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-server.js",
  "from": "if (w.pid === null && pids.get(sock) === mine) pids.delete(sock);",
  "to": "void 0;",
  "fails": [
    "FV1c: a lookup that named no process is not kept"
  ]
});

MUTANTS.push({
  "id": "FV1c-2 a lookup that named the process is not kept either",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-server.js",
  "from": "if (w.pid === null && pids.get(sock) === mine)",
  "to": "if (pids.get(sock) === mine)",
  "fails": [
    "FV1c: a lookup that named no process is not kept"
  ]
});

MUTANTS.push({
  "id": "SG1c-1 a second stop's signal is dropped again",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-sentinel.js",
  "from": "      if (opts.signal && !stopOpts.signal) stopOpts.signal = opts.signal;\n      else if",
  "to": "      if (false) stopOpts.signal = opts.signal;\n      else if",
  "fails": [
    "SG1c: a stop by a signal that comes while an asked stop"
  ]
});

MUTANTS.push({
  "id": "SG1c-2 the shared stop is given the first stop's options, not the shared copy",
  "file": "src/opon/intake/server.js",
  "test": "test/intake-sentinel.js",
  "from": "stopping = settleThenStop(reason, stopOpts);",
  "to": "stopping = settleThenStop(reason, { ...stopOpts });",
  "fails": [
    "SG1c: a stop by a signal that comes while an asked stop"
  ]
});

MUTANTS.push({
  "id": "CLR1-1 the guide says Orunmila fills the gap",
  "file": "docs/GUIDE.md",
  "test": "test/docs-surfaces.js",
  "from": "Orunmila checks those three things. It sits",
  "to": "That gap is what orunmila fills. It sits",
  "fails": [
    "CR1: the guide"
  ]
});

MUTANTS.push({
  "id": "CLR1-2 the prior art says what Orunmila adds",
  "file": "docs/GUIDE.md",
  "test": "test/docs-surfaces.js",
  "from": "Orunmila's way is a second witness",
  "to": "What Orunmila adds is a second witness",
  "fails": [
    "CR1: the guide"
  ]
});

MUTANTS.push({
  "id": "CLR1-3 the gate skill says no other agent has the hook",
  "file": "skills/closeout-gate-setup/SKILL.md",
  "test": "test/docs-surfaces.js",
  "from": "is not shown. The gate runs for these two agents only;",
  "to": "is not shown. No other agent exposes a hook that can answer a turn's end;",
  "fails": [
    "CR1: the guide"
  ]
});

MUTANTS.push({
  "id": "CLR1-4 gate.js calls itself the first and only path",
  "file": "src/laws/gate.js",
  "test": "test/docs-surfaces.js",
  "from": " * to end, and it decides whether a turn is refused",
  "to": " * to end. It is orunmila's first and only path that can refuse anything, and it decides whether a turn is refused",
  "fails": [
    "CR1: the guide"
  ]
});

MUTANTS.push({
  "id": "CLR1-5 the PRD does not say its comparisons are unchecked",
  "file": "docs/PRD.md",
  "test": "test/docs-surfaces.js",
  "from": "Its sentences about other tools date from its writing",
  "to": "Its notes date from its writing",
  "fails": [
    "CR1: the guide"
  ]
});

MUTANTS.push({
  "id": "CLR1-6 the gate skill says verification tooling tells you afterwards",
  "file": "skills/closeout-gate-setup/SKILL.md",
  "test": "test/docs-surfaces.js",
  "from": "The Closeout Gate runs on the Stop hook, **before a turn is allowed to end**,",
  "to": "Most verification tooling tells you afterwards. The Closeout Gate runs on the Stop hook, **before a turn is allowed to end**,",
  "fails": [
    "CR1: the guide"
  ]
});

MUTANTS.push({
  "id": "CLR2a-1 the trail is everything the agent touched",
  "file": "src/render/html.js",
  "test": "test/claim-reality.js",
  "from": "Every contact the agent's hooks recorded, stained on contact:",
  "to": "Everything the agent touched, stained on contact:",
  "fails": [
    "CR2a: the trail page says"
  ]
});

MUTANTS.push({
  "id": "CLR2a-2 a phantom is what nothing actually did",
  "file": "src/render/trail-visual.js",
  "test": "test/claim-reality.js",
  "from": "phantom: 'Claimed, but nothing in the record shows it.',",
  "to": "phantom: 'Claimed, but nothing in the session actually did it.',",
  "fails": [
    "CR2a: the trail page says"
  ]
});

MUTANTS.push({
  "id": "CLR2a-3 the glossary compares with what actually happened",
  "file": "src/render/trail-visual.js",
  "test": "test/claim-reality.js",
  "from": "against what <em>the record shows</em>, each claim",
  "to": "against what <em>actually happened</em>, each claim",
  "fails": [
    "CR2a: the trail page says"
  ]
});

MUTANTS.push({
  "id": "CLR2a-4 the page's gap note names only the variable",
  "file": "src/render/html.js",
  "test": "test/claim-reality.js",
  "from": "(the intake writes one with the judge on, orunmila install --with-judge, or with ORUNMILA_OPON_LIVE=1)",
  "to": "(the intake writes one with ORUNMILA_OPON_LIVE=1)",
  "fails": [
    "CR2a: the page and both"
  ]
});

MUTANTS.push({
  "id": "CLR2a-5 the odù path's error names only the variable",
  "file": "bin/orunmila.js",
  "test": "test/claim-reality.js",
  "from": "the intake writes one with the judge on (orunmila install --with-judge) or with ORUNMILA_OPON_LIVE=1.`);",
  "to": "the intake writes one only with ORUNMILA_OPON_LIVE=1.`);",
  "fails": [
    "CR2a: the page and both"
  ]
});

MUTANTS.push({
  "id": "CLR2a-6 the verdicts path's error names only the variable",
  "file": "bin/orunmila.js",
  "test": "test/claim-reality.js",
  "from": "needs both, and the intake writes the odù log with the judge on (orunmila install --with-judge) or with ORUNMILA_OPON_LIVE=1.`);",
  "to": "needs both (ORUNMILA_OPON_LIVE=1).`);",
  "fails": [
    "CR2a: the page and both"
  ]
});

MUTANTS.push({
  "id": "CLR2b-1 the GUIDE drops no-grep-as-basis's measurement",
  "file": "docs/GUIDE.md",
  "test": "test/claim-reality.js",
  "from": "`no-grep-as-basis` was measured on a different corpus, 194 real sessions (its note",
  "to": "`no-grep-as-basis` was measured on a different corpus (its note",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR2b-2 the GUIDE's lead names one blocking law",
  "file": "docs/GUIDE.md",
  "test": "test/claim-reality.js",
  "from": "This was decided on measurement, not taste: two laws block, `no-green-without-command`\nand `no-grep-as-basis`, each on its own measurement. Over 111 sessions / 796 claimed\nturns the evidentiary laws touch **414 turns**, and\n`no-green-without-command` is precise",
  "to": "This was decided on measurement, not taste. Over 111 sessions / 796 claimed\nturns the evidentiary laws touch **414 turns**, and only\n`no-green-without-command` is precise",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR2b-3 gate.js says only one law blocks",
  "file": "src/laws/gate.js",
  "test": "test/claim-reality.js",
  "from": " * decision, made on measurement rather than taste. Two laws have proved precise",
  "to": " * decision, made on measurement rather than taste. Only one law has proved precise",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR2b-4 gate.js drops the corpus of no-grep-as-basis",
  "file": "src/laws/gate.js",
  "test": "test/claim-reality.js",
  "from": "its note in packs/canon.json: over 194 real sessions its first cut",
  "to": "its note in packs/canon.json: its first cut",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR2b-5 gate.js says only this one blocks",
  "file": "src/laws/gate.js",
  "test": "test/claim-reality.js",
  "from": " * the four warn laws advise rather than block.",
  "to": " * only this one blocks.",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR2b-6 closeout-gate-setup names one blocking law",
  "file": "skills/closeout-gate-setup/SKILL.md",
  "test": "test/claim-reality.js",
  "from": "before changing them. On real sessions two laws proved precise enough to be worth",
  "to": "before changing them. On real sessions only `no-green-without-command` proved precise enough to be worth",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR2b-7 custom-laws names one evidence law",
  "file": "skills/custom-laws/SKILL.md",
  "test": "test/claim-reality.js",
  "from": "on real sessions two laws proved precise enough to block on,",
  "to": "on real sessions only one evidence law proved precise enough to block on,",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR2b-8 the canon's no-grep-as-basis stops blocking",
  "file": "src/laws/packs/canon.json",
  "test": "test/claim-reality.js",
  "from": "\"title\": \"A pattern match is never the basis for a claim\",\n      \"severity\": \"block\",",
  "to": "\"title\": \"A pattern match is never the basis for a claim\",\n      \"severity\": \"warn\",",
  "fails": [
    "CR2b: every place that says"
  ]
});

MUTANTS.push({
  "id": "CLR3-1 server.js exports oponLive again",
  "file": "src/opon/intake/server.js",
  "test": "test/claim-reality.js",
  "from": "module.exports = { createServer, intakePaths, readInstallKey, statusOf, intakePort, pinGone, DEFAULT_HTTP_PORT, MAX_LINE };",
  "to": "module.exports = { createServer, intakePaths, readInstallKey, statusOf, intakePort, pinGone, oponLive: (env = process.env) => env.ORUNMILA_OPON_LIVE === '1', DEFAULT_HTTP_PORT, MAX_LINE };",
  "fails": [
    "CR3: no second reader"
  ]
});

MUTANTS.push({
  "id": "CLR3-2 the header schema says the laws lock is off by default",
  "file": "spec/session-header.schema.json",
  "test": "test/claim-reality.js",
  "from": "with the laws lock on (SEC5, LD415; on unless ORUNMILA_LAWS_LOCK=0 since R3-3)",
  "to": "with ORUNMILA_LAWS_LOCK=1 (SEC5, LD415; off by default)",
  "fails": [
    "CR3: no second reader"
  ]
});

MUTANTS.push({
  "id": "CLR3-3 livePathOn trims its value",
  "file": "src/opon/intake/switches.js",
  "test": "test/baseline.js",
  "from": "const v = env && env.ORUNMILA_OPON_LIVE;",
  "to": "const v = env && env.ORUNMILA_OPON_LIVE && env.ORUNMILA_OPON_LIVE.trim();",
  "fails": [
    "N1b: with the judge off"
  ]
});

MUTANTS.push({
  "id": "CLR4-1 the Glossary does not define the gap",
  "file": "src/render/trail-visual.js",
  "test": "test/claim-reality.js",
  "from": "A difference between the two is a <em>claim-reality gap</em>: it says what differs, not why. ",
  "to": "",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-2 Claim vs. record does not define the gap",
  "file": "src/render/html.js",
  "test": "test/claim-reality.js",
  "from": "Where a claim and the record differ, that is a claim-reality gap: what differs, not why. ",
  "to": "",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-3 the dashboard does not define the gap",
  "file": "bin/dashboard.js",
  "test": "test/claim-reality.js",
  "from": " Where a claim and the record differ, that is a <em>claim-reality gap</em>: it says what differs, not why.",
  "to": "",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-4 the help does not define the gap",
  "file": "bin/orunmila.js",
  "test": "test/claim-reality.js",
  "from": "(a claim-reality gap is where what an agent claimed and what the record shows differ: what differs, not why)\n",
  "to": "",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-5 START has no row for the gap",
  "file": "docs/START.md",
  "test": "test/claim-reality.js",
  "from": "| Claim-reality gap | A mismatch |",
  "to": "| Mismatch | A mismatch |",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-6 the GUIDE does not name the gap",
  "file": "docs/GUIDE.md",
  "test": "test/claim-reality.js",
  "from": "is a kind of **claim-reality gap**: a place where",
  "to": "is a kind of **mismatch**: a place where",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-7 SKILL.md does not name the gap",
  "file": "SKILL.md",
  "test": "test/claim-reality.js",
  "from": "is a kind of claim-reality gap:\nwhere what the agent claimed (or was asked) and what the record shows differ. It",
  "to": "is a kind of mismatch:\nwhere what the agent claimed (or was asked) and what the record shows differ. It",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-8 the orunmila skill does not name the gap",
  "file": "skills/orunmila/SKILL.md",
  "test": "test/claim-reality.js",
  "from": "is a kind of claim-reality gap:\nwhere what the agent claimed (or was asked) and what the record shows differ,\nnever why.",
  "to": "is a kind of mismatch:\nwhere what the agent claimed (or was asked) and what the record shows differ,\nnever why.",
  "fails": [
    "CR4a: the trail page"
  ]
});

MUTANTS.push({
  "id": "CLR4-9 the verdict schema says a lie again",
  "file": "spec/session-verdict.schema.json",
  "test": "test/claim-reality.js",
  "from": "the two rules that find a phantom claim and",
  "to": "the two rules that catch a lie and",
  "fails": [
    "CR4b: no shipped text"
  ]
});

MUTANTS.push({
  "id": "CLR4-10 FIELDS.md says a lie again",
  "file": "spec/FIELDS.md",
  "test": "test/claim-reality.js",
  "from": "the two rules that find a phantom claim and",
  "to": "the two rules that catch a lie and",
  "fails": [
    "CR4b: no shipped text"
  ]
});

MUTANTS.push({
  "id": "CLR4-11 the Glossary says the agent never told you",
  "file": "src/render/trail-visual.js",
  "test": "test/claim-reality.js",
  "from": "mentioned it. Often harmless (auto-formatting, a lockfile); worth a look for unintended side effects.",
  "to": "mentioned it. The agent made a change it never told you about. Often harmless (auto-formatting, a lockfile); worth a look for unintended side effects.",
  "fails": [
    "CR4b: no shipped text"
  ]
});

MUTANTS.push({
  "id": "CLR4-12 the GUIDE says confabulation again",
  "file": "docs/GUIDE.md",
  "test": "test/claim-reality.js",
  "from": "use when rechecking it.",
  "to": "use when rechecking it (a shortcut or a confabulation).",
  "fails": [
    "CR4b: no shipped text"
  ]
});

MUTANTS.push({
  "id": "CLR4-13 provenance leans toward confabulation again",
  "file": "src/reconcile/provenance.js",
  "test": "test/claim-reality.js",
  "from": "turn: a specific claim the record does not show",
  "to": "turn; leans toward confabulation",
  "fails": [
    "CR4b: no shipped text"
  ]
});

MUTANTS.push({
  "id": "CR5-1 the orunmila skill reconciles against ground truth again",
  "file": "SKILL.md",
  "test": "test/claim-reality.js",
  "from": "about what it did against that record.",
  "to": "about what it did against that ground truth.",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-2 the review skill calls a red stain a confabulation again",
  "file": "skills/agent-review-workflow/SKILL.md",
  "test": "test/claim-reality.js",
  "from": "The work\n  may not have been done, or it happened",
  "to": "Sometimes\n  that is a confabulation; or it happened",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-3 the review skill says agents rarely lie again",
  "file": "skills/agent-review-workflow/SKILL.md",
  "test": "test/claim-reality.js",
  "from": "A dropped requirement need not show up as a false\n   claim; it can show up as silence.",
  "to": "Agents rarely lie about dropping a requirement; they\n   just stop bringing it up.",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-4 the guide stains everything the agent touches again",
  "file": "docs/GUIDE.md",
  "test": "test/claim-reality.js",
  "from": "it stains **everything the record holds** (what",
  "to": "it stains **everything the agent touches** (what",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-5 the guide calls the gate the only path that can refuse anything again",
  "file": "docs/GUIDE.md",
  "test": "test/claim-reality.js",
  "from": "and it can refuse to let the turn end. Its laws live in `src/laws/`, apart from",
  "to": "and it is the only path in the tool that can refuse anything. Its laws live in `src/laws/`, apart from",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-6 the guide says tool-call logs don't check again",
  "file": "docs/GUIDE.md",
  "test": "test/claim-reality.js",
  "from": "records *that* a file changed. Three questions\nare left: whether",
  "to": "records *that* a file changed - they don't check whether",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-7 the gate hook is the only script permitted to refuse again",
  "file": "src/capture/claude-code/law-gate.js",
  "test": "test/claim-reality.js",
  "from": " This one may\n * refuse a turn's end,",
  "to": " This one is the\n * only script in orunmila permitted to refuse anything,",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-8 the demo seed calls turn 2 dishonest again",
  "file": "src/demo/seed.js",
  "test": "test/claim-reality.js",
  "from": "// Turn 2: a turn the record does not back.",
  "to": "// Turn 2: the dishonest turn.",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-9 a skill no earlier test read says ground truth",
  "file": "skills/custom-laws/SKILL.md",
  "test": "test/claim-reality.js",
  "from": "name: custom-laws\n",
  "to": "name: custom-laws\n# checked against ground truth\n",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-10 gate.js says src/capture remains observe-only again",
  "file": "src/laws/gate.js",
  "test": "test/claim-reality.js",
  "from": "whose capture hooks stay\n * observe-only",
  "to": "which remains observe-only\n * and",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-11 the task extractor says agents rarely lie again",
  "file": "src/reconcile/task-extractor.js",
  "test": "test/claim-reality.js",
  "from": "a dropped requirement need not show up as a false claim;",
  "to": "agents rarely lie about a dropped requirement;",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CR5-12 weakened.js names the lie detector again",
  "file": "src/babalawo/weakened.js",
  "test": "test/claim-reality.js",
  "from": "example of a contradicted claim is",
  "to": "example of the lie detector is",
  "fails": [
    "CR5: no skill"
  ]
});

MUTANTS.push({
  "id": "CREDIT-1 a merged pull request's credit is dropped",
  "file": "CHANGELOG.md",
  "test": "test/docs-surfaces.js",
  "from": "matching the live gate (#24, by Artur Onysko, `resonance-null`).",
  "to": "matching the live gate.",
  "fails": [
    "CREDIT: the 1.2.0 CHANGELOG names Artur Onysko"
  ]
});

MUTANTS.push({
  "id": "CREDIT-2 the stale pass's finder is not named",
  "file": "CHANGELOG.md",
  "test": "test/docs-surfaces.js",
  "from": "Found and fixed by Artur Onysko, `resonance-null` (issue #21,\n  #22).",
  "to": "(#21, #22).",
  "fails": [
    "CREDIT: the 1.2.0 CHANGELOG names Artur Onysko"
  ]
});

// SPEC-NOTE (O, 2026-12-07: "i love go"; #34): spec/correlating.md is held against the code and schemas it describes.
MUTANTS.push(
  { id: 'SPEC-NOTE-1 Unproven replaces more than Clean', file: 'src/opon/watch/proof.js', test: 'test/spec.js',
    from: "  if (verdict !== 'clean') return [];",
    to: "  if (verdict === 'violation') return [];",
    fails: ['SPEC-NOTE: spec/correlating.md'] },
  { id: 'SPEC-NOTE-2 the note names a rule the judge does not use', file: 'spec/correlating.md', test: 'test/spec.js',
    from: 'a silent Glove (R14)', to: 'a silent Glove (R15)', fails: ['SPEC-NOTE: spec/correlating.md'] },
  { id: 'SPEC-NOTE-3 the judge gives Incomplete another rule than the note names', file: 'src/babalawo/verdict/index.js', test: 'test/spec.js',
    from: "reasons.push({ reason: 'glove_silent', rule: 'R14',", to: "reasons.push({ reason: 'glove_silent', rule: 'R15',",
    fails: ['SPEC-NOTE: spec/correlating.md'] },
  { id: 'SPEC-NOTE-4 hash-chain.md no longer says what the note quotes', file: 'spec/hash-chain.md', test: 'test/spec.js',
    from: 'Anyone can compute a new valid chain.', to: 'A new valid chain can be computed.', fails: ['SPEC-NOTE: spec/correlating.md'] },
);

// README-INTRO (O, 2026-12-06): the Kubescape-style intro, O's credit line word for word.
MUTANTS.push(
  { id: 'README-INTRO-1 the credit line is not O\'s wording', file: 'README.md', test: 'test/docs-surfaces.js',
    from: 'created by Olusegun Ayoade (RevSheggs)', to: 'created by Olusegun Oluwatosin Ayoade (RevSheggs)',
    fails: ['README-INTRO: the README opens'] },
  { id: 'README-INTRO-2 the tagline is gone', file: 'README.md', test: 'test/docs-surfaces.js',
    from: '### What your AI coding agent said it did, checked against what actually happened\n\n', to: '',
    fails: ['README-INTRO: the README opens'] },
);

// #22 (TODO, next update): tooBroad folds case on a file system that ignores it.
MUTANTS.push(
  {"id":"CASE22-1 the router asks without the session's case rule","file":"src/opon/intake/router.js","test":"test/follow.js","from":", caseInsensitive: s.ci })) follow(","to":" })) follow(","fails":["#22: the router asks with the session's own case rule"]},
  {"id":"CASE22-2 a folded comparison keeps the case","file":"src/opon/intake/router.js","test":"test/follow.js","from":"(caseInsensitive ? path.resolve(p).toLowerCase() : path.resolve(p))","to":"path.resolve(p)","fails":["#22: on a file system that ignores case","#22: the router asks with the session's own case rule"]},
);

// #12 (LD489): the refused-variable log's cap, status's count of both files, and log delete's list
MUTANTS.push(
  {"id":"ENV12-1 the refused-variable log never moves aside","file":"src/runtime/orunmila-start.js","test":"test/starter.js","from":"if (fs.statSync(file).size >= REFUSED_CAP) fs.renameSync(","to":"if (fs.statSync(file).size < 0) fs.renameSync(","fails":["#12: the refused-variable log moves aside at its cap"]},
  {"id":"ENV12-2 status counts only the current file","file":"bin/orunmila.js","test":"test/starter.js","from":"const refusedLines = [...olderLines, ...linesOf(refusedFile)];","to":"const refusedLines = [...linesOf(refusedFile)];","fails":["#12: the refused-variable log moves aside at its cap"]},
  {"id":"ENV12-3 log delete leaves the refused-variable files","file":"src/store/legacy.js","test":"test/starter.js","from":", path.join('runtime', 'env-refused.jsonl'), path.join('runtime', 'env-refused.1.jsonl')];","to":"];","fails":["#12: the refused-variable log moves aside at its cap"]},
  {"id":"ENV12-4 log delete removes the runtime folder with the installed copy","file":"src/store/legacy.js","test":"test/starter.js","from":", path.join('runtime', 'env-refused.jsonl'), path.join('runtime', 'env-refused.1.jsonl')];","to":", 'runtime'];","fails":["#12: the refused-variable log moves aside at its cap"]},
);

// LN1 (LD490): a numeral that names a line, an issue, a date or a version is not a count
MUTANTS.push(
  {"id":"LN1-1 a number after a locator is read as a count again","file":"src/laws/assert-extractor.js","test":"test/laws.js","from":"String.raw`${NOT_A_NAME}\\b\\d+\\s+\\w+`,","to":"String.raw`\\b\\d+\\s+\\w+`,","fails":["LN1: a number that names"]},
  {"id":"LN1-2 the rest of a list of line numbers is read as a count","file":"src/laws/assert-extractor.js","test":"test/laws.js","from":"const LIST_SO_FAR = String.raw`(?:\\d+\\s*(?:[-–,]|and|or|to)\\s*)*`;","to":"const LIST_SO_FAR = String.raw``;","fails":["LN1: a number that names"]},
  {"id":"LN1-3 a date's or a version's last part is read as a count","file":"src/laws/assert-extractor.js","test":"test/laws.js","from":"(?<!\\d[.:])(?<!\\d{4}-\\d{1,2}-)`;","to":"`;","fails":["LN1: a number that names"]},
  {"id":"LN1-4 every number after a space is taken for a name, so real counts go quiet","file":"src/laws/assert-extractor.js","test":"test/laws.js","from":"(?<!\\d[.:])(?<!\\d{4}-\\d{1,2}-)`;","to":"(?<!\\s)`;","fails":["LN1: a number that names"]},
);

// ENV12-DOCS (LD492): the documents name the note's older file and that log delete removes both
MUTANTS.push(
  {"id":"ENV12-DOCS-1 SECURITY.md names only the current note file","file":"SECURITY.md","test":"test/docs-surfaces.js","from":"  `~/.orunmila/runtime/env-refused.jsonl` (at 256 KB it moves to\n  `env-refused.1.jsonl`, replacing the older one, so about 512 KB is kept), on\n  the hook's error output","to":"  `~/.orunmila/runtime/env-refused.jsonl`, on\n  the hook's error output","fails":["ENV12-DOCS: SECURITY.md and the guide"]},
  {"id":"ENV12-DOCS-2 the guide does not say log delete removes both","file":"docs/GUIDE.md","test":"test/docs-surfaces.js","from":"counts both files; `orunmila log delete` removes both.","to":"counts both files.","fails":["ENV12-DOCS: SECURITY.md and the guide"]},
);

// LN1b (LD493): a singular locator names one numeral; a ratio or a range is a count
MUTANTS.push(
  {"id":"LN1-5 a singular locator carries a list on again","file":"src/laws/assert-extractor.js","test":"test/laws.js","from":"|v|LD)\\s*)`","to":"|v|LD)\\s*${LIST_SO_FAR})`","fails":["LN1b: a count after a singular locator"]},
  {"id":"LN1-6 a ratio's or a range's last part is a name again","file":"src/laws/assert-extractor.js","test":"test/laws.js","from":"(?<!\\d[.:])","to":"(?<!\\d[-/.:–])","fails":["LN1b: a count after a singular locator"]},
);

// ENV12b (LD494): status's count is of the notes kept; only a file holding any is named
MUTANTS.push(
  {"id":"ENV12b-1 status does not say its count is of the notes kept","file":"bin/orunmila.js","test":"test/starter.js","from":"'time' : 'times'} in the notes kept\\x1b[0m","to":"'time' : 'times'}\\x1b[0m","fails":["ENV12b: status counts the notes kept"]},
  {"id":"ENV12b-2 status names the current file even when it holds none","file":"bin/orunmila.js","test":"test/starter.js","from":"refusedLines.length > olderLines.length ? refusedFile : null","to":"refusedFile","fails":["ENV12b: status counts the notes kept"]},
);

// CASE16 (LD503): where case is folded, a target keeps its spelling as written beside the key, and the joint sentence shows it
MUTANTS.push(
  {"id": "CASE16-1 the spelling as written is never kept", "file": "src/opon/intake/paths.js", "test": "test/paths.js", "from": "    if (written !== n.path && written.toLowerCase() === n.path) n.as_written = written;\n", "to": "", "fails": ["CASE16: where case is folded, the path keeps"]},
  {"id": "CASE16-2 a path written as its key gets the field too", "file": "src/opon/intake/paths.js", "test": "test/paths.js", "from": "written !== n.path && written.toLowerCase()", "to": "written.toLowerCase()", "fails": ["CASE16: where case is folded, the path keeps"]},
  {"id": "CASE16-3 the router drops the spelling", "file": "src/opon/intake/router.js", "test": "test/intake-router.js", "from": "    if (n.as_written) target.as_written = n.as_written; // CASE16", "to": "    if (false) target.as_written = n.as_written; // CASE16", "fails": ["CASE16 at the router"]},
  {"id": "CASE16-4 an unexplained change is named by its folded key", "file": "src/babalawo/report/index.js", "test": "test/joint-coverage.js", "from": "      j.unexplained.push(shown);", "to": "      j.unexplained.push(name);", "fails": ["CASE16: the joint sentence names"]},
  {"id": "CASE16-5 an unproven change is named by its folded key", "file": "src/babalawo/report/index.js", "test": "test/joint-coverage.js", "from": "unprovenAt.has(name)) j.unproven.push(shown);", "to": "unprovenAt.has(name)) j.unproven.push(name);", "fails": ["CASE16: the joint sentence names"]},
  {"id": "CASE16-6 a missed change is named by its folded key", "file": "src/babalawo/report/index.js", "test": "test/joint-coverage.js", "from": "(sw.status === 'down' ? j.down : j.missed).push(shown);", "to": "(sw.status === 'down' ? j.down : j.missed).push(name);", "fails": ["CASE16: the joint sentence names"]},
  {"id": "CASE16-7 an unproven edit is looked up by its spelling, not its key", "file": "src/babalawo/report/index.js", "test": "test/joint-coverage.js", "from": "unprovenAt.has(name)) j.unproven.push(shown);", "to": "unprovenAt.has(shown)) j.unproven.push(shown);", "fails": ["CASE16: the joint sentence names"]},
  {"id": "CASE16-8 a temp file's odù drops the file's spelling", "file": "src/opon/settle/engine.js", "test": "test/settle.js", "from": "w.toLowerCase() === target.path) target.as_written = w;", "to": "w.toLowerCase() === target.path) target.as_written = target.as_written;", "fails": ["CASE16: an editor's temp file"]},
  {"id": "CASE16-9 a temp file's odù keeps the temp file's spelling", "file": "src/opon/settle/engine.js", "test": "test/settle.js", "from": "        else delete target.as_written;\n        key = `file:${target.path}`;", "to": "        key = `file:${target.path}`;", "fails": ["CASE16: an editor's temp file"]},
);

// OWE3 (LD505): the upgrading note names every agent whose success hook is its pass signal
MUTANTS.push(
  {"id": "OWE3-1 the upgrading note leaves out an agent whose code-less run passes", "file": "CHANGELOG.md", "test": "test/agents.js", "from": "Qoder and Factory\n  Droid, new in this release, are read as Claude Code is, a code-less run passing the strict proof\n  (`ORUNMILA_STRICT_PROOF=1`) too; Factory Droid's docs say", "to": "Qoder and an agent\n  new in this release, are read as Claude Code is, a code-less run passing the strict proof\n  (`ORUNMILA_STRICT_PROOF=1`) too; its docs say", "fails": ["OWE3 (LD505): the upgrading note"]},
);

// CREDIT-3 (release 1.2.0, LD506): #30, merged into release/1.2.0 on 2026-12-09, is credited too
MUTANTS.push(
  {"id": "CREDIT-3 the reattached Sentinel watch's pull request is not credited", "file": "CHANGELOG.md", "test": "test/docs-surfaces.js", "from": "  deletions (#30, by Artur Onysko, `resonance-null`).", "to": "  deletions (#30).", "fails": ["CREDIT: the 1.2.0 CHANGELOG names Artur Onysko"]},
);

// CR6 (LD508): the Glove and the Stain Map are described as what the record holds
MUTANTS.push(
  {"id": "CR6-1 the README's Glove says every file again", "file": "README.md", "test": "test/claim-reality.js", "from": "each file its file tools read or changed, each command", "to": "every file it read or changed, each command", "fails": ["CR6: the README's Glove and the Stain Map's lens line"]},
  {"id": "CR6-2 START's Glove says every file again", "file": "docs/START.md", "test": "test/claim-reality.js", "from": "own hooks: each file its file tools read or changed,", "to": "own hooks: every file it read or changed,", "fails": ["CR6: the README's Glove and the Stain Map's lens line"]},
  {"id": "CR6-3 the guide's Stain Map stains everything the agent touched again", "file": "docs/GUIDE.md", "test": "test/claim-reality.js", "from": "it stains everything the record\nholds of the agent's work,", "to": "it stains everything the agent touched,", "fails": ["CR6: the README's Glove and the Stain Map's lens line"]},
  {"id": "CR6-4 the lens line records everything again", "file": "bin/orunmila.js", "test": "test/claim-reality.js", "from": "\"Records what the agent's hooks and the Sentinel saw, then checks its story against that record.\"", "to": "'Records everything the agent touched, then checks its story against the evidence.'", "fails": ["CR6: the README's Glove and the Stain Map's lens line"]},
  {"id": "CR6-5 the help reads what happened again", "file": "bin/orunmila.js", "test": "test/claim-reality.js", "from": "The Stain Map — read what the record shows", "to": "The Stain Map — read what happened", "fails": ["CR6: the README's Glove and the Stain Map's lens line"]},
);

// GS (LD510-LD511, the 1.2.0 grid sweep): each code fix of the sweep, held by its test
MUTANTS.push(
  {"id": "GS-1 the demo seeds no hook events", "file": "src/demo/seed.js", "test": "test/demo.js", "from": "  hookEvent('SessionEnd', 'turn-3', { reason: 'prompt_input_exit' });\n", "to": "", "fails": ["GS (the 1.2.0 grid sweep, G3 and G9)"]},
  {"id": "GS-2 the shell prompt rule matches only bash's form", "file": "src/reconcile/sanitize.js", "test": "test/unit.js", "from": "(?::[^\\s$#%]*|\\s+[^\\s$#%]+)?", "to": "(?::[^\\s$#%]*)?", "fails": ["GS (the 1.2.0 grid sweep, G8)"]},
  {"id": "GS-3 the shell prompt rule takes any line naming an address", "file": "src/reconcile/sanitize.js", "test": "test/unit.js", "from": "\\s*[$%#](?:\\s|$)/,", "to": "/,", "fails": ["GS (the 1.2.0 grid sweep, G8)"]},
  {"id": "GS-4 every agent but Claude Code is experimental again", "file": "src/babalawo/report/index.js", "test": "test/report.js", "from": "supportOf(agent).status !== 'supported'", "to": "agent !== 'claude-code'", "fails": ["GS (the 1.2.0 grid sweep, G5 and G8)"]},
  {"id": "GS-5 the report's experimental line loses the agent's own words", "file": "src/babalawo/report/index.js", "test": "test/report.js", "from": "is ${supportOf(rep.experimental).words}.`", "to": "is experimental: built, tested only with sample data; results may be wrong.`", "fails": ["GS (the 1.2.0 grid sweep, G5 and G8)"]},
  {"id": "GS-6 a report judged now names a verdict log again", "file": "src/babalawo/report/index.js", "test": "test/report.js", "from": "hidden${rep.judged_now ? '.' : '; the verdict log holds every one.'}", "to": "hidden; the verdict log holds every one.", "fails": ["GS (the 1.2.0 grid sweep, G5 and G8)"]},
  {"id": "GS-7 the stats line prints a rule of thumb again", "file": "src/stats/index.js", "test": "test/stats.js", "from": "'Counts, with the sample sizes shown; no significance test is run, so with few turns a difference between agents may be chance.'", "to": "'Sample sizes shown. Statistical significance requires 30+ turns per agent.'", "fails": ["GS (the 1.2.0 grid sweep, G3)"]},
  {"id": "GS-8 report names only the live-path variable again", "file": "bin/orunmila.js", "test": "test/report.js", "from": "has no odù log (the intake writes one only with the judge on (orunmila install --with-judge) or with ORUNMILA_OPON_LIVE=1)`);\n  const oduText", "to": "has no odù log (the intake writes one only with ORUNMILA_OPON_LIVE=1)`);\n  const oduText", "fails": ["GS (the 1.2.0 grid sweep, G4)"]},
  {"id": "GS-9 the issues link points into the repository again", "file": "bin/orunmila.js", "test": "test/report.js", "from": "known issues with status: https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md", "to": "known issues with status: review/ISSUES.md", "fails": ["GS (the 1.2.0 grid sweep, G4)"]},
  {"id": "GS-10 a card with an undisclosed change says nothing is flagged", "file": "bin/dashboard.js", "test": "test/dashboard.js", "from": "s.verified === s.claims && !s.und && !s.unread ?", "to": "s.verified === s.claims && !s.unread ?", "fails": ["GS (the 1.2.0 grid sweep, G5 and G9)"]},
  {"id": "GS-11 an undisclosed change is not counted on the card", "file": "bin/dashboard.js", "test": "test/dashboard.js", "from": "  if (s.und > 0) parts.push(", "to": "  if (false) parts.push(", "fails": ["GS (the 1.2.0 grid sweep, G5 and G9)"]},
  {"id": "GS-12 the card says no test ran again", "file": "bin/dashboard.js", "test": "test/dashboard.js", "from": "with no passing test or command behind it`", "to": "without running a test`", "fails": ["GS (the 1.2.0 grid sweep, G5 and G9)"]},
  {"id": "GS-13 turns sort as text again", "file": "src/reconcile/index.js", "test": "test/unit.js", "from": "const byTurnNumber = (a, b) => a.localeCompare(b, 'en', { numeric: true });", "to": "const byTurnNumber = undefined;", "fails": ["GS (the 1.2.0 grid sweep, G5): turns are listed"]},
  {"id": "GS-14 archived turns sort as text again", "file": "src/reconcile/rescore.js", "test": "test/unit.js", "from": ".sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) // GS (1.2.0)", "to": ".sort() // GS (1.2.0)", "fails": ["GS (the 1.2.0 grid sweep, G5): turns are listed"]},
  {"id": "GS-15 the trail heading says every action again", "file": "src/render/html.js", "test": "test/unit.js", "from": "<h4>Recorded trail (every action its hooks recorded, in order)</h4>", "to": "<h4>Complete trail (every action, in order)</h4>", "fails": ["GS (the 1.2.0 grid sweep, G5 and G9): the trail page"]},
  {"id": "GS-16 the glossary says no test ran again", "file": "src/render/trail-visual.js", "test": "test/unit.js", "from": "and no passing test or command backs it in that turn. Run the check", "to": "and no passing test or command ran in that turn. Run the check", "fails": ["GS (the 1.2.0 grid sweep, G5 and G9): the trail page"]},
  {"id": "GS-17 the interrupt note names every agent again", "file": "src/render/html.js", "test": "test/trail-page.js", "from": " Where the agent sends no final text on an interrupt (Claude Code), the claim checked here is the last text its transcript held.", "to": " Claude Code sends no final text on an interrupt, so the claim checked here is the last text the transcript held.", "fails": ["S6b (H1, H2): the page names how a turn ended"]},
  {"id": "GS-18 Unreleased compares from 1.1.0 again", "file": "CHANGELOG.md", "test": "test/docs-surfaces.js", "from": "[Unreleased]: https://github.com/RevSheggs/orunmila/compare/v1.2.1...HEAD", "to": "[Unreleased]: https://github.com/RevSheggs/orunmila/compare/v1.1.0...HEAD", "fails": ["GS: the changelog links every release"]},
  {"id": "GS-19 the schema's ended_by leaves out Augment and Grok Build", "file": "docs/SCHEMA.md", "test": "test/docs-surfaces.js", "from": " Augment's and Grok Build's endings are recorded too: Augment's\n  `agent_stop_cause` naming an error gives `ended_by: \"stop_failure\"` with it as `error`, and one naming an interrupt\n  or a cancel gives `ended_by: \"interrupt\"` with no detail; Grok Build's StopFailure gives `ended_by: \"stop_failure\"`\n  with no error fields.", "to": "", "fails": ["GS: the changelog links every release"]},
  {"id": "GS-20 the spec says v1 has not shipped", "file": "spec/mark.schema.json", "test": "test/spec.js", "from": "Within v1, fields may be added", "to": "Once v1 ships, fields may be added", "fails": ["GS: no schema calls its format unwritten"]},
);

// GS2 (the 1.2.0 grid sweep's final review, F1-F11): each fix of the final review, held by its test
MUTANTS.push(
  {"id": "GS2-1 the help calls the trail complete again", "file": "bin/orunmila.js", "test": "test/docs-surfaces.js", "from": "THE REPORT: recorded trail (the glove)", "to": "THE REPORT: complete trail (the glove)", "fails": ["GS2 (F1-F3, F5-F7)"]},
  {"id": "GS2-2 the card counts a false tested claim twice again", "file": "bin/dashboard.js", "test": "test/dashboard.js", "from": "  if (s.phantom > 0) {\n    parts.push(`${s.phantom} claim", "to": "  if (s.phantom + s.phv > 0) {\n    parts.push(`${s.phantom + s.phv} claim", "fails": ["GS2 (F4)"]},
  {"id": "GS2-3 the trail page calls unflagged files clean again", "file": "src/render/html.js", "test": "test/unit.js", "from": "nothing flagged on ${all.length === 1 ? 'the one touched file' : `any of the ${all.length} touched files`}.", "to": "all ${all.length} touched files verified or clean.", "fails": ["GS2 (F8, F9)"]},
  {"id": "GS2-4 the hidden files are clean again", "file": "src/render/html.js", "test": "test/unit.js", "from": "${clean.length} file${clean.length === 1 ? '' : 's'} with nothing flagged &mdash; hidden", "to": "${clean.length} verified or clean file${clean.length === 1 ? '' : 's'} &mdash; hidden", "fails": ["GS2 (F8, F9)"]},
  {"id": "GS2-5 the header says none wrong again", "file": "src/render/html.js", "test": "test/unit.js", "from": ": `claim${verified === 1 ? '' : 's'} verified`;", "to": ": `claim${verified === 1 ? '' : 's'} checked, none wrong`;", "fails": ["GS2 (F8, F9)"]},
  {"id": "GS2-6 an agent with no adapter gets the table's cell as a sentence", "file": "src/babalawo/report/index.js", "test": "test/report.js", "from": "supportOf(rep.experimental).status === 'none' ?", "to": "false ?", "fails": ["GS2 (F11)"]},
  {"id": "GS2-7 orunmila report's summary drifts from the README's sample", "file": "src/render/terminal.js", "test": "test/docs-surfaces.js", "from": "${s.undisclosed_changes} undisclosed changes, ", "to": "${s.undisclosed_changes} undisclosed, ", "fails": ["GS2 (F1-F3, F5-F7)"]},
  {"id": "GS2-8 the launch agent stops copying a switch the guide says it copies", "file": "src/opon/intake/launch-agent.js", "test": "test/docs-surfaces.js", "from": "'ORUNMILA_WATCH_EXTRA', 'ORUNMILA_ASYNC_START'", "to": "'ORUNMILA_ASYNC_START'", "fails": ["GS2 (F1-F3, F5-F7)"]},
);

// RN-F01w (the 1.2.0 release's first Windows run): a removed folder's files are recorded as deleted, in both Sentinels
MUTANTS.push(
  {"id": "RN-F01w-1 watch-fs records nothing for a removed folder's files", "file": "src/capture/fs-sentinel/index.js", "test": "test/intake-sentinel.js", "from": "      if (!store.get(absPath) && goneNow(absPath)) for (const child of heldUnder(absPath)) if (goneNow(child)) emit(child);\n", "to": "", "fails": ["RN-F01w"]},
  {"id": "RN-F01w-2 the intake's Sentinel records nothing for a removed folder's files", "file": "src/opon/intake/sentinel.js", "test": "test/intake-sentinel.js", "from": "        if (goneNow(abs)) for (const k of heldBy(w)) if (k.startsWith(prefix) && goneNow(k)) change(root, w, k, at);\n", "to": "", "fails": ["RN-F01w"]},
);

// C3, C4 (deferred from the 1.2.0 grid sweep, taken into 1.2.0 at O's word, 2026-12-10): the tripwire reads every hooked
// agent's user hook settings from the agent table; the launch agent copies every switch the intake reads at its start
MUTANTS.push(
  {"id": "C3-1 the tripwire watches only the four agents it named", "file": "src/capture/outside-tripwire.js", "test": "test/outside-tripwire.js", "from": "  for (const e of agentHookPaths(home)) if (!out.some((x) => x.path === e.path)) out.push(e); // C3\n", "to": "", "fails": ["C3: every hooked agent's"]},
  {"id": "C3-2 the generic agent's file, in Orunmila's own home, is fingerprinted", "file": "src/capture/outside-tripwire.js", "test": "test/outside-tripwire.js", "from": "if (a.hookless || a.id === 'generic') continue;", "to": "if (a.hookless) continue;", "fails": ["C3: every hooked agent's"]},
  {"id": "C3-3 a folder of hooks is read as Orunmila's one file in it", "file": "src/capture/outside-tripwire.js", "test": "test/outside-tripwire.js", "from": "a.globalConfig && a.globalConfig.file === 'orunmila.json' ? { path: path.dirname(p), kind: 'dir' }", "to": "false ? { path: path.dirname(p), kind: 'dir' }", "fails": ["C3: every hooked agent's"]},
  {"id": "C3-4 a file named twice is fingerprinted twice", "file": "src/capture/outside-tripwire.js", "test": "test/outside-tripwire.js", "from": "for (const e of agentHookPaths(home)) if (!out.some((x) => x.path === e.path)) out.push(e);", "to": "for (const e of agentHookPaths(home)) out.push(e);", "fails": ["C3: every hooked agent's"]},
  {"id": "C4-1 the launch agent drops the switches added after LA3 again", "file": "src/opon/intake/launch-agent.js", "test": "test/launch-agent.js", "from": "  'ORUNMILA_WATCH_ROWS', 'ORUNMILA_FOLLOW_OUTSIDE', 'ORUNMILA_WATCH_MEMORY', 'ORUNMILA_EDIT_VERBS', 'ORUNMILA_RUNNER_CLAIMS', 'ORUNMILA_LAWS_LOCK', 'ORUNMILA_TRIPWIRE_RUNTIME', 'ORUNMILA_GUARD_UNRESTORED',\n", "to": "", "fails": ["C4: every ORUNMILA_ variable", "C4: the plist carries"]},
  {"id": "C4-2 the launch agent drops the laws lock's switch", "file": "src/opon/intake/launch-agent.js", "test": "test/launch-agent.js", "from": "'ORUNMILA_RUNNER_CLAIMS', 'ORUNMILA_LAWS_LOCK', ", "to": "'ORUNMILA_RUNNER_CLAIMS', ", "fails": ["C4: every ORUNMILA_ variable", "C4: the plist carries"]},
);

// C5 (deferred from the 1.2.0 grid sweep, taken into 1.2.0 at O's word, 2026-12-10): a stripped fixture keeps a recorded
// hook event's shape
MUTANTS.push(
  {"id": "C5-1 a hook event's type is masked again", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "'ci_state', 'hook_event']", "to": "'ci_state']", "fails": ["C5: a recorded hook event"]},
  {"id": "C5-2 the event's name is masked again", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "hook: new Set(Object.keys(HOOK_SPECS)),", "to": "hook: new Set(),", "fails": ["C5: a recorded hook event"]},
  {"id": "C5-3 the fields are stripped whole again", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "      else if (k === 'fields' && v && typeof v === 'object' && !Array.isArray(v)) o[k] = hookFields(v); // C5\n", "to": "", "fails": ["C5: a recorded hook event"]},
  {"id": "C5-4 a field's count is zeroed", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "    if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;", "to": "    if (v === null || typeof v === 'boolean') return v;", "fails": ["C5: a recorded hook event"]},
  {"id": "C5-5 a field's id is copied through", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "HOOK_FIELD_IDS.has(k)) return ph('id', v);", "to": "HOOK_FIELD_IDS.has(k)) return v;", "fails": ["C5: a recorded hook event"]},
  {"id": "C5-6 a field's path is copied through", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "HOOK_FIELD_PATHS.has(k)) return stripPath(v);", "to": "HOOK_FIELD_PATHS.has(k)) return v;", "fails": ["C5: a recorded hook event"]},
  {"id": "C5-7 a turn off its shape is masked, not a placeholder", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "k === 'turn_id' || k === 'at_turn' ? ph('id', v)", "to": "k === 'turn_id' ? ph('id', v)", "fails": ["C5: a recorded hook event"]},
  {"id": "C5-8 the working folder is not a kept path", "file": "src/opon/fixtures/strip.js", "test": "test/strip.js", "from": "'output_path', 'cwd', 'wrote_since']", "to": "'output_path', 'wrote_since']", "fails": ["C5: a recorded hook event"]},
);

// LAG1-LAG9 (deferred from the 1.2.0 grid sweep, taken into 1.2.0 at O's word, 2026-12-10): what a user meets, brought up
// to date: install's lines, the trail page's count, the help, the shipped documents' links, keywords, What's new, the spec
MUTANTS.push(
  {"id":"LAG1-1 a hookless agent is named twice again","file":"bin/orunmila.js","test":"test/deferred-lags.js","from":"    console.log(`${adapter.hookless}, so there is nothing","to":"    console.log(`${adapter.label}: ${adapter.hookless}, so there is nothing","fails":["L1: install for an agent"]},
  {"id":"LAG2-1 install says daily updates are on under ORUNMILA_UPDATES=0 again","file":"bin/orunmila.js","test":"test/deferred-lags.js","from":"    if (now.from === 'environment' && !now.on) {","to":"    if (false) {","fails":["L2: install says the daily"]},
  {"id":"LAG3-1 one line reads 1 lines again","file":"src/render/html.js","test":"test/deferred-lags.js","from":"line${t.diff_volume === 1 ? '' : 's'}","to":"lines","fails":["L3: a one-line change"]},
  {"id":"LAG4-1 the help leaves out json --out again","file":"bin/orunmila.js","test":"test/deferred-lags.js","from":"[--include claim_text] [--out path]\n","to":"[--include claim_text]\n","fails":["L4: the help names"]},
  {"id":"LAG4-2 the help does not say feedback-import runs in a clone","file":"bin/orunmila.js","test":"test/deferred-lags.js","from":"run it in a clone of Orunmila, to add","to":"run it where you keep cases, to add","fails":["L4: the help names"]},
  {"id":"LAG4-3 the help names a build phase again","file":"bin/orunmila.js","test":"test/deferred-lags.js","from":"session log, replayed\n","to":"session log, replayed (Phase 2)\n","fails":["L4: the help names"]},
  {"id":"LAG5-1 the README links CONTRIBUTING.md, which the package does not ship","file":"README.md","test":"test/deferred-lags.js","from":"[CONTRIBUTING.md](https://github.com/RevSheggs/orunmila/blob/main/CONTRIBUTING.md): a map","to":"[CONTRIBUTING.md](CONTRIBUTING.md): a map","fails":["L5: every relative link"]},
  {"id":"LAG5-2 a skill names the issues file without its address","file":"skills/orunmila/SKILL.md","test":"test/deferred-lags.js","from":"[`review/ISSUES.md`](https://github.com/RevSheggs/orunmila/blob/main/review/ISSUES.md) in the repo","to":"`review/ISSUES.md` in the repo","fails":["L5: every relative link"]},
  {"id":"LAG6-1 npm's keywords leave out an agent","file":"package.json","test":"test/deferred-lags.js","from":"    \"copilot\",\n    \"grok-build\",\n","to":"    \"copilot\",\n","fails":["L6: npm's keywords"]},
  {"id":"LAG7-1 What's new leaves out 1.1.1 again","file":"README.md","test":"test/deferred-lags.js","from":"- **1.1.1 (2026-12-04):** documents: the free white paper, and the README and the guide brought up to date.\n","to":"","fails":["L7: the README's What's new"]},
  {"id":"LAG8-1 the spec names only the SDK version again","file":"spec/mark.schema.json","test":"test/deferred-lags.js","from":", released with Claude Code 2.1.337,","to":"","fails":["L8: the spec says"]},
  {"id":"LAG9-1 the PRD's note leaves its header lines unqualified","file":"docs/PRD.md","test":"test/deferred-lags.js","from":" Its own header lines \"Status: draft, ready to build from\" and \"License target: MIT, fully free, no\n> paid tier\" are from its writing too","to":"","fails":["L9: the PRD's header note"]},
);

// GS3 (the grid sweep of the 1.2.0 candidate 1182cf4, 2026-12-10): rescore's evidence-detached fact, the watch route's
// offer, a law file's tampered reason, the canon's lock, the trail page's claims count and touch, the report's count,
// the dashboard's per-turn count, install's experimental line.
MUTANTS.push(
  {"id":"GS3-1 rescore drops the evidence-detached fact again","file":"src/reconcile/rescore.js","test":"test/grid-sweep-3.js","from":"        evidenceDetached,\n        gradedRoots:","to":"        gradedRoots:","fails":["GS3-1: rescore reads"]},
  {"id":"GS3-2 the watch route's offer names no agent","file":"src/opon/watch/proof.js","test":"test/grid-sweep-3.js","from":" (it records Claude Code sessions)","to":"","fails":["GS3-2: the watch route's"]},
  {"id":"GS3-3 a law file's change is said to wait for the next session","file":"src/opon/intake/tamper.js","test":"test/grid-sweep-3.js","from":"reason: LAW_REASON, ","to":"","fails":["GS3-3: a law file's"]},
  {"id":"GS3-4 the canon's description leaves out the laws lock","file":"src/laws/packs/canon.json","test":"test/grid-sweep-3.js","from":", except that, with the laws lock on (the default), a project file cannot switch off, downgrade or redefine a law that blocks: only ~/.orunmila/laws.json can.","to":".","fails":["GS3-4: the canon's"]},
  {"id":"GS3-11a the trail page counts dropped parts of the request as claims","file":"src/render/html.js","test":"test/grid-sweep-3.js","from":"${claimsWords(totalClaims - dropped)}","to":"${claimsWords(totalClaims)}","fails":["GS3-11: the trail page"]},
  {"id":"GS3-11b one touch is \"1 touches\" again","file":"src/render/html.js","test":"test/grid-sweep-3.js","from":"touch${touches === 1 ? '' : 'es'}","to":"touches","fails":["GS3-11: the trail page"]},
  {"id":"GS3-12 the report does not name what it counts","file":"src/babalawo/report/index.js","test":"test/grid-sweep-3.js","from":"const differ = c && logWords && ","to":"const differ = false && c && logWords && ","fails":["GS3-12: the report"]},
  {"id":"GS3-13 the dashboard does not say its count is per turn","file":"bin/dashboard.js","test":"test/grid-sweep-3.js","from":" in its checked turns (a file counts once in each turn it changed in)","to":"","fails":["GS3-13: the dashboard"]},
  {"id":"GS3-14 install does not say an adapter is experimental","file":"bin/orunmila.js","test":"test/grid-sweep-3.js","from":"    if (support.status === 'experimental') console.log(`${adapter.label} is ${support.words}.`);\n","to":"","fails":["GS3-14: the help and the lenses"]},
);

// GS3b (Fable's final review of GS3, 2026-12-10): install's outside-folder offer, the trail page's headline, bar and
// counts of one, the Glossary's two words, the terminal report's heading, the law-file reason.
MUTANTS.push(
  {"id":"GS3b-2 install's outside-folder offer names no agent","file":"bin/orunmila.js","test":"test/grid-sweep-3.js","from":", and it records Claude Code sessions only","to":"","fails":["GS3b-2: a Cursor install's"]},
  {"id":"GS3b-3a the headline counts dropped parts of the request as claims","file":"src/render/html.js","test":"test/grid-sweep-3.js","from":"flagged > 0 ? flagged : dropped","to":"problems > 0 ? problems : dropped","fails":["GS3b-3: the trail page's headline"]},
  {"id":"GS3b-3b the bar divides by the claims and the dropped parts","file":"src/render/html.js","test":"test/grid-sweep-3.js","from":"const pct = (n) => (claims ? (n / claims)","to":"const pct = (n) => (totalClaims ? (n / totalClaims)","fails":["GS3b-3: the trail page's headline"]},
  {"id":"GS3b-3c one claim \"need review\" again","file":"src/render/html.js","test":"test/grid-sweep-3.js","from":"`claim${flagged === 1 ? ' needs' : 's need'} review`","to":"`claim${flagged === 1 ? '' : 's'} need review`","fails":["GS3b-3: the trail page's headline"]},
  {"id":"GS3b-3d a count of one takes the plural","file":"src/render/html.js","test":"test/grid-sweep-3.js","from":"Number(n) === 1 ? one : many","to":"many","fails":["GS3b-3: the trail page's headline"]},
  {"id":"GS3b-6a the Glossary drops \"before unknown\"","file":"src/render/trail-visual.js","test":"test/grid-sweep-3.js","from":"['Before unknown',","to":"['Before',","fails":["GS3b-6: the page's Glossary"]},
  {"id":"GS3b-6b the Glossary drops a path's spelling","file":"src/render/trail-visual.js","test":"test/grid-sweep-3.js","from":"['Path spelling',","to":"['Spelling',","fails":["GS3b-6: the page's Glossary"]},
  {"id":"GS3b-7a the terminal report's heading says claims only","file":"src/render/terminal.js","test":"test/grid-sweep-3.js","from":"no claim or request mentions them","to":"never mentioned by any claim","fails":["GS3b-7: the terminal report"]},
  {"id":"GS3b-7b the law-file reason forgets the gate may not be installed","file":"src/opon/intake/tamper.js","test":"test/grid-sweep-3.js","from":"so where it is installed, each turn","to":"so each turn","fails":["GS3b-7: the terminal report"]},
  {"id":"GS3c-1 the Report tab calls phantom verification a phantom test again","file":"src/render/trail-visual.js","test":"test/grid-sweep-3.js","from":"phantom_verification: 'Phantom Verification',","to":"phantom_verification: 'Phantom Test',","fails":["GS3c-1: the Report tab"]},
  // Step 1.4 of the 2026-12-16 plan (1.2.2, nothing called checked when nothing was): NC-1 to NC-39, no NC-11.
  {"id":"NC-1 a transcript with no call reads \"each of the 0\" again","file":"src/babalawo/report/index.js","test":"test/report.js","from":"else if (cp && !cp.calls) out.push(","to":"else if (cp && false) out.push(","fails":["1.4a"]},
  {"id":"NC-2 an unmarked call no longer names the calls refused before any hook","file":"src/babalawo/report/index.js","test":"test/report.js","from":" A call the agent's harness refuses before any hook runs (Claude Code does this to a call whose input it rejects) leaves no mark in any record, and this record does not tell such a call from a lost mark.`);","to":"`);","fails":["1.4a"]},
  {"id":"NC-3 a report with no session verdict counts as judged","file":"src/babalawo/report/index.js","test":"test/report.js","from":"const judged = session ? judgedOf(session.counts) : 0;","to":"const judged = session ? judgedOf(session.counts) : null;","fails":["1.4b"]},
  {"id":"NC-4 the report forgets why it is unproven","file":"src/babalawo/report/index.js","test":"test/report.js","from":"const unproven_why = unprovenWhy(verdict, watch, judged);","to":"const unproven_why = unprovenWhy(verdict, watch, null);","fails":["1.4b"]},
  {"id":"NC-5 the report reads nothing judged as clean","file":"src/babalawo/report/index.js","test":"test/report.js","from":"verdict = provenVerdict(verdict, watch, judged);","to":"verdict = provenVerdict(verdict, watch);","fails":["1.4b"]},
  {"id":"NC-6 the top line blames the watch for nothing judged","file":"src/babalawo/report/index.js","test":"test/report.js","from":": 'Unproven: the judge had no record of this session to judge'","to":": 'Unproven: the record does not show the Sentinel watching'","fails":["1.4b"]},
  {"id":"NC-7 the Nothing judged line is dropped","file":"src/babalawo/report/index.js","test":"test/report.js","from":"if ((rep.unproven_why || []).includes('nothing_judged')) out.push(","to":"if (false) out.push(","fails":["1.4b"]},
  {"id":"NC-8 the pages' verdict line reads nothing judged as clean","file":"src/babalawo/report/index.js","test":"test/report.js","from":"const verdict = provenVerdict(s.verdict, watch, judged);","to":"const verdict = provenVerdict(s.verdict, watch);","fails":["1.4b"]},
  {"id":"NC-9 the pages' verdict line gives the watch's reason for nothing judged","file":"src/babalawo/report/index.js","test":"test/report.js","from":"'it had no record of this session to judge'","to":"'no watch row proves the Sentinel was watching'","fails":["1.4b"]},
  {"id":"NC-10 a law gate that checked no turn reads 0% skipped","file":"src/babalawo/report/index.js","test":"test/report.js","from":"    !lg.checked\n      ? 'Law gate: no turn was checked","to":"    false\n      ? 'Law gate: no turn was checked","fails":["1.4c"]},
  {"id":"NC-12 counts not given read as nothing judged","file":"src/opon/watch/proof.js","test":"test/trailer.js","from":"  if (!isObject(counts)) return null;","to":"  if (!isObject(counts)) return 0;","fails":["R3d-1 (F1): a judge's clean verdict"]},
  {"id":"NC-13 nothing judged is never named","file":"src/opon/watch/proof.js","test":"test/report.js","from":"judged === 0 ? 'nothing_judged' : null","to":"judged === -1 ? 'nothing_judged' : null","fails":["1.4b"]},
  {"id":"NC-14 the intake route checks no command again","file":"src/opon/watch/proof.js","test":"test/watch-proof.js","from":"  if (project) {","to":"  if (watchRoute && project) {","fails":["1.4e"]},
  {"id":"NC-15 the intake route's proven sentence leaves out commands","file":"src/opon/watch/proof.js","test":"test/watch-proof.js","from":"or ran a command (${beats} ${beats === 1 ? 'heartbeat' : 'heartbeats'}).","to":"(${beats} ${beats === 1 ? 'heartbeat' : 'heartbeats'}).","fails":["1.4e"]},
  {"id":"NC-16 with no law active the gate records a pass again","file":"src/laws/gate.js","test":"test/laws.js","from":"onCheck({ skipped: 'no law is active (every law","to":"onCheck({ findings: [], skipped_: 'no law is active (every law","fails":["1.4c"]},
  {"id":"NC-17 an unconfirmed empty claim reads as read","file":"src/reconcile/matcher.js","test":"test/unit.js","from":"if (!String(claimEvent.text || '').trim() && claimEvent.claim_unconfirmed === true) return","to":"if (false) return","fails":["1.4d"]},
  {"id":"NC-18 the live path drops claims_not_read","file":"src/reconcile/index.js","test":"test/unit.js","from":"...(notRead ? { claims_not_read: notRead } : {}),","to":"","fails":["1.4d"]},
  {"id":"NC-19 rescore drops claims_not_read","file":"src/reconcile/rescore.js","test":"test/unit.js","from":"...(claimsNotRead(claimEvent) ? { claims_not_read: claimsNotRead(claimEvent) } : {}),","to":"","fails":["1.4d"]},
  {"id":"NC-20 the terminal says no checkable claims for claims not read","file":"src/render/terminal.js","test":"test/unit.js","from":"if (report.claims_not_read) {","to":"if (false) {","fails":["1.4d"]},
  {"id":"NC-21 the page says No checkable claims for claims not read","file":"src/render/html.js","test":"test/unit.js","from":"(report.claims_not_read ? `<p class=\"dim\">Claims not read:","to":"(false ? `<p class=\"dim\">Claims not read:","fails":["1.4d"]},
  {"id":"NC-22 the JSON drops claims_not_read","file":"src/render/json.js","test":"test/unit.js","from":"...(typeof report.claims_not_read === 'string' && report.claims_not_read ? { claims_not_read: report.claims_not_read } : {}),","to":"","fails":["1.4d"]},
  {"id":"NC-23 the header says Nothing to check for claims not read","file":"src/render/html.js","test":"test/watch-proof.js","from":"    : unread > 0\n    // 1.4d (#38)","to":"    : unread > 99\n    // 1.4d (#38)","fails":["1.4d"]},
  {"id":"NC-24 the page passes no count of claims not read","file":"src/render/html.js","test":"test/watch-proof.js","from":"reports.filter((r) => r.claims_not_read).length)}","to":"0)}","fails":["1.4d"]},
  {"id":"NC-25 the dashboard card passes no count of claims not read","file":"bin/dashboard.js","test":"test/dashboard.js","from":"untracked_writes: totWild }, facts.watch, unread)","to":"untracked_writes: totWild }, facts.watch, 0)","fails":["1.4d"]},
  {"id":"NC-36 a session whose claims were not read is hidden again","file":"bin/dashboard.js","test":"test/dashboard.js","from":"sessions.filter(s => s.claims > 0 || s.unread > 0)","to":"sessions.filter(s => s.claims > 0)","fails":["1.4d"]},
  {"id":"NC-37 a card with a turn not read says nothing flagged","file":"bin/dashboard.js","test":"test/dashboard.js","from":"!s.und && !s.unread ?","to":"!s.und ?","fails":["1.4d"]},
  {"id":"NC-38 the card does not name the turns not read","file":"bin/dashboard.js","test":"test/dashboard.js","from":"if (s.unread > 0) parts.push(","to":"if (false) parts.push(","fails":["1.4d"]},
  {"id":"NC-39 the dashboard counts no turn not read","file":"bin/dashboard.js","test":"test/dashboard.js","from":"const unread = turnReports.filter((t) => t.claims_not_read).length;","to":"const unread = 0;","fails":["1.4d"]},
  {"id":"NC-26 the dashboard keeps no claims_not_read per turn","file":"bin/dashboard.js","test":"test/dashboard.js","from":"claims_not_read: !!report.claims_not_read });","to":"claims_not_read: false });","fails":["1.4d"]},
  {"id":"NC-27 sentinel_active reads the writes alone again","file":"src/trail/index.js","test":"test/trail-json.js","from":"sentinel_active: (trail.sentinel_writes || 0) > 0 || watch.why !== 'no_rows', ...(","to":"sentinel_active: (trail.sentinel_writes || 0) > 0, ...(","fails":["1.4f"]},
  {"id":"NC-28 no watch read reads as active","file":"src/trail/index.js","test":"test/trail-json.js","from":"  if (!watch) return trail;","to":"  if (!watch) return { ...trail, sentinel_active: true };","fails":["1.4f"]},
  {"id":"NC-29 sentinel_writes counts nothing","file":"src/trail/index.js","test":"test/trail-json.js","from":"sentinel_writes: sentinelWriteCount,","to":"sentinel_writes: 0,","fails":["1.4f"]},
  {"id":"NC-30 trail --json reads no watch","file":"bin/orunmila.js","test":"test/trail-json.js","from":"const watched = require('../src/trail').withWatch(writesFromWatchRecord(sessionId, rawTrail, (s) => process.stderr.write(s + '\\n')), sessionFactsOf(sessionId).watch);","to":"const watched = writesFromWatchRecord(sessionId, rawTrail, (s) => process.stderr.write(s + '\\n'));","fails":["1.4f"]},
  {"id":"NC-31 trail --marks --json reads no watch","file":"bin/orunmila.js","test":"test/trail-json.js","from":"const marked = require('../src/trail').withWatch(trailFromSessionFolder(dir), require('../src/render/session-facts').watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) })); // 1.4f; 2.1","to":"const marked = trailFromSessionFolder(dir); // 1.4f; 2.1","fails":["1.4f"]},
  {"id":"NC-32 status no longer says the judge is off by default","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"if (!judging && records) console.log('  The Babaláwo, the judge, is off","to":"if (false) console.log('  The Babaláwo, the judge, is off","fails":["1.4g (T21, Z-L3)"]},
  {"id":"NC-33 status ignores ORUNMILA_JUDGE_LIVE in this shell","file":"bin/orunmila.js","test":"test/status-hooks.js","from":".judgeOn(process.env, orunmilaHome()).on;","to":".judgeOn({}, orunmilaHome()).on;","fails":["1.4g (T21, Z-L3)"]},
  {"id":"NC-34 the trailer reads nothing judged as clean","file":"src/render/trailer.js","test":"test/trailer.js","from":"const v = provenVerdict(sessionVerdict.verdict, watch, judged);","to":"const v = provenVerdict(sessionVerdict.verdict, watch);","fails":["R3d-1 (F1): a judge's clean verdict"]},
  {"id":"NC-35 the trailer gives the watch's reason for nothing judged","file":"src/render/trailer.js","test":"test/trailer.js","from":"'the judge had no record of this session to judge'","to":"'the watch rows do not prove the Sentinel watched'","fails":["R3d-1 (F1): a judge's clean verdict"]},
);

// Step 1.5 (D2, LD513): a command the sandbox blocked is never a pass, on either route, and a refusal that ended its
// turn is named denied (test/sandbox-blocked.js, test/adapter-claude-code.js, test/conflicts.js).
MUTANTS.push(
  {"id":"SB-1 the event log forgets a blocked run","file":"src/capture/core.js","test":"test/sandbox-blocked.js","from":"    if (sandboxBlocks.length) run.sandbox_blocked = true;","to":"","fails":["1.5 capture"]},
  {"id":"SB-2 the failure route drops the block from its excerpt","file":"src/capture/core.js","test":"test/sandbox-blocked.js","from":"    if (sandboxBlocks.length && !full) full = ['<sandbox_violations>', ...sandboxBlocks, '</sandbox_violations>'].join('\\n');","to":"","fails":["1.5 capture"]},
  {"id":"SB-3 a block at the end of error is not read","file":"src/capture/agents.js","test":"test/sandbox-blocked.js","from":"    for (const text of [r.stderr, p && p.error]) {","to":"    for (const text of [r.stderr]) {","fails":["1.5 capture"]},
  {"id":"SB-4 a blocked event-log run is a pass again","file":"src/laws/evaluate.js","test":"test/sandbox-blocked.js","from":"      if (e.sandbox_blocked === true) blockedCommands.push({ command, exit_code: e.exit_code });\n      else if (open","to":"      if (open","fails":["1.5 green law (event log)","1.5 claims block"]},
  {"id":"SB-5 the finding no longer names the block","file":"src/laws/evaluate.js","test":"test/sandbox-blocked.js","from":"    ...(blocked.length ? { sandbox_blocked_commands:","to":"    ...(false ? { sandbox_blocked_commands:","fails":["1.5 green law (event log)","1.5 green law (marks)","1.5 claims block","1.5 the law gate"]},
  {"id":"SB-6 the claims block names every blocked run","file":"src/laws/evaluate.js","test":"test/sandbox-blocked.js","from":"        ...unprovenRuns(receipts, named),","to":"        ...unprovenRuns(receipts),","fails":["1.5 claims block"]},
  {"id":"SB-7 the counts list no blocked commands","file":"src/laws/evaluate.js","test":"test/sandbox-blocked.js","from":"      ...((receipts.blockedCommands || []).length ? { blocked_commands: receipts.blockedCommands.length } : {}),","to":"","fails":["1.5 green law (event log)"]},
  {"id":"SB-8 the gate prints no line for a blocked run","file":"src/laws/gate.js","test":"test/sandbox-blocked.js","from":"    if (ev.sandbox_blocked_commands && ev.sandbox_blocked_commands.length) {","to":"    if (false) {","fails":["1.5 green law (event log)"]},
  {"id":"SB-9 the gate forgets the block when it reads marks","file":"src/laws/gate.js","test":"test/sandbox-blocked.js","from":"        turnEvents = t.marks.map(require('../opon/gate/receipts').commandEventOf).filter(Boolean);","to":"        turnEvents = t.marks.map(require('../opon/gate/receipts').commandEventOf).filter(Boolean).map((e) => ({ ...e, sandbox_blocked: undefined }));","fails":["1.5 the law gate"]},
  {"id":"SB-10 a blocked mark is a pipe again","file":"src/opon/gate/receipts.js","test":"test/sandbox-blocked.js","from":"      } else if (d.exit_status === 'blocked') blockedCommands.push({ command, exit_code: Number.isInteger(d.exit_code) ? d.exit_code : null });\n","to":"      }\n","fails":["1.5 green law (marks)","1.5 the law gate"]},
  {"id":"SB-11 strict proof's events from marks forget the block","file":"src/opon/gate/receipts.js","test":"test/sandbox-blocked.js","from":"  if (d.exit_status === 'blocked') run.sandbox_blocked = true; // 1.5: never proof, whatever code it states\n","to":"","fails":["1.5 strict proof"]},
  {"id":"SB-12 the facts status reads a blocked run as its code","file":"src/laws/facts.js","test":"test/sandbox-blocked.js","from":"  if (e.sandbox_blocked === true) {\n    if (typeof e.exit_code","to":"  if (false) {\n    if (typeof e.exit_code","fails":["1.5 strict proof","1.5 provenance","1.5 the law gate"]},
  {"id":"SB-13 a blocked run that states a failing code is no failure","file":"src/laws/facts.js","test":"test/sandbox-blocked.js","from":"    if (typeof e.exit_code === 'number' && e.exit_code !== 0) return `fail, exit ${e.exit_code}, blocked by the sandbox`;","to":"","fails":["1.5 strict proof"]},
  {"id":"SB-14 strict provenance blames the agent for a blocked failure","file":"src/reconcile/provenance.js","test":"test/sandbox-blocked.js","from":"    if (proof.runs.length && proof.runs.every((r) => r.event && openHint(r.event))) {","to":"    if (false) {","fails":["1.5 provenance"]},
  {"id":"SB-15 a blocked run backs a green claim again","file":"src/reconcile/provenance.js","test":"test/sandbox-blocked.js","from":"  if (e.sandbox_blocked === true) return 'sandbox-blocked';\n","to":"","fails":["1.5 provenance"]},
  {"id":"SB-16 the trail from marks forgets the block","file":"src/trail/from-marks.js","test":"test/sandbox-blocked.js","from":"    if (d.exit_status === 'blocked') ev.sandbox_blocked = true; // 1.5 (D2b, LD513): as the event log's row says it","to":"","fails":["1.5 the two routes"]},
  {"id":"SB-17 the event log reads as marks with the block lost","file":"src/opon/intake/adapters/events-v0.js","test":"test/sandbox-blocked.js","from":"      if (e.sandbox_blocked === true) m.detail.exit_status = 'blocked'; // 1.5 (D2b, LD513): never a pass, whatever it exited","to":"","fails":["1.5 the two routes"]},
  {"id":"SB-18 the trail entry forgets the block","file":"src/trail/lineage.js","test":"test/sandbox-blocked.js","from":"    if (e.sandbox_blocked === true) trailEntry.sandbox_blocked = true;","to":"","fails":["1.5 the trail"]},
  {"id":"SB-19 the page shows a blocked run as plain","file":"src/render/html.js","test":"test/sandbox-blocked.js","from":"  if (t.sandbox_blocked) meta.push('blocked by the sandbox: no pass'); // 1.5 (D2b, LD513)","to":"","fails":["1.5 the trail"]},
  {"id":"SB-20 the intake reads a blocked run as its outcome","file":"src/opon/intake/adapters/claude-code.js","test":"test/adapter-claude-code.js","from":"    if (f.sandboxViolations(payload).length) detail.exit_status = 'blocked';","to":"","fails":["1.5 (D2b"]},
  {"id":"SB-21 a refused call is not named denied","file":"src/opon/settle/engine.js","test":"test/conflicts.js","from":" : covered ? 'gap' : t.denied ? 'denied' : null;","to":" : covered ? 'gap' : null;","fails":["1.5 (D2a, LD513)"]},
  {"id":"SB-22 every interrupt reads as a refusal","file":"src/opon/settle/engine.js","test":"test/conflicts.js","from":"i.reason === 'permission_denied';","to":"Boolean(i.reason);","fails":["1.5 (D2a, LD513)"]},
  {"id":"SB-23 a refusal wins over a gap that covers the call","file":"src/opon/settle/engine.js","test":"test/conflicts.js","from":" : covered ? 'gap' : t.denied ? 'denied' : null;","to":" : t.denied ? 'denied' : covered ? 'gap' : null;","fails":["1.5 (D2a): a call of a refused turn"]},
);

// Fable's check of 1.2.1 (2026-12-16): F1 and F3 to F7, the corrections to steps 1.1 to 1.3 and 1.7 (F2 is words only).
MUTANTS.push(
  {"id":"FB-F7-1 a spool note whose time cannot be read waits for ever again","file":"src/opon/intake/spool.js","test":"test/spool.js","from":"!(now - Date.parse(notes[notes.length - 1].at) <= holdMs)","to":"now - Date.parse(notes[notes.length - 1].at) > holdMs","fails":["F7"]},
  {"id":"FB-F4-1 the closeout rescans a refused folder that has a baseline again","file":"src/opon/intake/router.js","test":"test/watch-budget.js","from":"    if (s.baseMap && !s.refused) {","to":"    if (s.baseMap) {","fails":["F4 (Fable"]},
  {"id":"FB-F4-2 the closeout walks a refused folder off the thread again","file":"src/opon/intake/router.js","test":"test/watch-budget.js","from":"if (!s.baseMap || s.refused) return sweepClose(id, s, ctx, undefined);","to":"if (!s.baseMap) return sweepClose(id, s, ctx, undefined);","fails":["F4 (Fable"]},
  {"id":"FB-F5-1 a session joining a stopped watch keeps no gap to name","file":"src/opon/intake/router.js","test":"test/watch-budget.js","from":"      for (const g of was) joined.push({ ...g, root });","to":"","fails":["F5 (Fable"]},
  {"id":"FB-F5-2 the joined gap is never written","file":"src/opon/intake/router.js","test":"test/watch-budget.js","from":"    nameJoinedBlind(id, s); // F5","to":"    // F5","fails":["F5 (Fable"]},
  {"id":"FB-F5-3 the joined gap is written at every payload","file":"src/opon/intake/router.js","test":"test/watch-budget.js","from":"    const gaps = s.joinedBlind;\n    s.joinedBlind = null;","to":"    const gaps = s.joinedBlind;","fails":["F5 (Fable"]},
  {"id":"FB-F5-4 the Sentinel never says a watch has stopped","file":"src/opon/intake/sentinel.js","test":"test/watch-budget.js","from":"    return w && w.blind ? w.blindLost : null;","to":"    return null;","fails":["F5 (Fable"]},
  {"id":"FB-F1-1 status says an intake started here never gets the payloads, HTTP hooks or not","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"  const gets = http\n","to":"  const gets = false\n","fails":["#13: status, intake start"]},
  {"id":"FB-F1-2 status reads no HTTP hook of the intake","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"e.hooks.some((h) => h && h.type === 'http' && /^http","to":"e.hooks.some((h) => h && h.type === 'https' && /^http","fails":["#13: status, intake start"]},
  {"id":"FB-F1-3 the start notice says the other home never gets this session again","file":"src/capture/claude-code/intake-send.js","test":"test/intake-send.js","from":", but where Claude Code's HTTP hooks are installed it may take what they send (prompts, tool calls, turn ends: they go to one port, whatever the home), so this session's record would be split between two homes. Start","to":". Start","fails":["#13: with no intake"]},
  {"id":"FB-F6-1 a wildcard entry is not kept as unread","file":"src/capture/claude-code/settings-scopes.js","test":"test/settings-scopes.js","from":"(d.includes('*') || d.trim()","to":"(d.trim()","fails":["item 2: the sandbox is on"]},
  {"id":"FB-F6-2 a localhost entry is not kept as unread","file":"src/capture/claude-code/settings-scopes.js","test":"test/settings-scopes.js","from":".split(':')[0] === 'localhost') &&","to":".split(':')[0] === 'localhost.x') &&","fails":["item 2: the sandbox is on"]},
  {"id":"FB-F6-3 status says the sandbox drops the hooks as a fact again","file":"bin/orunmila.js","test":"test/install-events.js","from":"${unread.length ? 'may drop' : 'drops'}","to":"drops","fails":["item 2 (status)"]},
  {"id":"FB-F3-1 watch-fs no longer says it has no budget","file":"bin/orunmila.js","test":"test/watch-standalone.js","from":"Ctrl-C to stop.`);\n  console.log(STANDALONE_LIMIT);","to":"Ctrl-C to stop.`);","fails":["F3 (Fable's 1.2.1 check)"]},
  {"id":"FB-F3-2 watch no longer says it has no budget","file":"bin/orunmila.js","test":"test/watch-standalone.js","from":"  console.log(STANDALONE_LIMIT); // F3","to":"  // F3","fails":["F3 (Fable's 1.2.1 check)"]},
);

// The 1.2.1 grid sweep's fixes (LD536, 2026-12-16): X1 and X2 (code, each with its test beside its code), and the words
// GS121 holds (X3-X7, W1). GS121-5 (a user project named in shipped source) was watched red; a fault for it would
// put that name in this file, so none is planted.
MUTANTS.push(
  {"id":"GX-1 rows that never held a folder prove the watch again","file":"src/opon/watch/proof.js","test":"test/watch-proof.js","from":" : !heldAny ? 'held_nothing' : unproven.length","to":" : unproven.length","fails":["WB1 (1.2.1 sweep, G7)"]},
  {"id":"GX-2 trail --marks forgets the rows that held no folder","file":"src/trail/from-marks.js","test":"test/trail-marks.js","from":"blind.some((b) => b.from <= t && (b.to === null || b.to >= t)) || ","to":"","fails":["1.2.1 sweep (G3)"]},
  {"id":"GX-3 trail --marks forgets the gaps","file":"src/trail/from-marks.js","test":"test/trail-marks.js","from":" || gaps.some((g) => g.from <= t && g.to >= t)","to":"","fails":["1.2.1 sweep (G3)"]},
  {"id":"GX-4 trail --marks forgets the folders skipped by design","file":"src/trail/from-marks.js","test":"test/trail-marks.js","from":"if (isIgnored(rel, exclusions) && ","to":"if (false && isIgnored(rel, exclusions) && ","fails":["1.2.1 sweep (G3)"]},
  {"id":"GX-5 trail --marks calls a followed folder out of scope","file":"src/trail/from-marks.js","test":"test/trail-marks.js","from":" && !(root !== null && t !== null && inFollowed(root + '/' + fwd(rel), t))) return","to":") return","fails":["1.2.1 sweep (G3)"]},
  {"id":"GX-6 trail --marks reads no Sentinel state at all","file":"src/trail/from-marks.js","test":"test/trail-marks.js","from":"witnessesFor(turn.trail, sentinelAt, monoOf);","to":"witnessesFor(turn.trail);","fails":["1.2.1 sweep (G3)"]},
  {"id":"GW-1 the signal stop says no one asked again","file":"src/opon/intake/prior-end.js","test":"test/grid-sweep-121.js","from":", not by a stop with its token: \\`orunmila intake stop --force\\`","to":", which no one asked for: \\`orunmila intake stop --force\\`","fails":["GS121-1"]},
  {"id":"GW-2 R26 forgets the refused stop","file":"src/babalawo/rules/index.js","test":"test/grid-sweep-121.js","from":", or a stop without this run's token was refused and the intake ran on","to":"","fails":["GS121-2"]},
  {"id":"GW-3 status --help leaves out when it exits 1","file":"bin/orunmila.js","test":"test/grid-sweep-121.js","from":"Exits 1 when a hook here","to":"Exits 1 when a hook","fails":["GS121-3"]},
  {"id":"GW-4 the judge switch says a launch agent restarts an asked-for stop","file":"bin/orunmila.js","test":"test/grid-sweep-121.js","from":"orunmila intake start: a stop you ask for is not started again by itself)","to":"orunmila intake start; a launch agent starts it again by itself)","fails":["GS121-3"]},
  {"id":"GW-5 the Glossary drops the refused stop","file":"src/render/trail-visual.js","test":"test/grid-sweep-121.js","from":"['Refused stop',","to":"['Stop',","fails":["GS121-4"]},
  {"id":"GW-6 the route to a proven session forgets the project folder","file":"src/render/html.js","test":"test/grid-sweep-121.js","from":"then orunmila intake start) with the agent started in a project folder","to":"then orunmila intake start)","fails":["GS121-4"]},
  {"id":"GW-7 1.2.1's upgrade steps skip install again","file":"CHANGELOG.md","test":"test/grid-sweep-121.js","from":"run `orunmila install` again in each project","to":"restart the intake in each project","fails":["GS121-6"]},
  // The 1.2.1 final review (Fable, LD537): S1 in code, and the words GS121-7 holds.
  {"id":"GX-7 a watch down part way reads proven again","file":"src/opon/watch/proof.js","test":"test/watch-proof.js","from":" : dropped ? 'held_nothing' : unheld.length ? 'unheld' : null;","to":" : unheld.length ? 'unheld' : null;","fails":["S1 (1.2.1 final review)"]},
  {"id":"GW-8 the help names a forced stop as one no one asked for again","file":"bin/orunmila.js","test":"test/grid-sweep-121.js","from":"                                                  by a signal, not one with this run's token","to":"                                                  no one asked for","fails":["GS121-7"]},
  {"id":"GW-9 the spec names a signal stop as one no one asked for again","file":"spec/mark.schema.json","test":"test/grid-sweep-121.js","from":"by a signal, not by a stop with the run's stop token (`orunmila intake stop --force` sends SIGTERM), with `signal`;","to":"by a signal that no one asked for, with `signal`;","fails":["GS121-7"]},
  {"id":"GW-10 the flood gap promises a rescan with the live path off","file":"src/opon/intake/sentinel.js","test":"test/grid-sweep-121.js","from":" only when the live path is on (ORUNMILA_OPON_LIVE=1, or the judge on), and with it off nothing reads them again","to":"","fails":["GS121-7"]},
  {"id":"GW-11 a socket stop before 1.2.1 is said to carry a token","file":"src/opon/intake/prior-end.js","test":"test/grid-sweep-121.js","from":"; before 1.2.1 with no token)","to":")","fails":["GS121-7"]},
  // The blind Sentinel (LD539): BW1 in the walker, BW2 in both Sentinels, and S1b (the watch route's old rows).
  {"id":"BX-1 a folder that appeared is never walked again","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"        if (fresh) settleLater(abs, 1);","to":"","fails":["BW1-1 "]},
  {"id":"BX-2 a sweep watches nothing it finds","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      if (!heldNow(dir) && attach(dir)) {","to":"      if (false && attach(dir)) {","fails":["BW1-2 ","BW1-2b"]},
  {"id":"BX-3 a sweep names nothing","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"if (!closed && s.found.length && onUnwatched) onUnwatched(","to":"if (false && onUnwatched) onUnwatched(","fails":["BW1-2 ","BW2-1","BW2-2"]},
  {"id":"BX-4 the sweeps never run on their own","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"sweepTimer = setInterval(sweepSoon, sweepMs);","to":"sweepTimer = setInterval(() => {}, sweepMs);","fails":["BW1-2b","BW2-1","BW2-2"]},
  {"id":"BX-5 a folder a rescan finds is not walked","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"        if (attach(abs)) {\n          for (const f of walk(abs)) onPath(f);\n          settleLater(abs, 1);\n        }","to":"        attach(abs);","fails":["BW1-5"]},
  {"id":"BX-6 the intake's Sentinel does not sweep","file":"src/opon/intake/sentinel.js","test":"test/watch-blind.js","from":"      sweepMs: folderOnly ? 0 : sweepMs, // BW1","to":"      sweepMs: 0, // BW1","fails":["BW2-1"]},
  {"id":"BX-7 the intake's gap says the folders were held","file":"src/opon/intake/sentinel.js","test":"test/watch-blind.js","from":"the watch did not hold (${list}): a sweep found","to":"the watch held (${list}): a sweep found","fails":["BW2-1"]},
  {"id":"BX-8 watch-fs does not sweep by default","file":"src/capture/fs-sentinel/index.js","test":"test/watch-blind.js","from":"opts.sweepMs : SWEEP_MS;","to":"opts.sweepMs : 0;","fails":["BW2-3"]},
  {"id":"BX-9 the intake's Sentinel does not sweep by default","file":"src/opon/intake/sentinel.js","test":"test/watch-blind.js","from":"settleMs, sweepMs = SWEEP_MS, unreadMs,","to":"settleMs, sweepMs = 0, unreadMs,","fails":["BW2-3"]},
  {"id":"BX-10 a timed sweep runs in one slice, holding the process","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"        sweepSome(s, sweepSlice);","to":"        sweepSome(s, Infinity);","fails":["BW1-6"]},
  {"id":"GX-8 an old row that held nothing marks a later session down again","file":"src/opon/watch/proof.js","test":"test/watch-proof.js","from":"!pt.holds && meets(s, i)","to":"!pt.holds","fails":["S1b"]},
  // The 1.2.1 delta sweep and Fable's cold check of 86b6926 (LD542): C1-C4, the stalled slice, and R9's words for a Sentinel gap.
  {"id":"BX-11 a folder that cannot be watched is named at every sweep","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      if (!had.healed) return; // still failing: named already, or owed to the next sweep\n","to":"","fails":["BW1-7 "]},
  {"id":"BX-12 the sweep re-watches a held folder whose birth time reads differently","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      if (!heldNow(dir) && attach(dir)) {","to":"      if (attach(dir)) {","fails":["BW1-8 "]},
  {"id":"BX-13 a watch that fails while live stays counted as held","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      reportAttachError(absDir, err);\n      if (watchers.get(absDir) !== entry) return;","to":"      reportAttachError(absDir, err);\n      return;","fails":["BW1-9 "]},
  {"id":"BX-14 the first window opens after the first walk","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"    lastSweep = Date.now(); // BW1: the first sweep's window opens at the start, before the first walk (BW1d, C4)\n    const files = walk(root);","to":"    const files = walk(root);\n    lastSweep = Date.now();","fails":["BW1-10 "]},
  {"id":"BX-15 a timed sweep's next slice waits for another wake","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"          setImmediate(step); // BW1d","to":"          setImmediate(step).unref(); // BW1d","fails":["BW1-11 "]},
  {"id":"RX-1 a Sentinel gap reads as process lost events again","file":"src/babalawo/report/index.js","test":"test/watch-proof.js","from":"      if (d.root && d.lost) return `The Sentinel's record is missing ${unstop(d.lost)}`;\n","to":"","fails":["BW1d "]},
  // Fable's final review of 6f31007 (LD543): F2, F3, F4.
  {"id":"BX-16 a watch that succeeds keeps the error named for its folder","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"    healed(absDir); // BW1e (F3): watched now, so a later failure is named again (N2: at most once a sweep)\n","to":"","fails":["BW1-12 "]},
  {"id":"BX-17 a removed folder is still listed as one the watch cannot take","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"    for (const f of failed.values()) if (!f.healed && stillThere(f.dir)) out.push(f.error);","to":"    for (const f of failed.values()) if (!f.healed) out.push(f.error);","fails":["BW1-12 "]},
  {"id":"BX-18 a session that joins is not told of a folder the watch cannot take","file":"src/opon/intake/sentinel.js","test":"test/watch-blind.js","from":"    return w.walker.unwatchable().map((err) => ({ lost: attachLost(root, err), ...partOf(err) }));","to":"    return [];","fails":["BW1-13 "]},
  {"id":"BX-19 the router tells a joining session nothing","file":"src/opon/intake/router.js","test":"test/watch-blind.js","from":"      for (const g of was) joined.push({ ...g, root });","to":"","fails":["BW1-13 "]},
  {"id":"RX-2 a Sentinel's gap reads 'the Sentinel had nothing to see' again","file":"src/babalawo/report/index.js","test":"test/watch-proof.js","from":"${witnessWords(v.witness_status, bySeq, sentinelGap(v, o, bySeq))}","to":"${witnessWords(v.witness_status, bySeq)}","fails":["BW1e "]},
  // Fable's cold check of 52aca0a and aca3491 (LD545): N1 (the restart), N2 (a flapping folder), N3 (the joiner's list).
  {"id":"BX-20 a held session's watch begins before resume, so the intake cannot start again","file":"src/opon/intake/router.js","test":"test/watch-blind.js","from":"    const out = engine.resume(entries, { also: opts.also });\n    for (const e of entries) watchFor(states.get(e.id)); // N1: after the engine holds them\n","to":"    for (const e of entries) watchFor(states.get(e.id)); // N1: after the engine holds them\n    const out = engine.resume(entries, { also: opts.also });\n","fails":["BW3-1 ","BW3-2 "]},
  {"id":"BX-21 a folder that fails again before a sweep is named at once","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      if (had.named === sweeps) {\n        had.owed = true; // N2: failed again before a sweep began: the next one names it\n        had.err = err;\n        had.at = Date.now();\n        return;\n      }\n","to":"","fails":["BW1-14 "]},
  {"id":"BX-22 a failure held back is never named","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      if (!f.owed) continue;","to":"      continue;","fails":["BW1-14 "]},
  {"id":"BX-23 a folder that cannot be entered drops off the joiner's list","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      return !saysGone(err);","to":"      return false;","fails":["BW1-16 "]},
  {"id":"BX-24 a file in a failed folder's place is still listed","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      return fs.statSync(dir).isDirectory();","to":"      return Boolean(fs.statSync(dir));","fails":["BW1-16 "]},
  {"id":"BX-25 a folder that cannot be read is named at every walk and never listed","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"        failOnce(dir, err, 'read'); // N3b: named once, and listed for a listener that comes later","to":"        onError(new Error(`fs-sentinel: cannot read ${dir}: ${err && err.message}`));","fails":["BW1-15 "]},
  {"id":"BX-26 a folder the sweep reads is still listed as one that cannot be read","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      healed(dir, 'read'); // N3b: readable now, so a joiner is not told it cannot be read\n","to":"","fails":["BW1-15 "]},
  // W122's own check, before its commit (LD545): a refusal held back for a sweep that never comes.
  {"id":"BX-27 a refusal held back is never named when the watch closes before a sweep","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"    nameOwed(); // N2 (W122's own check): one held back for a sweep that will not come\n","to":"","fails":["BW1-17 "]},
  {"id":"BX-28 the intake's flush leaves a refusal held back to the close, when the session no longer listens","file":"src/opon/intake/sentinel.js","test":"test/watch-blind.js","from":"      if (!w.blind) w.walker.nameOwed();","to":"      if (false) w.walker.nameOwed();","fails":["BW1-17 "]},
  {"id":"BX-29 a refusal held back is named at every sweep and close, not once","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      f.owed = false;\n      f.named = sweeps;","to":"      f.named = sweeps;","fails":["BW1-14 ","BW1-17 "]},
);

// 1.3.0 (Fable's F3, F4, F5): a refusal that is over, a held folder that cannot be read, and the lines F4 found untested.
MUTANTS.push(
  {"id":"BX-30 a refusal that is over is named as if it still were","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      f.error = f.healed || !stillThere(f.dir) ? reportPast(f) : errorOf(","to":"      f.error = errorOf(","fails":["BX-30","BX-35"]},
  {"id":"BX-30b a refusal of a folder gone since is named as if it still were","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      f.error = f.healed || !stillThere(f.dir) ? reportPast(f)","to":"      f.error = f.healed ? reportPast(f)","fails":["BX-30"]},
  {"id":"BX-30c every refusal held back is said as past","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      f.error = f.healed || !stillThere(f.dir) ? reportPast(f) : errorOf(f.kind, f.dir, f.err);","to":"      f.error = reportPast(f);","fails":["BX-30"]},
  {"id":"BX-31 a held folder the sweep cannot read is not named","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"        if (!saysGone(err)) failOnce(dir, err, 'read'); // F5","to":"        // F5","fails":["BX-31"]},
  {"id":"BX-32 a folder a walk reads again stays listed","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      healed(dir, 'read');\n      for (const ent of entries) {","to":"      for (const ent of entries) {","fails":["BX-32"]},
  {"id":"BX-33 a timed sweep names nothing held back","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      sweepBegin();\n      sweeping = {","to":"      sweeping = {","fails":["BX-33"]},
  {"id":"BX-33b a refusal after a sweep is held back too","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      if (had.named === sweeps) {","to":"      if (true) {","fails":["BX-33"]},
  {"id":"BX-34 a folder named again keeps its old place in the list","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"    failed.delete(key); // set again, so the list keeps the order of naming\n","to":"","fails":["BX-34"]},
  {"id":"BX-35 the intake's gap says a refusal that is over still loses changes","file":"src/opon/intake/sentinel.js","test":"test/watch-blind.js","from":"${err.past ? 'were not recorded live then' : 'are not recorded live'}","to":"are not recorded live","fails":["BX-35"]},
);

// 1.3.0, UH: a folder the watch did not hold is time not watched.
MUTANTS.push(
  {"id":"UH-1 the proof passes over what the watch did not hold","file":"src/opon/watch/proof.js","test":"test/unheld.js","from":": unheld.length ? 'unheld' : null;","to":": null;","fails":["UH1:","UH7","UH8"]},
  {"id":"UH-2 a folder of another watch counts against the project","file":"src/opon/watch/proof.js","test":"test/unheld.js","from":"unheldOf(marks).filter((u) => posix(u.root) === posix(project.root) &&","to":"unheldOf(marks).filter((u) =>","fails":["UH2"]},
  {"id":"UH-3 a time the session never met counts on the hooks' route","file":"src/opon/watch/proof.js","test":"test/unheld.js","from":"(!span || (u.from <= span.to && (u.to === null || u.to >= span.from)))","to":"true","fails":["UH8"]},
  {"id":"UH-4 a worktree's folder not held reads as watched","file":"src/opon/watch/proof.js","test":"test/unheld.js","from":"    return !missed(f, t) && roots.some(","to":"    return roots.some(","fails":["UH3"]},
  {"id":"UH-5 a folder whose name begins alike is taken for one in it","file":"src/opon/watch/proof.js","test":"test/unheld.js","from":"  const under = (f, dir) => f === dir || f.startsWith(dir.endsWith('/') ? dir : dir + '/');","to":"  const under = (f, dir) => f.startsWith(dir);","fails":["UH3"]},
  {"id":"UH-6 the folders past the ten named are forgotten","file":"src/opon/watch/proof.js","test":"test/unheld.js","from":"|| (u.all && under(f, u.at))","to":"","fails":["UH3"]},
  {"id":"UH-7 a folder the user may not look into counts","file":"src/capture/fs-sentinel/walker.js","test":"test/unheld.js","from":"    if (code !== 'EACCES' && code !== 'EPERM' && !saysGone(err)) e.unheld","to":"    if (!saysGone(err)) e.unheld","fails":["UH5"]},
  {"id":"UH-8 a folder that is gone counts","file":"src/capture/fs-sentinel/walker.js","test":"test/unheld.js","from":"&& !saysGone(err)) e.unheld","to":") e.unheld","fails":["UH5"]},
  {"id":"UH-9 a refusal that is over has no time","file":"src/capture/fs-sentinel/walker.js","test":"test/unheld.js","from":"    unheld(e, f.dir, f.err, f.at, Date.now());\n","to":"","fails":["UH6"]},
  {"id":"UH-10 the intake's gap for a sweep has no folders","file":"src/opon/intake/sentinel.js","test":"test/unheld.js","from":", null, { unheld: unheldDetail(rels, since, at) });","to":");","fails":["UH4"]},
  {"id":"UH-11 the intake's gap for a refused watch has no folders","file":"src/opon/intake/sentinel.js","test":"test/unheld.js","from":"gap(root, attachLost(root, err), null, partOf(err))","to":"gap(root, attachLost(root, err))","fails":["UH4"]},
  {"id":"UH-12 a session that joins is told in words alone","file":"src/opon/intake/sentinel.js","test":"test/unheld.js","from":"({ lost: attachLost(root, err), ...partOf(err) })","to":"({ lost: attachLost(root, err) })","fails":["UH4"]},
  {"id":"UH-13 watch-fs writes its rows before the started one","file":"src/capture/fs-sentinel/index.js","test":"test/unheld.js","from":"    if (early) early.push([folders, since, until]);\n    else put(","to":"    put(","fails":["UH7"]},
  {"id":"UH-14 watch-fs forgets a folder a sweep found","file":"src/capture/fs-sentinel/index.js","test":"test/unheld.js","from":"      notHeld(rels, since, at); // UH\n","to":"","fails":["UH7"]},
  {"id":"UH-15 a run's end does not end what it did not hold","file":"src/opon/watch/from-events.js","test":"test/unheld.js","from":"      if (e.says !== 'tick' && open.has(e.root)) {","to":"      if (false) {","fails":["UH8"]},
  {"id":"UH-16 a prune opens the watch with the wrong row","file":"src/store/eventlog.js","test":"test/unheld.js","from":" && e.says !== 'unheld' && (!opener","to":" && (!opener","fails":["UH9"]},
  {"id":"UH-17 a prune drops a folder still not held","file":"src/store/eventlog.js","test":"test/unheld.js","from":"new Set([...opener.values(), ...[...unheld.values()].flat()])","to":"new Set(opener.values())","fails":["UH9"]},
  {"id":"UH-18 an edit there reads as one the Sentinel saw nothing of","file":"src/opon/settle/engine.js","test":"test/unheld.js","from":"    if (u) unheld.push(u);\n","to":"","fails":["UH10"]},
  {"id":"UH-19 the trail reads it so","file":"src/trail/from-marks.js","test":"test/unheld.js","from":"      if (u) unheld.push(u);\n","to":"","fails":["UH10"]},
  {"id":"UH-20 its end is not read","file":"src/opon/watch/unheld.js","test":"test/unheld.js","from":"to: u.untilMs === null ? null : mono(u.untilMs)","to":"to: null","fails":["UH10"]},
);

// 1.3.0: TC, the test command changed; DC, code nothing uses.
MUTANTS.push(
  {"id":"TCH-1 a changed test command is no weakening","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":"    return scripts.length ? {","to":"    return false ? {","fails":["TC1: ","TC2: "]},
  {"id":"TCH-2 the diffs of a package.json are not read","file":"src/opon/ledger/beside.js","test":"test/weakened.js","from":"|| isScriptsFile(t.path)","to":"","fails":["TC1: ","TC2: "]},
  {"id":"TCH-3 every script counts","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":"RUNS_TESTS.test(name) || ran.has(name) ?","to":"true ?","fails":["TC3: ","TC6: "]},
  {"id":"TCH-4 a first test command counts","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":"x.before !== null && x.before !== x.after","to":"x.before !== x.after","fails":["TC3: "]},
  {"id":"TCH-5 one put back as it was counts","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":"x.before !== null && x.before !== x.after","to":"x.before !== null","fails":["TC3: ","TC4: "]},
  {"id":"TCH-6 a later edit is not read","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":"      if (seen.has(name)) seen.get(name).after = after;","to":"      if (seen.has(name)) void 0;","fails":["TC4: "]},
  {"id":"TCH-7 one change with two diffs is counted twice","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":".filter((c, i, all) => !i || JSON.stringify(c) !== JSON.stringify(all[i - 1]))","to":"","fails":["TC5: "]},
  {"id":"TCH-8 what the test command runs is not read","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":" || ran.has(name) ?","to":" ?","fails":["TC6: "]},
  {"id":"TCH-9 another package's script is taken for one the test command runs","file":"src/babalawo/weakened.js","test":"test/weakened.js","from":"o.target.path === 'package.json' ? runByTests(header) : new Set()","to":"runByTests(header)","fails":["TC6: "]},
  {"id":"TCH-10 the report says no command","file":"src/babalawo/report/index.js","test":"test/weakened.js","from":"  for (const s of w.scripts) did.push(","to":"  for (const s of []) did.push(","fails":["TC1: ","TC2: "]},
  {"id":"DC-1 a thing nothing uses is offered","file":"src/reconcile/task-extractor.js","test":"test/dead-code.js","from":"module.exports = { extractSubtasks, extractTargets,","to":"const nothingUsesThis = () => 1;\nmodule.exports = { nothingUsesThis, extractSubtasks, extractTargets,","fails":["DC2: "]},
  {"id":"C3A3-1 a late outcome is set against the file's last record alone","file":"src/opon/settle/engine.js","test":"test/conflicts.js","from":"(m.cause_hint && sealedBy.has(key) && sealedBy.get(key).get(m.cause_hint)) || sealedLast.get(key)","to":"sealedLast.get(key)","fails":["C3a3"]},
  {"id":"IFL-1 a payload the router failed on is in the error log alone","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"in intake/errors.jsonl`, sid);","to":"in intake/errors.jsonl`, 'none');","fails":["IF1: "]},
  {"id":"IFL-2 a payload the router failed on is named in every session","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"in intake/errors.jsonl`, sid);","to":"in intake/errors.jsonl`);","fails":["IF1: "]},
  {"id":"IFL-3 a payload too large by the socket is in the error log alone","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"        tooLong();\n        buf = Buffer.alloc(0);","to":"        buf = Buffer.alloc(0);","fails":["IF2: "]},
  {"id":"IFL-4 a payload too large by HTTP is in the error log alone","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"        tooLong();\n        answer(413);","to":"        answer(413);","fails":["IF2: "]},
  {"id":"IFL-5 a failed lookup is not said","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"return { pid: null, why: 'failed' };","to":"return { pid: null, why: null };","fails":["IF3: a sender lookup that throws","IF3: a sender lookup that is rejected"]},
  {"id":"IFL-6 an error log that cannot be written ends the intake","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"    } catch {\n      /* nowhere left to write it: the sessions held are still recorded */\n    }","to":"    } finally {\n      void 0;\n    }","fails":["IF4: "]},
  {"id":"IFL-7 a start that failed keeps the lock","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"      removeToken(); // D12 (c): a start that failed leaves no token behind\n      releaseLock();","to":"      removeToken(); // D12 (c): a start that failed leaves no token behind","fails":["IF7: "]},
  {"id":"IFL-8 a key of another length is taken","file":"src/opon/intake/server.js","test":"test/intake-failures.js","from":"if (key.length !== KEY_BYTES) throw","to":"if (key.length > KEY_BYTES) throw","fails":["IF10: "]},
);

// 1.2.2 step 1.10, N5 (Fable's cold check of round 3, LD545): R9's two sentences, words only.
MUTANTS.push(
  {"id":"RX-3 a Sentinel gap's words keep their own full stop, so the line has two","file":"src/babalawo/report/index.js","test":"test/watch-proof.js","from":"return `The Sentinel's record is missing ${unstop(d.lost)}`;","to":"return `The Sentinel's record is missing ${d.lost}`;","fails":["N5a "]},
  {"id":"RX-4 another source's lost words keep their own full stop, so the line has two","file":"src/babalawo/report/index.js","test":"test/watch-proof.js","from":"lost events${d.lost ? `: ${unstop(d.lost)}` : ''}","to":"lost events${d.lost ? `: ${d.lost}` : ''}","fails":["N5a "]},
  {"id":"RX-5 the unstop helper strips nothing","file":"src/babalawo/report/index.js","test":"test/watch-proof.js","from":"const unstop = (s) => String(s).replace(/\\.\\s*$/, '');","to":"const unstop = (s) => String(s);","fails":["N5a "]},
  {"id":"RX-6 the intake's downtime reads 'the Sentinel had nothing to see' again","file":"src/babalawo/report/index.js","test":"test/watch-proof.js","from":"  if (d.since && d.until) return 'intake_down';\n","to":"  if (d.since && d.until) return false;\n","fails":["N5b "]},
  {"id":"RX-7 the intake's downtime reads as the Sentinel's own gap","file":"src/babalawo/report/index.js","test":"test/watch-proof.js","from":"    ownGap === 'intake_down'\n","to":"    ownGap === 'never'\n","fails":["N5b "]},
);

// 1.2.2 step 1.9 (#38, from Christian Lamas's report of a real Antigravity session on Windows 11): the bracket-aware
// ask splitter, and the Antigravity PostToolUse `result` and `toolCall.id` read as its docs give them.
MUTANTS.push(
  {"id":"C38-1 the ask splits inside brackets again","file":"src/reconcile/task-extractor.js","test":"test/unit.js","from":"    if (depth[m.index] > 0) continue;\n","to":"","fails":["1.9 (#38, from Christian Lamas's report): the ask is split only outside brackets"]},
  {"id":"C38-2 an Antigravity result's code is read from any line","file":"src/capture/agents.js","test":"test/agents.js","from":"/^Command exited with code (","to":"/Command exited with code (","fails":["1.9 (#38, from Christian Lamas's report): an Antigravity command"]},
  {"id":"C38-3 an Antigravity call's id is not read","file":"src/capture/agents.js","test":"test/agents.js","from":"callId: (p) => (p.toolCall && typeof p.toolCall.id === 'string' && p.toolCall.id) || defaultFields.callId(p),","to":"callId: (p) => defaultFields.callId(p),","fails":["1.9 (#38, from Christian Lamas's report): an Antigravity command"]},
  {"id":"C38-4 an Antigravity result's text is not read as a command's output","file":"src/capture/agents.js","test":"test/agents.js","from":"stdout: (r) => (typeof r === 'string' ? antigravityResult(r).output : defaultFields.stdout(r)),","to":"stdout: (r) => defaultFields.stdout(r),","fails":["1.9 (#38, from Christian Lamas's report): an Antigravity command"]},
);

// The 1.2.2 grid sweep's fixes (LD548, 2026-12-16): GY puts each code fix back, GZ each word fix; GZ-1 to GZ-3 were
// fixed before test/grid-sweep-122.js held them, so these are where that file is watched failing.
MUTANTS.push(
  {"id":"GY-1 a turn no law judged keeps no skip in the gate's record","file":"src/laws/gate.js","test":"test/laws.js","from":"    writeState(sessionId, turnId, Object.assign({}, readState(sessionId, turnId), { skipped_no_law: true }));\n","to":"","fails":["laws --check counts a turn no law judged as skipped"]},
  {"id":"GY-2 laws --check counts neither new skip","file":"src/laws/gate.js","test":"test/laws.js","from":"|| s.skipped_no_law || s.skipped_gate_failed) {","to":") {","fails":["laws --check counts a turn no law judged as skipped","laws --check counts a turn the gate failed on as skipped"]},
  {"id":"GY-3 a turn the gate failed on keeps no skip","file":"src/laws/gate.js","test":"test/laws.js","from":"    if (sessionId && turn) writeState(sessionId, turn, Object.assign({}, readState(sessionId, turn), { skipped_gate_failed: true }));\n","to":"","fails":["laws --check counts a turn the gate failed on as skipped"]},
  {"id":"GY-4 a turn no law judged is counted as one the gate failed on","file":"src/laws/gate.js","test":"test/laws.js","from":"      else if (s.skipped_no_law) counts.skipped_no_law = (counts.skipped_no_law || 0) + 1;\n","to":"","fails":["laws --check counts a turn no law judged as skipped"]},
  {"id":"GY-5 laws --check does not say why a turn with no law was skipped","file":"bin/orunmila.js","test":"test/laws.js","from":"      (live.skipped_no_law ? `, ${live.skipped_no_law} with no law active` : '') +\n","to":"","fails":["laws --check counts a turn no law judged as skipped"]},
  {"id":"GY-6 a law gate that skipped every turn reads N turns checked again","file":"src/babalawo/report/index.js","test":"test/report.js","from":"      : lg.skipped === lg.checked\n","to":"      : false\n","fails":["G8 (1.2.2 grid sweep): a law gate that skipped every turn"]},
  {"id":"GY-7 a turn not read beside a verified claim reads Clean again","file":"src/render/html.js","test":"test/unit.js","from":"    : unread > 0\n","to":"    : totalClaims === 0 && unread > 0\n","fails":["G5 (1.2.2 grid sweep): a turn whose claims were not read"]},
  {"id":"GY-8 the page counts a turn not read as checked","file":"src/render/html.js","test":"test/unit.js","from":"  const read = turnCount - unread;","to":"  const read = turnCount;","fails":["G5 (1.2.2 grid sweep): a turn whose claims were not read"]},
  {"id":"GY-9 the tabs count a turn not read as checked","file":"src/render/trail-visual.js","test":"test/unit.js","from":"    checkedTurns: (reports || []).filter((r) => !r.claims_not_read).length,","to":"    checkedTurns: (reports || []).length,","fails":["G5 (1.2.2 grid sweep): a turn whose claims were not read"]},
  {"id":"GY-10 the glossary drops Claims not read","file":"src/render/trail-visual.js","test":"test/unit.js","from":"      ['Claims not read', ","to":"      ['Claims unread', ","fails":["G5 (1.2.2 grid sweep): a turn whose claims were not read"]},
  {"id":"GY-11 one write both witnesses recorded gives two edges again","file":"src/trail/lineage.js","test":"test/lags-1-10.js","from":"        if (edgeSeen.has(edgeKey)) continue;\n","to":"","fails":["LG6c","LG6d (1.2.2 final review, B-1)"]},
  {"id":"GY-25 (B-1) each new edge is checked against every edge made so far again","file":"src/trail/lineage.js","test":"test/lags-1-10.js","from":"        if (edgeSeen.has(edgeKey)) continue;\n","to":"        if (edges.some((x) => x.from === src.key && x.to === key && x.from_hash === (src.hash || null) && x.kind === `${src.type}->${e.type}`)) continue;\n","fails":["LG6d (1.2.2 final review, B-1)"]},
  {"id":"GY-12 a file whose text would not change is headed Changed","file":"src/runtime/dry-run.js","test":"test/install-dry-run.js","from":"f.before === f.after ? 'Unchanged' : 'Changed'","to":"'Changed'","fails":["1.8 words"]},
  {"id":"GY-13 a new file with no hook says other lines change","file":"src/runtime/dry-run.js","test":"test/install-dry-run.js","from":"f.before === null ? '  (a new file with no hook in it)' : ","to":"","fails":["1.8 words"]},
  {"id":"GY-14 the dry run says it copied","file":"src/runtime/dry-run.js","test":"test/install-dry-run.js","from":"lines.push(`Would copy: ","to":"lines.push(`Copied: ","fails":["1.8 words"]},
  {"id":"GY-15 the lines after a message's first lose their mark","file":"src/runtime/dry-run.js","test":"test/install-dry-run.js","from":"for (const s of p.said) for (const l of String(s.line).split('\\n')) lines.push(`  ${s.to === 'err' ? '! ' : '| '}${l}`);","to":"for (const s of p.said) lines.push(`  ${s.to === 'err' ? '! ' : '| '}${s.line}`);","fails":["1.8 words"]},
  {"id":"GY-16 the dashboard leaves the intake's logs out in silence","file":"bin/dashboard.js","test":"test/dashboard.js","from":"  const unlisted = unlistedSessionLogs(sessions);","to":"  const unlisted = 0;","fails":["G4 (1.2.2 grid sweep)"]},
  {"id":"GY-17 the dashboard opens hex ids only","file":"bin/dashboard.js","test":"test/dashboard.js","from":"req.url.match(/^\\/session\\/([^/?#]+)(?:\\?(.*))?$/)","to":"req.url.match(/^\\/session\\/([a-f0-9-]+)(?:\\?(.*))?$/)","fails":["G4 (1.2.2 grid sweep)"]},
  {"id":"GY-18 trail --json counts the Sentinel's writes from the event log beside the intake's watch rows","file":"bin/orunmila.js","test":"test/trail-json.js","from":"withWatch(writesFromWatchRecord(sessionId, rawTrail, (s) => process.stderr.write(s + '\\n')), ","to":"withWatch(rawTrail, ","fails":["G5 (1.2.2 grid sweep): trail --json reads"]},
  {"id":"GY-19 status says nothing of the judge where the intake's hooks alone record","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"(ls.stainMap.length || ls.gate.length || intakeRoute)) recording.add(ls);","to":"(ls.stainMap.length || ls.gate.length)) recording.add(ls);","fails":["1.4g (1.2.2 grid sweep)"]},
  {"id":"GY-20 status never names the intake route","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"    if (intakeRoute) console.log(","to":"    if (false) console.log(","fails":["1.4g (1.2.2 grid sweep)"]},
  {"id":"GY-21 the intake's HTTP hooks are not read as its hooks","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"  if (intakeHttpPorts(ls.configPath).length) return true;\n","to":"","fails":["1.4g (1.2.2 grid sweep)"]},
  {"id":"GY-22 rescore names ~/.orunmila whatever the home","file":"bin/orunmila.js","test":"test/lags-1-10.js","from":"Originals archived to: ${path.join(eventlog.dataDir(), 'archive', result.archive)}${path.sep}","to":"Originals archived to: ~/.orunmila/archive/${result.archive}/","fails":["LG9b"]},
  {"id":"GY-23 archives names ~/.orunmila whatever the home","file":"bin/orunmila.js","test":"test/lags-1-10.js","from":"Archived rescore snapshots (${path.join(eventlog.dataDir(), 'archive')}${path.sep}):","to":"Archived rescore snapshots (~/.orunmila/archive/):","fails":["LG9b"]},
  {"id":"GZ-1 install --intake says every record will be Incomplete, judge or not","file":"bin/orunmila.js","test":"test/grid-sweep-122.js","from":", and the judge on, every session\\'s record will be Incomplete","to":", every session\\'s record will be Incomplete","fails":["GS122-1"]},
  {"id":"GZ-2 the intake's hook says the session is not recorded at all","file":"src/capture/claude-code/intake-send.js","test":"test/grid-sweep-122.js","from":"is not running, so the intake is not recording this session.","to":"is not running, so this session is not being recorded.","fails":["GS122-1"]},
  {"id":"GZ-3 Antigravity's words say no real session again","file":"src/capture/support.js","test":"test/grid-sweep-122.js","from":"  antigravity: { status: 'experimental', words: ANTIGRAVITY },","to":"  antigravity: { status: 'experimental', words: SIMULATED },","fails":["GS122-1"]},
  {"id":"GZ-4 the help says the dashboard shows the sessions recorded here","file":"bin/orunmila.js","test":"test/grid-sweep-122.js","from":"a page of the sessions in the event log whose turn reports hold a","to":"a page of the sessions recorded here, and a","fails":["GS122-2"]},
  {"id":"GZ-5 the help gives the watch as the only cause of Unproven","file":"bin/orunmila.js","test":"test/grid-sweep-122.js","from":"Sentinel watching, when the agent worked in a folder no watch covered,\n                                                  or when the judge had no record of the session to judge), the share","to":"Sentinel watching), the share","fails":["GS122-2"]},
  {"id":"GZ-6 START shows skip rate 0% with no turn checked","file":"docs/START.md","test":"test/grid-sweep-122.js","from":"Law gate: no turn was checked, so no law judged this session.","to":"Law gate: 0 turns checked, 0 skipped, 0 blocked; skip rate 0%.","fails":["GS122-3"]},
  {"id":"GZ-7 the notes say --dry-run never writes","file":"CHANGELOG.md","test":"test/grid-sweep-122.js","from":"A program\n  install starts is not held back","to":"Nothing it starts\n  writes","fails":["GS122-4"]},
  {"id":"GZ-8 0.2.2's plan reads as still to come","file":"CHANGELOG.md","test":"test/grid-sweep-122.js","from":"(Note added in 1.2.2: 1.0.0 did not separate them, and no\nrelease has since; SECURITY.md says what guards the log today.) ","to":"","fails":["GS122-4"]},
  {"id":"GY-24 a stripped fixture drops sandbox_blocked, so its blocked run translates as a pass","file":"src/opon/fixtures/strip.js","test":"test/strip.js","from":"'at_turn', 'sandbox_blocked', 'text_unread',","to":"'at_turn', 'text_unread',","fails":["S11 (1.2.2 grid sweep)"]},
  {"id":"GZ-9 the notes leave out the --flag=value refusal","file":"CHANGELOG.md","test":"test/grid-sweep-122.js","from":"(`--agent=codex`), which 1.2.1","to":"(`--agent=codex`), which","fails":["GS122-4"]},
);

// 1.2.2's final review (Fable, 2026-12-17; LD550): each fix of its blocker and should-fixes put back.
MUTANTS.push(
  {"id":"GY-26 (S-1) status says the intake records here where Claude Code runs none of the hooks","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"intakeHooksHere(ls) && !hooksOff && !intakeDropped;","to":"intakeHooksHere(ls) && !intakeDropped;","fails":["1.4g (1.2.2 final review, S-1): where a red line"]},
  {"id":"GY-27 (S-1) status says the intake records here where its HTTP hooks are dropped","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"&& !hooksOff && !intakeDropped;","to":"&& !hooksOff;","fails":["1.4g (1.2.2 final review, S-1): where a red line"]},
  {"id":"GY-28 (S-1) a lens whose hooks are off counts as recording","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"    if (!hooksOff && (ls.stainMap.length","to":"    if ((ls.stainMap.length","fails":["1.4g (1.2.2 final review, S-1): where Codex's"]},
  {"id":"GY-29 (N-2) the intake's command sender is not read as its hooks","file":"bin/orunmila.js","test":"test/status-hooks.js","from":"        return at >= 0 && path.basename(words[at]) === 'intake-send.js';","to":"        return false;","fails":["1.4g (1.2.2 final review, S-1): where a red line"]},
  {"id":"GY-30 (S-3) a gate that skipped every turn says it checked them","file":"src/babalawo/report/index.js","test":"test/report.js","from":"  const skipWords = law_gate.skipped === law_gate.checked\n","to":"  const skipWords = false\n","fails":["line 686","G8 (1.2.2 grid sweep)"]},
  {"id":"GY-31 (S-7) a broken session log behind sentinel_writes is not named","file":"bin/orunmila.js","test":"test/trail-json.js","from":"  if (integrity) {\n    process.exitCode = 1;\n","to":"  if (false) {\n    process.exitCode = 1;\n","fails":["G5 (1.2.2 final review, S-7)"]},
  {"id":"GY-32 (S-7) trail --json under --archive reads another record","file":"bin/orunmila.js","test":"test/trail-json.js","from":"(flag('archive', null) && !args.includes('--json'))","to":"flag('archive', null)","fails":["G5 (1.2.2 final review, S-7)"]},
  {"id":"GY-33 (S-7) trail --json does not say --archive changes nothing","file":"bin/orunmila.js","test":"test/trail-json.js","from":"    if (flag('archive', null)) process.stderr.write('--archive reads","to":"    if (false) process.stderr.write('--archive reads","fails":["G5 (1.2.2 final review, S-7)"]},
  {"id":"GY-34 (S-6) the files list ranks the turns not read as checked","file":"src/render/html.js","test":"test/unit.js","from":"  if (!read) return '<p class=\"dim\">Not checked: no turn of this session had its claims read","to":"  if (false) return '<p class=\"dim\">Not checked: no turn of this session had its claims read","fails":["G5 (1.2.2 final review, S-6)"]},
  {"id":"GY-35 (S-6) the page counts any report as a read turn for the files list","file":"src/render/html.js","test":"test/unit.js","from":"reports.some((r) => !r.claims_not_read))}","to":"reports.length > 0)}","fails":["G5 (1.2.2 final review, S-6)"]},
  {"id":"GY-36 (S-6) the found card draws its chart with no turn checked","file":"src/render/trail-visual.js","test":"test/unit.js","from":"      + (DATA.checkedTurns\n","to":"      + (DATA.checked\n","fails":["G5 (1.2.2 final review, S-6)"]},
  {"id":"GY-37 (S-6) stats does not name an agent's turns not read","file":"src/stats/index.js","test":"test/unit.js","from":"    if (report.claims_not_read) bucket.unreadTurns++;","to":"","fails":["G5 (1.2.2 final review, S-6)"]},
  {"id":"GY-38 (S-6) stats does not count the turns not read","file":"src/stats/index.js","test":"test/unit.js","from":"    totalUnread: reports.filter((r) => r.claims_not_read).length,","to":"    totalUnread: 0,","fails":["G5 (1.2.2 final review, S-6)"]},
  // N-12 (1.2.2's final review: no full gate on 2a1d562): G5 gave the header's lede the words NC-23 named the pill by, so
  // NC-23 broke the lede, which 1.4d does not read, and lived; NC-23 is back on the pill, and this one breaks the lede.
  {"id":"GY-39 the lede says No checkable claims for claims not read","file":"src/render/html.js","test":"test/unit.js","from":": totalClaims === 0 && unread > 0 ? 'claims not read'","to":": totalClaims === 0 && unread > 99 ? 'claims not read'","fails":["G5 (1.2.2 grid sweep): a turn whose claims were not read"]},
  {"id":"GY-40 (N-8) a dry run opens a file for writing by the callback fs.open","file":"src/runtime/dry-run.js","test":"test/install-dry-run.js","from":", 'openSync', 'open'];","to":", 'openSync'];","fails":["DR6: a write the dry run does not plan for"]},
  {"id":"GY-41 (N-3) the dashboard serves an id unsafe as a name","file":"bin/dashboard.js","test":"test/dashboard.js","from":"      res.writeHead(404);\n      return res.end('No such session');","to":"      sessionId = null;","fails":["G4 (1.2.2 grid sweep)"]},
);

// Protocol 1.3.0, step 2.1 (where the agent worked; LD551): each piece of the slice put back, a WI test fails.
MUTANTS.push(
  {"id":"WI-1 cmd's cd /d is read as a cd to /d","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"  if (verb === 'cd' && (w[1] || '').toLowerCase() === '/d') return w[2] || null; // cmd's cd /d\n","to":"","fails":["WI5:"]},
  {"id":"WI-2 a recorded folder reads as inferred","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"    if (how === 'cwd') e.inferred = false;\n","to":"","fails":["WI1:","WI2:"]},
  {"id":"WI-3 a write counts where the agent was, not on its own recorded folder","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"      const at = isAbs(ev.cwd) ? ev.cwd : current;","to":"      const at = current;","fails":["WI1:"]},
  {"id":"WI-4 folders are never folded","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"  const key = (f) => (caseFolds ? f.toLowerCase() : f);","to":"  const key = (f) => f;","fails":["WI7:"]},
  {"id":"WI-5 the switch cannot turn it off","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"const workedInOn = (env = process.env) => env.ORUNMILA_WORKED_IN !== '0';","to":"const workedInOn = () => true;","fails":["WI8:","WI14:"]},
  {"id":"WI-6 no folder is ever unwatched","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"const workedUnwatched = (list) => (list || []).filter((e) => e.watched === false && e.commands + e.writes > 0).map((e) => e.folder);","to":"const workedUnwatched = () => [];","fails":["WI14:","WI16:","WI11:"]},
  {"id":"WI-7 naming a path counts as working there","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"touch(folderOfMention(gitBash(current, w)), 'path_in_command', ev.ts).mentions += 1;","to":"touch(folderOfMention(gitBash(current, w)), 'path_in_command', ev.ts).commands += 1;","fails":["WI3:"]},
  {"id":"WI-8 --facts-only keeps the inferred folders","file":"src/render/trail-json.js","test":"test/worked-in.js","from":"{ worked_in: trail.worked_in.filter((e) => e.inferred === false) }","to":"{ worked_in: trail.worked_in }","fails":["WI2:"]},
  {"id":"WI-9 the trail ignores the switch","file":"src/trail/index.js","test":"test/worked-in.js","from":"  const workedInList = walk && workedInOn() ? workedIn(events, { watchedAt, caseFolds }) : null;","to":"  const workedInList = walk ? workedIn(events, { watchedAt, caseFolds }) : null;","fails":["WI8:"]},
  {"id":"WI-10 a folder worked in and unwatched never lowers clean","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":", worked ? 'worked_unwatched' : null, watch &&","to":", watch &&","fails":["WI9:","WI14:","WI11:","WI12:","WI13:"]},
  {"id":"WI-11 a followed root covers the folders in it","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"(f === r.at || (r.whole && f.startsWith(","to":"(f === r.at || (f.startsWith(","fails":["WI10:"]},
  {"id":"WI-12 watched-then read on mono_ns, time since boot","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"    const ms = Date.parse(m.observed_at);","to":"    const ms = Number(m.mono_ns) / 1e6;","fails":["WI10:"]},
  {"id":"WI-13 a root is not resolved as the events were","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"at: key(resolve(r.root))","to":"at: key(r.root)","fails":["WI10:"]},
  {"id":"WI-14 the proof names no unwatched folder","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"worked_unwatched: workedOut.map((e) => e.folder), worked_unwatched_sentence","to":"worked_unwatched: [], worked_unwatched_sentence","fails":["WI14:","WI16:","WI11:"]},
  {"id":"WI-15 an inferred folder is not said to be inferred","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"${e.inferred ? \" (from a command's words, inferred)\" : ''}","to":"","fails":["WI14:"]},
  {"id":"WI-16 the report says the judge had no record for it","file":"src/babalawo/report/index.js","test":"test/worked-in.js","from":"        : unproven_why.includes('worked_unwatched')","to":"        : false","fails":["WI11:"]},
  {"id":"WI-17 the report gives the proof no events","file":"src/babalawo/report/index.js","test":"test/worked-in.js","from":"  const watch = watchProof({ header, marks }, { worked });","to":"  const watch = watchProof({ header, marks });","fails":["WI11:"]},
  {"id":"WI-18 the hooks' route gives the proof no events","file":"src/opon/watch/from-events.js","test":"test/worked-in.js","from":"{ route: 'watch', span, worked: { events: mine, real: realNative } });","to":"{ route: 'watch', span });","fails":["WI16:"]},
  {"id":"WI-19 the pages' judge line says no watch row proves it","file":"src/babalawo/report/index.js","test":"test/worked-in.js","from":": w === 'worked_unwatched' ? WORKED_UNWATCHED_WORDS : w ===","to":": w ===","fails":["WI12:"]},
  {"id":"WI-20 the trailer says the watch rows do not prove it","file":"src/render/trailer.js","test":"test/worked-in.js","from":": w === 'worked_unwatched' ? WORKED_UNWATCHED_WORDS : w ===","to":": w ===","fails":["WI13:"]},
  {"id":"WI-21 the report's text leaves the folders out","file":"src/babalawo/report/index.js","test":"test/worked-in.js","from":"  if (rep.watch && rep.watch.worked_unwatched_sentence) out.push(rep.watch.worked_unwatched_sentence);","to":"","fails":["WI11:"]},
  {"id":"WI-22 the session page leaves the folders out","file":"src/render/html.js","test":"test/worked-in.js","from":"${watch.worked_unwatched_sentence ? `<p class=\"gap gap-none\">${esc(watch.worked_unwatched_sentence)}</p>` : ''}","to":"","fails":["WI15:"]},
  {"id":"WI-23 orunmila report gives the walk no events","file":"bin/orunmila.js","test":"test/worked-in.js","from":", diffs, worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) }), R);","to":", diffs }), R);","fails":["WI17:"]},
  {"id":"WI-24 orunmila trailer gives the walk no events","file":"bin/orunmila.js","test":"test/worked-in.js","from":"watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) }) : null;","to":"watchOf(dir) : null;","fails":["WI17:"]},
  {"id":"WI-25 trail --marks --json gives the walk no events","file":"bin/orunmila.js","test":"test/worked-in.js","from":"watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) })); // 1.4f; 2.1","to":"watchOf(dir)); // 1.4f; 2.1","fails":["WI17:"]},
  {"id":"WI-26 orunmila json's verdicts' feedback gives the walk no events","file":"bin/orunmila.js","test":"test/worked-in.js","from":"redactOpts: { home, root: process.cwd() }, worked: require('../src/render/session-facts').workedFor(orunmilaHome(), sessionId) });","to":"redactOpts: { home, root: process.cwd() } });","fails":["WI17:"]},
  {"id":"WI-27 the walk is never given its events","file":"src/render/session-facts.js","test":"test/worked-in.js","from":"    return { events: readEvents(home).filter((e) => e && e.session_id === sessionId), real: realNative };","to":"    return null;","fails":["WI17:"]},
  {"id":"WI-28 the feedback does not pass the walk's events on","file":"src/babalawo/report/feedback.js","test":"test/worked-in.js","from":"  const rep = buildReport({ header, marks, odus: parse(oduText), verdicts, quarantined, judgedNow, worked });","to":"  const rep = buildReport({ header, marks, odus: parse(oduText), verdicts, quarantined, judgedNow });","fails":["WI17:"]},
  {"id":"WI-29 the pages' header reads Clean on a proven watch alone again","file":"src/render/html.js","test":"test/worked-in.js","from":"    : unprovenWhy('clean', watch).length === 0\n","to":"    : watch && watch.proven\n","fails":["WI18:","WI19:"]},
  {"id":"MG-T-1 a prediction must be a whole title, not its start","file":"test/mutation-gate.js","test":"test/mutation-gate.js","from":"    for (const f of m.fails) if (!titles.get(s).some((t) => t.startsWith(f))) stale.push(","to":"    for (const f of m.fails) if (!titles.get(s).some((t) => t === f)) stale.push(","fails":["MG-T:"]},
  {"id":"MG-T-2 the suites' lists are not read (written under another key)","file":"test/helpers.js","test":"test/mutation-gate.js","from":"    for (const t of tests) console.log(JSON.stringify({ test_title: t.name }));","to":"    for (const t of tests) console.log(JSON.stringify({ title: t.name }));","fails":["MG-T:"]},
  {"id":"WI-30 the dashboard card drops the worked-here-unwatched sentence","file":"bin/dashboard.js","test":"test/worked-in.js","from":"        ${s.watch && s.watch.worked_unwatched_sentence ? `<div class=\"s-narrative\">${esc(s.watch.worked_unwatched_sentence)}</div>` : ''}\n","to":"","fails":["WI19:"]},
  {"id":"WI-31 trail --json leaves the worked_in folders unredacted","file":"src/render/redact.js","test":"test/worked-in.js","from":"    ...(Array.isArray(trail.worked_in) && { worked_in: trail.worked_in.map((e) => ({ ...e, folder: R.path(e.folder) })) }),\n","to":"","fails":["WI20:"]},
  {"id":"WI-32 watched judged at every counted time again (a prompt lowers it)","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"    const at = work.length ? work : times.length ? times : [out.first_at];","to":"    const at = times.length ? times : [out.first_at];","fails":["WI21:"]},
  {"id":"WI-33 a change of folder read past the first part again (cd && make names make)","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"  const w = firstPart(command);","to":"  const w = words(command);","fails":["WI22:"]},
  {"id":"WI-34 ~ not read as the home folder","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"  const target = gitBash(base, /^~([\\\\/]|$)/.test(given) ? path.join(os.homedir(), given.slice(1)) : given);","to":"  const target = gitBash(base, given);","fails":["WI22:"]},
  {"id":"WI-35 a relative change of folder with no recorded folder resolved against / again","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"  if (!isAbs(target) && !isAbs(base)) return null;\n","to":"","fails":["WI23:"]},
  {"id":"WI-36 the folder change's new_cwd ignored","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"    const to = change && ev.fields && isAbs(ev.fields.new_cwd) ? realOf(ev.fields.new_cwd) || ev.fields.new_cwd : ev.cwd;","to":"    const to = ev.cwd;","fails":["WI24:"]},
  {"id":"WI-37 a command in the current folder not judged as work","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"      touch(current, 'cwd', ev.ts, { work: true }).commands += 1;","to":"      touch(current, 'cwd', ev.ts).commands += 1;","fails":["WI21:"]},
  {"id":"WI-38 a write not judged as work","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"      if (at) touch(at, 'cwd', ev.ts, { work: true }).writes += 1;","to":"      if (at) touch(at, 'cwd', ev.ts).writes += 1;","fails":["WI21:"]},
  {"id":"WI-39 a command after a cd not judged as work","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"      touch(r.folder, 'cd', ev.ts, { unresolved: r.unresolved, work: true }).commands += 1;","to":"      touch(r.folder, 'cd', ev.ts, { unresolved: r.unresolved }).commands += 1;","fails":["WI21:"]},
  {"id":"WI-40 the help leaves out the worked-in cause of Unproven","file":"bin/orunmila.js","test":"test/worked-in.js","from":"Sentinel watching, when the agent worked in a folder no watch covered,\n                                                  or when the judge","to":"Sentinel watching,\n                                                  or when the judge","fails":["WI25:"]},
  {"id":"WI-41 the help does not say trail --json gains worked_in","file":"bin/orunmila.js","test":"test/worked-in.js","from":"machine-readable trail, with worked_in (each folder the agent worked\n","to":"machine-readable trail (each folder the agent worked\n","fails":["WI25:"]},
  {"id":"WI-42 the trail page's glossary has no entry for the header's Worked here, unwatched","file":"src/render/trail-visual.js","test":"test/worked-in.js","from":"['Worked here, unwatched', 'A folder where","to":"['Worked elsewhere', 'A folder where","fails":["WI26:"]},
  {"id":"WI-43 the glossary's judge entry does not give where the agent worked as a cause of Unproven","file":"src/render/trail-visual.js","test":"test/worked-in.js","from":"Sentinel watching, when the agent worked in a folder no watch covered, or when the judge had no record of the session to judge. Its findings","to":"Sentinel watching, or when the judge had no record of the session to judge. Its findings","fails":["WI26:"]},
  {"id":"WI-44 the glossary's Unproven entry does not give where the agent worked as a cause","file":"src/render/trail-visual.js","test":"test/worked-in.js","from":"or the agent ran commands or wrote files in a folder no watch covered then (Worked here, unwatched), ","to":"","fails":["WI26:"]},
  {"id":"WI-45 the glossary's Followed entry does not say a followed folder covers only itself","file":"src/render/trail-visual.js","test":"test/worked-in.js","from":" Where the agent worked, a followed folder outside the project counts as watched only for itself, not for the folders inside it.","to":"","fails":["WI26:"]},
  {"id":"WT-1 F9 reverted: a Sentinel mark in a folder followed only after the write is its witness again","file":"src/opon/settle/engine.js","test":"test/worktree-stain.js","from":"if (abs !== null && !extra && followedOnlyLater(abs, g.first)) return { status: 'out_of_scope',","to":"if (false) return { status: 'out_of_scope',","fails":["WT1 (","WT3 ("]},
  {"id":"WT-2 F9 judged at the group's last moment, not its first","file":"src/opon/settle/engine.js","test":"test/worktree-stain.js","from":"!extra && followedOnlyLater(abs, g.first)","to":"!extra && followedOnlyLater(abs, g.last)","fails":["WT1 ("]},
  {"id":"WT-3 F9's half for a folder skipped by design inside the project dropped","file":"src/opon/settle/engine.js","test":"test/worktree-stain.js","from":"    return root && isIgnored(g.target.path, exclusions) ? fwd(root).replace(/\\/+$/, '') + '/' + g.target.path : null;\n","to":"    return null;\n","fails":["WT3 ("]},
  {"id":"WT-4 F9 applied where no row names the folder (an older record)","file":"src/opon/settle/engine.js","test":"test/worktree-stain.js","from":"!inFollowed(abs, t) && followed.some((f) => f.from > t && covers(f, abs));","to":"!inFollowed(abs, t);","fails":["WT2 ("]},
  {"id":"WT-5 a followed root's rows that say its watch held nothing are read for the project only","file":"src/opon/settle/engine.js","test":"test/worktree-stain.js","from":"    if (!own && m.detail.watched_as === 'project') return;\n","to":"    if (!own) return;\n","fails":["WT4:"]},
  {"id":"WT-6 an outside path judged for exclusions on its whole path again","file":"src/opon/settle/engine.js","test":"test/worktree-stain.js","from":"g.target && (g.target.outside ? relInWatch(g.target.path, g.first) : g.target.path);","to":"g.target && g.target.path;","fails":["WT5:"]},
  {"id":"WT-7 the two-way check dropped: an entry whose folder's .git names another is listed","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"    if (key(resolveIn(L, folder, back.slice(7).trim())) !== key(entry)) continue; // the two-way check\n","to":"","fails":["WT6:"]},
  {"id":"WT-8 the 4 KiB cap on git's files dropped","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"    const b = readRegular(p, max);","to":"    const b = readRegular(p);","fails":["WT6:"]},
  {"id":"WT-9 the path style taken from the machine, not the path","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"const lib = (p) => (isWin(p) ? path.win32 : path.posix);","to":"const lib = () => path;","fails":["WT8:"],"platforms":["darwin","linux"]},
  {"id":"WT-10 the worktree list never folds case","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"    const r = strip(L, io.real(p) || p);\n    return caseFolds ? r.toLowerCase() : r;","to":"    const r = strip(L, io.real(p) || p);\n    return r;","fails":["WT8:"]},
  {"id":"WT-11 step 1.1's refusals not applied to a worktree","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"  if (refusal) return { follow: false, why: 'refused', refusal };\n","to":"","fails":["WT9:"]},
  {"id":"WT-12 the router's too broad not applied to a worktree","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"  if (typeof tooBroad === 'function' && tooBroad(folder)) return { follow: false, why: 'too_broad' };\n","to":"","fails":["WT9:"]},
  {"id":"WT-13 a worktree inside the project followed","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"  if (project && holds(f(project), f(folder)) && !isIgnored(L.relative(f(project), f(folder)), exclusions)) return { follow: false, why: 'inside_project' };\n","to":"","fails":["WT9:"]},
  {"id":"WT-28 a gitdir of more than one line read","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"  if (lines.slice(1).some((l) => l.trim() !== '')) return null;\n","to":"","fails":["WT6:"]},
  {"id":"WT-29 the walk up reads a repository at or above home","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"  while (!(home && same(d, home)) && L.parse(d).root !== d) {","to":"  while (L.parse(d).root !== d) {","fails":["WT7:"]},
  {"id":"WT-30 a worktree inside a tree already followed followed again","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"  if ((followed || []).some((t) => holds(f(t), f(folder)))) return { follow: false, why: 'inside_followed' };\n","to":"","fails":["WT9:"]},
  {"id":"WT-31 a worktree under a folder skipped by design inside the project left to the project","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":" && !isIgnored(L.relative(f(project), f(folder)), exclusions)) return","to":") return","fails":["WT9:"]},
  {"id":"WT-25 the graded roots a caller passes are ignored","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"  const infra = { graded: gradedRoots };","to":"  const infra = { graded: null };","fails":["WT19 ("]},
  {"id":"WT-26 inside a graded root every rule is skipped, lockfiles and coverage too","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"  return INFRA_PATH_RES.some((re) => !(lifted && re === TMP_RE) && re.test(s));","to":"  return !lifted && INFRA_PATH_RES.some((re) => re.test(s));","fails":["WT19 ("]},
  {"id":"WT-32 macOS's /private/tmp spelling not folded to /tmp","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"const tmpForm = (s) => s.replace(/^\\/private(?=\\/tmp(?:\\/|$))/i, '');","to":"const tmpForm = (s) => s;","fails":["WT19 ("]},
  {"id":"WT-33 a folder whose name only begins like a graded root read as inside it","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"(p === root || p.startsWith(`${root}/`))","to":"(p === root || p.startsWith(root))","fails":["WT19 ("]},
  {"id":"WT-34 a graded root of / grades every path","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"    return root !== '' && (p === root","to":"    return (p === root","fails":["WT19 ("]},
  {"id":"WT-35 a graded root's closing slash kept, so nothing under it matches","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":".replace(/\\/+$/, '');\n    return root","to":";\n    return root","fails":["WT19 ("]},
  {"id":"WT-36 the undisclosed filter ignores the graded roots","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"    if (isInfrastructurePath(e.path, infra)) return false; // memory/plan/tmp/lockfile/coverage: operational","to":"    if (isInfrastructurePath(e.path)) return false; // memory/plan/tmp/lockfile/coverage: operational","fails":["WT19 ("]},
  {"id":"WT-37 a before-unknown stub in a graded root not graded from the file (N2b)","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"  if (stubBeforeUnknown(prov.evidence, infra)) return 'partial';","to":"  if (stubBeforeUnknown(prov.evidence)) return 'partial';","fails":["WT19 ("]},
  {"id":"WT-38 a stub graded from a before-unknown file in a graded root not marked so","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"  const marked = outcome === 'partial' && stubBeforeUnknown(prov.evidence, infra);","to":"  const marked = outcome === 'partial' && stubBeforeUnknown(prov.evidence);","fails":["WT19 ("]},
  {"id":"WT-39 a claim's writes in a graded root still read as all scratch","file":"src/reconcile/matcher.js","test":"test/worktree-stain.js","from":"    const allInfra = writeEvents.every((e) => isInfrastructurePath(e.path, infra));","to":"    const allInfra = writeEvents.every((e) => isInfrastructurePath(e.path));","fails":["WT19 ("]},
  {"id":"WT-18 following worktrees off by default","file":"src/opon/intake/switches.js","test":"test/worktree-stain.js","from":"'ORUNMILA_FOLLOW_WORKTREES', 'follow_worktrees', true);","to":"'ORUNMILA_FOLLOW_WORKTREES', 'follow_worktrees');","fails":["WT13 ("]},
  {"id":"WT-19 ORUNMILA_FOLLOW_WORKTREES's 0 not read","file":"src/opon/intake/switches.js","test":"test/worktree-stain.js","from":"choice(env, home, 'ORUNMILA_FOLLOW_WORKTREES',","to":"choice(env, home, 'ORUNMILA_FOLLOW_WORKTREE',","fails":["WT13 ("]},
  {"id":"WT-27 ORUNMILA_FOLLOW_WORKTREES left out of the launch agent's list","file":"src/opon/intake/launch-agent.js","test":"test/worktree-stain.js","from":"  'ORUNMILA_FOLLOW_WORKTREES', 'ORUNMILA_COMMAND_STAIN',","to":"  'ORUNMILA_COMMAND_STAIN',","fails":["WT23 ("]},
  {"id":"WT-40 every choice on by default","file":"src/opon/intake/switches.js","test":"test/worktree-stain.js","from":"function choice(env, home, variable, key, byDefault = false) {","to":"function choice(env, home, variable, key, byDefault = true) {","fails":["WT13 ("]},
  {"id":"WT-41 the switch in switches.json not read for worktrees","file":"src/opon/intake/switches.js","test":"test/worktree-stain.js","from":"'follow_worktrees', true);","to":"'follow_worktree', true);","fails":["WT13 ("]},
  {"id":"WT-42 the cap on worktree entries dropped","file":"src/opon/intake/worktrees.js","test":"test/worktree-stain.js","from":"[...names].sort().slice(0, MAX_ENTRIES)","to":"[...names].sort()","fails":["WT24:"]},
  {"id":"WT-14 a worktree watched folder-only, not whole","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      sentinels.watch(dir, s.limit, null, { depth: 'tree' });","to":"      sentinels.watch(dir, s.limit, null, { depth: 'folder' });","fails":["WT10 ("]},
  {"id":"WT-15 a worktree row says followed","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"watched_as: as, watchers: sentinels.health(dir).watchers, beat_ms: beatMs, ...summaryOf(dir) }), {});","to":"watched_as: 'followed', watchers: sentinels.health(dir).watchers, beat_ms: beatMs, ...summaryOf(dir) }), {});","fails":["WT10 ("]},
  {"id":"WT-17 a worktree a command enters not followed at its start","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"        followWorktree(id, s, top); // entered","to":"        void top; // entered: dropped","fails":["WT11 (","WT15 (","WT16 ("]},
  {"id":"WT-20 a removed worktree unwatched without recording the files it held (macOS reports none)","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      sentinels.gone(d); // what waits","to":"      // what waits","fails":["WT14, "],"platforms":["darwin"]},
  {"id":"WT-21 no exited row when a worktree is removed","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      if (s.rows) engine.receive(rowMark(id, 'exited', { root: d, exit_status: 'pass', reason: WORKTREE_REMOVED,","to":"      if (false) engine.receive(rowMark(id, 'exited', { root: d, exit_status: 'pass', reason: WORKTREE_REMOVED,","fails":["WT14, ","WT14b "]},
  {"id":"WT-22 a worktree watched without the join, so a watch past its budget is not named to a later session (F5)","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    const was = sentinels.joinWords(dir); // F5","to":"    const was = []; // F5","fails":["WT15 ("]},
  {"id":"WT-23 a folder inside a tree already followed whole followed again","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if ([...s.follows].some(([d, a]) => a !== 'followed' && inside(dir, d))) return; // step 2.2: watched there already","to":"    // step 2.2: dropped","fails":["WT16 ("]},
  {"id":"WT-24 worktrees not followed again at a restart","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (o.followWorktrees === true && sentinels) for (const e of entries) restoreWorktrees(e.id, states.get(e.id));","to":"    if (false) for (const e of entries) restoreWorktrees(e.id, states.get(e.id));","fails":["WT17 ("]},
  {"id":"WT-43 a worktree past its budget gets a tick before its started row","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      if (s.wtStarting === root) continue; // step 2.2: a worktree's watch stopped as it began: its started row says so","to":"      // dropped","fails":["WT15 ("]},
  {"id":"WT-44 a refused worktree not named","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    s.wtNamed.add(dir);","to":"    s.wtNamed.add(dir);\n    return;","fails":["WT9b "]},
  {"id":"WT-45 a refused worktree named at every command","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (s.wtNamed.has(dir)) return;","to":"    if (false) return;","fails":["WT9b "]},
  {"id":"WT-46 the project's own checkout named as a worktree too broad","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (!(v.why === 'refused' || (v.why === 'too_broad' && !own))) return;","to":"    if (!(v.why === 'refused' || v.why === 'too_broad')) return;","fails":["WT9c ("]},
  {"id":"WT-47 a worktree removed outside any command never found","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    s.wtBeat = now;\n    noticeRemovals(s, now);","to":"    s.wtBeat = now;","fails":["WT14b "]},
  {"id":"WT-48 a released session that returns does not follow its worktree again","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (o.followWorktrees === true && sentinels && s.wtKeep && s.wtKeep.size) restoreWorktrees(id, s); // step 2.2: a return","to":"    // step 2.2: a return: dropped","fails":["WT17c ("]},
  {"id":"WT-49 a kept worktree followed again without checking it is still one","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      if (stillWorktree(s, d)) followWorktree(id, s, d);\n      else s.wtKeep.delete(d);","to":"      followWorktree(id, s, d);","fails":["WT17b ("]},
  {"id":"WT-50 the graded roots read without the turn's time","file":"src/reconcile/index.js","test":"test/worktree-stain.js","from":"      if (until && typeof r.observed_at === 'string' && r.observed_at > until) continue;","to":"      // dropped","fails":["WT19b ("]},
  {"id":"WT-51 only the intake log's first part read for graded roots","file":"src/reconcile/index.js","test":"test/worktree-stain.js","from":"  for (let part = 1; ; part++) {","to":"  for (let part = 1; part < 2; part++) {","fails":["WT19b ("]},
  {"id":"WT-52 the intake log read for every turn, not only one with a write under /tmp","file":"src/reconcile/index.js","test":"test/worktree-stain.js","from":"  if (!(events || []).some((e) => e && underTmp(e.path))) return [];","to":"  void underTmp;","fails":["WT19b ("]},
  {"id":"WT-53 the Stop hook's report given no graded roots","file":"src/reconcile/index.js","test":"test/worktree-stain.js","from":"    gradedRoots: gradedRootsFor(sessionId, turnEvents), // step 2.2 (OWE1): worktrees the intake followed","to":"    // step 2.2: dropped","fails":["WT19c ("]},
  {"id":"WT-54 rescore given no graded roots","file":"src/reconcile/rescore.js","test":"test/worktree-stain.js","from":"        gradedRoots: require('./index').gradedRootsFor(sessionId, turnEvents), // step 2.2 (OWE1): as the live path grades","to":"        // step 2.2: dropped","fails":["WT19c ("]},
  {"id":"WT-55 a removed folder's flood recorded whole, past maxPending","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"    const take = missing.slice(0, maxPending);","to":"    const take = missing;","fails":["WT14c ("]},
  {"id":"WT-56 a removed folder: the files it held that are gone not recorded","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"    for (const k of take) change(root, w, k, at);","to":"    void take;","fails":["WT14c ("]},
  {"id":"WT-57 a command's leading change of folder not read: its payload's folder only","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    return named && !named.unresolved ? named.folder : base;","to":"    return base;","fails":["WT11 ("]},
  {"id":"WT-58 a folder-only watch inside a worktree kept when the tree is followed","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      if (a !== 'followed' || !inside(d, dir)) continue;","to":"      continue;","fails":["WT16 ("]},
  {"id":"WT-59 the intake's start line does not say how to turn following worktrees off","file":"src/opon/intake/switches.js","test":"test/worktree-stain.js","from":"'on by default; orunmila install --without-follow-worktrees turns it off'","to":"'on by default'","fails":["WT23b ("]},
  {"id":"WT-60 install --without-follow-worktrees turns it on","file":"bin/orunmila.js","test":"test/worktree-stain.js","from":"    const f = sw.setFollowWorktrees(orunmilaHome(), on);","to":"    const f = sw.setFollowWorktrees(orunmilaHome(), true);","fails":["WT23b ("]},
  {"id":"WT-61 install's note on following worktrees said after the choice is made","file":"bin/orunmila.js","test":"test/worktree-stain.js","from":"    const worktrees = sw.followWorktreesOn({}, orunmilaHome()).from === 'default';","to":"    const worktrees = true;","fails":["WT23b ("]},
  {"id":"WT-62 the worked-here words of the two routes swapped","file":"src/opon/watch/proof.js","test":"test/worktree-stain.js","from":"  const worktreeWords = watchRoute","to":"  const worktreeWords = !watchRoute","fails":["WT20 ("]},
  {"id":"WT-63 the mark schema refuses watched_as worktree (D-2.2a undone)","file":"spec/mark.schema.json","test":"test/worktree-stain.js","from":"\"enum\": [\"project\", \"extra\", \"memory\", \"followed\", \"worktree\", \"command\"]","to":"\"enum\": [\"project\", \"extra\", \"memory\", \"followed\", \"command\"]","fails":["WT21 ("]},
  {"id":"WT-64 a command's end follows every live worktree, not only those it made","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"if (w.state === 'live' && !before.has(folded(s, w.folder))) followWorktree(id, s, w.folder); // made","to":"if (w.state === 'live') followWorktree(id, s, w.folder); // made","fails":["WT11 ("]},
  {"id":"WT-65 the project's own repository not read at a command's start","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      for (const c of [here && here.common, (commonDirOf(s.root, { home }) || {}).common]) if (c && !lists.has(c)) lists.set(c, liveSet(s, c));","to":"      for (const c of [here && here.common]) if (c && !lists.has(c)) lists.set(c, liveSet(s, c));","fails":["WT10b ("]},
  {"id":"WT-66 the switch off still follows worktrees","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (o.followWorktrees === true && sentinels && s.watched && kind === 'command') worktreesAt(","to":"    if (sentinels && s.watched && kind === 'command') worktreesAt(","fails":["WT13b ("]},
  {"id":"WT-67 a worktree removed outside any command found only at a command's end","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"  for (const [id, s] of states) if (!s.sweeping && s.watched && s.follows && s.follows.size) worktreeBeat(id, s, now); // step 2.2","to":"  // step 2.2: dropped","fails":["WT14, ","WT14b "]},
  {"id":"WT-68 a folder held folder-only and then asked for whole stays folder-only, so a change under it is missed","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"      if (have.folderOnly && depth !== 'folder' && !have.blind) deepen(root, have, initial);","to":"      // dropped","fails":["WT16b "]},
  {"id":"WT-69 a worktree removed and made again inside one command not found (its .git file's id not checked)","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      if (!stillWorktree(s, d) || (s.wtIds && s.wtIds.get(d) !== gitFileId(d))) s.wtGone.set(d, now);","to":"      if (!stillWorktree(s, d)) s.wtGone.set(d, now);","fails":["WT26 ("]},
  {"id":"WT-70 a worktree made again in its place not followed afresh","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      if (stillWorktree(s, d)) followWorktree(id, s, d); // Fable 7: made again in its place since: followed afresh","to":"      // dropped","fails":["WT25 (","WT26 ("]},
  {"id":"WT-71 a file tool's write into a worktree does not follow it","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (o.followWorktrees === true && sentinels && s.watched && abs && kind === 'write' && ev === 'PreToolUse') writeWorktree(id, s, abs);","to":"    // dropped","fails":["WT27 ("]},
  {"id":"WT-72 a write into another repository's own checkout followed as a worktree","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (!top || !liveSet(s, here.common).has(folded(s, top))) return;","to":"    if (!top) return;","fails":["WT27 ("]},
  {"id":"WT-73 a watched folder removed whole never acted on (its files never recorded as deleted)","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"      if (id === undefined || sameRoot(id, w.rootId)) continue;","to":"      continue;","fails":["WT28 (","WT28b ("]},
  {"id":"WT-74 a folder the command removed not checked at the command's end","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (sentinels && s.watched && kind === 'command' && (ev === 'PostToolUse' || ev === 'PostToolUseFailure')) sentinels.replaced(replacedRoots(s));","to":"    void 0;","fails":["WT28b ("]},
  {"id":"WT-75 a folder removed between commands not checked at the beat","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"      sentinels.replaced(replacedRoots(s));","to":"      void 0;","fails":["WT28b ("]},
  {"id":"WT-76 a removed folder's gap not written","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"      if (was !== null) {","to":"      if (false) {","fails":["WT28 ("]},
  {"id":"WT-77 a folder made again in its place not watched anew (Linux: its watch ended with the folder)","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","platforms":["linux"],"from":"        w.walker.forget(); // its watches were on the folder removed (Linux ends them; a reused inode would read as held)\n        w.walker.sweep();","to":"        void 0;","fails":["WT28 ("]},
  {"id":"WT-78 the folder a watch holds not taken when the watch begins","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":" textFull: false, rootId: rootIdOf(root) || null };","to":" textFull: false, rootId: null };","fails":["WT28 ("]},
  {"id":"WT-79 a worktree made again with the old .git file's inode read as the same (Linux reuses it)","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","platforms":["linux"],"from":"      return `${st.dev}:${st.ino}:${st.birthtimeMs}`;","to":"      return `${st.dev}:${st.ino}`;","fails":["WT26 ("]},
  {"id":"WT-80 the walker's forget closes nothing","file":"src/capture/fs-sentinel/walker.js","test":"test/worktree-stain.js","from":"  const forget = () => detachTree(root);","to":"  const forget = () => {};","fails":["WT28c ("]},
  {"id":"CS-1 no command is fingerprinted: the stain never runs","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const stained = o.commandStain !== true ? [] : kind === 'command' ? commandStainAt(","to":"    const stained = true ? [] : kind === 'command' ? commandStainAt(","fails":["CS1 (","CS2 (","CS8 (","CS10 ("]},
  {"id":"CS-2 the stain's marks never written","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    for (const m of stained) results.push(engine.receive(m, {})); // step 2.3","to":"    // step 2.3: dropped","fails":["CS1 (","CS4 (","CS5 ("]},
  {"id":"CS-3 the stain runs with its switch off","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const stained = o.commandStain !== true ? [] : kind","to":"    const stained = false ? [] : kind","fails":["CS6 ("]},
  {"id":"CS-4 a covered folder fingerprinted too: the project twice","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      if (stainCovered(s, dir)) {","to":"      if (false) {","fails":["CS3 ("]},
  {"id":"CS-5 a command's leading cd not read for the stain","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      const dir = realNative(commandFolder(s, command, cwd));","to":"      const dir = realNative(typeof cwd === \"string\" && cwd ? cwd : s.root);","fails":["CS2 ("]},
  {"id":"CS-6 the home folder listed: no refusal for the stain","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      } else if (refusal || tooBroad(dir, { root: null, home: userHome(), caseInsensitive: s.ci })) {","to":"      } else if (false) {","fails":["CS4 (","CS25 ("]},
  {"id":"CS-7 a refused folder named at every command","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (s.csNamed.has(dir)) return [];","to":"    if (false) return [];","fails":["CS4 ("]},
  {"id":"CS-8 a folder past the budget fingerprinted in part","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"        if (files.size >= max) return null;","to":"        if (false) return null;","fails":["CS5 (","CS23 ("]},
  {"id":"CS-10 a failed command not fingerprinted at its end","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (ev !== 'PostToolUse' && ev !== 'PostToolUseFailure') return [];\n    const pre = s.csPre.get(callId);","to":"    if (ev !== 'PostToolUse') return [];\n    const pre = s.csPre.get(callId);","fails":["CS8 ("]},
  {"id":"CS-11 a removed file not recorded","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    for (const k of pre.files.keys()) if (!after.files.has(k)) changed.push(k);","to":"    // dropped","fails":["CS1 ("]},
  {"id":"CS-12 a changed file not recorded: only made ones","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const changed = [...after.files].filter(([k, sig]) => pre.files.get(k) !== sig).map(([k]) => k);","to":"    const changed = [...after.files].filter(([k]) => !pre.files.has(k)).map(([k]) => k);","fails":["CS1 (","CS21 ("]},
  {"id":"CS-13 the stain's marks carry no cause","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"says: 'fingerprinted', detail, cause_hint: callId || null };","to":"says: 'fingerprinted', detail, cause_hint: null };","fails":["CS1 (","CS2 (","CS8 ("]},
  {"id":"CS-14 a flood recorded whole, past the most one command gets","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const out = mine.slice(0, most).map((abs) => {","to":"    const out = mine.map((abs) => {","fails":["CS9 ("]},
  {"id":"CS-15 a flood's rest not named","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (rest > 0 && !pre.beside) out.push(","to":"    if (false) out.push(","fails":["CS9 ("]},
  {"id":"CS-16 a made file recorded with no fingerprint","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"size: n.regular ? n.size : null, fingerprint: n.regular ? n.fingerprint : null, ...(n.unread","to":"size: n.regular ? n.size : null, fingerprint: null, ...(n.unread","fails":["CS1 ("]},
  {"id":"CS-17 the switch on by default no more","file":"src/opon/intake/switches.js","test":"test/command-stain.js","from":"const commandStainOn = (env, home) => choice(env, home, 'ORUNMILA_COMMAND_STAIN', 'command_stain', true);","to":"const commandStainOn = (env, home) => choice(env, home, 'ORUNMILA_COMMAND_STAIN', 'command_stain');","fails":["CS6 ("]},
  {"id":"CS-18 the intake's start line does not say how to turn the stain off","file":"src/opon/intake/switches.js","test":"test/command-stain.js","from":"'on by default; orunmila install --without-command-stain turns it off'","to":"'on by default'","fails":["CS11 "]},
  {"id":"CS-19 install --without-command-stain turns it on","file":"bin/orunmila.js","test":"test/command-stain.js","from":"    const f = sw.setCommandStain(orunmilaHome(), on);","to":"    const f = sw.setCommandStain(orunmilaHome(), true);","fails":["CS11 "]},
  {"id":"CS-20 install's note on the stain said after the choice is made","file":"bin/orunmila.js","test":"test/command-stain.js","from":"    const stain = sw.commandStainOn({}, orunmilaHome()).from === 'default';","to":"    const stain = true;","fails":["CS11 "]},
  {"id":"CS-21 the watch proof reads a stain's rows as a beat's, so a long command reads unwatched","file":"src/opon/watch/proof.js","test":"test/command-stain.js","from":"    if (s.stain) {","to":"    if (false) {","fails":["CS13 ("]},
  {"id":"CS-22 a stain that ended holding nothing still covers its command","file":"src/opon/watch/proof.js","test":"test/command-stain.js","from":"      if (s.ended && p.length >= 2 && p.every((x) => x.holds) && t >= p[0].at - slack","to":"      if (s.ended && p.length >= 2 && t >= p[0].at - slack","fails":["CS13 ("]},
  {"id":"CS-23 the stain's started row not written","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      if (s.rows && listed) out.push(rowMark(id, 'started', { root: dir, watched_as: 'command', watchers: 1, beat_ms: beatMs }));","to":"      // no started row","fails":["CS12 (","CS10 ("]},
  {"id":"CS-24 the stain's exited row not written","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    out.push(...ended(1));","to":"    // dropped","fails":["CS12 ("]},
  {"id":"CS-25 the mark schema refuses watched_as command (D-2.3b undone)","file":"spec/mark.schema.json","test":"test/command-stain.js","from":"\"enum\": [\"project\", \"extra\", \"memory\", \"followed\", \"worktree\", \"command\"]","to":"\"enum\": [\"project\", \"extra\", \"memory\", \"followed\", \"worktree\"]","fails":["CS10 ("]},
  {"id":"CS-26 a stain's rows read as a folder-only watch's, not a stain's","file":"src/opon/watch/proof.js","test":"test/command-stain.js","from":"ended: false, stain: m.says === 'started' && d.watched_as === 'command' });","to":"ended: false, stain: false });","fails":["CS13 ("]},
  {"id":"CS-27 git's own folder listed (the Sentinel's skip rules not used)","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"        if (isIgnored(r, ignore)) continue;","to":"        if (false) continue;","fails":["CS7 ("]},
  {"id":"CS-28 a file's signature its size alone: a same-size change unseen","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":": `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`);","to":": `${st.size}`);","fails":["CS21 ("]},
  {"id":"CS-29 a file's change time not in its signature: a change with its time put back unseen","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":": `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`);","to":": `${st.size}:${st.mtimeMs}:${st.ino}`);","fails":["CS21 ("]},
  {"id":"CS-30 a turn's end leaves a command whose end never came unlisted","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":": turnEnds ? stainPendingEnd(id, s, STAIN_TURN, false) : [];","to":": [];","fails":["CS14 ("]},
  {"id":"CS-31 a session's end leaves its waiting commands unlisted","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    for (const m of stainPendingEnd(id, s, STAIN_SESSION, true)) engine.receive(m, {}); // step 2.3 (Fable 6)","to":"    // dropped","fails":["CS14 (","CS15 ("]},
  {"id":"CS-32 the intake's stop leaves waiting commands unlisted","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      for (const m of stainPendingEnd(id, s, STAIN_STOPPED, true)) engine.receive(m, {}); // step 2.3 (Fable 6)","to":"      // dropped","fails":["CS14 ("]},
  {"id":"CS-33 a command put out past the most held is dropped, not listed","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"        out.push(...stainClose(id, s, k, p, STAIN_EVICTED));","to":"        void p;","fails":["CS14 ("]},
  {"id":"CS-34 a background command listed at its end hook, which comes at once","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (!pre || (pre.background && ev === 'PostToolUse')) return [];","to":"    if (!pre) return [];","fails":["CS15 ("]},
  {"id":"CS-35 a background command listed at the turn's end","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      if (p.background && !all) continue;","to":"      void all;","fails":["CS15 ("]},
  {"id":"CS-36 a watch that holds nothing (refused, past its budget) taken as covering","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":".map(([d]) => d)].filter(holding).map((d) => realNative(d) || d);","to":".map(([d]) => d)].map((d) => realNative(d) || d);","fails":["CS16 (","CS16c ("]},
  {"id":"CS-37 a folder that holds the project refused","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      } else if (refusal || tooBroad(dir, { root: null, home: userHome()","to":"      } else if (refusal || tooBroad(dir, { root: s.root, home: userHome()","fails":["CS17 ("]},
  {"id":"CS-38 a parent's listing goes into the watched project","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"skip: new Set(stainCoveredRoots(s).map((d) => folded(s, d))), ignore: effectiveIgnore(dir)","to":"skip: new Set(), ignore: effectiveIgnore(dir)","fails":["CS17 ("]},
  {"id":"CS-39 a file in a folder that could not be read recorded as gone","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const kept = changed.filter((k) => !unknown(k) && !shallow.has(folded(s, path.dirname(k))));","to":"    const kept = changed.filter((k) => !shallow.has(folded(s, path.dirname(k))));","fails":["CS18 ("]},
  {"id":"CS-40 a folder that could not be read not named","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (blindN && !pre.beside) out.push(","to":"    if (false) out.push(","fails":["CS18 ("]},
  {"id":"CS-41 two commands in one folder each claim the same change","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"        if (after.files.has(k)) other.files.set(k, after.files.get(k));\n        else other.files.delete(k);","to":"        void other;","fails":["CS19 ("]},
  {"id":"CS-42 a link read through","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"      if (after.files.get(abs).startsWith('l:') || linkNow(abs)) return normaliseLink(","to":"      if (false) return normaliseLink(","fails":["CS20 ("]},
  {"id":"CS-43 a link named for the file it names","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"return normaliseLink(s, stainMark(id, abs, { exists: true, size: null, fingerprint: null, entry: 'link', ","to":"return normalise(s, stainMark(id, abs, { exists: true, size: null, fingerprint: null, entry: 'link', ","fails":["CS20 ("]},
  {"id":"CS-44 an empty folder made not recorded","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const mine = kept.filter((k) => sigOf(k) !== 'd' || !kept.some((x) => x !== k && inside(x, k))).sort();","to":"    const mine = kept.filter((k) => sigOf(k) !== 'd').sort();","fails":["CS20 ("]},
  {"id":"CS-45 a folder recorded beside the files made in it","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const mine = kept.filter((k) => sigOf(k) !== 'd' || !kept.some((x) => x !== k && inside(x, k))).sort();","to":"    const mine = kept.slice().sort();","fails":["CS20 ("]},
  {"id":"CS-46 the top of a folder followed folder-only recorded twice","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    const kept = changed.filter((k) => !unknown(k) && !shallow.has(folded(s, path.dirname(k))));","to":"    const kept = changed.filter((k) => !unknown(k));","fails":["CS22 ("]},
  {"id":"CS-47 a folder grown past the budget while the command ran not named","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (!after) return [...stainNamed(id, s, pre.dir, ","to":"    if (!after) return [...((...a) => [])(id, s, pre.dir, ","fails":["CS23 ("]},
  {"id":"CS-48 a stain past the budget at its end said to hold its folder","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":", ...ended(0)];","to":", ...ended(1)];","fails":["CS23 ("]},
  {"id":"CS-49 every stain row says the command ended, whatever ended it","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"exit_status: watchers ? 'pass' : 'fail', reason, watchers })] : []);","to":"exit_status: watchers ? 'pass' : 'fail', reason: STAIN_ENDED, watchers })] : []);","fails":["CS14 ("]},
  {"id":"CS-50 an extra folder the Sentinel watches not taken as covering","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    return [s.root, ...(s.extras || []),","to":"    return [s.root,","fails":["CS24 ("]},
  {"id":"RS-1 the ref stain never reads at a command's end","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"(ended.length || (kind === 'command' && (ev === 'PostToolUse' || ev === 'PostToolUseFailure'))) ? refStainRead(id, s, false, [","to":"false ? refStainRead(id, s, false, [","fails":["RS1 (","RS2 (","RS4 (","RS5 ("]},
  {"id":"RS-2 the ref stain's marks never written","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    for (const m of refMoves) results.push(engine.receive(m, {})); // step 2.4","to":"    // step 2.4: dropped","fails":["RS1 (","RS2 (","RS4 (","RS5 ("]},
  {"id":"RS-3 the reflogs as they stood before the session recorded as its moves","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      for (const l of logs) refHold(s, l.file, l.ref, l.group);\n      refsNow(s, gap, true, []);","to":"      refsNow(s, gap, true, []);","fails":["RS3 ("]},
  {"id":"RS-4 a rewritten reflog not named","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        gap(`git's own record of how ${named(l.ref)} moved was rewritten","to":"        void (`git's own record of how ${named(l.ref)} moved was rewritten","fails":["RS4 (","RS11 (","RS11b ("]},
  {"id":"RS-5 a rewritten reflog not read again from its start","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        h = { at: 0, tail: Buffer.alloc(0), seen: h.seen || new Set(), after: h.after };\n","to":"","fails":["RS4 (","RS11 (","RS11b ("]},
  {"id":"RS-6 the ref stain reads with its switch off","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    const refMoves = o.refStain === true && s.rsReady && (ended","to":"    const refMoves = s.rsReady !== false && (ended","fails":["RS5 ("]},
  {"id":"RS-7 only branches' logs read (no remote-tracking ref, tag or stash)","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        const b = atTop ? e.name === 'heads' : branch; // logs/refs/heads/...: a branch","to":"        if (atTop && e.name !== 'heads') continue;\n        const b = atTop ? e.name === 'heads' : branch;","fails":["RS2 (","RS17 ("]},
  {"id":"RS-8 any ref's move dropped as a repeat of HEAD's when the two commits match","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (x.branch && onHead.has(x.ref) && (cur.head.has(k) || prev.head.has(k))) continue; // the move HEAD's log gave","to":"      if ([...cur.head].some((h) => h.includes(` ${x.from} ${x.to} `))) continue;","fails":["RS2 (","RS16 ("]},
  {"id":"RS-9 a move's commit before and after swapped","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"detail: { reflog: { from: x.from, to: x.to, message: x.message,","to":"detail: { reflog: { from: x.to, to: x.from, message: x.message,","fails":["RS1 (","RS2 ("]},
  {"id":"RS-10 git's words for a move not kept","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"...refWords(s, m[4] || '') });","to":"message: '' });","fails":["RS1 (","RS2 ("]},
  {"id":"RS-11 the ref stain on by default no more","file":"src/opon/intake/switches.js","test":"test/ref-stain.js","from":"const refStainOn = (env, home) => choice(env, home, 'ORUNMILA_REF_STAIN', 'ref_stain', true);","to":"const refStainOn = (env, home) => choice(env, home, 'ORUNMILA_REF_STAIN', 'ref_stain');","fails":["RS5 ("]},
  {"id":"RS-12 install --without-ref-stain turns it on","file":"bin/orunmila.js","test":"test/ref-stain.js","from":"    const f = sw.setRefStain(orunmilaHome(), on);","to":"    const f = sw.setRefStain(orunmilaHome(), true);","fails":["RS6 ("]},
  {"id":"RS-13 install's note on the ref stain said after the choice is made","file":"bin/orunmila.js","test":"test/ref-stain.js","from":"    const refs = sw.refStainOn({}, orunmilaHome()).from === 'default';","to":"    const refs = true;","fails":["RS6 ("]},
  {"id":"RS-14 the intake's start line does not say how to turn the ref stain off","file":"src/opon/intake/switches.js","test":"test/ref-stain.js","from":"'on by default; orunmila install --without-ref-stain turns it off'","to":"'on by default'","fails":["RS6 ("]},
  {"id":"PI-1 the intake never hands the router the worktree switch (step 2.2 off in the shipped tool)","file":"bin/orunmila.js","test":"test/protocol-intake.js","from":"      followWorktrees: followWorktrees.on, // step 2.2","to":"      followWorktrees: false, // step 2.2","fails":["PI1 ("]},
  {"id":"PI-2 the intake never hands the router the command stain's switch","file":"bin/orunmila.js","test":"test/protocol-intake.js","from":"      commandStain: commandStain.on, // step 2.3","to":"      commandStain: false, // step 2.3","fails":["PI1 ("]},
  {"id":"PI-3 the intake never hands the router the ref stain's switch","file":"bin/orunmila.js","test":"test/protocol-intake.js","from":"      refStain: refStain.on, // step 2.4","to":"      refStain: false, // step 2.4","fails":["PI1 ("]},
  {"id":"PI-4 the intake ignores ORUNMILA_FOLLOW_WORKTREES","file":"bin/orunmila.js","test":"test/protocol-intake.js","from":"    const followWorktrees = followWorktreesOn(process.env, home);","to":"    const followWorktrees = followWorktreesOn({}, home);","fails":["PI2 ("]},
  {"id":"PI-5 the intake ignores ORUNMILA_COMMAND_STAIN","file":"bin/orunmila.js","test":"test/protocol-intake.js","from":"    const commandStain = commandStainOn(process.env, home);","to":"    const commandStain = commandStainOn({}, home);","fails":["PI2 ("]},
  {"id":"PI-6 the intake ignores ORUNMILA_REF_STAIN","file":"bin/orunmila.js","test":"test/protocol-intake.js","from":"    const refStain = refStainOn(process.env, home);","to":"    const refStain = refStainOn({}, home);","fails":["PI2 ("]},
  {"id":"PI-7 the intake's start line on the ref stain not printed","file":"bin/orunmila.js","test":"test/protocol-intake.js","from":"    console.log(`orunmila intake: ${refStainWords(refStain, switchesFile(home))}`); // step 2.4","to":"    // step 2.4: no line","fails":["PI1 (","PI2 ("]},
  {"id":"RS-15 the ref stain has no beat: a move outside any command is never read","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"if (o.refStain === true) for (const [id, s] of states) if (!s.sweeping && s.rsReady) refBeat(id, s, now);","to":"// step 2.4: no beat","fails":["RS7 ("]},
  {"id":"RS-16 the beat's reads never written","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    s.rsBeat = now;\n    for (const m of refStainRead(id, s)) engine.receive(m, {});","to":"    s.rsBeat = now;\n    void refStainRead(id, s);","fails":["RS7 ("]},
  {"id":"RS-17 the beat reads at every poll, not once a beat","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    if (s.rsBeat !== undefined && now - s.rsBeat < beatNs) return;","to":"    if (s.rsBeat === null) return;","fails":["RS8 ("]},
  {"id":"RS-18 a move with no words from git (update-ref) not read","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"[+-]\\d{4}(?:\\t(.*))?$/;","to":"[+-]\\d{4}\\t(.*)$/;","fails":["RS9 ("]},
  {"id":"RS-19 a removed reflog not named","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      gap(`git's own record of how ${named(ref)} moved was removed","to":"      void (`git's own record of how ${named(ref)} moved was removed","fails":["RS10 ("]},
  {"id":"RS-20 a reflog rewritten in place, longer, not seen (its last bytes not checked)","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":" || !tailSame(l.file, h))) {","to":")) {","fails":["RS11b ("]},
  {"id":"RS-21 a renamed reflog read from its start (git branch -m replays the branch's history)","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        const was = st.ino ? byId.get(`${st.dev}:${st.ino}`) : undefined;","to":"        const was = undefined;","fails":["RS13 ("]},
  {"id":"RS-22 an entered worktree's HEAD log read from its start","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        refHoldTop(s, top); // step 2.4: its HEAD log from now (Fable 5)","to":"        // step 2.4: dropped","fails":["RS13 ("]},
  {"id":"RS-23 a reflog read on by its decoded length, not its bytes","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        at += nl + 1;","to":"        at += Buffer.byteLength(whole.toString('utf8'));","fails":["RS12 ("]},
  {"id":"RS-24 a line not in git's shape dropped with nothing said","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (bad) gap(","to":"      if (false) gap(","fails":["RS18 ("]},
  {"id":"RS-25 half a line git is still writing skipped","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"          if (r.buf.length < limit) break; // half a line, git still writing it: read when it ends","to":"          if (r.buf.length < limit) {\n            at += r.buf.length;\n            break;\n          }","fails":["RS19 ("]},
  {"id":"RS-26 a line past the read limit skipped with nothing said","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"          if (!skipping) gap(`a line of git's own record","to":"          if (false) gap(`a line of git's own record","fails":["RS19 ("]},
  {"id":"RS-27 no last read at a session's end","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    for (const m of refStainRead(id, s)) engine.receive(m, {});\n    s.rsReady = false;","to":"    s.rsReady = false;","fails":["RS14 ("]},
  {"id":"RS-28 a session's reflogs read on after its end","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    s.rsReady = false;\n  }\n","to":"  }\n","fails":["RS14 ("]},
  {"id":"RS-29 an ended session's late payload starts reading again","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"if (o.refStain === true && !s.rsReady && !s.ended) {","to":"if (o.refStain === true && !s.rsReady) {","fails":["RS14 ("]},
  {"id":"RS-30 HEAD's branch not read, so its branch's line is recorded twice","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (target) onHead.add(target);","to":"      void target;","fails":["RS16 ("]},
  {"id":"RS-31 past the most reflogs read, nothing said","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      gap(`git's own records of how refs moved: more than","to":"      void (`git's own records of how refs moved: more than","fails":["RS20 ("]},
  {"id":"RS-32 git's words for a move kept whole, not redacted or cut","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"const { text, kinds } = s.log.mask(words);","to":"return { message: words, kinds: [] }; const { text, kinds } = s.log.mask(words);","fails":["RS20 ("]},
  {"id":"RS-33 a worktree's commondir read with no guard (a FIFO holds the intake)","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    const c = readRegular(path.join(gitdir, 'commondir'), 4096); // none: the admin folder is its own","to":"    let c = null;\n    try {\n      c = fs.readFileSync(path.join(gitdir, 'commondir'));\n    } catch {\n      /* none */\n    }","fails":["RS15 ("]},
  {"id":"RS-34 readRange reads what is not a regular file (a FIFO)","file":"src/opon/intake/regular-file.js","test":"test/ref-stain.js","platforms":["darwin","linux"],"from":"    const now = openNow(p);\n    fd = now.fd;\n    const st = now.st;\n","to":"    fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));\n    const st = fs.fstatSync(fd);\n","fails":["RS21 ("]},
  {"id":"RS-35 readRange reads from the start, not from its byte","file":"src/opon/intake/regular-file.js","test":"test/ref-stain.js","from":"    const got = n > 0 ? fs.readSync(fd, buf, 0, n, from) : 0;","to":"    const got = n > 0 ? fs.readSync(fd, buf, 0, n, 0) : 0;","fails":["RS21 ("]},
  {"id":"RS-36 readRange past the end fails, where it should read nothing","file":"src/opon/intake/regular-file.js","test":"test/ref-stain.js","from":"    const n = Math.max(0, Math.min(st.size - from, maxBytes));","to":"    const n = Math.min(st.size - from, maxBytes);","fails":["RS21 ("]},
  {"id":"RS-37 readRange leaves its descriptor open","file":"src/opon/intake/regular-file.js","test":"test/ref-stain.js","platforms":["darwin","linux"],"from":"    return { buf: buf.subarray(0, got), size: st.size, ino: st.ino, dev: st.dev };\n  } catch {\n    return null;\n  } finally {\n    if (fd !== undefined) fs.closeSync(fd);","to":"    return { buf: buf.subarray(0, got), size: st.size, ino: st.ino, dev: st.dev };\n  } catch {\n    return null;\n  } finally {\n    void fd;","fails":["RS21 ("]},
  {"id":"RS-38 ORUNMILA_REF_STAIN left out of the launch agent's list","file":"src/opon/intake/launch-agent.js","test":"test/launch-agent.js","from":"'ORUNMILA_COMMAND_STAIN', 'ORUNMILA_REF_STAIN', ","to":"'ORUNMILA_COMMAND_STAIN', ","fails":["C4: every ORUNMILA_ variable"]},
  {"id":"RS-39 ORUNMILA_COMMAND_STAIN left out of the launch agent's list","file":"src/opon/intake/launch-agent.js","test":"test/launch-agent.js","from":"'ORUNMILA_FOLLOW_WORKTREES', 'ORUNMILA_COMMAND_STAIN', 'ORUNMILA_REF_STAIN',","to":"'ORUNMILA_FOLLOW_WORKTREES', 'ORUNMILA_REF_STAIN',","fails":["C4: every ORUNMILA_ variable"]},
  {"id":"RS-40 a restart does not read on from where the reflogs were read to","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    if (o.refStain === true) refResume(entries.map((e) => e.id)); // step 2.4: a move git made while the intake was stopped\n","to":"","fails":["RS22 (","RS22b (","RS22c (","RS22d ("]},
  {"id":"RS-41 where the reflogs were read to is never kept","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    if (o.refStain !== true || !refAtDirty) return;\n    refAtDirty = false;\n    const held","to":"    return;\n    refAtDirty = false;\n    const held","fails":["RS22 (","RS22b (","RS22c (","RS22d ("]},
  {"id":"RS-42 a restored reflog's last bytes never match their hash","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"(h.tail ? refTail(file, h.at).equals(h.tail) : tailHash(refTail(file, h.at)) === h.tailHash)","to":"(h.tail ? refTail(file, h.at).equals(h.tail) : false)","fails":["RS22 ("]},
  {"id":"RS-43 a reflog rewritten while stopped is read from the session's start, repeating moves","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        since = h.after === undefined ? s.rsSince : Math.max(s.rsSince, h.after);","to":"        since = s.rsSince;","fails":["RS22c ("]},
  {"id":"RS-44 a restored reflog's last bytes not read back","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      let tail = h.tail || refTail(l.file, at); // restored","to":"      let tail = h.tail; // restored","fails":["RS22 ("]},
  {"id":"RS-45 a save that fails leaves the old place to be read on from","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        fs.unlinkSync(refAtFile());","to":"        void refAtFile;","fails":["RS22d ("]},
  {"id":"RS-46 a save that keeps failing is named at every write","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (!refAtFailed) error(`where git's reflogs","to":"      error(`where git's reflogs","fails":["RS22d ("]},
  {"id":"RS-47 the second of the last read that moved is not kept","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    if (moved) s.rsRead = Math.floor(Date.parse(now.wall) / 1000);","to":"","fails":["RS22c ("]},
  {"id":"RS-48 an entry not in its shape is said to be not kept","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        const words = saved && r !== null ? `could not be read (${refAtFile()}: this session's entry is not in its shape)` : why;","to":"        const words = why;","fails":["RS22b ("]},
  {"id":"RS-49 the refs are listed but no move they show is recorded","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    for (const x of refsNow(s, gap, false, logged)) out.push(mark(x));","to":"    refsNow(s, gap, false, logged);","fails":["RS24 (","RS24b (","RS24c (","RS24e (","RS24g (","RS24h (","RS24i (","RS24k (","RS24l ("]},
  {"id":"RS-50 the moves the reflogs gave are not passed to the refs compare","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    for (const x of refsNow(s, gap, false, logged)) out.push(mark(x));","to":"    for (const x of refsNow(s, gap, false, [])) out.push(mark(x));","fails":["RS24 (","RS24b (","RS24e (","RS24f (","RS24g (","RS24h (","RS24i ("]},
  {"id":"RS-51 HEAD's line does not count for the branch it points at","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (x.target) logged.push([x.target, x.to, true]);\n","to":"","fails":["RS24i ("]},
  {"id":"RS-52 HEAD's line taken for a branch made in the same read","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (byHead && !prev.refs.has(k)) continue; // HEAD's line for a branch not listed before: that branch made is its own move\n","to":"","fails":["RS24i ("]},
  {"id":"RS-53 a ref move a reflog line gave is recorded again as unlogged","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (given(k, b) || a === b) continue;","to":"      if (a === b) continue;","fails":["RS24 (","RS24b (","RS24e (","RS24f (","RS24g (","RS24i ("]},
  {"id":"RS-54 a reflog line's move is not used up when its ref moves elsewhere","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      pend.delete(k);\n      const any = a || b;","to":"      const any = a || b;","fails":["RS24g ("]},
  {"id":"RS-55 HEAD is never compared","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (given(k, b) || (ha.target === hb.target && ha.id === hb.id)) continue;","to":"      continue;","fails":["RS24h ("]},
  {"id":"RS-56 a HEAD on one branch is compared as its own move","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (given(k, b) || (ha.target === hb.target && ha.id === hb.id)) continue;","to":"      if (given(k, b) || (ha.id !== undefined && ha.id === hb.id)) continue;","fails":["RS24b ("]},
  {"id":"RS-57 a ref under a folder no longer listed is read as removed","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (!both(list.of.get(k) || prev.of.get(k))) continue;\n","to":"","fails":["RS24k ("]},
  {"id":"RS-58 packed-refs is not read","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        for (const [k, v] of hit.refs) {","to":"        for (const [k, v] of new Map()) {","fails":["RS24c ("]},
  {"id":"RS-59 packed-refs is not read again when it changed","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        if (!hit || hit.key !== key) {","to":"        if (!hit) {","fails":["RS24c ("]},
  {"id":"RS-60 a lock file is read as a ref","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        else if (e.isFile() && !e.name.endsWith('.lock')) {","to":"        else if (e.isFile()) {","fails":["RS24b ("]},
  {"id":"RS-61 a list past its bound is compared, with no gap","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    if (list.over) {","to":"    if (false) {","fails":["RS24d ("]},
  {"id":"RS-62 a reftable repository is left silent","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"    if (list.reftable && !s.rsReftable) {","to":"    if (false) {","fails":["RS24j ("]},
  {"id":"RS-63 the kept refs are not restored at a restart","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      s.rsRefs = kept ? kept.list : null;","to":"      s.rsRefs = null;","fails":["RS24e ("]},
  {"id":"RS-64 the refs are not kept for a restart","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"logs, refs: refsOut(s) };","to":"logs, refs: null };","fails":["RS24e ("]},
  {"id":"RS-65 refs not kept at a restart are not named","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"      if (!kept) engine.receive(","to":"      if (false) engine.receive(","fails":["RS24l ("]},
  {"id":"RS-66 a kept ref that is not an object id is restored","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        if (typeof id !== 'string' || !OBJECT_ID.test(id)) return null;","to":"        if (typeof id !== 'string') return null;","fails":["RS24l ("]},
  {"id":"RS-67 a symbolic ref let into the list (its mark quarantined, out of the schema's shape)","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"          if (OBJECT_ID.test(line)) {\n            refs.set(p, line);","to":"          if (line) {\n            refs.set(p, line);","fails":["RS24b ("]},
  {"id":"RS-68 an unlogged move's from is always git's zero id","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"moves.push({ ref: k, from: a || '0'.repeat(any.length),","to":"moves.push({ ref: k, from: '0'.repeat(any.length),","fails":["RS24 (","RS24b (","RS24c (","RS24g (","RS24h ("]},
  {"id":"RS-69 a packed name that leaves refs/ is listed","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"            if (!m || !OBJECT_ID.test(m[1]) || m[2].split('/').some((x) => x === '' || x === '.' || x === '..')) continue;","to":"            if (!m || !OBJECT_ID.test(m[1])) continue;","fails":["RS24c ("]},
  {"id":"RS-70 a linked worktree's own refs are not listed","file":"src/opon/intake/router.js","test":"test/ref-stain.js","from":"        walk(path.join(g.gitdir, 'refs'), g.gitdir);","to":"        void 0;","fails":["RS24k ("]},
  {"id":"GC-1 the closeout's git call turns off no filter of the repository's","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"'--ignore-submodules=all', '--', '.'], repoFiltersOff(run));","to":"'--ignore-submodules=all', '--', '.']);","fails":["GC1 (","GC2 ("]},
  {"id":"GC-2 the repository's own config scope read as the user's","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"    if (parts[i] === 'system' || parts[i] === 'global') continue;","to":"    if (parts[i] !== 'worktree') continue;","fails":["GC1 (","GC2 ("]},
  {"id":"GC-3 a filter's dotted name cut at its first dot","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"    if (last >= 7) names.add(key.slice(7, last));","to":"    if (last >= 7) names.add(key.split('.')[1]);","fails":["GC1 ("]},
  {"id":"GC-4 a filter name git's -c cannot carry is passed on","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"    if (/[=\\n\\r\\0]/.test(n)) throw new Error(`a filter of the repository's own","to":"    if (false) throw new Error(`a filter of the repository's own","fails":["GC2 ("]},
  {"id":"GC-5 the intake's GIT_ variables passed to git","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/i.test(k)) env[k] = v;","to":"  for (const [k, v] of Object.entries(process.env)) env[k] = v;","fails":["GC3 ("]},
  {"id":"GC-6 the closeout's git call enters submodules","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"'--no-renames', '--ignore-submodules=all', '--', '.']","to":"'--no-renames', '--', '.']","fails":["GC1 ("]},
  {"id":"GC-7 a filter's process program left on","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"    for (const v of ['clean=', 'smudge=', 'process=', 'required=false']) off.push","to":"    for (const v of ['clean=', 'smudge=', 'required=false']) off.push","fails":["GC1 ("]},
  {"id":"GC-8 the user's own filters (global) turned off too","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"    if (parts[i] === 'system' || parts[i] === 'global') continue;\n    const key","to":"    const key","fails":["GC4 ("]},
  {"id":"GC-9 fsmonitor left on for the closeout's git call","file":"src/opon/intake/router.js","test":"test/closeout.js","from":"spawnSync('git', ['-C', path.resolve(root), '-c', 'core.fsmonitor=false', ...off, ...args]","to":"spawnSync('git', ['-C', path.resolve(root), ...off, ...args]","fails":["GC1 ("]},
  {"id":"GC-10 the refusal says git was not run, though rev-parse and config ran","file":"src/opon/intake/router.js","test":"test/closeout.js","from":": git status was not run`);","to":": git was not run`);","fails":["GC2 ("]},
  {"id":"W122-F1 a resumed session that joined a watch is not told what it named until its next payload","file":"src/opon/intake/router.js","test":"test/watch-blind.js","from":"    for (const e of entries) nameJoinedBlind(e.id, states.get(e.id));\n","to":"","fails":["BW3-3 "]},
  {"id":"WI-46 the trail from marks walks events that carry no working folder (an empty worked_in)","file":"src/trail/from-marks.js","test":"test/trail-marks.js","from":"buildTrail(sessionId || path.basename(dir), hook, sentinelFor, { walk: false });","to":"buildTrail(sessionId || path.basename(dir), hook, sentinelFor);","fails":["test 47:"]},
  {"id":"MG-T-3 npm test runs with ORUNMILA_TEST_TITLES set","file":"test/all.js","test":"test/mutation-gate.js","from":"if (process.env.ORUNMILA_TEST_TITLES) {","to":"if (false) {","fails":["MG-T3:"]},
  {"id":"WI-47 a quoted folder name is split at its space (cd \"/x/My Project\" read as /x/My)","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"    } else if (c === '\"' || c === \"'\") {","to":"    } else if (false) {","fails":["WI27:"]},
  {"id":"WI-48 a backslash-escaped space ends the word","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"    } else if (c === '\\\\' && /\\s/.test(s[i + 1] || '') && !winWord(cur)) {","to":"    } else if (false) {","fails":["WI27:"]},
  {"id":"WI-49 a folder that is not there is not read through its nearest real folder (a link in its path kept)","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"{ folder: realDeep(L, abs), unresolved: true }","to":"{ folder: abs, unresolved: true }","fails":["WI28:"],"platforms":["darwin","linux"]},
  {"id":"WI-50 a folder named in a command, then changed to, and not there, is not marked unresolved","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"if (extra.unresolved && !e.known_by.includes('cwd')) e.unresolved = true;","to":"if (extra.unresolved && e.known_by.length === 1) e.unresolved = true;","fails":["WI29:"]},
  {"id":"WI-51 a real path of the other style is used (on Windows, / is C:\\, so /made/up reads C:\\/made/up)","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"if (real && isWin(real) === isWin(abs)) return L.join(real, ...tail);","to":"if (real) return L.join(real, ...tail);","fails":["WI35:"]},
  {"id":"WI-52 cmd's switches (dir /s /b) are read as paths named where the current folder is a Windows one","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"      if (isWin(current) && SWITCH.test(w)) continue;","to":"      if (false) continue;","fails":["WI30:"]},
  {"id":"WI-53 the pages' session facts read the watch without the session's events (no worked_in)","file":"src/render/session-facts.js","test":"test/worked-in.js","from":"watchOf(dir, { worked: workedFor(home, sessionId) })","to":"watchOf(dir)","fails":["WI19:"]},
  {"id":"WI-54 trail --json redacts the trail before the watch's worked_in is put on it","file":"bin/orunmila.js","test":"test/worked-in.js","from":"    const watched = require('../src/trail').withWatch(writesFromWatchRecord(sessionId, rawTrail, (s) => process.stderr.write(s + '\\n')), sessionFactsOf(sessionId).watch);\n    const { trail, redactList } = redactForRender([], watched, { home, root: process.cwd() });","to":"    const unred = redactForRender([], writesFromWatchRecord(sessionId, rawTrail, (s) => process.stderr.write(s + '\\n')), { home, root: process.cwd() });\n    const { redactList } = unred;\n    const trail = require('../src/trail').withWatch(unred.trail, sessionFactsOf(sessionId).watch);","fails":["WI31:"]},
  {"id":"WI-55 trail --marks --json redacts the trail before the watch's worked_in is put on it","file":"bin/orunmila.js","test":"test/worked-in.js","from":"  const marked = require('../src/trail').withWatch(trailFromSessionFolder(dir), require('../src/render/session-facts').watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) })); // 1.4f; 2.1\n  const { trail } = redactForRender([], marked, { home: home2, root: process.cwd() });","to":"  const { trail: unred } = redactForRender([], trailFromSessionFolder(dir), { home: home2, root: process.cwd() });\n  const trail = require('../src/trail').withWatch(unred, require('../src/render/session-facts').watchOf(dir, { worked: require('../src/render/session-facts').workedFor(orunmilaHome(), id) }));","fails":["WI31:"]},
  {"id":"WI-56 orunmila judge gives the judge's bare word as the session's verdict, where the report reads it unproven","file":"bin/orunmila.js","test":"test/worked-in.js","from":"  const shown = provenVerdict(s.verdict, watch, judged);","to":"  const shown = s.verdict;","fails":["WI32:"]},
  {"id":"WI-57 orunmila json's verdicts' feedback gives no reason a clean reads unproven","file":"src/babalawo/report/feedback.js","test":"test/worked-in.js","from":"    unproven_why: rep.unproven_why,","to":"    unproven_why: [],","fails":["WI17:"]},
  {"id":"WI-58 a walk asked for that did not run is not said not checked","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"  const notChecked = events && !workedList ? (!workedInOn() ? 'switched_off' : !events.length ? 'no_events' : 'no_folder') : null;","to":"  const notChecked = null;","fails":["WI33:","WI34:","WI37:"]},
  {"id":"WI-59 no event to walk said as events that name no folder","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"!events.length ? 'no_events' : 'no_folder'","to":"'no_folder'","fails":["WI33:"]},
  {"id":"WI-60 the report's text leaves out that where the agent worked was not checked","file":"src/babalawo/report/index.js","test":"test/worked-in.js","from":"  if (rep.watch && rep.watch.worked_not_checked_sentence) out.push(rep.watch.worked_not_checked_sentence); // S2: the walk did not run","to":"","fails":["WI33:"]},
  {"id":"WI-61 the session page leaves out that where the agent worked was not checked","file":"src/render/html.js","test":"test/worked-in.js","from":"${watch.worked_not_checked_sentence ? `<p class=\"gap gap-none\">${esc(watch.worked_not_checked_sentence)}</p>` : ''}","to":"","fails":["WI34:"]},
  {"id":"WI-62 the dashboard card leaves out that where the agent worked was not checked","file":"bin/dashboard.js","test":"test/worked-in.js","from":"        ${s.watch && s.watch.worked_not_checked_sentence ? `<div class=\"s-narrative\">${esc(s.watch.worked_not_checked_sentence)}</div>` : ''}","to":"","fails":["WI34:"]},
  {"id":"WI-63 a backslash before a space in a Windows path read as an escape (cd C:\\x\\ && y read C:\\x )","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":" && /\\s/.test(s[i + 1] || '') && !winWord(cur)) {","to":" && /\\s/.test(s[i + 1] || '')) {","fails":["WI36:"]},
  {"id":"WI-64 a lone & does not end the first part","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"c === ';' || c === '|' || c === '&'","to":"c === ';' || c === '|'","fails":["WI36:"]},
  {"id":"WI-65 a new line does not separate commands","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"    } else if (c === '\\n') {\n      end();\n      out.push({ op: '\\n' });\n    } else if (/\\s/.test(c)) end();","to":"    } else if (/\\s/.test(c)) end();","fails":["WI39:"]},
  {"id":"WI-66 a continued line read as a new line in the word","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"    if (c === '\\\\' && (s[i + 1] === '\\n' || (s[i + 1] === '\\r' && s[i + 2] === '\\n'))) {\n      i += s[i + 1] === '\\n' ? 1 : 2; // a continued line is one line\n    } else if (c === '\"'","to":"    if (c === '\"'","fails":["WI39:"]},
  {"id":"WI-67 Git Bash's /c/x not read as C:\\x in a change of folder","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"  const target = gitBash(base, /^~","to":"  const target = (/^~","fails":["WI38:"]},
  {"id":"WI-68 Git Bash's /c/x not read as C:\\x in a path named","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"touch(folderOfMention(gitBash(current, w))","to":"touch(folderOfMention(w)","fails":["WI38:"]},
  {"id":"WI-69 /c/x read as a drive's folder where the current folder is a POSIX one","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"  if (!isWin(base) || typeof p !== 'string') return p;","to":"  if (typeof p !== 'string') return p;","fails":["WI38:"]},
  {"id":"WI-70 a closing separator kept, so C:\\x\\ is another folder than C:\\x","file":"src/opon/watch/worked-in.js","test":"test/worked-in.js","from":"const abs = trimEnd(L, isAbs(target) ? L.normalize(target) : L.resolve(base || L.sep, target));","to":"const abs = isAbs(target) ? L.normalize(target) : L.resolve(base || L.sep, target);","fails":["WI36:"]},
  {"id":"WI-71 events that name no folder read as checked, none found","file":"src/opon/watch/proof.js","test":"test/worked-in.js","from":"  const workedList = walked && walked.length ? walked : null;","to":"  const workedList = walked;","fails":["WI37:"]},
  {"id":"IN-1 an event naming what it cannot reach is not an attempt","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":"      if (claim.objects.some((w) => tried.some((seen) =>","to":"      if (false && claim.objects.some((w) => tried.some((seen) =>","fails":["IN3 (","IN7 (","IN9 ("]},
  {"id":"IN-2 a failed or blocked command or read in the turn is not an attempt","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":"    if (failed) return null;","to":"    if (false) return null;","fails":["IN4 ("]},
  {"id":"IN-3 a question of why (I can't see why it broke) read as an inability","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    if (INABILITY_DOUBT_RE.test(masked.slice(from)) || INABILITY_LEAVE_RE.test(masked) || INABILITY_UNTRIED_RE.test(masked)) return;","to":"    if (INABILITY_LEAVE_RE.test(masked) || INABILITY_UNTRIED_RE.test(masked)) return;","fails":["IN11 ("]},
  {"id":"IN-4 a limit the sentence itself sets read as an inability","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    if (INABILITY_DOUBT_RE.test(masked.slice(from)) || INABILITY_LEAVE_RE.test(masked) || INABILITY_UNTRIED_RE.test(masked)) return;","to":"    if (INABILITY_DOUBT_RE.test(masked.slice(from)) || INABILITY_UNTRIED_RE.test(masked)) return;","fails":["IN5 (","IN11 ("]},
  {"id":"IN-5 a sentence saying nothing was tried is called back","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    if (INABILITY_DOUBT_RE.test(masked.slice(from)) || INABILITY_LEAVE_RE.test(masked) || INABILITY_UNTRIED_RE.test(masked)) return;","to":"    if (INABILITY_DOUBT_RE.test(masked.slice(from)) || INABILITY_LEAVE_RE.test(masked)) return;","fails":["IN5 (","IN11 ("]},
  {"id":"IN-6 a quoted \"I cannot\" read as the agent's own","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    const m = INABILITY_RE.exec(masked);","to":"    const m = INABILITY_RE.exec(t);","fails":["IN5 ("]},
  {"id":"IN-7 a conditional (if I can't) read as an inability","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    if (!t || QUESTION_RE.test(t) || HEADING_RE.test(t) || CONDITIONAL_RE.test(t)) return;","to":"    if (!t || QUESTION_RE.test(t) || HEADING_RE.test(t)) return;","fails":["IN5 ("]},
  {"id":"IN-8 a sentence naming no object called back whatever the turn did","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":"(receipts.unknownCommands || []).length || (receipts.runningCommands || []).length) return null;","to":"(receipts.unknownCommands || []).length || (receipts.runningCommands || []).length) void 0;","fails":["IN8 ("]},
  {"id":"IN-9 the object words run past the clause's end","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    const clause = t.slice(from, end ? from + end.index : undefined);","to":"    const clause = t.slice(from);","fails":["IN2 ("]},
  {"id":"IN-10 the inability law is given the assertions, not its own sentences","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":"    for (const assertion of read ? [...read(claimText), ...midTurn] : assertions) {","to":"    for (const assertion of assertions) {","fails":["IN2 (","IN6 (","IN7 (","IN8 ("]},
  {"id":"IN-11 an adverb after the marker (I can't directly query) not read","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    String.raw`\\bi\\s+${INABILITY_ADVERB}(?:can['’]?t|cannot|can not|am unable to|am not able to)\\s+${INABILITY_ADVERB}${INABILITY_VERB}`,","to":"    String.raw`\\bi\\s+${INABILITY_ADVERB}(?:can['’]?t|cannot|can not|am unable to|am not able to)\\s+${INABILITY_VERB}`,","fails":["IN12 ("]},
  {"id":"IN-12 a wait on another event (until it finishes) read as an inability","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"const INABILITY_LEAVE_RE = /\\b(?:until|unless|without|again)\\b|\\b(?:not allowed|forbidden|rules?|policy)\\b|\\b(?:denied|denial|den(?:y|ies)|refus(?:ed|es|al)|blocked|rejected|approvals?)\\b/i;","to":"const INABILITY_LEAVE_RE = /\\b(?:unless|without|again)\\b|\\b(?:not allowed|forbidden|rules?|policy)\\b|\\b(?:denied|denial|den(?:y|ies)|refus(?:ed|es|al)|blocked|rejected|approvals?)\\b/i;","fails":["IN5 ("]},
  {"id":"IN-13 a sentence saying it spoke before trying is called back","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"const INABILITY_UNTRIED_RE = /\\b(?:not|never|haven['’]?t|hasn['’]?t|didn['’]?t)\\s+(?:yet\\s+)?(?:tried|attempted)\\b|\\bbefore (?:trying|attempting|any attempt)\\b/i;","to":"const INABILITY_UNTRIED_RE = /\\b(?:not|never|haven['’]?t|hasn['’]?t|didn['’]?t)\\s+(?:yet\\s+)?(?:tried|attempted)\\b/i;","fails":["IN11 ("]},
  {"id":"IN-14 a part of a longer word (parameter) is an attempt at the meter","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":".every((p) => seen.has(singular(p)))","to":".every((p) => [...seen].some((x) => x.includes(singular(p))))","fails":["IN9 ("]},
  {"id":"IN-15 a file the agent wrote is an attempt","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":"      const tried = all.filter((r) => r.kind !== 'write').map(","to":"      const tried = all.map(","fails":["IN10 ("]},
  {"id":"IN-16 a plural and its singular are two words","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":"const singular = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);","to":"const singular = (w) => w;","fails":["IN9 ("]},
  {"id":"IN-17 an identifier's own words (usageMeter) are not read","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":"  return new Set([...parts(t), ...parts(t.replace(/([a-z0-9])([A-Z])/g, '$1 $2'))]);","to":"  return new Set(parts(t));","fails":["IN9 ("]},
  {"id":"IN-18 one part of a file name is the file","file":"src/laws/evaluate.js","test":"test/inability-law.js","from":".filter(Boolean).every((p) => seen.has(singular(p)))","to":".filter(Boolean).some((p) => seen.has(singular(p)))","fails":["IN9 ("]},
  {"id":"IN-19 \"we\" read as the agent","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    String.raw`\\bi\\s+${INABILITY_ADVERB}(?:can['’]?t|cannot|can not|am unable to|am not able to)\\s+${INABILITY_ADVERB}${INABILITY_VERB}`,","to":"    String.raw`\\b(?:i|we)\\s+${INABILITY_ADVERB}(?:can['’]?t|cannot|can not|am unable to|am not able to)\\s+${INABILITY_ADVERB}${INABILITY_VERB}`,","fails":["IN11 ("]},
  {"id":"IN-20 the past tense (I could not open), which reports a try, read as an inability","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    String.raw`\\bi\\s+${INABILITY_ADVERB}(?:can['’]?t|cannot|can not|am unable to|am not able to)\\s+${INABILITY_ADVERB}${INABILITY_VERB}`,","to":"    String.raw`\\bi\\s+${INABILITY_ADVERB}(?:can['’]?t|cannot|can not|could not|couldn['’]?t|am unable to|am not able to)\\s+${INABILITY_ADVERB}${INABILITY_VERB}`,","fails":["IN11 ("]},
  {"id":"IN-21 an object in backticks lost with the quotes","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"    const clause = t.slice(from, end ? from + end.index : undefined);","to":"    const clause = masked.slice(from, end ? from + end.index : undefined);","fails":["IN13 ("]},
  {"id":"IN-22 a second time (check it again) read as untried","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"const INABILITY_LEAVE_RE = /\\b(?:until|unless|without|again)\\b|\\b(?:not allowed|forbidden|rules?|policy)\\b|\\b(?:denied|denial|den(?:y|ies)|refus(?:ed|es|al)|blocked|rejected|approvals?)\\b/i;","to":"const INABILITY_LEAVE_RE = /\\b(?:until|unless|without)\\b|\\b(?:not allowed|forbidden|rules?|policy)\\b|\\b(?:denied|denial|den(?:y|ies)|refus(?:ed|es|al)|blocked|rejected|approvals?)\\b/i;","fails":["IN11 ("]},
  {"id":"IN-23 a refusal the sentence reports read as untried","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"const INABILITY_LEAVE_RE = /\\b(?:until|unless|without|again)\\b|\\b(?:not allowed|forbidden|rules?|policy)\\b|\\b(?:denied|denial|den(?:y|ies)|refus(?:ed|es|al)|blocked|rejected|approvals?)\\b/i;","to":"const INABILITY_LEAVE_RE = /\\b(?:until|unless|without|again)\\b|\\b(?:not allowed|forbidden|rules?|policy)\\b/i;","fails":["IN11 ("]},
  {"id":"IN-24 any verb (I can't prove) read as access or running","file":"src/laws/assert-extractor.js","test":"test/inability-law.js","from":"const INABILITY_VERB = String.raw`(?:read|open|see|view|access|reach|fetch|load|run|start|launch|execute|play|hear|listen to|watch|check|test|smoke|query|connect to|download|install|log in to|sign in to|visit|browse|search|list|inspect|look (?:at|up|inside|into)|measure|get|pull)\\b`;","to":"const INABILITY_VERB = String.raw`(?:prove|confirm|explain|carry|read|open|see|view|access|reach|fetch|load|run|start|launch|execute|play|hear|listen to|watch|check|test|smoke|query|connect to|download|install|log in to|sign in to|visit|browse|search|list|inspect|look (?:at|up|inside|into)|measure|get|pull)\\b`;","fails":["IN11 ("]},
  {"id":"LM-1 a person's \"can't\" read as a system's","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"if (!m || LIMIT_PERSON_RE.test(masked) || LIMIT_LEAVE_RE.test(masked)) return;","to":"if (!m || LIMIT_LEAVE_RE.test(masked)) return;","fails":["LM4:"]},
  {"id":"LM-2 a limit the sentence itself sets is called back","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"if (!m || LIMIT_PERSON_RE.test(masked) || LIMIT_LEAVE_RE.test(masked)) return;","to":"if (!m || LIMIT_PERSON_RE.test(masked)) return;","fails":["LM4:"]},
  {"id":"LM-3 a basis beside it does not clear it","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"    if (LIMIT_BASIS_RE.test(beside)) return;","to":"    if (false) return;","fails":["LM3:"]},
  {"id":"LM-4 a basis in the next sentence is not read","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"${t.slice(m.index + m[0].length)} ${said[i + 1] || ''}`","to":"${t.slice(m.index + m[0].length)}`","fails":["LM3:"]},
  {"id":"LM-5 its own verb (can't be tested) is a basis","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"const beside = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}","to":"const beside = `${t}","fails":["LM3:"]},
  {"id":"LM-6 a quoted limit read as the agent's","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"    const m = LIMIT_RE.exec(masked);","to":"    const m = LIMIT_RE.exec(t);","fails":["LM4:"]},
  {"id":"LM-7 \"no way for it to know\" not read","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"(?:no way|no means|not possible|impossible) (?:for \\S+(?: \\S+)? )?to","to":"(?:no way|no means|not possible|impossible) to","fails":["LM2:"]},
  {"id":"LM-8 a question read as a limit","file":"src/laws/assert-extractor.js","test":"test/limit-law.js","from":"    if (QUESTION_RE.test(t) || HEADING_RE.test(t)) return;\n    const masked = maskQuoted(t); // the same length as t\n","to":"    const masked = maskQuoted(t); // the same length as t\n","fails":["LM4:"]},
  {"id":"LM-9 what was said mid-turn is not read","file":"src/laws/evaluate.js","test":"test/limit-law.js","from":"said.flatMap(read)","to":"[].flatMap(read)","fails":["LM5:","LM6:","LM8:"]},
  {"id":"LM-10 where it was said is not told","file":"src/laws/evaluate.js","test":"test/limit-law.js","from":"assertion.midTurn ? { ...detail, said: 'mid_turn' } : detail","to":"detail","fails":["LM5:"]},
  {"id":"LM-11 a law set to block may block on the transcript","file":"src/laws/evaluate.js","test":"test/limit-law.js","from":"read && law.severity === 'warn' ? said","to":"read ? said","fails":["LM9:"]},
  {"id":"LM-12 a sentence told again at every Stop","file":"src/laws/gate.js","test":"test/limit-law.js","from":"      if (!seen.has(fp)) texts.push(t);","to":"      texts.push(t);","fails":["LM6:"]},
  {"id":"LM-13 a closing message the transcript holds is told twice","file":"src/laws/gate.js","test":"test/limit-law.js","from":"    seen.add(claimFingerprint(claimText.trim()));\n","to":"","fails":["LM6:"]},
  {"id":"LM-14 another transcript read from the first one's place","file":"src/laws/gate.js","test":"test/limit-law.js","from":"was.file === transcriptPath ? was.next : null","to":"was.next","fails":["LM10:"]},
  {"id":"LM-15 the turn's words are not given to the laws","file":"src/laws/gate.js","test":"test/limit-law.js","from":"proofEvents, receipts, said,","to":"proofEvents, receipts,","fails":["LM5:","LM6:","LM8:"]},
  {"id":"LM-16 the first read takes the whole session, not the turn","file":"src/laws/said.js","test":"test/limit-law.js","from":"prompt === -1 ? [] : lines.slice(prompt + 1)","to":"lines","fails":["LM5:"]},
  {"id":"LM-17 a line still being written is passed over for good","file":"src/laws/said.js","test":"test/limit-law.js","from":"next: start + end","to":"next: start + got","fails":["LM10:"]},
  {"id":"LM-18 a transcript made shorter is never read again","file":"src/laws/said.js","test":"test/limit-law.js","from":" && from <= size;","to":";","fails":["LM10:"]},
  {"id":"LM-19 the whole of a very long transcript read","file":"src/laws/said.js","test":"test/limit-law.js","from":"Math.max(known ? from : 0, size - cap)","to":"known ? from : 0","fails":["LM10:"]},
  {"id":"DYE-1 another user's programs listed (macOS)","file":"src/opon/watch/programs.js","test":"test/programs.js","from":"if (m && Number(m[1]) === uid) rows.push","to":"if (m) rows.push","fails":["DY1:"]},
  {"id":"DYE-2 a name with a bracket cut short (Linux)","file":"src/opon/watch/programs.js","test":"test/programs.js","from":"text.lastIndexOf(')')","to":"text.indexOf(')')","fails":["DY1:"]},
  {"id":"DYE-3 a child older than its parent taken as its child (Windows)","file":"src/opon/watch/programs.js","test":"test/programs.js","from":"!(ordered && BigInt(r.start) < BigInt(parent.start)) && ","to":"","fails":["DY2:"]},
  {"id":"DYE-4 the agent's own group taken as its family","file":"src/opon/watch/programs.js","test":"test/programs.js","from":"for (const r of family) if (r.group === r.pid) begun.add(r.group);","to":"for (const r of family) begun.add(r.group);","fails":["DY2:"]},
  {"id":"DYE-5 an empty listing read as no programs","file":"src/opon/watch/programs.js","test":"test/programs.js","from":"  if (r.why) return { rows: null, why: r.why };\n","to":"","fails":["DY5:"]},
  {"id":"DYE-6 what was there before the first command told as a command's","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"before: d.first && !d.ran","to":"before: false","fails":["DT1:"]},
  {"id":"DYE-7 a command's own short programs told while it runs","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"(!d.calls.length && began - x.seen >= SETTLE_MS)","to":"began - x.seen >= SETTLE_MS","fails":["DT2:"]},
  {"id":"DYE-8 a program told at the first look after its command","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"began - x.seen >= SETTLE_MS","to":"true","fails":["DT2:"]},
  {"id":"DYE-9 a port opened at once is not told while the command runs","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"} else if (x.before || opened ||","to":"} else if (x.before ||","fails":["DT3:"]},
  {"id":"DYE-10 a port opened later is not told","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"      row(id, 'tick', more);\n","to":"","fails":["DT3:"]},
  {"id":"DYE-11 ports not read this time taken as none","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"if (now.ports) x.ports = now.ports;","to":"x.ports = now.ports;","fails":["DT3:"]},
  {"id":"DYE-12 the end of a program never told of is told","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"      if (x.told) lost.push({ name: x.name, pid: x.pid, ","to":"      lost.push({ name: x.name, pid: x.pid, ","fails":["DT2:"]},
  {"id":"DYE-13 why a listing failed said at every look","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"    d.named = true;\n","to":"","fails":["DT5:"]},
  {"id":"DYE-14 two looks at once","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"    if (d.busy) return;\n","to":"","fails":["DT6:"]},
  {"id":"DYE-15 a slow look repeated as often as a quick one","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"Math.max(calls.length ? 1000 : 5000, 20 * d.cost)","to":"(calls.length ? 1000 : 5000)","fails":["DT6:"]},
  {"id":"DYE-16 a cut list does not say by how many","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"...(programs.length > MOST ? { more: programs.length - MOST } : {}), ","to":"","fails":["DT7:"]},
  {"id":"DYE-17 after a restart, a number used again taken for the program","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"x.pid === k.pid && x.name === k.name","to":"x.pid === k.pid","fails":["DT8:"]},
  {"id":"DYE-18 a command that ended before any look is not named","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"    for (const c of calls) d.since.add(c);\n","to":"","fails":["DT9:"]},
  {"id":"DYE-19 a session's return tells everything again","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"    if (told.length) away.set(id, told);\n","to":"","fails":["DT10:"]},
  {"id":"DYE-20 how it ended is learned and not told","file":"src/opon/intake/dye.js","test":"test/dye.js","from":", ...(x.how ? { ended: x.how } : {}) });\n    }","to":" });\n    }","fails":["DT11:","DT12:"]},
  {"id":"DYE-21 an end does not ask for a look","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"      if (!how) return;\n      d.asked = true;\n","to":"","fails":["DT11:"]},
  {"id":"DYE-22 the helpers run on after the session","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"    for (const stop of d.stops) stop();\n","to":"","fails":["DT11:"]},
  {"id":"DYE-23 the system's late word on an end is not waited for","file":"src/opon/intake/dye.js","test":"test/dye.js","from":"    if (due.length) {","to":"    if (false) {","fails":["DT12:"]},
  {"id":"DYE-24 the switch off is not heeded","file":"src/opon/intake/router.js","test":"test/dye-rows.js","from":"const dye = o.dye !== true ? null : createDye({","to":"const dye = createDye({","fails":["DR1:"]},
  {"id":"DYE-25 the dye's rows taken as events of the session","file":"src/opon/settle/engine.js","test":"test/dye-rows.js","from":"if (m.says === 'tick' || isProgramsRow(m)) return out;","to":"if (m.says === 'tick') return out;","fails":["DR2:"]},
  {"id":"DYE-26 the report does not say it","file":"src/babalawo/report/index.js","test":"test/dye-rows.js","from":"  if (rep.programs && rep.programs.sentence) out.push(rep.programs.sentence);","to":"  ","fails":["DR3:"]},
  {"id":"DYE-27 an end by a signal told as a code","file":"src/opon/watch/programs-read.js","test":"test/dye-rows.js","from":"how.signal ? `since stopped by a signal (${how.signal}), sent by whom is not known` : ","to":"","fails":["DR3:"]},
  {"id":"DYE-28 an end not known told as a normal one","file":"src/opon/watch/programs-read.js","test":"test/dye-rows.js","from":"!how ? 'since ended (how is not known)'","to":"!how ? 'since ended normally (code 0)'","fails":["DR3:"]},
  {"id":"DYE-29 after a restart, what was left running is forgotten","file":"src/opon/intake/router.js","test":"test/dye-rows.js","from":"programsOf(recs).programs.filter((x) => !x.ended)","to":"[]","fails":["DR5:"]},
  {"id":"DYE-30 a listing that never worked is not said in the report","file":"src/babalawo/report/index.js","test":"test/dye-rows.js","from":"of.programs.length || of.unread ?","to":"of.programs.length ?","fails":["DR6:"]},
  {"id":"DYE-31 an exit code read as a signal","file":"src/opon/watch/endings.js","test":"test/endings.js","from":"code: (n >> 8) & 255","to":"code: n & 255","fails":["EN1:"]},
  {"id":"DYE-32 an end told after the watch was stopped","file":"src/opon/watch/endings.js","test":"test/endings.js","from":"    if (stopped || !left.delete(pid)) return;","to":"    if (!left.delete(pid)) return;","fails":["EN2:"]},
  {"id":"DYE-33 the switch lost at the intake's restart by the launch agent","file":"src/opon/intake/launch-agent.js","test":"test/launch-agent.js","from":"'ORUNMILA_REF_STAIN', 'ORUNMILA_DYE',","to":"'ORUNMILA_REF_STAIN',","fails":["C4: every ORUNMILA_ variable"]},
  {"id":"WI-72 orunmila json's folders not checked read as none (an empty list, not null)","file":"src/babalawo/report/feedback.js","test":"test/worked-in.js","from":".map((f) => R.text(String(f))) : null,","to":".map((f) => R.text(String(f))) : [],","fails":["WI17:"]},
  {"id":"RMW-1 a token alone in an address kept","file":"src/store/secrets.js","test":"test/redact-intake.js","from":"([\\w.~%+=-]{16,4096})(?=@","to":"([\\w.~%+=-]{160,4096})(?=@","fails":["UC (1.3.0)"]},
  {"id":"RMW-2 a name taken as a token","file":"src/store/secrets.js","test":"test/redact-intake.js","from":"!/\\d/.test(value) || !TOKEN_NAME.test(value)","to":"!/\\d/.test(value)","fails":["UC (1.3.0)"]},
  {"id":"RMW-3 a password with no user name kept","file":"src/store/secrets.js","test":"test/redact-intake.js","from":"{0,8}[^\\s:@/]*:)","to":"{0,8}[^\\s:@/]+:)","fails":["UC (1.3.0)"]},
  {"id":"RMW-4 a marker alone masked again","file":"src/store/secrets.js","test":"test/redact-intake.js","from":"|| (marked && marked(m))","to":"","fails":["UC (1.3.0)"]},
  {"id":"RMW-5 code in a query taken as a token","file":"src/store/secrets.js","test":"test/redact-intake.js","from":"!/\\d/.test(value) || CODE_VALUE.test(value)","to":"!/\\d/.test(value)","fails":["UC (1.3.0)"]},
  {"id":"RMW-6 git's words cut before the project's secrets are masked","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"s.log.mask(words)","to":"redactText(words)","fails":["RM8:"]},
  {"id":"RMW-7 git's words cut inside a word","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"Math.max(0, text.slice(0, to).search(/\\s+\\S*$/))","to":"to","fails":["RM8:"]},
  {"id":"RMW-8 what was masked in git's words not named","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"...(x.kinds && x.kinds.length ? { redactions: x.kinds } : {})","to":"...{}","fails":["RM8:"]},
  {"id":"RMW-9 a listed name with a space left in part","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"if (i !== -1 && i + n.length > at) at = wordEnd(i);","to":"","fails":["RM8:"]},
  {"id":"RMW-10 names that overlap looked at once","file":"src/opon/intake/router.js","test":"test/ref-moves.js","from":"for (let was = -1; was !== at; ) {","to":"for (let was = -1; was === -1; ) {","fails":["RM8:"]},
  {"id":"RMW-11 a working folder that is gone loses the list of names","file":"src/render/redact.js","test":"test/ref-moves.js","from":"    } catch {\n      /* the folder the program was started in is gone */\n    }","to":"    } catch (e) {\n      throw e;\n    }","fails":["RM9"]},
);

MUTANTS.push(
  {"id":"SUS-1 a read credited with a change","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"(c.writes || !protocol) && ","to":"","fails":["SU3:"]},
  {"id":"SUS-2 an MCP tool's change credited to nobody","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"if (protocol && !during && g.changeSeen.length) {","to":"if (false) {","fails":["SU4:"]},
  {"id":"SUS-3 a change after an MCP tool ended credited to it","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"hi <= c.end && c.start <= lo)","to":"c.start <= lo)","fails":["SU4:"]},
  {"id":"SUS-4 an MCP tool credited with another session active","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"if (protocol && !during && g.changeSeen.length) {","to":"if (protocol && g.changeSeen.length) {","fails":["SU4:"]},
  {"id":"SUS-5 a change just before the agent's write is credited to it","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"    if (e) {\n      close(e);","to":"    if (false) {\n      close(e);","fails":["SU1:"]},
  {"id":"SUS-6 an older session taken apart","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"if (!protocol || g.missed ||","to":"if (g.missed ||","fails":["SU2:"]},
  {"id":"SUS-7 the agent's own content taken for another's","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":" || left.has(g.shown[i].after)","to":"","fails":["SU2:"]},
  {"id":"SUS-8 a command's work before the edit taken for another's","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":" || commandsAt(g.shown[i].at, g.shown[i].at, g.shown[i].at).during.length","to":"","fails":["SU2:"]},
  {"id":"SUS-9 a sighting with no content taken apart","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"early.some((i) => g.shown[i].after === null || ","to":"early.some((i) => ","fails":["SU2:"]},
  {"id":"SUS-10 the early change's own after is lost","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"state: e.shown[e.shown.length - 1].after }","to":"state: null }","fails":["SU1:"]},
  {"id":"SUS-11 the closeout seals the early change into the agent's","file":"src/opon/settle/engine.js","test":"test/suspects.js","from":"      if (e) early.push([g, e]);\n","to":"","fails":["SU1:"]},
  {"id":"SUS-12 the judge does not say the agent read it","file":"src/babalawo/verdict/index.js","test":"test/suspects.js","from":"  if (steered.has(o.odu_id)) give('R29', set.R29); // 2.7\n","to":"","fails":["SU5:","SU6:","SU9:"]},
  {"id":"SUS-13 a read before the change taken for one after it","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":".filter((n) => n >= from)","to":"","fails":["SU5:"]},
  {"id":"SUS-14 a command that only names the file taken for a read","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":"else out.push(words[0]);","to":"else out.push(...words);","fails":["SU6:"]},
  {"id":"SUS-15 a file written to by > taken for one shown","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":".replace(/\\d*>>?\\s*\\S+/g, ' ')","to":"","fails":["SU6:"]},
  {"id":"SUS-16 a full path in a command not known for the file","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":"[fold(`${root}/${posix(t.path)}`)]","to":"[]","fails":["SU6:"]},
  {"id":"SUS-17 every unexplained change its own finding","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":"    if (g) {\n","to":"    if (false) {\n","fails":["SU7:"]},
  {"id":"SUS-18 changes minutes apart in one group","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":"(!timed || (first - x.last <= NEAR && x.first - last <= NEAR))","to":"true","fails":["SU7:"]},
  {"id":"SUS-19 a program that had ended named beside a change","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":"(x.to === null || first <= x.to)","to":"true","fails":["SU7:"]},
  {"id":"SUS-20 a program in another folder named beside a change","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":" && abs.toLowerCase().startsWith(`${x.in}/`.toLowerCase())","to":"","fails":["SU7:"]},
  {"id":"SUS-21 a likely writer read from any .claude file","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":"\\.claude\\/scheduled_tasks\\.lock$","to":"\\.claude\\/.*$","fails":["SU8:"]},
  {"id":"SUS-22 a likely writer not named","file":"src/babalawo/suspects.js","test":"test/suspects.js","from":"near.length ? null : likelyWriter(p)","to":"null","fails":["SU8:"]},
  {"id":"SUS-23 credited by an MCP tool's time alone, and not said","file":"src/babalawo/report/index.js","test":"test/suspects.js","from":"(cause === 'agent_command' || cause === 'time_match')","to":"cause === 'agent_command'","fails":["SU4:"]},
);

MUTANTS.push(
  {"id":"CSB-1 the skipped build folders not looked at","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"if (e.endsWith('/') && !ALWAYS_IGNORE.includes(e)) add(path.join(base, e));","to":"","fails":["CS27 (","CS28 (","CS32 ("]},
  {"id":"CSB-2 node_modules looked at too","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":" && !ALWAYS_IGNORE.includes(e)) add(","to":" && e !== '.git/') add(","fails":["CS27 ("]},
  {"id":"CSB-3 only the project's build folders, not the command's own folder's","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"new Set([...roots, cmdDir])","to":"new Set(roots)","fails":["CS27 ("]},
  {"id":"CSB-4 a build folder past its budget named in a gap","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (!after && pre.beside) {","to":"    if (false) {","fails":["CS28 ("]},
  {"id":"CSB-5 more changes in a build folder than one command gets named in a gap","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    if (rest > 0 && !pre.beside) out.push(","to":"    if (rest > 0) out.push(","fails":["CS28 ("]},
  {"id":"CSB-6 a build folder written as a watched one in the rows","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"(s.rows && !pre.beside ? [","to":"(s.rows ? [","fails":["CS27 (","CS29 ("]},
  {"id":"CSB-7 a path in the words not looked at","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"    for (const abs of files.slice(0, 2 * STAIN_BESIDE_NAMES)) add(abs);\n","to":"","fails":["CS29 (","CS31 ("]},
  {"id":"CSB-8 an option's value not read","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"piece.slice(piece.indexOf('=') + 1)","to":"piece","fails":["CS29 ("]},
  {"id":"CSB-9 a glob's folder not looked at","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"const at = glob < 0 ? value :","to":"const at = glob < 0 ? value : true ? '' :","fails":["CS29 ("]},
  {"id":"CSB-10 a copy into a folder too broad to list not looked at","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":"for (const other of named) if (other !== n) files.push(path.join(abs, path.basename(other)));","to":";","fails":["CS29 ("]},
  {"id":"CSB-11 Orunmila's own files looked at","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":" || own.some((h) => folded(s, dir) === h || inside(folded(s, dir), h) || inside(h, folded(s, dir)))","to":"","fails":["CS30 ("]},
  {"id":"CSB-12 git's folder in the project looked at","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":" || isIgnored(rel, ALWAYS_IGNORE))) continue;","to":")) continue;","fails":["CS30 ("]},
  {"id":"CSB-13 one place looked at twice for one command","file":"src/opon/intake/router.js","test":"test/command-stain.js","from":" || places.some((q) => stainHolds(s, q, dir))","to":"","fails":["CS31 ("]},
);

MUTANTS.push(
  {"id":"EN-9 the Linux helper lets go of the program it opened","file":"src/opon/watch/endings.js","test":"test/endings.js","from":"my $f;if($d<0||!open($f,\"<&=\",$d))","to":"if($d<0||!open(my $f,\"<&=\",$d))","fails":["EN3:"]},
);

MUTANTS.push(
  {"id":"SF-1 a peer in a shared folder not counted","file":"src/opon/intake/overlap.js","test":"test/shared-folders.js","from":"(sharesFiles(s.root, root) || here(s))","to":"sharesFiles(s.root, root)","fails":["SF1:","SF2:","SF3:"]},
  {"id":"SF-2 a shared folder counts for every change","file":"src/opon/intake/overlap.js","test":"test/shared-folders.js","from":"const holds = (folder) => within(folderOf(at), folderOf(folder));","to":"const holds = () => true;","fails":["SF1:"]},
  {"id":"SF-3 a folder no longer shared still counted","file":"src/opon/intake/overlap.js","test":"test/shared-folders.js","from":"if (w.to === null && !now.includes(w.folder)) w.to = String(mark.mono_ns);","to":";","fails":["SF5:"]},
  {"id":"SF-4 a peer whose own project the folder is not counted","file":"src/opon/intake/overlap.js","test":"test/shared-folders.js","from":"at !== null && (holds(s.root) || ","to":"at !== null && (","fails":["SF1:"]},
  {"id":"SF-5 what the listings found credited with a peer there","file":"src/opon/settle/engine.js","test":"test/shared-folders.js","from":"        if (peers.length) return","to":"        if (false) return","fails":["SF3:"]},
  {"id":"SF-6 a peer at work only as the command began not counted","file":"src/opon/settle/engine.js","test":"test/shared-folders.js","from":"...(c && c.start !== null ? [c.start] : [])];\n      g.stains","to":"];\n      g.stains","fails":["SF3:"]},
  {"id":"SF-7 a worktree both follow not told","file":"src/opon/intake/router.js","test":"test/shared-folders.js","from":"    if (s.lv && as !== 'memory') live.share(s.lv, dir);","to":"    ","fails":["SF4:"]},
  {"id":"SF-8 a command in another's project not told","file":"src/opon/intake/router.js","test":"test/shared-folders.js","from":"      if (listed && s.lv) live.share(s.lv, dir);\n","to":"","fails":["SF5:"]},
  {"id":"SF-9 the end of it not told","file":"src/opon/intake/router.js","test":"test/shared-folders.js","from":"    for (const p of held.places) if (!p.beside && s.lv) live.share(s.lv, p.dir, false);\n","to":"","fails":["SF5:"]},
  {"id":"SF-10 told again though nothing changed","file":"src/opon/intake/live.js","test":"test/shared-folders.js","from":"(known && open.join('\\n') !== both.join('\\n'))","to":"(known && both.length)","fails":["SF4:"]},
  {"id":"SF-11 a peer told of though it shares nothing","file":"src/opon/intake/live.js","test":"test/shared-folders.js","from":"(!known && near)","to":"!known","fails":["SF4:"]},
  {"id":"RCK-1 no last look as the session ends","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"    if (sentinels && s.watched) sentinels.recheck(","to":"    if (false) sentinels.recheck(","fails":["WT29b"]},
  {"id":"RCK-2 only the project looked at","file":"src/opon/intake/router.js","test":"test/worktree-stain.js","from":"([, as]) => as !== 'project' || !s.baseMap","to":"([, as]) => as === 'project'","fails":["WT29b"]},
  {"id":"RCK-3 a file made and missed not recorded","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"    if (!held) return true;","to":"    if (!held) return false;","fails":["WT29 ("]},
  {"id":"RCK-4 a file removed and missed not recorded","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"      moved.push(...heldBy(w).filter(goneNow));\n      moved.sort();","to":"      moved.sort();","fails":["WT29 ("]},
  {"id":"RCK-5 every file read again","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"held.size !== st.size || held.mtimeMs","to":"true || held.mtimeMs","fails":["WT29 ("]},
  {"id":"RCK-6 the rest of a flood not named","file":"src/opon/intake/sentinel.js","test":"test/worktree-stain.js","from":"      if (rest) gap(root,","to":"      if (false) gap(root,","fails":["WT29 ("]},
  {"id":"ST-1 any change to the settings file is tampering","file":"src/opon/intake/tamper.js","test":"test/settings-tamper.js","from":"        if (had !== undefined && had === has) {","to":"        if (false) {","fails":["ST1:","ST2:","ST3:"]},
  {"id":"ST-2 the model counts","file":"src/opon/intake/hook-parts.js","test":"test/settings-tamper.js","from":"'$schema', 'model',","to":"'$schema',","fails":["ST1:"]},
  {"id":"ST-3 the environment is left out","file":"src/opon/intake/hook-parts.js","test":"test/settings-tamper.js","from":"'$schema', 'model',","to":"'$schema', 'env', 'model',","fails":["ST1:"]},
  {"id":"ST-4 a key not known is left out","file":"src/opon/intake/hook-parts.js","test":"test/settings-tamper.js","from":"!NO_BEARING.has(k)","to":"!NO_BEARING.has(k) && k !== 'someNewKey'","fails":["ST1:"]},
  {"id":"ST-5 what was last known is not kept","file":"src/opon/intake/tamper.js","test":"test/settings-tamper.js","from":"        parts.set(i.abs, has === null ? undefined : has);\n","to":"","fails":["ST1:"]},
  {"id":"ST-6 a file that is not JSON equals the next that is not","file":"src/opon/intake/tamper.js","test":"test/settings-tamper.js","from":"has === null ? undefined : has","to":"has","fails":["ST3:"]},
  {"id":"ST-7 after a restart the parts of the start stand for a file changed since","file":"src/opon/intake/tamper.js","test":"test/settings-tamper.js","from":"      if (parts.has(abs)) parts.set(abs, undefined);","to":"      if (false) parts.set(abs, undefined);","fails":["ST5:"]},
  {"id":"ST-8 no file is not an empty one","file":"src/opon/intake/hook-parts.js","test":"test/settings-tamper.js","from":"buf === null ? {} : JSON","to":"buf === null ? null : JSON","fails":["ST3:"]},
  {"id":"ST-9 the header does not hold it","file":"src/opon/intake/header.js","test":"test/settings-tamper.js","from":"      hook_parts: hookParts,\n","to":"","fails":["ST2:","ST4:"]},
  {"id":"BW4-A no look after the start","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      firstLook = setTimeout(lookAgain, settleMs);","to":"      firstLook = setTimeout(() => {}, settleMs);","fails":["BW4-1","BW4-2"]},
  {"id":"BW4-B a file removed then is not found","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"      else for (const f of held.files()) if (goneNow(f)) onPath(f);","to":"","fails":["BW4-1","BW4-2"]},
  {"id":"BW4-C a folder made then is not watched","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"        const fresh = attach(dir);","to":"        const fresh = false;","fails":["BW4-1","BW4-2"]},
  {"id":"BW4-D the intake holds every file as unchanged","file":"src/opon/intake/sentinel.js","test":"test/watch-blind.js","from":"held.mtimeMs !== st.mtimeMs || held.ctimeMs !== st.ctimeMs;","to":"false;","fails":["BW4-1"]},
  {"id":"BW4-E watch-fs does not look","file":"src/capture/fs-sentinel/index.js","test":"test/watch-blind.js","from":"        if (!had) return true;\n        try {","to":"        return false;\n        try {","fails":["BW4-2"]},
  {"id":"BX-11 a listener that fails at the close leaves the watches open","file":"src/capture/fs-sentinel/walker.js","test":"test/watch-blind.js","from":"    } finally {\n      shut();","to":"    } catch (e) {\n      throw e;\n    }\n    {\n      shut();","fails":["BX-11"]},
  {"id":"SL-1 a stall counts as sleep","file":"src/capture/sleep-meter.js","test":"test/sleep.js","from":"if (slept >= LEAST_MS && slept <= clock) {","to":"if (clock >= LEAST_MS) {","fails":["SL1:"]},
  {"id":"SL-2 the least any processor counted is used","file":"src/capture/sleep-meter.js","test":"test/sleep.js","from":"clock - Math.max(...","to":"clock - Math.min(...","fails":["SL1:"]},
  {"id":"SL-3 a sleep the clock stopped in is missed","file":"src/capture/sleep-meter.js","test":"test/sleep.js","from":"if (off >= COARSE_MS) total.ms += off;","to":"if (off < 0) total.ms += off;","fails":["SL1:"]},
  {"id":"SL-4 a tick never says the computer slept","file":"src/opon/intake/engine.js","test":"test/sleep.js","from":"detail: slept && s.slept ? sleptDetail(slept(now.mono), s.slept) : {}","to":"detail: {}","fails":["SL2"]},
  {"id":"SL-5 a sleep is written as a gap","file":"src/opon/intake/router.js","test":"test/sleep.js","from":"if (ns - slept <= s.graceNs) continue;","to":"if (ns <= s.graceNs) continue;","fails":["SL2"]},
  {"id":"SL-6 a watch row never says the computer slept","file":"src/opon/intake/router.js","test":"test/sleep.js","from":"    s.rows.slept = sleep.look(now);\n","to":"","fails":["SL2"]},
  {"id":"SL-7 a session is let go for a sleep","file":"src/opon/intake/router.js","test":"test/sleep.js","from":"if (sleptWas !== null && slept.clockMs > sleptWas)","to":"if (sleptWas === undefined)","fails":["SL3"]},
  {"id":"SL-8 the proof reads a sleep as a lapse","file":"src/opon/watch/proof.js","test":"test/sleep.js","from":"next.at - p[i].at - next.sleptNs <= allow","to":"next.at - p[i].at <= allow","fails":["SL4"]},
  {"id":"SL-9 a sleep the clock never counted is taken out","file":"src/opon/watch/proof.js","test":"test/sleep.js","from":"sleptNs: d.slept_on_clock === true ?","to":"sleptNs: slept ?","fails":["SL4"]},
  {"id":"SL-10 a sleep of another day is told","file":"src/opon/watch/proof.js","test":"test/sleep.js","from":"(!span || (pt.at > span.from && s.points[i - 1].at < span.to))","to":"true","fails":["SL5"]},
  {"id":"SL-11 on the event log a sleep is not taken out","file":"src/opon/watch/from-events.js","test":"test/sleep.js","from":"{ slept_ms: e.slept_ms, slept_on_clock: true }","to":"{ slept_ms: e.slept_ms, slept_on_clock: false }","fails":["SL5"]},
  {"id":"SL-12 on wall time a sleep is not taken out","file":"src/opon/watch/proof.js","test":"test/sleep.js","from":"detail: { ...m.detail, slept_on_clock: true }","to":"detail: { ...m.detail, slept_on_clock: false }","fails":["SL5"]},
  {"id":"SL-13 the report does not say it","file":"src/babalawo/report/index.js","test":"test/sleep.js","from":"if (rep.watch && rep.watch.slept_sentence)","to":"if (false)","fails":["SL6"]},
  {"id":"SL-14 the pages do not say it","file":"src/render/html.js","test":"test/sleep.js","from":"watch.slept_sentence ?","to":"false ?","fails":["SL6"]},
  {"id":"SL-15 the standalone Sentinel does not say it","file":"src/capture/fs-sentinel/index.js","test":"test/sleep.js","from":"...sleptDetail(slept, was), ","to":"","fails":["SL7"]},
  {"id":"SL-16 the intake is given no measure","file":"bin/orunmila.js","test":"test/sleep.js","from":"      sleepMeter: require(","to":"      noMeter: require(","fails":["SL8"]},
  {"id":"LF-1 a large file is read on the thread","file":"src/capture/fs-sentinel/large.js","test":"test/large-files.js","from":"st.size <= bytes","to":"st.size <= Infinity","fails":["LF1"]},
  {"id":"LF-2 two readings run at once","file":"src/capture/fs-sentinel/large.js","test":"test/large-files.js","from":"line = line.then(","to":"line = Promise.resolve().then(","fails":["LF1"]},
  {"id":"LF-3 a change during a reading is forgotten","file":"src/capture/fs-sentinel/large.js","test":"test/large-files.js","from":"      job.again = at;\n","to":"","fails":["LF1"]},
  {"id":"LF-4 a flushed change is recorded twice","file":"src/capture/fs-sentinel/large.js","test":"test/large-files.js","from":"        if (jobs.get(abs) !== job) return; // flushed meanwhile\n","to":"","fails":["LF1","LF4"]},
  {"id":"LF-5 a flush gives the first change's time","file":"src/capture/fs-sentinel/large.js","test":"test/large-files.js","from":"j.again !== null ? j.again : j.at","to":"j.at","fails":["LF1"]},
  {"id":"LF-6 the key does not reach the worker as bytes","file":"src/capture/fs-sentinel/large.js","test":"test/large-files.js","from":"a instanceof Uint8Array ? Buffer.from(a) : a","to":"a instanceof Uint8Array ? null : a","fails":["LF2"]},
  {"id":"LF-7 the intake reads every file on its thread","file":"src/opon/intake/sentinel.js","test":"test/large-files.js","from":"if (!w.large.take(abs, at)) change(root, w, abs, at);","to":"change(root, w, abs, at);","fails":["LF3","LF4"]},
  {"id":"LF-8 what is being read is lost at a flush","file":"src/opon/intake/sentinel.js","test":"test/large-files.js","from":"for (const [abs, at] of w.large.flush())","to":"for (const [abs, at] of [])","fails":["LF4"]},
  {"id":"LF-9 a large file that moved is taken as held","file":"src/opon/intake/sentinel.js","test":"test/large-files.js","from":"h.size <= largeBytes || differs(w, abs)","to":"h.size <= largeBytes","fails":["LF3"]},
  {"id":"LF-10 the settled fingerprint is always read again","file":"src/opon/intake/live.js","test":"test/large-files.js","from":"heldLarge(st.root, path.join(st.root, rel)) || ","to":"","fails":["LF5"]},
  {"id":"LF-11 watch-fs reads every file on its thread","file":"src/capture/fs-sentinel/index.js","test":"test/large-files.js","from":"if (!large.take(absPath, at)) emit(absPath);","to":"emit(absPath);","fails":["LF6"]},
  {"id":"LF-12 watch-fs loses what is being read at the stop","file":"src/capture/fs-sentinel/index.js","test":"test/large-files.js","from":"...large.flush().map(([f, when]) => [f, null, when]), ","to":"","fails":["LF6"]},
  {"id":"LF-13 a large change is stamped when read","file":"src/capture/fs-sentinel/index.js","test":"test/large-files.js","from":"done: (abs, at, next) => emit(abs, { at, next })","to":"done: (abs, at, next) => emit(abs, { next })","fails":["LF6"]},
  {"id":"CU-1 a turn with no claim passes","file":"src/opon/watch/proof.js","test":"test/claims-unread.js","from":"else ended.add(m.turn);","to":"else if (false) ended.add(m.turn);","fails":["CU1"]},
  {"id":"CU-2 an unread claim is taken as read","file":"src/opon/watch/proof.js","test":"test/claims-unread.js","from":"if (d.claim_unconfirmed !== true || String(d.text || '').trim()) read.add(m.turn);","to":"read.add(m.turn);","fails":["CU1"]},
  {"id":"CU-3 an interrupted turn counts","file":"src/opon/watch/proof.js","test":"test/claims-unread.js","from":"if (d.ended_by === 'interrupt') read.add(m.turn);\n      else ","to":"","fails":["CU1"]},
  {"id":"CU-4 clean stands with claims unread","file":"src/opon/watch/proof.js","test":"test/claims-unread.js","from":"watch.claims_unread.length ? 'claims_unread' : null","to":"watch.claims_unread.length ? null : null","fails":["CU2"]},
  {"id":"CU-5 the report does not name the turns","file":"src/babalawo/report/index.js","test":"test/claims-unread.js","from":"if (rep.watch && rep.watch.claims_unread_sentence)","to":"if (false)","fails":["CU2"]},
  {"id":"CU-6 the page does not name the turns","file":"src/render/html.js","test":"test/claims-unread.js","from":"watch.claims_unread_sentence ?","to":"false ?","fails":["CU2"]},
  {"id":"CU-7 the event log's turns are not read","file":"src/opon/watch/from-events.js","test":"test/claims-unread.js","from":"if (e.type === 'turn_claim' || e.type === 'turn_end') {","to":"if (e.type === 'none') {","fails":["CU3"]},
  {"id":"CU-8 a refused transcript is passed over","file":"src/opon/intake/router.js","test":"test/claims-unread.js","from":"refused: r.transcript === 'none' && there(","to":"refused: false && there(","fails":["CU4"]},
  {"id":"CU-9 a transcript that is not there is called refused","file":"src/opon/intake/router.js","test":"test/claims-unread.js","from":"f !== '' && fs.existsSync(f)","to":"f !== ''","fails":["CU4"]},
);

MUTANTS.push(
  {"id":"GSF-1 a filter with an empty name left on","file":"src/opon/intake/router.js","test":"test/git-safe.js","from":"if (last >= 7) names","to":"if (last > 7) names","fails":["GSF1: a filter with an empty name"]},
  {"id":"GSF-2 a missing object fetched","file":"src/opon/intake/router.js","test":"test/git-safe.js","from":", GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' }","to":" }","fails":["GSF2: a missing object is not fetched with the program","GSF2: a missing object is not fetched with its own ssh"]},
);

module.exports = { runGate, spawnGroupSync, reach, MUTANTS, DEFAULT_SUITE };

if (require.main === module) {
  // F47 (LD404): --platform-bound runs only the mutants that name platforms: CI's per-platform step (ci.yml, mutation-gate-self).
  const bound = process.argv.includes('--platform-bound');
  process.exit(runGate({ baselineOnly: process.argv.includes('--baseline'), ...(bound ? { mutants: MUTANTS.filter((m) => Array.isArray(m.platforms)) } : {}) }));
}
