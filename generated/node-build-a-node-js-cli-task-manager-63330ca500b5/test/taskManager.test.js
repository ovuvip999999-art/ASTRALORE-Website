import { test } from 'node:test';
import assert from 'node:assert';
import { TaskManager } from '../src/TaskManager.js';

// Mock Store
class MockStore {
  constructor() {
    this.data = [];
  }
  async load() { return this.data; }
  async save(tasks) { this.data = tasks; }
  async clear() { this.data = []; }
}

test('TaskManager Logic', async (t) => {
  const store = new MockStore();
  const manager = new TaskManager(store);
  await manager.init();

  await t.test('should add a task', async () => {
    await manager.addTask('Test Task');
    const tasks = await manager.listTasks();
    assert.strictEqual(tasks.length, 1);
    assert.strictEqual(tasks[0].description, 'Test Task');
  });

  await t.test('should mark task as completed', async () => {
    const tasks = await manager.listTasks();
    const id = tasks[0].id;
    await manager.completeTask(id);
    const updatedTasks = await manager.listTasks();
    assert.strictEqual(updatedTasks[0].completed, true);
  });

  await t.test('should remove a task', async () => {
    const tasks = await manager.listTasks();
    const id = tasks[0].id;
    await manager.removeTask(id);
    const remaining = await manager.listTasks();
    assert.strictEqual(remaining.length, 0);
  });

  await t.test('should throw error when task not found', async () => {
    await assert.rejects(
      async () => await manager.completeTask(999999),
      /Task not found/
    );
  });
});