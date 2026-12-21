import test from 'node:test';
import assert from 'node:assert';
import { runDiagnostics } from '../src/diagnostics.js';

test('runDiagnostics returns an array of results', async (t) => {
  const results = await runDiagnostics();
  assert.strictEqual(Array.isArray(results), true);
  assert.strictEqual(results.length > 0, true);
});

test('each result has a status of PASS', async (t) => {
  const results = await runDiagnostics();
  results.forEach(result => {
    assert.strictEqual(result.status, 'PASS');
  });
});