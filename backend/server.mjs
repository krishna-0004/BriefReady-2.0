import { getEnv } from './configs/env.mjs';
import { connectDB, disconnectDB } from './configs/db.mjs';
import { createApp } from './app.mjs';
import { startTelegramPolling } from './services/telegramService.mjs';
import { startAutoClarifyPolling } from './services/autoClarifyScheduler.mjs';
import { migrateAllLegacyRequirementSlots } from './services/requirementService.mjs';

async function start() {
  let env;
  try {
    env = getEnv();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  try {
    await connectDB(env.MONGODB_URI);
    await migrateAllLegacyRequirementSlots();
    console.log('Connected to MongoDB');
  } catch (err) {
    console.error('Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }

  const app = createApp();
  let telegramHandle = { stop: () => {} };
  let autoClarifyHandle = { stop: () => {} };

  const server = app.listen(env.PORT, () => {
    console.log(`Backend listening on http://localhost:${env.PORT}`);
    telegramHandle = startTelegramPolling();
    autoClarifyHandle = startAutoClarifyPolling();
  });

  const shutdown = async () => {
    telegramHandle.stop('SIGTERM');
    autoClarifyHandle.stop();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
