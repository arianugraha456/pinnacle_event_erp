// Excel (.xlsx) export for list pages. The library is loaded only when a user clicks Download.

export interface XCol<T> {
  header: string
  value: (row: T) => string | number | Date | null | undefined
  type?: 'text' | 'number' | 'money' | 'date'
  width?: number
}

import { requestColumns } from './exportPicker'

const BRAND = '#004BFF'

export async function downloadExcel<T>(fileBase: string, sheet: string, allCols: XCol<T>[], rows: T[], title?: string,
  opts: { totals?: boolean; bold?: (row: T) => boolean; pick?: boolean } = {}) {
  let cols = allCols
  let totalsOn = opts.totals !== false
  if (opts.pick !== false) {
    const hasMoney = totalsOn && allCols.some((c) => c.type === 'money')
    const choice = await requestColumns({ fileBase, sheet, headers: allCols.map((c) => c.header), rows: rows.length, hasTotals: hasMoney })
    if (!choice) return
    cols = choice.columns.map((i) => allCols[i])
    if (!choice.withTitle) title = undefined
    if (!choice.withTotals) totalsOn = false
  }
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const header = cols.map((c) => ({
    value: c.header, fontWeight: 'bold' as const, textColor: '#FFFFFF', backgroundColor: BRAND,
    align: (c.type === 'number' || c.type === 'money' ? 'right' : 'left') as 'right' | 'left', alignVertical: 'center' as const, height: 22,
  }))
  const body = rows.map((r) => cols.map((c) => {
    const v = c.value(r)
    const b = opts.bold?.(r) ? { fontWeight: 'bold' as const } : {}
    if (v === null || v === undefined || v === '') return null
    if (c.type === 'number') return { value: Number(v), type: Number, format: '#,##0.##', ...b }
    if (c.type === 'money') return { value: Number(v), type: Number, format: '#,##0', ...b }
    if (c.type === 'date') {
      const d = v instanceof Date ? v : new Date(String(v).length === 10 ? `${v}T00:00:00` : String(v))
      return Number.isNaN(d.getTime()) ? null : { value: d, type: Date, format: 'dd/mm/yyyy' }
    }
    return { value: String(v), type: String, ...b }
  }))
  // a totals row for money columns
  const hasMoney = totalsOn && cols.some((c) => c.type === 'money')
  const totals = hasMoney ? [cols.map((c, i) => {
    if (c.type === 'money') return { value: rows.reduce((a, r) => a + Number(c.value(r) ?? 0), 0), type: Number, format: '#,##0', fontWeight: 'bold' as const, topBorderStyle: 'thin' as const }
    return i === 0 ? { value: 'TOTAL', fontWeight: 'bold' as const, topBorderStyle: 'thin' as const } : { value: '', topBorderStyle: 'thin' as const }
  })] : []
  const stamp = new Date()
  const titleRows = title ? [
    [{ value: title, fontWeight: 'bold' as const, fontSize: 14 }],
    [{ value: `Pinnacle Event ERP · diunduh ${stamp.toLocaleString('id-ID', { dateStyle: 'long', timeStyle: 'short' })} · ${rows.length} baris`, textColor: '#6C6F77' }],
    [],
  ] : []
  const data = [...titleRows, header, ...body, ...totals]
  const day = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')}`
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await writeXlsxFile(data as any, {
    sheet: sheet.slice(0, 31),
    columns: cols.map((c) => ({ width: c.width ?? (c.type === 'money' ? 16 : c.type === 'date' ? 13 : c.type === 'number' ? 10 : 24) })),
    stickyRowsCount: titleRows.length + 1,
  }).toFile(`${fileBase}_${day}.xlsx`)
}
