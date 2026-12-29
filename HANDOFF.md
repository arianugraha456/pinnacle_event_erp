# HANDOFF: Pinnacle Event ERP

This file is for continuing work in a normal Claude Code session (outside the Claude Project).
Last updated 2026-12-16.

## What it is
ERP for Pinnacle Event (event merchandise). Lanyards are made in-house. Wristbands and other items are
maklun: bought from suppliers and resold with a markup. There are three roles: Owner, Sales, Produksi.
Revenue is about Rp75 to 100 juta per month, with roughly 100 leads/SO/WO/invoices per month.

- **Live app:** https://pinnacle-erp.up.railway.app (renamed 28 Dec 2026 from erp-web-production-d07584ef.up.railway.app; Supabase Authentication → URL Configuration → Site URL must point here for Akses AI)
- **Repo:** arianugraha456/pinnacle_event_erp. The branch `claude/project-thread-64h63v` is the default branch. There is no `main` yet.

## Stack
- React 19, Vite, TypeScript, Tailwind v4 (`@utility` classes in `src/index.css`), react-router-dom v7, lucide-react.
- Supabase (Postgres, Auth, RLS). The frontend uses only the publishable key.
- Hosted on Railway and served by `serve -s dist` (`npm start`).

## Folder layout
```
src/
  lib/          supabase client, auth (role helpers), types, format (labels/enums), finance (RPC wrappers)
  components/   Layout (navy sidebar), ui (PageHeader, Modal, Badge, Stat…), ItemsEditor, DocHeader (print), Logo
  pages/        Dashboard, Leads, Contacts, Quotations, QuotationEdit, SalesOrders, SalesOrderDetail,
                Invoices, InvoiceDetail, WorkOrders, WorkOrderDetail, PurchaseOrders, PurchaseOrderDetail,
                Products, ProfitLoss, BalanceSheet, CashExpenses, Journal
server/         production server (index.js: static dist/, precompressed .br/.gz, cache headers)
supabase/
  migrations/   one baseline (20261217170000_baseline.sql) = the whole live schema + setup data; older step migrations are in git history
  seed/demo_seed.sql   demo data generator (Jul to Dec 2026)
```

## Supabase
- **Project:** "pinnacle-event-erp", ref `auvllqxfeycbzacvoiop`, region ap-southeast-1, URL https://auvllqxfeycbzacvoiop.supabase.co.
- **Keys:** `.env.local` (gitignored) holds `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. See `.env.example`. Never commit secrets.
- **Migrations** (applied, in order):
  1. `20261216_rls_roles_and_dp_gating.sql`: roles from `app_users`, RLS, DP gating for WO and project PO, payment recompute.
  2. `20261216120000_crm_sales_automation.sql`: quotation status/revision, `app_settings` (dp_percent 50, due days 7), auto numbering QT/SO/INV-DP/INV-PL as `PREFIX/YYYY/MM/0001`, totals from items, automatic DP invoice on SO insert, RPC `create_so_from_quotation`.
  3. `20261216140000_work_order_production.sql`: WO fields, `wo_stage_logs`, `stock_adjustments`, WO/PO numbering, material cost snapshot and stock deduction (no negative stock).
  4. `20261216160000_accounting_core.sql`:
     - chart of accounts seeded
     - `journal_entries` and `journal_lines` (owner only)
     - auto-posting triggers
     - RPCs `create_manual_journal`, `account_balances`, `monthly_profit`
  5. `20261216180000_business_flow_v2.sql`: the client's "ALUR BISNIS DETAIL" spec. See Business rules below.
  6. `20261216200000_fix_po_role_guard.sql`: fixes the PO role guard in `po_before`. It used `current_user = 'authenticated'`, which is never true inside a security definer trigger, so production could create a project PO or set `paid_at` directly. Now it checks `auth.uid() is not null`.
  7. `20261216210000_project_po_hpp.sql`: project PO cost becomes the HPP of its SO. It adds COA 1-1410, rewrites `po_after` and `deliver_sales_order`, and adds `maklun_cost`/`po_open` to `v_sales_order_hpp`.
  8. `20261216220000_production_capacity.sql`: `production_staff` table (daily capacity in pcs per day), `work_orders.staff_id`, and `app_settings.work_days_per_week` = 6.
  9. `20261216230000_maklun_direct_hpp.sql`: client rule. A maklun (project) PO is **not** part of the BOM or WO material and is not held as inventory. When it is received, its cost goes straight to the HPP of its SO (Dr 5-2000 / Cr 2-1100). The old 1-1410 journals were re-posted. 1-1410 stays in the COA but is unused.
  10. `20261216240000_company_profile.sql`: `company_profile` (single row). It holds the letterhead (name, address, phone, email, NPWP), the payment accounts printed on invoices, the terms for quotations, invoices and POs, and the signer. Everyone can read it; only the owner can edit it, on the **Pengaturan Dokumen** page (`/pengaturan`).
  11. `20261216250000_staff_product_capacity.sql`: capacity per product. Adds `products.daily_capacity` (team pcs per day), table `staff_product_capacity` (staff × product pcs per day), and `app_settings.capacity_per_staff` (0 = per product, the default; 1 = per person per product).
  12. `20261216260000_work_order_team.sql`: a WO can have **several people** (`work_order_staff`, PK work_order_id + staff_id; owner and production write, all roles read). The old `work_orders.staff_id` PICs were copied in; the column is kept but unused. Sets `capacity_per_staff` = 0.
  13. `20261216270000_stages_crm_audit_users.sql` (applied as two parts, `stages_crm_audit_users_part1`/`part2`):
      - **Stages** `workflow_stages` (kind lead|wo, key, label, hint, sort_order, color, sla_days, progress, is_system). `leads.stage` and `work_orders.stage` are now text with an FK to (kind, key) through the generated column `stage_kind`. System stages (lead new/won/lost, WO persiapan/selesai) cannot be deleted or have their key changed, because DB functions compare those literals. The old enums `lead_stage`/`wo_stage` still exist but are unused.
      - **Lead history** `lead_activities` + `leads.last_activity_at`, `stage_changed_at`, `next_follow_up`. Triggers log "Lead dibuat" and every stage change, and keep last-activity and next follow-up up to date. Settings `lead_idle_days` (3) and `allow_registration` (0).
      - **Audit log** `audit_log`, filled by `private.audit_row()` triggers on the main tables (diff of changed fields; system-maintained columns ignored; only manual journals). `public.log_event('login'|'logout')`. Owner sees everything, others only their own rows.
      - **Users** `app_users` gains email, phone, preferences (jsonb, holds appearance), last_seen_at. Guards: at least one active owner; no one changes their own role or deactivates themselves. RPCs `update_my_profile`, `admin_users` (owner), `registration_open` (anon), `decide_account_request`. Self sign-up goes to `account_requests` via a trigger on `auth.users` (refused when registration is closed; skipped for accounts made by the owner).
  14. `20261217090000_cash_cards_reconciliation.sql` (applied as `cash_cards_reconciliation_part1`/`part2`): **cash cards and reconciliation.**
      - New table `cash_transactions` holds one row per card. Direction `in` is numbered `KM/YYYY/MM/0001` and direction `out` is numbered `KK/...`, both by card date (`private.next_doc_number_at`). The owner writes; all roles read. View `v_cash_transactions` adds `allocated`, `remaining` and `allocation_count`.
      - Allocations:
        - `payments` is now an allocation of an in-card to an invoice. `cash_transaction_id` is NOT NULL, and bank and date come from the card.
        - New `purchase_payments` is an allocation of an out-card to a PO, and only to a **received** PO. It sets `purchase_orders.amount_paid`. `paid_at` is set only when the PO is fully paid.
      - New accounts:
        - **1-1500** Dana Keluar Belum Dialokasikan
        - **2-1300** Dana Masuk Belum Dialokasikan
      - Journals:
        - in-card: Dr Kas/Bank / Cr 2-1300
        - invoice allocation: Dr 2-1300 / Cr 4-1000, dated on the card date
        - out-card: Dr 1-1500 / Cr Kas/Bank
        - PO allocation: Dr 2-1100 / Cr 1-1500
      - Guards:
        - A card cannot be deleted while it is allocated.
        - A card cannot be shrunk below what is allocated.
        - A card's direction cannot change once it is allocated.
        - An allocation cannot exceed the card's remaining amount or the document's outstanding amount.
      - Changing a card's date, bank or number re-posts its allocations.
      - `receive_invoice_payment` and `pay_purchase_order` still exist for the demo seed only (not callable from the app since migration 20261228130000). Each one creates a card and an allocation.
      - Legacy data: the existing 153 payments and 58 paid POs were converted into cards. The trial balance is unchanged, and 1-1500 and 2-1300 are both 0.
  15. `20261217100000_bank_statement_account_lines.sql`: a statement line can also be matched to a **GL account** (`cash_account_lines`: cash_transaction_id, account_id, amount, note; owner writes, all read; audited). Journal source `cash_acct`: in-line Dr 2-1300 / Cr account, out-line Dr account / Cr 1-1500, dated on the line date. Refused: cash/bank accounts, 1-1200, 1-1500, 2-1300, and 4-1000 (sales go through invoices). `cash_allocated` and `v_cash_transactions` now count these too. Changing a line's description also re-posts its matches.
  16. `20261217110000_receivables_accrual.sql`: accounting becomes **accrual**. New account **2-1400 Uang Muka Pelanggan**. `private.post_invoice_gl` (trigger `gl_invoice`): DP invoice Dr 1-1300 Piutang / Cr 2-1400; Pelunasan invoice Dr 1-1300 / Cr 4-1000; dated at the invoice's created_at. `private.post_so_revenue` (trigger on sales_orders, source `so_revenue`): when an SO is delivered, Dr 2-1400 / Cr 4-1000 for the DP. Payment matching now credits 1-1300 (Dr 2-1300 / Cr 1-1300). A cancelled SO's unpaid invoices are unposted. All historic invoice and SO journals were rebuilt.
  17. `20261217120000_accounts_transfers_expenses_to_statement.sql`: `bank_accounts.statement_balance` / `statement_date`; account **1-1900 Dana dalam Perjalanan** (transfer clearing); `cash_transactions.transfer_id`. RPCs `transfer_between_accounts(p_from, p_to, p_date, p_amount, p_note)` (an out line and an in line, both matched to 1-1900) and `cancel_transfer(p_transfer)`, owner only. All 35 `expenses` were moved into out-lines matched to their expense account and deleted; `expenses` is now **read-only** (insert/update/delete revoked). `v_cash_transactions` was recreated to include `transfer_id`.
  18. `20261217130000_balance_checks_ledger.sql`: `account_ledger(p_account, p_from, p_to)` (opening-balance row, then each line with running balance on the account's normal side); `balance_checks()` (GL vs documents: 1-1300 vs unpaid invoices, 2-1400 vs DP of undelivered SOs, 2-1100 vs unpaid received POs, 1-1400 vs stock valuation, 2-1300/1-1500 vs unmatched lines, 1-1900 vs 0, each bank vs its statement balance, total debit vs credit); `pnl_checks(p_from, p_to)` (4-1000 vs invoices of SOs delivered in the period, 5-1000 vs WO material, 5-2000 vs project POs + stock issued, 6-xxxx vs lines matched to 6- accounts). Granted to authenticated only.
  19. `20261217140000_transfer_matching.sql`: transfers can be matched from Mutasi Bank. `match_transfer(p_line, p_bank, p_other)` pairs a statement line with the opposite unmatched line (same amount) on another own account, or creates that line (`transfer_auto = true`); both are matched to 1-1900 via `private.link_transfer`. 1-1900 is refused for ordinary account matches (only allowed inside these functions via the `app.transfer` setting). `cancel_transfer` now removes only auto-created lines and returns statement lines to unmatched.
- **Edge Function** `admin-users` (`supabase/functions/admin-users`, verify_jwt on): owner-only `create` (email, password ≥ 8, name, role, phone) and `reset_password`. It uses the service role key from the function's own environment; the key is never in the frontend or repo.
- Postgres functions live in schema `private`, run as security definer with search_path `''`. Public RPCs are security invoker.

## Roles (enforced in the database by RLS and triggers, not only in the UI)
| Action | Owner | Sales | Produksi |
|---|---|---|---|
| See all data | yes | yes | yes |
| Leads, quotations, SO, invoices | yes | yes | no |
| Record payments (reconcile), bank, expenses, journals | yes | no | no |
| Work Order and material usage | yes | no | yes |
| PO stok | yes | no | yes |
| PO proyek | yes | no | no |
| Pay supplier (PO) | yes | no | no |
| Production team (`production_staff`) | yes | no | yes |

Users who are not in `app_users` see nothing.

**Demo accounts** (dummy emails): owner@example.com, sales@example.com, produksi@example.com. aria has the passwords. They are not stored in the repo.

## Business rules (as implemented)
0. **Order flow (Enrico's correction, migration `20261227090000_enrico_flow`).** Lead → (quotation optional) → **Draft SO** → customer approves order & final design → SO confirmed (lead Won) → DP invoice + WO "Menunggu Izin Produksi" → Siap Produksi (DP verified, no DP, or owner-approved release request) → Produksi → QC & Packing (fail → back to Produksi) → Produk Jadi → final invoice → handover only when all invoices are paid (and partnership follow verified) → diambil / dikirim + received = Order Selesai → partnership content until "konten tayang & collab aktif".
1. **Leads.** A lead moves new → follow_up → negotiation → won/lost. Lost requires a reason. It records source, `customer_category`, priority, deadline (`event_date`), `qty_estimate`, `spec_notes` and the PIC (`sales_id`). A lead becomes Won when its SO is confirmed (`confirm_sales_order`); the form no longer offers Won manually.
2. **Quotations.**
   - Optional. Only a draft can be edited.
   - A sent quotation is changed through `revise_quotation`, which creates a new version numbered `-R1`, `-R2`, and so on. The old version is marked `revised`, so the history is kept.
   - Accepting a quotation calls `create_so_from_quotation`, which now creates a **Draft** SO (quotation accepted, the lead's other open quotations rejected, lead → negotiation).
3. **Sales Order.**
   - Created only as `draft` (`so_guard` rejects any other status on insert): `create_draft_order(p_contact, p_lead)` ("Buat Order" on Lead, Kontak and Sales Order list) or from a quotation.
   - `confirm_sales_order(p_so, p_channel, p_proof, p_note)` requires items with qty & price, deadline, `drive_link`, `design_version` and a proof; it stamps `approved_at/approval_*`, keeps `approval_snapshot` (items, total, DP, deadline, design), sets status confirmed, the lead Won, and creates a WO (stage persiapan) when the SO has manufactured items.
   - After confirmation, items (`so_items_guard`), discount, customer, design link and version are locked. `reopen_sales_order` (owner, reason) returns it to draft only with no payment, WO still at persiapan without material usage, and no active project PO; it deletes the WO and the unpaid invoices.
   - Status, approval, release, handover and partnership-verification columns can only change through these functions (`so_guard`, security invoker, active for `authenticated` at trigger depth 1). Cancel stays a direct update, refused once anything is paid or delivered.
   - DP (`dp_type`/`dp_value`, per quotation/SO) is locked once any payment or a final invoice exists. `sync_dp_invoice` creates the DP invoice only for confirmed SOs and deletes an unpaid one when the SO goes back to draft.
4. **Production permission.** `production_ready` (computed by `private.refresh_production_ready`) = confirmed AND `approved_at` AND (DP 0 OR DP invoice paid OR `release_status = 'approved'`).
   - `request_production_release(p_so, p_reason, p_commit_date)` (sales/owner) stores the reason, commitment date, requester/time and the verified paid amount and remaining balance; `decide_production_release(p_so, p_approve, p_note)` (owner only; reason required to reject) stamps `released_by/at` and `release_decision_note`.
   - `start_rule` and the `dp_partial` option are gone. Approval only opens production: the invoices stay billed and handover still needs full payment.
   - A WO can be created for any confirmed SO; it cannot leave persiapan, and materials cannot be used, until `production_ready` (`wo_stage_rules`, `wo_usage_gate`). The UI shows "Menunggu Izin Produksi · Menunggu DP / Menunggu Persetujuan Owner". Project POs still need `production_ready`; stock POs are never gated.
5. **Purchase Order.**
   - Status flow: draft → ordered → received, or cancelled.
   - **Stock PO** received: stock goes up, `unit_cost` is recalculated as a moving average, and the journal posts Dr Persediaan (1-1400) / Cr Utang Usaha (2-1100).
   - **Project PO** (maklun for one SO) received: general stock and the BOM are **not** touched. The journal posts Dr **HPP 5-2000** / Cr Utang Usaha right away, so the cost is the HPP of that sale.
   - Supplier payment: record a **Dana Keluar** card and reconcile it to the received PO (rule 19). An advance paid before receipt stays as an unallocated out-card (1-1500).
6. **Stock.** Every product except `manufactured` (lanyards, made to order) is tracked and cannot go negative. `is_stocked` means "regular stock, watch the reorder point". `reorder_point` is set per SKU. The Products page shows reorder, overstock and idle-for-90-days items and can create a stock PO for low items.
7. **Work Order.** Stages (all system): persiapan "Siap Produksi" → produksi → qc "QC & Packing" → selesai "Produk Jadi" (finishing was removed; its WOs moved to qc). `selesai` is reached only through `record_wo_qc(p_wo, qty_ok, spec_ok, packing_done, pass, note)`; a fail needs a note, increments `qc_fail_count`, moves the WO back to produksi and logs the note in `wo_stage_logs.note`. When every WO of an SO is selesai, the final invoice is issued (`wo_done_bill`). Material usage reduces stock and posts HPP bahan baku (5-1000).
8. **Final invoice and handover.**
   - Final invoice ("Tagih sisa pembayaran"): `issue_final_invoice(p_so)` (sales/owner, any time after confirmation) or automatically when all WOs are Produk Jadi; amount = total − already billed.
   - `handover_sales_order(p_so, p_method, p_courier, p_tracking, p_receiver, p_proof)` replaces `deliver_sales_order` (dropped from the API). It requires: confirmed, every WO selesai (and a WO if the SO has manufactured items), no draft/ordered project PO, invoices billed up to the total and all paid, and for partnership orders with `follow_required` a verified follow (`verify_partnership(p_so, 'follow')`). It issues stock items not covered by a project PO (`so_stock_issues`, product COGS/valuation accounts) and sets `delivered_at`.
   - `diambil` needs the receiver and sets `received_at` at once; `dikirim` needs courier + tracking number, then `confirm_so_receipt(p_so, p_receiver, p_proof)` sets `received_at` = Order Selesai.
   - Partnership: `is_partnership`, `partner_pic`, `follow_required`, `content_required`, `content_due`; after `received_at`, `verify_partnership(p_so, 'content', note, link)` = Partnership Selesai. Open content obligations are listed on the Dashboard.
   - Accounting: every customer invoice (DP and pelunasan) posts Dr Piutang 1-1300 / Cr Uang Muka Pelanggan 2-1400; at handover `post_so_revenue` moves the sum of all invoices from 2-1400 to the product income accounts. `balance_checks` row 2-1400 = invoices of SOs not yet handed over; `pnl_checks` revenue = invoices of SOs handed over in the period.

   There are only two payment terms: DP and Pelunasan.
9. **Accounting.**
   - **Accounts per product.** Each product has income, HPP (cogs), valuation (persediaan) and adjustment accounts. Empty columns fall back to `product_type_accounts` (Pengaturan → Akun Produk, owner only), resolved by `private.product_account(product, kind)`. Only the owner can set them; types are validated by `private.check_product_account`.
   - Postings use them: invoice/DP revenue is split per income account by line value (`private.split_lines`), stock PO receipts debit each product's valuation account, project PO receipts, material usage and SO stock issues debit the product's cogs account, adjustments use the adjustment account (a reason starting "Stok awal" goes to 3-1000).
   - Changing a valuation account (product override or type default) moves the current stock value with a `valuation_move` journal, so the balance check stays at 0. Past journals are not rewritten.
   - Monitoring RPCs: `inventory_valuation()`, `inventory_by_account()` (stock value vs ledger per account), `stock_card(product)`. UI: Produk & Stok → tab "Nilai persediaan & akun" and "Kartu stok". The account-level rules below describe the defaults.
   - **Accrual.** An invoice books Piutang 1-1300 when issued. A DP invoice is credited to Uang Muka Pelanggan 2-1400 (a liability) until the SO is delivered, then moved to Pendapatan 4-1000. A Pelunasan invoice (created at delivery) is credited straight to 4-1000. So revenue = the value of SOs delivered in the period.
   - Money in sits in 2-1300 until matched; matching to an invoice clears Piutang (Dr 2-1300 / Cr 1-1300).
   - **Cek saldo** on Neraca and Laba Rugi (`components/Ledger.tsx`, `balance_checks` / `pnl_checks`) compares each key account with its source documents and shows the difference. Clicking any account opens its **buku besar** (`account_ledger`) with running balance, source links and Excel.
   - P&L = revenue − HPP (5-xxxx) − expenses (6-xxxx).
   - The balance sheet comes from `account_balances`.
   - `v_sales_order_hpp` = material cost (WO) + maklun cost (project PO, not cancelled) + goods issued from stock. `po_open` = number of project POs not yet received.
10. **Production capacity** (`/kapasitas`, `src/lib/capacity.ts`).
    - Capacity is counted **per product**. There are two modes, chosen by the owner under **Pengaturan** on the page (`app_settings.capacity_per_staff`):
      - **Per produk (tim)**, the default: `products.daily_capacity` = pcs per day the whole active team makes of that product. If it is blank, the sum of the staff's standard `daily_capacity` is used.
      - **Per orang per produk**, prepared but **switched off** at the client's request (the option is hidden on the page; turn it on later by setting `capacity_per_staff` = 1 and restoring the radio in `Capacity.tsx`): `staff_product_capacity`, where blank = the person's standard capacity and 0 = the person does not make that product.
    - Work is measured in person-days, so both modes share one scale: the team has one person-day per active member per workday, and a job needs Σ remaining pcs ÷ pcs per person-day for each product.
    - A WO's team (`work_order_staff`) works on it together: it takes remaining pcs ÷ the team's combined pcs per day, and each member spends that many days on it. One person can be on several WOs. A WO with no team is estimated as done by the whole active team.
    - Sunday is off, and Saturday is also off when `work_days_per_week` ≤ 5. The owner can change this on the page.
    - Workload = remaining pcs of unfinished WOs (qty × (1 − stage progress %), set per WO stage in Pengaturan → Tahapan), plus DP-paid SOs that have no WO yet. It is spread evenly over the workdays from today to the target date (WO) or event date (SO).
    - Status: >100% Overload, >80% Hampir penuh, otherwise Aman. The page shows daily and weekly load, load per staff member, and a job queue with PIC assignment.
11. **Dashboard.** It shows KPIs, a finance panel (owner), a "Perlu tindakan" list, sales by month (lanyard vs maklun), project profitability (material + maklun, with margin flags), top customers, production and capacity status, a lead funnel, and invoices to collect.
12. **Search & Excel.** Every list page has a search box and a "Download Excel" button (`ListToolbar` and `matches` in `components/ui.tsx`, `lib/excel.ts`). The download uses the `write-excel-file` library, loaded only on click. Pages covered: Lead, Kontak, Quotation, SO, Invoice, WO, PO, Produk, Jurnal, Biaya. Laba Rugi and Neraca also export as statements. The file contains what is currently filtered, with real dates and numbers and a TOTAL row.
    - **Filters** (`components/filters.tsx`: `PeriodFilter`, `Pick`; `lib/period.ts`: `inPeriod`). They run client-side, and Excel exports what they show. "Reset filter" appears when any filter is on.
      - Period choices: Bulan ini, Bulan lalu, 3 bulan, Tahun ini, Pilih tanggal.
      - Quotation: period, validity. SO: status, and period on SO date or event date. Invoice: period, termin, due (overdue / ≤ 7 days).
      - PO: period, supplier, payment. WO: target period, team member (or no team), stage, late. Lead: entry date, source, priority, category, sales.
      - Produk: stock condition. Jurnal: period, source, account. Biaya: period, expense account, bank account.
13. **Printing.** All printed documents use one A4 template (`components/PrintDoc.tsx`): Penawaran, Invoice (with a LUNAS stamp when paid), Purchase Order, SPK Produksi (QC checkboxes and a stage checklist), Sales Order and Surat Jalan (from the SO page). While a template is on the page, `index.css` prints only that template. Laba Rugi and Neraca use the same letterhead (`DocHeader`).

14. **Configurable stages.** Pengaturan → Tahapan CRM & WO: rename, recolour, describe, reorder and add stages for the lead board and the WO board; set SLA days per lead stage and progress % per WO stage (used by Kapasitas for remaining work). A stage in use cannot be deleted. The frontend loads stages once at login (`lib/stages.ts`, `STAGES`/`WO_STAGES` in `lib/format.ts`).
15. **Lead aging & SLA** (`lib/leadSla.ts`). Each open lead shows its age, time in stage, last update and next follow-up. Status: Lewat SLA (time in stage > stage SLA), Mendekati SLA (≥ 70%), Tanpa update (> `lead_idle_days`), follow-up due/late. "Perlu tindakan" = over SLA, idle, or follow-up late. Lead page has summary cards that act as filters (`/leads?f=action`), SLA/age filters, and the Dashboard lists leads needing action. The lead modal has a **Riwayat & tindak lanjut** tab: add an update (type, note, next action + date); stage changes are logged automatically.
16. **Settings** (`/pengaturan/:tab`, `pages/settings/*`): Perusahaan & Dokumen, Umum & Bisnis (DP %, due days, lead idle days, workdays, open registration), Tahapan, Pengguna & Akses (approve sign-ups, create accounts, edit role/active, reset password), Riwayat Aktivitas (audit log with filters and Excel), Tampilan (light/dark/system theme, text size, table density; saved per user), Akun Saya (name, phone, password). The first four are owner-only.
17. **Excel column picker.** Every "Download Excel" opens a dialog to choose columns, title and TOTAL row; the choice is remembered per file in localStorage. Date filters now have a basis choice where it matters (e.g. Quotation created/valid, Invoice created/due, PO created/expected/received/paid, SO date/event/delivery, Lead entry/event/update/follow-up, WO target/start/finish/created) and more presets (today, this week, 7 days, 30 days, next month, quarter, last year).
18. **Master data template** `docs/Template_Master_Data_Pinnacle_ERP.xlsx`: for the client to fill (company & business settings, users, products, contacts, production team, bank/cash, COA with opening balances, stages). When it comes back, import it into the matching tables.

19. **Bank statement matching** (`/keuangan/mutasi`, menu "Mutasi Bank", owner only). It works like a bank-matching screen. `pages/CashCards.tsx`, `lib/cash.ts`, `lib/match.ts`, `lib/statement.ts`, `components/ReconcilePanel.tsx`.
    - Payments are **not** recorded on an invoice or PO. Every bank or cash movement is a statement line (`cash_transactions`, KM = in, KK = out). A line is created in one of two ways:
      - **Upload mutasi**: a CSV or XLSX from internet banking. It finds the header row and guesses the date, description and reference columns. Amounts can be split Debet/Kredit columns, one column plus a DB/CR column (also BCA's header-less one), or one signed column. A year-less date like "01/12" takes the right year. Rows already present (same bank, date, direction, amount, description) are skipped. There is a downloadable template.
      - **Baru**: one line entered by hand.
    - The page has:
      - bank tabs with balance (from GL) and the unmatched count
      - a "Saldo saat ini" bar and a pager (50 per page)
      - one row per line: date, contact + description, what it is matched to (green check, with undo), and the amount (out shown red)
      - Excel export
    - Clicking a row opens a panel:
      - details, with the contact editable in place
      - the matches already made
      - tabs **Invoice/PO**, to match to several documents with "Isi otomatis", and **Biaya/Pendapatan/akun lain**, to match to a GL account
    - **Suggestions** (`lib/match.ts`):
      - high: a document number appears in the description or reference
      - medium: the contact (set, or recognised from the description) has an exact-amount document, or documents that sum to the amount
      - low: the contact's oldest document, or the single document anywhere with the exact amount
    - "Cocokkan otomatis (n)" applies the high and medium suggestions. Low ones are shown only, with a per-row "Cocokkan" button.
    - Invoice and PO pages have a Pembayaran panel to pick an unmatched line (`?card=` and `?new=` deep links). The Dashboard lists unmatched lines.
    - Expenses are recorded here: an out line matched to a 6- account. The old expense form is gone.
    - **Transfers** between own accounts (setor/tarik tunai, pindah dana): tab "Transfer antar rekening" in the matching panel, plus a one-click suggestion when an opposite unmatched line of the same amount exists on another account within 3 days. "Batalkan transfer" in the panel.
    - **Cash flow** (`lib/cashflow.ts`, `components/CashFlow.tsx`): built from statement lines and what they are matched to, so the Dashboard and Rekening & Kas show the same numbers. Direct method: operasi (invoices in, POs out, expense/revenue accounts, other current items), investasi (non-current asset accounts 1-2xxx), pendanaan (equity 3-xxxx, liabilities other than 2-1100/2-1300/2-1400), belum diklasifikasikan (unmatched remainders). Transfers (1-1900) are excluded. Rekening & Kas shows the statement for the chosen period (plus Excel), KPIs, a 90-day projection (open invoices by due date, received unpaid POs now, ordered POs on expected date, average monthly expense of the last 3 full months), collection priorities, and a 12-month in/out/net chart with averages and runway. Dashboard (owner) shows this month's cash flow, a 30-day projection and a 6-month chart.
    - **Rekening & Kas** (`/keuangan/kas`, `pages/CashExpenses.tsx`): per-account book balance vs statement balance (enter the bank's statement balance and date), cash flow per account for a period (customer, other income, transfers, unmatched / supplier, expenses, other, transfers, unmatched), expenses per account, and transfers between accounts (with cancel). "Tambah rekening" can post an opening balance against 3-1000.
20. **Journal deletion** (`pages/Journal.tsx`, `REMOVE` map).
    - Deletable:
      - manual entries
      - statement-line entries, by deleting the line
      - matching entries (invoice, PO or account), by undoing the match
      - expenses, by deleting the expense
    - Locked by design, because they follow stock or HPP: PO receipt, WO material, SO stock issue, stock adjustment. Change their source document instead.
21. **Order tracking** (`/tracking`, `lib/flow.ts`, `components/DocFlow.tsx`). Each step shows the date and time it happened (lead won, quotation accepted/created, SO created, invoice paid = last payment match, WO started/finished, PO received, delivered).
    - One chain per deal: Lead → Quotation → SO → Invoice DP → Produksi (WO) → PO maklun → Pengiriman → Pelunasan → Selesai.
    - Each step links to its document and is flagged when late.
    - The page lists every SO plus open quotations, with filters on status, current step and period.
    - The same "Tracking pesanan" strip is on the Quotation, SO, Invoice, WO and project PO pages.
22. **Access matrix** (`components/AccessMatrix.tsx`, under Pengaturan → Pengguna & Akses). It is a per-area, per-role table of what each role can manage or view, plus the flow and account rules. It **documents** the rules that RLS and triggers enforce; it is not editable per user.

23. **Master SKU Pinnacle** (migrations `20261217150000_service_product_type`, `20261217151000_pinnacle_master_sku`): the 45 SKUs from the client's sheet "Master SKU" (LAN, TIC, MERCH, PACK, ADD). Name = "Produk · Deskripsi". Type: lanyard-strap items are Produksi sendiri (LAN001–004, LAN008–011, TIC008–011, MERCH004), ADD001–003 are the new type **Jasa** (`service`: sold on QT/SO/invoice, no stock, no WO, no PO; `move_stock` and delivery skip it), the rest Maklun. No prices in the sheet (prices are set per quotation).

24. **Slimmer app and schema** (migration `20261217160000_slim_schema`):
    - Dropped the empty legacy `expenses` table (and `private.gl_expense`), `work_orders.staff_id` (teams live in `work_order_staff`), `bank_accounts.current_balance` (never used; balances come from the GL), and 4 duplicate/unused indexes. Followed by `VACUUM FULL`: app tables went from 6,3 MB to 2,3 MB.
    - Frontend: every page is lazy-loaded (`src/App.tsx` route table), and `src/lib/supabase.ts` is a slim client built on `@supabase/auth-js` + `@supabase/postgrest-js` (same storage key, headers and token handling as `createClient`; `functions.invoke` is a small fetch wrapper for `admin-users`). `@supabase/supabase-js` is no longer a dependency. First download: 915 KB → 425 KB (gzip 250 → 129 KB).
    - Migrations squashed (17 Dec 2026): `supabase/migrations/20261217170000_baseline.sql` is the only migration. It was generated from the live catalog and holds the extensions, `private` schema, 15 enums, 75 functions, 34 tables, constraints, indexes, 2 views, 67 triggers (incl. the `auth.users` signup trigger), RLS + 91 policies, grants and comments, plus setup data (29 accounts, 10 stages, 7 settings, company profile, 3 cash/bank accounts, 45 master SKUs). Checked on an empty Postgres: every function body and grant, column, constraint, index, trigger, policy and view fingerprint equals the live project; running `supabase/seed/demo_seed.sql` on it gives exactly the live demo numbers with all balance/P&L checks at 0.
    - Do NOT run the baseline on the live project (it already has all of it). The live `supabase_migrations.schema_migrations` table still lists the old versions; that history was left as is. For a new project: run the baseline, create the owner in Auth and add the `app_users` row (signup is closed by default), then optionally the demo seed.
25. **Phone and tablet layout** (no flow changes; desktop ≥1024px looks as before):
    - Below 1024px the sidebar becomes a slide-in menu: a top bar with ☰, the logo and the current page name; tapping a menu item, the dark backdrop or Esc closes it (`src/components/Layout.tsx`).
    - `src/index.css` "phone & tablet" block: wide tables scroll sideways inside their card (cells don't wrap), `table-fixed` item tables keep a 46rem minimum, filter pills stay on one line, and below 1280px grid children may shrink (`min-width: 0`) so charts can't push the page wider than the screen.
    - Forms and summary boxes that had fixed columns now stack on phones (`grid-cols-1 sm:grid-cols-2`, `sm:col-span-*`); the Work Order board scrolls sideways column by column below 1024px; modals use less padding on phones.
    - `index.html` viewport has `maximum-scale=1` so iOS does not zoom when an input is tapped.
    - Checked with Playwright on iPhone 13, iPad portrait/landscape and 1440px desktop across 20 pages: no page overflows the screen.
26. **Read-only ChatGPT for the client** (`docs/gpt/`, migration `20261217180000_gpt_report`, edge function `gpt-report`):
    - `public.gpt_report(report, from, to)` returns JSON reports: ringkasan, penjualan, piutang, utang, produksi, lead, kas, laba_rugi, produk. It is STABLE (cannot write) and only `service_role` may execute it. No contact phone, e-mail or address is returned.
    - Edge function `gpt-report` is deployed with `verify_jwt = false` (redeploy it that way) and accepts only `GET` with header `X-API-Key` equal to the secret `GPT_REPORT_KEY` (min. 32 chars, constant-time compare). Without the secret every call gets 401.
    - Client setup (Custom GPT + Action schema + instructions) is in `docs/gpt/README.md`. Revoke by changing `GPT_REPORT_KEY`.
27. **REMOVED 28 Dec 2026 at the user's request** ("hapuskan aja dulu"): menu, page, Kirim WA / Kirim SO / Kirim Surat Jalan / Kirim slip buttons, guide section, server connector (`server/whatsapp.js`) and the `baileys` + `qrcode` packages are gone from the code. To bring it back, restore those files from git history (commit before the removal). The database objects were dropped too (migration `20261228150000_drop_whatsapp`, live 28 Dec 2026, user-approved: 1 logged-out number, 0 chats/messages, 3 rules, 10 templates deleted; `wa_*` settings and the `whatsapp` module row removed). Railway is live on commit 73f61f6 without the connector. What follows is the old description.
    27. **WhatsApp in the ERP** (menu WhatsApp for Owner + Sales; migrations `20261217190000_whatsapp`, `20261217200000_whatsapp_server`, `20261217220000_whatsapp_v2`; code `server/whatsapp.js`, `src/pages/whatsapp/`, `src/lib/wa.ts`, `src/components/SendWhatsApp.tsx`):
    - Linked-device WhatsApp (scan QR, like WhatsApp Web) through the open-source `baileys` library. This is NOT the official WhatsApp Business API: the user accepted that. Keep it to normal chatting (no bulk sending): follow-ups are prepared messages sent one click at a time on purpose.
    - The connector runs inside the ERP web server (`npm start` = `node server/index.js`: serves `dist/` as a single-page app and starts the connector). Nothing runs on a PC (the first PC version, `wa-connector/`, is in git history only).
    - **Several numbers** (v2): table `wa_accounts` (label, colour, status, QR, phone, command), max 3 (`wa_account_save`, Owner). Tab **Nomor**: Hubungkan (`command='connect'`, QR appears, scan with Perangkat tertaut), Putuskan (`logout`), Hapus (`remove`). After the scan the server reconnects by itself, also after a redeploy. v2 moved the old single session into an account named "WhatsApp Utama" with its chats and login (no re-scan).
    - **Logout or remove deletes that number's chats and messages** (user requirement: nothing left over). `wa_auth_save(p_clear)` does it; the page also hides chats of numbers that are not linked.
    - Server calls are signed with `WA_CONNECTOR_TOKEN` (server environment variable, secret). The database keeps only its sha256 in `private.wa_connector`; the connector RPCs (`wa_claim`, `wa_accounts_list`, `wa_heartbeat`, `wa_ingest`, `wa_outbox`, `wa_media_get`, `wa_mark_sent`, `wa_account_purge`, `wa_auth_load`, `wa_auth_save`) are executable by `anon` but refuse any call without that token. To rotate: new random token (64 hex) in the server variable + `insert into private.wa_connector (token_hash) values (encode(sha256(convert_to('<token>','UTF8')),'hex')) on conflict (id) do update set token_hash = excluded.token_hash`. Without the variable the site works and WhatsApp shows "tidak aktif".
    - The WhatsApp logins (device keys) are in `private.wa_auth`, keyed by account (not reachable through the API). Whoever has them can use the numbers: never export them.
    - One server holds all numbers (`wa_claim` lease, 45 s): during a redeploy the new server waits until the old one releases it on shutdown.
    - **Auto-replies** (tab Balasan otomatis, table `wa_rules`, Owner edits): `greeting` (new chat, or chat quiet longer than `wa_greeting_gap_hours`, default 12), `keyword` (any keyword in the message), `away` (outside `wa_work_start`–`wa_work_end`, Asia/Jakarta, work days from `work_days_per_week`). Each rule fires once per gap per chat; `{nama}` is filled. Only for new incoming messages under 5 minutes old (history sync never triggers replies). Runs in the database (`private.wa_auto_reply`, called from `wa_ingest`).
    - **Templates** (tab Template, table `wa_templates`): `followup` per lead stage, `document` per type (`so`, `invoice_dp`, `invoice_pelunasan`, `surat_jalan`), `quick` (⚡ button in the chat). Placeholders `{nama} {produk} {tanggal_acara} {nomor} {total} {sisa} {jatuh_tempo}`.
    - **Lead follow-up** (tab Follow-up lead): open leads with a contact phone whose `next_follow_up` is today or earlier, or quiet for `lead_idle_days`. Send = message from the stage template, logged as lead activity `whatsapp`, and the next follow-up date moves (default +3 days).
    - **Documents**: buttons "Kirim WA" on invoice (DP or pelunasan template), "Kirim SO" and "Kirim Surat Jalan" on the sales order (also `?wa=1`, `?wa=so|sj`, used by the chat info panel). The browser turns the print layout into a PDF (`printDocToPdf`, html-to-image + jsPDF, A4) and sends it with `wa_send_doc` (max ~4.5 MB); the file waits in `wa_media` and is deleted once sent.
    - Tables `wa_chats` (one per person per number; `phone` normalised to 62…; linked to `contacts` by phone), `wa_messages` (`auto` marks auto-replies, `media_name` documents). Owner/Sales read and send (`wa_send`, `wa_send_doc`, `wa_mark_read`); numbers, rules and templates are Owner only. Production has no access. Groups/status are skipped; incoming media show as `[Gambar]` etc.
    - The server reports every 5 s per number; the page polls and shows "tidak aktif" after 45 s without a report. Messages typed while not connected wait in the queue.
    - Cost: each linked number uses roughly 60–120 MB of server memory; 3 numbers fit in Railway Hobby ($5/month, usage included) in normal use.
28. **Super Admin and modules** (migration `20261217210000_superadmin_modules`; `src/lib/nav.ts`, `src/lib/modules.ts`, Pengaturan > Modul & Paket):
    - Super Admin = the ERP provider (aria): an active Owner with `app_users.is_superadmin = true`, so all Owner rights apply. Only a Super Admin can edit/deactivate/delete a Super Admin row or make someone Super Admin (trigger `private.app_users_guard`); the client's Owner does not see Super Admin rows in Pengguna (`admin_users()`), and `admin-users` refuses to reset a Super Admin's password for a non-Super Admin. The first Super Admin is set by hand in SQL: `update public.app_users set is_superadmin = true where email = '<email>'`.
    - Modules: every sidebar item except Dashboard (key = path without '/', e.g. `whatsapp`, `keuangan/jurnal`). `public.app_modules` (no row = on), changed only through `set_module(key, enabled)` (Super Admin). A switched-off module disappears from the menu of every client user (Owner included) and its pages (also detail pages / direct links) show "Menu ini belum aktif". The Super Admin still sees it, marked with a crossed eye. Data is never deleted.
    - Enforcement is in the app (menu + routes), not in table RLS: a client cannot open the page, but the data tables of a hidden module are still readable through the API by roles that already had access. Enough for package tiers; tighten per table if ever needed.
29. **HRIS / SDM** (migration `20261218090000_hris`; `src/lib/hr.ts`, `src/pages/sdm/`). Off by default for the client: the migration inserts `app_modules` rows `sdm`, `sdm/karyawan`, `sdm/absensi`, `sdm/cuti`, `sdm/lembur`, `sdm/kasbon`, `sdm/payroll`, `sdm/saya` with enabled = false. The Super Admin turns them on per package in Pengaturan > Modul & Paket.
    - Karyawan (`hr_employees`): personal data, PTKP, job, employment type (tetap/kontrak/harian/magang/freelance), wage and allowances, BPJS/PPh flags, bank. It can be linked to an ERP account (for self-service) and to a production staff member. The code EMP-0001 comes from `private.hr_next_code()`.
    - Absensi: the Owner records a day or views the monthly recap. Employees with an ERP account clock in/out in "Absen & Slip Saya" (`hr_clock`, with location if allowed). Lateness = after `hr_work_start` (WIB) + `hr_late_tolerance` minutes.
    - Cuti/izin and Lembur: a request goes to the Owner to decide (`hr_leave_decide`, `hr_overtime_decide`). Approved leave fills attendance with source 'leave'; withdrawing the approval removes those rows. The annual quota is `leave_quota` (default `hr_leave_quota`). Holidays are in `hr_holidays`.
    - Overtime pay (Kepmen 102/2004), with an hourly wage of 1/173 of the monthly wage:
        - workday: 1st hour 1.5×, then 2×;
        - holiday: hours 1–7 at 2×, hour 8 at 3×, then 4×.
    - Kasbon (`hr_loans`): repaid by payroll instalment or by cash (`hr_loan_repay`).
    - Payroll (`hr_payroll_generate`, per month):
        - Basic salary is prorated by the working days employed. For type harian, the wage is per day × days present.
        - Absence (alpha/tanpa upah) is deducted at `hr_absence_deduct` × the daily wage.
        - Meal/transport allowances are per day present.
        - BPJS uses the rates and caps in `app_settings` (bpjs_*).
        - PPh 21 uses TER (PP 58/2023) for January–November and the annual Pasal 17 calculation in December. The TER rates are in table `hr_ter_rates` and can be edited.
        - Bonus / other income / other deduction are entered manually per line and are kept when the run is recalculated.
    - **Verify the tax/BPJS rates with the client's accountant before real use.**
    - Posting (`hr_payroll_post`) makes one journal entry, source 'payroll':
        - Debit 6-1000 Beban Gaji and 6-1100 Beban BPJS Perusahaan.
        - Credit 2-1500 Utang Gaji (net pay), 2-1600 Utang BPJS, 2-1700 Utang PPh 21, 1-1600 Piutang Karyawan (kasbon instalments) and 4-9000 (other deductions).
        - Paying salaries, BPJS and tax is then matched in Mutasi Bank to 2-1500 / 2-1600 / 2-1700. A kasbon payout is matched to 1-1600.
        - A posted run is frozen. "Batalkan posting" is allowed only if no later period is posted.
    - Lokasi absen (migration `20261218100000_hr_geofence`, `src/pages/sdm/Locations.tsx`):
        - The Owner sets offices with a radius in Absensi > Lokasi absen.
        - While `hr_geofence` = 1 and an active location exists, `hr_clock` refuses a self clock in/out outside every radius, without a location, or with a GPS accuracy worse than `hr_gps_max_accuracy` (150 m).
        - Employees with `remote_allowed` (Karyawan > Pekerjaan) and the Owner's manual entries are not limited.
        - The distance is stored in `in_distance_m` / `out_distance_m`.
        - A faked GPS on the phone can still pass; no photos are taken (by choice, to save storage).
    - Employees see only their own data: attendance, requests, kasbon and posted payslips. A payslip can be printed or sent via WhatsApp.

30. **Backup Data** (migration `20261218110000_backup`; `src/pages/settings/BackupTab.tsx`, `src/lib/backup.ts`).
    - Pengaturan > Backup Data (Owner): downloads every table of the public schema as one JSON file `backup-erp-YYYY-MM-DD.json` (`{app, format: 1, created_at, counts, tables}`).
    - RPCs: `backup_tables()` (names and row counts), `backup_table(name, offset, limit ≤ 5000)` (one page as JSON, ordered by the first column) and `backup_mark()` (sets `app_settings.last_backup_at`, epoch seconds). Owner only; anon has no execute.
    - `hr_*` tables are included only for the Super Admin, so HRIS stays hidden from the client. The private schema (WhatsApp login, counters) and Storage files are never included.
    - The Dashboard shows the Owner a reminder when the last backup is older than 30 days or missing.
    - Restore is manual (by the developer, from the JSON). The free Supabase plan keeps no downloadable backups, so this monthly file is the safety net.

31. **Panduan (user guide)** (`/panduan`; `src/lib/guide.ts` content, `src/pages/Guide.tsx`).
    - One section per menu plus Mulai di sini, Alur kerja, Rutinitas, FAQ and Istilah. A section shows only when the reader's role is in `roles` and its `module` is on (the Super Admin sees all, marked "Nonaktif untuk client"). Blocks can be limited with `only` (roles) and `needs` (module key), e.g. WhatsApp hints.
    - `{dp} {dpDue} {pelDue} {idle} {workdays}` are filled from `app_settings`, `{leadStages} {woStages}` from the configured stages, so the guide follows Pengaturan.
    - Opened from the sidebar footer "Panduan" and the ? icon in the phone top bar; both jump to the section for the current page (`sectionForPath`). Search box, table of contents, "Cetak panduan".
    - **When a page or rule changes, update `guide.ts` in the same change.**
    - The "Kirim WA" / "Kirim SO" / "Kirim Surat Jalan" / "Kirim slip via WhatsApp" buttons are hidden while module `whatsapp` is off (`useModuleOn` in `lib/modules.ts`).

32. **Akses AI — read-only MCP for the Owner** (migration `20261218120000_mcp_readonly`; Edge Function `supabase/functions/erp-mcp`; `src/pages/OAuthConsent.tsx`, `src/pages/settings/AiAccessTab.tsx`).
    - MCP URL: `https://<project>.supabase.co/functions/v1/erp-mcp` (Streamable HTTP, stateless, JSON replies). Tools: `list_tables`, `query` (one SELECT, ≤ 500 rows), `report` (same data as `gpt_report`). No tool writes.
    - Login: Supabase Auth **OAuth 2.1 server**. The function answers `/.well-known/oauth-protected-resource` and returns 401 + `WWW-Authenticate: Bearer resource_metadata=…`, checks each token at `/auth/v1/user`, then calls the RPCs with the user's own token. Deploy with **verify_jwt = false**.
    - DB (`public.mcp_schema/mcp_query/mcp_report`, authenticated only): active Owner check → one `audit_log` row (action `mcp`, shown as "Dibaca AI") → `transaction_read_only = on`, so Postgres refuses every write. Free SQL runs in `private.mcp_run`, owned by role **`erp_mcp_reader`**: SELECT on all public tables except `hr_*`, `wa_*`; `app_users` only some columns and never the Super Admin row; no private/auth schema. A new table is NOT readable until granted (re-run the grant loop of that migration). Text guard also refuses `hr_ wa_ private. auth. vault. storage.` etc. A failed call rolls back its audit row.
    - ERP: `/oauth/consent` (outside the app shell; not logged in → /login → back via sessionStorage `after_login`); only an Owner can approve. Pengaturan → **Akses AI** (Owner): URL + copy, connect steps, allowed apps with **Cabut akses** (`auth.oauth.listGrants/revokeGrant`).
    - One-time dashboard setup (cannot be done by SQL/MCP): Authentication → **OAuth Server** → enable, Authorization path `/oauth/consent`, enable **Dynamic client registration** (Claude registers itself); Authentication → URL Configuration: Site URL = the ERP URL. If the ERP moves (Render), update Site URL.
    - Kill switch: `revoke execute on function public.mcp_query(text,int), public.mcp_schema(), public.mcp_report(text,date,date) from authenticated;` or delete the function.

## Railway
- Project "pinnacle-event-erp", service `erp-web` (id 428ac78a-91a8-41c0-a0b6-ee06aca7af90), env production. It deploys from branch `claude/project-thread-64h63v`.
- Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (used at build; a change needs a rebuild). `WA_CONNECTOR_TOKEN` is no longer read (WhatsApp removed, item 27) and can be deleted from Railway.
- **Note:** a push did not always auto-deploy. Reconnecting the service source to the same branch (Railway MCP `connect-service-source`), or a manual redeploy in the dashboard, triggers the build.

## Render (free plan, prepared — not live yet)
- `render.yaml` (Blueprint) and `.node-version` (22) describe the same program as on Railway: build `npm ci && npm run build`, start `npm start`, plan free, region singapore, branch `claude/project-thread-64h63v`, autoDeploy off (deploy only on the user's command).
- Variables to copy from Railway: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- The free service sleeps after 15 minutes without visitors and takes about a minute to wake when the ERP is opened.
- Plan: run Render next to Railway, check the new address, then stop Railway.

## Demo data
All data is dummy data, rebuilt on 16 Dec 2026 with the client's 45 master SKUs. `supabase/seed/demo_seed.sql` **wipes every transaction and contact** and **deletes every product that is not a client SKU** (pattern LAN/TIC/MERCH/PACK/ADD + 3 digits). It keeps users, settings, the chart of accounts and the three cash/bank accounts (Kas Tunai, BCA Operasional, Mandiri). Run it in one session; it is atomic (any error rolls everything back).

For Jul to Dec 2026 it runs the real business flow with the same functions and triggers as the app:

- lead (product interest and value follow the order) → quotation (30% revised) → SO → DP
- project PO per supplier for maklun SKUs → receive (HPP 5-2000) → pay
- WO only when the order has manufactured SKUs (LAN001-004, LAN008-011, TIC008-011, MERCH004)
- delivery (pelunasan invoice + DP moved to revenue) → pelunasan
- money as statement lines: opening capital matched to 3-1000, monthly expenses matched to 6-xxxx, monthly transfer BCA → Kas, two Mandiri → BCA transfers
- left open for the demo: two December incoming transfers whose description names an unpaid invoice, and a Rp15.000 bank fee, all unmatched in Mutasi Bank

Order mix: about 45% lanyard, 25% tiket gelang, 15% merch, 15% tiket offline, with Jasa Desain / Layout Fee / Express Production as service lines. Selling prices and maklun costs are **placeholders** in the seed's `seed_price` table; replace them when the client sends a price list. Suppliers: Percetakan Kartu Prima (ID card, casing), CV Cetak Tiket Nusantara (tiket), Studio Akrilik Kreasi (merch), Kemasan Prima Packaging (PACK).

Result on 16 Dec 2026: 129 leads, 144 QT, 67 SO (59 delivered), 35 WO, 38 project POs, 207 statement lines. `balance_checks()` and `pnl_checks()` all show diff 0; trial balance is 0. Revenue Jul-Dec Rp295,6 jt, HPP maklun Rp73,8 jt, expenses Rp102 jt.

**No raw-material SKUs yet**, so lanyard production has no material cost (5-1000 stays 0), there are no stock POs and stock is 0. Add raw materials (tali, kait, stopper, kertas sublim, …) to get real lanyard HPP.

**Browser test (Playwright, 16 Dec 2026, local build against the live Supabase):**
- All 14 pages open without errors for owner, sales and produksi. Finance menus appear for owner only.
- Buttons follow the role rules:
  - "Barang Diterima" on a project PO: owner only.
  - "Tandai Dipesan" on a stock PO: owner and produksi.
  - "Catat Pembayaran": owner only.
  - "Buat PO Proyek": owner only.
  - Moving a WO stage: owner and produksi.
- Real flow run on SO/2026/12/0008:
  1. produksi moved WO-0010 to selesai.
  2. owner received PO-0008, posted Dr 5-2000.
  3. sales clicked "Tandai Barang Terkirim", which created INV-PL/2026/12/0009. HPP = material Rp562.150 + maklun Rp1.100.000.

**E2E test (database, rolled back), 16 Dec 2026:** ran the full flow with impersonation of each role. All steps pass: the gates (WO/PO before DP, delivery before the project PO is received) and the role blocks (sales cannot pay or add staff; production cannot pay a PO or create a project PO). Final HPP = material + maklun, and the journals are balanced. After migration 9: receiving a maklun PO adds exactly the PO value to HPP, and delivery does not add it again.

## Open items

- Panduan has narrated tutorial videos (`public/tutorial/*.mp4`, section `video` plus per-module blocks). Made with `tools/tutorial/` (see its README): Indonesian voice Supertonic 3 (F4, local model, checked sentence by sentence with a speech recogniser). Regenerate after UI changes to the order flow. First version (robotic voice) live 28 Dec 2026; Supertonic version (re-recorded with the 224px sidebar and the WO tracker fix) live since 28 Dec 2026 (Railway 83c3961).

- Sidebar redesign (Paper.id style, Enrico's brief): Layout.tsx + UserMenu.tsx (profile moved to the top-right header), `.side-link` styles in index.css. Sidebar logo is set by the Owner in Pengaturan > Perusahaan (`company_profile.sidebar_logo`, a PNG data URL, black background removed in the browser); empty = built-in logo. Migration `20261228090000_sidebar_logo` are live since 28 Dec 2026 (Railway a69b5ed); checked with a mocked browser harness, not yet with a real login on the live site.
- Sidebar stage 2 (Enrico, 28 Dec 2026): width 224px (main offset lg:ml-[224px]), menu rows 48px with padding 12px 16px and a 2.4px transparent left border, icons 18px in a 24px box with a 1.5px stroke (lucide `absoluteStrokeWidth`). Measured in the browser: 224 / 48 / 48px centre to centre, 4px icon-to-text, no horizontal scroll. Live since 28 Dec 2026 (Railway 83c3961).
- WO fixes (28 Dec 2026): the Tracking pesanan card (`DocFlow`) now reloads whenever its page reloads the document (`version` prop), so a WO stage change, QC result or payment shows at once (before it stayed at the old stage until a page refresh). "Sekarang" in the tracker / Tracking page is the furthest step in progress (an unpaid DP no longer reads as the current step once the Owner let production start). Siap Produksi shows the WO creation date when there is no log row. The tracker scrolls to the step in progress on narrow screens. Live since 28 Dec 2026 (Railway 83c3961).
- Speed pass (28 Dec 2026): web server moved to Railway Singapore (`railway.json` multiRegionConfig asia-southeast1-eqsg3a; Supabase is ap-southeast-1) — it was in US East (iad), so every file crossed the Pacific. `npm run build` now also writes .br/.gz files (`tools/compress.mjs`, main JS 446 KB → 114 KB brotli) and `server/index.js` serves them, with a 1-year immutable cache for /assets, 1 day for videos/images, no-cache for index.html. Pages are prefetched in the background after login (`App.tsx` LOADERS); stages/modules load alongside the user profile. Guide text no longer in the main bundle (`lib/guidePaths.ts`; dev warning if it drifts from guide.ts). WhatsApp connector: heartbeat 10s, lease every 20s, outbox every 5s and only while a number is online (was 5s/15s/3s always: ~50k DB calls a day). Migration `20261228130000_speed_cleanup`: FK indexes on hot joins; old payment helpers no longer callable from the app. Tracking pesanan fits the card width on desktop (no scrollbar), doc numbers wrap only after a slash. Live since 28 Dec 2026 (Railway be871cd); the region is also set on the Railway service itself (config-as-code alone did not move it), now asia-southeast1-eqsg3a.
- Fewer round trips (28 Dec 2026): Sales Order, Invoice and Work Order detail load their document with order, customer and items in one request (PostgREST embeds) instead of 3-4 waves; the order tracker calls `public.deal_flow(p_so, p_quotation, p_lead)` (migration `20261228160000_deal_flow`, SECURITY INVOKER, one call instead of up to 5) and falls back to the old step-by-step loading if the function is missing (the tutorial emulator answers 404 for it on purpose). WO detail bug fixed: `app_users` must be embedded as `app_users!assigned_to` because work_orders has two links to app_users (assigned_to, qc_by); the plain embed answered 300 and the page stayed empty. The emulator now refuses ambiguous embeds the same way (work_orders/sales_orders -> app_users, products/product_type_accounts -> chart_of_accounts).
- RLS merged (migration `20261228140000_merge_policies`, live 28 Dec 2026): one permissive policy per table and action for `authenticated` (named `<table>_<action>`), built as the OR of the old ones. Checked before/after per role (owner, sales, production, no account): identical visible rows on every table and identical update/delete reach (rolled back). Performance advisor: 0 warnings; remaining INFO items are audit-column FKs (left unindexed on purpose, writes stay light) and indexes of modules not yet in use (HR, WA).

## Login: captcha, Ingat saya, show password (28 Dec 2026)
- `src/components/Captcha.tsx`: without `VITE_TURNSTILE_SITE_KEY` a small sum (browser-side only, stops simple bots). With the key set (Railway variable, then rebuild) it shows Cloudflare Turnstile and sends `captchaToken` to Supabase Auth; turn on Authentication → Attack Protection → CAPTCHA (Turnstile + secret key) in the Supabase dashboard so the server checks it. Set both together, or logins fail.
- Login form: 5 wrong passwords in a row → 30 s wait (client side; Supabase's own auth rate limits still apply).
- "Ingat saya di perangkat ini" (`src/lib/supabase.ts` storage adapter): ticked = session in localStorage (stays logged in, auto refresh); unticked = sessionStorage (ends when the tab closes). Choice kept in localStorage `erp-remember`.
- `src/components/PasswordInput.tsx` (eye toggle) on Login and Pengaturan → Akun Saya.

## Flexible access: roles per menu and per person (28 Dec 2026, committed, NOT deployed)
- DB: migration `20261228170000_flexible_access` (tested on live inside rolled-back transactions, not applied). Table `access_roles` (seeds Sales/Produksi = old behaviour), `app_users.access_role_id` + `perm_overrides`; RLS and RPC checks use `private.can_any(keys, level)` (0 none, 1 view, 2 change, 3 full). Owner always has everything.
- UI: keys and labels in `src/lib/access.ts`; `can(user, key, level)` in `src/lib/auth.tsx` (falls back to the old fixed roles while the migration is missing). New tab Pengaturan → Peran & Hak Akses (Owner), per-person "Hak khusus" in Pengaturan → Pengguna, `components/Owner.tsx` `Need` = page gate with read-only mode.
- Edge function `admin-users` also lets users with `pengguna` ≥ 2 manage non-Owner accounts.
- Deploy order: apply the migration, deploy `admin-users`, then push + Railway redeploy.
- Layout (tablet fix, same commit): record pages use two columns only from the `wide` breakpoint (85rem); item tables scroll inside their card on every screen; iOS date fields may shrink; Settings tabs are a wrapping bar below `wide`.

## CRM revision (29 Dec 2026, committed, NOT deployed)
Source: "INSTRUKSI REVISI ERP PINNACLE EVENT" (PDF from the client).
- DB: migration `20261229090000_crm_revision` (tested on a local Postgres with all migrations and an old-data copy; not applied to live). New tables `crm_master`, `crm_accounts`, `contact_persons`, `crm_outbound`, `tasks`; lead stages are now fixed (`new`=Prospect, `follow_up`=Inquiry, `negotiation`, `order_confirmation`, `won`, `lost`). SO and payment triggers move Opportunities and create Customer/Account; derived facts (customer_since, opp_type, retention) cannot be typed in by the app. No cron, no extra service: reminder state is derived from dates, metrics are one RPC (`crm_metrics`).
- UI: My Tasks, Opportunities, Outbound, Customers/Accounts, CRM metrics on the Dashboard (employees see their own), Pengaturan → CRM. Suppliers moved to Purchase Order → Supplier.
- Deploy order: apply the migration, then push + Railway redeploy. `admin-users` is unchanged by this.
- After deploy: contacts without a phone number need a WhatsApp contact before a Draft SO; Accounts with a completed order get a "Tentukan Retention" task.
- Not decided by the client (left open/configurable): daily outbound target, follow-up interval and maximum, revenue attribution/bonus, SO cancellation, detailed "Order Completed" rules, final Penjualan menu.
- Tutorial videos and `tools/tutorial/emu.cjs` still show the old CRM.

## Intake rules (29 Dec 2026, committed, NOT deployed)
Source: "Instruksi Implementasi ERP Pinnacle Event" (client's second revision).
- Migration `20261229120000_crm_intake`: every Draft SO and Quotation belongs to an Opportunity (database triggers, all entry points); archived or need-less Prospects are refused; one Draft per Opportunity and per request id; `create_quotation` RPC; hand-made Accounts blocked (RLS); the Opportunity's Account is carried to the contact and the confirm dialog; retention/frequency count only orders with a verified payment.
- UI: Opportunity picker in Buat Order and Quotation Baru, Produk → Impor SKU (master only, no stock), "+ Account" removed, "Calon Customer" label.
- Deploy order: apply the migration, then push + Railway redeploy (the old UI stops working for Buat Order in between).
- Open: the client wants go-live with empty operational data (only SKU and approved master data). Nothing has been deleted; needs explicit confirmation and a backup first. Lifetime Revenue definition is still undecided.
- "Tentukan Retention" link: could not reproduce the reported failure (dev and production build both open the Account).

## Tutorial videos removed (NOT deployed)
`public/tutorial/` and the video blocks in the guide are gone (dist 17 MB -> 2.6 MB). The recording tools stay in `tools/tutorial/`.
The user wants only the text guide (`src/lib/guide.ts`): update it with every revision from Enrico. Videos are remade only when asked, after everything else is settled.

## One-time data reset (NOT deployed)
Migration `20261229130000_data_reset.sql` + Pengaturan → Backup Data → "Hapus semua data" (Owner). Needs a backup from the last hour and typing HAPUS SEMUA; locks itself in `private.data_reset`; a Super Admin can reopen it.
Deletes all transactions, contacts (suppliers too), HR transactions and the audit log; keeps products (stock set to 0, unit_cost kept), users, roles, COA, bank accounts, staff, settings.
Note: an Owner backup does not include HR tables (only a Super Admin backup does).

## Numbering settings and printed documents (NOT deployed)
Migration `20261229140000_doc_numbering.sql`, Pengaturan → Penomoran. Printed documents restyled with on-screen preview; the PDF file name is number - organisation - person (via document.title).
Live company_profile has empty address, bank_info and signer_name: fill in Pengaturan → Perusahaan & Dokumen.
