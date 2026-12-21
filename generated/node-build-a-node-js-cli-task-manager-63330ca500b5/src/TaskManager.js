export class TaskManager {
  constructor(store) {
    this.store = store;
    this.tasks = [];
  }

  async init() {
    this.tasks = await this.store.load();
  }

  async addTask(description) {
    if (!description) throw new Error('Task description is required');
    const newTask = {
      id: Date.now(),
      description,
      completed: false,
      createdAt: new Date().toISOString()
    };
    this.tasks.push(newTask);
    await this.store.save(this.tasks);
    return newTask;
  }

  async listTasks() {
    return this.tasks;
  }

  async completeTask(id) {
    const index = this.tasks.findIndex(t => t.id === parseInt(id));
    if (index === -1) throw new Error('Task not found');
    this.tasks[index].completed = true;
    await this.store.save(this.tasks);
    return this.tasks[index];
  }

  async removeTask(id) {
    const initialLength = this.tasks.length;
    this.tasks = this.tasks.filter(t => t.id !== parseInt(id));
    if (this.tasks.length === initialLength) throw new Error('Task not found');
    await this.store.save(this.tasks);
  }

  async clearAll() {
    this.tasks = [];
    await this.store.clear();
  }
}