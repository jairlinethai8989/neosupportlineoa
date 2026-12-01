# แบบฟอร์มแผนการเปลี่ยนแปลงด้านความมั่นคงปลอดภัยสารสนเทศ (FM-MS-08-01)

- **รหัสเอกสาร:** `FM-MS-08-01` (อ้างอิง `IP-MS-13` และ `IP-MS-15` ข้อ 5.6)
- **เลขที่คำร้อง (Change ID):** `CHG-2026-1201-01`
- **วันที่ยื่นคำร้อง:** `01/12/2569` *(ปรับแก้ตามวันที่ยื่นจริง)*
- **ผู้ยื่นคำร้อง:** `[ระบุชื่อ Developer / System Analyst]`
- **ระบบที่เกี่ยวข้อง:** NEO Support (`neo_line_oa`) — Next.js App Router + Supabase + Vercel
- **Branch / Pull Request:** `chore/iso-27001-hardening` → `main` (Commit `1b64c13`)

---

## 1. รายละเอียดการเปลี่ยนแปลง (Change Description)

ปรับปรุงความมั่นคงปลอดภัยทางเทคนิคและการควบคุมกระบวนการพัฒนา (Technical Hardening & Secure SDLC CI Gate) ให้สอดคล้องกับมาตรฐาน **ISO/IEC 27001:2022 (`IP-MS-15`)**:

1. **HTTP Security Headers (Secure by Default):** เพิ่ม `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`, `Permissions-Policy`, และ `X-Frame-Options` / `CSP frame-ancestors` ใน `next.config.mjs` (คงสิทธิ์การทำงานของ LINE LIFF บน `/portal`, `/survey`, `/hospital`, `/escalate`)
2. **ป้องกัน Open Redirect:** เพิ่ม `sanitizeRedirectPath` ใน `/login` เพื่ออนุญาตเฉพาะ internal relative path
3. **Authentication Audit Logging:** บันทึกเหตุการณ์ `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILED` (ปิดบัง identifier ตาม PDPA), และ `AUTH_LOGOUT` ลง `system_logs`
4. **ป้องกัน Error Message Leakage:** ปรับ API Routes ทั้งหมด (32 จุด) ไม่ให้เปิดเผย `error.message` เชิงเทคนิคแก่ผู้ใช้
5. **แก้ไขช่องโหว่ Dependency:** ถอด `xlsx@0.18.5` (ที่มี CVE) เปลี่ยนเป็น `write-excel-file` (Zero-CVE, MIT) และรัน `npm audit fix` (ลดช่องโหว่จาก 34 เหลือ 8 รายการ)
6. **ทำความสะอาด Repository & เพิ่ม CI Gate:** ลบสคริปต์ทดลอง 12 ไฟล์, เพิ่ม `.github/workflows/ci.yml`, `pull_request_template.md`, `dependabot.yml`, `CODEOWNERS`, และเอกสารใน `docs/iso/`

---

## 2. การประเมินผลกระทบและความเสี่ยง (Impact & Risk Assessment)

- **ระดับความเสี่ยง:** ต่ำ (Low) — ไม่มีการเปลี่ยนแปลง Database Schema / SQL Migration
- **ผลกระทบต่อผู้ใช้งาน (Downtime):** ไม่มี (Zero-Downtime Deployment ผ่าน Vercel)
- **จุดเฝ้าระวังหลัง Deploy:**
  - การโหลดหน้า Public LIFF ภายในแอป LINE (`CSP frame-ancestors`)
  - การส่งออกรายงาน Excel ทั้ง 5 จุด (ใช้ `write-excel-file`)
  - การบันทึก Audit Log ตอนเข้าสู่ระบบ/ออกจากระบบ

---

## 3. หลักฐานผลการทดสอบก่อน Deploy (Pre-Deployment Test Evidence — `REQ_Master`)

| รายการทดสอบ | เครื่องมือ / คำสั่ง | ผลลัพธ์ |
| :--- | :--- | :---: |
| TypeScript Static Type Check | `npx tsc --noEmit` | ✅ ผ่าน (0 errors) |
| Static Code Analysis (Lint) | `npx eslint` | ✅ ผ่าน (0 errors, 0 warnings) |
| Unit & Security Tests | `npx vitest run` | ✅ ผ่าน 20/20 files (73/73 tests) |
| Security Invariants | Zero `xlsx` imports, Zero API error leaks, Zero browser DB calls | ✅ ผ่านทั้งหมด |
| Production Build | `npm run build` | ✅ ผ่านครบ 66 routes |
| GitHub Actions CI (`Secure SDLC CI Gate`) | PR Status Check | [ ] ผ่าน (แนบลิงก์ PR Run) |
| User Acceptance Test (UAT) | สภาพแวดล้อม Test/Preview (ข้อมูลจำลอง) | [ ] ผ่าน (`REQ_Master`) |

---

## 4. แผนสำรองข้อมูลและแผนการย้อนกลับ (Backup & Rollback Plan — `IP-MS-12`)

- **การสำรองข้อมูลก่อน Deploy:**
  - [ ] ยืนยัน Supabase Automated Backup / Snapshot ล่าสุดก่อน Merge
  - [ ] ยืนยัน Git Tag เวอร์ชันก่อนหน้า (`v3.0.1` / Commit `58305dd`)
- **ขั้นตอน Rollback (RTO < 2 นาที):**
  1. เข้า Vercel Dashboard > Project `neo_line_oa` > Deployments > เลือก Release ก่อนหน้า (`v3.0.1`) > กด **Instant Rollback**
  2. เปิด Revert PR บน GitHub เพื่อย้อนโค้ดใน `main` ให้ตรงกับ Production *(รายละเอียดเต็มใน `docs/iso/DEPLOYMENT_AND_ROLLBACK_PLAN.md`)*

---

## 5. การทบทวนและอนุมัติ (Review & Approval — `IP-MS-13`)

| บทบาท | ชื่อ - สกุล | ผลการพิจารณา | วันที่ | ลายมือชื่อ / อ้างอิง PR |
| :--- | :--- | :---: | :---: | :--- |
| **ผู้ทบทวนโค้ด (Code Reviewer)** | `[ระบุชื่อ]` | [ ] อนุมัติ / [ ] แก้ไข | `../../2569` | PR Approval #... |
| **นักวิเคราะห์ระบบ (System Analyst)** | `[ระบุชื่อ]` | [ ] อนุมัติผลทดสอบ | `../../2569` | |
| **ผู้อนุมัติเปลี่ยนแปลง (IT Manager)** | `[ระบุชื่อ]` | [ ] อนุมัติขึ้น Production | `../../2569` | |
| **ผู้ดำเนินการ Deploy (DevOps)** | `[ระบุชื่อ]` | [ ] ดำเนินการแล้ว | `../../2569` | Vercel Deployment ID: ... |
