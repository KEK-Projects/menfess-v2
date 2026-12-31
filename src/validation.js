export const CATEGORIES = Object.freeze({
  crush: { label: '💌 Crush', hashtag: '#crush' },
  curhat: { label: '💬 Curhat', hashtag: '#curhat' },
  tanya: { label: '❓ Tanya', hashtag: '#tanya' },
  seru: { label: '🎉 Seru', hashtag: '#seru' },
  info: { label: '📢 Info', hashtag: '#info' },
  lainnya: { label: '✨ Lainnya', hashtag: '#menfes' },
});

export function normalizeText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizedForHash(value) {
  return normalizeText(value).toLowerCase().replace(/\s+/g, ' ');
}

export function validateMenfes(rawText, options) {
  const text = normalizeText(rawText);
  const length = [...text].length;

  if (length < options.minLength) {
    return { ok: false, text, error: `Menfesmu terlalu pendek. Tulis minimal ${options.minLength} karakter ya.` };
  }
  if (length > options.maxLength) {
    return { ok: false, text, error: `Menfesmu terlalu panjang. Maksimal ${options.maxLength} karakter ya.` };
  }
  if (!options.allowLinks && /(?:https?:\/\/|www\.|t\.me\/|telegram\.me\/)/i.test(text)) {
    return { ok: false, text, error: 'Tautan belum diizinkan agar channel bebas spam dan phishing.' };
  }
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) {
    return { ok: false, text, error: 'Jangan cantumkan alamat email pribadi di menfes.' };
  }
  if (/(?:\+?62|0)8\d{7,12}\b/.test(text.replace(/[\s-]/g, ''))) {
    return { ok: false, text, error: 'Jangan cantumkan nomor telepon pribadi di menfes.' };
  }
  if ((text.match(/@[A-Za-z0-9_]{5,32}/g) || []).length > 3) {
    return { ok: false, text, error: 'Terlalu banyak mention. Gunakan maksimal 3 mention.' };
  }
  if (/(.)\1{14,}/u.test(text)) {
    return { ok: false, text, error: 'Kurangi karakter berulang agar pesanmu nyaman dibaca.' };
  }

  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 30) {
    const uppercase = letters.replace(/[^A-Z]/g, '').length;
    if (uppercase / letters.length > 0.85) {
      return { ok: false, text, error: 'Hindari menulis hampir seluruh pesan dengan huruf kapital.' };
    }
  }

  const lower = text.toLowerCase();
  const blocked = options.blockedWords.find((word) => word && lower.includes(word));
  if (blocked) {
    return { ok: false, text, error: 'Pesanmu mengandung kata yang diblokir oleh aturan komunitas.' };
  }

  return { ok: true, text, error: '' };
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function formatMenfes(categoryKey, body, botUsername) {
  const category = CATEGORIES[categoryKey] || CATEGORIES.lainnya;
  const username = String(botUsername || '').replace(/^@/, '');
  const footer = username
    ? `\n\n<blockquote><i>kirim menfess melalui @${escapeHtml(username)}</i></blockquote>`
    : '';
  return `${category.label} <b>${category.hashtag}</b>\n\n${escapeHtml(body)}${footer}`;
}

export function isCategory(value) {
  return Object.hasOwn(CATEGORIES, value);
}
