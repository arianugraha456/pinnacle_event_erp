-- A Work Order (project) can be worked on by several people (client request 2026-12-16).
-- work_order_staff: the team on a WO. Replaces work_orders.staff_id (single PIC), which is kept but no longer used.
-- Per-person-per-product capacity stays off for now (app_settings.capacity_per_staff = 0).

create table if not exists public.work_order_staff (
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  staff_id uuid not null references public.production_staff(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (work_order_id, staff_id)
);
create index if not exists work_order_staff_staff_id_idx on public.work_order_staff(staff_id);
alter table public.work_order_staff enable row level security;

drop policy if exists work_order_staff_select on public.work_order_staff;
create policy work_order_staff_select on public.work_order_staff
  for select to authenticated using ((select private.app_role()) is not null);
drop policy if exists work_order_staff_write on public.work_order_staff;
create policy work_order_staff_write on public.work_order_staff
  for all to authenticated
  using ((select private.has_role(array['owner', 'production']::public.user_role[])))
  with check ((select private.has_role(array['owner', 'production']::public.user_role[])));
grant select, insert, delete on public.work_order_staff to authenticated;

insert into public.work_order_staff (work_order_id, staff_id)
select id, staff_id from public.work_orders where staff_id is not null
on conflict do nothing;

comment on column public.work_orders.staff_id is 'Deprecated: use work_order_staff (a WO can have several people).';

update public.app_settings set value = 0 where key = 'capacity_per_staff';
