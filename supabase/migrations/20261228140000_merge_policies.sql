-- One row-level-security policy per table and action (28 Dec 2026).
-- Tables had several permissive policies for the same action (e.g. <t>_owner_all + <t>_select_active_users),
-- and Postgres evaluates every one of them on each query. Permissive policies combine with OR, so each
-- group is rebuilt as a single policy whose USING / WITH CHECK is the OR of the old ones: same rights for
-- every role, one check per query. Only policies for the `authenticated` role are touched
-- (the erp_mcp_reader policies stay as they are). Runs in one transaction.
do $$
declare r record;
begin
  create temp table _pol on commit drop as
  with p as (
    select tablename t, policyname n, cmd, qual, coalesce(with_check, qual) chk from pg_policies
    where schemaname = 'public' and roles = '{authenticated}'::name[] and permissive = 'PERMISSIVE'),
  x as (
    select t, a.act, p.n, p.qual, p.chk from p
    cross join lateral unnest(case when p.cmd = 'ALL' then array['SELECT','INSERT','UPDATE','DELETE'] else array[p.cmd] end) a(act)),
  tabs as (select distinct t from x group by t, act having count(*) > 1)
  select x.*, (x.t in (select t from tabs)) as merge from x;

  create temp table _new on commit drop as
  select t, act,
         string_agg(distinct '(' || qual || ')', ' or ') u,
         string_agg(distinct '(' || chk || ')', ' or ') c
  from _pol where merge group by t, act;

  for r in select distinct t, n from _pol where merge loop
    execute format('drop policy %I on public.%I', r.n, r.t);
  end loop;

  for r in select * from _new loop
    execute format('create policy %I on public.%I for %s to authenticated%s%s', r.t || '_' || lower(r.act), r.t, r.act,
      case when r.act in ('SELECT','UPDATE','DELETE') then ' using (' || r.u || ')' else '' end,
      case when r.act in ('INSERT','UPDATE') then ' with check (' || r.c || ')' else '' end);
  end loop;
end $$;
