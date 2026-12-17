-- WhatsApp inside the ERP (linked device, scan QR like WhatsApp Web).
-- The connector program runs on the office PC, logged in to the ERP as an Owner. It reports its
-- state and QR through wa_heartbeat(), stores every text message through wa_ingest(), and sends
-- the replies that Owner/Sales queue with wa_send(). When the PC is off, nothing runs and the
-- page shows "offline"; queued replies wait until it is back.
-- Text only for now. Group chats and status updates are ignored by the connector.

-- single row: connector state
create table public.wa_session (
  id boolean primary key default true check (id),
  status text not null default 'offline' check (status in ('offline', 'starting', 'qr', 'online', 'logged_out')),
  qr text,                 -- QR image (data URL) while status = 'qr'
  phone text,              -- linked WhatsApp number
  command text check (command in ('logout')),
  heartbeat_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.wa_session default values;

create table public.wa_chats (
  id uuid primary key default gen_random_uuid(),
  jid text not null unique,           -- WhatsApp chat id
  phone text,                         -- 62xxxxxxxxxx when known
  name text,                          -- push name from WhatsApp
  contact_id uuid references public.contacts(id) on delete set null,
  last_message text,
  last_message_at timestamptz,
  unread integer not null default 0,
  created_at timestamptz not null default now()
);
create index wa_chats_last_idx on public.wa_chats (last_message_at desc);
create index wa_chats_phone_idx on public.wa_chats (phone);
create index wa_chats_contact_idx on public.wa_chats (contact_id);

create table public.wa_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.wa_chats(id) on delete cascade,
  wa_id text,                         -- WhatsApp message id (dedupe)
  direction text not null check (direction in ('in', 'out')),
  body text not null,
  status text not null default 'received' check (status in ('received', 'queued', 'sent', 'failed')),
  error text,
  sent_by uuid references public.app_users(id) on delete set null,
  at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (chat_id, wa_id)
);
create index wa_messages_chat_idx on public.wa_messages (chat_id, at);
create index wa_messages_queued_idx on public.wa_messages (created_at) where status = 'queued';

-- 0812-3456 / +62 812 3456 / 812 3456 -> 628123456
create or replace function private.phone_key(p text) returns text
language sql immutable set search_path = '' as $$
  select case
    when d = '' then null
    when d like '0%' then '62' || substr(d, 2)
    when d like '8%' then '62' || d
    else d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- a chat finds its contact by phone number
create or replace function private.wa_chat_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.contact_id is null and new.phone is not null then
    select c.id into new.contact_id from public.contacts c
     where private.phone_key(c.phone) = new.phone order by c.created_at limit 1;
  end if;
  return new;
end $$;
create trigger trg_wa_chats_link before insert or update of phone on public.wa_chats
  for each row execute function private.wa_chat_link();

-- a contact created or edited later picks up its open chats
create or replace function private.contact_wa_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.phone is not null then
    update public.wa_chats set contact_id = new.id
     where contact_id is null and phone = private.phone_key(new.phone);
  end if;
  return null;
end $$;
create trigger trg_contacts_wa_link after insert or update of phone on public.contacts
  for each row execute function private.contact_wa_link();

-- every message keeps the chat list current
create or replace function private.wa_message_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.wa_chats set
    last_message = left(new.body, 200),
    last_message_at = greatest(coalesce(last_message_at, new.at), new.at),
    unread = unread + case when new.direction = 'in' then 1 else 0 end
  where id = new.chat_id;
  return null;
end $$;
create trigger trg_wa_messages_after after insert on public.wa_messages
  for each row execute function private.wa_message_after();

-- ---------- connector (Owner session on the office PC) ----------
create or replace function public.wa_heartbeat(p_status text, p_qr text default null, p_phone text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_cmd text;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  select command into v_cmd from public.wa_session where id;
  update public.wa_session set
    status = p_status,
    qr = case when p_status = 'qr' then p_qr end,
    phone = case when p_status in ('online', 'qr', 'starting') then coalesce(p_phone, phone) end,
    command = null,
    heartbeat_at = now(),
    updated_at = case when status is distinct from p_status then now() else updated_at end
  where id;
  return v_cmd;
end $$;

create or replace function public.wa_ingest(p_jid text, p_phone text, p_name text, p_wa_id text,
  p_direction text, p_body text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare v_chat uuid;
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  insert into public.wa_chats (jid, phone, name) values (p_jid, private.phone_key(p_phone), nullif(p_name, ''))
  on conflict (jid) do update set
    phone = coalesce(public.wa_chats.phone, excluded.phone),
    name = coalesce(excluded.name, public.wa_chats.name)
  returning id into v_chat;
  -- a reply we sent from the ERP comes back with its WhatsApp id: keep one row
  if p_direction = 'out' and exists (select 1 from public.wa_messages where chat_id = v_chat and wa_id = p_wa_id) then return; end if;
  insert into public.wa_messages (chat_id, wa_id, direction, body, status, at)
  values (v_chat, p_wa_id, p_direction, p_body, case when p_direction = 'in' then 'received' else 'sent' end, coalesce(p_at, now()))
  on conflict (chat_id, wa_id) do nothing;
end $$;

create or replace function public.wa_mark_sent(p_message uuid, p_wa_id text, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role(array['owner']::public.user_role[]) then raise exception 'Hanya Owner'; end if;
  -- the echo of this message may already have been stored by wa_ingest
  if p_wa_id is not null then
    delete from public.wa_messages d using public.wa_messages q
     where q.id = p_message and d.chat_id = q.chat_id and d.wa_id = p_wa_id and d.id <> q.id;
  end if;
  update public.wa_messages set
    status = case when p_error is null then 'sent' else 'failed' end,
    wa_id = coalesce(p_wa_id, wa_id), error = p_error, at = case when p_error is null then now() else at end
  where id = p_message and status = 'queued';
end $$;

-- ---------- ERP (Owner and Sales) ----------
-- reply to a chat, or start one with a phone number
create or replace function public.wa_send(p_body text, p_chat uuid default null, p_phone text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_chat uuid := p_chat; v_phone text := private.phone_key(p_phone); v_id uuid;
begin
  if not private.has_role(array['owner', 'sales']::public.user_role[]) then raise exception 'Hanya Owner dan Sales yang bisa mengirim WhatsApp'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'Pesan kosong'; end if;
  if v_chat is null then
    if v_phone is null or length(v_phone) < 9 then raise exception 'Nomor WhatsApp tidak valid'; end if;
    insert into public.wa_chats (jid, phone) values (v_phone || '@s.whatsapp.net', v_phone)
    on conflict (jid) do update set phone = coalesce(public.wa_chats.phone, excluded.phone)
    returning id into v_chat;
  end if;
  insert into public.wa_messages (chat_id, direction, body, status, sent_by)
  values (v_chat, 'out', btrim(p_body), 'queued', private.current_app_user())
  returning id into v_id;
  return v_chat;
end $$;

create or replace function public.wa_mark_read(p_chat uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role(array['owner', 'sales']::public.user_role[]) then raise exception 'Tidak diizinkan'; end if;
  update public.wa_chats set unread = 0 where id = p_chat and unread <> 0;
end $$;

-- ---------- access ----------
alter table public.wa_session enable row level security;
alter table public.wa_chats enable row level security;
alter table public.wa_messages enable row level security;

create policy wa_session_select on public.wa_session for select to authenticated
  using ((select private.has_role(array['owner', 'sales']::public.user_role[])));
create policy wa_session_owner_update on public.wa_session for update to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])))
  with check ((select private.has_role(array['owner']::public.user_role[])));
create policy wa_chats_select on public.wa_chats for select to authenticated
  using ((select private.has_role(array['owner', 'sales']::public.user_role[])));
create policy wa_chats_update on public.wa_chats for update to authenticated
  using ((select private.has_role(array['owner', 'sales']::public.user_role[])))
  with check ((select private.has_role(array['owner', 'sales']::public.user_role[])));
create policy wa_chats_owner_delete on public.wa_chats for delete to authenticated
  using ((select private.has_role(array['owner']::public.user_role[])));
create policy wa_messages_select on public.wa_messages for select to authenticated
  using ((select private.has_role(array['owner', 'sales']::public.user_role[])));

revoke all on public.wa_session, public.wa_chats, public.wa_messages from anon, authenticated;
grant select, update on public.wa_session to authenticated;
grant select, update, delete on public.wa_chats to authenticated;
grant select on public.wa_messages to authenticated;
grant all on public.wa_session, public.wa_chats, public.wa_messages to service_role;
revoke all on function public.wa_heartbeat(text, text, text), public.wa_ingest(text, text, text, text, text, text, timestamptz),
  public.wa_mark_sent(uuid, text, text), public.wa_send(text, uuid, text), public.wa_mark_read(uuid) from public, anon;
grant execute on function public.wa_heartbeat(text, text, text), public.wa_ingest(text, text, text, text, text, text, timestamptz),
  public.wa_mark_sent(uuid, text, text), public.wa_send(text, uuid, text), public.wa_mark_read(uuid) to authenticated, service_role;
revoke all on function private.phone_key(text), private.wa_chat_link(), private.contact_wa_link(), private.wa_message_after() from public, anon, authenticated;
