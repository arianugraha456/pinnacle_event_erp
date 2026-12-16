-- Production team and capacity monitoring (client request 2026-12-16).
-- production_staff: workers on the floor (no login needed), each with a daily output in pcs of lanyard.
-- work_orders.staff_id: the person in charge (PIC) of a Work Order.
-- app_settings.work_days_per_week: working days used to turn daily capacity into weekly capacity.

create table if not exists public.production_staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  position text,
  daily_capacity numeric not null default 300 check (daily_capacity >= 0),
  is_active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.production_staff enable row level security;

drop policy if exists production_staff_select on public.production_staff;
create policy production_staff_select on public.production_staff
  for select to authenticated using ((select private.app_role()) is not null);
drop policy if exists production_staff_write on public.production_staff;
create policy production_staff_write on public.production_staff
  for all to authenticated
  using ((select private.has_role(array['owner', 'production']::public.user_role[])))
  with check ((select private.has_role(array['owner', 'production']::public.user_role[])));
grant select, insert, update, delete on public.production_staff to authenticated;

alter table public.work_orders add column if not exists staff_id uuid references public.production_staff(id) on delete set null;
create index if not exists work_orders_staff_id_idx on public.work_orders(staff_id);

insert into public.app_settings (key, value, description)
values ('work_days_per_week', 6, 'Hari kerja produksi per minggu (untuk hitung kapasitas)')
on conflict (key) do nothing;
