'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Hash, Loader2, RefreshCw } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
} from '@/components/ui';
import { useNotificationContext } from '@/contexts/NotificationContext';
import {
  getTicketNumberSettingsBundleAction,
  saveTicketNumberConfigAction,
  seedTicketSequenceAction,
} from '@/modules/settings/actions';
import {
  DEFAULT_TICKET_NUMBER_CONFIG,
  computePeriodKey,
  computeScopeKey,
  formatTicketNumber,
  hasResetCollisionRisk,
  resolveOrganizationToken,
  type TicketDateFormat,
  type TicketNumberConfig,
  type TicketResetPeriod,
  type TicketSeparator,
  type TicketSequenceScope,
} from '@/modules/tickets/ticketNumbering';

interface ProjectOption {
  id: string;
  code: string;
  name: string;
}

interface OrganizationOption {
  id: string;
  name: string;
  abbreviation?: string | null;
  code?: string | null;
  ticket_prefix?: string | null;
}

interface SequenceRow {
  scope_key: string;
  period_key: string;
  last_number: number;
  updated_at: string;
}

interface TicketNumberingSettingsCardProps {
  canEdit: boolean;
  projects: ProjectOption[];
  organizations: OrganizationOption[];
}

export function TicketNumberingSettingsCard({
  canEdit,
  projects,
  organizations,
}: TicketNumberingSettingsCardProps) {
  const { addToast } = useNotificationContext();
  const [targetProjectId, setTargetProjectId] = useState<string>('');
  const [config, setConfig] = useState<TicketNumberConfig>(DEFAULT_TICKET_NUMBER_CONFIG);
  const [isProjectOverride, setIsProjectOverride] = useState(false);
  const [sequences, setSequences] = useState<SequenceRow[]>([]);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Seed sequence form state (default selection falls back to first org/project cleanly)
  const [seedOrgId, setSeedOrgId] = useState<string>('');
  const [seedProjectId, setSeedProjectId] = useState<string>('');
  const [seedLastNumber, setSeedLastNumber] = useState<string>('3776');
  const [seeding, setSeeding] = useState(false);

  const loadSettings = useCallback(async (projId: string) => {
    try {
      const bundle = await getTicketNumberSettingsBundleAction(projId || null);
      setConfig({
        ...bundle.config,
        project_id: projId || null,
      });
      setIsProjectOverride(bundle.isProjectOverride);
      setSequences(bundle.sequences || []);
      setMigrationRequired(Boolean(bundle.migrationRequired));
    } catch (err) {
      console.error('Failed to load ticket numbering settings:', err);
      addToast({
        id: `ticket-num-load-err-${Date.now()}`,
        type: 'ticket',
        title: 'โหลดการตั้งค่าไม่สำเร็จ',
        body: 'ไม่สามารถโหลดรูปแบบเลขใบงานได้',
      });
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    let active = true;
    getTicketNumberSettingsBundleAction(targetProjectId || null)
      .then((bundle) => {
        if (!active) return;
        setConfig({
          ...bundle.config,
          project_id: targetProjectId || null,
        });
        setIsProjectOverride(bundle.isProjectOverride);
        setSequences(bundle.sequences || []);
        setMigrationRequired(Boolean(bundle.migrationRequired));
      })
      .catch((err) => {
        if (!active) return;
        console.error('Failed to load ticket numbering settings:', err);
        addToast({
          id: `ticket-num-load-err-${Date.now()}`,
          type: 'ticket',
          title: 'โหลดการตั้งค่าไม่สำเร็จ',
          body: 'ไม่สามารถโหลดรูปแบบเลขใบงานได้',
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [targetProjectId, addToast]);

  const selectedSeedOrg = useMemo(
    () => organizations.find((o) => o.id === seedOrgId) || organizations[0] || null,
    [organizations, seedOrgId]
  );

  const selectedSeedProject = useMemo(
    () => projects.find((p) => p.id === seedProjectId) || projects[0] || null,
    [projects, seedProjectId]
  );

  const activeScopeKey = useMemo(
    () =>
      computeScopeKey(
        config.sequence_scope,
        seedProjectId || selectedSeedProject?.id || null,
        seedOrgId || selectedSeedOrg?.id || null
      ),
    [config.sequence_scope, seedProjectId, selectedSeedProject?.id, seedOrgId, selectedSeedOrg?.id]
  );

  const activePeriodKey = useMemo(
    () => computePeriodKey(config.reset_period),
    [config.reset_period]
  );

  const currentSeqForScope = useMemo(
    () => sequences.find((s) => s.scope_key === activeScopeKey && s.period_key === activePeriodKey),
    [sequences, activeScopeKey, activePeriodKey]
  );

  const previewNextTicketNo = useMemo(() => {
    const parsedSeed = Number(seedLastNumber);
    const currentSeq =
      currentSeqForScope?.last_number ?? (Number.isFinite(parsedSeed) && parsedSeed >= 0 ? parsedSeed : 0);
    const orgToken = selectedSeedOrg
      ? resolveOrganizationToken(selectedSeedOrg, 'NANGRONG')
      : 'NANGRONG';
    const projToken = selectedSeedProject?.code || 'IPD';

    return formatTicketNumber(config, {
      orgCode: orgToken,
      projectCode: projToken,
      seqNumber: currentSeq + 1,
    });
  }, [config, currentSeqForScope, seedLastNumber, selectedSeedOrg, selectedSeedProject]);

  const previewSeededNextTicketNo = useMemo(() => {
    const parsedSeed = Number(seedLastNumber);
    const baseNum = Number.isFinite(parsedSeed) && parsedSeed >= 0 ? Math.floor(parsedSeed) : 0;
    const orgToken = selectedSeedOrg
      ? resolveOrganizationToken(selectedSeedOrg, 'NANGRONG')
      : 'NANGRONG';
    const projToken = selectedSeedProject?.code || 'IPD';

    return formatTicketNumber(config, {
      orgCode: orgToken,
      projectCode: projToken,
      seqNumber: baseNum + 1,
    });
  }, [config, seedLastNumber, selectedSeedOrg, selectedSeedProject]);

  const collisionRisk = useMemo(() => hasResetCollisionRisk(config), [config]);

  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      await saveTicketNumberConfigAction({
        project_id: targetProjectId || null,
        prefix: config.prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''),
        include_org: config.include_org,
        include_project: config.include_project,
        date_format: config.date_format,
        separator: config.separator,
        reset_period: config.reset_period,
        sequence_scope: config.sequence_scope,
        seq_digits: config.seq_digits,
      });

      addToast({
        id: `ticket-num-save-${Date.now()}`,
        type: 'ticket',
        title: 'บันทึกรูปแบบเลขใบงานสำเร็จ',
        body: `ตัวอย่างเลขใบงานถัดไป: ${previewNextTicketNo}`,
      });
      await loadSettings(targetProjectId);
    } catch (err) {
      console.error('Save ticket number config error:', err);
      addToast({
        id: `ticket-num-save-err-${Date.now()}`,
        type: 'sla_warning',
        title: 'บันทึกไม่สำเร็จ',
        body: 'ตรวจสอบค่าที่กรอก (Prefix ใช้ได้เฉพาะ A-Z และ 0-9) แล้วลองอีกครั้ง',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSeedSequence = async () => {
    const parsed = Number(seedLastNumber);
    if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
      addToast({
        id: `ticket-seq-invalid-${Date.now()}`,
        type: 'sla_warning',
        title: 'ตัวเลขไม่ถูกต้อง',
        body: 'กรุณาระบุเลขรันล่าสุดเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป',
      });
      return;
    }

    setSeeding(true);
    try {
      await seedTicketSequenceAction({
        project_id: seedProjectId || selectedSeedProject?.id || null,
        organization_id: seedOrgId || selectedSeedOrg?.id || null,
        sequence_scope: config.sequence_scope,
        reset_period: config.reset_period,
        last_number: parsed,
      });

      addToast({
        id: `ticket-seq-ok-${Date.now()}`,
        type: 'ticket',
        title: 'ตั้งค่าเลขรันล่าสุดเรียบร้อย',
        body: `ใบงานถัดไปจะออกเป็น ${previewSeededNextTicketNo}`,
      });
      await loadSettings(targetProjectId);
    } catch (err) {
      console.error('Seed sequence error:', err);
      addToast({
        id: `ticket-seq-err-${Date.now()}`,
        type: 'sla_warning',
        title: 'ตั้งค่าเลขรันไม่สำเร็จ',
        body: 'กรุณาตรวจสอบว่าได้รัน Migration #14 บน Supabase แล้ว',
      });
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {migrationRequired && (
        <div
          role="alert"
          style={{
            padding: '12px 16px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-warning-soft)',
            border: '1px solid var(--color-warning)',
            color: 'var(--color-text)',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            fontSize: 'var(--text-sm)',
          }}
        >
          <AlertTriangle size={18} color="var(--color-warning)" aria-hidden="true" />
          <span>
            ยังไม่ได้สร้างตารางเลขใบงานในฐานข้อมูล กรุณารันไฟล์{' '}
            <code>supabase/migrations/20261207000014_ticket_numbering_config.sql</code>{' '}
            ใน Supabase SQL Editor เพื่อเปิดใช้การตั้งค่าและนับเลขต่อเนื่องแบบถาวร
          </span>
        </div>
      )}

      <Card>
        <CardHeader>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div>
              <CardTitle>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <Hash size={18} color="var(--color-primary)" aria-hidden="true" />
                  รูปแบบเลขใบงาน (Ticket Numbering Format)
                </span>
              </CardTitle>
              <CardDescription>
                กำหนดโครงสร้างเลขใบงานอัตโนมัติ (ใช้ร่วมกันทั้งฝั่ง LINE LIFF และหน้าเปิดใบงานของเจ้าหน้าที่)
              </CardDescription>
            </div>
            <Badge variant={isProjectOverride ? 'primary' : 'success'} size="md">
              {targetProjectId
                ? isProjectOverride
                  ? 'ตั้งค่าเฉพาะโครงการ'
                  : 'ใช้ค่ามาตรฐานระบบ (Global)'
                : 'ค่ามาตรฐานระบบ (Global Default)'}
            </Badge>
          </div>
        </CardHeader>

        <CardBody>
          {loading ? (
            <div style={{ padding: '24px', display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--color-text-muted)' }}>
              <Loader2 size={18} className="animate-spin" aria-hidden="true" />
              <span>กำลังโหลดการตั้งค่า...</span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
              {/* Live Preview */}
              <div
                style={{
                  padding: '16px 20px',
                  borderRadius: 'var(--radius-lg)',
                  background: 'var(--color-surface-muted)',
                  border: '1px solid var(--color-border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '16px',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginBottom: '4px' }}>
                    ตัวอย่างเลขใบงานที่จะออก (Live Preview)
                  </div>
                  <div
                    className="mono"
                    style={{
                      fontSize: 'var(--text-xl)',
                      fontWeight: 700,
                      color: 'var(--color-primary)',
                      letterSpacing: '0.02em',
                    }}
                  >
                    {previewNextTicketNo}
                  </div>
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                  รอบการนับปัจจุบัน: <code className="mono">{activePeriodKey}</code>
                </div>
              </div>

              {collisionRisk && (
                <div
                  role="alert"
                  style={{
                    padding: '12px 16px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-warning-soft)',
                    border: '1px solid var(--color-warning)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    fontSize: 'var(--text-sm)',
                  }}
                >
                  <AlertTriangle size={18} color="var(--color-warning)" style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                  <div>
                    <strong>คำเตือนโอกาสเลขซ้ำข้ามรอบ:</strong> คุณเลือกรีเซ็ตเลขรัน ({config.reset_period === 'yearly' ? 'รายปี' : 'รายเดือน'}) โดยไม่ระบุปี/เดือนในรูปแบบเลขใบงาน ทำให้เมื่อขึ้นรอบใหม่เลขอาจซ้ำกับของปี/เดือนก่อนหน้าได้ แนะนำให้เลือก{' '}
                    <strong>ปี พ.ศ. 2 หลัก (TH_YY)</strong> หรือเปลี่ยนรอบรีเซ็ตเป็น <strong>ไม่รีเซ็ต (นับต่อตลอด)</strong>
                  </div>
                </div>
              )}

              {/* Config Form Grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 'var(--space-4)',
                }}
              >
                <Select
                  label="ขอบเขตการตั้งค่า"
                  value={targetProjectId}
                  onChange={(e) => {
                    setLoading(true);
                    setTargetProjectId(e.target.value);
                  }}
                  disabled={!canEdit}
                >
                  <option value="">ค่ามาตรฐานระบบ (Global Default)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      เฉพาะโปรเจ็กต์: {p.code} • {p.name}
                    </option>
                  ))}
                </Select>

                <Input
                  label="คำนำหน้า (Prefix)"
                  placeholder="เช่น SRS"
                  value={config.prefix}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16),
                    }))
                  }
                  disabled={!canEdit}
                  className="mono"
                />

                <Select
                  label="ตัวคั่น (Separator)"
                  value={config.separator}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, separator: e.target.value as TicketSeparator }))
                  }
                  disabled={!canEdit}
                >
                  <option value="_">ขีดล่าง ( _ )</option>
                  <option value="-">ขีดกลาง ( - )</option>
                  <option value="/">ทับ ( / )</option>
                  <option value="">ไม่มีตัวคั่น</option>
                </Select>

                <Select
                  label="ส่วนปี/วันที่ในเลขใบงาน"
                  value={config.date_format}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      date_format: e.target.value as TicketDateFormat,
                    }))
                  }
                  disabled={!canEdit}
                >
                  <option value="TH_YY">ปี พ.ศ. 2 หลัก (เช่น 69) — แนะนำ</option>
                  <option value="YY">ปี ค.ศ. 2 หลัก (เช่น 26)</option>
                  <option value="TH_YYMM">พ.ศ. + เดือน (เช่น 6912)</option>
                  <option value="YYMM">ค.ศ. + เดือน (เช่น 2612)</option>
                  <option value="YYYYMM">ค.ศ. 4 หลัก + เดือน (เช่น 202612)</option>
                  <option value="YYMMDD">ค.ศ. + เดือน + วัน (เช่น 261207)</option>
                  <option value="NONE">ไม่แสดงปี/วันที่</option>
                </Select>

                <Select
                  label="รอบรีเซ็ตเลขรัน (Reset)"
                  value={config.reset_period}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      reset_period: e.target.value as TicketResetPeriod,
                    }))
                  }
                  disabled={!canEdit}
                >
                  <option value="yearly">นับจากต้นปี (รีเซ็ตทุก 1 ม.ค.)</option>
                  <option value="monthly">รีเซ็ตทุกต้นเดือน</option>
                  <option value="never">ไม่รีเซ็ต (นับต่อเนื่องตลอด)</option>
                </Select>

                <Select
                  label="ขอบเขตการนับตัวเลข"
                  value={config.sequence_scope}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      sequence_scope: e.target.value as TicketSequenceScope,
                    }))
                  }
                  disabled={!canEdit}
                >
                  <option value="per_org_project">แยกนับตาม โรงพยาบาล + โปรเจ็กต์</option>
                  <option value="per_organization">แยกนับตามโรงพยาบาล (รวมทุกโปรเจ็กต์)</option>
                  <option value="per_project">นับรวมทั้งโปรเจ็กต์</option>
                </Select>

                <Select
                  label="จำนวนหลักเลขรัน"
                  value={String(config.seq_digits)}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, seq_digits: Number(e.target.value) || 4 }))
                  }
                  disabled={!canEdit}
                >
                  <option value="3">3 หลัก (001)</option>
                  <option value="4">4 หลัก (0001)</option>
                  <option value="5">5 หลัก (00001)</option>
                  <option value="6">6 หลัก (000001)</option>
                </Select>
              </div>

              <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: canEdit ? 'pointer' : 'not-allowed', fontSize: 'var(--text-sm)' }}>
                  <input
                    type="checkbox"
                    checked={config.include_org}
                    onChange={(e) => setConfig((prev) => ({ ...prev, include_org: e.target.checked }))}
                    disabled={!canEdit}
                  />
                  <span>ใส่ตัวย่อโรงพยาบาล (เช่น NANGRONG)</span>
                </label>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: canEdit ? 'pointer' : 'not-allowed', fontSize: 'var(--text-sm)' }}>
                  <input
                    type="checkbox"
                    checked={config.include_project}
                    onChange={(e) => setConfig((prev) => ({ ...prev, include_project: e.target.checked }))}
                    disabled={!canEdit}
                  />
                  <span>ใส่รหัสโปรเจ็กต์ (เช่น IPD / OPD)</span>
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  variant="primary"
                  onClick={handleSaveConfig}
                  loading={saving}
                  disabled={!canEdit}
                  leftIcon={<Check size={16} aria-hidden="true" />}
                >
                  บันทึกรูปแบบเลขใบงาน
                </Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Sequence Seed Card */}
      <Card>
        <CardHeader>
          <CardTitle>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <RefreshCw size={17} color="var(--color-primary)" aria-hidden="true" />
              กำหนดเลขรันล่าสุดต่อจากระบบเดิม (Sequence Seed)
            </span>
          </CardTitle>
          <CardDescription>
            ใช้สำหรับตั้งเลขเริ่มต้นของโรงพยาบาล/โปรเจ็กต์ เพื่อให้ระบบรันต่อจากเลขเดิม (เช่น ตั้งค่าล่าสุดเป็น 3776 ใบถัดไปจะได้ 3777)
          </CardDescription>
        </CardHeader>
        <CardBody>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 'var(--space-4)',
              alignItems: 'end',
            }}
          >
            <Select
              label="โรงพยาบาล / องค์กร"
              value={seedOrgId || selectedSeedOrg?.id || ''}
              onChange={(e) => setSeedOrgId(e.target.value)}
              disabled={!canEdit || config.sequence_scope === 'per_project'}
            >
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({resolveOrganizationToken(org, 'ORG')})
                </option>
              ))}
            </Select>

            <Select
              label="โปรเจ็กต์"
              value={seedProjectId || selectedSeedProject?.id || ''}
              onChange={(e) => setSeedProjectId(e.target.value)}
              disabled={!canEdit || config.sequence_scope === 'per_organization'}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} • {p.name}
                </option>
              ))}
            </Select>

            <Input
              label="เลขรันล่าสุดที่มีอยู่ (Current Last Number)"
              type="number"
              min={0}
              max={9999999}
              value={seedLastNumber}
              onChange={(e) => setSeedLastNumber(e.target.value)}
              disabled={!canEdit}
              className="tabular-nums"
            />

            <Button
              variant="secondary"
              onClick={handleSeedSequence}
              loading={seeding}
              disabled={!canEdit}
            >
              ตั้งค่าเลขรันเริ่มต้น
            </Button>
          </div>

          <div
            style={{
              marginTop: '12px',
              fontSize: 'var(--text-xs)',
              color: 'var(--color-text-muted)',
              display: 'flex',
              gap: '16px',
              flexWrap: 'wrap',
            }}
          >
            <span>
              เลขในระบบปัจจุบัน ({activePeriodKey}):{' '}
              <strong className="mono">
                {currentSeqForScope ? currentSeqForScope.last_number : 'ยังไม่เคยออกเลข (0)'}
              </strong>
            </span>
            <span>
              เมื่อตั้งเป็น <strong>{seedLastNumber || '0'}</strong> ใบถัดไปจะได้:{' '}
              <strong className="mono" style={{ color: 'var(--color-primary)' }}>
                {previewSeededNextTicketNo}
              </strong>
            </span>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
