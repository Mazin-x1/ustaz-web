const crypto = require('crypto');
const { getChat, saveChat, delChat, loadBook, newChat, CHAT_RE, wrap } = require('../lib/core.js');
const view = (id, c) => ({ id, title: c.title, book: c.book, mastery: c.mastery, pos: c.pos, log: (c.log || []).slice(-200) });
module.exports = wrap(async (b, res) => {
  const own = b.owner;
  const okBook = async id => { if (id == null || id === '') return null; const bk = await loadBook(own, id); if (!bk) throw new Error('nobook'); return bk.id; };
  if (b.action === 'create') {
    const id = crypto.randomBytes(5).toString('hex'); const c = newChat(); c.book = await okBook(b.book);
    await saveChat(own, id, c); return res.json({ chat: view(id, c) });
  }
  if (!CHAT_RE.test(b.id || '')) return res.status(400).json({ error: 'bad' });
  if (b.action === 'delete') { await delChat(own, b.id); return res.json({ ok: true }); }
  const c = await getChat(own, b.id); if (!c) return res.status(404).json({ error: 'nochat' });
  if (b.action === 'get') return res.json({ chat: view(b.id, c) });
  if (b.action === 'rename') { c.title = String(b.title || '').trim().slice(0, 80); await saveChat(own, b.id, c); return res.json({ ok: true, title: c.title }); }
  if (b.action === 'setbook') { c.book = await okBook(b.book); c.history = []; c.lastTopic = ''; await saveChat(own, b.id, c); return res.json({ chat: view(b.id, c) }); }
  res.status(400).json({ error: 'action' });
});
