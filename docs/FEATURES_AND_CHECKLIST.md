# Saran Fitur dan Checklist Bot Menfes

## Prinsip pengalaman pengguna

- Pengguna tidak perlu menghafal command. Satu tombol utama dan kemampuan langsung mengetik sudah cukup.
- Semua instruksi berada di chat privat.
- Room publik hanya berisi menfes final, komentar, reaksi bawaan, dan satu pesan pin.
- Setiap langkah memakai inline keyboard dan mengedit pesan yang sama.
- Pengguna selalu melihat pratinjau sebelum menfes diterbitkan.
- Error menjelaskan tindakan berikutnya, bukan menampilkan istilah teknis.
- Draft memiliki masa berlaku agar pengguna tidak mengirim pesan lama tanpa sadar.

## Fitur MVP yang sudah termasuk

- [x] Menu privat
- [x] Draft teks
- [x] Kategori dan hashtag
- [x] Pratinjau
- [x] Ganti kategori
- [x] Tulis ulang dan batal
- [x] Moderasi pengirim baru
- [x] Persetujuan dan penolakan admin
- [x] Blokir dan buka blokir pengirim
- [x] Cooldown dan batas harian
- [x] Anti-duplikat harian
- [x] Filter tautan dan data pribadi dasar
- [x] Laporan pengguna
- [x] Penyembunyian otomatis berdasarkan laporan
- [x] Hapus menfes sendiri
- [x] Riwayat lima menfes terakhir
- [x] Statistik admin
- [x] Penghapusan command bot di grup
- [x] Deep-link dari channel ke chat privat

## Fitur yang disarankan setelah MVP stabil

### Prioritas berikutnya

- [ ] Jam operasional menfes, misalnya hanya dibuka pada jam tertentu.
- [ ] Pengumuman otomatis saat menfes dibuka atau ditutup, dibatasi satu pesan per perubahan status.
- [ ] Kategori tema mingguan yang dapat diganti admin.
- [ ] Daftar kata terlarang dari database dengan cache Redis.
- [ ] Antrean publikasi untuk mencegah lonjakan posting dan batas Telegram.
- [ ] Ringkasan moderasi harian untuk admin.
- [ ] Ekspor backup terjadwal dan terenkripsi.
- [ ] Alert penggunaan kuota Vercel, Supabase, dan Upstash.

### Tambahkan hanya bila benar-benar dibutuhkan

- [ ] Foto dan media.
- [ ] Balasan anonim berantai.
- [ ] Polling atau voting khusus.
- [ ] Dashboard web.
- [ ] Multi-channel.
- [ ] Sistem poin atau reputasi publik.
- [ ] AI moderation.

Media, balasan berantai, dan reputasi publik dapat meningkatkan interaksi, tetapi juga meningkatkan spam, pelecehan, kebutuhan moderasi, dan pemakaian kuota.

## Checklist sebelum rilis publik

### Telegram

- [ ] Bot dibuat melalui BotFather.
- [ ] Privacy mode bot diaktifkan.
- [ ] Bot menjadi admin channel dengan izin posting dan menghapus pesan.
- [ ] Bot menjadi admin grup diskusi bila perlu menghapus command.
- [ ] Menu command hanya tersedia di chat privat.
- [ ] Pesan pin hanya berisi tombol menuju bot.
- [ ] Reaksi dan komentar memakai fitur bawaan Telegram.
- [ ] Slow mode grup diskusi dipertimbangkan.
- [ ] Aturan komunitas dipin atau terhubung dari deskripsi channel.

### Vercel

- [ ] Function berjalan di region yang dekat dengan Supabase dan Upstash.
- [ ] Semua secret berada di Environment Variables Production.
- [ ] Tidak ada secret di Git.
- [ ] Deployment production memakai HTTPS.
- [ ] Webhook memakai secret token.
- [ ] Log error dapat diperiksa.
- [ ] Rollback ke deployment sebelumnya sudah dipahami.
- [ ] Penggunaan invocation dan durasi dipantau.

### Supabase

- [ ] Region proyek dekat dengan Vercel dan Upstash.
- [ ] Skema SQL berhasil dijalankan.
- [ ] RLS aktif pada semua tabel.
- [ ] Akses `anon` dan `authenticated` dicabut.
- [ ] Secret/service-role key hanya berada di server.
- [ ] Backup manual berhasil dibuat.
- [ ] Restore backup berhasil diuji.
- [ ] Ukuran database dan egress dipantau.
- [ ] Risiko pause proyek Free dipahami.

### Upstash Redis

- [ ] Primary region dekat dengan Vercel.
- [ ] REST token hanya berada di server.
- [ ] Semua key draft dan kuota memiliki TTL.
- [ ] Tidak ada polling atau health check Redis berkala.
- [ ] Command bulanan dan bandwidth dipantau.
- [ ] Kehilangan Redis hanya menghilangkan draft dan kuota sementara, bukan data permanen.

### Keamanan dan privasi

- [ ] Token bot tidak dibagikan.
- [ ] Webhook tanpa secret ditolak.
- [ ] ID pengguna tidak ditampilkan di channel.
- [ ] Chat ID disimpan terenkripsi.
- [ ] Hash pengguna memakai secret yang kuat.
- [ ] Log tidak mencatat isi menfes, token, atau secret.
- [ ] Admin memahami bahwa anonimitas publik bukan berarti sistem tidak memiliki data moderasi.
- [ ] Kebijakan retensi dan penghapusan data ditentukan.
- [ ] Prosedur rotasi token dan secret disiapkan.

### Moderasi

- [ ] Mode moderasi awal dipilih.
- [ ] Admin chat aktif dan dipantau.
- [ ] Ambang laporan ditentukan.
- [ ] Cooldown dan batas harian ditentukan.
- [ ] Kata terlarang awal ditentukan bila diperlukan.
- [ ] Admin tahu cara menyetujui, menolak, menyembunyikan, dan memblokir.
- [ ] Ada penanggung jawab saat admin utama tidak tersedia.
- [ ] Aturan banding atau pembukaan blokir ditentukan.

### Pengujian

- [ ] Alur pengguna baru diuji.
- [ ] Alur pengguna tepercaya diuji.
- [ ] Penolakan admin diuji.
- [ ] Blokir dan buka blokir diuji.
- [ ] Laporan dan penyembunyian otomatis diuji.
- [ ] Hapus menfes sendiri diuji.
- [ ] Akses hapus oleh pengguna lain ditolak.
- [ ] Cooldown, batas harian, dan duplikat diuji.
- [ ] Command di grup dihapus tanpa balasan bot.
- [ ] Redeploy dan rollback diuji.
- [ ] Beban awal diuji sesuai perkiraan pengguna.

## Target respons yang disarankan

Target awal yang realistis untuk diukur setelah deployment:

- Ketukan menu terasa merespons di bawah 700 milidetik pada kondisi hangat.
- Pengiriman teks sampai pilihan kategori muncul di bawah 1 detik.
- Submit sampai konfirmasi terbit di bawah 1,5 detik pada kondisi normal.
- Error rate webhook di bawah 1 persen.
- Tidak ada instruksi bot yang terkirim ke grup selain pesan pin yang dibuat admin.

Angka ini adalah target pengukuran, bukan jaminan. Cold start, jaringan Telegram, dan jarak region dapat memengaruhi hasil.
