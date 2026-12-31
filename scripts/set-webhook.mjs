import { requireEnv, run, telegramApi } from './telegram-api.mjs';

run(async () => {
  const baseUrl = requireEnv('PUBLIC_BASE_URL').replace(/\/$/, '');
  const result = await telegramApi('setWebhook', {
    url: `${baseUrl}/api/telegram`,
    secret_token: requireEnv('TELEGRAM_WEBHOOK_SECRET'),
    allowed_updates: ['message', 'callback_query'],
    max_connections: 20,
    drop_pending_updates: false,
  });
  console.log('Webhook berhasil diatur:', result);
});
