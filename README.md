# Bot Menfes Telegram

Bot menfes anonim yang sederhana, interaktif, dan hemat request. Pengguna berinteraksi hanya melalui chat privat, sedangkan channel atau grup hanya menerima menfes final.

Stack:

- Telegram Bot API dengan webhook
- Vercel Functions di region Singapore (`sin1`)
- Supabase Postgres untuk data permanen dan moderasi
- Upstash Redis REST untuk draft, cooldown, dan kuota
- Node.js tanpa dependency runtime

## Fitur yang sudah dibuat

### Pengguna

- Menu privat dengan inline keyboard.
- Langsung ketik pesan untuk memulai draft, tanpa wajib memakai command.
- Kategori Crush, Curhat, Tanya, Seru, Info, dan Lainnya.
- Pratinjau sebelum kirim.
- Ganti kategori, tulis ulang, dan batal.
- Tautan ke menfes yang sudah terbit.
- Hapus menfes sendiri.
- Lihat lima menfes terakhir beserta statusnya.
- Aturan dan bantuan hanya di chat privat.
- Tombol **Kirim Menfes** pada setiap postingan channel membuka bot secara privat.
- Tombol **Laporkan** pada setiap postingan channel.

### Anti-spam dan moderasi

- Instruksi tidak dikirim ke grup.
- Menu command Telegram hanya ditampilkan di chat privat.
- Command bot yang dikirim di grup dihapus diam-diam bila bot memiliki izin menghapus pesan.
- Cooldown per pengguna, default 60 detik.
- Batas harian per pengguna, default 10 menfes.
- Draft kedaluwarsa setelah 10 menit.
- Menfes yang sama tidak dapat diterbitkan berulang pada hari yang sama.
- Tautan, email, nomor telepon, mention berlebihan, karakter berulang, dan kata terlarang dapat ditolak.
- Mode `trusted`: tiga menfes pertama pengirim baru masuk moderasi, berikutnya dapat langsung terbit.
- Mode `approval`: semua menfes menunggu persetujuan admin.
- Mode `direct`: semua menfes langsung terbit kecuali pengirim diblokir.
- Laporan unik per pengguna. Menfes disembunyikan otomatis setelah mencapai ambang laporan.
- Admin dapat menyetujui, menolak, menyembunyikan, memblokir pengirim, dan membuka blokir.
- Identitas Telegram tidak ditampilkan ke publik. Database menyimpan hash pengguna dan chat ID terenkripsi untuk moderasi serta notifikasi.

### Admin

Perintah berikut hanya bekerja di chat privat untuk ID yang tercantum di `ADMIN_TELEGRAM_IDS`:

- `/admin`
- `/stats`
- `/pending`
- `/ban ID_MENFES`
- `/unban HASH_PENGIRIM`
- `/hide ID_MENFES`

## Arsitektur hemat request

```text
Pengguna
  -> Chat privat Telegram
  -> Webhook Vercel sin1
       -> Upstash Redis Singapore: draft + cooldown + kuota
       -> Supabase Singapore: data permanen + keputusan moderasi
       -> Telegram API: terbitkan ke channel
  -> Channel hanya menerima menfes final
```

Keputusan penting:

1. **Webhook, bukan polling.** Tidak ada request berkala saat bot menganggur.
2. **`allowed_updates` dibatasi** hanya `message` dan `callback_query`.
3. **Menu memakai edit pesan.** Navigasi tidak menghasilkan banyak pesan baru.
4. **Tidak ada SDK runtime.** Kode memakai `fetch` bawaan Node.js sehingga bundle kecil dan cold start lebih ringan.
5. **Redis hanya disentuh saat perlu.** Menu, aturan, dan bantuan tidak membaca Redis atau Supabase.
6. **Draft disimpan satu kali.** Kategori dibaca satu kali, lalu submit memakai Lua agar pengambilan draft, pemeriksaan kuota, pemakaian kuota, dan penghapusan draft terjadi atomik dalam satu round trip.
7. **Supabase RPC menggabungkan logika database.** Pembuatan menfes, pemeriksaan ban, status kepercayaan, dan deteksi duplikat dilakukan dalam satu panggilan RPC.
8. **Reaksi memakai reaksi bawaan Telegram.** Bot tidak perlu menerima update reaksi atau mengedit tombol setiap ada reaksi.
9. **Tidak memakai Supabase Auth, Realtime, atau Storage.** Fitur tersebut tidak dibutuhkan untuk menfes teks dan hanya menambah kompleksitas.
10. **Region diselaraskan.** Vercel `sin1`, Supabase Singapore, dan Upstash primary `ap-southeast-1` mengurangi jarak antarlayanan untuk pengguna Indonesia.

Pipeline dan Lua mengurangi round trip, tetapi command di dalamnya tetap dihitung oleh Upstash. Karena itu desain ini juga mengurangi jumlah command, bukan hanya menggabungkannya.

## Perkiraan pemakaian free tier

Perkiraan kasar untuk satu menfes yang berhasil:

- Sekitar 4 sampai 5 invocation Vercel, bergantung jumlah ketukan menu.
- Sekitar 7 command Redis: simpan draft, baca draft untuk kategori, lalu Lua submit beserta command internalnya.
- Dua panggilan Supabase RPC: buat keputusan dan tandai terbit.
- Beberapa panggilan Telegram API untuk edit menu, pratinjau, posting channel, dan konfirmasi.

Contoh 100 menfes per hari atau sekitar 3.000 per bulan:

- Redis sekitar 21.000 command per bulan.
- Vercel sekitar 12.000 sampai 15.000 invocation per bulan.
- Database hanya bertambah sekitar 3.000 baris menfes.

Angka tersebut masih jauh di bawah kuota free yang umum, tetapi batas layanan dapat berubah. Pantau dashboard masing-masing penyedia dan atur alert penggunaan bila tersedia.

Catatan penting free tier:

- Supabase Free dapat mem-pause proyek dengan aktivitas rendah selama tujuh hari. Bot yang aktif setiap hari biasanya memiliki aktivitas database, tetapi ini bukan jaminan ketersediaan production.
- Supabase Free tidak menyediakan backup otomatis yang setara paket berbayar. Lakukan ekspor atau `pg_dump` berkala ke tempat terenkripsi.
- Upstash Free memiliki batas command bulanan. Jangan menambahkan polling, health check Redis berkala, atau pembacaan konfigurasi pada setiap update.
- Vercel Hobby cocok untuk proyek personal dan nonkomersial. Periksa ketentuan plan sebelum memakai bot untuk bisnis.

## Persiapan

### 1. Buat bot di BotFather

1. Chat `@BotFather`, jalankan `/newbot`, lalu simpan token.
2. Jalankan `/setprivacy`, pilih bot, lalu pilih **Enable**. Dengan privacy mode, bot di grup hanya menerima command, mention, dan balasan yang relevan.
3. Jalankan `/setjoingroups` dan izinkan grup bila bot perlu menghapus command di grup diskusi.
4. Catat username bot tanpa `@`.

Jangan pernah membagikan token bot. Bila token bocor, segera revoke melalui BotFather.

### 2. Buat channel

1. Buat channel publik.
2. Tambahkan bot sebagai admin.
3. Beri izin posting dan menghapus pesan.
4. Opsional, hubungkan grup diskusi agar komentar memakai fitur bawaan Telegram.
5. Pada grup diskusi, pertimbangkan slow mode, batasi tautan untuk anggota baru, dan aktifkan reaksi bawaan Telegram.
6. Catat username channel tanpa `@`.

### 3. Buat Supabase

1. Buat proyek di region Singapore bila tersedia.
2. Buka SQL Editor.
3. Jalankan seluruh isi `supabase/schema.sql`.
4. Salin Project URL.
5. Salin secret key atau service-role key. Kunci ini hanya boleh berada di server Vercel.

RLS diaktifkan dan akses `anon` serta `authenticated` dicabut. Bot mengakses data melalui server dengan service role.

### 4. Buat Upstash Redis

1. Buat database Redis dengan primary region Singapore (`ap-southeast-1`).
2. Salin REST URL dan REST token.
3. Read region tambahan tidak diperlukan bila Vercel dan primary Redis sama-sama di Singapore.

### 5. Hasilkan secret aplikasi

```bash
npm run secrets:generate
```

Simpan hasilnya untuk `TELEGRAM_WEBHOOK_SECRET`, `USER_HASH_SECRET`, dan `ENCRYPTION_KEY`.

Peringatan:

- Mengganti `USER_HASH_SECRET` mengubah hash semua pengguna sehingga riwayat, ban, dan kepemilikan menfes lama tidak lagi terhubung.
- Mengganti `ENCRYPTION_KEY` membuat chat ID lama tidak dapat didekripsi.
- Cadangkan kedua secret ini di password manager.

### 6. Atur environment variables

Salin `.env.example` menjadi `.env.local` untuk skrip lokal. Isi nilai yang sama di Vercel Project Settings, Environment Variables, untuk environment Production.

Variabel terpenting:

| Variabel | Keterangan |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Token dari BotFather |
| `TELEGRAM_BOT_USERNAME` | Username bot tanpa `@` |
| `TELEGRAM_CHANNEL_ID` | ID numerik channel, biasanya diawali `-100` |
| `TELEGRAM_CHANNEL_USERNAME` | Username channel tanpa `@`, untuk tautan postingan |
| `TELEGRAM_WEBHOOK_SECRET` | Secret acak untuk memverifikasi webhook |
| `TELEGRAM_ADMIN_CHAT_ID` | Chat privat admin atau grup admin tertutup |
| `ADMIN_TELEGRAM_IDS` | Daftar ID numerik admin dipisahkan koma |
| `SUPABASE_URL` | URL proyek Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret/service-role key Supabase |
| `UPSTASH_REDIS_REST_URL` | REST URL Upstash |
| `UPSTASH_REDIS_REST_TOKEN` | REST token Upstash |
| `USER_HASH_SECRET` | Secret HMAC identitas pengguna |
| `ENCRYPTION_KEY` | Kunci AES-256-GCM base64 |
| `MODERATION_MODE` | `trusted`, `approval`, atau `direct` |
| `PUBLIC_BASE_URL` | URL deployment Vercel untuk skrip webhook |

Untuk mendapatkan ID channel publik setelah `.env.local` terisi:

```bash
npm run channel:id
```

### 7. Deploy ke Vercel

1. Impor folder proyek ini ke Vercel.
2. Framework preset dapat memakai **Other**.
3. Tidak perlu build command khusus.
4. Pastikan environment variables Production sudah terisi.
5. Deploy.
6. `vercel.json` sudah menetapkan function region `sin1`.

### 8. Atur command dan webhook

Setelah deployment berhasil dan `PUBLIC_BASE_URL` mengarah ke domain production:

```bash
npm run commands:set
npm run webhook:set
npm run webhook:info
```

Webhook hanya menerima update `message` dan `callback_query`, memakai secret token, dan membatasi koneksi simultan Telegram ke 20.

### 9. Kirim pesan pin

Untuk channel:

```bash
npm run pinned:send
```

Lalu pin pesan tersebut secara manual.

Untuk grup diskusi, isi `TELEGRAM_PIN_CHAT_ID` dengan ID grup sebelum menjalankan skrip. Pesan pin adalah satu-satunya instruksi permanen di room. Isinya hanya tombol menuju chat privat bot.

## Pengujian manual

Lakukan pengujian berikut sebelum membuka bot ke publik:

1. `/start` menampilkan menu di chat privat.
2. Tombol Buat Menfes mengubah pesan yang sama, bukan mengirim banyak pesan.
3. Mengirim teks menampilkan pilihan kategori.
4. Memilih kategori menampilkan pratinjau.
5. Menfes pertama masuk moderasi pada mode `trusted`.
6. Admin menerima tombol setujui, tolak, dan blokir.
7. Menfes yang disetujui terbit tanpa identitas pengirim.
8. Tombol Kirim Menfes pada channel membuka chat privat bot.
9. Tombol Laporkan hanya dapat dipakai sekali oleh pengguna yang sama.
10. Pengirim dapat menghapus menfesnya sendiri.
11. Pengguna lain tidak dapat menghapus menfes tersebut.
12. Command bot di grup dihapus dan bot tidak membalas di grup.
13. Cooldown dan batas harian bekerja.
14. Menfes duplikat pada hari yang sama ditolak.
15. Tautan dan nomor telepon ditolak.
16. Webhook tanpa secret ditolak.
17. Setelah redeploy, bot tetap bekerja tanpa mengatur ulang webhook.

## Operasional

### Moderasi awal yang disarankan

Gunakan:

```env
MODERATION_MODE=trusted
TRUSTED_AFTER_APPROVED=3
COOLDOWN_SECONDS=60
DAILY_LIMIT=10
REPORT_HIDE_THRESHOLD=3
ALLOW_LINKS=false
```

Untuk komunitas kecil yang rawan konflik, gunakan `approval` pada minggu pertama. Setelah pola penyalahgunaan terlihat dan admin siap, pindah ke `trusted`.

### Backup

- Ekspor database Supabase secara berkala memakai `pg_dump` dari koneksi database yang aman.
- Simpan backup terenkripsi di luar Supabase.
- Uji restore ke proyek Supabase terpisah.
- Cadangkan environment variables dan secret di password manager.
- Redis tidak perlu dibackup karena hanya berisi draft dan kuota sementara, kecuali cache ban. Ban permanen tetap tersimpan di Supabase.

### Monitoring

- Pantau error dan durasi function di Vercel.
- Pantau ukuran database, egress, dan status pause di Supabase.
- Pantau command dan bandwidth di Upstash.
- Jalankan `npm run webhook:info` saat bot terasa tidak merespons dan periksa `last_error_message`.
- Error aplikasi penting dikirim ke `TELEGRAM_ADMIN_CHAT_ID`, dibatasi satu alert per lima menit per instance.
- Endpoint `/api/health` hanya memeriksa function hidup dan tidak menyentuh Redis atau Supabase.

### Rollback

- Gunakan deployment sebelumnya di Vercel bila rilis baru bermasalah.
- Jangan mengubah skema database secara merusak tanpa migrasi bertahap.
- Webhook tidak perlu diubah selama domain production tetap sama.

## Batas MVP dan pengembangan berikutnya

MVP ini sengaja hanya mendukung teks. Fitur yang sebaiknya ditambahkan hanya setelah ada kebutuhan nyata:

1. Foto atau media dengan moderasi dan batas ukuran yang ketat.
2. Antrean publikasi bila banyak menfes masuk dalam waktu singkat.
3. Jadwal jam buka menfes.
4. Kategori khusus acara atau tema mingguan.
5. Kata terlarang yang dikelola admin dari database.
6. Dashboard moderasi web.
7. Statistik anonim harian.
8. Balasan anonim terhubung ke menfes tertentu.
9. Verifikasi pengguna baru bila serangan bot meningkat.
10. Multi-channel atau multi-komunitas.

Setiap fitur tambahan harus dinilai terhadap tambahan request, risiko spam, dan beban moderasi.

## Referensi

- Telegram webhook: https://core.telegram.org/bots/webhooks
- Vercel Fluid compute: https://vercel.com/blog/introducing-fluid-compute
- Supabase project pausing: https://supabase.com/docs/guides/platform/free-project-pausing
- Upstash Redis billing: https://upstash.com/docs/redis/overall/billing
- Upstash Redis EVAL: https://upstash.com/docs/redis/commands/scripting/eval
