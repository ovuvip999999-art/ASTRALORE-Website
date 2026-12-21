const test = require('node:test');
const assert = require('node:assert');
const Engine = require('../core/engine');
const DataService = require('./dataService');

test('DataService execution', async () => {
  const engine = new Engine('TestEngine');
  const service = new DataService(engine);
  const input = { test: true };
  
  const result = await service.executeTask(input);
  
  assert.strictEqual(result.engine, 'TestEngine');
  assert.deepStrictEqual(result.payload, input);
});