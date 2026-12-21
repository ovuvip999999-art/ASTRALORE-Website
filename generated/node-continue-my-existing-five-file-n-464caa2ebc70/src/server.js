import express from 'express';

export function startServer(port) {
  const app = express();

  app.get('/', (req, res) => {
    res.json({ status: 'online', message: 'ASTRA Node.js Service is running' });
  });

  app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });
}