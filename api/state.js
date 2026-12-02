const { getUser, listBooks, listChats, wrap } = require('../lib/core.js');
module.exports = wrap(async (b, res) => {
  const [u, books, chats] = await Promise.all([getUser(b.owner), listBooks(b.owner), listChats(b.owner)]);
  res.json({ books, chats, user: { lang: u.lang, profile: u.profile }, account: b.account ? { email: b.account.email } : null });
});
