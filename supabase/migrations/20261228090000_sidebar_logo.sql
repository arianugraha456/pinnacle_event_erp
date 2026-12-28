-- Logo shown at the top of the sidebar, uploaded by the Owner in Pengaturan > Perusahaan
-- (small PNG/SVG stored as a data URL; empty = the built-in Pinnacle Event logo)
alter table public.company_profile
  add column sidebar_logo text
  check (sidebar_logo is null or (sidebar_logo like 'data:image/%' and length(sidebar_logo) <= 400000));
comment on column public.company_profile.sidebar_logo is 'Logo sidebar (data URL PNG/SVG); kosong = logo bawaan';
