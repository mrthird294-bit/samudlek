# สมุดเลข

## เปิดเว็บจริง (ทำบนคอม)
1. สมัคร github.com แล้วกด New repository ตั้งชื่อ `samudlek` เลือก Public แล้วกด Create
2. ไปที่ Settings > Pages ตรง Source เลือก **GitHub Actions**
3. กลับหน้าแรกของ repo กด "uploading an existing file" แล้วลากทุกอย่างในโฟลเดอร์นี้ลงไป รวมโฟลเดอร์ `.github` แล้วกด Commit changes
4. เปิดแท็บ Actions รอจนขึ้นเครื่องหมายถูกสีเขียว เว็บจะอยู่ที่ `https://ชื่อผู้ใช้.github.io/samudlek/`

ถ้าไม่เห็นโฟลเดอร์ `.github` ใน repo ให้กด Add file > Create new file ตั้งชื่อ `.github/workflows/update.yml` แล้ววางเนื้อหาจากไฟล์นั้น
ถ้าทำข้อ 2 ทีหลัง ให้เปิดแท็บ Actions แล้วกด Run workflow อีกครั้ง

## แก้ข้อมูล
- ผลหวย `site/data/thai.json` และ `lao.json` อัปเดตเอง
- เลขเด็ด `site/data/tips.json` แก้เองทุกงวด: `draw` คืองวด, `checked` คือวันที่รวบรวม (ปี พ.ศ.)
- ถ้าดึงผลไม่สำเร็จ แท็บ Actions จะขึ้นกากบาทแดง เว็บยังเปิดได้ด้วยผลล่าสุดที่มี
