
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8787;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'koi888';
const ADMIN_TOKEN = crypto.createHash('sha256').update(ADMIN_PASSWORD + ':koi-scratch-admin').digest('hex');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const DB_PATH = path.join(DATA, 'db.json');

const LEVELS = {
  8:  { price: '8.8r',  limit: 8,  blankMin: 1, blankMax: 2, totalMin: 150, totalMax: 300, allowedItems: [] },
  15: { price: '18.8r', limit: 15, blankMin: 2, blankMax: 4, totalMin: 350, totalMax: 500, allowedItems: ['wadang'] },
  25: { price: '28.8r', limit: 25, blankMin: 4, blankMax: 6, totalMin: 650, totalMax: 800, allowedItems: ['wadang','sword','tunjin'] }
};

const MONEY_VALUES = [5,10,15,30,50,80,100,150,200];
const ITEM_NAMES = { wadang:'瓦当', sword:'大剑', tunjin:'吞金兽', cup:'圣杯' };

const DEFAULT_SETTINGS = {
  itemChance: { "8": 0, "15": 2, "25": 4 },
  itemWeights: {
    "15": { wadang: 100 },
    "25": { wadang: 50, sword: 30, tunjin: 20 }
  },
  moneyWeights: { "5":1, "10":1, "15":1, "30":1, "50":1, "80":1, "100":1, "150":1, "200":1 }
};

function nowPlus7Days() {
  return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
}

function beijingTime(input = Date.now()) {
  const d = input instanceof Date ? input : new Date(input);
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
  }).format(d).replace(/\//g, '-');
}

function ensureDb() {
  if (!fs.existsSync(DATA)) fs.mkdirSync(DATA, { recursive: true });
  let db;
  if (!fs.existsSync(DB_PATH)) {
    db = { codes: [], redeems: [], settings: structuredCloneSafe(DEFAULT_SETTINGS) };
  } else {
    db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    db.codes = db.codes || [];
    db.redeems = db.redeems || [];
    db.settings = normalizeSettings(db.settings || {});
  }

  writeDb(db);
}

function structuredCloneSafe(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeSettings(s) {
  const out = structuredCloneSafe(DEFAULT_SETTINGS);

  if (s.itemChance) {
    for (const k of ['8','15','25']) {
      const v = Number(s.itemChance[k]);
      if (Number.isFinite(v)) out.itemChance[k] = Math.max(0, Math.min(100, v));
    }
  }

  if (s.itemWeights) {
    out.itemWeights["15"].wadang = clampWeight(s.itemWeights["15"]?.wadang, out.itemWeights["15"].wadang);
    for (const item of ['wadang','sword','tunjin']) {
      out.itemWeights["25"][item] = clampWeight(s.itemWeights["25"]?.[item], out.itemWeights["25"][item]);
    }
  }

  if (s.moneyWeights) {
    for (const v of MONEY_VALUES) {
      out.moneyWeights[String(v)] = clampWeight(s.moneyWeights[String(v)], out.moneyWeights[String(v)]);
    }
  }

  return out;
}

function clampWeight(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(999, n));
}

function seedCode(db, code, level, uses) {
  let rec = db.codes.find(c => c.code === code);
  if (!rec) {
    rec = makeCodeRecord(code, level, uses);
    db.codes.push(rec);
  } else {
    rec.level = level;
    rec.price = LEVELS[level].price;
    rec.limit = LEVELS[level].limit;
    rec.totalTickets = Math.max(rec.totalTickets || 0, uses);
    rec.expiresAt = nowPlus7Days();
    if (rec.status === 'expired') rec.status = 'partial';
  }
}

function readDb() {
  ensureDb();
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise(resolve => {
    let chunks = '';
    req.on('data', c => chunks += c);
    req.on('end', () => {
      try { resolve(chunks ? JSON.parse(chunks) : {}); }
      catch { resolve({}); }
    });
  });
}

function isAdmin(req) {
  return true;
}

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = 'KOI';
  for (let i = 0; i < 9; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function makeCodeRecord(code, level, uses = 1) {
  const now = Date.now();
  const totalTickets = Math.max(1, Math.min(Number(uses) || 1, 999));
  return {
    code,
    level,
    price: LEVELS[level].price,
    limit: LEVELS[level].limit,
    totalTickets,
    usedTickets: 0,
    status: 'unused',
    createdAt: new Date(now).toISOString(),
    createdAtBeijing: beijingTime(now),
    expiresAt: new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString(),
    expiresAtBeijing: beijingTime(now + 7 * 24 * 60 * 60 * 1000)
  };
}

function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function shuffle(a) {
  const arr = a.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function weightedPick(items, weights) {
  const clean = items.map(item => ({ item, w: Math.max(0, Number(weights?.[item] ?? 1)) }));
  const total = clean.reduce((s,x)=>s+x.w,0);
  if (total <= 0) return items[Math.floor(Math.random()*items.length)];
  let r = Math.random() * total;
  for (const x of clean) {
    r -= x.w;
    if (r <= 0) return x.item;
  }
  return clean[clean.length - 1].item;
}

function canMakeExact(sum, count, memo = new Map()) {
  if (count === 0) return sum === 0;
  if (sum < count * 5 || sum > count * 200) return false;
  const key = sum + ':' + count;
  if (memo.has(key)) return memo.get(key);
  for (const v of MONEY_VALUES) {
    if (canMakeExact(sum - v, count - 1, memo)) {
      memo.set(key, true);
      return true;
    }
  }
  memo.set(key, false);
  return false;
}

function pickMoneyValues(count, minTotal, maxTotal, settings) {
  const min = Math.ceil(minTotal / 5) * 5;
  const max = Math.floor(maxTotal / 5) * 5;
  let target = min;

  for (let tries = 0; tries < 100; tries++) {
    const t = randomInt(min / 5, max / 5) * 5;
    if (canMakeExact(t, count)) {
      target = t;
      break;
    }
  }

  const values = [];
  let remaining = target;
  for (let i = 0; i < count; i++) {
    const left = count - i - 1;
    const valid = MONEY_VALUES.filter(v => canMakeExact(remaining - v, left));
    const validKeys = valid.map(String);
    const pickedKey = weightedPick(validKeys, settings.moneyWeights || DEFAULT_SETTINGS.moneyWeights);
    const picked = Number(pickedKey);
    values.push(picked);
    remaining -= picked;
  }
  return shuffle(values);
}

function generateSequence(level, settings) {
  const cfg = LEVELS[level];
  if (!cfg) throw new Error('档位不存在');

  const itemChance = Math.max(0, Math.min(100, Number(settings.itemChance[String(level)] || 0)));
  const canItem = cfg.allowedItems.length > 0;
  const hitItem = canItem && Math.random() * 100 < itemChance;

  if (hitItem) {
    const itemWeights = settings.itemWeights[String(level)] || {};
    const item = weightedPick(cfg.allowedItems, itemWeights);
    return {
      mode: 'item',
      totalExpected: 0,
      blankCount: cfg.limit - 1,
      item,
      sequence: shuffle([{ type: item }, ...Array.from({ length: cfg.limit - 1 }, () => ({ type: 'blank' }))])
    };
  }

  const blankCount = randomInt(cfg.blankMin, cfg.blankMax);
  const moneyCount = cfg.limit - blankCount;
  const moneyValues = pickMoneyValues(moneyCount, cfg.totalMin, cfg.totalMax, settings);
  const sequence = shuffle([
    ...moneyValues.map(value => ({ type: 'money', value })),
    ...Array.from({ length: blankCount }, () => ({ type: 'blank' }))
  ]);

  return {
    mode: 'money',
    totalExpected: moneyValues.reduce((a,b)=>a+b,0),
    blankCount,
    item: null,
    sequence
  };
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/client.html';
  if (pathname === '/admin') pathname = '/admin.html';
  if (pathname === '/client') pathname = '/client.html';

  const full = path.normalize(path.join(PUBLIC, pathname));
  if (!full.startsWith(PUBLIC)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.json': 'application/json; charset=utf-8'
    };
    const headers = { 'Content-Type': types[ext] || 'application/octet-stream' };
    if (pathname.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=604800';
    res.writeHead(200, headers);
    res.end(data);
  });
}

async function handleApi(req, res) {
  if (req.method === 'OPTIONS') return sendJson(res, 200, { ok: true });

  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'POST' && url.pathname === '/api/admin/login') {
    return sendJson(res, 200, { token: 'no-password' });
  }

  if (url.pathname.startsWith('/api/admin/') && !isAdmin(req)) {
    return sendJson(res, 401, { error: '没有后台权限' });
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/settings') {
    const db = readDb();
    return sendJson(res, 200, { settings: normalizeSettings(db.settings || {}) });
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/settings') {
    const body = await readBody(req);
    const db = readDb();
    db.settings = normalizeSettings(body.settings || {});
    writeDb(db);
    return sendJson(res, 200, { settings: db.settings });
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/codes') {
    const db = readDb();
    return sendJson(res, 200, { codes: db.codes.slice().reverse() });
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/codes') {
    const body = await readBody(req);
    const level = Number(body.level);
    const count = Math.max(1, Math.min(Number(body.count) || 1, 300));
    const uses = Math.max(1, Math.min(Number(body.uses) || 1, 999));

    if (!LEVELS[level]) return sendJson(res, 400, { error: '档位不正确' });

    const db = readDb();
    const made = [];
    for (let i = 0; i < count; i++) {
      let code;
      do { code = makeCode(); } while (db.codes.some(c => c.code === code));
      const rec = makeCodeRecord(code, level, uses);
      db.codes.push(rec);
      made.push(rec);
    }
    writeDb(db);
    return sendJson(res, 200, { codes: made });
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/codes/void') {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    const db = readDb();
    const rec = db.codes.find(c => c.code === code);
    if (!rec) return sendJson(res, 404, { error: '兑换码不存在' });
    rec.status = 'void';
    rec.voidedAt = new Date().toISOString();
    rec.voidedAtBeijing = beijingTime(rec.voidedAt);
    writeDb(db);
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/redeems') {
    const db = readDb();
    return sendJson(res, 200, { redeems: db.redeems.slice().reverse().slice(0, 300) });
  }

  if (req.method === 'POST' && url.pathname === '/api/redeem') {
    const body = await readBody(req);
    const code = String(body.code || '').trim().toUpperCase();
    const db = readDb();
    const rec = db.codes.find(c => c.code === code);

    if (!rec) return sendJson(res, 404, { error: '兑换码不存在' });
    if (rec.status === 'void') return sendJson(res, 400, { error: '兑换码已作废' });
    if (new Date(rec.expiresAt).getTime() < Date.now()) {
      rec.status = 'expired';
      writeDb(db);
      return sendJson(res, 400, { error: '兑换码已过期' });
    }
    if (rec.usedTickets >= rec.totalTickets) {
      rec.status = 'used';
      writeDb(db);
      return sendJson(res, 400, { error: '兑换码已使用，不能重复刮奖' });
    }

    const settings = normalizeSettings(db.settings || {});
    const draw = generateSequence(rec.level, settings);

    rec.usedTickets += 1;
    rec.status = rec.usedTickets >= rec.totalTickets ? 'used' : 'partial';
    rec.usedAt = new Date().toISOString();
    rec.usedAtBeijing = beijingTime(rec.usedAt);

    const redeemedAt = new Date().toISOString();
    const itemName = draw.item ? ITEM_NAMES[draw.item] || draw.item : '';
    const redeem = {
      id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
      code: rec.code,
      level: rec.level,
      price: rec.price,
      limit: rec.limit,
      mode: draw.mode,
      totalExpected: draw.totalExpected,
      blankCount: draw.blankCount,
      item: draw.item,
      itemName,
      summary: draw.mode === 'item' ? `大金奖励：${itemName}；其余全部空白` : `金额奖励：${draw.totalExpected}W；空白${draw.blankCount}格`,
      sequence: draw.sequence,
      redeemedAt,
      redeemedAtBeijing: beijingTime(redeemedAt)
    };
    db.redeems.push(redeem);
    writeDb(db);

    return sendJson(res, 200, {
      ok: true,
      redeemId: redeem.id,
      code: rec.code,
      level: rec.level,
      price: rec.price,
      limit: rec.limit,
      sequence: draw.sequence,
      redeemedAtBeijing: redeem.redeemedAtBeijing,
      remainingTickets: Math.max(0, rec.totalTickets - rec.usedTickets),
      totalTickets: rec.totalTickets,
      usedTickets: rec.usedTickets,
      expiresAt: rec.expiresAt
    });
  }

  return sendJson(res, 404, { error: '接口不存在' });
}

ensureDb();

http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    handleApi(req, res).catch(err => sendJson(res, 500, { error: err.message || '服务器错误' }));
  } else {
    serveStatic(req, res);
  }
}).listen(PORT, () => {
  console.log(`Koi Club 刮刮乐客户端：http://localhost:${PORT}/`);
  console.log(`后台管理：http://localhost:${PORT}/admin`);
  console.log(`后台免密码进入`);
});
