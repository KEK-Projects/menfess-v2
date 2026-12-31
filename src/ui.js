import { CATEGORIES } from './validation.js';

export const mainMenuText = `👋 <b>Menfes Anonim</b>\nKetik menfesmu langsung, atau pilih menu.`;

export const mainMenuKeyboard = {
  inline_keyboard: [
    [{ text: '✍️ Buat Menfes', callback_data: 'menu:compose' }],
    [
      { text: '🕘 Terakhirku', callback_data: 'menu:mine' },
      { text: '📜 Aturan', callback_data: 'menu:rules' },
    ],
  ],
};

export const composeText = `✍️ <b>Tulis menfesmu</b>\nKirim satu pesan teks. Setelah itu pilih kategori dan cek pratinjau.`;

export const composeKeyboard = {
  inline_keyboard: [[{ text: '⬅️ Menu', callback_data: 'menu:home' }]],
};

export const rulesText = `📜 <b>Aturan singkat</b>\n• Tanpa ancaman, pelecehan, spam, atau data pribadi.\n• Tanpa tautan dan promosi berulang.\n• Ada cooldown, batas harian, dan moderasi.\n• Menfes bermasalah dapat dilaporkan dan disembunyikan.`;

export const helpText = `❓ <b>Cara pakai</b>\n1. Ketik menfesmu.\n2. Pilih kategori.\n3. Cek pratinjau lalu kirim.`;

export const backKeyboard = {
  inline_keyboard: [
    [{ text: '✍️ Buat Menfes', callback_data: 'menu:compose' }],
    [{ text: '⬅️ Menu', callback_data: 'menu:home' }],
  ],
};

export function categoryKeyboard(draftId) {
  const entries = Object.entries(CATEGORIES);
  const rows = [];
  for (let index = 0; index < entries.length; index += 2) {
    rows.push(
      entries.slice(index, index + 2).map(([key, category]) => ({
        text: category.label,
        callback_data: `cat:${key}:${draftId}`,
      })),
    );
  }
  rows.push([{ text: '❌ Batal', callback_data: `cancel:${draftId}` }]);
  return { inline_keyboard: rows };
}

export function previewKeyboard(category, draftId) {
  return {
    inline_keyboard: [
      [{ text: '🚀 Kirim', callback_data: `send:${category}:${draftId}` }],
      [
        { text: '🏷️ Kategori', callback_data: `recat:${draftId}` },
        { text: '✏️ Tulis Ulang', callback_data: `rewrite:${draftId}` },
      ],
      [{ text: '❌ Batal', callback_data: `cancel:${draftId}` }],
    ],
  };
}

export function channelKeyboard(botUsername, publicId) {
  return {
    inline_keyboard: [
      [
        { text: '✍️ Kirim Menfes', url: `https://t.me/${botUsername}?start=menfes` },
        { text: '🚩 Laporkan', callback_data: `report:${publicId}` },
      ],
    ],
  };
}

export function publishedKeyboard(channelUsername, messageId, publicId) {
  const rows = [];
  if (channelUsername && messageId) {
    rows.push([
      { text: '🔗 Lihat Menfes', url: `https://t.me/${channelUsername}/${messageId}` },
    ]);
  }
  rows.push([
    { text: '🗑️ Hapus', callback_data: `delete:${publicId}` },
    { text: '✍️ Buat Lagi', callback_data: 'menu:compose' },
  ]);
  rows.push([{ text: '⬅️ Menu', callback_data: 'menu:home' }]);
  return { inline_keyboard: rows };
}

export function adminModerationKeyboard(publicId) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Setujui', callback_data: `admin:approve:${publicId}` },
        { text: '❌ Tolak', callback_data: `admin:reject:${publicId}` },
      ],
      [{ text: '⛔ Blokir Pengirim', callback_data: `admin:ban:${publicId}` }],
    ],
  };
}
