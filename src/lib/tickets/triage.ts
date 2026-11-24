export type TicketImpactLevel = 'major' | 'minor';

export type TicketWorkgroupCategory =
  | 'system_fix'
  | 'data_sync'
  | 'master_config'
  | 'enhancement'
  | 'training'
  | 'report_request'
  | 'uncategorized';

export interface WorkgroupCategoryMeta {
  id: TicketWorkgroupCategory;
  labelTh: string;
  labelEn: string;
  descriptionTh: string;
  descriptionEn: string;
}

export const WORKGROUP_CATEGORIES: readonly WorkgroupCategoryMeta[] = [
  {
    id: 'system_fix',
    labelTh: 'แก้ไขระบบ',
    labelEn: 'System Bug / Fix',
    descriptionTh: 'ระบบทำงานผิด / Error / บันทึกไม่ได้ ต้องให้ทีมแก้โปรแกรม',
    descriptionEn: 'System errors, crashes, or unable to save records requiring code fixes',
  },
  {
    id: 'data_sync',
    labelTh: 'เชื่อมต่อ/รับส่งข้อมูล',
    labelEn: 'Data Sync & Interface',
    descriptionTh: 'ข้อมูลไม่ตรง / ไม่มา / ซ้ำ ระหว่าง HIS–LIS–X-ray–Claim',
    descriptionEn: 'Mismatched, missing, or duplicated data across integrated systems',
  },
  {
    id: 'master_config',
    labelTh: 'ข้อมูลพื้นฐาน/ตั้งค่า',
    labelEn: 'Master Data & Config',
    descriptionTh: 'รหัสเคลม · ผูก LAB/ยา · ตั้งค่าที่ต้องแก้ในข้อมูลพื้นฐาน',
    descriptionEn: 'Claim codes, LAB/drug mapping, and master configuration changes',
  },
  {
    id: 'enhancement',
    labelTh: 'พัฒนา/ปรับปรุงการใช้งาน',
    labelEn: 'Feature Enhancement',
    descriptionTh: 'ระบบใช้ได้แต่ยุ่งยาก/ช้า หรือขอเพิ่มหน้าจอ/ฟีเจอร์',
    descriptionEn: 'Workflow improvements, performance tuning, or new screen/feature requests',
  },
  {
    id: 'training',
    labelTh: 'แนะนำ/สอนการใช้งาน',
    labelEn: 'Guidance & Training',
    descriptionTh: 'ระบบปกติ ผู้ใช้ยังใช้ไม่ถูกวิธี ต้องแนะนำ/อบรม',
    descriptionEn: 'Normal system behavior requiring user guidance or staff training',
  },
  {
    id: 'report_request',
    labelTh: 'รายงาน/ดึงข้อมูล',
    labelEn: 'Reports & Data Export',
    descriptionTh: 'ขอรายงาน / ข้อมูลสรุป / ดึงข้อมูลเฉพาะกิจ',
    descriptionEn: 'Custom reports, analytics summaries, or ad-hoc data queries',
  },
  {
    id: 'uncategorized',
    labelTh: 'ยังไม่ระบุกลุ่มงาน',
    labelEn: 'Uncategorized',
    descriptionTh: 'ยังไม่ได้จัดหมวดหมู่กลุ่มงาน',
    descriptionEn: 'Not yet assigned to a specific workgroup',
  },
] as const;

const WORKGROUP_SET = new Set<string>(WORKGROUP_CATEGORIES.map((item) => item.id));

export function normalizeImpactLevel(value: unknown): TicketImpactLevel {
  return value === 'major' ? 'major' : 'minor';
}

export function normalizeWorkgroupCategory(value: unknown): TicketWorkgroupCategory {
  if (typeof value === 'string' && WORKGROUP_SET.has(value)) {
    return value as TicketWorkgroupCategory;
  }
  return 'uncategorized';
}

export function getWorkgroupMeta(category?: string | null): WorkgroupCategoryMeta {
  const normalized = normalizeWorkgroupCategory(category);
  return (
    WORKGROUP_CATEGORIES.find((item) => item.id === normalized) ||
    WORKGROUP_CATEGORIES[WORKGROUP_CATEGORIES.length - 1]
  );
}

export function getImpactLabel(impact?: string | null, locale: 'th' | 'en' = 'th'): string {
  const isMajor = impact === 'major';
  if (locale === 'en') {
    return isMajor ? 'Major Impact' : 'Minor Impact';
  }
  return isMajor ? 'เรื่องหลัก' : 'เรื่องรอง';
}

export function getTicketAgeDays(
  createdAt?: string | null,
  endAt?: string | null
): number | null {
  if (!createdAt) return null;
  const startMs = new Date(createdAt).getTime();
  if (Number.isNaN(startMs)) return null;
  const endMs = endAt ? new Date(endAt).getTime() : Date.now();
  if (Number.isNaN(endMs)) return null;
  const diffMs = Math.max(0, endMs - startMs);
  return Math.floor(diffMs / (24 * 60 * 60 * 1000));
}

export function isMissingTriageColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string };
  const msg = String(err.message || '').toLowerCase();
  return (
    (err.code === '42703' || err.code === 'PGRST204') &&
    (msg.includes('impact_level') ||
      msg.includes('impact_description') ||
      msg.includes('workgroup_category') ||
      msg.includes('column'))
  );
}
