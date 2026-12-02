const { getUser, listBooks, wrap } = require('../lib/core.js');
module.exports = wrap(async (b, res) => {
  const [u, books] = await Promise.all([getUser(b.owner), listBooks(b.owner)]);
  if (u.book && !books.find(x => x.id === u.book)) u.book = null;
  res.json({ books, user: { lang: u.lang, book: u.book, mastery: u.mastery, profile: u.profile, history: u.history.slice(-30), pos: u.pos } });
});
