export class Processor {
  constructor(engine) {
    this.engine = engine;
  }

  process(data) {
    if (this.engine.getStatus() !== 'running') {
      throw new Error('Engine must be running to process data');
    }
    return `Processed: ${data.toUpperCase()}`;
  }
}