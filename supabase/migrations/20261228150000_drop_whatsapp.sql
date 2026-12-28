-- WhatsApp removed at the user's request (28 Dec 2026): the app and server no longer use it.
-- Drops its tables (1 logged-out number, 0 chats, 0 messages, 3 auto-reply rules, 10 templates at the time),
-- its functions and triggers, its settings and its module switch. To bring WhatsApp back, re-apply the
-- WhatsApp migrations from git history.
drop trigger if exists trg_contacts_wa_link on public.contacts;

drop function if exists public.wa_account_command(uuid, text);
drop function if exists public.wa_account_purge(text, uuid);
drop function if exists public.wa_account_save(text, text, uuid);
drop function if exists public.wa_accounts_list(text);
drop function if exists public.wa_auth_load(text, uuid);
drop function if exists public.wa_auth_save(text, uuid, jsonb, text[], boolean);
drop function if exists public.wa_claim(text, text, boolean);
drop function if exists public.wa_heartbeat(text, uuid, text, text, text);
drop function if exists public.wa_ingest(text, uuid, text, text, text, text, text, text, timestamptz);
drop function if exists public.wa_mark_read(uuid);
drop function if exists public.wa_mark_sent(text, uuid, text, text);
drop function if exists public.wa_media_get(text, uuid);
drop function if exists public.wa_outbox(text);
drop function if exists public.wa_send(text, uuid, text, uuid, uuid);
drop function if exists public.wa_send_doc(text, text, text, uuid, text, uuid, uuid);

drop table if exists public.wa_media, public.wa_messages, public.wa_chats, public.wa_rules,
  public.wa_templates, public.wa_accounts, private.wa_auth, private.wa_connector cascade;

drop function if exists private.contact_wa_link();
drop function if exists private.wa_auto_reply(uuid, text, timestamptz);
drop function if exists private.wa_chat_link();
drop function if exists private.wa_first_account();
drop function if exists private.wa_guard(text);
drop function if exists private.wa_message_after();
drop function if exists private.wa_queue_rule(uuid, uuid, text, text, interval);
drop function if exists private.wa_setting(text, numeric);
drop function if exists private.wa_token_ok(text);

delete from public.app_settings where key in ('wa_work_start', 'wa_work_end', 'wa_greeting_gap_hours');
delete from public.app_modules where key = 'whatsapp';
