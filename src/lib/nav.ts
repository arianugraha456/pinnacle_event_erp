import { ArrowLeftRight, Banknote, CalendarCheck, Fingerprint, HandCoins, IdCard, Plane, Timer, UsersRound, BookOpen, Route as RouteIcon, Boxes, Gauge, ClipboardList, Factory, FileText, LayoutDashboard, Receipt, ShoppingCart, Scale, Target, TrendingUp, Users, Wallet, ListTodo, Send } from 'lucide-react'

// Sidebar menu. Every item except Dashboard is a module the Super Admin can switch off (key = path without '/').
// Who sees an item follows the user's rights (lib/access.ts permKeyOf).
export const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/tasks', label: 'My Tasks', icon: ListTodo },
  { section: 'CRM' },
  { to: '/leads', label: 'Opportunities', icon: Target },
  { to: '/outbound', label: 'Outbound', icon: Send },
  { to: '/kontak', label: 'Customers', icon: Users },
  { section: 'Penjualan' },
  { to: '/quotation', label: 'Quotation', icon: FileText },
  { to: '/sales-order', label: 'Sales Order', icon: ClipboardList },
  { to: '/invoice', label: 'Invoice', icon: Receipt },
  { to: '/tracking', label: 'Tracking Pesanan', icon: RouteIcon },
  { section: 'Produksi' },
  { to: '/work-order', label: 'Work Order', icon: Factory },
  { to: '/kapasitas', label: 'Kapasitas & Tim', icon: Gauge },
  { section: 'Pembelian & Stok' },
  { to: '/purchase-order', label: 'Purchase Order', icon: ShoppingCart },
  { to: '/produk', label: 'Produk & Stok', icon: Boxes },
  { section: 'SDM' },
  { to: '/sdm', label: 'Ringkasan SDM', icon: UsersRound, end: true },
  { to: '/sdm/karyawan', label: 'Karyawan', icon: IdCard },
  { to: '/sdm/absensi', label: 'Absensi', icon: CalendarCheck },
  { to: '/sdm/cuti', label: 'Cuti & Izin', icon: Plane },
  { to: '/sdm/lembur', label: 'Lembur', icon: Timer },
  { to: '/sdm/kasbon', label: 'Kasbon', icon: HandCoins },
  { to: '/sdm/payroll', label: 'Payroll', icon: Banknote },
  { to: '/sdm/saya', label: 'Absen & Slip Saya', icon: Fingerprint },
  { section: 'Keuangan' },
  { to: '/keuangan/mutasi', label: 'Mutasi Bank', icon: ArrowLeftRight },
  { to: '/keuangan/kas', label: 'Rekening & Kas', icon: Wallet },
  { to: '/keuangan/laba-rugi', label: 'Laba Rugi', icon: TrendingUp },
  { to: '/keuangan/neraca', label: 'Neraca', icon: Scale },
  { to: '/keuangan/jurnal', label: 'Jurnal & Akun', icon: BookOpen },
] as const

export type NavItem = Extract<(typeof NAV)[number], { to: string }>
export const moduleKey = (to: string) => to.replace(/^\//, '')
export const MODULE_ITEMS = NAV.filter((n): n is NavItem => 'to' in n && n.to !== '/')
// the module a URL belongs to (detail pages too: /invoice/123 -> invoice)
// longest match wins: /sdm/payroll/1 -> sdm/payroll, not sdm
export const moduleOfPath = (path: string) =>
  MODULE_ITEMS.map((n) => moduleKey(n.to)).filter((k) => path === '/' + k || path.startsWith('/' + k + '/'))
    .sort((a, b) => b.length - a.length)[0] ?? null
