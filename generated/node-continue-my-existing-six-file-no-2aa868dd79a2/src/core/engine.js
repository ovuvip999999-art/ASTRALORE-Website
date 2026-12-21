const { v4: uuidv4 } = require('uuid');

class Engine {
  constructor(name) {
    this.name = name;
    this.id = uuidv4();
    this.status = 'initialized';
  }

  process(data) {
    if (!data) throw new Error('No data provided');
    return {
      id: this.id,
      engine: this.name,
      processedAt: new Date().toISOString(),
      payload: data
    };
  }

  getStatus() {
    return this.status;
  }
}

module.exports = Engine;