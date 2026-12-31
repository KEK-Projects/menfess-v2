-- PERINGATAN: berkas ini menghapus tabel dan fungsi bot menfes.
-- Gunakan hanya untuk instalasi baru yang belum memiliki data penting,
-- misalnya ketika public.menfess terlanjur dibuat manual dengan id integer.
-- Setelah berkas ini berhasil, jalankan supabase/schema.sql.

begin;

drop function if exists public.create_menfes(text, text, text, text, text, text, text, integer) cascade;
drop function if exists public.mark_menfes_published(text, bigint, bigint) cascade;
drop function if exists public.mark_menfes_failed(text) cascade;
drop function if exists public.delete_own_menfes(text, text) cascade;
drop function if exists public.report_menfes(text, text, integer) cascade;
drop function if exists public.admin_transition_menfes(text, text) cascade;
drop function if exists public.ban_sender_by_public_id(text) cascade;
drop function if exists public.unban_sender(text) cascade;
drop function if exists public.menfes_stats() cascade;
drop function if exists public.maintenance_cleanup(integer, integer, integer) cascade;

drop table if exists public.reports cascade;
drop table if exists public.menfess cascade;
drop table if exists public.senders cascade;

commit;
