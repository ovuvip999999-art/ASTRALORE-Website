import { test } from 'node:test';
import assert from 'node:assert';
import { TaskService } from './taskService.js';

test('TaskService should add tasks correctly', () => {
  const service = new TaskService();
  const task = service.addTask('Test Task');
  
  assert.strictEqual(task.title, 'Test Task');
  assert.strictEqual(service.getTasks().length, 1);
  assert.strictEqual(task.completed, false);
});

test('TaskService should complete tasks', () => {
  const service = new TaskService();
  const task = service.addTask('Unfinished Task');
  
  const success = service.completeTask(task.id);
  
  assert.strictEqual(success, true);
  assert.strictEqual(task.completed, true);
});

test('TaskService should return false when completing non-existent task', () => {
  const service = new TaskService();
  const success = service.completeTask('non-existent-id');
  
  assert.strictEqual(success, false);
});