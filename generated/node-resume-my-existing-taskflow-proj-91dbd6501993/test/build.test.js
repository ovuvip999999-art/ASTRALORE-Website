import { test } from 'node:test';
import assert from 'node:assert';
import { validateBuild } from '../src/validator.js';

test('Build validator should return success for valid manifest', async (t) => {
  const result = await validateBuild();
  assert.strictEqual(result.success, true);
  assert.strictEqual(typeof result.filesVerified, 'number');
});

test('Build validator should identify the correct branch', async (t) => {
  const result = await validateBuild();
  assert.strictEqual(result.branch, 'astra-project/a5a34896-node-63330ca500b5');
});