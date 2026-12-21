import { logger } from '../utils/logger.js';

export class TaskService {
  constructor() {
    this.tasks = [];
  }

  addTask(task) {
    this.tasks.push(task);
    logger.info(`Task added: ${task.id}`);
    return task;
  }

  getTasks() {
    return this.tasks;
  }

  findTaskById(id) {
    return this.tasks.find(t => t.id === id);
  }

  removeTask(id) {
    const index = this.tasks.findIndex(t => t.id === id);
    if (index !== -1) {
      this.tasks.splice(index, 1);
      logger.info(`Task removed: ${id}`);
      return true;
    }
    return false;
  }
}