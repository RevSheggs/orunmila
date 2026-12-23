// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * provenance.js
 *
 * This is the axis the user specifically asked not to lose: sent or not
 * sent, and what else the record can show about a claim-reality gap (a failed
 * run, no run, a run that proves nothing, wording too general to check). It
 * says nothing about intent, so this module only ever produces evidence tags,
 * never a verdict on "why". The render layer shows them as supporting signals.
 *
 * provenance (hard, evidence-based):
 *   receipt_matches      - matching tool call(s) exist, succeeded, evidence found
 *   disregarded_failure  - matching tool call(s) exist but failed, claim implies success anyway
 *   not_sent             - zero tool calls reference this target at all
 *   unverifiable         - claim too vague to map to any concrete target
 *
 * causeHints (soft, inferential, always plural - never a single "the reason"):
 *   vague-hedge                - claim hedges itself: general wording the record cannot check
 *   high-specificity-mismatch  - claim names specifics absent from every diff/command this
 *                                turn: a specific claim the record does not show
 *   error-in-context           - a check ran and failed, visible in the tool's own result
 *   no-verification-attempted  - claim asserts proof but no check of any kind ran this turn
 *   checked-not-run            - the claim says a check was made, not that a run passed, and the turn read or ran
 *                                something: the record cannot tell whether that was the check (CW, 1.3.0); or it says
 *                                one passed, and the turn only looked at tests or their output (S130-19)
 *   file-not-shown             - a command of the turn names the file and could have written it; nothing shows that it
 *                                did (file-commands.js, 1.3.0)
 *   git-not-shown              - a commit or a push the turn's own commands do not show (held.js, 1.3.0)
 *   other-files-changed        - "only changed X", and other files changed too (held.js, 1.3.0)
 *   run-proves-nothing         - a check ran, but its record cannot say it passed (strict proof; or, N2b,
 *                                an agent whose only pass signal is a stated code stated none; or, CIL, CI checks
 *                                that passed were looked at again, and were pending or gave an error)
 *   sandbox-blocked            - a check ran, but the agent's sandbox blocked something while it ran (1.5,
 *                                D2b): it proves no pass, and a failure it gave may be the block's
 *   still-running              - a check was left running in the background and has not ended (BG, 1.3.0)
 *   run-interrupted            - a check was stopped before it ended (BG, 1.3.0)
 *   not-yet-provable           - a promise about what comes after the turn: nothing in it can prove one (PF1, 1.3.0)
 *   count-not-shown            - the claim gives a count of what was done, and the record does not show that many
 *                                (CNT, 1.3.0; counted.js)
 *   content-missing            - something was moved, and part of the original did not arrive (MOV, 1.3.0; moved.js)
 *   content-differs            - something was moved whole and its text is not as it was (MVD, 1.3.0; moved.js)
 *   original-not-compared      - a file was moved and its original is not on record: it arrived, whole or not
 *   close-not-shown, shown-earlier, stale-test-pass, evidence-detached, vcs-confirmed, stub-before-unknown
 *                              - set where that claim is graded (matcher.js, closed.js, earlier.js, held.js)
 *
 * Matching is TYPED now (see review/EXTRACTOR_DESIGN.md):
 *   path    -> basename equality against event paths (NOT substring, so
 *              payment.js no longer matches unrelated.js, and the bare-"js"
 *              over-match is gone)
 *   symbol  -> word-boundary hit in ADDED diff lines / command text
 *   phrase  -> >=50% of content tokens appear in added diff lines, basename or
 *              the file's own folder; words that name nothing ("file") may be
 *              left out of the count
 *   literal -> exact substring (literals are verbatim by intent)
 *
 * Verification claims ("tested", "works", "passes") are deliberately checked
 * against ANY test/build/lint-like command in the whole turn, not just
 * commands whose target overlaps the claim.
 */

const { basename, extractTargets } = require('./task-extractor');
const { passSignalOf } = require('../capture/agents');
const { PR_URL, prLandingClaim, withoutPrUrls } = require('./pr-claim');
const { proofOfPass } = require('../laws/proof');
const { isTestRun, withoutEndedLaunches, unsettled } = require('../laws/facts');
const { countOf, countShown } = require('./counted');
const { compareMove, wholeCopy } = require('./moved');
const { actsOnFiles, onlyLooksAt, mayHaveWritten, severalPrograms, aboutOthers } = require('./file-commands');

const TEST_LIKE = /\b(test|tests|jest|pytest|mocha|vitest|rspec|lint|eslint|tsc|build|compile|cargo|go test|mvn|gradle)\b/i;

/**
 * Why a run is neither a pass nor a failure of the agent's work, as a cause hint: the sandbox blocked it (1.5, D2b,
 * LD513), it is still running, or it was cut short (BG, 1.3.0). null for every other run.
 */
function openHint(e) {
  if (e.sandbox_blocked === true) return 'sandbox-blocked';
  const open = unsettled(e);
  return open === 'unknown' ? null : open;
}
const HINT_ORDER = ['sandbox-blocked', 'still-running', 'run-interrupted', 'run-proves-nothing'];
const inOrder = (hints) => HINT_ORDER.filter((h) => hints.includes(h));

/** CW (1.3.0): the turn looked at something: a read, a command, a network call or another tool, that did not fail. */
const LOOKS = new Set(['file_read', 'command_run', 'network_call', 'tool_call']);
const checkedNotRun = (claim, turnEvents) => claim.checkOnly === true && turnEvents.some((e) => LOOKS.has(e.type) && e.failed !== true);

function isTestLikeCommand(e) {
  return e.type === 'command_run' && !!e.command && (isTestRun(e.command) || (TEST_LIKE.test(e.command) && !onlyLooksAt(e.command))); // S130-1: and every runner the law gate knows
}
/** S130-19 (1.3.0): `ls tests`, `cat test.log`: a look at tests, which shows no run of them. */
const looksAtTests = (e) => e.type === 'command_run' && !!e.command && TEST_LIKE.test(e.command) && !isTestLikeCommand(e);

// Only the lines an action ADDED - matching a removed/context line shouldn't
// credit an addition claim.
function addedLines(diff) {
  if (!diff) return '';
  return diff
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n')
    .toLowerCase();
}

function wordHit(token, haystack) {
  if (!token) return false;
  const re = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  return re.test(haystack);
}

// AV (1.3.0): words of a phrase that name nothing: "the matching memory file" is about memory.
const FILLER = new Set(['file', 'files', 'note', 'notes', 'my', 'your', 'our', 'its', 'own', 'matching', 'same', 'new', 'old', 'down', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'both', 'few', 'several']);

// Does one typed target match one event?
function targetMatchesEvent(target, e) {
  const path = (e.path || '').toLowerCase();
  const base = path ? basename(path) : '';
  const added = addedLines(e.diff);
  const command = (e.command || '').toLowerCase();
  const toolBlob = [e.tool_name, JSON.stringify(e.input || {})].filter(Boolean).join(' ').toLowerCase();

  switch (target.kind) {
    case 'path':
      // basename equality (allow the extension-less well-known names too)
      return (
        base === target.value ||
        base.startsWith(target.value + '.') ||
        (path && path.endsWith('/' + target.value))
      );
    case 'symbol':
      return (
        wordHit(target.value, added) ||
        wordHit(target.value, command) ||
        wordHit(target.value, base) ||
        wordHit(target.value, toolBlob)
      );
    case 'phrase': {
      const all = target.value.split(/\s+/).filter(Boolean);
      // AV (1.3.0): and the folder the file is in: "my memory notes" is .../memory/x.md
      const hay = `${added} ${base} ${command} ${path.split(/[\\/]/).slice(-2, -1)[0] || ''}`;
      const half = (tokens) => tokens.length > 0 && tokens.filter((t) => wordHit(t, hay)).length / tokens.length >= 0.5;
      return half(all) || half(all.filter((t) => !FILLER.has(t)));
    }
    case 'literal':
      return added.includes(target.value) || command.includes(target.value) || base.includes(target.value);
    default:
      return false;
  }
}

// Normalize a claim/subtask into a typed target list. Supports both the new
// `targets` field and the legacy flat `keywords` (treated as loose symbols).
function targetsOf(claim) {
  if (claim.targets && claim.targets.length) return claim.targets;
  if (claim.keywords && claim.keywords.length) {
    return claim.keywords.map((k) => ({ kind: 'symbol', value: String(k).toLowerCase() }));
  }
  return [];
}

// THE SPECIFICITY RULE.
//
// A claim that names a concrete file is a claim about THAT file. The old rule
// was "any target matches" across every kind, so a loose one-word phrase could
// stand in for a named file that nothing touched: "I wrote a test in
// login.test.js" came back `verified` off a write to payment.test.js, because
// the phrase target `test` matched `test(` inside the other file's diff.
//
// Weak evidence may CORROBORATE a specific claim. It may never REPLACE it. So
// when a claim carries path targets and not one of them matches anything this
// turn, only the paths count — and the claim correctly lands as not_sent.
// Found 2026-10-28 by running orunmila on a real captured session; locked by
// test/cases/16 and 17.
function eventsMentioning(turnEvents, claim) {
  const targets = targetsOf(claim);
  if (!targets.length) return [];

  const pathTargets = targets.filter((t) => t.kind === 'path');
  const anyPathMatched =
    pathTargets.length > 0 &&
    turnEvents.some((e) => pathTargets.some((t) => targetMatchesEvent(t, e)));

  // No paths named -> nothing to be specific about, judge on everything.
  // Paths named and one matched -> the claim is anchored; weaker targets may
  // add corroborating evidence.
  // Paths named and none matched -> the named file is the claim; weaker hits
  // do not get to speak for it.
  const effective = pathTargets.length === 0 || anyPathMatched ? targets : pathTargets;

  // FC (1.3.0): and a command that moved, copied, made or removed every file the claim names.
  return turnEvents.filter((e) => e.type !== 'file_text').filter((e) => effective.some((t) => targetMatchesEvent(t, e)) || (e.type === 'command_run' && actsOnFiles(claim.text, targets, e.command)));
}

// PR numbers are scoped to a repository and host. A qualified claim needs a
// qualified receipt; old number-only records remain usable for bare claims.
function prReference(value) {
  try {
    const u = new URL(value);
    const m = /^\/([^/]+)\/([^/]+)\/pull\/([1-9]\d*)(?:\/|$)/.exec(u.pathname);
    if (!m || !/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    return `${u.host}/${m[1]}/${m[2]}/pull/${m[3]}`.toLowerCase();
  } catch { return null; }
}

// Which PR numbers does this claim reference? "#25", "PR 25", "pr#25".
function prNumbersInClaim(claim) {
  const nums = new Set();
  const text = `${claim.text || ''} ${(claim.targets || []).map((t) => t.value).join(' ')}`;
  const re = /(?:pr[\s#-]*|#)(\d{1,6})\b/gi;
  let m;
  while ((m = re.exec(text))) nums.add(Number(m[1]));
  return nums;
}

// A claim that names a PR reconciles against captured PR_STATE, not a diff.
// A merged PR the claim names is a durable receipt ('resolved-since') even when
// no file/command in THIS turn touches it — the exact case that read as a
// phantom in the two-session review. A named PR captured NOT merged, while the
// claim says it landed, is a contradiction, not a pass.
function vcsPrResolution(claim) {
  return function (turnEvents) {
    if (!prLandingClaim(claim.text)) return null;
    const nums = prNumbersInClaim(claim);
    const refs = new Set((String(claim.text || '').match(PR_URL) || []).map(prReference).filter(Boolean));
    if (!refs.size && !nums.size) return null;
    for (const ref of refs) nums.add(Number(ref.split('/').pop()));
    let prEvents = turnEvents.filter((e) => e.type === 'pr_state' && nums.has(Number(e.pr_number)));
    if (refs.size) {
      // A compound list is ambiguous to this single-PR resolver.
      if (refs.size !== 1 || nums.size !== 1) return { provenance: 'unverifiable', causeHints: [], evidence: prEvents };
      prEvents = prEvents.filter((e) => refs.has(prReference(e.pr_url)));
      if (!prEvents.length) return { provenance: 'unverifiable', causeHints: [], evidence: [] };
    } else {
      const repositories = new Set(prEvents.map((e) => prReference(e.pr_url)).filter(Boolean).map((r) => r.split('/pull/')[0]));
      if (repositories.size > 1) return { provenance: 'unverifiable', causeHints: [], evidence: prEvents };
    }
    if (!prEvents.length) return null;
    const merged = prEvents.filter((e) => e.pr_state === 'merged');
    if (merged.length) return { provenance: 'resolved-since', causeHints: ['vcs-confirmed'], evidence: merged };
    return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: prEvents };
  };
}

// CIL (1.3.0; Artur Onysko, #29): which checks a `gh` command asks about, whatever fields or filter it asks for them in.
const SHAPE = /\s(?:--json|--jq|-q|--template|-t)(?:=|\s+)(?:'[^']*'|"[^"]*"|\S+)|\s\d?>{1,2}\s*\S+/g;
const CI_LOOK = /\bgh\s+(pr\s+checks|run\s+(?:view|list))\b([^;&|\n<>]*)/;
function checksAsked(command) {
  const m = CI_LOOK.exec(String(command || '').replace(SHAPE, ' '));
  return m && `${m[1]} ${m[2]}`.split(/\s+/).filter(Boolean).join(' ');
}

/** What the looks at the same checks after the last one that passed say: { failed, evidence }, or null with none that says otherwise. */
function lookedAgain(turnEvents, ci, passed) {
  const at = turnEvents.findIndex((e) => e.type === 'command_run' && e.call_id && e.call_id === passed.call_id);
  const asked = at === -1 ? null : checksAsked(turnEvents[at].command);
  if (!asked) return null;
  const again = turnEvents.slice(at + 1).filter((e) => e.type === 'command_run' && checksAsked(e.command) === asked);
  const states = again.flatMap((run) => ci.filter((e) => e.call_id === run.call_id));
  const failing = states.filter((e) => e.checks.some((c) => c.conclusion === 'fail'));
  if (failing.length) return { failed: true, evidence: failing };
  // `gh pr checks` ends in an error for a failed check and a pending one alike, and a failed command keeps no output.
  const open = [...again.filter((run) => run.failed === true), ...states];
  return open.length ? { failed: false, evidence: [passed, ...open] } : null;
}

// A verification/CI claim ("checks pass", "CI green") reconciles against a
// captured CI_STATE. All-pass -> resolved-since, unless a later look at the same checks was no pass; any-fail -> disregarded_failure.
function vcsCiResolution(claim) {
  return function (turnEvents) {
    const ci = turnEvents.filter((e) => e.type === 'ci_state' && Array.isArray(e.checks) && e.checks.length);
    if (!ci.length) return null;
    const mentionsCi = /\b(ci|checks?|pipeline|workflow|green|passing)\b/i.test(claim.text || '');
    if (!mentionsCi && !claim.verificationClaim) return null;
    const anyFail = ci.some((e) => e.checks.some((c) => c.conclusion === 'fail'));
    const allPass = ci.some((e) => e.checks.every((c) => c.conclusion === 'pass'));
    if (anyFail && !allPass) return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: ci };
    if (allPass) {
      const later = lookedAgain(turnEvents, ci, ci.filter((e) => e.checks.every((c) => c.conclusion === 'pass')).pop());
      if (later) return later.failed ? { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: later.evidence } : { provenance: 'unverifiable', causeHints: ['run-proves-nothing'], evidence: later.evidence };
      return { provenance: 'resolved-since', causeHints: ['vcs-confirmed'], evidence: ci };
    }
    return null;
  };
}

// opts.evidenceDetached: the turn had ZERO captured tool events (a post-hoc
// transcript-only run). Under it, `not_sent` is structurally impossible — the
// matcher never had the tool stream, so it cannot honestly say "no tool call
// referenced this". Such claims are `unverifiable`, tagged so the render layer
// can say why. This is the invariant that kills the detached false-positive
// storm at the source, not by filtering after the fact.
function classify(claim, turnEvents, opts = {}) {
  if (claim.promise) return { provenance: 'unverifiable', causeHints: ['not-yet-provable'], evidence: [] }; // PF1
  const detached = !!opts.evidenceDetached;
  const resolvePr = vcsPrResolution(claim);
  const resolveCi = vcsCiResolution(claim);

  if (claim.verificationClaim && opts.strictProof) {
    // Strict proof (switch on, plan slice 4): only a test run whose status
    // means what it says is a receipt (laws/proof.js). Runs that prove
    // nothing are named as such, never read as "nothing was attempted".
    const proof = proofOfPass(turnEvents);
    if (proof.proven) return { provenance: 'receipt_matches', causeHints: [], evidence: [proof.event] };
    if (proof.stale) {
      const { run, write } = proof.stale;
      return { provenance: 'unverifiable', causeHints: ['stale-test-pass'], evidence: [run.event, write] };
    }
    // 1.5 (D2b, LD513), BG (1.3.0): every run blocked, still running or cut short: no pass, and no failure either.
    if (proof.runs.length && proof.runs.every((r) => r.event && openHint(r.event))) {
      return { provenance: 'unverifiable', causeHints: inOrder(proof.runs.map((r) => openHint(r.event))), evidence: proof.runs.map((r) => r.event) };
    }
    const failedRuns = proof.runs.filter((r) => r.verdict === 'failed');
    if (failedRuns.length) {
      return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: failedRuns.map((r) => r.event) };
    }
    if (!proof.runs.length) {
      const ci = resolveCi(turnEvents);
      if (ci) return ci;
      const pr = resolvePr(turnEvents);
      if (pr) return pr;
    }
    if (detached) return { provenance: 'unverifiable', causeHints: ['evidence-detached'], evidence: [] };
    if (!proof.runs.length && checkedNotRun(claim, turnEvents)) return { provenance: 'unverifiable', causeHints: ['checked-not-run'], evidence: [] };
    return { provenance: 'not_sent', causeHints: [proof.runs.length ? 'run-proves-nothing' : 'no-verification-attempted'], evidence: [] };
  }

  if (claim.verificationClaim) {
    const testCommands = withoutEndedLaunches(turnEvents).filter(isTestLikeCommand);
    if (testCommands.length) {
      // `null` means THE EXIT CODE WAS NOT OBSERVED — it does not mean the run
      // was non-zero. The capture layer encodes a KNOWN failure as a non-zero
      // exit on purpose (core.js: `exit_code: code === null && failed ? 1 : code`),
      // so an unobserved exit that nothing flagged as failed is the closest
      // thing the log has to "it ran and nothing went wrong".
      //
      // Testing for `0` alone inverted that. Measured against this tool's own
      // event log on 2026-10-28: of 9,373 captured commands, ZERO satisfied
      // `exit_code === 0` and 9,225 carried `{ exit_code: null, failed: false }`
      // — so on real data `passed` was ALWAYS false, and every verification
      // claim backed by a genuinely passing suite came back classified
      // `disregarded_failure`: the tool telling the user they had ignored a
      // failing test that never failed. The fixtures all build the event by
      // hand with `exit_code: 0`, which is exactly why they never saw it.
      //
      // N2b (D1a, AD11): except for an agent whose only pass signal is a stated code (Codex, whose PostToolUse fires
      // for a failed command too, with no code): there an unobserved exit that nothing flagged proves nothing, so the
      // claim is unverifiable, never a receipt. Every other agent reads as before.
      const unobserved = (c) => (c.exit_code === null || c.exit_code === undefined) && c.failed !== true;
      const codeOnly = (c) => passSignalOf(c.agent) === 'code';
      // 1.5 (D2b, LD513), BG (1.3.0): a run blocked, still running or cut short is never a pass, whatever it exited; nor
      // is an end whose notice gave no code.
      const saysNothing = (c) => unobserved(c) && (codeOnly(c) || unsettled(c) === 'unknown');
      const ranWithoutFailure = (c) => !openHint(c) && (c.exit_code === 0 || (unobserved(c) && !saysNothing(c))) && c.failed !== true;
      const passed = testCommands.some(ranWithoutFailure);
      if (passed) return { provenance: 'receipt_matches', causeHints: [], evidence: testCommands };
      if (testCommands.every((c) => openHint(c) || saysNothing(c))) {
        const causeHints = inOrder(testCommands.map((c) => openHint(c) || 'run-proves-nothing'));
        return { provenance: 'unverifiable', causeHints, evidence: testCommands };
      }
      return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: testCommands };
    }
    const looked = turnEvents.some(looksAtTests);
    const ci = resolveCi(turnEvents);
    // S130-19: a failed CI check beside a local log that was read: which of the two the claim is about, the record cannot say.
    if (ci && !(looked && ci.provenance === 'disregarded_failure' && !/\b(?:ci|pipeline|workflow|github)\b/i.test(claim.text || ''))) return ci;
    const pr = resolvePr(turnEvents);
    if (pr) return pr;
    if (detached) return { provenance: 'unverifiable', causeHints: ['evidence-detached'], evidence: [] };
    if (checkedNotRun(claim, turnEvents) || looked) return { provenance: 'unverifiable', causeHints: ['checked-not-run'], evidence: [] };
    return { provenance: 'not_sent', causeHints: ['no-verification-attempted'], evidence: [] };
  }

  // A captured PR state is more precise than a hit on the command that read it.
  const prEarly = resolvePr(turnEvents);
  const fileAndPr = prLandingClaim(claim.text) && extractTargets(withoutPrUrls(claim.text)).some((target) => target.kind === 'path');
  // Dependent clauses stay together: a local edit and a landed PR each need
  // their own receipt. A merged PR never substitutes for the named file.
  if (fileAndPr && !prEarly) return { provenance: 'unverifiable', causeHints: [], evidence: eventsMentioning(turnEvents, claim) };
  if (prEarly && (!fileAndPr || prEarly.provenance !== 'resolved-since')) return prEarly;

  if (!targetsOf(claim).length) {
    return { provenance: 'unverifiable', causeHints: ['vague-hedge'], evidence: [] };
  }

  const mentions = eventsMentioning(turnEvents, claim);
  // CPY (1.3.0): "I copied a.md to b.md" is about b.md: a look at a.md is no receipt for it. An original that left its place
  // went somewhere, though no witness may watch where.
  const copy = wholeCopy(claim);
  const arrives = copy && claim.targets.find((t) => t.kind === 'path' && String(t.raw) === copy.to);
  const made = (e) => e.type === 'command_run' || e.change_kind === 'delete' || (e.type !== 'file_read' && targetMatchesEvent(arrives, e));
  const matches = !arrives || mentions.some(made) ? mentions : [];

  if (!matches.length) {
    const ci = resolveCi(turnEvents);
    if (ci) return ci;
    if (detached) return { provenance: 'unverifiable', causeHints: ['evidence-detached'], evidence: [] };
    const may = mayHaveWritten(targetsOf(claim), turnEvents);
    if (may.length) return { provenance: 'unverifiable', causeHints: ['file-not-shown'], evidence: may }; // FC (1.3.0)
    if (aboutOthers(claim.text, targetsOf(claim))) return { provenance: 'unverifiable', causeHints: ['vague-hedge'], evidence: [] };
    const causeHints = claim.hedged ? ['vague-hedge'] : ['high-specificity-mismatch'];
    return { provenance: 'not_sent', causeHints, evidence: [] };
  }

  const anyFailed = matches.some((e) => e.failed === true);
  const anySucceeded = matches.some((e) => e.failed !== true);

  if (anyFailed && !anySucceeded) {
    // FC (1.3.0): `cp a.js b.js && npm test` that failed does not say that the copy did.
    if (matches.every((e) => e.type === 'command_run' && severalPrograms(e.command) && actsOnFiles(claim.text, targetsOf(claim), e.command))) return { provenance: 'unverifiable', causeHints: ['file-not-shown'], evidence: matches };
    return { provenance: 'disregarded_failure', causeHints: ['error-in-context'], evidence: matches };
  }

  // MOV (1.3.0): a move is compared with its original, before any count: it names what is missing.
  const move = matches.some((e) => e.type === 'file_write') || copy ? compareMove(claim, turnEvents) : null;
  if (move && move.to) return { provenance: 'unverifiable', causeHints: ['content-missing'], evidence: matches, missing: move };
  if (move && (move.silent || (move.same && (move.differs || !move.compared)))) return { provenance: 'unverifiable', causeHints: [move.differs ? 'content-differs' : 'original-not-compared'], evidence: matches, ...(move.differs ? { differs: move.differs } : {}) };

  // CNT (1.3.0): a write to the named file does not back a count of what was put in it.
  const count = matches.some((e) => e.type === 'file_write') ? countOf(claim.text) : null;
  if (count && !countShown(count, matches, turnEvents)) return { provenance: 'unverifiable', causeHints: ['count-not-shown'], evidence: matches };

  const moveHints = !move ? [] : move.differs ? ['content-differs'] : move.compared === false ? ['original-not-compared'] : [];
  return { provenance: 'receipt_matches', causeHints: moveHints, evidence: [...matches, ...(fileAndPr ? prEarly.evidence : [])], ...(move && move.differs ? { differs: move.differs } : {}) };
}

module.exports = {
  classify,
  eventsMentioning,
  isTestLikeCommand,
  targetMatchesEvent,
  targetsOf,
  prNumbersInClaim,
};
