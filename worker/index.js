// ระบบสมาชิกและชำระเงินพร้อมเพย์ของสมุดเลข
import { pages } from './pages.js';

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
  `CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, public INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new', reply TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
];
let ready;

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const now = () => Math.floor(Date.now() / 1000);
const json = (x, status = 200, headers = {}) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const sha = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const cookie = (name, v, age) => `${name}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const readCookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1) || '';

// รหัสสมาชิก 16 ตัว (80 บิต) ใช้แทนชื่อผู้ใช้และรหัสผ่าน เก็บในฐานข้อมูลเฉพาะค่าแฮช
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => ALPHA[b & 31]).join('');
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
  const code = readCookie(req, 'sid');
  return code.length === 16 ? env.DB.prepare('SELECT * FROM members WHERE code_hash = ?').bind(await sha(code)).first() : null;
};
const needMember = async (req, env) => (await getMember(req, env)) ?? (() => { throw new Fail(401, 'กรุณาเข้าสู่ระบบก่อน'); })();
const isAdmin = async (req, env) => {
  const c = readCookie(req, 'adm');
  return !!c && (env.ADMIN_KEY || '').length >= 16 && c === await sha('adm:' + env.ADMIN_KEY);
};
const limit = async (req, env, what) => {
  const { success } = await env.LIMIT.limit({ key: what + ':' + (req.headers.get('cf-connecting-ip') || 'local') });
  if (!success) throw new Fail(429, 'ลองบ่อยเกินไป รอ 1 นาทีแล้วลองใหม่');
};
const body = async req => {
  const t = await req.text();
  if (t.length > MAX_DATA + 1000) throw new Fail(413, 'ข้อมูลใหญ่เกินไป');
  try { return JSON.parse(t || '{}') ?? {}; } catch { throw new Fail(400, 'ข้อมูลไม่ถูกต้อง'); }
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
    return json({ ...pub, member: { id: m.id, vip, vipUntil: m.vip_until, canTry: !t && m.vip_until === 0, trying: vip && !!t && m.vip_until === t.at + TRIAL, data: vip && m.data ? JSON.parse(m.data) : null }, order: showOrder(await openOrder(env, m.id), s), lastStatus: last?.status ?? null });
  },
  async 'POST /api/join'(req, env) {
    await limit(req, env, 'join');
    const b = await body(req);
    if (b.adult !== true) throw new Fail(400, 'ต้องมีอายุ 20 ปีขึ้นไป');
    const s = await settings(env);
    if (!canSell(s) && s.trial !== '1' && !await isAdmin(req, env)) throw new Fail(403, 'ยังไม่เปิดรับสมาชิก');
    const code = newCode();
    await env.DB.prepare('INSERT INTO members (code_hash, created) VALUES (?, ?)').bind(await sha(code), now()).run();
    return json({ code: code.match(/.{4}/g).join('-') }, 200, { 'set-cookie': cookie('sid', code, 400 * DAY) });
  },
  async 'POST /api/login'(req, env) {
    await limit(req, env, 'login');
    const code = cleanCode((await body(req)).code);
    const m = code.length === 16 && await env.DB.prepare('SELECT id FROM members WHERE code_hash = ?').bind(await sha(code)).first();
    if (!m) throw new Fail(401, 'รหัสสมาชิกไม่ถูกต้อง');
    return json({ ok: true }, 200, { 'set-cookie': cookie('sid', code, 400 * DAY) });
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
  'POST /api/logout': async () => json({ ok: true }, 200, { 'set-cookie': cookie('sid', '', 0) }),
  async 'DELETE /api/me'(req, env) {
    const m = await needMember(req, env);
    if (await openOrder(env, m.id).then(o => o?.status === 'claimed')) throw new Fail(409, 'มีรายการโอนที่รอตรวจ ลบบัญชีได้หลังตรวจเสร็จ');
    await env.DB.batch([
      env.DB.prepare(`UPDATE orders SET status = 'expired', closed = ? WHERE member = ? AND status = 'waiting'`).bind(now(), m.id),
      env.DB.prepare('UPDATE orders SET member = NULL WHERE member = ?').bind(m.id),
      env.DB.prepare('DELETE FROM trials WHERE member = ?').bind(m.id),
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
      settings: { promptpay: s.promptpay ? '•••• ' + s.promptpay.slice(-4) : '', contact: s.contact || '', refund: s.refund || '', open: s.open === '1', trial: s.trial === '1' },
      pending: await q(`SELECT id, member, plan, satang, status, created, claimed FROM orders WHERE status = 'claimed' OR (status IN ('waiting', 'expired') AND member IS NOT NULL AND created > ?) ORDER BY status = 'claimed' DESC, id DESC`, now() - 3 * DAY),
      recent: await q(`SELECT id, member, plan, satang, status, closed FROM orders WHERE status IN ('approved', 'rejected') ORDER BY closed DESC LIMIT 30`),
      vips: (await env.DB.prepare('SELECT COUNT(*) n FROM members WHERE vip_until > ?').bind(now()).first()).n,
      trying: (await env.DB.prepare('SELECT COUNT(*) n FROM trials t JOIN members m ON m.id = t.member WHERE m.vip_until > ? AND m.vip_until = t.at + ?').bind(now(), TRIAL).first()).n,
      tried: (await env.DB.prepare('SELECT COUNT(*) n FROM trials').first()).n,
      feedback: await q(`SELECT * FROM feedback ORDER BY status = 'new' DESC, id DESC LIMIT 100`),
      plans: PLANS,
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
    if ('trial' in b) set.trial = b.trial === true ? '1' : '0';
    const after = { ...cur, ...set };
    if (after.open === '1' && !canSell(after)) throw new Fail(400, 'ก่อนเปิดรับเงินต้องใส่พร้อมเพย์ ช่องทางติดต่อ และเงื่อนไขคืนเงินให้ครบ');
    const up = Object.entries(set).map(([k, v]) => env.DB.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, v));
    if (up.length) await env.DB.batch(up);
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
      if (/^\/api\/admin(\/(settings|orders|feedback))?$/.test(url.pathname) && !await isAdmin(req, env)) throw new Fail(401, 'เข้าสู่ระบบผู้ดูแลก่อน');
      ready ??= env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).catch(e => { ready = null; throw e; });
      await ready;
      return await routes[key](req, env);
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      return json({ error: e instanceof Fail ? e.message : 'ระบบขัดข้อง ลองใหม่อีกครั้ง' }, e.status || 500);
    }
  },
};
