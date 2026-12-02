// Local dev server: node dev.js  (reads .env, serves public/ and api/*)
const http = require('http'), fs = require('fs'), path = require('path');
try { for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } } catch {}
http.createServer((req, res) => {
  res.status = c => { res.statusCode = c; return res; };
  res.json = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
  const u = req.url.split('?')[0];
  if (u.startsWith('/api/')) {
    let b = ''; req.on('data', d => b += d); req.on('end', () => { req.body = b ? JSON.parse(b) : {}; require('./api/' + u.slice(5) + '.js')(req, res); });
  } else { const f = path.join(__dirname, 'public', u === '/' ? 'index.html' : u); fs.readFile(f, (e, d) => { if (e) { res.statusCode = 404; return res.end('nf'); } if (f.endsWith('.html')) res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(d); }); }
}).listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
