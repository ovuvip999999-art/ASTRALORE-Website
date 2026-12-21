class DataService {
  constructor(engine) {
    this.engine = engine;
  }

  async executeTask(input) {
    // Simulate async work
    return new Promise((resolve) => {
      setTimeout(() => {
        const result = this.engine.process(input);
        resolve(result);
      }, 10);
    });
  }
}

module.exports = DataService;