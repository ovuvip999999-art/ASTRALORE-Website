import test from 'node:test';
import assert from 'node:assert';
import { Engine } from './engine.js';

test('Engine lifecycle management', async (t) => {
  const engine = new Engine('TestEngine');

  await t.test('initial state is initialized', () => {
    assert.strictEqual(engine.getStatus(), 'initialized');
  });

  await t.test('start() changes status to running', () => {
    engine.start();
    assert.strictEqual(engine.getStatus(), 'running');
  });

  await t.test('stop() changes status to stopped', () => {
    engine.stop();
    assert.strictEqual(engine.getStatus(), 'stopped');
  });
});