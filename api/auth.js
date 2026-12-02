const { SB_URL, SB_KEY, verifyToken, bearer, body, sb } = require('../lib/core.js');
const H = { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const fail = (res, code, error) => res.status(code).json({ error });
const session = j => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600), email: j.user && j.user.email });
async function token(grant, payload) {
  const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: H, body: JSON.stringify(payload) });
  return { ok: r.ok, j: await r.json().catch(() => ({})) };
}
// Move guest chats, books and settings onto the signed-in account.
async function claim(owner, guest) {
  if (!/^[a-f0-9]{24}$/.test(guest || '')) return { chats: 0, books: 0 };
  let nb = 0, nc = 0; const map = {};
  const books = await sb('GET', `/ustaz_books?id=like.${guest}*&select=*`);
  for (const bk of books) {
    const nid = owner + bk.id.slice(guest.length); map[bk.id] = nid;
    await sb('POST', '/ustaz_books', [{ ...bk, id: nid }], { Prefer: 'resolution=merge-duplicates,return=minimal' });
    await sb('PATCH', `/ustaz_chunks?book_id=eq.${bk.id}`, { book_id: nid }, { Prefer: 'return=minimal' });
    await sb('DELETE', `/ustaz_books?id=eq.${bk.id}`); nb++;
  }
  const chats = await sb('GET', `/ustaz_users?chat_id=like.${guest}:c:*&select=chat_id,data,updated_at`);
  for (const c of chats) {
    const d = { ...c.data }; if (d.book && map[d.book]) d.book = map[d.book];
    if (d.pos) { const p = {}; for (const k in d.pos) p[map[k] || k] = d.pos[k]; d.pos = p; }
    if (d.mastery) { const m = {}; for (const k in d.mastery) m[k] = d.mastery[k]; d.mastery = m; }
    await sb('POST', '/ustaz_users', [{ chat_id: owner + ':c:' + c.chat_id.split(':c:')[1], data: d, updated_at: c.updated_at }], { Prefer: 'resolution=merge-duplicates,return=minimal' });
    await sb('DELETE', `/ustaz_users?chat_id=eq.${encodeURIComponent(c.chat_id)}`); nc++;
  }
  const mine = await sb('GET', `/ustaz_users?chat_id=eq.${owner}&select=chat_id`);
  const prof = await sb('GET', `/ustaz_users?chat_id=eq.${guest}&select=data`);
  if (prof[0]) { if (!mine[0]) await sb('POST', '/ustaz_users', [{ chat_id: owner, data: prof[0].data, updated_at: new Date().toISOString() }], { Prefer: 'return=minimal' }); await sb('DELETE', `/ustaz_users?chat_id=eq.${guest}`); }
  return { chats: nc, books: nb };
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return fail(res, 405, 'POST only');
  try {
    const b = body(req); const email = String(b.email || '').trim().toLowerCase(), password = String(b.password || '');
    if (b.action === 'signup') {
      if (!EMAIL_RE.test(email)) return fail(res, 400, 'email');
      if (password.length < 8 || password.length > 72) return fail(res, 400, 'weak');
      const r = await fetch(SB_URL + '/auth/v1/admin/users', { method: 'POST', headers: H, body: JSON.stringify({ email, password, email_confirm: true }) });
      if (!r.ok) { const j = await r.json().catch(() => ({})); return fail(res, 400, /regist|exist/i.test(JSON.stringify(j)) ? 'exists' : 'fail'); }
    }
    if (b.action === 'signup' || b.action === 'signin') {
      if (!EMAIL_RE.test(email) || !password) return fail(res, 400, 'invalid');
      const t = await token('password', { email, password });
      if (!t.ok) return fail(res, 400, 'invalid');
      return res.json(session(t.j));
    }
    if (b.action === 'refresh') {
      const t = await token('refresh_token', { refresh_token: String(b.refresh_token || '') });
      if (!t.ok) return fail(res, 401, 'auth');
      return res.json(session(t.j));
    }
    if (b.action === 'claim') {
      const tk = bearer(req); const u = tk && await verifyToken(tk); if (!u) return fail(res, 401, 'auth');
      return res.json(await claim(u.owner, b.guest));
    }
    fail(res, 400, 'action');
  } catch (e) { console.error(e.message); fail(res, 500, 'fail'); }
};
