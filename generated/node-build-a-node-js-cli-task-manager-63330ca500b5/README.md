# TaskFlow CLI

A simple command-line interface for managing your daily tasks.

## Installation

1. Clone or download this repository.
2. Run `npm install` (though no external dependencies are required).

## Usage

Run the application using `node src/index.js` followed by commands.

### Commands

- `add <task>`: Add a new task
- `list`: List all tasks
- `done <id>`: Mark a task as completed
- `remove <id>`: Delete a task
- `clear`: Remove all tasks

### Examples

```bash
node src/index.js add "Buy groceries"
node src/index.js list
node src/index.js done 0
node src/index.js remove 0
```