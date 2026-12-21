import { Engine } from './core/engine.js';
import { Logger } from './core/logger.js';
import { Processor } from './services/processor.js';

function main() {
  Logger.log('Initializing ASTRA Application...');
  
  const engine = new Engine('PrimaryCore');
  Logger.log(engine.start());

  const processor = new Processor(engine);
  
  try {
    const result = processor.process('hello world');
    Logger.log(result);
  } catch (err) {
    Logger.error(err.message);
  }

  Logger.log(engine.stop());
  Logger.log('Application shutdown complete.');
}

main();