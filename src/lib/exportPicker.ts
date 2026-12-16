// Lets downloadExcel ask the user which columns to export. ExportDialog (mounted once in Layout) renders the request.
export interface PickRequest {
  id: number; fileBase: string; sheet: string; headers: string[]; rows: number; hasTotals: boolean
  resolve: (r: PickResult | null) => void
}
export interface PickResult { columns: number[]; withTitle: boolean; withTotals: boolean }

let current: PickRequest | null = null
let seq = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export const pickStore = {
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } },
  get: () => current,
  finish: (r: PickResult | null) => { const c = current; current = null; emit(); c?.resolve(r) },
}

export function requestColumns(req: Omit<PickRequest, 'resolve' | 'id'>): Promise<PickResult | null> {
  // no dialog mounted (e.g. outside the app layout): export everything
  if (!listeners.size) return Promise.resolve({ columns: req.headers.map((_, i) => i), withTitle: true, withTotals: true })
  return new Promise((resolve) => { current?.resolve(null); current = { ...req, id: ++seq, resolve }; emit() })
}

const KEY = (f: string) => `xlsx-cols:${f}`
/** headers the user unticked last time for this export */
export const savedExcluded = (fileBase: string): string[] => { try { return JSON.parse(localStorage.getItem(KEY(fileBase)) ?? '[]') } catch { return [] } }
export const saveExcluded = (fileBase: string, headers: string[]) => localStorage.setItem(KEY(fileBase), JSON.stringify(headers))
