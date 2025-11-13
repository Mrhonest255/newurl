const fs = require('fs');
const path = require('path');
const Loki = require('lokijs');

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'short.db.json');

function ensureDirFor(file) {
  const dir = path.dirname(path.resolve(file));
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

ensureDirFor(DB_PATH);

const db = new Loki(DB_PATH, {
  autoload: true,
  autoloadCallback: initCollections,
  autosave: true,
  autosaveInterval: 2000
});

let links, clicks;

function initCollections() {
  links = db.getCollection('links') || db.addCollection('links', { indices: ['code', 'createdAt'] });
  clicks = db.getCollection('clicks') || db.addCollection('clicks', { indices: ['code', 'ts'] });
}

function createLink({ code, url, expireAt = null, passwordHash = null, singleUse = 0 }) {
  const createdAt = Date.now();
  if (links.findOne({ code })) throw new Error('exists');
  const doc = { code, url, createdAt, expireAt, passwordHash, singleUse: singleUse ? 1 : 0, disabled: 0 };
  links.insert(doc);
  db.saveDatabase();
  return doc;
}

function getLink(code) {
  return links && links.findOne({ code }) || null;
}

function recordClick(code, { referrer, ua, ipHash }) {
  if (!clicks) return;
  clicks.insert({ code, ts: Date.now(), referrer: referrer || null, ua: ua || null, ipHash: ipHash || null });
  db.saveDatabase();
}

function markUsedOnce(code) {
  const l = getLink(code);
  if (l && l.singleUse) { l.disabled = 1; links.update(l); db.saveDatabase(); }
}

function setDisabled(code, disabled) {
  const l = getLink(code);
  if (l) { l.disabled = disabled ? 1 : 0; links.update(l); db.saveDatabase(); }
}

function deleteLink(code) {
  const l = getLink(code);
  if (l) { links.remove(l); db.saveDatabase(); }
}

function getStats(code) {
  const totalClicks = clicks ? clicks.find({ code }).length : 0;
  const uniqueVisitors = clicks ? new Set(clicks.find({ code }).map(c => c.ipHash).filter(Boolean)).size : 0;
  const recent = clicks ? clicks.chain().find({ code }).simplesort('ts', true).limit(20).data() : [];
  return { totalClicks, uniqueVisitors, recent };
}

function listLinks(limit = 50) {
  return links ? links.chain().simplesort('createdAt', true).limit(limit).data() : [];
}

module.exports = {
  db,
  createLink,
  getLink,
  recordClick,
  markUsedOnce,
  setDisabled,
  deleteLink,
  getStats,
  listLinks
};
