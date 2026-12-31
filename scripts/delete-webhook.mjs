import { run, telegramApi } from './telegram-api.mjs';

run(async () => {
  const result = await telegramApi('deleteWebhook', { drop_pending_updates: false });
  console.log('Webhook dihapus:', result);
});
