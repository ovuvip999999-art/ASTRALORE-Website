import test from 'node:test';
import assert from 'node:assert';
import { UserService } from './userService.js';

test('UserService should create and retrieve users', async (t) => {
  const userService = new UserService();
  const name = 'Alice';
  const email = 'alice@example.com';

  const user = userService.createUser(name, email);

  assert.strictEqual(user.name, name);
  assert.strictEqual(user.email, email);
  assert.ok(user.id);

  const retrieved = userService.getUser(user.id);
  assert.deepStrictEqual(retrieved, user);
});

test('UserService should return all users', async (t) => {
  const userService = new UserService();
  userService.createUser('User 1', 'u1@test.com');
  userService.createUser('User 2', 'u2@test.com');

  const users = userService.getAllUsers();
  assert.strictEqual(users.length, 2);
});