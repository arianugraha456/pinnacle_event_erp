-- Speed and clean-up (28 Dec 2026)
-- 1. Indexes on the links the app follows on every document page (items of an SO / quotation,
--    payments of an invoice, the deal around a lead or quotation). Small tables today; these keep
--    the lookups direct as the data grows.
create index if not exists sales_order_items_so_idx      on public.sales_order_items (sales_order_id);
create index if not exists quotation_items_quotation_idx on public.quotation_items (quotation_id);
create index if not exists payments_invoice_idx          on public.payments (invoice_id);
create index if not exists quotations_lead_idx           on public.quotations (lead_id);
create index if not exists quotations_contact_idx        on public.quotations (contact_id);
create index if not exists sales_orders_quotation_idx    on public.sales_orders (quotation_id);
create index if not exists sales_orders_lead_idx         on public.sales_orders (lead_id);
create index if not exists leads_contact_idx             on public.leads (contact_id);
create index if not exists wo_material_usage_product_idx on public.wo_material_usage (product_id);

-- 2. Old payment helpers: no longer called by the app (payments go through bank-mutation matching),
--    still used by supabase/seed/demo_seed.sql. receive_invoice_payment was callable even without login:
--    now only the database owner / service role can run them.
revoke all on function public.receive_invoice_payment(uuid, uuid, numeric, timestamptz, text) from public, anon, authenticated;
revoke all on function public.pay_purchase_order(uuid, uuid, timestamptz) from public, anon, authenticated;
