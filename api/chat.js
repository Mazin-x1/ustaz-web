const { getUser, getChat, saveChat, loadBook, turn, wrap } = require('../lib/core.js');
module.exports = wrap(async (b, res) => {
  const [user, c] = await Promise.all([getUser(b.owner), getChat(b.owner, b.chatId)]);
  if (!c) return res.status(404).json({ error: 'nochat' });
  const book = await loadBook(b.owner, c.book);
  if (!book) return res.json({ error: 'nobook' });
  const text = String(b.text || '').slice(0, 4000);
  const action = ['study', 'quiz', 'feynman', 'summary', 'hint'].includes(b.action) ? b.action : null;
  if (!action && !text.trim()) return res.json({ error: 'empty' });
  const u = { ...c, lang: user.lang, profile: user.profile };
  const reply = await turn(u, book, action, text);
  const label = String(b.label || '').slice(0, 60);
  c.pos = u.pos; c.mastery = u.mastery; c.history = u.history; c.mode = u.mode; c.lastTopic = u.lastTopic;
  c.log = (c.log || []).concat([{ role: 'user', content: text || label || action }, { role: 'assistant', content: reply }]).slice(-200);
  if (!c.title) c.title = (text || label || book.title).replace(/\s+/g, ' ').slice(0, 48);
  await saveChat(b.owner, b.chatId, c);
  res.json({ reply, mastery: c.mastery, title: c.title });
});
