import test from 'node:test';
import assert from 'node:assert';
import { Engine } from '../core/engine.js';
import { Processor } from './processor.js';

test('Processor logic', async (t) => {
  const engine = new Engine('TestEngine');
  const processor = new Processor(engine);

  await t.test('throws error if engine is not running', () => {
    assert.throws(() => {
      processor.process('test');
    }, /Engine must be running/);
  });

  await t.test('processes data correctly when engine is running', () => {
    engine.start();
    const result = processor.process('data');
    assert.strictEqual(result, 'Processed: DATA');
  });
});