import { lazy, Suspense, useEffect, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { loadStages } from './lib/stages'
import { AuthProvider, isSuperadmin, useAuth, can } from './lib/auth'
import { loadModules, useModulesOff } from './lib/modules'
import { permKeyOf } from './lib/access'
import { moduleOfPath } from './lib/nav'
import Layout from './components/Layout'
import Login from './pages/Login'
import { AFTER_LOGIN } from './lib/afterLogin'
const OAuthConsent = lazy(() => import('./pages/OAuthConsent'))
// pages load on demand, so the first visit only downloads the shell and the page opened;
// after login the other pages are fetched quietly in the background, so moving between menus is instant
const LOADERS: (() => Promise<unknown>)[] = []
const page = (load: () => Promise<{ default: ComponentType }>) => { LOADERS.push(load); return lazy(load) }
let prefetched = false
function prefetchPages() {
  if (prefetched) return
  prefetched = true
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 1500))
  const next = (i: number) => { if (i < LOADERS.length) idle(() => { LOADERS[i]().catch(() => {}).finally(() => next(i + 1)) }) }
  next(0)
}
const Settings = page(() => import('./pages/Settings'))
const ROUTES: [string, LazyExoticComponent<ComponentType>][] = [
  ['', page(() => import('./pages/Dashboard'))],
  ['leads', page(() => import('./pages/Leads'))],
  ['outbound', page(() => import('./pages/Outbound'))],
  ['tasks', page(() => import('./pages/Tasks'))],
  ['kontak', page(() => import('./pages/Customers'))],
  ['quotation', page(() => import('./pages/Quotations'))],
  ['quotation/:id', page(() => import('./pages/QuotationEdit'))],
  ['sales-order', page(() => import('./pages/SalesOrders'))],
  ['sales-order/:id', page(() => import('./pages/SalesOrderDetail'))],
  ['invoice', page(() => import('./pages/Invoices'))],
  ['invoice/:id', page(() => import('./pages/InvoiceDetail'))],
  ['produk', page(() => import('./pages/Products'))],
  ['purchase-order', page(() => import('./pages/PurchaseOrders'))],
  ['purchase-order/:id', page(() => import('./pages/PurchaseOrderDetail'))],
  ['work-order', page(() => import('./pages/WorkOrders'))],
  ['work-order/:id', page(() => import('./pages/WorkOrderDetail'))],
  ['kapasitas', page(() => import('./pages/Capacity'))],
  ['keuangan/laba-rugi', page(() => import('./pages/ProfitLoss'))],
  ['keuangan/neraca', page(() => import('./pages/BalanceSheet'))],
  ['keuangan/kas', page(() => import('./pages/CashExpenses'))],
  ['keuangan/mutasi', page(() => import('./pages/CashCards'))],
  ['tracking', page(() => import('./pages/Tracking'))],
  ['keuangan/jurnal', page(() => import('./pages/Journal'))],
  ['sdm', page(() => import('./pages/sdm/Overview'))],
  ['sdm/karyawan', page(() => import('./pages/sdm/Employees'))],
  ['sdm/absensi', page(() => import('./pages/sdm/AttendancePage'))],
  ['sdm/cuti', page(() => import('./pages/sdm/LeavePage'))],
  ['sdm/lembur', page(() => import('./pages/sdm/OvertimePage'))],
  ['sdm/kasbon', page(() => import('./pages/sdm/Loans'))],
  ['sdm/payroll', page(() => import('./pages/sdm/Payroll'))],
  ['sdm/payroll/:id', page(() => import('./pages/sdm/PayrollDetail'))],
  ['sdm/saya', page(() => import('./pages/sdm/MyHr'))],
  ['panduan', page(() => import('./pages/Guide'))],
  ['pengaturan', Settings],
  ['pengaturan/:tab', Settings],
]
const loadingView = <div className="flex h-full items-center justify-center text-sm text-slate-400">Memuat…</div>

function Protected() {
  const { session, user, loading, signOut } = useAuth()
  const [stagesReady, setStagesReady] = useState(false)
  // stages and modules only need the session: fetch them alongside the user profile, not after it
  const uid = session?.user.id
  useEffect(() => { if (uid) Promise.all([loadStages(), loadModules()]).finally(() => setStagesReady(true)) }, [uid])
  useEffect(() => { if (user && stagesReady) prefetchPages() }, [user, stagesReady])
  if (loading || (user && !stagesReady)) return loadingView
  if (!session) return <Navigate to="/login" replace />
  if (!user)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm">
        <p className="max-w-sm text-center">Akun ini belum aktif. Bila Anda baru mendaftar, tunggu persetujuan Owner. Bila akun dinonaktifkan, hubungi Owner.</p>
        <button className="btn btn-ghost" onClick={signOut}>Keluar</button>
      </div>
    )
  return <Layout />
}

// a module the Super Admin switched off is closed for the client, also by direct link
function ModuleGate({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const off = useModulesOff()
  const key = moduleOfPath(useLocation().pathname)
  if (key && off.has(key) && !isSuperadmin(user))
    return (
      <div className="card mx-auto mt-10 max-w-md p-8 text-center text-sm">
        <div className="mb-1 text-base font-semibold">Menu ini belum aktif</div>
        <p className="text-slate-500">Fitur ini tidak termasuk dalam paket Anda saat ini. Hubungi penyedia ERP untuk mengaktifkannya.</p>
      </div>
    )
  const need = permKeyOf(key)
  if (need && !can(user, need))
    return (
      <div className="card mx-auto mt-10 max-w-md p-8 text-center text-sm">
        <div className="mb-1 text-base font-semibold">Belum ada akses</div>
        <p className="text-slate-500">Peran Anda belum mendapat hak untuk menu ini. Minta Owner menambahkannya di Pengaturan → Peran & Hak Akses.</p>
      </div>
    )
  return children
}

function LoginRoute() {
  const { session, user, loading } = useAuth()
  if (!loading && session && user) {
    // back to the page that sent the user to log in (the AI consent page)
    const next = sessionStorage.getItem(AFTER_LOGIN)
    return <Navigate to={next?.startsWith('/oauth/') ? next : '/'} replace />
  }
  return <Login />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/oauth/consent" element={<Suspense fallback={loadingView}><OAuthConsent /></Suspense>} />
          <Route element={<Protected />}>
            {ROUTES.map(([path, Page]) => {
              const el = <ModuleGate><Suspense fallback={loadingView}><Page /></Suspense></ModuleGate>
              return path ? <Route key={path} path={path} element={el} /> : <Route key="index" index element={el} />
            })}
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
