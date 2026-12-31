import { handleUpdate } from '../src/bot.js';
import { getConfig } from '../src/config.js';
import { safeEqual } from '../src/crypto.js';

export default async function handler(request) {
  if (request.method !== 'POST') {
    return Response.json({ ok: false, error: 'method_not_allowed' }, { status: 405 });
  }

  let config;
  try {
    config = getConfig();
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', event: 'config_invalid', error: error.message }));
    return Response.json({ ok: false, error: 'server_misconfigured' }, { status: 500 });
  }

  const secret = request.headers.get('x-telegram-bot-api-secret-token') || '';
  if (!safeEqual(secret, config.webhookSecret)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'invalid_json' }, { status: 400 });
  }

  // Selalu akui update yang valid setelah diproses atau ditangani errornya.
  // Ini mencegah Telegram mengirim ulang update yang sama berkali-kali.
  await handleUpdate(update);
  return Response.json({ ok: true });
}
