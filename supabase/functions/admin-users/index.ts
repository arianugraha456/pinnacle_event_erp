// admin-users: account management for the Owner.
//   create         { email, password, full_name, role, phone? }  -> new login + app_users row
//   reset_password { auth_user_id, password }                    -> set a new password
// The caller must be an active Owner; a Super Admin's password can only be reset by a Super Admin. The service-role key never leaves this function.
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const ROLES = ['owner', 'sales', 'production']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const authHeader = req.headers.get('Authorization') ?? ''
  // client acting as the caller (RLS applies, audit log records the caller)
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  const { data: { user } } = await asCaller.auth.getUser()
  if (!user) return json({ error: 'Sesi tidak valid' }, 401)
  const { data: me } = await admin.from('app_users').select('id, full_name, role, is_active, is_superadmin').eq('auth_user_id', user.id).maybeSingle()
  if (!me || me.role !== 'owner' || !me.is_active) return json({ error: 'Hanya Owner yang bisa mengelola akun' }, 403)

  let body: Record<string, string>
  try { body = await req.json() } catch { return json({ error: 'Body tidak valid' }, 400) }

  if (body.action === 'create') {
    const email = (body.email ?? '').trim().toLowerCase()
    const full_name = (body.full_name ?? '').trim()
    const password = body.password ?? ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Email tidak valid' }, 400)
    if (!full_name) return json({ error: 'Nama wajib diisi' }, 400)
    if (password.length < 8) return json({ error: 'Password minimal 8 karakter' }, 400)
    if (!ROLES.includes(body.role)) return json({ error: 'Peran tidak valid' }, 400)

    const { data: created, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { full_name }, app_metadata: { created_by_admin: true },
    })
    if (error || !created.user) {
      const msg = error?.message ?? 'Gagal membuat akun'
      return json({ error: /already/i.test(msg) ? 'Email ini sudah terdaftar' : msg }, 400)
    }
    const { error: insErr } = await asCaller.from('app_users').insert({
      auth_user_id: created.user.id, full_name, role: body.role, is_active: true, email, phone: body.phone?.trim() || null,
    })
    if (insErr) {
      await admin.auth.admin.deleteUser(created.user.id)
      return json({ error: insErr.message }, 400)
    }
    return json({ ok: true })
  }

  if (body.action === 'reset_password') {
    if ((body.password ?? '').length < 8) return json({ error: 'Password minimal 8 karakter' }, 400)
    const { data: target } = await admin.from('app_users').select('id, full_name, is_superadmin').eq('auth_user_id', body.auth_user_id).maybeSingle()
    if (!target || (target.is_superadmin && !me.is_superadmin)) return json({ error: 'Pengguna tidak ditemukan' }, 404)
    const { error } = await admin.auth.admin.updateUserById(body.auth_user_id, { password: body.password })
    if (error) return json({ error: error.message }, 400)
    await admin.from('audit_log').insert({
      user_id: me.id, user_name: me.full_name, action: 'update', table_name: 'app_users', record_id: target.id,
      label: target.full_name, changes: { password: ['(lama)', '(diganti oleh Owner)'] },
    })
    return json({ ok: true })
  }

  return json({ error: 'Aksi tidak dikenal' }, 400)
})
