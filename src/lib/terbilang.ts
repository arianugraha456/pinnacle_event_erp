// An amount in Indonesian words, for invoices.
const SATU = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas']

const say = (n: number): string => {
  if (n < 12) return SATU[n]
  if (n < 20) return `${SATU[n - 10]} belas`
  if (n < 100) return `${SATU[Math.floor(n / 10)]} puluh ${say(n % 10)}`
  if (n < 200) return `seratus ${say(n - 100)}`
  if (n < 1000) return `${SATU[Math.floor(n / 100)]} ratus ${say(n % 100)}`
  if (n < 2000) return `seribu ${say(n - 1000)}`
  if (n < 1e6) return `${say(Math.floor(n / 1000))} ribu ${say(n % 1000)}`
  if (n < 1e9) return `${say(Math.floor(n / 1e6))} juta ${say(n % 1e6)}`
  if (n < 1e12) return `${say(Math.floor(n / 1e9))} miliar ${say(n % 1e9)}`
  return `${say(Math.floor(n / 1e12))} triliun ${say(n % 1e12)}`
}

export const terbilang = (n: number) => {
  const t = say(Math.round(Math.abs(n))).replace(/\s+/g, ' ').trim() || 'nol'
  return t[0].toUpperCase() + t.slice(1)
}
