import { CATEGORIES } from './validation.js';

export const mainMenuText = `👋 <b>Halo, selamat datang di Menfes Anonim.</b>

Kirim pesanmu di sini secara privat. Setelah kamu konfirmasi, pesan akan diterbitkan ke channel tanpa nama, username, atau foto profilmu.

Pilih menu di bawah, atau langsung ketik menfesmu.`;

export const mainMenuKeyboard = {
  inline_keyboard: [
    [{ text: '✍️ Buat Menfes', callback_data: 'menu:compose' }],
    [
      { text: '🕘 Menfes Terakhirku', callback_data: 'menu:mine' },
      { text: '📜 Aturan', callback_data: 'menu:rules' },
    ],
    [{ text: '❓ Bantuan', callback_data: 'menu:help' }],
  ],
};

export const composeText = `✍️ <b>Tulis menfesmu sekarang.</b>

Cukup kirim satu pesan teks. Setelah itu kamu memilih kategori dan melihat pratinjau sebelum diterbitkan.

Jangan cantumkan nomor telepon, email, alamat, atau data pribadi orang lain.`;

export const composeKeyboard = {
  inline_keyboard: [[{ text: '⬅️ Kembali ke Menu', callback_data: 'menu:home' }]],
};

export const rulesText = `📜 <b>Aturan Menfes</b>

• Dilarang mengancam, melecehkan, atau menyebarkan data pribadi.
• Dilarang spam, promosi berulang, tautan phishing, dan konten ilegal.
• Satu menfes maksimal sesuai batas yang ditampilkan bot.
• Ada cooldown dan batas harian agar channel tetap nyaman.
• Menfes yang dilaporkan beberapa pengguna dapat disembunyikan otomatis.
• Admin dapat menolak menfes dan memblokir pengirim yang melanggar.

Anonimitasmu dijaga dari publik. Untuk moderasi, sistem menyimpan identitas teknis secara terenkripsi dan hanya digunakan bila terjadi pelanggaran.`;

export const helpText = `❓ <b>Bantuan</b>

1. Tekan <b>Buat Menfes</b> atau langsung ketik pesanmu.
2. Pilih kategori.
3. Periksa pratinjau, lalu tekan <b>Kirim Sekarang</b>.
4. Kamu menerima tautan menfes dan tombol untuk menghapusnya.

Semua instruksi hanya muncul di chat privat ini. Di grup atau channel, bot hanya menerbitkan menfes final dan satu tombol untuk membuka bot.`;

export const backKeyboard = {
  inline_keyboard: [
    [{ text: '✍️ Buat Menfes', callback_data: 'menu:compose' }],
    [{ text: '⬅️ Menu Utama', callback_data: 'menu:home' }],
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
      [{ text: '🚀 Kirim Sekarang', callback_data: `send:${category}:${draftId}` }],
      [
        { text: '🏷️ Ganti Kategori', callback_data: `recat:${draftId}` },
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
    { text: '🗑️ Hapus Menfes Ini', callback_data: `delete:${publicId}` },
    { text: '✍️ Buat Lagi', callback_data: 'menu:compose' },
  ]);
  rows.push([{ text: '⬅️ Menu Utama', callback_data: 'menu:home' }]);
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
