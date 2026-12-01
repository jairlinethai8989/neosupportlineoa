# Deployment, Backup & Rollback Plan

- **โครงการ:** NEO Support (`neo_line_oa`)
- **มาตรฐานอ้างอิง:** ระเบียบปฏิบัติงาน `IP-MS-15` (ข้อ 5.6 Deployment — Annex A 8.31, 8.32), `IP-MS-12` (การสำรองข้อมูล), และ `IP-MS-13` (การบริหารจัดการการเปลี่ยนแปลง)
- **แบบฟอร์มที่เกี่ยวข้อง:** `FM-MS-08-01` (คำร้องขอเปลี่ยนแปลงก่อน Deploy) และ `FM-MS-08-02` (ISMS Change Log หลัง Deploy)

---

## 1. ขั้นตอนก่อน Deploy (Pre-Deployment Gate)

1. **Change Approval (`FM-MS-08-01`):**
   - ยื่นแบบฟอร์ม `FM-MS-08-01` พร้อมแนบหลักฐาน Pull Request, ผล CI (`tsc`, `eslint`, `vitest`, `npm audit`, `build`), และผล UAT (`REQ_Master`)
   - ต้องได้รับอนุมัติจาก System Analyst และผู้อนุมัติตาม `IP-MS-13` (IT Manager) ก่อนดำเนินการ
2. **Segregation of Duties:**
   - เฉพาะ **DevOps / ผู้ดูแลระบบที่ได้รับมอบหมาย** เท่านั้นที่เป็นผู้ Merge PR เข้า `main` หรือกด Promote Release ขึ้น Production (Developer ไม่มีสิทธิ์แก้ไข Production โดยตรง)
3. **Pre-Deployment Backup (`IP-MS-12`):**
   - **Database:** ตรวจสอบหรือสั่ง Manual Backup / Snapshot บน Supabase Dashboard (Database > Backups) ก่อนรัน SQL Migration ทุกครั้ง
   - **Environment Variables:** บันทึก/ยืนยันสำเนาค่า Environment Variables บน Vercel (Production) โดยไม่เก็บ plaintext secrets ใน Git
   - **Git Tag:** สร้าง Release Tag (เช่น `v3.0.2`) เพื่ออ้างอิง Commit สำหรับการ Rollback

---

## 2. ขั้นตอนการ Deploy ขึ้น Production

1. หากมีการเปลี่ยนแปลงฐานข้อมูล (SQL Migration ใน `supabase/migrations/`):
   - ทดสอบรันบนสภาพแวดล้อม **Test / Staging** ก่อนเสมอ
   - ยึดหลัก **Expand-and-Contract (Zero-Downtime)** — ห้าม `DROP COLUMN` หรือ `DROP TABLE` ที่โค้ดเวอร์ชันก่อนหน้ายังใช้งานอยู่ในรอบเดียวกัน
   - รัน Migration บน Production Supabase SQL Editor และยืนยันผลสำเร็จ
2. Merge Pull Request ที่ผ่าน CI Gate และได้รับ Approval ≥ 1 คนเข้า Branch `main`
3. ติดตามสถานะ Production Build & Deployment บน Vercel Dashboard จนขึ้น `Ready`

---

## 3. แผนการย้อนกลับ (Rollback Plan)

### กรณีที่ 1: พบปัญหาฝั่ง Application (Next.js / API / UI)
- **ระยะเวลาคืนระบบ (RTO):** < 2 นาที
- **ขั้นตอน:**
  1. เข้า **Vercel Dashboard** > Project `neo_line_oa` > **Deployments**
  2. เลือก Production Deployment เวอร์ชันก่อนหน้า (Last Known Good Release)
  3. กดเมนู `...` > **Instant Rollback** เพื่อสลับ Traffic กลับทันที
  4. บน Git: เปิด Revert PR (`git revert <commit-sha>`) ผ่านกระบวนการ PR ปกติเพื่อให้โค้ดใน `main` ตรงกับ Production

### กรณีที่ 2: พบปัญหาฝั่ง Database Migration (Supabase PostgreSQL)
- **ระยะเวลาคืนระบบ (RTO):** 5–15 นาที
- **ขั้นตอน:**
  1. ทำ Application Rollback ตามกรณีที่ 1 ก่อนเพื่อหยุดการเขียนข้อมูลผิดรูปแบบ
  2. หาก Migration เป็นการเพิ่ม Index / Function / Policy / Table ใหม่ (Additive): รันคำสั่งย้อนกลับเฉพาะส่วนนั้น (เช่น `DROP POLICY`, `DROP FUNCTION`, `cron.unschedule(...)`) โดยไม่กระทบข้อมูลเดิม
  3. หากข้อมูลหลักเสียหาย: กู้คืนฐานข้อมูลจาก **Supabase Point-in-Time Recovery (PITR)** หรือ Pre-Deploy Snapshot ที่สำรองไว้ก่อน Deploy

### กรณีที่ 3: พบปัญหา Environment Variable หรือ LINE Webhook
- คืนค่า Environment Variable เดิมใน Vercel Dashboard > Settings > Environment Variables แล้วกด **Redeploy** จาก Deployment เดิม

---

## 4. การตรวจสอบหลัง Deploy และบันทึกผล (Post-Deployment Verification — `FM-MS-08-02`)

ตรวจสอบรายการต่อไปนี้ภายใน 15 นาทีหลัง Deploy แล้วบันทึกผลลงในแบบฟอร์ม **`FM-MS-08-02` (ISMS Change Log)** (จัดเก็บอย่างน้อย 3 ปี):

- [ ] หน้า `/login` เข้าสู่ระบบได้ปกติ และมีบันทึก `AUTH_LOGIN_SUCCESS` ใน Settings > Audit Logs
- [ ] ตรวจสอบ HTTP Security Headers (`X-Content-Type-Options`, `Strict-Transport-Security`, `X-Frame-Options` / `CSP`) บน Production URL
- [ ] หน้าหลัก Staff Workspace (`/`, `/inbox`, `/tickets`) โหลดได้ปกติ ไม่มี 5xx error ใน Vercel Logs
- [ ] Public LIFF Portal (`/portal`) และ LINE Webhook (`/api/line/webhook`) ทำงานและรับ-ส่งข้อความได้ปกติ
- [ ] `pg_cron` Outbox Sweep Job บน Supabase ทำงานต่อเนื่องไม่มี stuck events

> หากพบเหตุการณ์ด้านความปลอดภัยหรืออุบัติการณ์ที่ส่งผลต่อการให้บริการ ให้ดำเนินการตามขั้นตอนแจ้งเหตุ **`IP-MS-06`** ทันที
