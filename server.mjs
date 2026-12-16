import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { BALANCE_ID, discover, inspect } from './public/horizon.mjs';
import demo from './public/demo.json' with { type: 'json' };

const files = new Map([['/', 'index.html'], ['/app.mjs', 'app.mjs'], ['/style.css', 'style.css'], ['/windows.mjs', 'windows.mjs']]);
const types = { html: 'text/html', css: 'text/css', mjs: 'text/javascript' };
const port = Number(process.env.PORT || 4317);
createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  function send(status, body, type = 'application/json') {
    res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  }
  if (req.method !== 'GET') return send(405, { error: 'Read only.' });
  try {
    const file = files.get(req.url);
    if (file) return send(200, await readFile(new URL('./public/' + file, import.meta.url)), types[file.split('.').pop()]);
    // Keep the loopback app same-origin. Static hosts serve public/horizon.mjs directly.
    if (req.url === '/horizon.mjs') return send(200, await readFile(new URL('./local-api.mjs', import.meta.url)), types.mjs);
    if (req.url === '/demo.json') return send(200, demo);
    if (req.url === '/api/testnet') return send(200, await discover());
    const id = req.url.slice('/api/testnet/'.length);
    if (req.url.startsWith('/api/testnet/') && BALANCE_ID.test(id)) return send(200, await inspect(id));
    send(404, { error: 'Not found.' });
  } catch (error) {
    send(502, { error: error.name === 'TimeoutError' ? 'Testnet request timed out.' : error.message });
  }
}).listen(port, '127.0.0.1', () => console.log(`Claimloom · http://127.0.0.1:${port}`));
