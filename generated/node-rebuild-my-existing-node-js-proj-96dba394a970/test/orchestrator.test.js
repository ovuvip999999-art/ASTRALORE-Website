import { test } from 'node:test';
import assert from 'node:assert';
import { WorkflowManager } from '../src/workflow-manager.js';

test('WorkflowManager should report success when workflow completes successfully', async () => {
  const manager = new WorkflowManager({
    repo: 'test/repo',
    branch: 'main',
    workflowId: 'test-id'
  });

  // We mock the internal polling to return success immediately for the test
  manager.pollWorkflowStatus = async () => ({
    status: 'completed',
    conclusion: 'success'
  });

  const result = await manager.orchestrate();
  assert.strictEqual(result.status, 'success');
  assert.ok(result.artifactUrl.includes('taskflow-build.zip'));
});

test('WorkflowManager should report failure when workflow fails', async () => {
  const manager = new WorkflowManager({
    repo: 'test/repo',
    branch: 'main',
    workflowId: 'test-id'
  });

  manager.pollWorkflowStatus = async () => ({
    status: 'completed',
    conclusion: 'failure',
    failedStep: 'Linting',
    errorLog: 'Missing semicolon'
  });

  const result = await manager.orchestrate();
  assert.strictEqual(result.status, 'failed');
  assert.strictEqual(result.failedStage, 'Linting');
});