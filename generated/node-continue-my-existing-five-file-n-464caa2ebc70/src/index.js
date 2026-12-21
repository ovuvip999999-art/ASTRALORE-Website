import { startServer } from './server.js';
import { runDiagnostics } from './diagnostics.js';

async function main() {
  console.log('--- ASTRA Diagnostic Runner ---');
  
  try {
    const results = await runDiagnostics();
    console.log('Diagnostic Results:', results);

    if (results.status === 'success') {
      console.log('System healthy. Starting server...');
      startServer(3000);
    } else {
      console.error('System unhealthy. Fix errors before starting server.');
      process.exit(1);
    }
  } catch (error) {
    console.error('Fatal error during startup:', error.message);
    process.exit(1);
  }
}

main();