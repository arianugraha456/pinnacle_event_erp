import { supabase } from './supabase'

export interface Employee {
  id: string; code: string; full_name: string; nik: string | null; npwp: string | null; gender: 'L' | 'P' | null
  birth_place: string | null; birth_date: string | null; ptkp: string; address: string | null; phone: string | null; email: string | null
  emergency_contact: string | null; position: string | null; department: string | null; employment_type: string
  join_date: string; contract_end: string | null; end_date: string | null; is_active: boolean
  app_user_id: string | null; staff_id: string | null; remote_allowed: boolean
  basic_salary: number; fixed_allowance: number; meal_allowance: number; transport_allowance: number
  bpjs_kes: boolean; bpjs_tk: boolean; pph21: boolean; leave_quota: number | null
  bank_name: string | null; bank_account: string | null; bank_holder: string | null; notes: string | null
}
export interface Attendance {
  id: string; employee_id: string; date: string; status: string; check_in: string | null; check_out: string | null
  late_minutes: number; in_lat: number | null; in_lng: number | null; out_lat?: number | null; out_lng?: number | null
  in_distance_m?: number | null; out_distance_m?: number | null; note: string | null; source: string
}
export interface HrLocation { id: string; name: string; lat: number; lng: number; radius_m: number; is_active: boolean }

// "-6.2, 106.8", or a Google Maps link (…/@-6.2,106.8,17z, ?q=-6.2,106.8, !3d-6.2!4d106.8)
export function parseLatLng(text: string): { lat: number; lng: number } | null {
  const t = decodeURIComponent(text.trim())
  const m = t.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ?? t.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/)
    ?? t.match(/[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ?? t.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/)
  if (!m) return null
  const lat = Number(m[1]), lng = Number(m[2])
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null
}
export const meter = (m: number | null | undefined) => m == null ? '' : m >= 1000 ? `${(m / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} km` : `${m} m`
export interface LeaveRequest {
  id: string; employee_id: string; kind: string; date_from: string; date_to: string; days: number; reason: string | null
  status: string; decision_note: string | null; created_at: string
}
export interface Overtime { id: string; employee_id: string; date: string; hours: number; holiday: boolean; reason: string | null; status: string; created_at: string }
export interface Loan { id: string; employee_id: string; loan_date: string; amount: number; installment: number; note: string | null }
export interface LoanPayment { id: string; loan_id: string; run_id: string | null; amount: number; paid_on: string; note: string | null }
export interface PayrollRun { id: string; period: string; status: 'draft' | 'posted'; pay_date: string | null; note: string | null; posted_at: string | null }
export interface PayrollLine {
  id: string; run_id: string; employee_id: string; full_name: string; code: string; position: string | null; department: string | null
  ptkp: string; employment_type: string; work_days: number; employed_days: number; present_days: number; paid_leave_days: number
  absent_days: number; late_minutes: number; overtime_hours: number; basic: number; fixed_allowance: number; daily_allowance: number
  overtime_pay: number; bonus: number; other_income: number; absence_deduction: number; bpjs_kes_emp: number; jht_emp: number
  jp_emp: number; bpjs_kes_co: number; jht_co: number; jp_co: number; jkk_co: number; jkm_co: number; gross: number
  ter_rate: number; pph21: number; loan_deduction: number; other_deduction: number; net: number; note: string | null
}

export const PTKP = ['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3']
export const EMPLOYMENT: Record<string, string> = { tetap: 'Tetap', kontrak: 'Kontrak', harian: 'Harian', magang: 'Magang', freelance: 'Freelance' }

export const ATT_STATUS: Record<string, { label: string; short: string; cls: string }> = {
  hadir: { label: 'Hadir', short: 'H', cls: 'bg-emerald-100 text-emerald-800' },
  dinas: { label: 'Dinas luar', short: 'D', cls: 'bg-sky-100 text-sky-800' },
  izin: { label: 'Izin', short: 'I', cls: 'bg-amber-100 text-amber-800' },
  sakit: { label: 'Sakit', short: 'S', cls: 'bg-orange-100 text-orange-800' },
  cuti: { label: 'Cuti', short: 'C', cls: 'bg-brand-20 text-brand' },
  tanpa_upah: { label: 'Izin tanpa upah', short: 'TU', cls: 'bg-slate-200 text-slate-700' },
  alpha: { label: 'Alpha', short: 'A', cls: 'bg-rose-100 text-rose-800' },
  libur: { label: 'Libur', short: 'L', cls: 'bg-slate-100 text-slate-500' },
}
export const LEAVE_KIND: Record<string, string> = { tahunan: 'Cuti tahunan', sakit: 'Sakit', izin: 'Izin', khusus: 'Cuti khusus', tanpa_upah: 'Izin tanpa upah' }
export const REQ_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Menunggu', cls: 'bg-amber-100 text-amber-800' },
  approved: { label: 'Disetujui', cls: 'bg-emerald-100 text-emerald-800' },
  rejected: { label: 'Ditolak', cls: 'bg-rose-100 text-rose-800' },
  cancelled: { label: 'Dibatalkan', cls: 'bg-slate-100 text-slate-500' },
}

export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const monthStart = (d = today()) => d.slice(0, 7) + '-01'
export const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${m.slice(0, 7)}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}` }
export const addMonths = (m: string, n: number) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
export const monthLabel = (m: string) => new Date(m + 'T00:00:00').toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
export const jam = (ts: string | null) => (ts ? new Date(ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }) : '–')
export const daysOf = (m: string) => {
  const out: string[] = []
  const end = monthEnd(m)
  for (let d = new Date(m + 'T00:00:00'); ; d.setDate(d.getDate() + 1)) {
    const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    out.push(s)
    if (s === end) return out
  }
}

export const loadEmployees = async (all = false) => {
  let q = supabase.from('hr_employees').select('*').order('code')
  if (!all) q = q.eq('is_active', true)
  return ((await q).data as Employee[] | null) ?? []
}

/** Read hr_* settings (numeric) as a map. */
export async function loadHrSettings() {
  const { data } = await supabase.from('app_settings').select('key, value')
    .or('key.like.hr_%,key.like.bpjs_%,key.eq.work_days_per_week')
  return Object.fromEntries(((data ?? []) as { key: string; value: number }[]).map((r) => [r.key, Number(r.value)])) as Record<string, number>
}

export const HR_SETTINGS: { key: string; label: string; step?: number; section?: string }[] = [
  { key: 'hr_work_start', label: 'Jam masuk (mis. 8 atau 8.5)', step: 0.25, section: 'Absensi & cuti' },
  { key: 'hr_late_tolerance', label: 'Toleransi terlambat (menit)' },
  { key: 'hr_leave_quota', label: 'Jatah cuti tahunan (hari)' },
  { key: 'hr_absence_deduct', label: 'Potong gaji hari alpha (1 = ya, 0 = tidak)' },
  { key: 'hr_geofence', label: 'Absen hanya di lokasi kantor (1 = ya, 0 = tidak)' },
  { key: 'hr_gps_max_accuracy', label: 'Akurasi GPS terburuk yang diterima (meter)' },
  { key: 'bpjs_kes_emp_pct', label: 'BPJS Kesehatan karyawan (%)', step: 0.01, section: 'BPJS' },
  { key: 'bpjs_kes_co_pct', label: 'BPJS Kesehatan perusahaan (%)', step: 0.01 },
  { key: 'bpjs_kes_cap', label: 'Batas upah BPJS Kesehatan (Rp)' },
  { key: 'bpjs_jht_emp_pct', label: 'JHT karyawan (%)', step: 0.01 },
  { key: 'bpjs_jht_co_pct', label: 'JHT perusahaan (%)', step: 0.01 },
  { key: 'bpjs_jp_emp_pct', label: 'JP karyawan (%)', step: 0.01 },
  { key: 'bpjs_jp_co_pct', label: 'JP perusahaan (%)', step: 0.01 },
  { key: 'bpjs_jp_cap', label: 'Batas upah JP (Rp)' },
  { key: 'bpjs_jkk_pct', label: 'JKK perusahaan (%)', step: 0.01 },
  { key: 'bpjs_jkm_pct', label: 'JKM perusahaan (%)', step: 0.01 },
]

// payslip rows: [label, amount]; zero rows are left out
export function slipRows(l: PayrollLine) {
  const income: [string, number][] = [
    [l.employment_type === 'harian' ? `Upah harian (${l.present_days} hari)` : 'Gaji pokok', l.basic],
    ['Tunjangan tetap', l.fixed_allowance],
    [`Uang makan & transport (${l.present_days} hari)`, l.daily_allowance],
    [`Lembur (${l.overtime_hours} jam)`, l.overtime_pay],
    ['Bonus / insentif', l.bonus],
    ['Pendapatan lain', l.other_income],
  ]
  const deduction: [string, number][] = [
    [`Potongan tidak hadir (${l.absent_days} hari)`, l.absence_deduction],
    ['BPJS Kesehatan', l.bpjs_kes_emp],
    ['BPJS JHT', l.jht_emp],
    ['BPJS JP', l.jp_emp],
    ['PPh 21', l.pph21],
    ['Cicilan kasbon', l.loan_deduction],
    ['Potongan lain', l.other_deduction],
  ]
  const nz = (r: [string, number][]) => r.filter(([, v]) => Number(v) !== 0)
  return { income: nz(income), deduction: nz(deduction) }
}
export const takeHomeIncome = (l: PayrollLine) => l.basic + l.fixed_allowance + l.daily_allowance + l.overtime_pay + l.bonus + l.other_income
export const takeHomeDeduction = (l: PayrollLine) => l.absence_deduction + l.bpjs_kes_emp + l.jht_emp + l.jp_emp + l.pph21 + l.loan_deduction + l.other_deduction

export const HR_OWNER = 'Menu SDM hanya bisa dibuka oleh Owner.'
const pad = (n: number) => String(n).padStart(2, '0')
/** HH:MM (WIB) of a timestamp, for <input type="time"> */
export const hhmm = (ts: string | null) => {
  if (!ts) return ''
  const d = new Date(new Date(ts).getTime() + 7 * 3600e3)
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}
export const atWib = (date: string, t: string) => (t ? new Date(`${date}T${t}:00+07:00`).toISOString() : null)
export function lateMinutes(date: string, checkIn: string | null, s: Record<string, number>) {
  if (!checkIn) return 0
  const start = new Date(`${date}T00:00:00+07:00`).getTime() + (s.hr_work_start ?? 8) * 3600e3
  const m = Math.floor((new Date(checkIn).getTime() - start) / 60000)
  return m > (s.hr_late_tolerance ?? 10) ? m : 0
}
export const isWorkday = (date: string, s: Record<string, number>, holidays: Set<string>) => {
  const dow = new Date(date + 'T00:00:00').getDay() || 7
  return dow <= (s.work_days_per_week ?? 6) && !holidays.has(date)
}
export const loadHolidays = async (from: string, to: string) =>
  ((await supabase.from('hr_holidays').select('date, name').gte('date', from).lte('date', to).order('date')).data as { date: string; name: string }[] | null) ?? []
