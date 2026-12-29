// Which Panduan section explains which page. Kept apart from guide.ts so the menu bar does not load the whole guide text.
// Keep in step with the `module` of each section in guide.ts.
const PATHS: [string, string][] = [
  ['kontak', 'kontak'], ['leads', 'leads'], ['outbound', 'outbound'], ['tasks', 'tasks'], ['quotation', 'quotation'], ['sales-order', 'sales-order'],
  ['invoice', 'invoice'], ['tracking', 'tracking'], ['work-order', 'work-order'], ['kapasitas', 'kapasitas'], ['purchase-order', 'purchase-order'],
  ['produk', 'produk'], ['sdm', 'sdm'], ['sdm/karyawan', 'sdm-karyawan'], ['sdm/absensi', 'sdm-absensi'], ['sdm/cuti', 'sdm-cuti'],
  ['sdm/lembur', 'sdm-lembur'], ['sdm/kasbon', 'sdm-kasbon'], ['sdm/payroll', 'sdm-payroll'], ['sdm/saya', 'sdm-saya'],
  ['keuangan/mutasi', 'mutasi'], ['keuangan/kas', 'kas'], ['keuangan/laba-rugi', 'laba-rugi'], ['keuangan/neraca', 'neraca'], ['keuangan/jurnal', 'jurnal'],
]

export const GUIDE_PATHS = PATHS

export const sectionForPath = (path: string): string | null => {
  if (path === '/' || path === '') return 'dashboard'
  if (path.startsWith('/pengaturan')) return 'pengaturan'
  const hit = PATHS.filter(([m]) => path === '/' + m || path.startsWith('/' + m + '/')).sort((a, b) => b[0].length - a[0].length)[0]
  return hit?.[1] ?? null
}
