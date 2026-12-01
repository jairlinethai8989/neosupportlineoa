## สรุปการเปลี่ยนแปลง (Change Summary)

- **ประเภทการเปลี่ยนแปลง:** [ ] Feature ใหม่ | [ ] Bug Fix | [ ] Security Hardening | [ ] Refactor / Chore
- **เอกสารอ้างอิง (IP-MS-15 / IP-MS-13):**
  - SRS / Design Ref (`FM-SA-01-xx`): `N/A หรือระบุเลขเอกสาร`
  - Change Request (`FM-MS-08-01`): `N/A หรือระบุเลขคำร้อง`
  - Test / UAT Record (`REQ_Master`): `N/A หรือระบุลิงก์/รหัสผลทดสอบ`

---

## จุดตรวจผ่านความปลอดภัย — Secure SDLC Checklist (IP-MS-15)

### 1. Secure Coding & Design (Annex A 8.27, 8.28)
- [ ] มีการตรวจสอบข้อมูลนำเข้าทุกจุด (Input Validation เช่น Zod) และใช้ Parameterized Query (ไม่มี raw SQL concatenation)
- [ ] ไม่มีรหัสผ่าน, API Key, Token หรือข้อมูลลับ (Hardcoded Secrets) ใน Source Code
- [ ] จัดการข้อผิดพลาดโดยไม่เปิดเผย `error.message` ทางเทคนิคหรือ Stack Trace แก่ผู้ใช้งาน
- [ ] คงหลักการ Least Privilege และ Server-First (ไม่มี `supabase.from(...)` ฝั่งเบราว์เซอร์)
- [ ] มีการบันทึก Audit Log สำหรับเหตุการณ์สำคัญ (การเข้าสู่ระบบ, การแก้ไขข้อมูล, การเปลี่ยนสิทธิ์)
- [ ] หากมีการเพิ่ม Library ใหม่: ตรวจสอบแล้วว่ายังได้รับการสนับสนุน ไม่มี Critical/High CVE และสัญญาอนุญาต (License) ถูกต้อง

### 2. Testing & Test Data (Annex A 8.29, 8.33)
- [ ] ทดสอบบนสภาพแวดล้อม Development / Test ที่แยกจาก Production เท่านั้น
- [ ] ใช้ข้อมูลจำลอง (Synthetic) หรือข้อมูลที่ปิดบังแล้ว (Masked Data) — **ไม่ใช้ข้อมูลจริงที่มี PDPA**
- [ ] `npx tsc --noEmit`, `npm run lint`, `npm run test:unit`, และ `npm run build` ผ่านทั้งหมด

### 3. Deployment & Rollback Readiness (Annex A 8.31, 8.32)
- [ ] ระบุแผนการย้อนกลับ (Rollback Plan) หากมี Database Migration หรือ Breaking Change (อ้างอิง `docs/iso/DEPLOYMENT_AND_ROLLBACK_PLAN.md`)
- [ ] ผ่านการทบทวนโค้ด (Code Review) จากผู้ที่ไม่ใช่ผู้เขียนโค้ดอย่างน้อย 1 คนก่อน Merge เข้า `main`

---

## แผนการย้อนกลับ (Rollback Plan สำหรับ PR นี้)
> ระบุขั้นตอนการ Rollback หากพบปัญหาหลัง Deploy (เช่น Vercel Instant Rollback / SQL Down-Migration):
- 
