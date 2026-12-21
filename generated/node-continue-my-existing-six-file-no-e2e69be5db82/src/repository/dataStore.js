export class DataStore {
  constructor() {
    this.storage = {};
  }

  save(key, value) {
    this.storage[key] = value;
  }

  get(key) {
    return this.storage[key];
  }
}