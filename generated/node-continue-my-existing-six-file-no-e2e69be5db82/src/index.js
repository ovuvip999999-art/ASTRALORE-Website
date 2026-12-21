import { UserService } from './services/userService.js';
import { logger } from './utils/logger.js';
import { config } from './config/appConfig.js';

logger.info(`Starting ${config.appName} v${config.version}...`);

const userService = new UserService();
const user = userService.createUser('John Doe', 'john@example.com');

logger.info(`Created user: ${user.name} with ID: ${user.id}`);
logger.info(`Total users: ${userService.getAllUsers().length}`);