-- Production capacity per person per product (pcs per working day).
-- No row for a (staff, product) pair = use the person's default production_staff.daily_capacity.
-- 0 = this person does not make this product.
create table public.staff_product_capacity (
  staff_id uuid not null references public.production_staff(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  daily_capacity numeric not null check (daily_capacity >= 0),
  updated_at timestamptz not null default now(),
  primary key (staff_id, product_id)
);
create index staff_product_capacity_product_idx on public.staff_product_capacity(product_id);

alter table public.staff_product_capacity enable row level security;
create policy staff_product_capacity_select on public.staff_product_capacity
  for select to authenticated using ((select private.app_role()) is not null);
create policy staff_product_capacity_write on public.staff_product_capacity
  for all to authenticated
  using ((select private.has_role(array['owner', 'production']::public.user_role[])))
  with check ((select private.has_role(array['owner', 'production']::public.user_role[])));
grant select, insert, update, delete on public.staff_product_capacity to authenticated;

-- Default mode (for now): capacity per product = pcs per working day the whole team can make of that product.
alter table public.products add column if not exists daily_capacity numeric check (daily_capacity >= 0);
comment on column public.products.daily_capacity is 'Team production capacity for this product, pcs per working day (manufactured products).';

-- Setting: 0 = capacity per product (team), 1 = capacity per person per product (staff_product_capacity).
insert into public.app_settings (key, value, description)
values ('capacity_per_staff', 0, 'Kapasitas produksi: 0 = per produk (tim), 1 = per orang per produk')
on conflict (key) do nothing;

-- demo values for the lanyard products
update public.products set daily_capacity = case sku when 'LY-SB20' then 700 when 'LY-SB25' then 550 when 'LY-SL20' then 400 end
where sku in ('LY-SB20', 'LY-SB25', 'LY-SL20') and daily_capacity is null;
