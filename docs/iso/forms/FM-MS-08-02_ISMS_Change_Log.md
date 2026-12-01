# แบบฟอร์มบันทึกการเปลี่ยนแปลง (ISMS Change Log — FM-MS-08-02)

- **รหัสเอกสาร:** `FM-MS-08-02` (อ้างอิง `IP-MS-13` และ `IP-MS-15` ข้อ 5.6 และข้อ 6)
- **ระบบ:** NEO Support (`neo_line_oa`)
- **ระยะเวลาจัดเก็บ:** 3 ปี (วิธีการทำลายเมื่อครบกำหนด: Delete)

---

## ตารางบันทึกการเปลี่ยนแปลง (Change Log Register)

| ลำดับ | เลขที่คำร้อง (`FM-MS-08-01`) | วันที่ Deploy | เวอร์ชัน / Commit / PR | รายละเอียดการเปลี่ยนแปลงโดยย่อ | ผู้ดำเนินการ (DevOps) | ผู้อนุมัติ (IT Manager) | ผลตรวจสอบหลัง Deploy (Post-Deploy Check) | สถานะ |
| :---: | :--- | :---: | :--- | :--- | :--- | :--- | :--- | :---: |
| 1 | `CHG-2026-1201-01` | `[DD/MM/2569]` | `chore/iso-27001-hardening` (`1b64c13`) / PR `#...` | ISO 27001 (`IP-MS-15`) Technical Hardening: Security Headers, Open Redirect fix, Auth Audit Log, API Error Sanitization, แทนที่ `xlsx` ด้วย `write-excel-file`, เพิ่ม CI Gate & เอกสาร ISO | `[ระบุชื่อ]` | `[ระบุชื่อ]` | [ ] Login & Audit Log ปกติ<br>[ ] Security Headers ครบ<br>[ ] LIFF Portal & Excel Export ปกติ<br>[ ] ไม่มี 5xx ใน Vercel Logs | `[รอ Deploy / สำเร็จ / Rollback]` |

---

## รายการตรวจรับหลัง Deploy (Post-Deploy Verification Checklist สำหรับ `CHG-2026-1201-01`)

- [ ] ทดสอบเข้าสู่ระบบที่ `/login` สำเร็จ และพบรายการ `AUTH_LOGIN_SUCCESS` ในเมนู **Settings > Audit Logs**
- [ ] ทดสอบกรอกรหัสผ่านผิด และพบรายการ `AUTH_LOGIN_FAILED` (แสดง identifier แบบ masked, ไม่เก็บรหัสผ่าน)
- [ ] ตรวจสอบ Response Headers ของ Production URL พบ `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Referrer-Policy`, และ `X-Frame-Options` / `CSP`
- [ ] ทดสอบเปิดหน้า LINE LIFF (`/portal`) ภายในแอป LINE ว่าแสดงผลได้ปกติไม่ถูกบล็อกโดย CSP
- [ ] ทดสอบดาวน์โหลดไฟล์ Excel จากหน้า Reports / Audit Logs ว่าเปิดไฟล์ได้ถูกต้อง
- [ ] ตรวจสอบ Vercel Production Logs และ Supabase `pg_cron` Outbox Sweep ไม่พบข้อผิดพลาดผิดปกติ

**ผู้ตรวจสอบหลัง Deploy:** `[ระบุชื่อ]` | **วันที่/เวลา:** `[DD/MM/2569 HH:MM]`
