-- WhatsApp v2: several numbers (max 3), automatic replies by rule, message templates
-- (lead follow-up per stage, documents), documents (PDF) sent from the ERP.
--
-- * wa_accounts replaces the single-row wa_session. The number linked so far becomes the first
--   account, its chats and its WhatsApp login (private.wa_auth) move along, so no new scan.
-- * Automatic replies run inside wa_ingest(): an incoming message (not older than 5 minutes,
--   so history sync never triggers anything) may queue
--     - away     outside working hours (app_settings wa_work_start / wa_work_end / work_days_per_week, WIB),
--     - greeting when it opens a conversation (no message in that chat for wa_greeting_gap_hours),
--     - keyword  the first active keyword rule whose word appears in the message.
--   Each rule answers a chat at most once per 6 hours (away/greeting: per gap). Replies are queued
--   like a human reply (auto = true) and the server sends them.
-- * Logging a number out (Putuskan in the ERP or on the phone) deletes that number's chats and messages.
-- * Documents: the page renders the printed document to PDF and calls wa_send_doc(); the file waits in
--   wa_media and is deleted once sent (only its name stays on the message).

-- ---------- accounts ----------
create table public.wa_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null check (length(btrim(label)) between 1 and 40),
  color text not null default 'brand' check (color in ('brand', 'lime', 'sky', 'amber', 'rose', 'night')),
  status text not null default 'logged_out' check (status in ('offline', 'starting', 'qr', 'online', 'logged_out')),
  qr text,
  phone text,
  command text check (command in ('logout', 'connect', 'remove')),
  heartbeat_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

do $$
declare v uuid;
begin
  insert into public.wa_accounts (label, status, qr, phone, heartbeat_at, updated_at)
  select 'WhatsApp Utama', s.status, s.qr, s.phone, s.heartbeat_at, s.updated_at from public.wa_session s
  returning id into v;
  if v is null then insert into public.wa_accounts (label) values ('WhatsApp Utama') returning id into v; end if;

  alter table public.wa_chats add column account_id uuid references public.wa_accounts(id) on delete cascade;
  update public.wa_chats set account_id = v;
  alter table private.wa_auth add column account_id uuid references public.wa_accounts(id) on delete cascade;
  update private.wa_auth set account_id = v;
end $$;

alter table public.wa_chats alter column account_id set not null;
alter table public.wa_chats drop constraint wa_chats_jid_key;
alter table public.wa_chats add constraint wa_chats_account_jid_key unique (account_id, jid);
alter table private.wa_auth alter column account_id set not null;
alter table private.wa_auth drop constraint wa_auth_pkey;
alter table private.wa_auth add primary key (account_id, key);

drop table public.wa_session;

-- ---------- rules, templates, media ----------
create table public.wa_rules (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references public.wa_accounts(id) on delete cascade,   -- null = every number
  kind text not null check (kind in ('greeting', 'keyword', 'away')),
  keywords text[] not null default '{}',
  reply text not null check (length(btrim(reply)) > 0),
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.wa_templates (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('followup', 'document', 'quick')),
  stage text,              -- followup: lead stage key (null = any stage)
  doc_type text check (doc_type in ('so', 'invoice_dp', 'invoice_pelunasan', 'surat_jalan')),
  title text not null check (length(btrim(title)) > 0),
  body text not null check (length(btrim(body)) > 0),
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.wa_messages
  add column auto boolean not null default false,
  add column rule_id uuid references public.wa_rules(id) on delete set null,
  add column media_name text,
  add column media_mime text;
create index wa_messages_rule_idx on public.wa_messages (chat_id, rule_id, at) where rule_id is not null;

create table public.wa_media (
  message_id uuid primary key references public.wa_messages(id) on delete cascade,
  data bytea not null
);

insert into public.app_settings (key, value, description) values
  ('wa_work_start', 8, 'WhatsApp: jam kerja mulai (WIB)'),
  ('wa_work_end', 17, 'WhatsApp: jam kerja selesai (WIB)'),
  ('wa_greeting_gap_hours', 12, 'WhatsApp: salam pembuka dikirim bila chat sepi sekian jam')
on conflict (key) do nothing;

insert into public.wa_rules (kind, keywords, reply, sort) values
  ('greeting', '{}', E'Halo {nama} 👋\nTerima kasih sudah menghubungi kami. Ada yang bisa kami bantu? Tim kami akan segera membalas.', 1),
  ('away', '{}', E'Terima kasih atas pesannya, {nama} 🙏\nSaat ini di luar jam kerja kami. Pesan Anda akan kami balas di jam kerja berikutnya.', 2),
  ('keyword', '{harga,pricelist,price list,berapa}', E'Untuk penawaran harga, mohon info berikut ya {nama}:\n1. Jenis produk\n2. Jumlah (pcs)\n3. Ukuran / bahan\n4. Tanggal acara\nTim kami segera kirimkan penawaran terbaik 🙌', 3);

insert into public.wa_templates (kind, stage, doc_type, title, body, sort) values
  ('followup', 'new', null, 'Sapa lead baru', E'Halo {nama} 👋\nTerima kasih atas ketertarikannya pada {produk}. Boleh kami bantu siapkan penawarannya? Untuk acara tanggal berapa ya?', 1),
  ('followup', 'follow_up', null, 'Follow up penawaran', E'Halo {nama}, kami ingin menindaklanjuti kebutuhan {produk} untuk acaranya. Apakah ada yang bisa kami bantu atau sesuaikan?', 2),
  ('followup', 'negotiation', null, 'Negosiasi', E'Halo {nama}, terkait penawaran kami kemarin, apakah sudah ada keputusan? Bila ada penyesuaian jumlah atau budget, kami siap bantu carikan opsi terbaik 🙏', 3),
  ('followup', null, null, 'Follow up umum', E'Halo {nama}, semoga sehat selalu. Kami ingin menanyakan kabar rencana {produk}-nya. Ada yang bisa kami bantu?', 9),
  ('document', null, 'so', 'Kirim Sales Order', E'Halo {nama}, berikut Sales Order {nomor} senilai {total}. Mohon dicek kembali detail pesanannya ya 🙏', 1),
  ('document', null, 'invoice_dp', 'Kirim Invoice DP', E'Halo {nama}, berikut invoice DP {nomor} sebesar {total}, jatuh tempo {jatuh_tempo}. Produksi dimulai setelah DP kami terima. Terima kasih 🙏', 2),
  ('document', null, 'invoice_pelunasan', 'Kirim Invoice Pelunasan', E'Halo {nama}, berikut invoice pelunasan {nomor}. Sisa tagihan {sisa}, jatuh tempo {jatuh_tempo}. Terima kasih atas kepercayaannya 🙏', 3),
  ('document', null, 'surat_jalan', 'Kirim Surat Jalan', E'Halo {nama}, pesanan {nomor} sudah dikirim. Berikut surat jalannya, mohon dicek saat barang diterima ya 🙏', 4),
  ('quick', null, null, 'Rekening pembayaran', E'Pembayaran dapat ditransfer ke rekening yang tertera di invoice. Mohon kirim bukti transfer di chat ini ya 🙏', 1),
  ('quick', null, null, 'Terima kasih', E'Terima kasih {nama} 🙏 Senang bisa membantu.', 2);

-- ---------- helpers ----------
create or replace function private.wa_first_account() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.wa_accounts order by created_at limit 1
$$;

create or replace function private.wa_setting(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = p_key), p_default)
$$;

-- queue a reply from a rule unless that rule answered this chat within p_gap
create or replace function private.wa_queue_rule(p_chat uuid, p_rule uuid, p_reply text, p_name text, p_gap interval)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_rule is null or exists (select 1 from public.wa_messages where chat_id = p_chat and rule_id = p_rule and at > now() - p_gap) then
    return false;
  end if;
  insert into public.wa_messages (chat_id, direction, body, status, auto, rule_id)
  values (p_chat, 'out', replace(p_reply, '{nama}', coalesce(nullif(btrim(p_name), ''), 'Kak')), 'queued', true, p_rule);
  return true;
end $$;

create or replace function private.wa_auto_reply(p_chat uuid, p_body text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c record; r record;
  v_local timestamp := p_at at time zone 'Asia/Jakarta';
  v_days int := private.wa_setting('work_days_per_week', 6)::int;
  v_start numeric := private.wa_setting('wa_work_start', 8);
  v_end numeric := private.wa_setting('wa_work_end', 17);
  v_gap interval := make_interval(hours => private.wa_setting('wa_greeting_gap_hours', 12)::int);
  v_hour numeric := extract(hour from v_local) + extract(minute from v_local) / 60;
  v_open boolean;
  v_new boolean;
  v_body text := lower(coalesce(p_body, ''));
begin
  select ch.id, ch.account_id, coalesce(ct.name, ch.name) as name into c
    from public.wa_chats ch left join public.contacts ct on ct.id = ch.contact_id where ch.id = p_chat;
  v_open := extract(isodow from v_local) <= v_days and v_hour >= v_start and v_hour < v_end;
  v_new := not exists (select 1 from public.wa_messages m where m.chat_id = p_chat and m.at < p_at and m.at > p_at - v_gap);

  if not v_open then
    select * into r from public.wa_rules where kind = 'away' and active and (account_id is null or account_id = c.account_id)
     order by account_id nulls last, sort limit 1;
    perform private.wa_queue_rule(p_chat, r.id, r.reply, c.name, v_gap);
  elsif v_new then
    select * into r from public.wa_rules where kind = 'greeting' and active and (account_id is null or account_id = c.account_id)
     order by account_id nulls last, sort limit 1;
    perform private.wa_queue_rule(p_chat, r.id, r.reply, c.name, v_gap);
  end if;

  for r in select * from public.wa_rules where kind = 'keyword' and active and (account_id is null or account_id = c.account_id)
            order by account_id nulls last, sort loop
    if exists (select 1 from unnest(r.keywords) k where btrim(k) <> '' and position(lower(btrim(k)) in v_body) > 0) then
      perform private.wa_queue_rule(p_chat, r.id, r.reply, c.name, interval '6 hours');
      exit;
    end if;
  end loop;
end $$;

-- ---------- connector (server, signed with the connector token) ----------
drop function public.wa_heartbeat(text, text, text, text);
drop function public.wa_ingest(text, text, text, text, text, text, text, timestamptz);
drop function public.wa_auth_load(text);
drop function public.wa_auth_save(text, jsonb, text[], boolean);

create or replace function public.wa_accounts_list(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'label', a.label,
            'linked', exists (select 1 from private.wa_auth w where w.account_id = a.id and w.key = 'creds' and w.value ? 'me'))
            order by a.created_at) from public.wa_accounts a), '[]'::jsonb);
end $$;

create or replace function public.wa_heartbeat(p_token text, p_account uuid, p_status text, p_qr text default null, p_phone text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_cmd text;
begin
  perform private.wa_guard(p_token);
  select command into v_cmd from public.wa_accounts where id = p_account;
  update public.wa_accounts set
    status = p_status,
    qr = case when p_status = 'qr' then p_qr end,
    phone = case when p_status in ('online', 'qr', 'starting') then coalesce(p_phone, phone) end,
    command = case when command = 'remove' then command end,
    heartbeat_at = now(),
    updated_at = case when status is distinct from p_status then now() else updated_at end
  where id = p_account;
  return v_cmd;
end $$;

create or replace function public.wa_account_purge(p_token text, p_account uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  delete from public.wa_accounts where id = p_account and command = 'remove';
end $$;

create or replace function public.wa_ingest(p_token text, p_account uuid, p_jid text, p_phone text, p_name text, p_wa_id text,
  p_direction text, p_body text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare v_chat uuid; v_id uuid; v_at timestamptz := coalesce(p_at, now());
begin
  perform private.wa_guard(p_token);
  insert into public.wa_chats (account_id, jid, phone, name) values (p_account, p_jid, private.phone_key(p_phone), nullif(p_name, ''))
  on conflict (account_id, jid) do update set
    phone = coalesce(public.wa_chats.phone, excluded.phone),
    name = coalesce(excluded.name, public.wa_chats.name)
  returning id into v_chat;
  -- a reply we sent from the ERP comes back with its WhatsApp id: keep one row
  if p_direction = 'out' and exists (select 1 from public.wa_messages where chat_id = v_chat and wa_id = p_wa_id) then return; end if;
  insert into public.wa_messages (chat_id, wa_id, direction, body, status, at)
  values (v_chat, p_wa_id, p_direction, p_body, case when p_direction = 'in' then 'received' else 'sent' end, v_at)
  on conflict (chat_id, wa_id) do nothing
  returning id into v_id;
  if v_id is not null and p_direction = 'in' and v_at > now() - interval '5 minutes' then
    perform private.wa_auto_reply(v_chat, p_body, v_at);
  end if;
end $$;

create or replace function public.wa_outbox(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'account_id', c.account_id, 'body', m.body, 'jid', c.jid, 'phone', c.phone,
             'media_name', m.media_name, 'media_mime', m.media_mime) order by m.created_at)
      from (select * from public.wa_messages where status = 'queued' order by created_at limit 20) m
      join public.wa_chats c on c.id = m.chat_id), '[]'::jsonb);
end $$;

create or replace function public.wa_media_get(p_token text, p_message uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  return (select encode(data, 'base64') from public.wa_media where message_id = p_message);
end $$;

create or replace function public.wa_mark_sent(p_token text, p_message uuid, p_wa_id text, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  if p_wa_id is not null then
    delete from public.wa_messages d using public.wa_messages q
     where q.id = p_message and d.chat_id = q.chat_id and d.wa_id = p_wa_id and d.id <> q.id;
  end if;
  update public.wa_messages set
    status = case when p_error is null then 'sent' else 'failed' end,
    wa_id = coalesce(p_wa_id, wa_id), error = p_error, at = case when p_error is null then now() else at end
  where id = p_message and status = 'queued';
  if p_error is null then delete from public.wa_media where message_id = p_message; end if;
end $$;

create or replace function public.wa_auth_load(p_token text, p_account uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  return coalesce((select jsonb_object_agg(key, value) from private.wa_auth where account_id = p_account), '{}'::jsonb);
end $$;

create or replace function public.wa_auth_save(p_token text, p_account uuid, p_set jsonb default '{}', p_del text[] default '{}', p_clear boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  if not exists (select 1 from public.wa_accounts where id = p_account) then return; end if;
  if p_clear then -- logged out: like WhatsApp Web, the number's chats leave the ERP too
    delete from private.wa_auth where account_id = p_account;
    delete from public.wa_chats where account_id = p_account;
  end if;
  if coalesce(array_length(p_del, 1), 0) > 0 then delete from private.wa_auth where account_id = p_account and key = any (p_del); end if;
  insert into private.wa_auth (account_id, key, value)
  select p_account, e.key, e.value from jsonb_each(coalesce(p_set, '{}')) e
  on conflict (account_id, key) do update set value = excluded.value, updated_at = now();
end $$;

-- ---------- ERP ----------
create or replace function public.wa_account_save(p_label text, p_color text default 'brand', p_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  if v is null then
    if (select count(*) from public.wa_accounts) >= 3 then raise exception 'Maksimal 3 nomor WhatsApp'; end if;
    insert into public.wa_accounts (label, color) values (btrim(p_label), coalesce(p_color, 'brand')) returning id into v;
  else
    update public.wa_accounts set label = btrim(p_label), color = coalesce(p_color, color) where id = v;
  end if;
  return v;
end $$;

-- connect / logout / remove (remove: the server unlinks it first, then deletes it with its chats)
create or replace function public.wa_account_command(p_id uuid, p_command text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  if p_command not in ('connect', 'logout', 'remove') then raise exception 'Perintah tidak dikenal'; end if;
  if p_command = 'remove' and not exists (select 1 from private.wa_auth where account_id = p_id) then
    delete from public.wa_accounts where id = p_id;
    return;
  end if;
  update public.wa_accounts set command = p_command where id = p_id;
end $$;

drop function public.wa_send(text, uuid, text);
create function public.wa_send(p_body text, p_chat uuid default null, p_phone text default null, p_account uuid default null, p_lead uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_chat uuid := p_chat; v_phone text := private.phone_key(p_phone); v_account uuid := coalesce(p_account, private.wa_first_account());
begin
  if not private.has_role(array['owner', 'sales']::public.user_role[]) then raise exception 'Hanya Owner dan Sales yang bisa mengirim WhatsApp'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Pesan kosong'; end if;
  if v_chat is null then
    if v_account is null then raise exception 'Belum ada nomor WhatsApp'; end if;
    if v_phone is null or length(v_phone) < 9 then raise exception 'Nomor WhatsApp tidak valid'; end if;
    insert into public.wa_chats (account_id, jid, phone) values (v_account, v_phone || '@s.whatsapp.net', v_phone)
    on conflict (account_id, jid) do update set phone = coalesce(public.wa_chats.phone, excluded.phone)
    returning id into v_chat;
  end if;
  insert into public.wa_messages (chat_id, direction, body, status, sent_by)
  values (v_chat, 'out', btrim(p_body), 'queued', private.current_app_user());
  if p_lead is not null then
    insert into public.lead_activities (lead_id, kind, note) values (p_lead, 'whatsapp', 'WhatsApp: ' || left(btrim(p_body), 300));
  end if;
  return v_chat;
end $$;

-- a document (PDF, base64) with a caption
create or replace function public.wa_send_doc(p_file_name text, p_base64 text, p_caption text default null,
  p_chat uuid default null, p_phone text default null, p_account uuid default null, p_lead uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_chat uuid; v_msg uuid; v_data bytea;
begin
  if coalesce(length(p_base64), 0) = 0 then raise exception 'File kosong'; end if;
  if length(p_base64) > 6000000 then raise exception 'File terlalu besar (maks. 4 MB)'; end if;
  v_data := decode(p_base64, 'base64');
  v_chat := public.wa_send(coalesce(nullif(btrim(p_caption), ''), '[Dokumen] ' || p_file_name), p_chat, p_phone, p_account, p_lead);
  select id into v_msg from public.wa_messages where chat_id = v_chat and status = 'queued' order by created_at desc limit 1;
  update public.wa_messages set media_name = left(p_file_name, 120), media_mime = 'application/pdf' where id = v_msg;
  insert into public.wa_media (message_id, data) values (v_msg, v_data);
  return v_chat;
end $$;

-- ---------- access ----------
alter table public.wa_accounts enable row level security;
alter table public.wa_rules enable row level security;
alter table public.wa_templates enable row level security;
alter table public.wa_media enable row level security;

create policy wa_accounts_select on public.wa_accounts for select to authenticated
  using ((select private.has_role(array['owner', 'sales']::public.user_role[])));
create policy wa_rules_select on public.wa_rules for select to authenticated
  using ((select private.has_role(array['owner', 'sales']::public.user_role[])));
create policy wa_rules_owner on public.wa_rules for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));
create policy wa_templates_select on public.wa_templates for select to authenticated
  using ((select private.has_role(array['owner', 'sales']::public.user_role[])));
create policy wa_templates_owner on public.wa_templates for all to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));

revoke all on public.wa_accounts, public.wa_rules, public.wa_templates, public.wa_media from anon, authenticated;
grant select on public.wa_accounts to authenticated;
grant select, insert, update, delete on public.wa_rules, public.wa_templates to authenticated;
grant all on public.wa_accounts, public.wa_rules, public.wa_templates, public.wa_media to service_role;

revoke all on function private.wa_first_account(), private.wa_setting(text, numeric),
  private.wa_queue_rule(uuid, uuid, text, text, interval), private.wa_auto_reply(uuid, text, timestamptz) from public, anon, authenticated;

revoke all on function public.wa_accounts_list(text), public.wa_heartbeat(text, uuid, text, text, text), public.wa_account_purge(text, uuid),
  public.wa_ingest(text, uuid, text, text, text, text, text, text, timestamptz), public.wa_outbox(text), public.wa_media_get(text, uuid),
  public.wa_mark_sent(text, uuid, text, text), public.wa_auth_load(text, uuid), public.wa_auth_save(text, uuid, jsonb, text[], boolean)
  from public, authenticated;
grant execute on function public.wa_accounts_list(text), public.wa_heartbeat(text, uuid, text, text, text), public.wa_account_purge(text, uuid),
  public.wa_ingest(text, uuid, text, text, text, text, text, text, timestamptz), public.wa_outbox(text), public.wa_media_get(text, uuid),
  public.wa_mark_sent(text, uuid, text, text), public.wa_auth_load(text, uuid), public.wa_auth_save(text, uuid, jsonb, text[], boolean)
  to anon, service_role;

revoke all on function public.wa_account_save(text, text, uuid), public.wa_account_command(uuid, text),
  public.wa_send(text, uuid, text, uuid, uuid), public.wa_send_doc(text, text, text, uuid, text, uuid, uuid) from public, anon;
grant execute on function public.wa_account_save(text, text, uuid), public.wa_account_command(uuid, text),
  public.wa_send(text, uuid, text, uuid, uuid), public.wa_send_doc(text, text, text, uuid, text, uuid, uuid) to authenticated, service_role;
