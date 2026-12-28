-- Order tracker in one call (28 Dec 2026). The tracker used to load the deal in up to five round trips
-- (order, quotations, lead/invoices/work orders/purchases, payments). deal_flow returns the same data at once.
-- SECURITY INVOKER: row-level security applies exactly as for the separate selects.
create or replace function public.deal_flow(p_so uuid default null, p_quotation uuid default null, p_lead uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  v_so public.sales_orders;
  v_root uuid;
  v_q uuid;
  v_lead uuid;
begin
  if p_so is not null then
    select * into v_so from public.sales_orders where id = p_so;
  elsif p_quotation is not null then
    select coalesce(parent_id, id) into v_root from public.quotations where id = p_quotation;
    if v_root is not null then
      select * into v_so from public.sales_orders
       where quotation_id in (select id from public.quotations where id = v_root or parent_id = v_root)
         and status <> 'cancelled' limit 1;
    end if;
  elsif p_lead is not null then
    select * into v_so from public.sales_orders where lead_id = p_lead and status <> 'cancelled' limit 1;
    if v_so.id is null then
      select id into v_q from public.quotations where lead_id = p_lead order by created_at desc limit 1;
      if v_q is not null then select coalesce(parent_id, id) into v_root from public.quotations where id = v_q; end if;
    end if;
  end if;
  if v_root is null and v_so.quotation_id is not null then
    select coalesce(parent_id, id) into v_root from public.quotations where id = v_so.quotation_id;
  end if;
  v_lead := coalesce(p_lead, v_so.lead_id, (select lead_id from public.quotations where id = v_root));
  if v_so.id is null and v_root is null and v_lead is null then return null; end if;

  return jsonb_build_object(
    'lead', (select to_jsonb(l) from (select id, stage, created_at, stage_changed_at from public.leads where id = v_lead) l),
    'quotes', coalesce((select jsonb_agg(q) from (
        select id, quotation_number, status, revision, parent_id, lead_id, contact_id, total, created_at, updated_at
          from public.quotations where v_root is not null and (id = v_root or parent_id = v_root)) q), '[]'::jsonb),
    'so', case when v_so.id is null then null else (select to_jsonb(s) from (
        select id, so_number, status, quotation_id, lead_id, contact_id, total, event_date, delivered_at, created_at, approved_at,
               production_ready, release_status, released_at, received_at, handover_method, is_partnership, content_required, content_done_at
          from public.sales_orders where id = v_so.id) s) end,
    'invoices', coalesce((select jsonb_agg(i) from (
        select v.id, v.invoice_number, v.invoice_type, v.status, v.amount, v.amount_paid, v.sales_order_id, v.due_date, v.created_at,
               case when v.status = 'paid' then (select max(p.created_at) from public.payments p where p.invoice_id = v.id) end as paid_on
          from public.invoices v where v.sales_order_id = v_so.id) i), '[]'::jsonb),
    'wos', coalesce((select jsonb_agg(w order by w.created_at) from (
        select id, wo_number, stage, sales_order_id, target_date, finished_at, started_at, created_at
          from public.work_orders where sales_order_id = v_so.id) w), '[]'::jsonb),
    'pos', coalesce((select jsonb_agg(o) from (
        select id, po_number, status, total, amount_paid, paid_at, sales_order_id, received_at
          from public.purchase_orders where sales_order_id = v_so.id and kind = 'project') o), '[]'::jsonb)
  );
end $$;

revoke all on function public.deal_flow(uuid, uuid, uuid) from public, anon;
grant execute on function public.deal_flow(uuid, uuid, uuid) to authenticated;
