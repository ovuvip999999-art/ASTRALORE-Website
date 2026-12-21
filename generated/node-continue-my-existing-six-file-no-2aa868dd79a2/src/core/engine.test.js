const test = require('node:test');
const assert = require('node:assert');
const Engine = require('./engine');

test('Engine initialization', () => {
  const engine = new Engine('TestEngine');
  assert.strictEqual(engine.name, 'TestEngine');
  assert.strictEqual(engine.status, 'initialized');
  assert.ok(engine.id);
});

test('Engine processing', () => {
  const engine = new Engine('TestEngine');
  const input = { foo: 'bar' };
  const result = engine.process(input);
  
  assert.strictEqual(result.engine, 'TestEngine');
  assert.deepStrictEqual(result.payload, input);
  assert.ok(result.processedAt);
});

test('Engine error handling', () => {
  const engine = new Engine('TestEngine');
  assert.throws(() => engine.process(null), /No data provided/);
});