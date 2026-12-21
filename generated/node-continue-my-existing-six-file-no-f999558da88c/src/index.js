import { TaskService } from './services/taskService.js';
import { logger } from './utils/logger.js';

const service = new TaskService();

logger.info('Starting Application...');

const task1 = service.addTask('Initialize Project Structure');
logger.info(`Added task: ${task1.title} (${task1.id})`);

const task2 = service.addTask('Implement Core Services');
logger.info(`Added task: ${task2.title} (${task2.id})`);

service.completeTask(task1.id);
logger.info('Task 1 marked as completed.');

logger.info('Current Task List:');
console.table(service.getTasks());

logger.info('Application execution finished successfully.');