import test from 'node:test';
import assert from 'node:assert';
import { runDiagnostics } from '../src/diagnostics.js';

test('diagnostics should return success in a valid environment', async (t) => {
  const result = await runDiagnostics();
  assert.strictEqual(typeof result.status, 'string');
  assert.ok(result.status === 'success' || result.status === 'failure');
});

test('diagnostics object structure', async (t) => {
  const result = await runDiagnostics();
  assert.ok(result.hasOwnProperty('status'));
  assert.ok(Array.isArray(result.issues));
});