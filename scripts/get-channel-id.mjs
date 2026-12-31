import { requireEnv, run, telegramApi } from './telegram-api.mjs';

run(async () => {
  const username = requireEnv('TELEGRAM_CHANNEL_USERNAME').replace(/^@/, '');
  const chat = await telegramApi('getChat', { chat_id: `@${username}` });
  console.log(`TELEGRAM_CHANNEL_ID=${chat.id}`);
  console.log(`Judul: ${chat.title || '-'}`);
  console.log(`Tipe: ${chat.type}`);
});
