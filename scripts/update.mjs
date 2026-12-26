// ดึงผลหวยงวดใหม่มาเติมใน site/data  รันเองได้ด้วย: node scripts/update.mjs
import { readFile, writeFile } from 'node:fs/promises';

const DIR = new URL('../site/data/', import.meta.url);
const MONTHS = 'มกราคม กุมภาพันธ์ มีนาคม เมษายน พฤษภาคม มิถุนายน กรกฎาคม สิงหาคม กันยายน ตุลาคม พฤศจิกายน ธันวาคม'.split(' ');
const LAO = ['https://lotto.teenee.com/lao/history.php', 'https://lottery.kapook.com/laolottery/history'];
const pad = n => String(n).padStart(2, '0');

const load = async f => JSON.parse(await readFile(new URL(f, DIR), 'utf8'));
const save = (f, rows) => writeFile(new URL(f, DIR), '[\n' + rows.map(r => JSON.stringify(r)).join(',\n') + '\n]\n');
const get = async (url, opt = {}) => {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url} ตอบ ${r.status}`);
  return r;
};

// วันที่ปัจจุบันในไทย เป็น Date เที่ยงคืน UTC เพื่อบวกวันได้ตรง
const todayTH = () => new Date(new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10));

export function parseThai(json) {
  const d = json?.response?.result?.data;
  if (!d?.first) return null;                       // วันที่ไม่มีการออกรางวัล
  const v = k => (d[k]?.number ?? []).map(x => String(x.value));
  const row = [...v('first'), ...v('last3f'), ...v('last3b'), ...v('last2')];
  if (row.every(x => /^x*$/i.test(x))) return null; // ยังไม่ออกผล
  const ok = row.length === 6 && [6, 3, 3, 3, 3, 2].every((n, i) => new RegExp(`^\\d{${n}}$`).test(row[i]));
  return ok ? row : null;                           // ผลยังไม่ครบ รอรอบถัดไป
}

export function parseLao(html) {
  const text = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const parts = text.split(new RegExp(`(\\d{1,2}) (${MONTHS.join('|')}) (?:พ\\.ศ\\. ?)?(25\\d\\d)`));
  const out = new Map();
  for (let i = 1; i < parts.length; i += 4) {
    const num = parts[i + 3].match(/(?<!\d)\d{6}(?!\d)/);
    const key = `${parts[i + 2]}-${pad(MONTHS.indexOf(parts[i + 1]) + 1)}-${pad(parts[i])}`;
    if (num && !out.has(key)) out.set(key, num[0]);
  }
  return out;
}

export async function updateThai() {
  const rows = await load('thai.json'), [y, m, d] = rows[0][0].split('-').map(Number);
  const day = new Date(Date.UTC(y - 543, m - 1, d)), end = todayTH();
  let added = 0;
  for (day.setUTCDate(day.getUTCDate() + 1); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    const [Y, M, D] = [String(day.getUTCFullYear()), pad(day.getUTCMonth() + 1), pad(day.getUTCDate())];
    const r = await get('https://www.glo.or.th/api/checking/getLotteryResult', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: D, month: M, year: Y }) });
    const row = parseThai(await r.json());
    if (row) { rows.unshift([`${+Y + 543}-${M}-${D}`, ...row]); added++; }
  }
  if (added) await save('thai.json', rows);
  console.log(`หวยไทย เพิ่ม ${added} งวด`);
}

export async function updateLao() {
  const rows = await load('lao.json');
  const [a, b] = await Promise.all(LAO.map(async u => {
    const m = parseLao(await (await get(u)).text());
    if (!m.size) throw new Error(`อ่านผลจาก ${u} ไม่ได้ หน้าเว็บอาจเปลี่ยนรูปแบบ`);
    return m;
  }));
  const have = new Set(rows.map(r => r[0])), oldest = rows.at(-1)[0];
  let added = 0;
  for (const [d, n] of a) {
    if (have.has(d) || d < oldest) continue;
    if (b.get(d) === n) { rows.push([d, n]); added++; }
    else console.log(`ข้าม ${d}: สองแหล่งยังไม่ตรงกัน (${n} / ${b.get(d) ?? 'ไม่มี'})`);
  }
  rows.sort((x, y) => (x[0] < y[0] ? 1 : -1));
  if (added) await save('lao.json', rows);
  console.log(`หวยลาว เพิ่ม ${added} งวด`);
}

if (process.argv[1]?.endsWith('update.mjs')) {
  for (const f of [updateThai, updateLao]) {
    try { await f(); } catch (e) { console.error('ผิดพลาด:', e.message); process.exitCode = 1; }
  }
}
