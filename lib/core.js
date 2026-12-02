// Shared engine for the Ustaz web app (Vercel serverless). Zero dependencies.
const KB = require('./kb.js');
const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const GKEY = process.env.GEMINI_API_KEY || '';
// Free-tier quotas are per model and Google returns 503/429 often, so fall through a list of models.
const MODELS = [process.env.GEMINI_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3-flash-preview', 'gemini-flash-latest'].filter(Boolean);

// ---------- Supabase (PostgREST) ----------
async function sb(method, p, body, extra) {
  if (!SB_URL || !SB_KEY) throw new Error('Supabase env vars missing');
  const r = await fetch(SB_URL + '/rest/v1' + p, { method, headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json', ...(extra || {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text();
  if (!r.ok) throw new Error(`supabase ${method} ${p.split('?')[0]}: ${r.status} ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : null;
}
const OWNER_RE = /^[a-f0-9]{24}$/;
const newUser = () => ({ lang: 'ar', mode: 'free', book: null, pos: {}, mastery: {}, profile: {}, history: [], lastTopic: '' });
async function getUser(owner) {
  const rows = await sb('GET', `/ustaz_users?chat_id=eq.${owner}&select=data`);
  return { ...newUser(), ...((rows[0] && rows[0].data) || {}) };
}
const saveUser = (owner, u) => sb('POST', '/ustaz_users', [{ chat_id: owner, data: u, updated_at: new Date().toISOString() }], { Prefer: 'resolution=merge-duplicates,return=minimal' });
const CHAT_RE = /^[a-f0-9]{10}$/;
const chatKey = (o, id) => `${o}:c:${id}`;
const newChat = () => ({ title: '', book: null, pos: {}, mastery: {}, history: [], log: [], mode: 'free', lastTopic: '' });
async function getChat(owner, id) {
  if (!CHAT_RE.test(id || '')) return null;
  const rows = await sb('GET', `/ustaz_users?chat_id=eq.${chatKey(owner, id)}&select=data`);
  return rows[0] ? { ...newChat(), ...rows[0].data } : null;
}
const saveChat = (owner, id, data) => sb('POST', '/ustaz_users', [{ chat_id: chatKey(owner, id), data, updated_at: new Date().toISOString() }], { Prefer: 'resolution=merge-duplicates,return=minimal' });
const delChat = (owner, id) => sb('DELETE', `/ustaz_users?chat_id=eq.${chatKey(owner, id)}`);
const listChats = async owner => (await sb('GET', `/ustaz_users?chat_id=like.${owner}:c:*&select=chat_id,title:data->>title,book:data->>book,updated_at&order=updated_at.desc&limit=200`)).map(r => ({ id: r.chat_id.split(':c:')[1], title: r.title || '', book: r.book || null, updated: r.updated_at }));
const listBooks = owner => sb('GET', `/ustaz_books?id=like.${owner}*&select=id,title,pages&order=created_at.desc`);

// ---------- book cache + BM25 ----------
const cache = new Map();
const tok = s => (s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []);
function buildIndex(book) {
  const df = {}; let total = 0;
  for (const c of book.chunks) { c.tf = {}; const w = tok(c.text); c.len = w.length; total += w.length; for (const t of w) c.tf[t] = (c.tf[t] || 0) + 1; for (const t in c.tf) df[t] = (df[t] || 0) + 1; }
  book.df = df; book.avg = total / Math.max(1, book.chunks.length);
}
async function loadBook(owner, id) {
  if (!id || !id.startsWith(owner)) return null;
  if (cache.has(id)) return cache.get(id);
  const meta = await sb('GET', `/ustaz_books?id=eq.${id}&select=id,title,pages`);
  if (!meta[0]) return null;
  const chunks = [];
  for (let off = 0; ; off += 1000) {
    const rows = await sb('GET', `/ustaz_chunks?book_id=eq.${id}&select=page,text&order=idx&limit=1000&offset=${off}`);
    chunks.push(...rows); if (rows.length < 1000) break;
  }
  const book = { id, title: meta[0].title, pages: meta[0].pages, chunks };
  buildIndex(book);
  if (cache.size > 6) cache.delete(cache.keys().next().value);
  cache.set(id, book);
  return book;
}
const dropCache = id => cache.delete(id);
function search(book, query, k = 6) {
  const q = [...new Set(tok(query))]; const N = book.chunks.length;
  return book.chunks.map(c => {
    let s = 0;
    for (const t of q) { const f = c.tf[t]; if (!f) continue; const idf = Math.log(1 + (N - book.df[t] + 0.5) / (book.df[t] + 0.5)); s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * c.len / book.avg)); }
    return { c, s };
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, k).map(x => ({ page: x.c.page, text: x.c.text }));
}
function section(book, startPage, maxChars = 6500) {
  const out = []; let n = 0, last = startPage;
  for (const c of book.chunks) { if (c.page < startPage) continue; if (n + c.text.length > maxChars && out.length) break; out.push({ page: c.page, text: c.text }); n += c.text.length; last = c.page; }
  return { chunks: out, next: last + 1, done: !out.length };
}

// ---------- LLM ----------
const MODE_HINT = {
  explain: 'MODE: EXPLAIN. Teach the topic the student asked about, step by step, then ask one check question.',
  study: 'MODE: STUDY. Teach the provided section as a lesson: big picture, key points, one example, one-line takeaway, then one check question.',
  quiz: 'MODE: QUIZ. Ask ONE question at a time based on the excerpts. If the student just answered, evaluate it first (with the score tag), then ask the next question.',
  feynman: 'MODE: FEYNMAN. Ask the student to explain a concept back in their own words (pick one from the excerpts if none named). If they already explained, analyze the gaps (with the score tag) and fix them.',
  summary: 'MODE: SUMMARY. Give a concise structured summary, key terms, and 3 recall questions.',
  free: 'MODE: FREE. Answer the question using the book first, teaching well. If the student is answering your last question, evaluate it (with the score tag).'
};
async function gemini(system, history) {
  if (!GKEY) throw new Error('nokey');
  const contents = history.slice(-14).map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: String(m.content).slice(0, 4000) }] }));
  while (contents.length && contents[0].role !== 'user') contents.shift();
  let last = ''; const t0 = Date.now(); const dead = {};
  for (let attempt = 0; attempt < 3; attempt++) for (const model of MODELS) {
    if (dead[model] || Date.now() - t0 > 46000) continue;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GKEY },
        signal: AbortSignal.timeout(Math.max(3000, Math.min(14000, 52000 - (Date.now() - t0)))),
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { temperature: 0.6, maxOutputTokens: 4000 } })
      });
      const j = await r.json();
      if (!r.ok) { last = `${model}: ${j.error && j.error.message}`; if (r.status === 429 || r.status === 404) dead[model] = 1; continue; }
      const text = ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join('');
      if (text) return text; last = model + ': empty';
    } catch (e) { last = e.message; }
    if (attempt < 2) await new Promise(r => setTimeout(r, 1200));
  }
  throw new Error(last);
}
function systemPrompt(u, book, mode, ctx) {
  const p = u.profile || {};
  const prof = [p.level && `Student level: ${p.level}`, p.goal && `Student goal: ${p.goal}`, p.notes && `Extra info about the student: ${p.notes}`].filter(Boolean).join('\n');
  const weak = Object.entries(u.mastery).filter(([, v]) => v.score < 60).map(([k, v]) => `${k} (${v.score})`).slice(0, 8).join(', ');
  const ex = ctx.map(c => `[p. ${c.page}]\n${c.text}`).join('\n\n---\n\n');
  return [KB, `\n# CURRENT SESSION\nBook: "${book.title}" (${book.pages} pages)\nReply language: ${u.lang === 'ar' ? 'Arabic' : 'English'}`, prof, weak && `Weak topics so far: ${weak}`, MODE_HINT[mode], `\n# BOOK EXCERPTS (only source of book facts)\n${ex || '(none matched; say so and ask which part of the book)'}`].filter(Boolean).join('\n');
}
// Cross-language retrieval: an Arabic question over an English book (or the reverse) shares no words, so
// ask a fast model for keywords in the book's language and search with those too.
const AR = /[\u0600-\u06FF]/g, LAT = /[A-Za-z]/g;
async function keywords(book, text) {
  const sample = book.chunks.slice(0, 6).map(c => c.text).join(' ');
  const bookAr = (sample.match(AR) || []).length > (sample.match(LAT) || []).length;
  const qAr = (text.match(AR) || []).length > (text.match(LAT) || []).length;
  if (bookAr === qAr) return '';
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GKEY }, signal: AbortSignal.timeout(6000),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: `Give 6-10 search keywords in ${bookAr ? 'Arabic' : 'English'} (single words, space separated, no punctuation) for this student question, to search a textbook:\n${text.slice(0, 300)}` }] }], generationConfig: { temperature: 0, maxOutputTokens: 60 } })
    });
    const j = await r.json();
    return ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join(' ').replace(/[^\p{L}\p{N} ]/gu, ' ').slice(0, 200);
  } catch { return ''; }
}
async function teach(u, book, mode, userText, ctxOverride) {
  u.mode = mode;
  let ctx = ctxOverride;
  if (!ctx) {
    const kw = await keywords(book, userText + ' ' + (u.lastTopic || ''));
    ctx = search(book, userText + ' ' + (u.lastTopic || '') + ' ' + kw, 6);
    if (!ctx.length) ctx = section(book, Math.max(1, (u.pos[book.id] || 2) - 1), 3000).chunks;
  }
  u.history.push({ role: 'user', content: userText });
  let out;
  try { out = await gemini(systemPrompt(u, book, mode, ctx), u.history); }
  catch (e) { u.history.pop(); throw e; }
  for (const m of out.matchAll(/\[\[score:(\d{1,3})\|([^\]]+)\]\]/g)) { const k = m[2].trim().slice(0, 60); const s = Math.min(100, +m[1]); const old = u.mastery[k]; u.mastery[k] = { score: old ? Math.round(old.score * 0.4 + s * 0.6) : s, n: (old ? old.n : 0) + 1 }; u.lastTopic = k; }
  out = out.replace(/\[\[score:[^\]]*\]\]/g, '').trim();
  u.history.push({ role: 'assistant', content: out }); if (u.history.length > 30) u.history = u.history.slice(-30);
  return out;
}
function detectIntent(text) {
  const x = text.trim().toLowerCase();
  if (x.length > 45) return null;
  if (/(اختبرني|اختبار|امتحني|quiz|test me|اسألني|ask me (a )?question)/.test(x)) return 'quiz';
  if (/(لخص|ملخص|summar)/.test(x)) return 'summary';
  if (/(اشرحها بكلامك|هشرحها|teach it back|let me explain|feynman)/.test(x)) return 'feynman';
  if (/^(كمل|يلا|نكمل|التالي|الجاي|القسم الجاي|ذاكرلي|ذاكر|ابدأ|ابدا|next|continue|go on|start|study|let'?s (start|go|study))(\s|$)/.test(x)) return 'study';
  return null;
}
// One chat turn. action: study | quiz | feynman | summary | hint | (none = free text)
async function turn(u, book, action, text) {
  const act = action || (book && text && detectIntent(text));
  if (act === 'study') {
    const pos = u.pos[book.id] || 1; const s = section(book, pos);
    if (s.done) { u.pos[book.id] = 1; return u.lang === 'ar' ? 'خلصنا الكتاب كله 🎉 جرب تختبرني أو اطلب ملخص.' : 'We finished the whole book 🎉 Try a quiz or a summary.'; }
    u.pos[book.id] = s.next; u.history = [];
    return teach(u, book, 'study', `Teach me the next section of the book (pages ${s.chunks[0].page}-${s.chunks[s.chunks.length - 1].page}).`, s.chunks);
  }
  if (act === 'quiz') {
    const weak = Object.entries(u.mastery).sort((a, b) => a[1].score - b[1].score)[0];
    let ctx; if (weak && weak[1].score < 70) ctx = search(book, weak[0], 4);
    if (!ctx || !ctx.length) { const seen = u.pos[book.id] || 1; const p = Math.max(1, Math.floor(Math.random() * Math.max(1, Math.min(seen, book.pages)))); ctx = section(book, p, 3500).chunks; }
    u.history = []; return teach(u, book, 'quiz', 'Quiz me. Ask the first question.', ctx);
  }
  if (act === 'feynman') { u.history = []; const arg = text && text.length < 60 && !detectIntent(text) ? text : ''; return teach(u, book, 'feynman', arg ? `Ask me to explain this back: ${arg}` : 'Pick a key concept and ask me to explain it back.', search(book, arg || 'main idea concept', 4)); }
  if (act === 'summary') { const s = section(book, Math.max(1, (u.pos[book.id] || 2) - 3), 6500); u.history = []; return teach(u, book, 'summary', 'Summarize what I studied so far.', s.chunks); }
  if (act === 'hint') return teach(u, book, 'quiz', 'Give me a hint for your last question, without the answer.');
  const mode = ['quiz', 'feynman'].includes(u.mode) ? u.mode : 'free';
  return teach(u, book, mode, text);
}

// ---------- durable turn: the reply is generated and saved server-side, so it never depends on the browser staying open ----------
const FAIL_MSG = { ar: 'حصلت مشكلة وأنا بجهز الرد. ابعت رسالتك تاني.', en: 'Something went wrong while I was preparing the reply. Please send your message again.' };
async function runPending(owner, chatId) {
  const [user, c0] = await Promise.all([getUser(owner), getChat(owner, chatId)]);
  if (!c0 || !c0.pending) return null;
  const p = c0.pending; let reply = null, failed = false;
  try {
    const book = await loadBook(owner, c0.book);
    if (!book) throw new Error('nobook');
    const u = { ...c0, lang: user.lang, profile: user.profile };
    reply = await turn(u, book, p.action, p.text);
    var res = { pos: u.pos, mastery: u.mastery, history: u.history, mode: u.mode, lastTopic: u.lastTopic };
  } catch (e) { console.error('turn failed', e.message); failed = true; if (e.message === 'nokey') reply = null; }
  const c = (await getChat(owner, chatId)) || c0;   // re-read so renames or other edits are not overwritten
  if (!c.pending || c.pending.rid !== p.rid) return c;  // someone else already finished it
  if (res) Object.assign(c, res);
  c.log = (c.log || []).concat([{ role: 'assistant', content: failed ? (FAIL_MSG[user.lang] || FAIL_MSG.ar) : reply, rid: p.rid, ts: Date.now(), ...(failed ? { failed: true } : {}) }]).slice(-200);
  c.pending = null;
  await saveChat(owner, chatId, c);
  return c;
}
function body(req) { return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); }
const authCache = new Map();
async function verifyToken(tok) {
  const hit = authCache.get(tok); if (hit && hit.exp > Date.now()) return hit.u;
  const r = await fetch(SB_URL + '/auth/v1/user', { headers: { apikey: SB_KEY, Authorization: 'Bearer ' + tok } });
  if (!r.ok) return null;
  const j = await r.json(); if (!j || !j.id) return null;
  const u = { id: j.id, email: j.email, owner: 'u' + String(j.id).replace(/-/g, '') };
  if (authCache.size > 200) authCache.clear();
  authCache.set(tok, { u, exp: Date.now() + 60000 });
  return u;
}
const bearer = req => { const m = /^Bearer (.+)$/.exec(req.headers.authorization || ''); return m ? m[1] : ''; };
const wrap = fn => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try {
    const b = body(req); const tk = bearer(req);
    if (tk) { const u = await verifyToken(tk); if (!u) return res.status(401).json({ error: 'auth' }); b.owner = u.owner; b.account = u; }
    else if (!/^[a-f0-9]{24}$/.test(b.owner || '')) return res.status(400).json({ error: 'bad owner' });
    await fn(b, res);
  }
  catch (e) { console.error(e.message); res.status(500).json({ error: e.message === 'nokey' ? 'nokey' : 'fail', detail: String(e.message).slice(0, 160) }); }
};
module.exports = { runPending, FAIL_MSG, SB_URL, SB_KEY, verifyToken, bearer, body, sb, getUser, saveUser, getChat, saveChat, delChat, listChats, newChat, CHAT_RE, listBooks, loadBook, dropCache, turn, wrap, newUser };
