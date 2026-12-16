-- Fix: po_before ran role checks only when current_user = 'authenticated', but the trigger is
-- security definer, so current_user is always the function owner and the checks never fired.
-- Production could create a project PO and set paid_at directly. Detect API requests by the JWT instead.
create or replace function private.po_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_api boolean := auth.uid() is not null and pg_trigger_depth() = 1;
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, (select u.id from public.app_users u where u.auth_user_id = auth.uid()));
    if new.kind = 'project' and new.sales_order_id is null then
      raise exception 'PO proyek wajib terhubung ke Sales Order';
    end if;
    if new.kind = 'stock' then new.sales_order_id := null; end if;
    if v_api and new.kind = 'project' and private.app_role() is distinct from 'owner' then
      raise exception 'PO proyek hanya bisa dibuat oleh Owner';
    end if;
    if new.status <> 'draft' and new.status <> 'ordered' then
      raise exception 'PO baru harus berstatus draft atau ordered';
    end if;
    if new.status = 'ordered' then new.ordered_at := coalesce(new.ordered_at, now()); end if;
    if v_api and (new.paid_at is not null or new.paid_bank_account_id is not null) then
      raise exception 'Hanya owner yang boleh mencatat pembayaran PO';
    end if;
    return new;
  end if;

  if v_api and (new.kind is distinct from old.kind or new.sales_order_id is distinct from old.sales_order_id)
     and (new.kind = 'project' or old.kind = 'project') and private.app_role() is distinct from 'owner' then
    raise exception 'PO proyek hanya bisa diubah oleh Owner';
  end if;
  if new.kind = 'project' and new.sales_order_id is null then
    raise exception 'PO proyek wajib terhubung ke Sales Order';
  end if;
  if v_api and (new.paid_at is distinct from old.paid_at or new.paid_bank_account_id is distinct from old.paid_bank_account_id)
     and private.app_role() is distinct from 'owner' then
    raise exception 'Hanya owner yang boleh mencatat pembayaran PO';
  end if;
  if new.status is distinct from old.status then
    if old.status in ('received', 'cancelled') then
      raise exception 'PO yang sudah % tidak bisa diubah statusnya', old.status;
    end if;
    if new.status = 'draft' then raise exception 'PO tidak bisa dikembalikan ke draft'; end if;
    if new.status = 'ordered' then new.ordered_at := coalesce(new.ordered_at, now()); end if;
    if new.status = 'received' then
      if not exists (select 1 from public.purchase_order_items i where i.purchase_order_id = new.id) then
        raise exception 'PO belum punya item';
      end if;
      new.ordered_at := coalesce(new.ordered_at, now());
      new.received_at := coalesce(new.received_at, now());
    end if;
    if new.status = 'cancelled' then new.cancelled_at := coalesce(new.cancelled_at, now()); end if;
  elsif old.status in ('received', 'cancelled') and (new.kind is distinct from old.kind
        or new.sales_order_id is distinct from old.sales_order_id or new.supplier_id is distinct from old.supplier_id) then
    raise exception 'PO yang sudah % tidak bisa diubah', old.status;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_purchase_orders_before on public.purchase_orders;
create trigger trg_purchase_orders_before before insert or update on public.purchase_orders
  for each row execute function private.po_before();
