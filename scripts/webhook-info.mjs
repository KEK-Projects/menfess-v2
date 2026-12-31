import { run, telegramApi } from './telegram-api.mjs';

run(async () => {
  const info = await telegramApi('getWebhookInfo');
  console.log(JSON.stringify(info, null, 2));
});
