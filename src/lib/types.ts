export type Role = 'owner' | 'sales' | 'production'
export type LeadStage = string
export type LeadSource = 'instagram' | 'referral' | 'website' | 'whatsapp' | 'other'
export type Priority = 'low' | 'medium' | 'high'
export type QuotationStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'revised'
export type InvoiceStatus = 'unpaid' | 'partial' | 'paid'

export interface AppUser {
  id: string; auth_user_id: string; full_name: string; role: Role; is_active: boolean
  email?: string | null; phone?: string | null; preferences?: Record<string, unknown>; last_seen_at?: string | null
  is_superadmin?: boolean
  access_role_id?: string | null; perm_overrides?: Record<string, number>
  /** effective rights (role + personal overrides), filled in by AuthProvider; empty for the Owner (who has all) */
  perms?: Record<string, number>; role_name?: string
}
export interface Contact {
  id: string; name: string; type: 'customer' | 'supplier' | 'both'; organization_name: string | null
  phone: string | null; email: string | null; address: string | null; notes: string | null; created_at: string
  account_id?: string | null; customer_since?: string | null; planned_account?: string | null
}
export interface Product {
  id: string; sku: string; name: string; product_type: 'manufactured' | 'maklun' | 'service' | 'raw_material'
  uom: string; is_stocked: boolean; current_stock: number; unit_cost: number; reorder_point: number
  income_account_id?: string | null; cogs_account_id?: string | null; valuation_account_id?: string | null; adjustment_account_id?: string | null
}
export type DpType = 'percent' | 'amount' | 'none'
export type ReleaseStatus = 'none' | 'requested' | 'approved' | 'rejected'
export type ApprovalChannel = 'whatsapp' | 'email' | 'tanda_tangan' | 'lainnya'
export interface Lead {
  id: string; contact_id: string | null; sales_id: string | null; source: LeadSource; priority: Priority
  stage: LeadStage; event_date: string | null; product_interest: string | null; estimated_value: number | null
  lost_reason: string | null; notes: string | null; created_at: string; updated_at: string
  customer_category: string | null
  last_activity_at: string; stage_changed_at: string; next_follow_up: string | null
  contacts?: Pick<Contact, 'name' | 'organization_name' | 'phone'> | null
  app_users?: Pick<AppUser, 'full_name'> | null
  qty_estimate?: number | null; spec_notes?: string | null
  origin: 'inbound' | 'outbound'; opp_type: 'new' | 'existing' | null; channel_id: string | null; method_id: string | null
  account_id: string | null; was_prospect: boolean; opportunity_at: string | null; archived_at: string | null
}
export interface Item {
  id?: string; product_id: string | null; description: string; qty: number; unit_price: number; line_total?: number
}
export interface Quotation {
  id: string; lead_id: string | null; contact_id: string; quotation_number: string; valid_until: string | null
  subtotal: number; discount: number; total: number; notes: string | null; status: QuotationStatus
  revision: number; parent_id: string | null; created_at: string; updated_at: string
  dp_type?: DpType; dp_value?: number | null
  contacts?: Pick<Contact, 'name' | 'organization_name'> | null
}
export interface SalesOrder {
  id: string; quotation_id: string | null; lead_id: string | null; contact_id: string; so_number: string
  status: 'draft' | 'confirmed' | 'cancelled'; event_date: string | null; drive_link: string | null
  total: number; discount: number; dp_reconciled: boolean; created_at: string; delivered_at: string | null
  dp_type: DpType; dp_value: number | null; production_ready: boolean
  sales_id: string | null; notes: string | null; design_version: string | null; confirmed_at: string | null
  approved_at: string | null; approval_channel: ApprovalChannel | null; approval_proof: string | null; approval_note: string | null
  approval_by: string | null; approval_snapshot: Record<string, unknown> | null
  release_status: ReleaseStatus; release_note: string | null; release_commit_date: string | null
  release_requested_by: string | null; release_requested_at: string | null; release_paid: number | null; release_remaining: number | null
  released_by: string | null; released_at: string | null; release_decision_note: string | null
  handover_method: 'diambil' | 'dikirim' | null; courier: string | null; tracking_no: string | null
  received_at: string | null; receiver_name: string | null; receipt_proof: string | null
  is_partnership: boolean; partner_pic: string | null; follow_required: boolean; follow_verified_at: string | null; follow_note: string | null
  content_required: boolean; content_due: string | null; content_link: string | null; content_done_at: string | null; content_note: string | null
  contacts?: Pick<Contact, 'name' | 'organization_name'> | null
}
export interface Invoice {
  id: string; sales_order_id: string; invoice_number: string; invoice_type: 'dp' | 'pelunasan'
  amount: number; amount_paid: number; status: InvoiceStatus; due_date: string | null; created_at: string
  sales_orders?: (Pick<SalesOrder, 'so_number' | 'contact_id'> & { contacts?: Pick<Contact, 'name' | 'organization_name'> | null }) | null
}

export type WoStage = string
export interface WorkOrder {
  id: string; sales_order_id: string; wo_number: string; stage: WoStage; drive_link: string | null
  started_at: string | null; finished_at: string | null; created_at: string; updated_at: string
  target_date: string | null; assigned_to: string | null; notes: string | null
  qc_qty_ok?: boolean; qc_spec_ok?: boolean; qc_packing_done?: boolean; qc_passed_at?: string | null; qc_note?: string | null; qc_fail_count?: number
  work_order_staff?: { staff_id: string; production_staff?: { name: string } | null }[]
  sales_orders?: (Pick<SalesOrder, 'so_number' | 'event_date' | 'total'> & Partial<Pick<SalesOrder, 'production_ready' | 'release_status' | 'status'>> & { contacts?: Pick<Contact, 'name' | 'organization_name'> | null }) | null
  app_users?: Pick<AppUser, 'full_name'> | null
}
export interface MaterialUsage {
  id: string; work_order_id: string; product_id: string; qty_used: number; unit_cost: number; line_cost: number; recorded_at: string
  products?: Pick<Product, 'name' | 'sku' | 'uom'> | null
}

export type PoStatus = 'draft' | 'ordered' | 'received' | 'cancelled'
export interface PurchaseOrder {
  id: string; po_number: string; kind: 'stock' | 'project'; sales_order_id: string | null; supplier_id: string
  status: PoStatus; total: number; notes: string | null; expected_date: string | null; ordered_at: string | null
  received_at: string | null; cancelled_at: string | null; paid_at: string | null; paid_bank_account_id: string | null
  amount_paid?: number; created_at: string
  contacts?: Pick<Contact, 'name' | 'organization_name' | 'phone' | 'email' | 'address'> | null
  sales_orders?: Pick<SalesOrder, 'so_number'> | null
}
export interface PoItem { id?: string; product_id: string; qty: number; unit_cost: number; line_total?: number; received?: boolean }

export interface CashCard {
  id: string; trx_number: string; direction: 'in' | 'out'; bank_account_id: string; contact_id: string | null
  trx_date: string; amount: number; reference: string | null; description: string | null; created_at: string
  allocated: number; remaining: number; allocation_count: number; transfer_id?: string | null
}
export interface Allocation {
  id: string; kind: 'invoice' | 'po' | 'account'; cash_transaction_id: string; doc_id: string; amount: number; created_at: string
  doc_number?: string; trx_number?: string; trx_date?: string; bank_account_id?: string; note?: string | null
}
