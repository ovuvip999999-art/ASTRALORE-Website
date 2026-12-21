import { runDiagnostics } from './diagnostics.js';
import { logger } from './utils/logger.js';

async function main() {
  logger.info('Starting System Diagnostic...');
  try {
    const results = await runDiagnostics();
    logger.info('Diagnostic Complete.');
    console.table(results);
  } catch (error) {
    logger.error(`Critical failure during diagnostics: ${error.message}`);
    process.exit(1);
  }
}

main();