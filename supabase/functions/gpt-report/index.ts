// gpt-report: read-only reports for the client's ChatGPT (Custom GPT Action).
//   GET /functions/v1/gpt-report?report=ringkasan|penjualan|piutang|utang|produksi|lead|kas|laba_rugi|produk&from=YYYY-MM-DD&to=YYYY-MM-DD
//   Header X-API-Key: <GPT_REPORT_KEY secret>
// Deploy with verify_jwt = false (ChatGPT has no Supabase login); the API key is the gate.
// The data comes from public.gpt_report(), a STABLE function that cannot change anything.
// To revoke access: change or delete the GPT_REPORT_KEY secret.

const REPORTS = ['ringkasan', 'penjualan', 'piutang', 'utang', 'produksi', 'lead', 'kas', 'laba_rugi', 'produk']
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })

// constant-time comparison of two strings
function same(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}
const isDate = (s: string | null) => s === null || /^\d{4}-\d{2}-\d{2}$/.test(s)

Deno.serve(async (req) => {
  if (req.method !== 'GET') return json({ error: 'Gunakan GET' }, 405)
  const secret = Deno.env.get('GPT_REPORT_KEY') ?? ''
  if (secret.length < 32 || !same(req.headers.get('x-api-key') ?? '', secret)) return json({ error: 'API key tidak valid' }, 401)

  const q = new URL(req.url).searchParams
  const report = q.get('report') ?? 'ringkasan'
  const from = q.get('from') || null, to = q.get('to') || null
  if (!REPORTS.includes(report)) return json({ error: `report harus salah satu dari: ${REPORTS.join(', ')}` }, 400)
  if (!isDate(from) || !isDate(to)) return json({ error: 'from/to harus berformat YYYY-MM-DD' }, 400)

  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/gpt_report`, {
    method: 'POST',
    headers: {
      apikey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_report: report, p_from: from, p_to: to }),
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) return json({ error: body?.message ?? 'Gagal membaca laporan' }, res.status >= 500 ? 502 : 400)
  return json({ laporan: report, mata_uang: 'IDR', data: body })
})
