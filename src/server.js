require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const expressLayouts = require('express-ejs-layouts');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const cookieParser = require('cookie-parser');

const { createLink, getLink, recordClick, markUsedOnce, setDisabled, deleteLink, getStats, listLinks } = require('./db');
const { generateCode, isValidAlias } = require('./shortener');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const RATE_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000);
const RATE_MAX = Number(process.env.RATE_LIMIT_MAX || 30);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');

app.use(helmet());
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use('/public', express.static(path.join(__dirname, '..', 'public')));

const limiter = rateLimit({ windowMs: RATE_WINDOW_MS, max: RATE_MAX, standardHeaders: true, legacyHeaders: false });

function safeURL(u) {
  try {
    const url = new URL(u);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url.toString();
  } catch { return null; }
}

function ipFrom(req) {
  const h = req.headers['x-forwarded-for'];
  const forwarded = Array.isArray(h) ? h[0] : (h || '').split(',')[0].trim();
  return forwarded || req.ip || req.connection?.remoteAddress || '';
}

function hashIP(ip) {
  const salt = ADMIN_KEY || 'v1-anon-salt';
  return crypto.createHash('sha256').update(ip + '|' + salt).digest('hex').slice(0, 24);
}

function requireAdmin(req, res, next) {
  const key = req.query.key || req.headers['x-admin-key'];
  if (!ADMIN_KEY || key === ADMIN_KEY) return next();
  return res.status(401).send('Unauthorized: provide correct admin key.');
}

app.get('/', (req, res) => {
  res.render('index', { baseUrl: BASE_URL, title: 'Ultra Short' });
});

app.post('/api/shorten', limiter, (req, res) => {
  const { url, alias, password, expireAt, singleUse } = req.body || {};
  const normalized = safeURL(url);
  if (!normalized) return res.status(400).json({ error: 'Invalid URL. Must start with http:// or https://' });

  let code;
  if (alias) {
    if (!isValidAlias(alias)) return res.status(400).json({ error: 'Invalid alias. Use letters, numbers, - or _, 3-32 chars.' });
    const existing = getLink(alias);
    if (existing) return res.status(409).json({ error: 'Alias already in use.' });
    code = alias;
  } else {
    // generate unique code (few attempts)
    for (let i = 0; i < 5; i++) {
      const c = generateCode();
      if (!getLink(c)) { code = c; break; }
    }
    if (!code) return res.status(500).json({ error: 'Failed to generate unique code. Try again.' });
  }

  let passwordHash = null;
  if (password && String(password).length > 0) {
    try { passwordHash = bcrypt.hashSync(String(password), 10); } catch {}
  }

  let expireTs = null;
  if (expireAt) {
    const ts = Number(expireAt);
    if (!Number.isNaN(ts)) expireTs = ts;
    else {
      const d = new Date(expireAt);
      if (!isNaN(d.getTime())) expireTs = d.getTime();
    }
  }

  try {
    createLink({ code, url: normalized, expireAt: expireTs, passwordHash, singleUse: !!singleUse });
  } catch (e) {
    return res.status(500).json({ error: 'Could not save link.' });
  }

  const shortUrl = `${BASE_URL}/${code}`;
  return res.json({ code, shortUrl, admin: `${BASE_URL}/admin?key=${encodeURIComponent(ADMIN_KEY)}&code=${encodeURIComponent(code)}` });
});

// Alias availability check
app.get('/api/check/:alias', (req, res) => {
  const alias = String(req.params.alias || '').trim();
  const valid = isValidAlias(alias);
  if (!valid) return res.json({ alias, valid: false, available: false });
  const available = !getLink(alias);
  return res.json({ alias, valid: true, available });
});

app.get('/api/stats/:code', (req, res) => {
  const code = req.params.code;
  const link = getLink(code);
  if (!link) return res.status(404).json({ error: 'Not found' });
  const stats = getStats(code);
  res.json({ code, url: link.url, createdAt: link.createdAt, expireAt: link.expireAt, singleUse: !!link.singleUse, disabled: !!link.disabled, stats });
});

// Public preview page
app.get('/s/:code', (req, res) => {
  const code = req.params.code;
  const link = getLink(code);
  if (!link) return res.status(404).render('preview', { link: null });
  const stats = getStats(code);
  const shortUrl = `${BASE_URL}/${code}`;
  res.render('preview', { title: `Preview ${code}`, link, stats, shortUrl });
});

app.get('/api/qrcode/:code', async (req, res) => {
  const code = req.params.code;
  const link = getLink(code);
  if (!link) return res.status(404).send('Not found');
  const shortUrl = `${BASE_URL}/${code}`;
  try {
    const buf = await QRCode.toBuffer(shortUrl, { type: 'png', margin: 1, width: 256 });
    res.setHeader('Content-Type', 'image/png');
    res.send(buf);
  } catch {
    res.status(500).send('QR generation failed');
  }
});

app.get('/p/:code', (req, res) => {
  const code = req.params.code;
  const link = getLink(code);
  if (!link) return res.status(404).send('Not found');
  res.render('protect', { code });
});

app.post('/p/:code', (req, res) => {
  const code = req.params.code;
  const { password } = req.body || {};
  const link = getLink(code);
  if (!link) return res.status(404).send('Not found');
  if (!link.passwordHash) return res.redirect(`/${code}`);
  if (!password) return res.status(400).send('Password required');
  const ok = bcrypt.compareSync(String(password), link.passwordHash);
  if (!ok) return res.status(403).send('Invalid password');
  res.cookie(`access_${code}`, '1', { maxAge: 3600_000, httpOnly: true, sameSite: 'lax' });
  res.redirect(`/${code}`);
});

app.get('/admin', requireAdmin, (req, res) => {
  const code = req.query.code;
  const key = req.query.key || '';
  let link = null, stats = null;
  if (code) {
    link = getLink(String(code));
    if (link) stats = getStats(String(code));
  }
  const recent = listLinks(20);
  res.render('admin', { title: 'Admin', code: code || '', key, baseUrl: BASE_URL, link, stats, recent });
});

app.post('/admin/disable', requireAdmin, (req, res) => {
  const { code, disabled } = req.body || {};
  if (!code) return res.status(400).send('code required');
  setDisabled(String(code), disabled ? 1 : 0);
  res.redirect(`/admin?key=${encodeURIComponent(ADMIN_KEY)}&code=${encodeURIComponent(code)}`);
});

app.post('/admin/delete', requireAdmin, (req, res) => {
  const { code } = req.body || {};
  if (!code) return res.status(400).send('code required');
  deleteLink(String(code));
  res.redirect(`/admin?key=${encodeURIComponent(ADMIN_KEY)}`);
});

// Bulk shorten API
app.post('/api/bulk', limiter, (req, res) => {
  const { urls, password, expireAt, singleUse } = req.body || {};
  if (!Array.isArray(urls) || urls.length === 0) return res.status(400).json({ error: 'urls must be a non-empty array' });
  const out = [];
  for (const u of urls) {
    const normalized = safeURL(u);
    if (!normalized) { out.push({ url: u, error: 'invalid' }); continue; }
    let code;
    for (let i = 0; i < 5; i++) { const c = generateCode(); if (!getLink(c)) { code = c; break; } }
    if (!code) { out.push({ url: u, error: 'gen_failed' }); continue; }
    let passwordHash = null;
    if (password && String(password).length > 0) { try { passwordHash = bcrypt.hashSync(String(password), 10); } catch {} }
    let expireTs = null;
    if (expireAt) {
      const ts = Number(expireAt);
      if (!Number.isNaN(ts)) expireTs = ts; else { const d = new Date(expireAt); if (!isNaN(d.getTime())) expireTs = d.getTime(); }
    }
    try { createLink({ code, url: normalized, expireAt: expireTs, passwordHash, singleUse: !!singleUse }); out.push({ url: normalized, code }); }
    catch { out.push({ url: normalized, error: 'save_failed' }); }
  }
  res.json({ baseUrl: BASE_URL, results: out.map(r => r.code ? { ...r, shortUrl: `${BASE_URL}/${r.code}` } : r) });
});

app.get('/:code', (req, res) => {
  const code = req.params.code;
  const link = getLink(code);
  if (!link || link.disabled) return res.status(404).render('expired', { reason: 'This short link is unavailable.' });

  const now = Date.now();
  if (link.expireAt && now > link.expireAt) {
    return res.status(410).render('expired', { reason: 'This short link has expired.' });
  }

  if (link.passwordHash) {
    if (req.cookies[`access_${code}`] !== '1') return res.redirect(`/p/${code}`);
  }

  // record click before redirect
  try {
    recordClick(code, {
      referrer: req.get('referer') || null,
      ua: req.get('user-agent') || null,
      ipHash: hashIP(ipFrom(req))
    });
  } catch {}

  if (link.singleUse) {
    try { markUsedOnce(code); } catch {}
  }

  res.redirect(link.url);
});

app.listen(PORT, () => {
  console.log(`URL shortener running at ${BASE_URL}`);
});

module.exports = app;
