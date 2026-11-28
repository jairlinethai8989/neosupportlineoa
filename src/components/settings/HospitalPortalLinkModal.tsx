'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { Badge, Button, Modal, Select } from '@/components/ui';
import { useNotificationContext } from '@/contexts/NotificationContext';
import { recordSystemAuditLogAction } from '@/modules/settings/actions';

type AccessMode = 'read_only' | 'view_and_respond';

interface PortalLinkMetadata {
  id: string;
  organization_id: string;
  project_id: string | null;
  token_hint: string | null;
  access_mode: AccessMode;
  is_active: boolean;
  expires_at: string | null;
  last_accessed_at: string | null;
  created_at: string;
}

interface HospitalPortalLinkModalProps {
  organization: { id: string; name: string; abbreviation?: string | null } | null;
  canEdit: boolean;
  onClose: () => void;
}

export function HospitalPortalLinkModal({
  organization,
  canEdit,
  onClose,
}: HospitalPortalLinkModalProps) {
  const { addToast } = useNotificationContext();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [link, setLink] = useState<PortalLinkMetadata | null>(null);
  const [accessMode, setAccessMode] = useState<AccessMode>('view_and_respond');
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!organization?.id) return;
    let cancelled = false;

    const loadLink = async () => {
      setLoading(true);
      setErrorMsg(null);
      setGeneratedUrl(null);
      setMigrationRequired(false);
      try {
        const res = await fetch(`/api/admin/organizations/${organization.id}/portal-link`);
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setErrorMsg(json.error || 'ไม่สามารถโหลดข้อมูลลิงก์ได้');
          return;
        }
        setMigrationRequired(Boolean(json.migrationRequired));
        if (json.migrationRequired && json.message) {
          setErrorMsg(json.message);
        }
        setLink(json.link || null);
        if (json.link?.access_mode) {
          setAccessMode(json.link.access_mode);
        } else {
          setAccessMode('view_and_respond');
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadLink();
    return () => {
      cancelled = true;
    };
  }, [organization?.id]);

  const handleGenerateOrRotate = async () => {
    if (!organization?.id || !canEdit) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/organizations/${organization.id}/portal-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessMode }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMigrationRequired(Boolean(json.migrationRequired));
        setErrorMsg(json.error || 'ไม่สามารถสร้างลิงก์ได้');
        return;
      }

      setLink(json.link);
      setGeneratedUrl(json.rawUrl);
      await recordSystemAuditLogAction({
        action_type: link ? 'PORTAL_LINK_ROTATE' : 'PORTAL_LINK_CREATE',
        entity_type: 'ORGANIZATION_PORTAL_LINKS',
        entity_id: String(json.link.id),
        new_data: {
          organization_id: organization.id,
          organization_name: organization.name,
          access_mode: accessMode,
        },
        note: `Hospital Portal link ${link ? 'rotated' : 'created'} for ${organization.name}`,
      });
      addToast({
        id: `portal-link-create-${organization.id}-${Date.now()}`,
        type: 'ticket',
        title: 'สร้างลิงก์บอร์ดโรงพยาบาลแล้ว',
        body: 'กรุณาคัดลอกลิงก์เก็บไว้ก่อนปิดหน้าต่าง',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการสร้างลิงก์');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateLink = async (patch: { isActive?: boolean; accessMode?: AccessMode }) => {
    if (!organization?.id || !link?.id || !canEdit) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/organizations/${organization.id}/portal-link`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linkId: link.id,
          ...patch,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'ไม่สามารถอัปเดตลิงก์ได้');
        return;
      }
      setLink(json.link);
      if (json.link?.access_mode) {
        setAccessMode(json.link.access_mode);
      }
      addToast({
        id: `portal-link-update-${organization.id}-${Date.now()}`,
        type: 'ticket',
        title: 'อัปเดตลิงก์แล้ว',
        body: 'บันทึกการตั้งค่าลิงก์บอร์ดโรงพยาบาลเรียบร้อยแล้ว',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการอัปเดต');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!generatedUrl) return;
    await navigator.clipboard.writeText(generatedUrl);
    setCopied(true);
    addToast({
      id: `portal-link-copy-${Date.now()}`,
      type: 'ticket',
      title: 'คัดลอกลิงก์แล้ว',
      body: 'พร้อมส่งให้เจ้าหน้าที่โรงพยาบาลใช้งานทันที',
    });
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Modal
      isOpen={Boolean(organization)}
      onClose={onClose}
      size="md"
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
          <Link2 size={18} color="var(--color-primary)" aria-hidden="true" />
          <span>ลิงก์บอร์ดติดตามงานโรงพยาบาล (Hospital Portal)</span>
        </span>
      }
      description={
        organization
          ? `หน่วยงาน: ${organization.name}${organization.abbreviation ? ` (${organization.abbreviation})` : ''}`
          : undefined
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          ปิดหน้าต่าง
        </Button>
      }
    >
      {loading ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '10px',
            padding: '28px 0',
            color: 'var(--color-text-muted)',
          }}
        >
          <Loader2 className="animate-spin" size={20} />
          <span>กำลังโหลดสถานะลิงก์...</span>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {errorMsg && (
            <div
              role="alert"
              style={{
                display: 'flex',
                gap: '10px',
                alignItems: 'flex-start',
                padding: '12px',
                borderRadius: '10px',
                background: 'color-mix(in srgb, var(--color-danger) 10%, var(--color-surface))',
                border: '1px solid color-mix(in srgb, var(--color-danger) 35%, transparent)',
                color: 'var(--color-danger-text, var(--color-danger))',
                fontSize: 'var(--text-xs)',
                lineHeight: 1.5,
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <div>{errorMsg}</div>
                {migrationRequired && (
                  <code style={{ display: 'block', marginTop: '6px', fontSize: '11px' }}>
                    supabase/hospital_portal_phase1_v2.2.sql
                  </code>
                )}
              </div>
            </div>
          )}

          {/* Security Info Box */}
          <div
            style={{
              display: 'flex',
              gap: '10px',
              alignItems: 'flex-start',
              padding: '12px',
              borderRadius: '10px',
              background: 'color-mix(in srgb, var(--color-primary) 8%, var(--color-surface))',
              border: '1px solid color-mix(in srgb, var(--color-primary) 22%, transparent)',
              fontSize: 'var(--text-xs)',
              color: 'var(--color-text-muted)',
              lineHeight: 1.5,
            }}
          >
            <ShieldCheck
              size={16}
              color="var(--color-primary)"
              style={{ flexShrink: 0, marginTop: '2px' }}
            />
            <div>
              ลิงก์ใช้รหัสผ่านแบบ <strong>#Token (SHA-256 Hash)</strong> แยกเฉพาะหน่วยงานนี้
              และระบบจะ <strong>เซ็นเซอร์ข้อมูลผู้ป่วย (HN/AN/บัตรประชาชน/เบอร์โทร)</strong>{' '}
              โดยอัตโนมัติบนหน้าบอร์ดแชร์
            </div>
          </div>

          {/* Current Link Status */}
          {link ? (
            <div
              style={{
                padding: '14px',
                borderRadius: '12px',
                border: '1px solid var(--color-border)',
                background: 'var(--color-canvas)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontSize: 'var(--text-xs)', fontWeight: 700 }}>สถานะลิงก์ปัจจุบัน</span>
                <Badge size="sm" variant={link.is_active ? 'success' : 'neutral'} dot>
                  {link.is_active ? 'เปิดใช้งานอยู่' : 'ปิดใช้งานชั่วคราว'}
                </Badge>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-text-muted)',
                }}
              >
                <div>
                  รหัส Token ท้าย:{' '}
                  <strong className="mono" style={{ color: 'var(--color-text)' }}>
                    ••••{link.token_hint || '----'}
                  </strong>
                </div>
                <div>
                  เข้าดูล่าสุด:{' '}
                  <strong className="tabular-nums" style={{ color: 'var(--color-text)' }}>
                    {link.last_accessed_at
                      ? new Date(link.last_accessed_at).toLocaleString('th-TH', {
                          day: '2-digit',
                          month: '2-digit',
                          year: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : 'ยังไม่เคยเข้าดู'}
                  </strong>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '4px' }}>
                <Button
                  size="sm"
                  variant={link.is_active ? 'secondary' : 'primary'}
                  disabled={!canEdit || saving}
                  loading={saving}
                  onClick={() => handleUpdateLink({ isActive: !link.is_active })}
                >
                  {link.is_active ? 'ปิดใช้งานชั่วคราว' : 'เปิดใช้งานลิงก์อีกครั้ง'}
                </Button>
              </div>
            </div>
          ) : (
            !migrationRequired && (
              <div
                style={{
                  padding: '14px',
                  borderRadius: '12px',
                  border: '1px dashed var(--color-border)',
                  textAlign: 'center',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-text-muted)',
                }}
              >
                หน่วยงานนี้ยังไม่ได้สร้างลิงก์บอร์ดติดตามงาน
              </div>
            )
          )}

          {/* Access Mode Selector */}
          <Select
            label="สิทธิ์การโต้ตอบของเจ้าหน้าที่ รพ."
            value={accessMode}
            disabled={!canEdit || saving || migrationRequired}
            onChange={(e) => {
              const nextMode = e.target.value as AccessMode;
              setAccessMode(nextMode);
              if (link) {
                void handleUpdateLink({ accessMode: nextMode });
              }
            }}
          >
            <option value="view_and_respond">
              ดูสถานะ + ส่งข้อมูลเพิ่มเติมกลับทีมงาน (แนะนำ)
            </option>
            <option value="read_only">ดูสถานะอย่างเดียว (Read-Only)</option>
          </Select>

          {/* Newly Generated URL Display (Shown Once) */}
          {generatedUrl && (
            <div
              style={{
                padding: '12px',
                borderRadius: '10px',
                border: '1.5px solid var(--color-success)',
                background: 'color-mix(in srgb, var(--color-success) 8%, var(--color-surface))',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  fontWeight: 700,
                  color: 'var(--color-success-text, var(--color-success))',
                }}
              >
                ลิงก์ใหม่พร้อมส่งให้โรงพยาบาล (แสดงเต็มเพียงครั้งเดียวเพื่อความปลอดภัย)
              </div>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  readOnly
                  value={generatedUrl}
                  aria-label="Generated Hospital Portal URL"
                  className="mono"
                  style={{
                    flex: 1,
                    fontSize: '12px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-surface)',
                    color: 'var(--color-text)',
                  }}
                />
                <Button size="sm" variant="primary" onClick={handleCopyUrl}>
                  {copied ? <CheckCircle2 size={14} /> : <Copy size={14} />}
                  <span>{copied ? 'คัดลอกแล้ว' : 'คัดลอก'}</span>
                </Button>
                <a
                  href={generatedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    height: '32px',
                    padding: '0 10px',
                    borderRadius: '8px',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-surface)',
                    color: 'var(--color-text)',
                    fontSize: '12px',
                    textDecoration: 'none',
                  }}
                  title="เปิดทดสอบบอร์ดในแท็บใหม่"
                >
                  <ExternalLink size={14} />
                </a>
              </div>
            </div>
          )}

          {/* Generate / Rotate Action */}
          <Button
            variant="primary"
            fullWidth
            disabled={!canEdit || saving || migrationRequired}
            loading={saving}
            onClick={handleGenerateOrRotate}
            leftIcon={link ? <RefreshCw size={15} /> : <Link2 size={15} />}
          >
            {link ? 'ออกลิงก์ใหม่ (Rotate Token และยกเลิกลิงก์เดิม)' : 'สร้างลิงก์บอร์ดติดตามงาน'}
          </Button>
        </div>
      )}
    </Modal>
  );
}
