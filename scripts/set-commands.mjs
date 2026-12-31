import { run, telegramApi } from './telegram-api.mjs';

run(async () => {
  await telegramApi('setMyCommands', {
    scope: { type: 'all_private_chats' },
    commands: [
      { command: 'start', description: 'Buka menu utama' },
      { command: 'menfes', description: 'Buat menfes anonim' },
      { command: 'terakhir', description: 'Lihat menfes terakhirmu' },
      { command: 'aturan', description: 'Baca aturan komunitas' },
      { command: 'bantuan', description: 'Cara menggunakan bot' },
      { command: 'batal', description: 'Batalkan draft' },
    ],
  });

  // Kosongkan menu perintah di grup agar pengguna tidak terdorong
  // menjalankan instruksi bot di room publik.
  await telegramApi('setMyCommands', {
    scope: { type: 'all_group_chats' },
    commands: [],
  });

  await telegramApi('setMyDescription', {
    description:
      'Kirim menfes secara anonim melalui chat privat. Pilih kategori, periksa pratinjau, lalu terbitkan ke channel tanpa menampilkan identitasmu.',
  });
  await telegramApi('setMyShortDescription', {
    short_description: 'Bot menfes anonim yang privat dan mudah digunakan.',
  });

  console.log('Perintah privat dan deskripsi bot berhasil diatur. Menu perintah grup dikosongkan.');
});
