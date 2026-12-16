// Bank statement upload: read a CSV or Excel export from internet banking (BCA, Mandiri, BRI, BNI…),
// find the header row, guess which column is what, and turn every row into a statement line.

export type Cell = string | number | boolean | Date | null
export type Grid = Cell[][]

export interface Mapping {
  header: number // index of the header row
  date: number
  desc: number
  ref: number // -1 = none
  mode: 'split' | 'signed' | 'flag'
  debit: number // split: money out
  credit: number // split: money in
  amount: number // signed / flag
  flag: number // flag: DB/CR column
}

export interface Line { row: number; date: string; description: string; reference: string; direction: 'in' | 'out'; amount: number }
export interface Bad { row: number; reason: string }

export async function readGrid(file: File): Promise<Grid> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv') || name.endsWith('.txt')) return parseCsv(await file.text())
  const { readSheet } = await import('read-excel-file/browser')
  return (await readSheet(file)) as Grid
}

export function parseCsv(text: string): Grid {
  const clean = text.replace(/^﻿/, '')
  const first = clean.split(/\r?\n/).slice(0, 20).join('\n')
  const count = (c: string) => (first.match(new RegExp(c === '\t' ? '\t' : `\\${c}`, 'g')) ?? []).length
  const sep = [',', ';', '\t', '|'].sort((a, b) => count(b) - count(a))[0]
  const rows: Grid = []
  let row: Cell[] = []; let cell = ''; let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === sep) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.map((r) => r.map((c) => (typeof c === 'string' ? c.trim() : c)))
}

const txt = (c: Cell) => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString() : String(c)).trim()
const low = (c: Cell) => txt(c).toLowerCase()

const RX = {
  date: /^(tanggal|tgl|date|tanggal transaksi|tgl\.? ?transaksi|transaction date|posting date|tanggal posting|value date)\b/,
  desc: /(keterangan|deskripsi|uraian|description|remark|berita|transaksi|detail)/,
  ref: /(referensi|reference|^ref\b|no\.? ?ref|no\.? ?transaksi|no\.? ?bukti|cek|cheque)/,
  debit: /(debit|debet|keluar|withdraw|penarikan|^db$|mutasi debet)/,
  credit: /(kredit|credit|masuk|deposit|setoran|^cr$|mutasi kredit)/,
  amount: /(jumlah|nominal|amount|mutasi|nilai)/,
  flag: /^(db\/cr|cr\/db|d\/k|k\/d|dk|db ?\/ ?cr|tipe|type|jenis|dc)$/,
  skip: /(saldo|balance|cabang|branch)/,
}

/** Find the header row and guess the columns. */
export function guessMapping(grid: Grid): Mapping | null {
  for (let h = 0; h < Math.min(grid.length, 30); h++) {
    const cells = grid[h].map(low)
    const date = cells.findIndex((c) => RX.date.test(c))
    if (date < 0) continue
    const find = (rx: RegExp, not: number[] = []) => cells.findIndex((c, i) => !not.includes(i) && !RX.skip.test(c) && rx.test(c))
    const debit = find(RX.debit, [date])
    const credit = find(RX.credit, [date, debit])
    const flag = cells.findIndex((c, i) => i !== date && RX.flag.test(c))
    const amount = find(RX.amount, [date, debit, credit, flag])
    const desc = find(RX.desc, [date, debit, credit, amount, flag])
    const ref = find(RX.ref, [date, debit, credit, amount, flag, desc])
    // a DB/CR column is often left without a header (BCA): find it from the data
    let flagCol = flag
    if (flagCol < 0) {
      const body = grid.slice(h + 1, h + 40)
      const width = Math.max(...body.map((r) => r.length), cells.length)
      for (let i = 0; i < width && flagCol < 0; i++) {
        const vals = body.map((r) => txt(r[i]).toUpperCase()).filter(Boolean)
        if (vals.length >= 1 && vals.filter((v) => /^(CR|DB|D|K|C|DEBET|KREDIT|DEBIT|CREDIT)$/.test(v)).length >= Math.max(1, vals.length * 0.8)) flagCol = i
      }
    }
    const mode: Mapping['mode'] = debit >= 0 && credit >= 0 ? 'split' : flagCol >= 0 && amount >= 0 ? 'flag' : 'signed'
    return { header: h, date, desc: desc >= 0 ? desc : Math.min(date + 1, cells.length - 1), ref, mode, debit, credit,
      amount: amount >= 0 ? amount : Math.max(debit, credit), flag: flagCol }
  }
  return null
}

/** "1.234.567,89", "1,234,567.89", "Rp 1.500.000", "(2.000)", "-2000", "1,000,000.00 CR" → number (sign kept). */
export function parseAmount(c: Cell): number | null {
  if (typeof c === 'number') return c
  let s = txt(c).toUpperCase().replace(/RP\.?|IDR|\s/g, '').replace(/(CR|DB|D|K)$/, '')
  if (!s || s === '-') return null
  let neg = false
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1) }
  if (s.startsWith('-')) { neg = true; s = s.slice(1) }
  if (s.endsWith('-')) { neg = true; s = s.slice(0, -1) }
  const lastDot = s.lastIndexOf('.'); const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ','
    s = s.split(dec === '.' ? ',' : '.').join('').replace(dec, '.')
  } else if (lastComma >= 0) {
    s = /,\d{1,2}$/.test(s) && (s.match(/,/g) ?? []).length === 1 ? s.replace(',', '.') : s.replace(/,/g, '')
  } else if (lastDot >= 0) {
    if (!(/\.\d{1,2}$/.test(s) && (s.match(/\./g) ?? []).length === 1)) s = s.replace(/\./g, '')
  }
  const n = Number(s)
  return Number.isFinite(n) ? (neg ? -n : n) : null
}

/** "CR"/"K"/"KREDIT" → in, "DB"/"D"/"DEBET" → out, found either in its own column or as an amount suffix. */
export function flagDirection(c: Cell): 'in' | 'out' | null {
  const s = txt(c).toUpperCase()
  if (/(^|\s|\d)(CR|K|KREDIT|CREDIT|C)$/.test(s) || /^(CR|K|KREDIT|CREDIT|C)$/.test(s)) return 'in'
  if (/(^|\s|\d)(DB|D|DEBET|DEBIT)$/.test(s) || /^(DB|D|DEBET|DEBIT)$/.test(s)) return 'out'
  return null
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7, agu: 8, agt: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 }
const pad = (n: number) => String(n).padStart(2, '0')
const ok = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null)

/** Date cell → yyyy-mm-dd. Day-first, as Indonesian banks print it. A missing year takes `year`. */
export function parseDate(c: Cell, year: number): string | null {
  if (c instanceof Date) return ok(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate())
  if (typeof c === 'number') {
    if (c > 20000 && c < 80000) { const d = new Date(Math.round((c - 25569) * 86400000)); return ok(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) }
    return null
  }
  const s = txt(c).replace(/^'/, '').trim()
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return ok(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/)
  if (m) return ok(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1])
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})$/)
  if (m) return ok(year, +m[2], +m[1])
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})/)
  if (m && MONTHS[m[2].toLowerCase()]) return ok(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS[m[2].toLowerCase()], +m[1])
  return null
}

export function toLines(grid: Grid, map: Mapping, year = new Date().getFullYear()): { lines: Line[]; bad: Bad[] } {
  const lines: Line[] = []; const bad: Bad[] = []
  const soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)
  for (let r = map.header + 1; r < grid.length; r++) {
    const row = grid[r]
    if (!row || row.every((c) => txt(c) === '')) continue
    const rawDate = row[map.date]
    let date = parseDate(rawDate, year)
    // "01/12" without a year, uploaded in January: that is last December, not a date in the future
    if (date && date > soon) { const prev = parseDate(rawDate, year - 1); if (prev && prev !== date) date = prev }
    if (!date) {
      // footer rows ("Saldo Awal", "Mutasi Kredit", "PEND") are not transactions
      if (txt(rawDate) && !/saldo|total|mutasi|pend|akhir|awal/i.test(row.map(txt).join(' '))) bad.push({ row: r + 1, reason: `Tanggal tidak terbaca: "${txt(rawDate)}"` })
      continue
    }
    let direction: 'in' | 'out' | null = null; let amount: number | null = null
    if (map.mode === 'split') {
      const out = parseAmount(row[map.debit]); const inn = parseAmount(row[map.credit])
      if (inn && Math.abs(inn) > 0) { direction = 'in'; amount = Math.abs(inn) } else if (out && Math.abs(out) > 0) { direction = 'out'; amount = Math.abs(out) }
    } else {
      const raw = row[map.amount]; const v = parseAmount(raw)
      if (v !== null && v !== 0) {
        amount = Math.abs(v)
        direction = map.mode === 'flag' ? flagDirection(row[map.flag]) ?? flagDirection(raw) : flagDirection(raw) ?? (v < 0 ? 'out' : 'in')
      }
    }
    if (!amount || !direction) { bad.push({ row: r + 1, reason: 'Nominal atau arah (masuk/keluar) tidak terbaca' }); continue }
    lines.push({ row: r + 1, date, direction, amount: Math.round(amount * 100) / 100,
      description: txt(row[map.desc]).replace(/\s+/g, ' ').slice(0, 300), reference: map.ref >= 0 ? txt(row[map.ref]).slice(0, 80) : '' })
  }
  return { lines, bad }
}
