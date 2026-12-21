import { v4 as uuidv4 } from 'uuid';
import { Task } from '../models/task.js';

export class TaskService {
  constructor() {
    this.tasks = [];
  }

  addTask(title) {
    const id = uuidv4();
    const newTask = new Task(id, title);
    this.tasks.push(newTask);
    return newTask;
  }

  getTasks() {
    return this.tasks;
  }

  completeTask(id) {
    const task = this.tasks.find(t => t.id === id);
    if (task) {
      task.completed = true;
      return true;
    }
    return false;
  }
}