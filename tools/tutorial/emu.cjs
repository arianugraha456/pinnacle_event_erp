// In-memory stand-in for the Supabase REST API, enough for the tutorial recordings.
// Business rules of the order flow are mirrored in JS so the screens move through the real states.
const now = () => new Date().toISOString()
let seq = 100
const uid = (p) => `${p}-${++seq}`

function seed() {
  const t = now()
  const users = [
    { id: 'u-owner', auth_user_id: 'a-owner', full_name: 'Budi Santoso', role: 'owner', is_active: true, email: 'owner@contoh.id', preferences: {}, created_at: t },
    { id: 'u-sales', auth_user_id: 'a-sales', full_name: 'Rina Sales', role: 'sales', is_active: true, email: 'sales@contoh.id', preferences: {}, created_at: t },
    { id: 'u-prod', auth_user_id: 'a-prod', full_name: 'Andi Produksi', role: 'production', is_active: true, email: 'produksi@contoh.id', preferences: {}, created_at: t },
  ]
  return {
    app_users: users,
    contacts: [
      { id: 'c1', name: 'Dewi Lestari', organization_name: 'SMA Harapan Bangsa', type: 'customer', phone: '0812 3456 7890', email: null, created_at: t, updated_at: t },
      { id: 'c2', name: 'Agus Pratama', organization_name: 'BEM Universitas Contoh', type: 'customer', phone: '0813 1111 2222', email: null, created_at: t, updated_at: t },
    ],
    products: [
      { id: 'p1', sku: 'LNY-SUB-2', name: 'Lanyard sublim 2cm', product_type: 'manufactured', uom: 'pcs', is_stocked: false, current_stock: 0, unit_cost: 0, reorder_point: 0, created_at: t },
      { id: 'p2', sku: 'IDC-PVC', name: 'ID card PVC', product_type: 'manufactured', uom: 'pcs', is_stocked: false, current_stock: 0, unit_cost: 0, reorder_point: 0, created_at: t },
    ],
    leads: [], quotations: [], sales_orders: [], sales_order_items: [], invoices: [], work_orders: [], wo_stage_logs: [],
    work_order_staff: [], payments: [], purchase_orders: [], lead_activities: [],
    company_profile: [{ id: true, name: 'Pinnacle Event', sidebar_logo: null }],
    app_settings: [{ key: 'dp_percent', value: 50 }, { key: 'dp_due_days', value: 7 }, { key: 'pelunasan_due_days', value: 7 }, { key: 'lead_idle_days', value: 3 }],
    workflow_stages: [],
  }
}

const singular = (t) => (t.endsWith('ies') ? t.slice(0, -3) + 'y' : t.endsWith('s') ? t.slice(0, -1) : t)
const USER_FK = ['sales_id', 'changed_by', 'created_by', 'user_id', 'recorded_by', 'assigned_to', 'approval_by', 'released_by']

function splitTop(s) {
  const out = []; let d = 0, cur = ''
  for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { out.push(cur.trim()); cur = '' } else cur += ch }
  if (cur.trim()) out.push(cur.trim()); return out
}
function parseSelect(s) {
  return splitTop(s || '*').filter((x) => x.includes('(')).map((x) => {
    const name = x.slice(0, x.indexOf('(')); const inner = x.slice(x.indexOf('(') + 1, x.lastIndexOf(')'))
    let alias = null, table = name, hint = null
    if (table.includes(':')) [alias, table] = table.split(':')
    if (table.includes('!')) [table, hint] = table.split('!')
    return { key: alias || table, table, hint, sub: parseSelect(inner) }
  })
}
// tables with several foreign keys to the same table: the real API answers 300 (ambiguous) unless the select names one
const AMBIGUOUS = { work_orders: ['app_users'], sales_orders: ['app_users'], products: ['chart_of_accounts'], product_type_accounts: ['chart_of_accounts'] }
function embed(db, parentTable, row, spec) {
  const out = { ...row }
  for (const e of spec) {
    if (!e.hint && AMBIGUOUS[parentTable]?.includes(e.table)) throw Object.assign(new Error(`ambiguous embed ${parentTable} -> ${e.table}: name the foreign key (${e.table}!column)`), { status: 300 })
    const rows = db[e.table] ?? []
    let fk = e.hint && e.hint in row ? e.hint : null
    if (!fk) { const c = singular(e.table) + '_id'; if (c in row) fk = c }
    if (!fk && e.table === 'production_staff' && 'staff_id' in row) fk = 'staff_id'
    if (!fk && e.table === 'app_users') fk = USER_FK.find((k) => k in row) ?? null
    if (fk) { const r = rows.find((x) => String(x.id) === String(row[fk])); out[e.key] = r ? embed(db, e.table, r, e.sub) : null }
    else { const back = singular(parentTable) + '_id'; out[e.key] = rows.filter((x) => String(x[back]) === String(row.id)).map((x) => embed(db, e.table, x, e.sub)) }
  }
  return out
}
function match(row, k, v) {
  const val = row[k]
  if (v.startsWith('eq.')) return String(val) === v.slice(3)
  if (v.startsWith('neq.')) return String(val) !== v.slice(4)
  if (v.startsWith('in.(')) return v.slice(4, -1).split(',').map((x) => x.replace(/^"|"$/g, '')).includes(String(val))
  if (v === 'is.null') return val == null
  if (v === 'not.is.null') return val != null
  if (v.startsWith('gte.')) return String(val ?? '') >= v.slice(4)
  if (v.startsWith('lte.')) return String(val ?? '') <= v.slice(4)
  if (v.startsWith('gt.')) return String(val ?? '') > v.slice(3)
  if (v.startsWith('lt.')) return String(val ?? '') < v.slice(3)
  return true
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or', 'and'])
function filterRows(rows, params) {
  return rows.filter((r) => [...params].every(([k, v]) => RESERVED.has(k) || !(k in r) || match(r, k, v)))
}

// ── business rules
function recalcSo(db, soId) {
  const so = db.sales_orders.find((s) => s.id === soId); if (!so) return
  const sub = db.sales_order_items.filter((i) => i.sales_order_id === soId).reduce((a, i) => a + Number(i.qty) * Number(i.unit_price), 0)
  so.total = Math.max(sub - Number(so.discount || 0), 0)
  for (const i of db.sales_order_items) i.line_total = Number(i.qty) * Number(i.unit_price)
}
const dpAmount = (so) => (so.dp_type === 'none' ? 0 : so.dp_type === 'amount' ? Number(so.dp_value || 0) : Math.round(so.total * Number(so.dp_value ?? 50) / 100))
function refreshReady(db, so) {
  const d = db.invoices.find((i) => i.sales_order_id === so.id && i.invoice_type === 'dp')
  so.production_ready = so.status === 'confirmed' && !!so.approved_at && (so.release_status === 'approved' || dpAmount(so) === 0 || d?.status === 'paid')
  so.dp_reconciled = d?.status === 'paid'
}
const number = (db, table, prefix, col) => `${prefix}/2026/12/${String(db[table].length + 12).padStart(4, '0')}`
function invoice(db, so, type, amount, days = 7) {
  const due = new Date(Date.now() + days * 864e5).toISOString().slice(0, 10)
  const inv = { id: uid('inv'), sales_order_id: so.id, invoice_number: `INV/${type === 'dp' ? 'DP' : 'PL'}/2026/12/${String(db.invoices.length + 21).padStart(4, '0')}`, invoice_type: type, amount, amount_paid: 0, status: 'unpaid', due_date: due, created_at: now(), updated_at: now() }
  db.invoices.push(inv); return inv
}
function logStage(db, wo, from, to, by, note = null) { db.wo_stage_logs.push({ id: uid('log'), work_order_id: wo.id, from_stage: from, to_stage: to, changed_by: by, changed_at: now(), note }) }

function rpc(db, name, a, me) {
  const so = a.p_so && db.sales_orders.find((s) => s.id === a.p_so)
  switch (name) {
    case 'create_draft_order': {
      const l = db.leads.find((x) => x.id === a.p_lead)
      const s = { id: uid('so'), so_number: number(db, 'sales_orders', 'SO'), status: 'draft', lead_id: a.p_lead ?? null, contact_id: a.p_contact ?? l?.contact_id, quotation_id: null,
        event_date: l?.event_date ?? null, drive_link: null, design_version: null, total: 0, discount: 0, dp_type: 'percent', dp_value: 50, dp_reconciled: false, production_ready: false,
        release_status: 'none', is_partnership: false, follow_required: true, content_required: true, sales_id: l?.sales_id ?? me.id,
        notes: [l?.product_interest, l?.qty_estimate ? `Perkiraan jumlah: ${l.qty_estimate}` : null, l?.spec_notes].filter(Boolean).join('\n') || null,
        approved_at: null, confirmed_at: null, delivered_at: null, received_at: null, created_at: now(), updated_at: now() }
      db.sales_orders.push(s); return s.id
    }
    case 'confirm_sales_order': {
      Object.assign(so, { status: 'confirmed', confirmed_at: now(), approved_at: now(), approval_by: me.id, approval_channel: a.p_channel, approval_proof: a.p_proof, approval_note: a.p_note })
      const l = db.leads.find((x) => x.id === so.lead_id); if (l) { l.stage = 'won'; l.updated_at = now() }
      if (dpAmount(so) > 0) invoice(db, so, 'dp', dpAmount(so))
      db.work_orders.push({ id: uid('wo'), sales_order_id: so.id, wo_number: number(db, 'work_orders', 'WO'), stage: 'persiapan', drive_link: so.drive_link, target_date: so.event_date,
        started_at: null, finished_at: null, notes: null, qc_fail_count: 0, qc_passed_at: null, created_at: now(), updated_at: now() })
      refreshReady(db, so); return null
    }
    case 'request_production_release': {
      const paid = db.invoices.filter((i) => i.sales_order_id === so.id).reduce((x, i) => x + i.amount_paid, 0)
      Object.assign(so, { release_status: 'requested', release_note: a.p_reason, release_commit_date: a.p_commit_date, release_requested_by: me.id, release_requested_at: now(), release_paid: paid, release_remaining: so.total - paid })
      return null
    }
    case 'decide_production_release':
      Object.assign(so, { release_status: a.p_approve ? 'approved' : 'rejected', released_by: me.id, released_at: now(), release_decision_note: a.p_note })
      refreshReady(db, so); return null
    case 'record_wo_qc': {
      const w = db.work_orders.find((x) => x.id === a.p_wo)
      if (a.p_pass) {
        Object.assign(w, { qc_qty_ok: true, qc_spec_ok: true, qc_packing_done: true, qc_by: me.id, qc_note: a.p_note, qc_passed_at: now(), stage: 'selesai', finished_at: now() })
        logStage(db, w, 'qc', 'selesai', me.id, 'QC lolos')
        const s = db.sales_orders.find((x) => x.id === w.sales_order_id)
        const billed = db.invoices.filter((i) => i.sales_order_id === s.id).reduce((x, i) => x + i.amount, 0)
        if (s.total - billed > 0) invoice(db, s, 'pelunasan', s.total - billed)
      } else { Object.assign(w, { stage: 'produksi', qc_note: a.p_note, qc_fail_count: (w.qc_fail_count || 0) + 1 }); logStage(db, w, 'qc', 'produksi', me.id, 'QC tidak lolos: ' + a.p_note) }
      return null
    }
    case 'issue_final_invoice': {
      const billed = db.invoices.filter((i) => i.sales_order_id === so.id).reduce((x, i) => x + i.amount, 0)
      return invoice(db, so, 'pelunasan', so.total - billed).id
    }
    case 'handover_sales_order':
      Object.assign(so, { delivered_at: now(), delivered_by: me.id, handover_method: a.p_method, courier: a.p_courier, tracking_no: a.p_tracking,
        receiver_name: a.p_method === 'diambil' ? a.p_receiver : null, receipt_proof: a.p_method === 'diambil' ? a.p_proof : null, received_at: a.p_method === 'diambil' ? now() : null })
      return null
    case 'confirm_so_receipt': Object.assign(so, { received_at: now(), receiver_name: a.p_receiver, receipt_proof: a.p_proof }); return null
    default: return null
  }
}

function afterWrite(db, table, rows, me, before) {
  if (table === 'sales_order_items') for (const r of rows) recalcSo(db, r.sales_order_id)
  if (table === 'sales_orders') for (const r of rows) { recalcSo(db, r.id); const d = db.invoices.find((i) => i.sales_order_id === r.id && i.invoice_type === 'dp' && i.amount_paid === 0); if (d && r.status === 'confirmed') d.amount = dpAmount(r); refreshReady(db, r) }
  if (table === 'work_orders') for (const r of rows) {
    const old = before?.get(r.id)
    if (old && old !== r.stage) { logStage(db, r, old, r.stage, me.id); if (r.stage === 'produksi' && !r.started_at) r.started_at = now() }
  }
}

function attach(page, db, getMe) {
  return page.route(/supabase\.co\//, (route) => handle(route).catch((e) => {
    if (!e.status) throw e
    console.error('[emu]', e.message)
    return route.fulfill({ status: e.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ code: 'PGRST201', message: e.message }) })
  }))
  async function handle(route) {
    const req = route.request(); const u = new URL(req.url()); const path = u.pathname; const method = req.method()
    const accept = req.headers()['accept'] || ''; const prefer = req.headers()['prefer'] || ''
    const single = accept.includes('vnd.pgrst.object')
    const me = getMe()
    const reply = (json, status = 200, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', ...headers }, body: JSON.stringify(json) })
    if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    if (path.startsWith('/auth/')) return reply({})
    if (path.startsWith('/storage/') || path.startsWith('/functions/') || path.startsWith('/realtime/')) return reply({})
    if (path.startsWith('/rest/v1/rpc/')) {
      const name = path.split('/').pop(); let args = {}
      try { args = JSON.parse(req.postData() || '{}') } catch {}
      // not emulated: the app falls back to loading the deal step by step
      if (name === 'deal_flow') return reply({ code: 'PGRST202', message: 'deal_flow is not emulated' }, 404)
      return reply(rpc(db, name, args, me))
    }
    const table = path.split('/').pop(); if (!db[table]) db[table] = []
    const params = u.searchParams; const spec = parseSelect(params.get('select'))
    let body = null; try { body = req.postData() ? JSON.parse(req.postData()) : null } catch {}
    let out
    if (method === 'GET' || method === 'HEAD') {
      out = filterRows(db[table], params)
      const order = params.get('order')
      if (order) {
        const [col, dir] = order.split(',')[0].split('.')
        out = [...out].sort((a, b) => (String(a[col] ?? '') < String(b[col] ?? '') ? -1 : String(a[col] ?? '') > String(b[col] ?? '') ? 1 : 0) * (dir === 'desc' ? -1 : 1))
      }
      if (params.get('limit')) out = out.slice(0, Number(params.get('limit')))
      const range = { 'content-range': `0-${Math.max(out.length - 1, 0)}/${out.length}` }
      if (method === 'HEAD') return route.fulfill({ status: 200, headers: { ...range, 'access-control-allow-origin': '*' } })
      out = out.map((r) => embed(db, table, r, spec))
      return reply(single ? out[0] ?? null : out, 200, range)
    }
    if (method === 'POST') {
      const list = (Array.isArray(body) ? body : [body]).map((r) => {
        const row = { id: uid(singular(table)), created_at: now(), updated_at: now(), ...r }
        if (table === 'leads') Object.assign(row, { stage: row.stage || 'new', stage_changed_at: now(), last_activity_at: now(), ...r })
        if (table === 'sales_order_items') row.line_total = Number(row.qty) * Number(row.unit_price)
        return row
      })
      db[table].push(...list); afterWrite(db, table, list, me)
      const res = list.map((r) => embed(db, table, r, spec))
      return reply(single ? res[0] : res, 201)
    }
    if (method === 'PATCH') {
      const rows = filterRows(db[table], params)
      const before = new Map(rows.map((r) => [r.id, r.stage]))
      for (const r of rows) Object.assign(r, body, { updated_at: now() })
      afterWrite(db, table, rows, me, before)
      const res = rows.map((r) => embed(db, table, r, spec))
      return reply(single ? res[0] ?? null : res)
    }
    if (method === 'DELETE') {
      const rows = filterRows(db[table], params); db[table] = db[table].filter((r) => !rows.includes(r))
      if (table === 'sales_order_items') for (const r of rows) recalcSo(db, r.sales_order_id)
      return reply(single ? rows[0] ?? null : rows)
    }
    return reply([])
  }
}

module.exports = { seed, attach, refreshReady }
