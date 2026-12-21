import { WorkflowManager } from './workflow-manager.js';
import { logger } from './utils/logger.js';

async function main() {
  const manager = new WorkflowManager({
    repo: 'user/taskflow',
    branch: 'development',
    workflowId: 'build-and-test-uuid-12345'
  });

  logger.info('Starting TaskFlow Build Orchestration...');

  try {
    const result = await manager.orchestrate();
    
    if (result.status === 'success') {
      logger.info('✅ Build Completed Successfully!');
      logger.info(`Artifact Link: ${result.artifactUrl}`);
      logger.info(`Test Summary: ${result.testSummary}`);
    } else {
      logger.error('❌ Build Failed!');
      logger.error(`Failure Stage: ${result.failedStage}`);
      logger.error(`Diagnostics: ${result.diagnostics}`);
    }
  } catch (error) {
    logger.error(`Critical Orchestration Error: ${error.message}`);
  }
}

main();