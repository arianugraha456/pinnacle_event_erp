-- WhatsApp connector moves from the office PC to the ERP web server (Railway), so linking is
-- just: open WhatsApp in the ERP, press "Hubungkan", scan the QR. Nothing to install on a PC.
--
-- The server signs its calls with a connector token (Railway variable WA_CONNECTOR_TOKEN).
-- Only the token's sha256 is kept here, in private.wa_connector; set it with
--   insert into private.wa_connector (token_hash) values (encode(sha256(convert_to('<token>', 'UTF8')), 'hex'))
--   on conflict (id) do update set token_hash = excluded.token_hash;
-- The WhatsApp login (Baileys auth state) lives in private.wa_auth so a redeploy does not
-- ask for a new scan. Neither table is reachable through the API.

create table private.wa_connector (
  id boolean primary key default true check (id),
  token_hash text not null,
  instance text,            -- server process that currently holds the WhatsApp session
  lease_at timestamptz
);

create table private.wa_auth (
  key text primary key,     -- 'creds' or '<type>-<id>'
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.wa_session drop constraint wa_session_command_check;
alter table public.wa_session add constraint wa_session_command_check check (command in ('logout', 'connect'));
update public.wa_session set status = 'offline', qr = null, command = null;

create or replace function private.wa_token_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(length(p_token) >= 32, false) and exists (
    select 1 from private.wa_connector
     where token_hash = encode(pg_catalog.sha256(convert_to(p_token, 'UTF8')), 'hex'))
$$;

create or replace function private.wa_guard(p_token text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.wa_token_ok(p_token) then raise exception 'Tidak diizinkan' using errcode = '42501'; end if;
end $$;

drop function public.wa_heartbeat(text, text, text);
drop function public.wa_ingest(text, text, text, text, text, text, timestamptz);
drop function public.wa_mark_sent(uuid, text, text);

-- one server holds the session; a new deploy waits until the old one lets go (or goes quiet)
create or replace function public.wa_claim(p_token text, p_instance text, p_release boolean default false)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_ok boolean;
begin
  perform private.wa_guard(p_token);
  if p_release then
    update private.wa_connector set instance = null, lease_at = null where instance = p_instance;
    return false;
  end if;
  update private.wa_connector set instance = p_instance, lease_at = now()
   where instance is null or instance = p_instance or lease_at < now() - interval '45 seconds'
  returning true into v_ok;
  return coalesce(v_ok, false);
end $$;

-- state + QR in, pending command ('logout' / 'connect') out
create or replace function public.wa_heartbeat(p_token text, p_status text, p_qr text default null, p_phone text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_cmd text;
begin
  perform private.wa_guard(p_token);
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

create or replace function public.wa_ingest(p_token text, p_jid text, p_phone text, p_name text, p_wa_id text,
  p_direction text, p_body text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare v_chat uuid;
begin
  perform private.wa_guard(p_token);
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

create or replace function public.wa_outbox(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'jid', c.jid, 'phone', c.phone) order by m.created_at)
      from (select * from public.wa_messages where status = 'queued' order by created_at limit 20) m
      join public.wa_chats c on c.id = m.chat_id), '[]'::jsonb);
end $$;

create or replace function public.wa_mark_sent(p_token text, p_message uuid, p_wa_id text, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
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

-- WhatsApp login storage for the server
create or replace function public.wa_auth_load(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  return coalesce((select jsonb_object_agg(key, value) from private.wa_auth), '{}'::jsonb);
end $$;

create or replace function public.wa_auth_save(p_token text, p_set jsonb default '{}', p_del text[] default '{}', p_clear boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.wa_guard(p_token);
  if p_clear then delete from private.wa_auth; end if;
  if coalesce(array_length(p_del, 1), 0) > 0 then delete from private.wa_auth where key = any (p_del); end if;
  insert into private.wa_auth (key, value)
  select e.key, e.value from jsonb_each(coalesce(p_set, '{}')) e
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

revoke all on private.wa_connector, private.wa_auth from public, anon, authenticated;
revoke all on function private.wa_token_ok(text), private.wa_guard(text) from public, anon, authenticated;
-- the server calls with the public (publishable) key; the token is the real gate
revoke all on function public.wa_claim(text, text, boolean), public.wa_heartbeat(text, text, text, text),
  public.wa_ingest(text, text, text, text, text, text, text, timestamptz), public.wa_outbox(text),
  public.wa_mark_sent(text, uuid, text, text), public.wa_auth_load(text), public.wa_auth_save(text, jsonb, text[], boolean)
  from public, authenticated;
grant execute on function public.wa_claim(text, text, boolean), public.wa_heartbeat(text, text, text, text),
  public.wa_ingest(text, text, text, text, text, text, text, timestamptz), public.wa_outbox(text),
  public.wa_mark_sent(text, uuid, text, text), public.wa_auth_load(text), public.wa_auth_save(text, jsonb, text[], boolean)
  to anon, service_role;
