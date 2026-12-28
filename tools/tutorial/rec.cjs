// Records one tutorial: browser video + Indonesian narration (TUT_VOICE=supertonic: Supertonic 3 local voice; google: Google Cloud TTS; else espeak-ng MBROLA id1) + on-screen captions.
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { attach } = require('./emu.cjs')

const B = 'http://localhost:5175'
const OUT = process.env.TUT_OUT || path.join(__dirname, 'out')
fs.mkdirSync(OUT + '/audio', { recursive: true })

// how English and short words should sound in Indonesian speech
const SAY = [
  [/\bSales Order\b/g, 'sels order'], [/\bWork Order\b/g, 'werk order'], [/\bDraft\b/g, 'dref'], [/\bdraft\b/g, 'dref'],
  [/\bLead\b/g, 'lid'], [/\blead\b/g, 'lid'], [/\bQuotation\b/g, 'kuoteisyen'], [/\bInvoice\b/g, 'invois'], [/\binvoice\b/g, 'invois'],
  [/\bOwner\b/g, 'oner'], [/\bQC\b/g, 'ki si'], [/\bPacking\b/g, 'peking'], [/\bpacking\b/g, 'peking'], [/\bDashboard\b/g, 'desbord'],
  [/\bGoogle Drive\b/g, 'gugel draif'], [/\bWhatsApp\b/g, 'wotsep'], [/\bfollow\b/g, 'folo'], [/\bSales\b/g, 'sels'], [/\bsales\b/g, 'sels'],
  [/\bDP\b/g, 'de pe'], [/\bSO\b/g, 'es o'], [/\bWO\b/g, 'we o'], [/\bPIC\b/g, 'pe i ce'], [/\bERP\b/g, 'e er pe'], [/\bupload\b/g, 'aplot'],
  [/\bOrder\b/g, 'order'], [/\bdeadline\b/g, 'dedlain'], [/\bDeadline\b/g, 'dedlain'], [/\bdeal\b/g, 'dil'], [/\bresi\b/g, 'resi'],
  [/\bJNE\b/g, 'je en e'], [/\bv2\b/g, 'versi dua'], [/\bonline\b/g, 'onlain'], [/\bsidebar\b/g, 'saidbar'], [/\blogo\b/g, 'logo'],
  [/Rp\s?([\d.]+)/g, (_, n) => `${n.replace(/\./g, '')} rupiah`], [/%/g, ' persen'], [/·/g, ','], [/&/g, ' dan '],
]
const spoken = (t) => SAY.reduce((s, [re, to]) => s.replace(re, to), t).replace(/\*\*/g, '')
let clipNo = 0
// Google voices read English product words well; they only need symbols and amounts spelled out.
// Indonesian number words, so amounts are read out exactly ("dua juta lima ratus ribu").
const SAT = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas']
function terbilang(n) {
  if (n < 12) return SAT[n]
  if (n < 20) return terbilang(n - 10) + ' belas'
  if (n < 100) return (terbilang(Math.floor(n / 10)) + ' puluh ' + terbilang(n % 10)).trim()
  if (n < 200) return ('seratus ' + terbilang(n - 100)).trim()
  if (n < 1000) return (terbilang(Math.floor(n / 100)) + ' ratus ' + terbilang(n % 100)).trim()
  if (n < 2000) return ('seribu ' + terbilang(n - 1000)).trim()
  if (n < 1e6) return (terbilang(Math.floor(n / 1000)) + ' ribu ' + terbilang(n % 1000)).trim()
  if (n < 1e9) return (terbilang(Math.floor(n / 1e6)) + ' juta ' + terbilang(n % 1e6)).trim()
  return String(n)
}
const GSAY = [
  [/Rp\s?([\d.]+)/g, (_, n) => `${terbilang(Number(n.replace(/\./g, '')))} rupiah`], [/(\d+)\s?%/g, (_, n) => `${terbilang(Number(n))} persen`],
  [/%/g, ' persen'], [/·/g, ','], [/&/g, ' dan '], [/\bv2\b/g, 'versi dua'],
  [/\+\s?/g, ''], [/\bsidebar\b/g, 'said bar'], [/pratinjau/g, 'tampilan'], [/\bQC\b/g, 'Q C'], [/\bDP\b/g, 'D.P.'], [/\bSO\b/g, 'S O'], [/\bWO\b/g, 'W O'], [/\bERP\b/g, 'E R P'],
]
const gspoken = (t) => GSAY.reduce((s, [re, to]) => s.replace(re, to), t).replace(/\*\*/g, '')
// TUT_VOICE=google uses Google Cloud Text-to-Speech; the key is added by the network proxy (X-Goog-Api-Key), never stored here.
function googleTts(text, f) {
  const body = JSON.stringify({
    input: { text: gspoken(text) },
    voice: { languageCode: 'id-ID', name: process.env.TUT_GVOICE || 'id-ID-Chirp3-HD-Achernar' },
    audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: 24000, speakingRate: Number(process.env.TUT_RATE || 1) },
  })
  const res = JSON.parse(execFileSync('curl', ['-s', '-X', 'POST', 'https://texttospeech.googleapis.com/v1/text:synthesize',
    '-H', 'Content-Type: application/json', '-H', 'X-Goog-Api-Key: placeholder', '--data-binary', '@-'], { input: body }).toString())
  if (!res.audioContent) throw new Error('Google TTS: ' + JSON.stringify(res.error || res).slice(0, 300))
  fs.writeFileSync(f, Buffer.from(res.audioContent, 'base64'))
}
function tts(text) {
  const f = `${OUT}/audio/c${String(++clipNo).padStart(3, '0')}.wav`
  fs.writeFileSync(f.replace(/wav$/, 'txt'), gspoken(text))
  // finished takes are kept per voice and sentence, so a re-recording has no pauses while speech is made
  const voice = process.env.TUT_VOICE === 'supertonic' ? 'st-' + (process.env.TUT_SPEAKER || 'F4') : process.env.TUT_VOICE || 'espeak'
  const cached = path.join(OUT, '..', 'voice-cache', voice + '-' + require('crypto').createHash('sha1').update(gspoken(text)).digest('hex').slice(0, 16) + '.wav')
  if (fs.existsSync(cached)) fs.copyFileSync(cached, f)
  else {
  if (process.env.TUT_VOICE === 'google') googleTts(text, f)
  else if (process.env.TUT_VOICE === 'supertonic') execFileSync(process.env.TUT_PY || 'python3', ['-I', path.join(__dirname, 'say_supertonic.py'),
    process.env.TUT_MODEL, process.env.TUT_SPEAKER || 'F4', f, gspoken(text), process.env.TUT_ASR || ''], { stdio: ['ignore', 'ignore', 'inherit'] })
  else execFileSync('espeak-ng', ['-v', 'mb-id1', '-s', '138', '-p', '45', '-g', '4', '-w', f, spoken(text)])
  fs.mkdirSync(path.dirname(cached), { recursive: true }); fs.copyFileSync(f, cached)
  }
  const d = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString())
  return { f, ms: Math.round(d * 1000) }
}

const OVERLAY = () => {
  const css = `#__cap{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);max-width:1020px;z-index:2147483646;background:rgba(10,15,29,.88);color:#fff;
      font:600 19px/1.45 Poppins,Arial,sans-serif;padding:12px 22px;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.25);text-align:center;transition:opacity .25s;pointer-events:none}
    #__cap b{color:#B2ED7F}
    #__cur{position:fixed;left:0;top:0;width:22px;height:22px;margin:-3px 0 0 -3px;z-index:2147483647;pointer-events:none;transition:transform .05s}
    #__rip{position:fixed;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;border:3px solid #A3FF00;z-index:2147483646;pointer-events:none;opacity:0}
    #__title{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
      background:linear-gradient(182deg,#0B2835 0%,#206A9C 78.68%,#257AB4 100%);color:#fff;font-family:Poppins,Arial,sans-serif;text-align:center;padding:40px}
    #__title .k{font-size:15px;letter-spacing:.2em;text-transform:uppercase;color:#B2ED7F;font-weight:600}
    #__title .h{font-size:40px;font-weight:600;max-width:900px;line-height:1.2}
    #__title .s{font-size:18px;opacity:.85;max-width:820px}`
  const boot = () => {
    if (document.getElementById('__cur')) return
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st)
    const cur = document.createElement('div'); cur.id = '__cur'
    cur.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#0A0F1D" stroke="#fff" stroke-width="1.6"/></svg>'
    document.body.appendChild(cur)
    const rip = document.createElement('div'); rip.id = '__rip'; document.body.appendChild(rip)
    const pos = JSON.parse(sessionStorage.getItem('__pos') || '[640,360]'); cur.style.transform = `translate(${pos[0]}px,${pos[1]}px)`
    addEventListener('mousemove', (e) => { cur.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; sessionStorage.setItem('__pos', JSON.stringify([e.clientX, e.clientY])) }, true)
    addEventListener('mousedown', (e) => { rip.style.left = e.clientX + 'px'; rip.style.top = e.clientY + 'px'; rip.animate([{ opacity: 1, transform: 'scale(.4)' }, { opacity: 0, transform: 'scale(1.6)' }], { duration: 500 }) }, true)
    const cap = sessionStorage.getItem('__capText'); if (cap) window.__cap(cap)
    const tt = sessionStorage.getItem('__titleHtml'); if (tt) window.__title(tt)
  }
  window.__cap = (html) => {
    sessionStorage.setItem('__capText', html || '')
    let c = document.getElementById('__cap')
    if (!html) { c && c.remove(); return }
    if (!c) { c = document.createElement('div'); c.id = '__cap'; document.body.appendChild(c) }
    c.innerHTML = html
    c.style.bottom = sessionStorage.getItem('__capTop') ? 'auto' : '26px'; c.style.top = sessionStorage.getItem('__capTop') ? '78px' : 'auto'
  }
  window.__capPos = (top) => { sessionStorage.setItem('__capTop', top ? '1' : ''); const c = document.getElementById('__cap'); if (c) { c.style.bottom = top ? 'auto' : '26px'; c.style.top = top ? '78px' : 'auto' } }
  window.__title = (html) => {
    sessionStorage.setItem('__titleHtml', html || '')
    let c = document.getElementById('__title')
    if (!html) { c && c.remove(); return }
    if (!c) { c = document.createElement('div'); c.id = '__title'; document.body.appendChild(c) }
    c.innerHTML = html
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot()
}

const token = (user) => JSON.stringify({ access_token: 'x', refresh_token: 'y', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: user.auth_user_id, email: user.email, aud: 'authenticated', app_metadata: {}, user_metadata: {} } })

async function session(br, db, roleId, slug) {
  const ctx = await br.newContext({ viewport: { width: 1280, height: 720 }, locale: 'id-ID', timezoneId: 'Asia/Jakarta', recordVideo: { dir: OUT + '/raw', size: { width: 1280, height: 720 } } })
  let me = db.app_users.find((u) => u.id === roleId)
  await ctx.addInitScript(OVERLAY)
  const p = await ctx.newPage(); const t0 = Date.now(); const clips = []; const errs = []
  p.on('pageerror', (e) => errs.push(e.message))
  await attach(p, db, () => me)
  const wait = (ms) => p.waitForTimeout(ms)
  const S = {
    p, errs,
    async login(url) {
      await p.goto(B + '/login')
      await p.evaluate((t) => localStorage.setItem('sb-auvllqxfeycbzacvoiop-auth-token', t), token(me))
      await p.goto(B + url); await wait(1500)
    },
    async become(id, url) {
      me = db.app_users.find((u) => u.id === id)
      await p.evaluate((t) => localStorage.setItem('sb-auvllqxfeycbzacvoiop-auth-token', t), token(me))
      await p.goto(B + url); await wait(1500)
    },
    // caption + narration; the actions run while the narrator speaks
    async step(text, actions, after = 500) {
      const { f, ms } = tts(text); const start = Date.now()
      clips.push({ f, at: start - t0 })
      await p.evaluate((h) => window.__cap(h), text.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>'))
      if (actions) await actions()
      const left = ms - (Date.now() - start); if (left > 0) await wait(left)
      await wait(after)
    },
    async title(kicker, head, sub, ms) {
      await p.evaluate((h) => window.__cap(''), null)
      await p.evaluate((h) => window.__title(h), `<div class="k">${kicker}</div><div class="h">${head}</div>${sub ? `<div class="s">${sub}</div>` : ''}`)
      const { f, ms: d } = tts(`${head}. ${sub || ''}`); clips.push({ f, at: Date.now() - t0 })
      await wait(Math.max(d + 600, ms || 0))
      await p.evaluate(() => window.__title(''))
    },
    async point(loc) {
      await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox()
      if (b.y + b.height > 470) await p.evaluate(() => window.__capPos(true)); else if (b.y < 140 || b.y + b.height < 400) await p.evaluate(() => window.__capPos(false))
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 22 }); await wait(250)
    },
    async click(loc) { await S.point(loc); await loc.click(); await wait(350) },
    async type(loc, text) { await S.click(loc); await loc.fill(''); await loc.pressSequentially(text, { delay: 55 }); await wait(250) },
    async pick(loc, label) { await S.click(loc); await loc.selectOption({ label }); await wait(300) },
    async search(loc, q, option) { await S.click(loc); await loc.pressSequentially(q, { delay: 70 }); await wait(500); await S.click(p.getByText(option, { exact: false }).last()) },
    field: (label) => p.locator('label').filter({ has: p.locator('span.label', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')) }) }),
    async end(name) {
      await p.evaluate(() => window.__cap('')); await wait(600)
      const video = p.video(); const total = Date.now() - t0
      await ctx.close(); const raw = await video.path()
      const file = `${OUT}/${name}.mp4`
      const args = ['-y', '-v', 'error', '-i', raw]
      clips.forEach((c) => args.push('-i', c.f))
      const parts = clips.map((c, i) => `[${i + 1}:a]adelay=${c.at}|${c.at},aresample=44100[a${i}]`)
      const mix = `${parts.join(';')};${clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,volume=1.6[aout]`
      args.push('-filter_complex', mix, '-map', '0:v', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-t', String(total / 1000), file)
      execFileSync('ffmpeg', args)
      return { file, errs }
    },
  }
  return S
}

module.exports = { session, B }
