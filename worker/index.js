// ระบบสมาชิกและชำระเงินพร้อมเพย์ของสมุดเลข
import { pages } from './pages.js';
import { LIMITS, CARE, PAUSE, needsCare, chasing, wantsPick, pick, clean, facts, answer } from './ask.js';

export const PLANS = {
  m1: { name: 'รายเดือน', baht: 99, months: 1 },
  m3: { name: '3 เดือน', baht: 249, months: 3 },
  y1: { name: 'รายปี', baht: 799, months: 12 },
};
const HOUR = 3600, DAY = 86400, MAX_DATA = 100_000, TRIAL = 48 * HOUR;
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS members (id INTEGER PRIMARY KEY AUTOINCREMENT, code_hash TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, vip_until INTEGER NOT NULL DEFAULT 0, data TEXT)`,
  `CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, member INTEGER, plan TEXT NOT NULL, satang INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, claimed INTEGER, closed INTEGER)`,
  `CREATE INDEX IF NOT EXISTS orders_status ON orders (status, created)`,
  `CREATE TABLE IF NOT EXISTS trials (member INTEGER PRIMARY KEY, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS accounts (member INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, member INTEGER NOT NULL, code INTEGER NOT NULL, expires INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_member ON sessions (member)`,
  `CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, public INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new', reply TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS asks (day INTEGER NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, who))`,
  `CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, satang INTEGER NOT NULL, note TEXT NOT NULL, day TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
];
let ready;

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const now = () => Math.floor(Date.now() / 1000);
const json = (x, status = 200, headers = {}) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const cookie = (name, v, age) => `${name}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const readCookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1) || '';

// รหัสกู้บัญชี 16 ตัว (80 บิต) เดิมเรียกรหัสสมาชิก เก็บในฐานข้อมูลเฉพาะค่าแฮช
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => ALPHA[b & 31]).join('');
// ชื่อบัญชีและรหัสผ่าน: เบราว์เซอร์ยืดรหัสผ่านด้วย PBKDF2 ก่อนส่ง เซิร์ฟเวอร์ไม่เคยเห็นรหัสผ่านจริง และเก็บเฉพาะแฮชใส่ salt
const random = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const cleanName = s => String(s ?? '').normalize('NFC').trim().toLowerCase();
const nameKey = b => {
  const name = cleanName(b.name), key = String(b.key ?? '');
  if (!/^[\p{L}\p{M}\p{N}_.-]{3,20}$/u.test(name)) throw new Fail(400, 'ชื่อบัญชีใช้ตัวอักษรหรือตัวเลข 3 ถึง 20 ตัว ห้ามเว้นวรรค');
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Fail(400, 'รหัสผ่านไม่ถูกต้อง');
  return { name, key };
};
const newSession = async (env, member, code) => {
  const id = random();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now()),
    env.DB.prepare('INSERT INTO sessions (hash, member, code, expires) VALUES (?, ?, ?, ?)').bind(await sha(id), member, code, now() + 400 * DAY)]);
  return { 'set-cookie': cookie('sid', id, 400 * DAY) };
};
const showCode = c => c.match(/.{4}/g).join('-');
const cleanCode = s => String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

// --- QR พร้อมเพย์ (EMVCo) ---
const tlv = (id, v) => id + String(v.length).padStart(2, '0') + v;
export function crc16(s) {
  let c = 0xffff;
  for (const ch of s) { c ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
export function promptpay(id, satang) {
  const target = id.length === 15 ? tlv('03', id) : tlv('01', '0066' + id.slice(1));
  const body = tlv('00', '01') + tlv('01', '12') + tlv('29', tlv('00', 'A000000677010111') + target) + tlv('58', 'TH') + tlv('53', '764') + tlv('54', (satang / 100).toFixed(2)) + '6304';
  return body + crc16(body);
}

const settings = async env => Object.fromEntries((await env.DB.prepare('SELECT k, v FROM settings').all()).results.map(r => [r.k, r.v]));
const getMember = async (req, env) => {
  const id = readCookie(req, 'sid');
  // คุกกี้ 16 ตัวเป็นของสมาชิกที่สมัครก่อนมีระบบชื่อกับรหัสผ่าน
  if (id.length === 16) return env.DB.prepare('SELECT *, 1 AS by_code FROM members WHERE code_hash = ?').bind(await sha(id)).first();
  if (id.length === 32) return env.DB.prepare('SELECT m.*, s.code AS by_code FROM sessions s JOIN members m ON m.id = s.member WHERE s.hash = ? AND s.expires > ?').bind(await sha(id), now()).first();
  return null;
};
const needMember = async (req, env) => (await getMember(req, env)) ?? (() => { throw new Fail(401, 'กรุณาเข้าสู่ระบบก่อน'); })();
const isAdmin = async (req, env) => {
  const c = readCookie(req, 'adm');
  return !!c && (env.ADMIN_KEY || '').length >= 16 && c === await sha('adm:' + env.ADMIN_KEY);
};
const limit = async (req, env, what, who = req.headers.get('cf-connecting-ip') || 'local') => {
  const { success } = await env.LIMIT.limit({ key: what + ':' + who });
  if (!success) throw new Fail(429, 'ลองบ่อยเกินไป รอ 1 นาทีแล้วลองใหม่');
};
const body = async req => {
  const t = await req.text();
  if (t.length > MAX_DATA + 1000) throw new Fail(413, 'ข้อมูลใหญ่เกินไป');
  try { return JSON.parse(t || '{}') ?? {}; } catch { throw new Fail(400, 'ข้อมูลไม่ถูกต้อง'); }
};
// โควตาถาม AI นับตามวันของ Cloudflare ซึ่งเริ่มใหม่ 7 โมงเช้าเวลาไทย
const askDay = () => Math.floor(now() / DAY);
const asker = async (req, env) => {
  const m = await getMember(req, env);
  if (m && m.vip_until > now()) {
    const t = await env.DB.prepare('SELECT at FROM trials WHERE member = ?').bind(m.id).first();
    const trying = !!t && m.vip_until === t.at + TRIAL;
    return { who: 'm' + m.id, max: trying ? LIMITS.trial : LIMITS.vip, vip: true };
  }
  const c = readCookie(req, 'aid'), id = /^[0-9a-f]{32}$/.test(c) ? c : random();
  return { who: m ? 'm' + m.id : 'c' + await sha(id), max: LIMITS.guest, vip: false, set: !m && id !== c ? id : null };
};
// รายรับ = ยอดที่กดอนุมัติแล้ว บวกรายการที่ผู้ดูแลเพิ่มเอง (in เป็นบวก refund และ out เป็นลบ) นับวันตามเวลาไทย
const dayTH = t => new Date((t + 7 * HOUR) * 1000).toISOString().slice(0, 10);
const money = async env => {
  const all = async (s, ...a) => (await env.DB.prepare(s).bind(...a).all()).results;
  const rows = await all(`SELECT m, SUM(vip) vip, SUM(sales) sales, SUM(other) other, SUM(refund) refund, SUM(cost) cost FROM (
    SELECT strftime('%Y-%m', closed + 25200, 'unixepoch') m, satang vip, 1 sales, 0 other, 0 refund, 0 cost FROM orders WHERE status = 'approved'
    UNION ALL SELECT substr(day, 1, 7), 0, 0, iif(kind = 'in', satang, 0), iif(kind = 'refund', satang, 0), iif(kind = 'out', satang, 0) FROM ledger) GROUP BY m ORDER BY m DESC`);
  const d = dayTH(now()), day = await env.DB.prepare(`SELECT (SELECT COALESCE(SUM(satang), 0) FROM orders WHERE status = 'approved' AND strftime('%Y-%m-%d', closed + 25200, 'unixepoch') = ?1) + (SELECT COALESCE(SUM(iif(kind = 'in', satang, -satang)), 0) FROM ledger WHERE day = ?1) n`).bind(d).first();
  const months = rows.map(r => ({ ...r, net: r.vip + r.other - r.refund - r.cost }));
  return { today: day.n, month: months.find(r => r.m === d.slice(0, 7))?.net ?? 0, total: months.reduce((t, r) => t + r.net, 0), months: months.slice(0, 24), entries: await all('SELECT * FROM ledger ORDER BY day DESC, id DESC LIMIT 100') };
};
const canSell = s => s.open === '1' && !!s.promptpay && !!s.contact && !!s.refund;

// คำสั่งซื้อที่ไม่ได้กดแจ้งโอนภายใน 24 ชั่วโมงถือว่าหมดอายุ
const openOrder = (env, member) => env.DB.prepare(`SELECT * FROM orders WHERE member = ? AND (status = 'claimed' OR (status = 'waiting' AND created > ?)) ORDER BY id DESC LIMIT 1`).bind(member, now() - DAY).first();
const showOrder = (o, s) => o && { id: o.id, plan: o.plan, satang: o.satang, status: o.status, created: o.created, qr: o.status === 'waiting' && s.promptpay ? promptpay(s.promptpay, o.satang) : null };

const routes = {
  async 'GET /api/me'(req, env) {
    const s = await settings(env), m = await getMember(req, env), admin = await isAdmin(req, env);
    const pub = { plans: PLANS, open: canSell(s), trialOpen: s.trial === '1', contact: s.contact || '', refund: s.refund || '', admin };
    if (!m) return json({ ...pub, member: null });
    const last = await env.DB.prepare('SELECT status FROM orders WHERE member = ? ORDER BY id DESC LIMIT 1').bind(m.id).first();
    const vip = m.vip_until > now(), t = await env.DB.prepare('SELECT at FROM trials WHERE member = ?').bind(m.id).first();
    const acct = await env.DB.prepare('SELECT name FROM accounts WHERE member = ?').bind(m.id).first();
    return json({ ...pub, member: { id: m.id, name: acct?.name ?? null, byCode: !!m.by_code, vip, vipUntil: m.vip_until, canTry: !t && m.vip_until === 0, trying: vip && !!t && m.vip_until === t.at + TRIAL, data: vip && m.data ? JSON.parse(m.data) : null }, order: showOrder(await openOrder(env, m.id), s), lastStatus: last?.status ?? null });
  },
  async 'POST /api/join'(req, env) {
    await limit(req, env, 'join');
    const b = await body(req);
    if (b.adult !== true) throw new Fail(400, 'ต้องมีอายุ 20 ปีขึ้นไป');
    const s = await settings(env);
    if (!canSell(s) && s.trial !== '1' && !await isAdmin(req, env)) throw new Fail(403, 'ยังไม่เปิดรับสมาชิก');
    const { name, key } = nameKey(b), code = newCode(), h = await sha(code), salt = random();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO members (code_hash, created) VALUES (?, ?)').bind(h, now()),
        env.DB.prepare('INSERT INTO accounts (member, name, salt, hash) SELECT id, ?, ?, ? FROM members WHERE code_hash = ?').bind(name, salt, await sha(salt + key), h)]);
    } catch (e) { throw /UNIQUE/i.test(String(e)) ? new Fail(409, 'ชื่อนี้มีคนใช้แล้ว ลองชื่ออื่น') : e; }
    const m = await env.DB.prepare('SELECT id FROM members WHERE code_hash = ?').bind(h).first();
    return json({ code: showCode(code) }, 200, await newSession(env, m.id, 0));
  },
  async 'POST /api/login'(req, env) {
    await limit(req, env, 'login');
    const b = await body(req);
    if ('name' in b) {
      const { name, key } = nameKey(b);
      await limit(req, env, 'name', name);
      const a = await env.DB.prepare('SELECT member, salt, hash FROM accounts WHERE name = ?').bind(name).first();
      if (!a || await sha(a.salt + key) !== a.hash) throw new Fail(401, 'ชื่อหรือรหัสผ่านไม่ถูกต้อง');
      return json({ ok: true }, 200, await newSession(env, a.member, 0));
    }
    const code = cleanCode(b.code);
    const m = code.length === 16 && await env.DB.prepare('SELECT id FROM members WHERE code_hash = ?').bind(await sha(code)).first();
    if (!m) throw new Fail(401, 'รหัสกู้บัญชีไม่ถูกต้อง');
    return json({ ok: true }, 200, await newSession(env, m.id, 1));
  },
  // ตั้งหรือเปลี่ยนชื่อกับรหัสผ่าน ต้องเข้ามาด้วยรหัสกู้บัญชี แล้วเครื่องอื่นจะหลุดทั้งหมด
  async 'POST /api/account'(req, env) {
    const m = await needMember(req, env);
    await limit(req, env, 'account');
    if (!m.by_code) throw new Fail(403, 'เข้าด้วยรหัสกู้บัญชีก่อน จึงจะตั้งรหัสผ่านใหม่ได้');
    const { name, key } = nameKey(await body(req)), salt = random();
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO accounts (member, name, salt, hash) VALUES (?, ?, ?, ?) ON CONFLICT (member) DO UPDATE SET name = excluded.name, salt = excluded.salt, hash = excluded.hash').bind(m.id, name, salt, await sha(salt + key)),
        env.DB.prepare('DELETE FROM sessions WHERE member = ?').bind(m.id)]);
    } catch (e) { throw /UNIQUE/i.test(String(e)) ? new Fail(409, 'ชื่อนี้มีคนใช้แล้ว ลองชื่ออื่น') : e; }
    return json({ ok: true }, 200, await newSession(env, m.id, 0));
  },
  // ทดลองใช้ฟรี 48 ชั่วโมง คนละครั้ง ไม่เคยเป็น VIP มาก่อน
  async 'POST /api/trial'(req, env) {
    const m = await needMember(req, env), admin = await isAdmin(req, env), t = now();
    await limit(req, env, 'trial');
    if ((await settings(env)).trial !== '1' && !admin) throw new Fail(403, 'ยังไม่เปิดให้ทดลองใช้');
    if (readCookie(req, 'tr') && !admin) throw new Fail(409, 'เครื่องนี้ใช้สิทธิ์ทดลองไปแล้ว');
    const [u] = await env.DB.batch([
      env.DB.prepare('UPDATE members SET vip_until = ?1 WHERE id = ?2 AND vip_until = 0 AND NOT EXISTS (SELECT 1 FROM trials WHERE member = ?2)').bind(t + TRIAL, m.id),
      env.DB.prepare('INSERT OR IGNORE INTO trials (member, at) VALUES (?, ?)').bind(m.id, t)]);
    if (!u.meta.changes) throw new Fail(409, 'บัญชีนี้ใช้สิทธิ์ทดลองหรือเคยเป็น VIP แล้ว');
    return json({ ok: true }, 200, { 'set-cookie': cookie('tr', '1', 400 * DAY) });
  },
  async 'POST /api/logout'(req, env) {
    await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha(readCookie(req, 'sid'))).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('sid', '', 0) });
  },
  async 'DELETE /api/me'(req, env) {
    const m = await needMember(req, env);
    if (await openOrder(env, m.id).then(o => o?.status === 'claimed')) throw new Fail(409, 'มีรายการโอนที่รอตรวจ ลบบัญชีได้หลังตรวจเสร็จ');
    await env.DB.batch([
      env.DB.prepare(`UPDATE orders SET status = 'expired', closed = ? WHERE member = ? AND status = 'waiting'`).bind(now(), m.id),
      env.DB.prepare('UPDATE orders SET member = NULL WHERE member = ?').bind(m.id),
      ...['trials', 'accounts', 'sessions'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE member = ?`).bind(m.id)),
      env.DB.prepare('DELETE FROM members WHERE id = ?').bind(m.id)]);
    return json({ ok: true }, 200, { 'set-cookie': cookie('sid', '', 0) });
  },
  async 'PUT /api/data'(req, env) {
    const m = await needMember(req, env);
    if (m.vip_until <= now()) throw new Fail(403, 'ฟีเจอร์นี้สำหรับ VIP');
    const b = await body(req), str = (x, n) => String(x ?? '').slice(0, n), num = x => Math.min(Math.max(Math.round(+x || 0), 0), 1e8);
    const data = {
      numbers: (Array.isArray(b.numbers) ? b.numbers : []).map(String).filter(n => /^(\d{2}|\d{3}|\d{6})$/.test(n)).slice(0, 2000),
      budget: num(b.budget),
      book: (Array.isArray(b.book) ? b.book : []).filter(e => /^\d{4}-\d\d-\d\d$/.test(e?.d)).slice(0, 2000).map(e => ({ d: e.d, spent: num(e.spent), won: num(e.won), note: str(e.note, 60) })),
    };
    const t = JSON.stringify(data);
    if (t.length > MAX_DATA) throw new Fail(413, 'บันทึกเต็มแล้ว ลบรายการเก่าก่อน');
    await env.DB.prepare('UPDATE members SET data = ? WHERE id = ?').bind(t, m.id).run();
    return json({ ok: true });
  },
  async 'POST /api/orders'(req, env) {
    const m = await needMember(req, env), s = await settings(env), { plan } = await body(req);
    await limit(req, env, 'order');
    if (!Object.hasOwn(PLANS, String(plan))) throw new Fail(400, 'ไม่มีแพ็กนี้');
    if (!canSell(s) && !(await isAdmin(req, env) && s.promptpay)) throw new Fail(403, 'ยังไม่เปิดรับชำระเงิน');
    const old = await openOrder(env, m.id);
    if (old?.status === 'claimed') throw new Fail(409, 'มีรายการที่รอตรวจอยู่');
    if (old) await env.DB.prepare(`UPDATE orders SET status = 'expired', closed = ? WHERE id = ? AND status = 'waiting'`).bind(now(), old.id).run();
    // ลดเศษสตางค์ให้แต่ละรายการไม่ซ้ำกันใน 3 วัน ใช้จับคู่กับยอดเงินเข้า โดยลูกค้าไม่จ่ายเกินราคา
    const full = PLANS[plan].baht * 100, start = crypto.getRandomValues(new Uint8Array(1))[0] % 99;
    for (let i = 0; i < 99; i++) {
      const satang = full - 1 - (start + i) % 99;
      const r = await env.DB.prepare(`INSERT INTO orders (member, plan, satang, status, created) SELECT ?1, ?2, ?3, 'waiting', ?4 WHERE NOT EXISTS (SELECT 1 FROM orders WHERE satang = ?3 AND (created > ?5 OR status = 'claimed'))`).bind(m.id, plan, satang, now(), now() - 3 * DAY).run();
      if (r.meta.changes) return json({ order: showOrder(await openOrder(env, m.id), s) });
    }
    throw new Fail(503, 'มีคนสมัครพร้อมกันมาก ลองใหม่ภายหลัง');
  },
  async 'POST /api/orders/claim'(req, env) {
    const m = await needMember(req, env), { id } = await body(req);
    const r = await env.DB.prepare(`UPDATE orders SET status = 'claimed', claimed = ? WHERE id = ? AND member = ? AND status = 'waiting' AND created > ?`).bind(now(), +id || 0, m.id, now() - DAY).run();
    if (!r.meta.changes) throw new Fail(409, 'รายการนี้หมดอายุแล้ว ถ้าโอนไปแล้วให้ติดต่อผู้ดูแล');
    return json({ ok: true });
  },

  // --- ถาม AI: ไม่เก็บข้อความคำถาม เก็บแค่จำนวนครั้งต่อวัน ---
  async 'GET /api/ask'(req, env) {
    const p = await asker(req, env), r = await env.DB.prepare('SELECT n FROM asks WHERE day = ? AND who = ?').bind(askDay(), p.who).first();
    return json({ on: !!env.AI && (await settings(env)).ai !== '0', max: p.max, left: Math.max(p.max - (r?.n ?? 0), 0), vip: p.vip });
  },
  async 'POST /api/ask'(req, env) {
    await limit(req, env, 'ask');
    const q = clean((await body(req)).q), d = askDay();
    if (q.length < 2 || q.length > 300) throw new Fail(400, 'พิมพ์คำถาม 2 ถึง 300 ตัวอักษร');
    if (needsCare(q)) return json({ a: CARE, ai: false });
    if (!env.AI || (await settings(env)).ai === '0') throw new Fail(503, 'AI ปิดพักอยู่ ลองใหม่ภายหลัง');
    const data = () => Promise.all(['thai', 'lao', 'tips'].map(async f => (await env.ASSETS.fetch(new URL(`/data/${f}.json`, req.url))).json()));
    if (wantsPick(q)) return json({ a: chasing(q) ? PAUSE : pick(q, ...await data()), ai: false });
    const p = await asker(req, env), head = p.set ? { 'set-cookie': cookie('aid', p.set, 400 * DAY) } : {};
    // คนทั่วไปมีเพดานรวมและเพดานต่ออินเทอร์เน็ตหนึ่งจุด กันโควตาของ VIP หมด
    const ip = 'i' + await sha(d + ':' + (env.ADMIN_KEY || '') + ':' + (req.headers.get('cf-connecting-ip') || 'local'));
    const caps = [[p.who, p.max], ...(p.vip ? [] : [[ip, LIMITS.perIp], ['guests', LIMITS.allGuests]])], took = [];
    const undo = () => env.DB.batch(took.map(w => env.DB.prepare('UPDATE asks SET n = n - 1 WHERE day = ? AND who = ?').bind(d, w)));
    for (const [w, max] of caps) {
      const r = await env.DB.prepare('INSERT INTO asks (day, who, n) VALUES (?1, ?2, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1 WHERE n < ?3 RETURNING n').bind(d, w, max).first();
      if (r) { took.push(w); continue; }
      if (took.length) await undo();
      throw new Fail(429, w !== p.who ? 'วันนี้มีคนถามเต็มโควตารวมแล้ว ลองใหม่หลัง 7 โมงเช้า' : `วันนี้ถามครบ ${max} คำถามแล้ว เริ่มนับใหม่ 7 โมงเช้า`);
    }
    await env.DB.prepare('DELETE FROM asks WHERE day < ?').bind(d - 1).run();
    let F = [], r = null;
    try {
      const [t, l, tips] = await data();
      F = facts(q, t, l, tips); r = await answer(env.AI, q, F);
    } catch (e) { await undo(); throw e; }
    if (!r) await undo(); // AI ใช้ไม่ได้ ไม่นับโควตา แต่ยังตอบข้อมูลที่ค้นเจอ
    const u = await env.DB.prepare('SELECT n FROM asks WHERE day = ? AND who = ?').bind(d, p.who).first();
    return json({ a: r?.a ?? F.join('\n'), ai: !!r?.ai, down: !r, left: Math.max(p.max - (u?.n ?? 0), 0) }, 200, head);
  },

  // --- ความเห็น: ผู้ดูแลต้องกดแสดงก่อนเสมอ และแสดงเฉพาะที่ผู้ส่งอนุญาต ---
  async 'GET /api/feedback'(req, env) {
    return json({ items: (await env.DB.prepare(`SELECT name, text, reply, created FROM feedback WHERE status = 'shown' AND public = 1 ORDER BY id DESC LIMIT 30`).all()).results });
  },
  async 'POST /api/feedback'(req, env) {
    await limit(req, env, 'feedback');
    const b = await body(req), kind = String(b.kind), name = String(b.name ?? '').replace(/\s+/g, ' ').trim(), text = String(b.text ?? '').trim();
    if (b.website) return json({ ok: true }); // ช่องล่อบอต คนทั่วไปมองไม่เห็น
    if (!['comment', 'bug', 'idea'].includes(kind)) throw new Fail(400, 'เลือกประเภทก่อน');
    if (text.length < 3 || text.length > 500) throw new Fail(400, 'พิมพ์ข้อความ 3 ถึง 500 ตัวอักษร');
    if (name.length > 30) throw new Fail(400, 'ชื่อยาวได้ไม่เกิน 30 ตัวอักษร');
    if (/https?:|www\.|line\.me|lin\.ee|t\.me|[a-z0-9-]\.(com|net|org|co|io|me|bet|vip|win|club|app|xyz|online|site)\b/i.test(name + ' ' + text)) throw new Fail(400, 'ใส่ลิงก์ไม่ได้ กรุณาลบลิงก์ออกก่อนส่ง');
    const r = await env.DB.prepare(`INSERT INTO feedback (kind, name, text, public, created) SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM feedback WHERE status = 'new') < 500`).bind(kind, name, text, b.public === true ? 1 : 0, now()).run();
    if (!r.meta.changes) throw new Fail(503, 'กล่องความเห็นเต็มชั่วคราว ลองใหม่ภายหลัง');
    return json({ ok: true });
  },

  // --- ผู้ดูแล ---
  async 'POST /api/admin/login'(req, env) {
    await limit(req, env, 'admin');
    if ((env.ADMIN_KEY || '').length < 16) throw new Fail(503, 'ยังไม่ได้ตั้ง ADMIN_KEY ใน Cloudflare (อย่างน้อย 16 ตัว)');
    if (await sha(String((await body(req)).key ?? '')) !== await sha(env.ADMIN_KEY)) throw new Fail(401, 'รหัสผู้ดูแลไม่ถูกต้อง');
    return json({ ok: true }, 200, { 'set-cookie': cookie('adm', await sha('adm:' + env.ADMIN_KEY), 12 * HOUR) });
  },
  'POST /api/admin/logout': async () => json({ ok: true }, 200, { 'set-cookie': cookie('adm', '', 0) }),
  async 'GET /api/admin'(req, env) {
    const s = await settings(env);
    const q = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results;
    return json({
      settings: { promptpay: s.promptpay ? '•••• ' + s.promptpay.slice(-4) : '', contact: s.contact || '', refund: s.refund || '', open: s.open === '1', trial: s.trial === '1', ai: s.ai !== '0' },
      asked: (await env.DB.prepare(`SELECT COALESCE(SUM(n), 0) n FROM asks WHERE day = ? AND who NOT LIKE 'i%' AND who <> 'guests'`).bind(askDay()).first()).n,
      pending: await q(`SELECT id, member, (SELECT name FROM accounts a WHERE a.member = orders.member) AS name, plan, satang, status, created, claimed FROM orders WHERE status = 'claimed' OR (status IN ('waiting', 'expired') AND member IS NOT NULL AND created > ?) ORDER BY status = 'claimed' DESC, id DESC`, now() - 3 * DAY),
      recent: await q(`SELECT id, member, plan, satang, status, closed FROM orders WHERE status IN ('approved', 'rejected') ORDER BY closed DESC LIMIT 30`),
      vips: (await env.DB.prepare('SELECT COUNT(*) n FROM members WHERE vip_until > ?').bind(now()).first()).n,
      trying: (await env.DB.prepare('SELECT COUNT(*) n FROM trials t JOIN members m ON m.id = t.member WHERE m.vip_until > ? AND m.vip_until = t.at + ?').bind(now(), TRIAL).first()).n,
      tried: (await env.DB.prepare('SELECT COUNT(*) n FROM trials').first()).n,
      feedback: await q(`SELECT * FROM feedback ORDER BY status = 'new' DESC, id DESC LIMIT 100`),
      plans: PLANS,
      money: await money(env),
    });
  },
  async 'POST /api/admin/settings'(req, env) {
    const b = await body(req), set = {}, cur = await settings(env);
    if (b.promptpay) {
      const p = String(b.promptpay).replace(/[\s-]/g, '');
      if (/^\d{13}$/.test(p)) throw new Fail(400, 'ไม่รับเลขบัตรประชาชน เพราะเลขจะฝังอยู่ใน QR ที่ทุกคนอ่านได้ ใช้เบอร์มือถือหรือ e-Wallet แทน');
      if (!/^(0[689]\d{8}|\d{15})$/.test(p)) throw new Fail(400, 'ใส่เบอร์มือถือ 10 หลัก หรือเลข e-Wallet 15 หลัก');
      set.promptpay = p;
    }
    if ('contact' in b) { set.contact = String(b.contact).trim().slice(0, 200); if (set.contact && !/^https:\/\/\S+$/.test(set.contact)) throw new Fail(400, 'ช่องทางติดต่อต้องเป็นลิงก์ https://'); }
    if ('refund' in b) set.refund = String(b.refund).trim().slice(0, 1000);
    if ('open' in b) set.open = b.open === true ? '1' : '0';
    if ('ai' in b) set.ai = b.ai === true ? '1' : '0';
    if ('trial' in b) set.trial = b.trial === true ? '1' : '0';
    const after = { ...cur, ...set };
    if (after.open === '1' && !canSell(after)) throw new Fail(400, 'ก่อนเปิดรับเงินต้องใส่พร้อมเพย์ ช่องทางติดต่อ และเงื่อนไขคืนเงินให้ครบ');
    const up = Object.entries(set).map(([k, v]) => env.DB.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, v));
    if (up.length) await env.DB.batch(up);
    return json({ ok: true });
  },
  // ลูกค้าลืมทั้งรหัสผ่านและรหัสกู้บัญชี: ออกรหัสกู้ใหม่ รหัสเดิมและเครื่องที่ล็อกอินอยู่ใช้ไม่ได้ทันที
  async 'POST /api/admin/recover'(req, env) {
    const id = +(await body(req)).id || 0, code = newCode();
    const [u] = await env.DB.batch([
      env.DB.prepare('UPDATE members SET code_hash = ? WHERE id = ?').bind(await sha(code), id),
      env.DB.prepare('DELETE FROM sessions WHERE member = ?').bind(id)]);
    if (!u.meta.changes) throw new Fail(404, 'ไม่พบสมาชิกหมายเลขนี้');
    return json({ code: showCode(code) });
  },
  async 'POST /api/admin/ledger'(req, env) {
    const b = await body(req);
    if (b.action === 'delete') {
      if (!(await env.DB.prepare('DELETE FROM ledger WHERE id = ?').bind(+b.id || 0).run()).meta.changes) throw new Fail(409, 'ไม่พบรายการนี้');
      return json({ ok: true });
    }
    if (b.action !== 'add') throw new Fail(400, 'คำสั่งไม่ถูกต้อง');
    const satang = Math.round(Number(b.baht) * 100), day = String(b.day ?? '');
    if (!['in', 'refund', 'out'].includes(b.kind)) throw new Fail(400, 'เลือกประเภทก่อน');
    if (!(satang > 0 && satang <= 1e9)) throw new Fail(400, 'ใส่จำนวนเงินมากกว่า 0');
    if (!/^20\d\d-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day || day > dayTH(now())) throw new Fail(400, 'วันที่ไม่ถูกต้อง หรือยังมาไม่ถึง');
    await env.DB.prepare('INSERT INTO ledger (kind, satang, note, day) VALUES (?, ?, ?, ?)').bind(b.kind, satang, String(b.note ?? '').trim().slice(0, 100), day).run();
    return json({ ok: true });
  },
  async 'POST /api/admin/feedback'(req, env) {
    const b = await body(req), id = +b.id || 0;
    let q;
    if (b.action === 'delete') q = env.DB.prepare('DELETE FROM feedback WHERE id = ?').bind(id);
    else if (b.action === 'show') q = env.DB.prepare(`UPDATE feedback SET status = 'shown', reply = ? WHERE id = ? AND public = 1`).bind(String(b.reply ?? '').trim().slice(0, 500), id);
    else if (b.action === 'hide') q = env.DB.prepare(`UPDATE feedback SET status = 'read' WHERE id = ?`).bind(id);
    else throw new Fail(400, 'คำสั่งไม่ถูกต้อง');
    if (!(await q.run()).meta.changes) throw new Fail(409, 'ไม่พบความเห็นนี้ หรือผู้ส่งไม่อนุญาตให้แสดง');
    return json({ ok: true });
  },
  async 'POST /api/admin/orders'(req, env) {
    const { id, action } = await body(req), t = now();
    const o = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(+id || 0).first();
    if (!o || !['claimed', 'waiting', 'expired'].includes(o.status)) throw new Fail(409, 'รายการนี้จัดการไปแล้ว');
    if (action === 'reject') { await env.DB.prepare(`UPDATE orders SET status = 'rejected', closed = ? WHERE id = ? AND status IN ('claimed', 'waiting', 'expired')`).bind(t, o.id).run(); return json({ ok: true }); }
    if (action !== 'approve') throw new Fail(400, 'คำสั่งไม่ถูกต้อง');
    // ทำพร้อมกันเป็นชุดเดียว กดซ้ำก็ไม่ได้วันเพิ่มสองรอบ
    const [m] = await env.DB.batch([
      env.DB.prepare(`UPDATE members SET vip_until = CAST(strftime('%s', MAX(vip_until, ?1), 'unixepoch', ?2) AS INTEGER) WHERE id = ?3 AND EXISTS (SELECT 1 FROM orders WHERE id = ?4 AND status IN ('claimed', 'waiting', 'expired'))`).bind(t, `+${PLANS[o.plan].months} months`, o.member, o.id),
      env.DB.prepare(`UPDATE orders SET status = 'approved', closed = ? WHERE id = ? AND status IN ('claimed', 'waiting', 'expired')`).bind(t, o.id)]);
    if (!m.meta.changes) throw new Fail(409, 'รายการนี้จัดการไปแล้ว');
    return json({ ok: true });
  },
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url), key = `${req.method} ${url.pathname}`;
    if (Object.hasOwn(pages, url.pathname) && ['GET', 'HEAD'].includes(req.method)) return pages[url.pathname](env, url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      if (!Object.hasOwn(routes, key)) throw new Fail(404, 'ไม่พบ');
      if (req.method !== 'GET' && req.headers.get('origin') !== url.origin) throw new Fail(403, 'คำขอไม่ได้มาจากเว็บนี้');
      if (/^\/api\/admin(\/(settings|orders|feedback|recover|ledger))?$/.test(url.pathname) && !await isAdmin(req, env)) throw new Fail(401, 'เข้าสู่ระบบผู้ดูแลก่อน');
      ready ??= env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).catch(e => { ready = null; throw e; });
      await ready;
      return await routes[key](req, env);
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      return json({ error: e instanceof Fail ? e.message : 'ระบบขัดข้อง ลองใหม่อีกครั้ง' }, e.status || 500);
    }
  },
};
