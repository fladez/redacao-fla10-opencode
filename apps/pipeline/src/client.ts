import { Client } from '@temporalio/client';
import { newsroomWorkflow } from './workflow';

async function run() {
  const client = new Client();
  const handle = await client.workflow.start(newsroomWorkflow, {
    taskQueue: 'newsroom',
    workflowId: `newsroom-${Date.now()}`,
    args: [process.argv[2] ?? 'Flamengo: próximos jogos e situação do elenco'],
  });
  console.log('Workflow iniciado:', handle.workflowId);
}

run().catch(console.error);
