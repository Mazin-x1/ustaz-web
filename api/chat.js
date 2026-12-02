const crypto = require('crypto');
const { getChat, saveChat, loadBook, runPending, wrap } = require('../lib/core.js');
const STALE = 75000;
module.exports = wrap(async (b, res) => {
  const own = b.owner;
  const c = await getChat(own, b.chatId);
  if (!c) return res.status(404).json({ error: 'nochat' });
  const rid = /^[a-z0-9]{6,40}$/.test(b.reqId || '') ? b.reqId : crypto.randomBytes(8).toString('hex');
  // Retry of a request that is already stored: never duplicate it.
  const at = (c.log || []).findIndex(m => m.role === 'user' && m.rid === rid);
  if (at >= 0) {
    if (c.pending && c.pending.rid === rid) return res.json({ pending: true });
    const a = c.log[at + 1];
    return res.json(a ? { reply: a.content, mastery: c.mastery, title: c.title, failed: !!a.failed } : { error: 'fail' });
  }
  if (c.pending && Date.now() - (c.pending.beat || c.pending.ts) < STALE) return res.json({ error: 'busy' });
  const book = await loadBook(own, c.book);
  if (!book) return res.json({ error: 'nobook' });
  const text = String(b.text || '').slice(0, 4000);
  const action = ['study', 'quiz', 'feynman', 'summary', 'hint'].includes(b.action) ? b.action : null;
  if (!action && !text.trim()) return res.json({ error: 'empty' });
  const label = String(b.label || '').slice(0, 60);
  // 1) Save the user's message first, marked as pending.
  c.log = (c.log || []).concat([{ role: 'user', content: text || label || action, rid, ts: Date.now() }]).slice(-200);
  c.pending = { rid, ts: Date.now(), text, action };
  if (!c.title) c.title = (text || label || book.title).replace(/\s+/g, ' ').slice(0, 48);
  await saveChat(own, b.chatId, c);
  // 2) Generate and save the answer. This keeps running on the server even if the browser disconnects.
  const done = await runPending(own, b.chatId);
  const a = done && done.log[done.log.length - 1];
  if (!a || a.role !== 'assistant') return res.json({ pending: true });
  res.json({ reply: a.content, mastery: done.mastery, title: done.title, failed: !!a.failed });
});
