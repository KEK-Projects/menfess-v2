import { requireEnv, run, telegramApi } from './telegram-api.mjs';

run(async () => {
  const botUsername = requireEnv('TELEGRAM_BOT_USERNAME').replace(/^@/, '');
  const chatId = process.env.TELEGRAM_PIN_CHAT_ID?.trim() || requireEnv('TELEGRAM_CHANNEL_ID');
  const message = await telegramApi('sendMessage', {
    chat_id: chatId,
    text: '✍️ <b>Kirim Menfes Anonim</b>\n\nTekan tombol di bawah untuk membuka bot secara privat. Instruksi tidak akan memenuhi room ini.',
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: {
      inline_keyboard: [
        [{ text: '✍️ Buat Menfes', url: `https://t.me/${botUsername}?start=menfes` }],
      ],
    },
  });
  console.log(`Pesan terkirim dengan ID ${message.message_id}. Pin pesan tersebut secara manual.`);
});
