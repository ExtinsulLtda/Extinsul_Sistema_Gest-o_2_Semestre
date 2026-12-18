// Aplicação Express (sem listen): usada pelo servidor Node (server.js) e pelo Cloudflare Worker (src/worker.js)
const express = require('express');
const auth = require('../api/auth');

const app = express();
app.disable('x-powered-by');

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob: https://vlibras.gov.br https://*.vlibras.gov.br https://cdn.jsdelivr.net https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com https://vlibras.gov.br https://*.vlibras.gov.br https://cdn.jsdelivr.net",
  "font-src 'self' data: https://fonts.gstatic.com https://vlibras.gov.br https://*.vlibras.gov.br https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' blob: data: https://viacep.com.br https://vlibras.gov.br https://*.vlibras.gov.br https://cdn.jsdelivr.net https://*.tile.openstreetmap.org https://unpkg.com http://localhost:3000 http://127.0.0.1:3000",
  "worker-src 'self' blob:",
  "media-src 'self' blob: data: https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP_HEADER);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').toLowerCase();
  if (req.secure || proto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Leitor de JSON próprio (express.json depende do iconv-lite, que não carrega no Workers). Fotos chegam em base64.
const LIMITE = 1024 * 1024;
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) { req.body = {}; return next(); }
  const partes = [];
  let tam = 0, estourou = false;
  req.on('data', (c) => {
    tam += c.length;
    if (tam > LIMITE) { estourou = true; return; }
    partes.push(c);
  });
  req.on('error', next);
  req.on('end', () => {
    if (estourou) return res.status(413).json({ erro: 'Requisição muito grande.' });
    const txt = Buffer.concat(partes).toString('utf8');
    if (!txt.trim()) { req.body = {}; return next(); }
    try { req.body = JSON.parse(txt); next(); } catch { res.status(400).json({ erro: 'JSON inválido.' }); }
  });
});

// CORS apenas para o Live Server do VS Code (desenvolvimento) e APP_URL configurada
const ORIGENS_DEV = ['http://localhost:5500', 'http://127.0.0.1:5500', 'http://localhost:5501', 'http://127.0.0.1:5501'];
function origemEhPermitida(origem, req) {
  if (!origem) return false;
  let parsed;
  try { parsed = new URL(origem).origin; } catch { return false; }
  if (ORIGENS_DEV.includes(parsed)) return true;
  if (process.env.APP_URL) {
    try {
      if (parsed === new URL(process.env.APP_URL).origin) return true;
    } catch {
      if (parsed === String(process.env.APP_URL).replace(/\/+$/, '')) return true;
    }
  }
  const host = req && req.headers ? String(req.headers.host || '').trim() : '';
  if (host) {
    if (parsed === `http://${host}` || parsed === `https://${host}`) return true;
  }
  return false;
}

app.use('/api', (req, res, next) => {
  if (req.headers && req.headers.origin) {
    const origem = req.headers.origin;
    const crossPermitida = ORIGENS_DEV.includes(origem)
      || (process.env.APP_URL && origem === String(process.env.APP_URL).replace(/\/+$/, ''));
    if (crossPermitida) {
      res.setHeader('Access-Control-Allow-Origin', origem);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Vary', 'Origin');
    }
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Proteção CSRF para mutações autenticadas ou fluxos de API com cookie HttpOnly
app.use('/api', (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const xrw = String(req.headers['x-requested-with'] || '');
  if (xrw !== 'ExtinsulFetch') {
    return res.status(403).json({ erro: 'Cabeçalho de proteção CSRF ausente ou inválido.' });
  }
  const origemHeader = req.headers.origin || req.headers.referer;
  if (origemHeader && !origemEhPermitida(origemHeader, req)) {
    return res.status(403).json({ erro: 'Origem da requisição não autorizada.' });
  }
  next();
});

// Gancho opcional de preparação (o Worker define app.locals.preparar para migrar o banco na 1ª requisição)
app.use('/api', (_req, _res, next) => {
  if (!app.locals.preparar) return next();
  app.locals.preparar().then(() => next(), next);
});

app.use('/api', auth.router);
app.use('/api/gerente', require('../api/gerente'));
app.use('/api/operador', require('../api/operador'));
app.use('/api/motorista', require('../api/motorista'));
app.use('/api', (_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));

// Garante que qualquer erro inesperado em /api sempre retorne JSON estruturado (nunca HTML 500)
app.use('/api', (err, _req, res, _next) => {
  console.error('[api:erro]', err && err.stack ? err.stack : err);
  if (res.headersSent) return;
  const status = Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  const msg = status < 500 && err && err.message
    ? err.message
    : 'Erro interno ao processar a requisição no servidor.';
  res.status(status).json({ erro: msg });
});

module.exports = app;
