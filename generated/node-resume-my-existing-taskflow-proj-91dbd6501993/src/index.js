import { validateBuild } from './validator.js';

async function main() {
  console.log('Initializing TaskFlow Build Approval Process...');
  try {
    const result = await validateBuild();
    if (result.success) {
      console.log('✅ Build Approval Granted: All files match the specified branch manifest.');
    } else {
      console.error('❌ Build Approval Denied:', result.error);
      process.exit(1);
    }
  } catch (err) {
    console.error('Critical error during build approval:', err.message);
    process.exit(1);
  }
}

main();