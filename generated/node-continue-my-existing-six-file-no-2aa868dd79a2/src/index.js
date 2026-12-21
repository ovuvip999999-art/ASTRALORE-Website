const Engine = require('./core/engine');
const DataService = require('./services/dataService');

async function main() {
  console.log('Starting Application...');
  
  const engine = new Engine('PrimaryEngine');
  const service = new DataService(engine);

  try {
    const result = await service.executeTask({ key: 'value', type: 'test' });
    console.log('Task Completed Successfully:');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error('Application Error:', error.message);
    process.exit(1);
  }
}

main();