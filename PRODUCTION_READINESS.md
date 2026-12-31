# Production Readiness: Bot Menfes Telegram

Tanggal penilaian awal: 31 Desember 2026

Keputusan saat ini: **Belum dapat dinilai untuk rilis publik** karena bot, channel, Supabase, Upstash, dan deployment Vercel milik pengguna belum terhubung. Kode MVP sudah dibuat dan diuji lokal, tetapi bukti deployment dan pengujian Telegram nyata belum tersedia.

## Ruang lingkup

- Bot menfes teks anonim melalui chat privat.
- Publikasi ke satu channel Telegram.
- Moderasi pengirim baru, laporan, blokir, cooldown, dan batas harian.
- Vercel Functions, Supabase Postgres, dan Upstash Redis.
- Target awal komunitas kecil sampai menengah dengan free tier.

## Bukti yang sudah tersedia

- Kode webhook, bot, klien Telegram, Redis, dan Supabase tersedia di repositori ini.
- Skema Supabase, RLS, RPC, indeks, dan pembatasan akses tersedia di `supabase/schema.sql`.
- Unit test validasi dan kriptografi tersedia di folder `test`.
- Konfigurasi region Vercel `sin1` tersedia di `vercel.json`.
- Skrip webhook, command, ID channel, dan pesan pin tersedia di folder `scripts`.
- Panduan deployment dan operasional tersedia di `README.md`.

## P0 sebelum rilis publik

- [ ] Bot Telegram dibuat dan token disimpan sebagai secret.
- [ ] Privacy mode bot diaktifkan.
- [ ] Channel dibuat dan bot memiliki izin posting serta menghapus pesan.
- [ ] Proyek Supabase dibuat di region yang dekat dan skema berhasil dijalankan.
- [ ] RLS dan pencabutan akses publik diverifikasi di Supabase.
- [ ] Database Upstash dibuat di region yang dekat.
- [ ] Semua environment variables Production terisi di Vercel.
- [ ] Deployment Vercel berhasil melalui HTTPS.
- [ ] Webhook terpasang dengan secret token dan `allowed_updates` terbatas.
- [ ] Alur pengguna baru, moderasi, publikasi, laporan, hapus, dan blokir diuji di Telegram nyata.
- [ ] Command bot di grup terbukti dihapus tanpa balasan instruksi.
- [ ] Admin chat aktif dan penanggung jawab moderasi ditentukan.
- [ ] Backup Supabase dibuat dan restore diuji.
- [ ] Rollback deployment Vercel diuji atau setidaknya dipraktikkan.
- [ ] Aturan komunitas dan kebijakan privasi diterbitkan.
- [ ] Risiko pause Supabase Free diterima atau proyek ditingkatkan ke paket berbayar.

## P1 setelah rilis terbatas

- [ ] Pantau latensi, error rate, invocation, command Redis, ukuran database, dan egress selama beta.
- [ ] Atur alert penggunaan kuota pada ketiga penyedia.
- [ ] Tentukan retensi isi menfes, laporan, dan data pengirim.
- [ ] Jadwalkan backup terenkripsi berkala.
- [ ] Uji beban sesuai perkiraan puncak komunitas.
- [ ] Tambahkan antrean publikasi bila lonjakan menfes mulai menimbulkan batas Telegram.
- [ ] Tinjau kata terlarang dan ambang laporan berdasarkan kasus nyata.
- [ ] Siapkan admin cadangan.

## P2 peningkatan

- [ ] Jam operasional menfes.
- [ ] Tema mingguan.
- [ ] Dashboard moderasi web.
- [ ] Statistik anonim berkala.
- [ ] Media dengan moderasi khusus.
- [ ] Multi-channel.

## Risiko yang diketahui

- Free tier tidak memberikan jaminan ketersediaan yang sama dengan paket berbayar.
- Supabase Free dapat mem-pause proyek beraktivitas rendah dan tidak menyediakan backup otomatis setara paket berbayar.
- Redis yang terhapus menghilangkan draft, cooldown, dan cache ban sementara. Ban permanen tetap ada di Supabase.
- Anonimitas bersifat publik, bukan absolut. Sistem menyimpan hash dan chat ID terenkripsi untuk moderasi.
- Filter kata dasar tidak dapat menggantikan moderator manusia.
- Lonjakan pengguna dapat mencapai batas Telegram, Vercel, Supabase, atau Upstash sebelum antrean publikasi ditambahkan.

## Kriteria naik status

Status dapat berubah menjadi **siap rilis terbatas** setelah seluruh P0 selesai dan beta kecil berjalan tanpa error kritis. Status **siap rilis publik** memerlukan bukti pemantauan, backup restore, rollback, dan kesiapan moderasi pada beban yang diperkirakan.
