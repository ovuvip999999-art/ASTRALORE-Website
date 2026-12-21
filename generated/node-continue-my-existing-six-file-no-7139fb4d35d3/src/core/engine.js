import { v4 as uuidv4 } from 'uuid';

export class Engine {
  constructor(name) {
    this.name = name;
    this.id = uuidv4();
    this.status = 'initialized';
  }

  start() {
    this.status = 'running';
    return `Engine ${this.name} (ID: ${this.id}) is now ${this.status}.`;
  }

  stop() {
    this.status = 'stopped';
    return `Engine ${this.name} has been ${this.status}.`;
  }

  getStatus() {
    return this.status;
  }
}