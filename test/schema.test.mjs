import test from 'node:test';
import assert from 'node:assert/strict';
import { validateArguments } from '../src/schema.mjs';

const runIdSchema = {
  properties: { run_id: { type: 'integer', minimum: 1, maximum: 100000000 } },
  required: ['run_id']
};

test('schema: accepts valid integer argument', () => {
  const r = validateArguments(runIdSchema, { run_id: 42 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { run_id: 42 });
});

test('schema: rejects missing required argument', () => {
  const r = validateArguments(runIdSchema, {});
  assert.equal(r.ok, false);
  assert.match(r.error, /Missing required argument: run_id/);
});

test('schema: rejects unexpected argument', () => {
  const r = validateArguments(runIdSchema, { run_id: 1, extra: 'x' });
  assert.equal(r.ok, false);
  assert.match(r.error, /Unexpected argument: extra/);
});

test('schema: rejects wrong type (string for integer)', () => {
  const r = validateArguments(runIdSchema, { run_id: 'five' });
  assert.equal(r.ok, false);
  assert.match(r.error, /Invalid type for argument: run_id/);
});

test('schema: rejects below minimum', () => {
  const r = validateArguments(runIdSchema, { run_id: 0 });
  assert.equal(r.ok, false);
  assert.match(r.error, /below minimum 1/);
});

test('schema: rejects above maximum', () => {
  const r = validateArguments(runIdSchema, { run_id: 999999999 });
  assert.equal(r.ok, false);
  assert.match(r.error, /above maximum/);
});

test('schema: rejects non-object args (string)', () => {
  const r = validateArguments(runIdSchema, 'not an object');
  assert.equal(r.ok, false);
  assert.match(r.error, /plain arguments object/);
});

test('schema: rejects array args', () => {
  const r = validateArguments(runIdSchema, [1, 2]);
  assert.equal(r.ok, false);
  assert.match(r.error, /plain arguments object/);
});

test('schema: rejects class instance (non plain-object prototype)', () => {
  class Foo { constructor() { this.run_id = 1; } }
  const r = validateArguments(runIdSchema, new Foo());
  assert.equal(r.ok, false);
  assert.match(r.error, /plain arguments object/);
});

test('schema: handles empty schema with empty args', () => {
  const r = validateArguments({ properties: {}, required: [] }, {});
  assert.equal(r.ok, true);
});

test('schema: optional argument accepted when present and absent', () => {
  const schema = { properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: [] };
  assert.equal(validateArguments(schema, {}).ok, true);
  assert.equal(validateArguments(schema, { limit: 10 }).ok, true);
  const over = validateArguments(schema, { limit: 100 });
  assert.equal(over.ok, false);
  assert.match(over.error, /above maximum/);
});

test('schema: multiple required, first missing reported', () => {
  const schema = {
    properties: { a: { type: 'integer' }, b: { type: 'integer' } },
    required: ['a', 'b']
  };
  const r = validateArguments(schema, { b: 1 });
  assert.equal(r.ok, false);
  assert.match(r.error, /Missing required argument: a/);
});
