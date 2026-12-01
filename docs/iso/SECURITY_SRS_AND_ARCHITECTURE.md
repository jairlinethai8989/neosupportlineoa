# Security Requirements (SRS) & Secure Architecture Baseline

- **โครงการ:** NEO Support — Omnichannel & Hospital Command Portal (`neo_line_oa`)
- **มาตรฐานอ้างอิง:** ระเบียบปฏิบัติงาน `IP-MS-15` (วงจรการพัฒนาซอฟต์แวร์ที่ปลอดภัย — Secure SDLC) ตาม **ISO/IEC 27001:2022 Annex A ข้อ 8.4, 8.25–8.29, 8.31–8.33**
- **แบบฟอร์มที่เกี่ยวข้อง:** `FM-SA-01-xx` (SRS & Design), `FM-MS-03-01` (Risk Assessment)

---

## 1. ข้อกำหนดด้านความมั่นคงปลอดภัย — Requirements (IP-MS-15 ข้อ 5.2 / Annex A 8.26)

| ข้อกำหนดตาม IP-MS-15 | แนวทางปฏิบัติในระบบ NEO Support | ตำแหน่งโค้ด/การตั้งค่าหลัก |
| :--- | :--- | :--- |
| **1) Authentication & Password Policy** | ใช้ Supabase Auth (JWT Session + HttpOnly Cookies) ตรวจสอบทุกคำขอฝั่ง Server ผ่าน `middleware.ts` + HMAC-signed `x-neo-auth-uid` header พร้อมป้องกัน Open Redirect (`sanitizeRedirectPath`) | `middleware.ts`, `src/app/(auth)/login/page.tsx`, `src/lib/security/safeRedirect.ts` |
| **2) Authorization / Role (RBAC)** | แบ่งบทบาท `Admin`, `Supervisor`, `Agent` พร้อม Project-scoped membership (`project_members`) และ RLS บน PostgreSQL; ตรวจสิทธิ์ทุก Server Action และ API Route ฝั่ง Server | `src/modules/*/service.ts`, `src/lib/auth/`, `supabase/migrations/` |
| **3) Audit Logging** | บันทึกเหตุการณ์สำคัญทั้งหมดลงตาราง `system_logs` และ `ticket_logs` ครอบคลุมการเข้าสู่ระบบสำเร็จ (`AUTH_LOGIN_SUCCESS`), เข้าสู่ระบบล้มเหลว (`AUTH_LOGIN_FAILED`), ออกจากระบบ (`AUTH_LOGOUT`), การจัดการสิทธิ์, การตั้งค่าระบบ, และการแก้ไขใบงาน | `src/lib/services/auditService.ts`, `src/modules/auth/actions.ts`, `src/app/(dashboard)/settings/audit/page.tsx` |
| **4) Data Protection & PDPA (`IP-MS-09`)** | เข้ารหัสขณะส่งผ่านด้วย HTTPS/TLS + HSTS (`max-age=63072000`), เข้ารหัสขณะจัดเก็บบน Supabase PostgreSQL/Storage, ปิดบังข้อมูลระบุตัวตนใน failed login logs, แยกข้อมูลผู้ใช้งานลูกค้าตามโครงการและโรงพยาบาล | `next.config.mjs`, `src/modules/auth/actions.ts`, Supabase RLS |
| **5) Input Validation** | ตรวจสอบข้อมูลนำเข้าทุก Server Action และ API Route ด้วย Zod Schema + Parameterized Query ผ่าน Supabase SDK (ไม่มี raw SQL concatenation) | `src/modules/*/schemas.ts`, `src/app/api/**` |
| **6) Availability, Backup & Recovery** | ใช้ Transactional Outbox + `pg_cron` sweep กู้คืนเหตุการณ์ค้างอัตโนมัติ, สำรองฐานข้อมูล Supabase (Daily Automated Backup / PITR) และสำรอง Git Repository ตาม `IP-MS-12` | `supabase/migrations/20261128000012_outbox_sweep_pg_cron.sql`, `docs/iso/DEPLOYMENT_AND_ROLLBACK_PLAN.md` |

---

## 2. การออกแบบสถาปัตยกรรมที่ปลอดภัย — Design (IP-MS-15 ข้อ 5.3 / Annex A 8.27)

1. **การแยกชั้นความรับผิดชอบ (Layer Separation):**
   - **Presentation Layer:** Next.js App Router (React Client/Server Components) — **Zero Browser DB Calls (`0` direct `supabase.from()` calls from browser)**
   - **Processing Layer:** Next.js Server Actions (`src/modules/*`) และ Route Handlers (`src/app/api/*`) บังคับ `import 'server-only'`
   - **Database Layer:** Supabase PostgreSQL พร้อม Row Level Security (RLS), Strict Database Types (`src/types/database.types.ts`)
   - **File Storage Layer:** Supabase Storage (`chat_media`) แยกจากฐานข้อมูลและโค้ดแอปพลิเคชัน
2. **Least Privilege:**
   - ฝั่งเบราว์เซอร์ถือเฉพาะ `NEXT_PUBLIC_SUPABASE_ANON_KEY` (ใช้เฉพาะ Auth session, Storage upload, และ Scoped Realtime Broadcast)
   - `SUPABASE_SERVICE_ROLE_KEY` และ LINE Channel Secrets ถูกใช้งานเฉพาะฝั่ง Server (`server-only`) เท่านั้น
3. **Secure by Default & Safe Error Handling:**
   - กำหนด HTTP Security Headers ใน `next.config.mjs`: `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Strict-Transport-Security`, `Permissions-Policy`, และ `X-Frame-Options: DENY` / `CSP frame-ancestors` (อนุญาตเฉพาะ `liff.line.me` ในเส้นทาง Public LIFF)
   - API Routes บันทึก Error เชิงเทคนิคลง Server Log และส่งข้อความ Generic ที่ปลอดภัยกลับไปยัง Client เท่านั้น (`src/lib/security/apiError.ts`)

---

## 3. การแยกสภาพแวดล้อม — Environment Separation (IP-MS-15 ข้อ 5.8 / Annex A 8.31, 8.33)

| สภาพแวดล้อม | ระบบ / Deployment | ผู้มีสิทธิ์เข้าถึง | ข้อมูลที่อนุญาต |
| :--- | :--- | :--- | :--- |
| **Development** | Local Machine / Dev Supabase Project | Developer, DevOps | ข้อมูลจำลอง (Synthetic Data) เท่านั้น |
| **Test (Staging / UAT)** | Vercel Preview / Staging Branch + Test Supabase Project | Developer, System Analyst, DevOps | ข้อมูลจำลองหรือข้อมูลที่ปิดบังแล้ว (Masked Data) — ห้ามใช้ข้อมูลจริงที่มี PDPA |
| **Production** | Vercel Production (`main`) + Production Supabase Project | DevOps / ผู้ดูแลระบบที่ได้รับมอบหมาย | ข้อมูลการใช้งานจริง (Live Data) |

---

## 4. การตั้งค่าที่จำเป็นบนแพลตฟอร์มเพื่อครบถ้วน 100%

- [ ] **GitHub Branch Protection (`main`):** เปิด *Require a pull request before merging* (≥ 1 approval), *Require status checks to pass* (`quality-and-security`), และ *Do not allow bypassing the above settings*
- [ ] **Supabase Auth Password Policy:** ตั้งความยาวรหัสผ่านขั้นต่ำ ≥ 8–12 ตัวอักษร ผสมตัวพิมพ์ใหญ่/เล็ก/ตัวเลข/สัญลักษณ์ ใน Supabase Dashboard > Authentication > Providers > Email
- [ ] **Annual Access & Procedure Review (IP-MS-15 ข้อ 5.9):** ทบทวนสิทธิ์ GitHub, Vercel, Supabase และสุ่มตรวจหลักฐาน (`FM-SA-01-xx`, PR, `REQ_Master`, `FM-MS-08-01`, `FM-MS-08-02`) อย่างน้อยปีละ 1 ครั้ง
