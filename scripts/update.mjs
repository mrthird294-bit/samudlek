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

// ช่อง YouTube ที่ดึงคลิป: เพิ่มหรือลบช่องได้ที่นี่
const CHANNELS = [
  ['UCVsN6l-79VAwXIvKYukQVgw', 'thai'],         // Qi Balance Hub
  ['UCoZJSidLVGmueBT7K8Cm0LQ', 'thai'],         // ช่างนุพารวย
  ['UCWlgsBnxgTy6D5xNz2D06Fw', 'thai', 'lao'],  // สรุปข่าวร้อนใน 1 นาที
  ['UCArgLw34DK8YJwp6eXkytvA', 'lao'],          // ตรวจสลากกินแบ่งรัฐบาล
];
const TOPIC = { thai: /หวย|สลาก|เลขเด็ด|เลขเด่น|งวด/, lao: /หวยลาว|ลาวพัฒนา/ };
const BLOCK = /ล็อ[คก]|แม่น|100 ?%|เข้าชัวร์|สมัคร|เครดิต|ฝากถอน|แทง|คาสิโน|สล็อต|บาคาร่า|เว็บตรง|ฮานอย/; // ตัดคลิปโฆษณาพนันและอ้างเกินจริง
const text = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// เติมงวดเก่าทีละนิดจนถึงปี 2559 ให้สถิติละเอียดมีข้อมูลมากขึ้น
export async function backfillThai(max = 36) {
  const rows = await load('thai.json'), ask = async (Y, M, D) => {
    const r = await get('https://www.glo.or.th/api/checking/getLotteryResult', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: pad(D), month: pad(M), year: String(Y) }) });
    return parseThai(await r.json());
  };
  let [y, m, d] = rows.at(-1)[0].split('-').map(Number), added = 0, miss = 0;
  y -= 543;
  if (d >= 28) { d = 1; if (++m > 12) { m = 1; y++; } }       // งวดที่เลื่อนมาออกปลายเดือนก่อน
  let half = d >= 15 ? 2 : 1;
  while (added < max && miss < 6) {
    if (half === 2) half = 1; else { half = 2; if (--m < 1) { m = 12; y--; } }
    if (y < 2016) break;
    const at = (dd, mo = 0) => { const t = new Date(Date.UTC(y, m - 1 + mo, dd)); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
    const days = half === 2 ? [at(16), at(17), at(15)] : [at(1), at(2), at(0), at(-1), at(3)];
    let hit = false;
    for (const [Y, M, D] of days) {
      const row = await ask(Y, M, D);
      if (row) { rows.push([`${Y + 543}-${pad(M)}-${pad(D)}`, ...row]); added++; hit = true; break; }
    }
    miss = hit ? 0 : miss + 1;
  }
  if (added) await save('thai.json', rows);
  console.log(`หวยไทยงวดเก่า เพิ่ม ${added} งวด`);
}

export function parseFeed(xml) {
  const channel = text(xml.match(/<author>\s*<name>(.*?)<\/name>/)?.[1] ?? '');
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const raw = text(e.match(/<title>(.*?)<\/title>/)?.[1] ?? ''), at = e.match(/<published>(.*?)<\/published>/)?.[1];
    const d = new Date(new Date(at).getTime() + 7 * 36e5);
    return { id: e.match(/<yt:videoId>([\w-]{11})</)?.[1], raw, title: raw.replace(/#\S+|\uFFFC/g, '').trim() || raw, channel, at,
      date: `${d.getUTCFullYear() + 543}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` };
  }).filter(v => v.id && v.at);
}

export async function updateSocial() {
  const got = { thai: [], lao: [] };
  for (const [id, ...lots] of CHANNELS) {
    try {
      const videos = parseFeed(await (await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`)).text());
      for (const v of videos) {
        if (BLOCK.test(v.raw)) continue;
        const lot = TOPIC.lao.test(v.raw) ? 'lao' : TOPIC.thai.test(v.raw) ? 'thai' : null;
        if (lots.includes(lot)) got[lot].push(v);
      }
    } catch (e) { console.log(`::warning::ดึงช่อง ${id} ไม่ได้: ${e.message}`); }
  }
  const old = await load('social.json').catch(() => ({ thai: [], lao: [] }));
  const next = {};
  for (const k of ['thai', 'lao']) {
    const per = {};
    const pick = got[k].sort((a, b) => (a.at < b.at ? 1 : -1)).filter(v => (per[v.channel] = (per[v.channel] ?? 0) + 1) <= 3).slice(0, 8);
    next[k] = pick.length ? pick.map(({ id, title, channel, date }) => ({ id, title, channel, date })) : old[k];
  }
  await writeFile(new URL('social.json', DIR), JSON.stringify(next, null, 1) + '\n');
  console.log(`โซเชียล หวยไทย ${next.thai.length} คลิป หวยลาว ${next.lao.length} คลิป`);
}

if (process.argv[1]?.endsWith('update.mjs')) {
  for (const f of [updateThai, updateLao, updateSocial, () => backfillThai()]) {
    try { await f(); } catch (e) { console.error('ผิดพลาด:', e.message); process.exitCode = 1; }
  }
}
