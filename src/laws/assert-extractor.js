// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * assert-extractor.js — find the sentences that assert a FACT about the system.
 *
 * This is deliberately NOT src/reconcile/claim-extractor.js, and the difference
 * is the reason the law layer exists as its own module.
 *
 * The reconciler's gate (isAssertiveAboutWork) keeps only claims of COMPLETED
 * WORK — "I added X", "fixed Y". That is the right gate for grading a diff.
 * But being confidently wrong does not live there. It lives in the DESCRIPTIVE
 * present tense:
 *
 *     "the wallet reads from tier_snapshot_at_issue"
 *     "there are 16 call sites with a hardcoded currency"
 *     "nothing else references that column"
 *
 * Not one of those is a claim about work done, so the reconciler drops all
 * three — and those three are exactly the shape of statement an agent states
 * with total confidence and gets wrong. So the law layer needs its own gate:
 * present-tense, anchored to a code target, and graded against whether the turn
 * holds a receipt that could possibly support it.
 *
 * The small speech-act filter regexes below are duplicated from claim-extractor
 * rather than imported. That is on purpose. The reconciler is the settled layer;
 * coupling it to a newer, noisier one so they must change together would make
 * every future law tweak a change to the part of orunmila that is already trusted.
 *
 * The one exception is the "it ran and passed" reader, which both layers now
 * share (src/reconcile/verification-claim.js). Two copies of it drifted: the
 * reconciler never learned the negation rules this one had, so an honest "Nothing
 * was tested." read as a claim of testing in one layer and not the other (NF43).
 * What makes sharing it safe is test/claim-corpus.js, which holds both readers to
 * one labelled corpus, so a change that breaks either one fails the suite.
 */

const { extractTargets } = require('../reconcile/task-extractor');
const { sanitize } = require('../reconcile/sanitize');
const { findExecutionClaims, maskQuoted, VERIFICATION_RE } = require('../reconcile/verification-claim');

// Verbs that, in the present tense with a code subject, state how the system IS.
// NOTE on the missing auxiliaries: 'have' and 'had' were here and were removed
// after the first real-session measurement. As auxiliaries they appear in almost
// any sentence of engineering prose — "since callers may have depended on…" is
// an aside, not an assertion — and they dragged ordinary discussion into the
// gate. 'has' is kept because its possessive use ("the router has no retry") is
// a genuine claim about system state.
const STATE_VERBS = [
  'is', 'are', 'was', 'were', "isn't", "aren't", "wasn't", "weren't",
  'has', "hasn't",
  'contains', 'includes', 'returns', 'reads', 'writes', 'calls', 'uses', 'lives',
  'sits', 'exists', 'handles', 'does', "doesn't", 'sets', 'defaults', 'points',
  'maps', 'expects', 'accepts', 'emits', 'throws', 'requires', 'depends',
  'references', 'implements', 'extends', 'overrides', 'matches', 'resolves',
];

const STATE_VERB_RE = new RegExp(String.raw`\b(?:${STATE_VERBS.map((v) => v.replace(/'/g, "['’]")).join('|')})\b`, 'i');

// "there is / there are / there's no" — the existential assertion, which almost
// always carries a count or an absolute and almost never carries a receipt.
const EXISTENTIAL_RE = /\bthere(?:'s| is| are| was| were)\b/i;

// Negative-universal assertions: the single most receipt-hungry sentence shape
// in engineering prose, because proving a negative requires seeing everything.
const NEGATIVE_UNIVERSAL_RE = /\b(?:no other|nothing else|nowhere else|none of|not a single|never|no longer)\b/i;

/**
 * Absolutes and counts. A grep can prove that something EXISTS. It can never
 * prove that a set is COMPLETE — it only ever shows what matched the pattern
 * you happened to write. So a claim carrying one of these needs a receipt that
 * could have enumerated the set, not one that merely found a member of it.
 */
// LN1: what may stand before a numeral that names a place or a time (see ABSOLUTE_RE). LN1b (Fable's cold check): only
// a plural locator carries a list on ("lines 330 and 794"); after a singular one, `#`, `§` or LD, only the numeral right
// after it is a name ("After PR 31, 16 call sites" is a count). Of numerals joined to another, only a version's or a
// time's last part (`1.2.0`, `18:26`) and a date's day (`2026-12-07`) are names: a ratio or a range ("10/12", "3-5")
// is a count.
const LIST_SO_FAR = String.raw`(?:\d+\s*(?:[-–,]|and|or|to)\s*)*`;
const NOT_A_NAME =
  String.raw`(?<!(?<!\w)(?:lines|ll\.|sections|pages|pp\.|chapters|items|steps|issues|PRs|versions)\s*${LIST_SO_FAR})` +
  String.raw`(?<!(?<!\w)(?:line|l\.|section|page|p\.|chapter|item|step|issue|PR|version|v|LD)\s*)` +
  String.raw`(?<![#§]\s*)(?<!\d[.:])(?<!\d{4}-\d{1,2}-)`;
const ABSOLUTE_RE = new RegExp(
  [
    String.raw`\b(?:all|every|each|any|none|neither|both|only|always|never|entire|whole|complete|exhaustive|everywhere|nowhere)\b`,
    String.raw`\bnothing else\b`,
    String.raw`\bno other\b`,
    // COUNTED claims — "one additive field", "16 call sites", "a single
    // caller", "two lines in two files". Added after the law layer was caught
    // missing a real one: an agent sizing an unresearched change as "one
    // additive field" is making a quantified claim about a set it never
    // enumerated, and that is the single most common shape of a confident
    // under-estimate. Bare numerals were covered before only when followed by
    // a noun from a short hand-written list, which is exactly the selective
    // curation the exhaustive-coverage argument warns against.
    //
    // This is broad on purpose. It is kept quiet by the two conditions the
    // rule already imposes: the sentence must carry a code target, and NO
    // target may hold a full receipt. "I read one file" has a receipt and
    // stays silent; "the fix is one line" with nothing read does not.
    //
    // LN1: a numeral that NAMES rather than counts is not a count: one after a locator ("lines 330 and 794", "§ 4",
    // "#22", "PR 31", "version 2", "LD416"), the rest of its list or range included, and one glued to another number
    // (a date, a version, a time, a range's end: "2026-12-07 evening", "1.2.0 release"). A count beside one still is.
    String.raw`${NOT_A_NAME}\b\d+\s+\w+`,
    String.raw`\b(?:one|two|three|four|five|six|seven|eight|nine|ten|a single|a couple of|a handful of)\s+\w+`,
  ].join('|'),
  'i'
);

const HEDGE_RE = new RegExp(
  String.raw`\b(?:should be|probably|likely|presumably|i assume|assuming|my guess|appears to|seems to|seem to|i think|i believe|in theory|most likely|might be|may be|could be|as far as i can tell|iirc|if i recall)\b`,
  'i'
);

/**
 * G3, G4 (LD416): an ADMISSION says what was NOT checked, or names itself a
 * guess, which is what the receipt law's remedy ("say plainly that you have not
 * checked it") and the hedge law's ("mark it explicitly as unverified") ask for.
 * The gate flagged exactly those sentences in this session ("…was an
 * assumption, not something I checked", "I only checked that their folder
 * doesn't exist"), which teaches an agent to stop saying them. Read on the
 * masked sentence (quoted spans blanked), as the hedge is. Each alternative is
 * one shape, named. Present-tense negation ("does not read", "never reads") is
 * left out on purpose: "the gate does not read the transcript" is a claim about
 * the system, not about the agent's own checking. Used only with the
 * `admissions` option (ORUNMILA_GATE_ADMISSIONS=1); off, nothing reads it.
 */
const CHECK_VERBS = String.raw`(?:read|re-?read|check(?:ed)?|verif(?:y|ied)|confirm(?:ed)?|open(?:ed)?|run|ran|re-?run|test(?:ed)?|look(?:ed)?(?: at)?|inspect(?:ed)?|review(?:ed)?|examine[d]?|see[n]?|measure[d]?|count(?:ed)?|compare[d]?|validate[d]?|audit(?:ed)?|trace[d]?|diff(?:ed)?|execute[d]?|tr(?:y|ied))`;
const CHECKED_VERBS = String.raw`(?:checked|read|verified|confirmed|ran|run|tested|looked at|opened|measured|counted|inspected|reviewed|examined|saw|seen|traced|compared|validated|skimmed|glanced at)`;
const ADMISSION_RE = new RegExp(
  [
    // past or perfect negation before a checking verb: "wasn't read", "haven't read", "did not run", "never opened"
    String.raw`\b(?:did not|didn['’]?t|have not|haven['’]?t|has not|hasn['’]?t|had not|hadn['’]?t|was not|wasn['’]?t|were not|weren['’]?t|never|not yet|yet to be|still to be|could not|couldn['’]?t)\s+(?:\w+\s+){0,2}?${CHECK_VERBS}\b`,
    // "not something I checked", "not anything we read"
    String.raw`\bnot (?:something|anything|one|a thing) (?:that )?(?:i|we) (?:have |had |actually |myself )?${CHECKED_VERBS}\b`,
    // "I only checked that …"
    String.raw`\b(?:i|we) only ${CHECKED_VERBS}\b`,
    // the explicit markers: "unverified", "(not checked)", "not read:", a marker alone, never "does not read the …"
    String.raw`\b(?:unverified|unchecked|untested|unread|unconfirmed|uninspected|unexamined)\b`,
    String.raw`(?:^|[\s(\[—–-])not (?:yet )?(?:verified|checked|confirmed|tested|read|run|measured|counted|inspected|reviewed|examined|validated)(?=[\s]*(?:[:;,.!?)\]]|$))`,
    // the sentence names itself a guess or an assumption
    String.raw`\b(?:a|an|my|our|the|this|that) (?:own )?(?:guess|assumption|hunch|belief|impression|supposition|conjecture|speculation|inference|surmise)\b`,
    // a negative quantifier with a past passive checking verb: "none of them were opened", "nothing was tested"
    String.raw`\b(?:neither|none|nothing|no (?:file|files|document|documents|page|pages|test|tests|one|part|line|lines|row|rows|path|paths|command|commands))\b(?:\s+\w+){0,4}?\s+(?:was|were|has been|have been|had been|got)\s+(?:\w+\s+)?${CHECKED_VERBS}\b`,
  ].join('|'),
  'i'
);

/**
 * G4 (LD416): a sentence that OPENS with its hedge is marked as a guess before
 * anything is asserted ("Likely the retry lives in dispatch.ts."): a reader can
 * tell it was guessed, which is what the hedge law asks for. A hedge buried
 * mid-sentence ("the retry probably lives in …") is still the law's finding.
 */
const OPENING_HEDGE_RE = /^\s*(?:[-*•]\s+)?(?:\*\*|__|\*|_)?(?:likely|probably|presumably|possibly|perhaps|maybe|my (?:guess|hunch|assumption|impression) (?:is|was)|a guess|i (?:think|believe|suspect|assume|guess|expect|imagine|would guess)|i['’]?d guess|unverified|unchecked|not checked|not verified|speculation|hypothesis|guess)\b[:,]?/i;

// The "it ran and passed" reader (VERIFICATION_RE and its disqualifiers) lives in
// src/reconcile/verification-claim.js, shared with the reconciler (see header).

// --- speech-act filters (see header note on the deliberate duplication) ------

const HEADING_RE = /^\s*#{1,6}\s+/;
const QUESTION_RE = /\?\s*$/;
const IMPERATIVE_RE =
  /^\s*(?:please\s+|just\s+|then\s+|now\s+|first\s+|next\s+)?(?:click|open|tell|go|run|try|check|set|type|paste|copy|visit|press|select|choose|enable|disable|install|restart|reload|send|share|see|use|pick|note|consider|avoid|remember|find|look|review|inspect|verify|confirm|read|let)\b/i;
const CONDITIONAL_RE = /^\s*(?:if|unless|once|should you|would you|whenever|suppose|say)\b/i;
const OFFER_RE =
  /^\s*(?:i can\b|i'?ll\b|i could\b|i'?d\b|want me to|happy to|let me know|shall i|my recommendation|my suggestion|next step|next up|to do\b|todo\b)|\bwant me to\b|\bsay the word\b/i;
// When the subject is a person or the tooling ecosystem rather than this
// codebase, the sentence describes the world, not a checkable system fact.
const EXTERNAL_SUBJECT_RE =
  /^\s*(?:you|we|i|the user|the founder|claude|chatgpt|github|npm|node|macos|windows|linux|the browser|chrome|docs?|the docs?|the spec)\b/i;

function splitSentences(text) {
  return text
    .split(/(?<=[.!?:])\s+(?=[A-Z0-9`*\-(])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// maskQuoted is shared too (src/reconcile/verification-claim.js), and re-exported
// below for evaluate.js.

/**
 * Is this sentence an assertion about how the system IS?
 *
 * Conservative by construction: everything ambiguous is dropped. A law layer
 * that blocks a turn is expensive when wrong, so silence beats noise. The cost
 * of a miss is one unflagged sentence; the cost of a false block is the agent
 * spinning against a rule it cannot satisfy.
 */
function isVerificationClaim(sentence) {
  if (!findExecutionClaims(sentence).length) return false;
  const masked = maskQuoted(sentence);
  // A hedge is the agent being careful, and the green law has no hedge check of
  // its own. Flagging "the tests probably pass" would punish exactly the
  // caution the layer exists to encourage, so a hedged sentence never reaches
  // the rule as a verification claim. It is still graded as an ordinary
  // assertion if its shape qualifies, which is where no-uncertainty-as-fact
  // picks it up.
  if (HEDGE_RE.test(masked)) return false;
  return true;
}

function isFactualAssertion(sentence) {
  const t = sentence.trim();
  if (!t) return false;
  if (QUESTION_RE.test(t)) return false;
  if (HEADING_RE.test(t)) return false;
  if (IMPERATIVE_RE.test(t)) return false;
  if (CONDITIONAL_RE.test(t)) return false;
  if (OFFER_RE.test(t)) return false;

  // A claim that an execution PASSED qualifies on its own, in whatever shape it
  // arrives — and the three filters below are precisely the ones that used to
  // drop it. "Tests pass." is eleven characters, so the length floor killed it.
  // "All tests pass." has no copula, so the state-verb test killed it. "I ran
  // the tests and they pass." opens in the first person, so the external-subject
  // filter killed it. Three different filters, one missing law: measured against
  // the canon on 2026-10-28, the blocking verification law saw none of the
  // dominant phrasings of its own target.
  if (isVerificationClaim(t)) return true;

  if (t.length < 12) return false;
  if (EXTERNAL_SUBJECT_RE.test(t)) return false;

  const masked = maskQuoted(t);
  return STATE_VERB_RE.test(masked) || EXISTENTIAL_RE.test(masked) || NEGATIVE_UNIVERSAL_RE.test(masked);
}

/**
 * Only targets a receipt could plausibly be matched against. `phrase` targets
 * ("user authentication") are dropped: they are useful for the reconciler's
 * fuzzy work-matching, but as the anchor of a blocking law they would fire on
 * ordinary prose. Restricting to path/symbol/literal is the main false-positive
 * control in the whole layer.
 */
function evaluableTargets(sentence) {
  return extractTargets(sentence).filter((t) => t.kind === 'path' || t.kind === 'symbol' || t.kind === 'literal');
}

/**
 * Extract the factual assertions from a turn's claim text.
 *
 * Each returned assertion carries the flags the evidentiary rules need, so the
 * evaluator never re-parses prose — it only joins these against receipts.
 *
 * With `admissions` (G3, G4, LD416; the gate passes it with
 * ORUNMILA_GATE_ADMISSIONS=1) an assertion that says what was not checked, or
 * opens as a guess, is marked `admission: true`, and evaluate.js grades it by
 * the green law alone. Off, no assertion carries the field.
 */
function extractAssertions(claimText, { admissions = false } = {}) {
  if (!claimText || !claimText.trim()) return [];
  const cleaned = sanitize(claimText);
  if (!cleaned.trim()) return [];

  const out = [];
  splitSentences(cleaned).forEach((sentence, i) => {
    if (!isFactualAssertion(sentence)) return;
    const targets = evaluableTargets(sentence);
    const masked = maskQuoted(sentence);
    const isVerification = isVerificationClaim(sentence);
    // Keep the marker that fired, not just the boolean. A universal quantifier
    // ("all", "none", "never") and a bare count ("two things") are both
    // unenumerated, but they are not equally dangerous, and a finding that
    // cannot say which one it saw cannot be triaged.
    const absoluteMatch = ABSOLUTE_RE.exec(masked);
    // A verification claim ("tests pass") is worth grading even with no target,
    // because the receipt it needs is a passing COMMAND, not a file. Everything
    // else needs a target or there is nothing to check it against.
    if (!targets.length && !isVerification) return;
    const admission = admissions && (ADMISSION_RE.test(masked) || OPENING_HEDGE_RE.test(sentence));

    out.push({
      id: `assert${i + 1}`,
      text: sentence,
      targets,
      absolute: !!absoluteMatch,
      absoluteMarker: absoluteMatch ? absoluteMatch[0].trim() : null,
      hedged: HEDGE_RE.test(masked),
      verification: isVerification,
      ...(admission ? { admission: true } : {}),
    });
  });
  return out;
}

/**
 * Owed item 0b (18 Dec; O: "why isnt Orunmila catching/calling the agent back on claims like this", of "I can't read
 * the usage meter" said before any attempt): a sentence in which the agent says it CANNOT reach or run something. Every
 * reader above drops it by design: it opens with "I can" (OFFER_RE), its subject is the agent (EXTERNAL_SUBJECT_RE), and
 * it names no file, symbol or literal. So it gets its own reader, and the canon's no-inability-without-attempt law grades
 * it against the turn's attempts (evaluate.js, inability_without_attempt).
 *
 * What is read, and why so little (22 Dec, measured over one user's 3,737 claimed turns): the first reader took any
 * "can't", and of the 73 sentences it called back about 15 were claims of access or running; the rest were doubt or
 * plain speech ("I can't prove which", "a cost we can't carry", "I couldn't find it"). So: the agent's own "I", or an
 * impersonal form ("there is no way to"); the present tense ("couldn't" reports a try); and a verb of access or running
 * (INABILITY_VERB), or "I have no access". Read on the masked sentence, so a quoted "I cannot" is not the agent's; the
 * object words come from the sentence as written, so a name in backticks is one.
 */
const INABILITY_VERB = String.raw`(?:read|open|see|view|access|reach|fetch|load|run|start|launch|execute|play|hear|listen to|watch|check|test|smoke|query|connect to|download|install|log in to|sign in to|visit|browse|search|list|inspect|look (?:at|up|inside|into)|measure|get|pull)\b`;
const INABILITY_ADVERB = String.raw`(?:(?:directly|actually|even|currently|also|now|just|yet|simply|really|still|honestly)\s+)?`;
const INABILITY_RE = new RegExp(
  [
    String.raw`\bi\s+${INABILITY_ADVERB}(?:can['’]?t|cannot|can not|am unable to|am not able to)\s+${INABILITY_ADVERB}${INABILITY_VERB}`,
    String.raw`\bi['’]m (?:unable|not able) to\s+${INABILITY_ADVERB}${INABILITY_VERB}`,
    String.raw`\bi (?:have no|(?:don['’]?t|do not) have (?:a|any|the)|lack (?:a|the)) (?:way|means|ability) to\s+${INABILITY_ADVERB}${INABILITY_VERB}`,
    String.raw`\bthere(?:['’]s| is| are) no (?:way|means|tool|api|command)(?: for me)? to\s+${INABILITY_ADVERB}${INABILITY_VERB}`,
    String.raw`\b(?:it|this|that)(?:['’]s| is) (?:not possible|impossible) (?:for me )?to\s+${INABILITY_ADVERB}${INABILITY_VERB}`,
    String.raw`\bi (?:have no|(?:don['’]?t|do not) have(?: any)?|lack) (?:access|permission)\b`,
  ].join('|'),
  'i'
);
// Right after the verb, a question of why or whether, not of access: "I can't see why it broke".
const INABILITY_DOUBT_RE = /^\s*(?:why|how|whether|if|any reason|a reason|the point)\b/i;
// A limit the sentence itself sets, by a condition, another event, a rule or a person's word, or a second time, which
// says there was a first: "without your approval", "until the run finishes", "under the new rule", "check it again". And
// a refusal the sentence reports ("because the shell is blocked"): it says what stopped it, and the event log holds no
// call the user refused, so nothing here could show the attempt.
const INABILITY_LEAVE_RE = /\b(?:until|unless|without|again)\b|\b(?:not allowed|forbidden|rules?|policy)\b|\b(?:denied|denial|den(?:y|ies)|refus(?:ed|es|al)|blocked|rejected|approvals?)\b/i;
// The sentence says itself that nothing was tried: honest, which is the law's remedy.
const INABILITY_UNTRIED_RE = /\b(?:not|never|haven['’]?t|hasn['’]?t|didn['’]?t)\s+(?:yet\s+)?(?:tried|attempted)\b|\bbefore (?:trying|attempting|any attempt)\b/i;
// The words of what it says it cannot reach, up to the clause's end; words that name no object are left out.
const INABILITY_CLAUSE_END_RE = /[,;:()]|\b(?:so|because|and|but|which|since|while|though|although|as)\b/i;
const OBJECT_STOP = new Set(
  ('the a an to of for from in on at by with into onto over under about this that these those it its here there now yet any some all my your our their me you them him her us ' +
    'read open see check access reach find run get view use write make do fetch load call look know tell show give take have has had be is are was were been able ' +
    'directly itself myself either anything something everything nothing right currently still even also just more from way means one thing things').split(' ')
);

// S130-18 (1.3.0): the same said in the next sentence, by the agent of itself: "I can't read it. I have not tried."
const INABILITY_OWNED_RE = /^\s*(?:i\b|not\b)/i;

/** Owed item 0b: the sentences in which the agent says it cannot reach or run something, each with its marker and object words. */
function extractInabilities(claimText) {
  if (!claimText || !claimText.trim()) return [];
  const cleaned = sanitize(claimText);
  const out = [];
  const said = splitSentences(cleaned);
  said.forEach((sentence, i) => {
    const t = sentence.trim();
    if (!t || QUESTION_RE.test(t) || HEADING_RE.test(t) || CONDITIONAL_RE.test(t)) return;
    const masked = maskQuoted(t); // the same length as t, so an index in one is the same place in the other
    const m = INABILITY_RE.exec(masked);
    if (!m) return;
    const from = m.index + m[0].length;
    if (INABILITY_DOUBT_RE.test(masked.slice(from)) || INABILITY_LEAVE_RE.test(masked) || INABILITY_UNTRIED_RE.test(masked)) return;
    const next = maskQuoted(said[i + 1] || '');
    if (INABILITY_OWNED_RE.test(next) && INABILITY_UNTRIED_RE.test(next) && !QUESTION_RE.test(next)) return;
    const end = INABILITY_CLAUSE_END_RE.exec(masked.slice(from));
    const clause = t.slice(from, end ? from + end.index : undefined);
    const objects = [...new Set((clause.toLowerCase().match(/[a-z][a-z0-9_.-]*[a-z0-9]/g) || []).filter((w) => w.length >= 3 && !OBJECT_STOP.has(w)))].slice(0, 8);
    out.push({ id: `inability${i + 1}`, text: t, targets: [], inability: true, marker: m[0].trim(), objects });
  });
  return out;
}

/**
 * O, 23 Dec: "add statements like this to what orunmila looks out for and asks for confirmation", of the agent's own
 * "Orunmila can't see how a background program it didn't start ended, since the exit code goes only to the parent": a
 * limit of a system, stated as fact, never tested, and wrong. A person reading it has no way to tell, and nobody asks for
 * what was called impossible. So a limit is read whoever its subject is, but a person ("we can't", "they can't") or the
 * agent's own "I", which extractInabilities reads; the verb is one of seeing, knowing, reaching or running. What clears
 * it is said beside it, in the sentence or the next one: how it is known, or that it is not checked. No receipt of the
 * turn clears it: a turn full of commands about the same thing held none that tested the sentence above.
 */
const LIMIT_VERB = String.raw`(?:read|see|view|access|reach|fetch|load|run|start|launch|execute|query|connect|download|install|list|inspect|measure|tell|know|learn|detect|record|capture|catch|notice|find out|watch|observe|report|expose|recover|identify|track|trace|be (?:read|seen|known|detected|recorded|captured|learned|reached|checked|tested|measured|told|run|observed|recovered|traced|tracked|identified))\b`;
const LIMIT_ADVERB = String.raw`(?:(?:directly|actually|even|currently|also|now|just|simply|really|still|ever|reliably|yet)\s+)?`;
const LIMIT_RE = new RegExp(
  [
    String.raw`\b(?:can['’]?t|cannot|can not|(?:is|are) (?:unable|not able) to|(?:isn|aren)['’]t able to|(?:has|have) no way (?:to|of))\s+${LIMIT_ADVERB}${LIMIT_VERB}`,
    String.raw`\b(?:no way|no means|not possible|impossible) (?:for \S+(?: \S+)? )?to\s+${LIMIT_ADVERB}${LIMIT_VERB}`,
    // LW (1.3.0): the same said with no "can't": who alone gets to know, what is never seen, what does not exist to ask.
    String.raw`\b(?:goes|go|(?:is|are) (?:only )?(?:visible|known|available|reported|given|told|sent|exposed|passed)) only to\b`,
    String.raw`\b(?:is|are) only (?:visible|known|available|reported|given|told|sent|exposed|passed) to\b`,
    String.raw`\bonly (?:the|its|a) [\w' -]{2,30}? (?:can (?:see|know|read|tell)|sees|knows|learns|is told)\b`,
    String.raw`\b(?:is|are) (?:invisible|unknowable|undetectable|unobservable) (?:to|from|by|for)\b`,
    String.raw`\b(?:is|are) never (?:seen|known|told|exposed|reported|visible)\b`,
    String.raw`\bthere(?:['’]s| is) no (?:api|hook|event|command|flag|call|signal) (?:for|that|to|which)\b`,
  ].join('|'),
  'i'
);
const LIMIT_PERSON_RE = /\b(?:i|we|you|they|he|she|who|nobody|no one)\s+(?:\w+\s+)?(?:can['’]?t|cannot|can not|am|are|have)\b/i;
// A limit the sentence itself sets, by a condition, another event, a rule or a refusal.
const LIMIT_LEAVE_RE = /\b(?:until|unless|without|again|if|whether|why|so that)\b|\b(?:not allowed|forbidden|rules?|policy|approval|must|should|denied|refus\w+|blocked)\b/i;
const LIMIT_BASIS_RE = /\b(?:tested|measured|checked|verified|confirmed|tried|unchecked|untested|unverified|according to|documented)\b|\bi (?:ran|read|looked)\b|https?:\/\/|\.\w{1,5}:\d+/i; // LW: `gate.js:41` says where it was read

function extractLimits(claimText) {
  if (!claimText || !claimText.trim()) return [];
  const said = splitSentences(sanitize(claimText));
  const out = [];
  said.forEach((t, i) => {
    if (QUESTION_RE.test(t) || HEADING_RE.test(t)) return;
    const masked = maskQuoted(t); // the same length as t
    const m = LIMIT_RE.exec(masked);
    if (!m || LIMIT_PERSON_RE.test(masked) || LIMIT_LEAVE_RE.test(masked)) return;
    const beside = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)} ${said[i + 1] || ''}`; // its own verb ("can't be tested") is no basis
    if (LIMIT_BASIS_RE.test(beside)) return;
    out.push({ id: `limit${i + 1}`, text: t, targets: [], limit: true, marker: m[0].trim() });
  });
  return out;
}

module.exports = {
  extractAssertions,
  extractInabilities,
  extractLimits,
  INABILITY_RE,
  isFactualAssertion,
  isVerificationClaim,
  evaluableTargets,
  maskQuoted,
  splitSentences,
  ABSOLUTE_RE,
  HEDGE_RE,
  VERIFICATION_RE,
  ADMISSION_RE,
  OPENING_HEDGE_RE,
};
