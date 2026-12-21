import { TaskManager } from './TaskManager.js';
import { TaskStore } from './taskStore.js';

async function main() {
  const store = new TaskStore();
  const manager = new TaskManager(store);
  await manager.init();

  const [,, command, ...args] = process.argv;

  try {
    switch (command) {
      case 'add':
        const task = await manager.addTask(args.join(' '));
        console.log(`[ADDED] ID: ${task.id} - ${task.description}`);
        break;

      case 'list':
        const tasks = await manager.listTasks();
        if (tasks.length === 0) {
          console.log('No tasks found.');
        } else {
          console.log('\n--- Your Tasks ---');
          tasks.forEach(t => {
            const status = t.completed ? '[X]' : '[ ]';
            console.log(`${status} ${t.id}: ${t.description}`);
          });
        }
        break;

      case 'done':
        if (!args[0]) throw new Error('Task ID required');
        await manager.completeTask(args[0]);
        console.log(`[DONE] Task ${args[0]} marked as completed.`);
        break;

      case 'remove':
        if (!args[0]) throw new Error('Task ID required');
        await manager.removeTask(args[0]);
        console.log(`[REMOVED] Task ${args[0]} deleted.`);
        break;

      case 'clear':
        await manager.clearAll();
        console.log('[CLEARED] All tasks removed.');
        break;

      default:
        console.log('Usage: node src/index.js <command> [args]');
        console.log('Commands: add <desc>, list, done <id>, remove <id>, clear');
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();