import { Task } from './models/task.js';
import { TaskService } from './services/taskService.js';
import { logger } from './utils/logger.js';

const service = new TaskService();

logger.info('Starting Application...');

const task1 = new Task('Setup Project', 'Initialize the repository structure');
service.addTask(task1);

const task2 = new Task('Write Tests', 'Ensure all modules work correctly');
service.addTask(task2);

logger.info(`Current Task Count: ${service.getTasks().length}`);
logger.info('Application execution completed successfully.');