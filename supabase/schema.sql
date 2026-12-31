-- Skema Bot Menfes Telegram
-- Jalankan seluruh berkas ini di Supabase SQL Editor.
-- Bot hanya mengakses database dari server Vercel memakai secret/service-role key.
-- Skema ini mengasumsikan tabel senders, menfess, dan reports belum ada
-- atau sudah dibuat oleh berkas ini. Bila sebelumnya tabel dibuat manual
-- dengan tipe kolom berbeda, pemeriksaan berikut menghentikan proses dengan
-- pesan yang jelas sebelum terjadi error foreign key yang membingungkan.

begin;

do $$
declare
  v_menfess_id_type text;
  v_reports_menfes_id_type text;
  v_senders_hash_type text;
begin
  select data_type into v_menfess_id_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'menfess'
    and column_name = 'id';

  select data_type into v_reports_menfes_id_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'reports'
    and column_name = 'menfes_id';

  select data_type into v_senders_hash_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'senders'
    and column_name = 'sender_hash';

  if v_menfess_id_type is not null and v_menfess_id_type <> 'uuid' then
    raise exception 'Tabel public.menfess sudah ada dengan id bertipe %, sedangkan skema bot membutuhkan uuid. Bila belum ada data penting, jalankan supabase/reset-fresh-install.sql lalu jalankan schema.sql lagi.', v_menfess_id_type;
  end if;

  if v_reports_menfes_id_type is not null and v_reports_menfes_id_type <> 'uuid' then
    raise exception 'Tabel public.reports sudah ada dengan menfes_id bertipe %, sedangkan skema bot membutuhkan uuid. Bila belum ada data penting, jalankan supabase/reset-fresh-install.sql lalu jalankan schema.sql lagi.', v_reports_menfes_id_type;
  end if;

  if v_senders_hash_type is not null and v_senders_hash_type <> 'text' then
    raise exception 'Tabel public.senders sudah ada dengan sender_hash bertipe %, sedangkan skema bot membutuhkan text. Bila belum ada data penting, jalankan supabase/reset-fresh-install.sql lalu jalankan schema.sql lagi.', v_senders_hash_type;
  end if;
end;
$$;

create table if not exists public.senders (
  sender_hash text primary key,
  encrypted_chat_id text,
  status text not null default 'active' check (status in ('active', 'banned')),
  approved_count integer not null default 0 check (approved_count >= 0),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  banned_at timestamptz,
  ban_reason text
);

create table if not exists public.menfess (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique,
  sender_hash text not null references public.senders(sender_hash) on delete restrict,
  category text not null check (category in ('crush', 'curhat', 'tanya', 'seru', 'info', 'lainnya')),
  body text check (char_length(body) between 1 and 3500),
  body_hash text not null,
  duplicate_day date not null,
  status text not null default 'pending'
    check (status in ('pending', 'publishing', 'published', 'rejected', 'hidden', 'deleted', 'failed')),
  telegram_chat_id bigint,
  telegram_message_id bigint,
  report_count integer not null default 0 check (report_count >= 0),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  deleted_at timestamptz
);

create table if not exists public.reports (
  menfes_id uuid not null references public.menfess(id) on delete cascade,
  reporter_hash text not null,
  created_at timestamptz not null default now(),
  primary key (menfes_id, reporter_hash)
);

-- Migrasi aman untuk instalasi lama: body dan chat ID terenkripsi hanya
-- disimpan selama masih dibutuhkan untuk moderasi/notifikasi.
alter table public.senders alter column encrypted_chat_id drop not null;
alter table public.menfess alter column body drop not null;

create index if not exists menfess_sender_created_idx
  on public.menfess (sender_hash, created_at desc);
create index if not exists menfess_status_created_idx
  on public.menfess (status, created_at asc);
create index if not exists menfess_telegram_message_idx
  on public.menfess (telegram_chat_id, telegram_message_id)
  where telegram_message_id is not null;
create unique index if not exists menfess_duplicate_day_idx
  on public.menfess (body_hash, duplicate_day)
  where status in ('pending', 'publishing', 'published', 'hidden');

alter table public.senders enable row level security;
alter table public.menfess enable row level security;
alter table public.reports enable row level security;

revoke all on table public.senders from anon, authenticated;
revoke all on table public.menfess from anon, authenticated;
revoke all on table public.reports from anon, authenticated;
grant select, insert, update, delete on table public.senders to service_role;
grant select, insert, update, delete on table public.menfess to service_role;
grant select, insert, update, delete on table public.reports to service_role;

create or replace function public.create_menfes(
  p_public_id text,
  p_sender_hash text,
  p_encrypted_chat_id text,
  p_category text,
  p_body text,
  p_body_hash text,
  p_moderation_mode text,
  p_trusted_after_approved integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender public.senders%rowtype;
  v_existing public.menfess%rowtype;
  v_decision text;
  v_status text;
begin
  insert into public.senders (sender_hash, encrypted_chat_id)
  values (
    p_sender_hash,
    case when p_moderation_mode = 'direct' then null else p_encrypted_chat_id end
  )
  on conflict (sender_hash) do update
    set encrypted_chat_id = case
          when p_moderation_mode = 'direct' then null
          when p_moderation_mode = 'trusted'
               and public.senders.approved_count >= p_trusted_after_approved then null
          else excluded.encrypted_chat_id
        end,
        last_seen_at = now();

  select * into v_sender
  from public.senders
  where sender_hash = p_sender_hash
  for update;

  if v_sender.status = 'banned' then
    return jsonb_build_object('decision', 'banned');
  end if;

  if p_moderation_mode = 'approval'
     or (p_moderation_mode = 'trusted' and v_sender.approved_count < p_trusted_after_approved) then
    v_decision := 'approval';
    v_status := 'pending';
  else
    v_decision := 'publish';
    v_status := 'publishing';
  end if;

  begin
    insert into public.menfess (
      public_id,
      sender_hash,
      category,
      body,
      body_hash,
      duplicate_day,
      status
    ) values (
      p_public_id,
      p_sender_hash,
      p_category,
      p_body,
      p_body_hash,
      (now() at time zone 'Asia/Jakarta')::date,
      v_status
    );
  exception
    when unique_violation then
      select * into v_existing
      from public.menfess
      where public_id = p_public_id;

      if found
         and v_existing.sender_hash = p_sender_hash
         and v_existing.body_hash = p_body_hash then
        return jsonb_build_object(
          'decision', case
            when v_existing.status = 'pending' then 'approval'
            when v_existing.status in ('publishing', 'published') then 'publish'
            else 'duplicate'
          end,
          'status', v_existing.status,
          'idempotent_replay', true
        );
      end if;

      return jsonb_build_object('decision', 'duplicate');
  end;

  return jsonb_build_object('decision', v_decision, 'status', v_status);
end;
$$;

create or replace function public.mark_menfes_published(
  p_public_id text,
  p_telegram_chat_id bigint,
  p_telegram_message_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sender_hash text;
begin
  update public.menfess
  set status = 'published',
      body = null,
      telegram_chat_id = p_telegram_chat_id,
      telegram_message_id = p_telegram_message_id,
      published_at = coalesce(published_at, now())
  where public_id = p_public_id
    and status in ('publishing', 'pending')
  returning sender_hash into v_sender_hash;

  if v_sender_hash is null then
    return jsonb_build_object('ok', false);
  end if;

  update public.senders
  set approved_count = approved_count + 1,
      last_seen_at = now()
  where sender_hash = v_sender_hash;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.mark_menfes_failed(p_public_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.menfess
  set status = 'failed', body = null
  where public_id = p_public_id and status = 'publishing';
  return jsonb_build_object('ok', found);
end;
$$;

create or replace function public.delete_own_menfes(
  p_public_id text,
  p_sender_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.menfess%rowtype;
begin
  select * into v_row
  from public.menfess
  where public_id = p_public_id and sender_hash = p_sender_hash
  for update;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  if v_row.status in ('published', 'pending', 'publishing') then
    update public.menfess
    set status = 'deleted', body = null, deleted_at = now()
    where id = v_row.id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'telegram_chat_id', v_row.telegram_chat_id,
    'telegram_message_id', v_row.telegram_message_id
  );
end;
$$;

create or replace function public.report_menfes(
  p_public_id text,
  p_reporter_hash text,
  p_hide_threshold integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.menfess%rowtype;
  v_inserted integer;
  v_should_hide boolean := false;
begin
  select * into v_row
  from public.menfess
  where public_id = p_public_id
  for update;

  if not found or v_row.status not in ('published', 'hidden') then
    return jsonb_build_object('ok', false);
  end if;

  insert into public.reports (menfes_id, reporter_hash)
  values (v_row.id, p_reporter_hash)
  on conflict do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    return jsonb_build_object(
      'ok', true,
      'already_reported', true,
      'report_count', v_row.report_count,
      'should_hide', false
    );
  end if;

  v_row.report_count := v_row.report_count + 1;
  if v_row.status = 'published' and v_row.report_count >= p_hide_threshold then
    v_should_hide := true;
  end if;

  update public.menfess
  set report_count = v_row.report_count,
      status = case when v_should_hide then 'hidden' else status end,
      body = case when v_should_hide then null else body end
  where id = v_row.id;

  return jsonb_build_object(
    'ok', true,
    'already_reported', false,
    'report_count', v_row.report_count,
    'should_hide', v_should_hide,
    'telegram_chat_id', v_row.telegram_chat_id,
    'telegram_message_id', v_row.telegram_message_id
  );
end;
$$;

create or replace function public.admin_transition_menfes(
  p_public_id text,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.menfess%rowtype;
  v_encrypted_chat_id text;
  v_new_status text;
begin
  select * into v_row
  from public.menfess
  where public_id = p_public_id
  for update;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  select encrypted_chat_id into v_encrypted_chat_id
  from public.senders
  where sender_hash = v_row.sender_hash;

  if p_action = 'approve' and v_row.status = 'pending' then
    v_new_status := 'publishing';
  elsif p_action = 'reject' and v_row.status = 'pending' then
    v_new_status := 'rejected';
  elsif p_action = 'hide' and v_row.status in ('pending', 'publishing', 'published') then
    v_new_status := 'hidden';
  elsif p_action = 'reset' and v_row.status = 'publishing' then
    v_new_status := 'pending';
  else
    return jsonb_build_object('ok', false, 'status', v_row.status);
  end if;

  update public.menfess
  set status = v_new_status,
      body = case when v_new_status in ('rejected', 'hidden') then null else body end
  where id = v_row.id;

  return jsonb_build_object(
    'ok', true,
    'status', v_new_status,
    'category', v_row.category,
    'body', v_row.body,
    'sender_hash', v_row.sender_hash,
    'encrypted_chat_id', v_encrypted_chat_id,
    'telegram_chat_id', v_row.telegram_chat_id,
    'telegram_message_id', v_row.telegram_message_id
  );
end;
$$;

create or replace function public.ban_sender_by_public_id(p_public_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.menfess%rowtype;
begin
  select * into v_row
  from public.menfess
  where public_id = p_public_id
  for update;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  update public.senders
  set status = 'banned', banned_at = now()
  where sender_hash = v_row.sender_hash;

  update public.menfess
  set status = 'hidden', body = null
  where id = v_row.id and status in ('pending', 'publishing', 'published');

  return jsonb_build_object(
    'ok', true,
    'sender_hash', v_row.sender_hash,
    'telegram_chat_id', v_row.telegram_chat_id,
    'telegram_message_id', v_row.telegram_message_id
  );
end;
$$;

create or replace function public.unban_sender(p_sender_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.senders
  set status = 'active', banned_at = null, ban_reason = null
  where sender_hash = p_sender_hash;
  return jsonb_build_object('ok', found);
end;
$$;

create or replace function public.menfes_stats()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'today', count(*) filter (
      where (created_at at time zone 'Asia/Jakarta')::date =
            (now() at time zone 'Asia/Jakarta')::date
    ),
    'pending', count(*) filter (where status = 'pending'),
    'published', count(*) filter (where status = 'published'),
    'reports', (select count(*) from public.reports),
    'banned', (select count(*) from public.senders where status = 'banned')
  )
  from public.menfess;
$$;

create or replace function public.maintenance_cleanup(
  p_body_retention_days integer default 30,
  p_report_retention_days integer default 90,
  p_record_retention_days integer default 365
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_recovered integer := 0;
  v_expired_pending integer := 0;
  v_bodies_cleared integer := 0;
  v_reports_deleted integer := 0;
  v_records_deleted integer := 0;
  v_senders_deleted integer := 0;
  v_chat_ids_cleared integer := 0;
begin
  -- Publikasi yang menggantung dikembalikan ke antrean agar admin dapat
  -- meninjaunya lagi, bukan hilang selamanya karena timeout sesaat.
  update public.menfess
  set status = 'pending'
  where status = 'publishing'
    and created_at < now() - interval '15 minutes';
  get diagnostics v_recovered = row_count;

  update public.menfess
  set status = 'rejected', body = null
  where status = 'pending'
    and created_at < now() - interval '7 days';
  get diagnostics v_expired_pending = row_count;

  update public.menfess
  set body = null
  where body is not null
    and status in ('published', 'rejected', 'hidden', 'deleted', 'failed')
    and created_at < now() - make_interval(days => p_body_retention_days);
  get diagnostics v_bodies_cleared = row_count;

  delete from public.reports
  where created_at < now() - make_interval(days => p_report_retention_days);
  get diagnostics v_reports_deleted = row_count;

  delete from public.menfess
  where status in ('published', 'rejected', 'hidden', 'deleted', 'failed')
    and created_at < now() - make_interval(days => p_record_retention_days);
  get diagnostics v_records_deleted = row_count;

  update public.senders s
  set encrypted_chat_id = null
  where s.encrypted_chat_id is not null
    and s.approved_count >= 3
    and not exists (
      select 1
      from public.menfess m
      where m.sender_hash = s.sender_hash
        and m.status in ('pending', 'publishing')
    );
  get diagnostics v_chat_ids_cleared = row_count;

  delete from public.senders s
  where s.status = 'active'
    and s.last_seen_at < now() - make_interval(days => p_record_retention_days)
    and not exists (
      select 1 from public.menfess m where m.sender_hash = s.sender_hash
    );
  get diagnostics v_senders_deleted = row_count;

  return jsonb_build_object(
    'ok', true,
    'recovered_publishing', v_recovered,
    'expired_pending', v_expired_pending,
    'bodies_cleared', v_bodies_cleared,
    'reports_deleted', v_reports_deleted,
    'records_deleted', v_records_deleted,
    'chat_ids_cleared', v_chat_ids_cleared,
    'senders_deleted', v_senders_deleted
  );
end;
$$;

-- Fungsi hanya boleh dipanggil oleh server memakai service role.
revoke execute on function public.create_menfes(text, text, text, text, text, text, text, integer) from public, anon, authenticated;
revoke execute on function public.mark_menfes_published(text, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.mark_menfes_failed(text) from public, anon, authenticated;
revoke execute on function public.delete_own_menfes(text, text) from public, anon, authenticated;
revoke execute on function public.report_menfes(text, text, integer) from public, anon, authenticated;
revoke execute on function public.admin_transition_menfes(text, text) from public, anon, authenticated;
revoke execute on function public.ban_sender_by_public_id(text) from public, anon, authenticated;
revoke execute on function public.unban_sender(text) from public, anon, authenticated;
revoke execute on function public.menfes_stats() from public, anon, authenticated;
revoke execute on function public.maintenance_cleanup(integer, integer, integer) from public, anon, authenticated;

grant execute on function public.create_menfes(text, text, text, text, text, text, text, integer) to service_role;
grant execute on function public.mark_menfes_published(text, bigint, bigint) to service_role;
grant execute on function public.mark_menfes_failed(text) to service_role;
grant execute on function public.delete_own_menfes(text, text) to service_role;
grant execute on function public.report_menfes(text, text, integer) to service_role;
grant execute on function public.admin_transition_menfes(text, text) to service_role;
grant execute on function public.ban_sender_by_public_id(text) to service_role;
grant execute on function public.unban_sender(text) to service_role;
grant execute on function public.menfes_stats() to service_role;
grant execute on function public.maintenance_cleanup(integer, integer, integer) to service_role;

commit;
