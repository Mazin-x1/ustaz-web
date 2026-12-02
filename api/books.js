const crypto = require('crypto');
const { sb, getUser, saveUser, loadBook, dropCache, wrap } = require('../lib/core.js');
const clean = s => String(s || '').replace(/\u0000/g, '');
module.exports = wrap(async (b, res) => {
  const own = b.owner;
  const mine = id => typeof id === 'string' && id.startsWith(own) && /^[a-f0-9]+$/.test(id);
  if (b.action === 'start') {
    const id = own + crypto.randomBytes(5).toString('hex');
    await sb('POST', '/ustaz_books', [{ id, title: clean(b.title).slice(0, 120) || 'Book', pages: 0, chunk_count: 0 }], { Prefer: 'return=minimal' });
    return res.json({ id });
  }
  if (b.action === 'add') {
    if (!mine(b.id) || !Array.isArray(b.chunks) || b.chunks.length > 500) return res.status(400).json({ error: 'bad' });
    const rows = b.chunks.map((c, j) => ({ book_id: b.id, idx: (+b.start || 0) + j, page: Math.max(1, +c.page | 0), text: clean(c.text).slice(0, 4000) }));
    await sb('POST', '/ustaz_chunks', rows, { Prefer: 'resolution=merge-duplicates,return=minimal' });
    return res.json({ ok: true });
  }
  if (b.action === 'finish') {
    if (!mine(b.id)) return res.status(400).json({ error: 'bad' });
    await sb('PATCH', `/ustaz_books?id=eq.${b.id}`, { pages: +b.pages | 0, chunk_count: +b.count | 0 });
    dropCache(b.id);
    const u = await getUser(own); u.book = b.id; u.history = []; u.lastTopic = ''; await saveUser(own, u);
    return res.json({ ok: true });
  }
  if (b.action === 'use') {
    if (!mine(b.id)) return res.status(400).json({ error: 'bad' });
    const bk = await loadBook(own, b.id); if (!bk) return res.status(404).json({ error: 'nobook' });
    const u = await getUser(own); u.book = b.id; u.history = []; u.lastTopic = ''; await saveUser(own, u);
    return res.json({ ok: true });
  }
  if (b.action === 'delete') {
    if (!mine(b.id)) return res.status(400).json({ error: 'bad' });
    await sb('DELETE', `/ustaz_books?id=eq.${b.id}`); dropCache(b.id);
    const u = await getUser(own); if (u.book === b.id) { u.book = null; u.history = []; } await saveUser(own, u);
    return res.json({ ok: true });
  }
  if (b.action === 'settings') {
    const u = await getUser(own);
    if (b.lang === 'ar' || b.lang === 'en') u.lang = b.lang;
    if (b.profile && typeof b.profile === 'object') for (const k of ['level', 'goal', 'notes']) if (typeof b.profile[k] === 'string') u.profile[k] = b.profile[k].slice(0, 300);
    if (b.reset) { u.history = []; }
    await saveUser(own, u); return res.json({ ok: true });
  }
  res.status(400).json({ error: 'action' });
});
