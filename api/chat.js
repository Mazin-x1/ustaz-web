const { getUser, saveUser, loadBook, turn, wrap } = require('../lib/core.js');
module.exports = wrap(async (b, res) => {
  const u = await getUser(b.owner);
  const book = await loadBook(b.owner, u.book);
  if (!book) return res.json({ error: 'nobook' });
  const text = String(b.text || '').slice(0, 4000);
  const action = ['study', 'quiz', 'feynman', 'summary', 'hint'].includes(b.action) ? b.action : null;
  if (!action && !text.trim()) return res.json({ error: 'empty' });
  const reply = await turn(u, book, action, text);
  await saveUser(b.owner, u);
  res.json({ reply, mastery: u.mastery });
});
