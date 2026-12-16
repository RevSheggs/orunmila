// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Olusegun Oluwatosin Ayoade
'use strict';

/**
 * src/verify/schema.js — a small JSON Schema checker for Orunmila's own record
 * formats (spec/*.schema.json), with no dependencies.
 *
 * It implements the subset of JSON Schema draft-07 the spec uses, listed in
 * SUPPORTED, and refuses to compile a schema with any other keyword: a
 * misspelt or unimplemented keyword would otherwise be skipped and check
 * nothing. `$ref` is local only (`#/definitions/<name>`) and stands alone.
 *
 *   const check = compile(schema);
 *   check(record)  // [] when valid, else [{ path, keyword, message }]
 *
 * `path` is a JSON Pointer to the offending value; for a missing required
 * property it points to where that property should be.
 *
 *   closed(schema)  a copy in which every object schema reached through
 *                   properties, definitions or items that names its properties
 *                   allows no others (LD85). The spec stays open, so a reader
 *                   ignores fields it does not know (brief v3 line 209); the
 *                   closed copy is how Orunmila checks that its own writers,
 *                   fixtures and logs name only declared fields.
 */

const SUPPORTED = [
  'type', 'enum', 'const', 'required', 'properties', 'additionalProperties', 'items',
  'minimum', 'minLength', 'maxLength', 'pattern', 'minItems',
  'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', '$ref', 'definitions',
];
const ANNOTATIONS = ['$schema', '$id', '$comment', 'title', 'description', 'examples', 'default'];
const TYPES = ['null', 'boolean', 'object', 'array', 'string', 'number', 'integer'];

const ptr = (seg) => String(seg).replace(/~/g, '~0').replace(/\//g, '~1');
// LD524: each pattern compiled once per schema node. A reopen checks every record of a held session before the intake
// listens, so the checker's work per value is the intake's time to answer after a restart.
const PATTERNS = new WeakMap();
function patternOf(s) {
  let re = PATTERNS.get(s);
  if (!re) {
    re = new RegExp(s.pattern, 'u'); // no g or y flag, so test() keeps no state between strings
    PATTERNS.set(s, re);
  }
  return re;
}

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isFinite(v) ? 'number' : 'not-json';
  return typeof v; // boolean, string, object, or something JSON cannot hold
}

function hasType(v, t) {
  const actual = typeOf(v);
  if (t === 'integer') return actual === 'number' && Number.isInteger(v);
  return actual === t;
}

function equal(a, b) {
  if (a === b) return true;
  const ta = typeOf(a);
  if (ta !== typeOf(b) || (ta !== 'object' && ta !== 'array')) return false;
  if (ta === 'array') return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && equal(a[k], b[k]));
}

/** Throw on anything this checker would not really check. */
function audit(root, s, where) {
  if (typeOf(s) !== 'object') throw new Error(`schema at ${where || '/'} is not an object`);
  for (const k of Object.keys(s)) {
    if (!SUPPORTED.includes(k) && !ANNOTATIONS.includes(k)) throw new Error(`unsupported schema keyword "${k}" at ${where || '/'}`);
  }
  if ('$ref' in s) {
    const extra = Object.keys(s).filter((k) => k !== '$ref' && !ANNOTATIONS.includes(k));
    if (extra.length) throw new Error(`$ref at ${where || '/'} has siblings (${extra.join(', ')}); draft-07 ignores them`);
    resolve(root, s.$ref);
  }
  if ('type' in s) {
    for (const t of [].concat(s.type)) if (!TYPES.includes(t)) throw new Error(`unknown type "${t}" at ${where || '/'}`);
  }
  if ('pattern' in s) new RegExp(s.pattern, 'u');
  const sub = (x, at) => audit(root, x, `${where}/${at}`);
  for (const k of ['properties', 'definitions']) for (const [n, x] of Object.entries(s[k] || {})) sub(x, `${k}/${ptr(n)}`);
  for (const k of ['allOf', 'anyOf', 'oneOf']) {
    if (k in s) {
      if (!Array.isArray(s[k]) || !s[k].length) throw new Error(`${k} at ${where || '/'} must be a non-empty array`);
      s[k].forEach((x, i) => sub(x, `${k}/${i}`));
    }
  }
  for (const k of ['not', 'if', 'then', 'else', 'items']) if (k in s) sub(s[k], k);
  if (typeOf(s.additionalProperties) === 'object') sub(s.additionalProperties, 'additionalProperties');
  else if ('additionalProperties' in s && typeof s.additionalProperties !== 'boolean') {
    throw new Error(`additionalProperties at ${where || '/'} must be a boolean or a schema`);
  }
}

function resolve(root, ref) {
  const prefix = '#/definitions/';
  const name = typeof ref === 'string' && ref.startsWith(prefix) ? ref.slice(prefix.length) : null;
  if (name === null || !root.definitions || !Object.prototype.hasOwnProperty.call(root.definitions, name)) {
    throw new Error(`cannot resolve $ref "${ref}" (only local #/definitions/<name> refs are supported)`);
  }
  return root.definitions[name];
}

// LD524: `errs` is the list to fill, or null for a yes/no check (anyOf, oneOf, not, if). A yes/no check returns false
// at its first error and true when the value matches, and writes no path. A path is a chain of keys, made into a JSON
// Pointer only when an error is written. What is found is unchanged.
const pointer = (at) => (at === null ? '' : `${pointer(at.up)}/${ptr(at.key)}`);

function validate(root, s, v, path, errs) {
  if ('$ref' in s) return validate(root, resolve(root, s.$ref), v, path, errs);
  const probe = errs === null;
  let bad = false;
  const err = (keyword, message, at = path) => {
    if (probe) bad = true;
    else errs.push({ path: pointer(at), keyword, message });
  };
  const ok = (x) => validate(root, x, v, null, null);
  const sub = (x, value, at) => {
    if (!probe) validate(root, x, value, at, errs);
    else if (!validate(root, x, value, null, null)) bad = true;
  };
  const step = (k) => (probe ? null : { up: path, key: k });

  if ('type' in s) {
    const types = [].concat(s.type);
    if (!types.some((t) => hasType(v, t))) err('type', `must be ${types.join(' or ')}`);
  }
  if ('enum' in s && !s.enum.some((x) => equal(x, v))) err('enum', `must be one of ${JSON.stringify(s.enum)}`);
  if ('const' in s && !equal(s.const, v)) err('const', `must be ${JSON.stringify(s.const)}`);
  if (bad) return false;

  const t = typeOf(v);
  if (t === 'object') {
    for (const k of s.required || []) {
      if (!Object.prototype.hasOwnProperty.call(v, k)) err('required', `is required`, step(k));
    }
    if (bad) return false;
    const props = s.properties || {};
    for (const [k, x] of Object.entries(v)) {
      const at = step(k);
      if (Object.prototype.hasOwnProperty.call(props, k)) sub(props[k], x, at);
      else if (s.additionalProperties === false) err('additionalProperties', 'is not allowed', at);
      else if (typeOf(s.additionalProperties) === 'object') sub(s.additionalProperties, x, at);
      if (bad) return false;
    }
  }
  if (t === 'array' && 'items' in s) {
    for (let i = 0; i < v.length && !bad; i++) sub(s.items, v[i], step(i));
  }
  if (t === 'array' && 'minItems' in s && v.length < s.minItems) err('minItems', `must have at least ${s.minItems} items`);
  if (t === 'number' && 'minimum' in s && v < s.minimum) err('minimum', `must be >= ${s.minimum}`);
  if (t === 'string') {
    if ('minLength' in s || 'maxLength' in s) {
      const len = [...v].length; // characters, not UTF-16 units; counted only when a length rule asks (LD524)
      if ('minLength' in s && len < s.minLength) err('minLength', `must have at least ${s.minLength} characters`);
      if ('maxLength' in s && len > s.maxLength) err('maxLength', `must have at most ${s.maxLength} characters`);
    }
    if ('pattern' in s && !patternOf(s).test(v)) err('pattern', `must match ${s.pattern}`);
  }
  if (bad) return false;

  for (const x of s.allOf || []) {
    sub(x, v, path);
    if (bad) return false;
  }
  if ('anyOf' in s && !s.anyOf.some(ok)) err('anyOf', 'must match at least one schema in anyOf');
  if ('oneOf' in s) {
    const n = s.oneOf.filter(ok).length;
    if (n !== 1) err('oneOf', `must match exactly one schema in oneOf (matched ${n})`);
  }
  if ('not' in s && ok(s.not)) err('not', 'must not match the schema in not');
  if (bad) return false;
  if ('if' in s) {
    if (ok(s.if)) {
      if ('then' in s) sub(s.then, v, path);
    } else if ('else' in s) sub(s.else, v, path);
  }
  return probe ? !bad : errs;
}

function compile(schema) {
  audit(schema, schema, '');
  return (record) => validate(schema, schema, record, null, []);
}

function closed(schema) {
  const s = JSON.parse(JSON.stringify(schema));
  const visit = (o) => {
    if (typeOf(o) !== 'object') return;
    if (o.properties && !('additionalProperties' in o)) o.additionalProperties = false;
    for (const x of Object.values(o.properties || {})) visit(x);
    for (const x of Object.values(o.definitions || {})) visit(x);
    if (typeOf(o.items) === 'object') visit(o.items);
  };
  visit(s);
  return s;
}

module.exports = { compile, closed, SUPPORTED };
