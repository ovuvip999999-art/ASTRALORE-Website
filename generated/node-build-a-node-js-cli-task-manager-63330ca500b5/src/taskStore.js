import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const DB_PATH = './tasks.json';

export class TaskStore {
  async load() {
    if (!existsSync(DB_PATH)) {
      return [];
    }
    try {
      const data = await readFile(DB_PATH, 'utf-8');
      return JSON.parse(data);
    } catch (error) {
      return [];
    }
  }

  async save(tasks) {
    await writeFile(DB_PATH, JSON.stringify(tasks, null, 2));
  }

  async clear() {
    if (existsSync(DB_PATH)) {
      await writeFile(DB_PATH, JSON.stringify([]));
    }
  }
}