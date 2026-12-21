import { test } from 'node:test';
import assert from 'node:assert';
import { TaskService } from './taskService.js';
import { Task } from '../models/task.js';

test('TaskService should add and retrieve tasks', () => {
  const service = new TaskService();
  const task = new Task('Test Task', 'Description');
  
  service.addTask(task);
  const tasks = service.getTasks();
  
  assert.strictEqual(tasks.length, 1);
  assert.strictEqual(tasks[0].title, 'Test Task');
});

test('TaskService should find task by ID', () => {
  const service = new TaskService();
  const task = new Task('Find Me', 'Desc');
  service.addTask(task);
  
  const found = service.findTaskById(task.id);
  assert.strictEqual(found.id, task.id);
});

test('TaskService should remove tasks', () => {
  const service = new TaskService();
  const task = new Task('Delete Me', 'Desc');
  service.addTask(task);
  
  const removed = service.removeTask(task.id);
  assert.strictEqual(removed, true);
  assert.strictEqual(service.getTasks().length, 0);
});