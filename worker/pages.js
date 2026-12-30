// หน้าที่ Google อ่านได้โดยตรง สร้างจากข้อมูลล่าสุดทุกครั้งที่เปิด
const BASE = 'https://samudlek.mrthird294.workers.dev/';
export const DREAM = ["คนตาย แหวน กำไล นาฬิกาข้อมือ หลุม ล้อรถ จาน ชาม กลอง กระดุม","นก ไก่ หนู มด หนอน ปากกา ดินสอ เสาบ้าน ไม้ไผ่ ดอกบัว ดิน เส้นผม เชือก เทียน สร้อย พระอาทิตย์","ของเป็นคู่ ตะเกียบ ต่างหู เสื้อ กางเกง รองเท้า ถนน แขน ขา น้ำ เลือด ขวด ข้าวสาร ผีเสื้อ พระจันทร์","ส้อม คราด สามเหลี่ยม หลังคา ทางสามแพร่ง ตุ๊กตุ๊ก พัดลม เต่า เสือ สามเณร เตาไฟ","สุนัข หมา แมว วัว ควาย แกะ รถยนต์ เครื่องบิน กล่อง หนังสือ ไพ่ หน้าต่าง ประตู","งูใหญ่ พญานาค มังกร พระ ครู หมอ โรงเรียน ศีรษะ ดอกไม้ มือ เท้า ว่าว เมฆ","ผู้หญิง นางงาม ดารา คนรัก คู่รัก งูเล็ก ลูกเต๋า กุญแจ ต้นไม้ หวี ร่ม หมวก เครื่องประดับ","มีด จอบ หิน ทราย เหล็ก พลั่ว ตุ๊กแก จิ้งจก จิ้งหรีด คอมพิวเตอร์ สายไฟ จรวด ยานอวกาศ ตึก","ห่วง โซ่ พวงกุญแจ แว่นตา คนรวย ญาติผู้ใหญ่ วัง เจดีย์ เป็ด แมงป่อง ปลวก ปลิง","พระราชา ราชินี ฉัตร พ่อแม่ พระพุทธรูป เจดีย์ ภูเขา ลิง ยักษ์ กำแพง เทวดา กุ้ง ช้าง ต้นไม้ใหญ่"];
const MO = 'มกราคม กุมภาพันธ์ มีนาคม เมษายน พฤษภาคม มิถุนายน กรกฎาคม สิงหาคม กันยายน ตุลาคม พฤศจิกายน ธันวาคม'.split(' ');
const day = d => { const [y, m, a] = d.split('-').map(Number); return `${a} ${MO[m - 1]} ${y}`; };
const esc = x => String(x).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

const page = (path, title, desc, h1, intro, body) => new Response(`<!DOCTYPE html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}"><link rel="canonical" href="${BASE}${path}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${BASE}${path}"><meta property="og:image" content="${BASE}icons/512.png">
<meta name="theme-color" content="#c4161f"><link rel="icon" href="icons/192.png"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chonburi&family=Sarabun:wght@400;600;700&display=swap"><link rel="stylesheet" href="app.css">
<style>table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;margin-bottom:34px}th,td{text-align:left;vertical-align:top;padding:10px 10px 10px 0;border-top:1px solid var(--line)}th{font-size:14px;border:0}td.num{font-size:25px;line-height:1.2;color:var(--key)}nav{display:flex;flex-wrap:wrap;gap:4px 20px}@media(max-width:600px){td{font-size:15px}}</style></head><body>
<header><div class="in"><nav><a href="./">สมุดเลข</a><a href="results">ผลย้อนหลัง</a><a href="dream">ฝันเป็นเลข</a></nav><h1>${esc(h1)}</h1><p>${esc(intro)}</p></div></header>
<main><section><div class="in">${body}<p class="soft">ข้อมูลเพื่อการอ่านเท่านั้น ไม่รับซื้อหรือขายหวย สำหรับผู้มีอายุ 20 ปีขึ้นไป หากการเล่นเริ่มกระทบเงินหรือครอบครัว โทรสายด่วนสุขภาพจิต <a href="tel:1323">1323</a></p></div></section></main></body></html>`,
  { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=600' } });

export const pages = {
  async '/results'(env, url) {
    const rows = await (await env.ASSETS.fetch(new URL('/data/thai.json', url))).json(), years = {};
    for (const r of rows) (years[r[0].slice(0, 4)] ??= []).push(r);
    const ys = Object.keys(years).sort().reverse(), n = rows[0], span = ys.length > 1 ? `ปี ${ys.at(-1)} ถึง ${ys[0]}` : `ปี ${ys[0]}`;
    return page('results', `ผลหวยย้อนหลัง ${span} ผลสลากกินแบ่งรัฐบาลทุกงวด`, `ตรวจหวยย้อนหลัง ${rows.length} งวด ${span} งวดล่าสุด ${day(n[0])} รางวัลที่ 1 ${n[1]} เลขท้าย 2 ตัว ${n[6]}`,
      'ผลหวยย้อนหลัง', `ล่าสุด ${day(n[0])} รางวัลที่ 1 ${n[1]} เลขท้าย 2 ตัว ${n[6]}`,
      ys.map(y => `<h2>ผลสลากกินแบ่งรัฐบาล ปี ${esc(y)}</h2><table><thead><tr><th>งวด</th><th>รางวัลที่ 1</th><th>หน้า 3 / ท้าย 3</th><th>ท้าย 2</th></tr></thead><tbody>${years[y].map(r => `<tr><td>${esc(day(r[0]))}</td><td>${esc(r[1])}</td><td>${esc(r[2])} ${esc(r[3])}<br>${esc(r[4])} ${esc(r[5])}</td><td class="num">${esc(r[6])}</td></tr>`).join('')}</tbody></table>`).join('') + '<p>โปรดตรวจผลกับ <a href="https://www.glo.or.th/">สำนักงานสลากกินแบ่งรัฐบาล</a> ทุกครั้ง</p>');
  },
  async '/dream'() {
    const words = {};
    DREAM.forEach((t, i) => t.split(' ').forEach(w => (words[w] ??= []).push(i)));
    const L = Object.entries(words).sort((a, b) => a[0].localeCompare(b[0], 'th'));
    return page('dream', 'ฝันเห็นอะไร ได้เลขอะไร ตารางทำนายฝันเป็นเลข', `รวมความฝัน ${L.length} อย่างกับเลขตามตำรา เช่น ฝันเห็นงูใหญ่ พระ ช้าง ปลิง น้ำ เรียงตามตัวอักษร`,
      'ฝันเห็นอะไร ได้เลขอะไร', 'เรียงตามตัวอักษร เป็นความเชื่อส่วนบุคคล ไม่ได้เพิ่มโอกาสถูกรางวัล',
      `<table><thead><tr><th>ฝันเห็น</th><th>เลข</th></tr></thead><tbody>${L.map(([w, n]) => `<tr><td>ฝันเห็น${esc(w)}</td><td class="num">${n.join(', ')}</td></tr>`).join('')}</tbody></table><p>ตามตำราที่เผยแพร่ใน <a href="https://today.line.me/th/v3/article/mWl0DMZ">LINE TODAY</a> ตำราอื่นอาจให้เลขต่างกัน</p>`);
  },
};
