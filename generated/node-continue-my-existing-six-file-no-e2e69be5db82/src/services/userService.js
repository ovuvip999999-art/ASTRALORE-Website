import { v4 as uuidv4 } from 'uuid';
import { User } from '../models/user.js';

export class UserService {
  constructor() {
    this.users = new Map();
  }

  createUser(name, email) {
    const id = uuidv4();
    const user = new User(id, name, email);
    this.users.set(id, user);
    return user;
  }

  getUser(id) {
    return this.users.get(id);
  }

  getAllUsers() {
    return Array.from(this.users.values());
  }
}