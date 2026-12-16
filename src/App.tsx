import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { loadStages } from './lib/stages'
import { AuthProvider, useAuth } from './lib/auth'
import Layout from './components/Layout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Leads from './pages/Leads'
import Contacts from './pages/Contacts'
import Quotations from './pages/Quotations'
import QuotationEdit from './pages/QuotationEdit'
import SalesOrders from './pages/SalesOrders'
import SalesOrderDetail from './pages/SalesOrderDetail'
import Invoices from './pages/Invoices'
import InvoiceDetail from './pages/InvoiceDetail'
import Products from './pages/Products'
import WorkOrders from './pages/WorkOrders'
import WorkOrderDetail from './pages/WorkOrderDetail'
import ProfitLoss from './pages/ProfitLoss'
import BalanceSheet from './pages/BalanceSheet'
import CashExpenses from './pages/CashExpenses'
import Journal from './pages/Journal'
import PurchaseOrders from './pages/PurchaseOrders'
import PurchaseOrderDetail from './pages/PurchaseOrderDetail'
import Capacity from './pages/Capacity'
import Settings from './pages/Settings'
import CashCards from './pages/CashCards'
import Tracking from './pages/Tracking'

function Protected() {
  const { session, user, loading, signOut } = useAuth()
  const [stagesReady, setStagesReady] = useState(false)
  useEffect(() => { if (user) loadStages().finally(() => setStagesReady(true)) }, [user])
  if (loading || (user && !stagesReady)) return <div className="flex h-full items-center justify-center text-sm text-slate-400">Memuat…</div>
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

function LoginRoute() {
  const { session, user, loading } = useAuth()
  if (!loading && session && user) return <Navigate to="/" replace />
  return <Login />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route element={<Protected />}>
            <Route index element={<Dashboard />} />
            <Route path="leads" element={<Leads />} />
            <Route path="kontak" element={<Contacts />} />
            <Route path="quotation" element={<Quotations />} />
            <Route path="quotation/:id" element={<QuotationEdit />} />
            <Route path="sales-order" element={<SalesOrders />} />
            <Route path="sales-order/:id" element={<SalesOrderDetail />} />
            <Route path="invoice" element={<Invoices />} />
            <Route path="invoice/:id" element={<InvoiceDetail />} />
            <Route path="produk" element={<Products />} />
            <Route path="purchase-order" element={<PurchaseOrders />} />
            <Route path="purchase-order/:id" element={<PurchaseOrderDetail />} />
            <Route path="work-order" element={<WorkOrders />} />
            <Route path="work-order/:id" element={<WorkOrderDetail />} />
            <Route path="kapasitas" element={<Capacity />} />
            <Route path="keuangan/laba-rugi" element={<ProfitLoss />} />
            <Route path="keuangan/neraca" element={<BalanceSheet />} />
            <Route path="keuangan/kas" element={<CashExpenses />} />
            <Route path="keuangan/mutasi" element={<CashCards />} />
            <Route path="tracking" element={<Tracking />} />
            <Route path="keuangan/jurnal" element={<Journal />} />
            <Route path="pengaturan" element={<Settings />} />
            <Route path="pengaturan/:tab" element={<Settings />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
