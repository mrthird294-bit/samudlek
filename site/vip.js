{
const $ = i => document.getElementById(i), esc = x => String(x).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const MO = 'ม.ค. ก.พ. มี.ค. เม.ย. พ.ค. มิ.ย. ก.ค. ส.ค. ก.ย. ต.ค. พ.ย. ธ.ค.'.split(' '), DY = 'อาทิตย์ จันทร์ อังคาร พุธ พฤหัสบดี ศุกร์ เสาร์'.split(' ');
const baht = s => (s / 100).toLocaleString('th-TH', { minimumFractionDigits: 2 }), day = t => new Date(t * 1000).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
const iso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dth = d => { const [y, m, a] = d.split('-').map(Number); return `${a} ${MO[m - 1]} ${y > 2400 ? y : y + 543}`; };
let me, draws = [], data, delArm;
const say = t => { $('msg').textContent = t; $('msg').hidden = !t; };
async function api(method, path, b) {
  const r = await fetch('api/' + path, { method, headers: b ? { 'content-type': 'application/json' } : {}, body: b && JSON.stringify(b) });
  const j = await r.json().catch(() => null);
  if (!j) throw Error('ระบบสมาชิกยังไม่เปิดในเว็บนี้');
  if (!r.ok) throw Error(j.error);
  return j;
}
// ยืดรหัสผ่านในเครื่องก่อนส่ง รหัสผ่านจริงจึงไม่ออกจากเครื่องนี้
const cleanName = s => s.normalize('NFC').trim().toLowerCase();
async function creds(n, p, fresh) {
  const name = cleanName($(n).value), pw = $(p).value.normalize('NFC'), low = pw.toLowerCase();
  if (fresh && [...pw].length < 8) throw Error('รหัสผ่านต้องมีอย่างน้อย 8 ตัว');
  if (fresh && (low.includes(name) || new Set(low).size < 4 || /^(12345678\d*|password\d*|qwerty\w*|abcd1234|1234abcd)$/.test(low))) throw Error('รหัสผ่านนี้เดาง่ายเกินไป และห้ามมีชื่อบัญชีอยู่ข้างใน');
  const E = s => new TextEncoder().encode(s), k = await crypto.subtle.importKey('raw', E(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: E('samudlek:' + name), iterations: 600000 }, k, 256);
  return { name, key: [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('') };
}
document.querySelectorAll('[data-show]').forEach(c => c.onchange = () => { $(c.dataset.show).type = c.checked ? 'text' : 'password'; });
const run = (el, ev, f) => $(el).addEventListener(ev, async e => { e.preventDefault(); say(''); const b = e.submitter || e.currentTarget; if (b.tagName === 'BUTTON') b.disabled = true; try { await f(e); } catch (x) { say(x.message); } finally { b.disabled = false; } });

async function load() {
  me = await api('GET', 'me');
  const m = me.member, vip = m?.vip, can = me.open || me.admin, tri = me.trialOpen || me.admin;
  $('state').textContent = !m ? (me.trialOpen ? 'ทดลองใช้ฟรี 48 ชั่วโมงได้เลย' : me.open ? 'สมัครแล้วจ่ายด้วยพร้อมเพย์' : 'เร็ว ๆ นี้ ยังไม่เปิดรับสมาชิก') : (m.name ? `${m.name} (สมาชิกหมายเลข ${m.id}) ` : `สมาชิกหมายเลข ${m.id} `) + (m.trying ? `ทดลองใช้ฟรีถึง ${new Date(m.vipUntil * 1000).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} น.` : vip ? `เป็น VIP ถึง ${day(m.vipUntil)}` : 'ยังไม่ได้เป็น VIP');
  $('s-in').hidden = $('golog').hidden = !!m; $('s-set').hidden = !m?.byCode;
  if (m?.byCode) { $('set-h').textContent = m.name ? 'ตั้งรหัสผ่านใหม่' : 'ตั้งชื่อและรหัสผ่าน'; $('set-p').textContent = m.name ? 'ตั้งแล้วเครื่องอื่นที่เข้าไว้ด้วยชื่อนี้จะต้องเข้าใหม่' : 'ครั้งหน้าเข้าด้วยชื่อกับรหัสผ่านได้เลย VIP และข้อมูลเดิมอยู่ครบ เก็บรหัส 16 ตัวไว้ใช้ตอนลืมรหัสผ่าน'; if (!$('an').value) $('an').value = m.name || ''; }
  $('joinbox').hidden = !can && !tri; $('s-trial').hidden = !tri || (m && !m.canTry); $('acct').hidden = !m; $('s-vip').hidden = !vip;
  $('refund').textContent = me.refund || 'จะแจ้งก่อนเปิดรับสมาชิก';
  $('contact').innerHTML = /^https:/.test(me.contact) ? `<a href="${esc(me.contact)}" rel="noopener">ติดต่อผู้ดูแล</a>` : '';
  $('plans').innerHTML = Object.entries(me.plans).map(([k, p]) => `<div><h3>${esc(p.name)}</h3><div class="num">${p.baht}</div><p class="soft">บาท${p.months > 1 ? ` ตกเดือนละ ${Math.round(p.baht / p.months)} บาท` : ' ต่อเดือน'}</p><button data-plan="${k}" ${can ? '' : 'disabled'}>${can ? (vip && !m.trying ? 'ต่ออายุ' : 'เลือกแพ็กนี้') : 'เร็ว ๆ นี้'}</button></div>`).join('');
  pay(); if (vip) { data = m.data || { numbers: [], budget: 0, book: [] }; await tools(); }
}
function pay() {
  const o = me.order; $('s-pay').hidden = !o && me.lastStatus !== 'rejected';
  if (!o) { $('pay').innerHTML = me.lastStatus === 'rejected' ? '<h2>ไม่พบยอดโอนของรายการล่าสุด</h2><p>ถ้าโอนแล้ว ให้ติดต่อผู้ดูแลพร้อมหลักฐานการโอน</p>' : ''; return; }
  if (o.status === 'claimed') { $('pay').innerHTML = `<h2>รอตรวจยอด ${baht(o.satang)} บาท</h2><p>ผู้ดูแลจะตรวจเงินเข้าแล้วเปิด VIP ให้ กลับมาเช็กหน้านี้ได้ภายหลัง รายการที่ ${o.id}</p><button class="ghost" data-act="reload">เช็กสถานะ</button>`; return; }
  const q = qrcode(0, 'M'); q.addData(o.qr); q.make();
  $('pay').innerHTML = `<h2>สแกนจ่ายด้วยแอปธนาคาร</h2><p>แพ็ก${esc(me.plans[o.plan].name)} โอนให้ตรงถึงเศษสตางค์ เพราะใช้ยอดนี้จับคู่กับรายการของคุณ</p><div class="qr">${q.createSvgTag({ cellSize: 6, margin: 12, scalable: true })}<div class="num">${baht(o.satang)}</div>บาท พร้อมเพย์</div><p style="margin-top:14px" class="soft">ตรวจชื่อผู้รับในแอปก่อนยืนยัน จ่ายภายใน 24 ชั่วโมง จ่ายในมือถือเครื่องนี้ได้โดยแคปหน้าจอ แล้วเลือกรูปในแอปธนาคาร</p><button data-act="claim">โอนแล้ว แจ้งผู้ดูแล</button>`;
}
$('pay').addEventListener('click', async e => {
  const a = e.target.dataset.act; if (!a) return; e.target.disabled = true; say('');
  try { if (a === 'claim') await api('POST', 'orders/claim', { id: me.order.id }); await load(); } catch (x) { say(x.message); e.target.disabled = false; }
});
$('plans').addEventListener('click', async e => {
  const p = e.target.dataset.plan; if (!p) return; say('');
  if (!me.member) { say('สร้างบัญชีหรือเข้าสู่ระบบก่อน แล้วค่อยเลือกแพ็ก'); $('s-in').scrollIntoView(); return; }
  e.target.disabled = true;
  try { await api('POST', 'orders', { plan: p }); await load(); $('s-pay').scrollIntoView(); } catch (x) { say(x.message); e.target.disabled = false; }
});
run('f-join', 'submit', async () => { if (!$('adult').checked) throw Error('ติ๊กยืนยันอายุและเงื่อนไขก่อน'); $('code').textContent = (await api('POST', 'join', { adult: true, ...await creds('jn', 'jp', true) })).code; $('jp').value = ''; await load(); $('s-code').hidden = false; $('s-code').scrollIntoView(); });
run('copy', 'click', async () => { try { await navigator.clipboard.writeText($('code').textContent); say('คัดลอกแล้ว'); } catch { say('คัดลอกไม่ได้ จดหรือแคปหน้าจอไว้แทน'); } });
run('saved', 'click', () => { $('s-code').hidden = true; $('code').textContent = ''; ($('s-trial').hidden ? $('s-plans') : $('s-trial')).scrollIntoView(); });
run('try', 'click', async () => { if (!me.member) { $('s-in').scrollIntoView(); throw Error('สร้างบัญชีก่อน แล้วกดเริ่มทดลองอีกครั้ง'); } await api('POST', 'trial', {}); await load(); say('เริ่มทดลองแล้ว ใช้ได้ 48 ชั่วโมง'); $('s-vip').scrollIntoView(); });
run('f-login', 'submit', async () => { await api('POST', 'login', await creds('ln', 'lp')); $('lp').value = ''; await load(); scrollTo(0, 0); });
run('f-code', 'submit', async () => { await api('POST', 'login', { code: $('c').value }); $('c').value = ''; await load(); $('s-set').scrollIntoView(); });
run('f-acct', 'submit', async () => { await api('POST', 'account', await creds('an', 'ap', true)); $('ap').value = ''; await load(); say('บันทึกแล้ว ครั้งหน้าใช้ชื่อกับรหัสผ่านนี้ได้ทุกเครื่อง'); });
run('logout', 'click', async () => { await api('POST', 'logout', {}); location.reload(); });
run('del', 'click', async () => { if (!delArm) { delArm = 1; $('del').textContent = 'กดอีกครั้งเพื่อลบถาวร'; say('ลบแล้วกู้คืนไม่ได้ วัน VIP ที่เหลือจะหายไปด้วย'); return; } await api('DELETE', 'me'); location.reload(); });

const save = async next => { await api('PUT', 'data', next); data = next; draw(); };
async function tools() {
  if (!draws.length) {
    draws = (await (await fetch('data/thai.json')).json()).map(p => ({ d: p[0], six: p[1], front: [p[2], p[3]], back: [p[4], p[5]], two: p[6] }));
    const opt = (a, f, all) => `<option value="">${all}</option>` + a.map(v => `<option value="${v}">${f(v)}</option>`).join('');
    $('y').innerHTML = opt([...new Set(draws.map(r => r.d.slice(0, 4)))], v => v, 'ทุกปี'); $('m').innerHTML = opt(MO.map((_, i) => i + 1), v => MO[v - 1], 'ทุกเดือน'); $('w').innerHTML = opt(DY.map((_, i) => i), v => DY[v], 'ทุกวัน');
    $('bd').value = iso();
  }
  draw(); stats();
}
function hits(q, r) {
  const o = [];
  if (q.length === 2) { if (r.two === q) o.push('ท้าย 2 ตัว'); }
  else if (q.length === 3) { if (r.front.includes(q)) o.push('หน้า 3 ตัว'); if (r.back.includes(q)) o.push('ท้าย 3 ตัว'); }
  else { if (r.six === q) o.push('รางวัลที่ 1'); if (r.front.includes(q.slice(0, 3))) o.push('หน้า 3 ตัว'); if (r.back.includes(q.slice(3))) o.push('ท้าย 3 ตัว'); if (r.two === q.slice(4)) o.push('ท้าย 2 ตัว'); }
  return o;
}
function draw() {
  const r = draws[0];
  $('nums').innerHTML = data.numbers.map((n, i) => { const h = hits(n, r); return `<div class="item"><span class="num" style="font-size:28px">${n}</span><span>${h.length ? `<span class="hit">ตรง ${h.join(', ')}</span>` : 'ไม่ตรง'} งวด ${dth(r.d)}</span><button class="ghost" data-i="${i}">ลบ</button></div>`; }).join('') || '<p>ยังไม่มีเลขที่บันทึก</p>';
  const mo = iso().slice(0, 7), cur = data.book.filter(e => e.d.startsWith(mo)), S = (a, k) => a.reduce((t, e) => t + e[k], 0), f = n => n.toLocaleString('th-TH');
  const sp = S(cur, 'spent'), net = S(data.book, 'won') - S(data.book, 'spent');
  $('sum').innerHTML = `<div><span class="num">${f(sp)}</span>จ่ายเดือนนี้</div><div><span class="num">${data.budget ? f(Math.max(data.budget - sp, 0)) : '-'}</span>งบที่เหลือ</div><div><span class="num">${net > 0 ? '+' : ''}${f(net)}</span>ได้เสียรวมทั้งหมด</div>` + (data.budget && sp > data.budget ? `<p style="grid-column:1/-1;margin:0"><span class="hit">เกินงบเดือนนี้ ${f(sp - data.budget)} บาท</span></p>` : '');
  if (document.activeElement !== $('bud')) $('bud').value = data.budget || '';
  $('book').innerHTML = data.book.map((e, i) => [e, i]).sort((a, b) => a[0].d < b[0].d ? 1 : -1).map(([e, i]) => `<div class="item"><span>${dth(e.d)} ${esc(e.note)}</span><span>จ่าย ${f(e.spent)} ได้ ${f(e.won)}</span><button class="ghost" data-i="${i}">ลบ</button></div>`).join('');
}
function stats() {
  const y = $('y').value, m = $('m').value, w = $('w').value;
  const R = draws.filter(r => { const [a, b, c] = r.d.split('-').map(Number); return (!y || a === +y) && (!m || b === +m) && (!w || new Date(a - 543, b - 1, c).getDay() === +w); }), c = {};
  R.forEach(r => c[r.two] = (c[r.two] || 0) + 1);
  const top = Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);
  $('stn').textContent = R.length ? `เลขท้าย 2 ตัวจาก ${R.length} งวด เป็นสถิติที่ผ่านมา ไม่ได้บอกผลงวดหน้า` : 'ไม่มีงวดที่ตรงเงื่อนไข';
  $('st').innerHTML = top.map(([k, v]) => `<div><span class="num">${k}</span> ${v} ครั้ง</div>`).join('');
}
['y', 'm', 'w'].forEach(i => $(i).onchange = stats);
run('f-num', 'submit', async () => { const n = $('n').value.replace(/\D/g, ''); if (![2, 3, 6].includes(n.length)) throw Error('ใส่เลข 2, 3 หรือ 6 หลัก'); if (!data.numbers.includes(n)) await save({ ...data, numbers: [n, ...data.numbers] }); $('n').value = ''; });
run('f-book', 'submit', async () => { await save({ ...data, book: [...data.book, { d: $('bd').value, spent: Math.round(+$('bs').value || 0), won: Math.round(+$('bw').value || 0), note: $('bt').value }] }); $('bs').value = ''; $('bw').value = 0; $('bt').value = ''; });
run('bud', 'change', () => save({ ...data, budget: Math.max(Math.round(+$('bud').value || 0), 0) }));
for (const [id, k] of [['nums', 'numbers'], ['book', 'book']]) $(id).addEventListener('click', async e => { const i = e.target.dataset.i; if (i === undefined) return; try { await save({ ...data, [k]: data[k].filter((_, j) => j !== +i) }); } catch (x) { say(x.message); } });
load().catch(e => { $('state').textContent = 'เร็ว ๆ นี้'; $('s-plans').hidden = false; $('refund').textContent = 'จะแจ้งก่อนเปิดรับสมาชิก'; $('plans').innerHTML = [['รายเดือน', 99], ['3 เดือน', 249], ['รายปี', 799]].map(([a, b]) => `<div><h3>${a}</h3><div class="num">${b}</div><p class="soft">บาท</p><button disabled>เร็ว ๆ นี้</button></div>`).join(''); });
}
