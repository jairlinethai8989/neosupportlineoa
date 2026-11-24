'use client';

import React, { useEffect, useState } from 'react';
import Image from 'next/image';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle,
  CheckCircle2,
  Clock,
  Copy,
  History,
  Hourglass,
  Info,
  Layout,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { updateTicketTriageAction } from '@/app/actions/ticketActions';
import { Badge, Button, EmptyState, Input, Modal, Select, Skeleton, Textarea } from '@/components/ui';
import { useStaffLocale } from '@/contexts/StaffLocaleContext';
import { translateTicketPriority } from '@/lib/i18n/staff';
import { ticketService } from '@/lib/services/ticketService';
import { supabase } from '@/lib/supabase';
import {
  getTicketAgeDays,
  getWorkgroupMeta,
  normalizeImpactLevel,
  normalizeWorkgroupCategory,
  WORKGROUP_CATEGORIES,
  type TicketImpactLevel,
  type TicketWorkgroupCategory,
} from '@/lib/tickets/triage';
import type { InboxAgent, InboxConversation, InboxTicket, InboxViewMode } from '@/types/inbox';
import styles from './inbox.module.css';

interface TicketSidebarProps {
  selectedChat: InboxConversation;
  currentTicket: InboxTicket | null;
  agent: InboxAgent | null;
  viewMode: InboxViewMode;
  setViewMode: (mode: InboxViewMode) => void;
  onFetchGlobalHistory: () => void;
  onResolve: () => void;
  onTransfer: () => void;
  onCloseSession: () => void;
  onCopySurvey: () => void;
  onWarn: (title: string, body: string) => void;
  onTicketUpdated?: (ticket: InboxTicket) => void;
}

function getSlaProgress(slaDueAt?: string | null, createdAt?: string | null) {
  if (!slaDueAt) return null;
  const dueMs = new Date(slaDueAt).getTime();
  if (Number.isNaN(dueMs)) return null;

  const nowMs = Date.now();
  const remainingMins = Math.round((dueMs - nowMs) / 60000);
  const startMs = createdAt ? new Date(createdAt).getTime() : dueMs - 4 * 60 * 60 * 1000;
  const totalMs = Math.max(dueMs - startMs, 60000);
  const elapsedPct = Math.min(100, Math.max(4, Math.round(((nowMs - startMs) / totalMs) * 100)));

  const tone: 'danger' | 'warning' | 'success' =
    remainingMins < 0 ? 'danger' : remainingMins <= 60 ? 'warning' : 'success';

  return { remainingMins, elapsedPct, tone };
}

export const TicketSidebar: React.FC<TicketSidebarProps> = React.memo(function TicketSidebar({
  selectedChat,
  currentTicket,
  agent,
  viewMode,
  setViewMode,
  onFetchGlobalHistory,
  onResolve,
  onTransfer,
  onCloseSession,
  onCopySurvey,
  onWarn,
  onTicketUpdated,
}: TicketSidebarProps) {
  const { locale, t } = useStaffLocale();

  const statusLower = currentTicket?.status?.toLowerCase();
  const isResolved = statusLower === 'resolved' || statusLower === 'closed';
  const isFixCompleted = statusLower === 'fix completed';
  const isOwner = currentTicket?.assigned_agent_id === agent?.id;
  const isAdmin = agent?.role === 'Administrator';
  const isSessionActive =
    !isResolved && !!(selectedChat.status === 'active' || selectedChat.is_active);
  const isEscalatedOrPending =
    currentTicket?.status === 'Escalated' || currentTicket?.status === 'Pending';

  const [copied, setCopied] = useState(false);
  const [magicLink, setMagicLink] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showEscalateModal, setShowEscalateModal] = useState(false);
  const [showPendingConfirm, setShowPendingConfirm] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showRejectFixModal, setShowRejectFixModal] = useState(false);
  const [showTriageModal, setShowTriageModal] = useState(false);
  const [triageImpactLevel, setTriageImpactLevel] = useState<TicketImpactLevel>('minor');
  const [triageWorkgroup, setTriageWorkgroup] =
    useState<TicketWorkgroupCategory>('uncategorized');
  const [triageImpactDesc, setTriageImpactDesc] = useState('');
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; full_name: string }>>([]);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [rejectFixNote, setRejectFixNote] = useState('');
  const [escalationNote, setEscalationNote] = useState('');
  const [expiryHours, setExpiryHours] = useState(72);
  const [activeHandoff, setActiveHandoff] = useState<{
    secure_pin: string;
    token: string;
    expires_at: string;
  } | null>(null);

  useEffect(() => {
    const shouldCheckHandoff = Boolean(
      currentTicket?.id &&
        (currentTicket.escalation_token ||
          statusLower === 'escalated' ||
          statusLower === 'pending')
    );
    if (!shouldCheckHandoff || !currentTicket?.id) {
      setActiveHandoff(null);
      return;
    }

    let cancelled = false;
    const fetchInspectorMeta = async () => {
      const { data: handoffData } = await supabase
        .from('ticket_handoffs')
        .select('secure_pin, token, expires_at')
        .eq('ticket_id', currentTicket.id)
        .in('status', ['Active', 'Claimed'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (cancelled) return;
      setActiveHandoff(handoffData || null);
    };

    void fetchInspectorMeta();
    return () => {
      cancelled = true;
    };
  }, [currentTicket?.id, currentTicket?.escalation_token, statusLower]);

  const customer = selectedChat.customers;
  const hasCustomerIdentity = Boolean(
    customer?.display_name || customer?.avatar_url || customer?.line_user_id
  );
  const hasCustomerProfileMeta = Boolean(
    customer?.organizations?.name || customer?.departments?.name || customer?.positions?.name
  );
  const shouldShowCustomerMetaSkeleton = !hasCustomerIdentity && !hasCustomerProfileMeta;

  const activeMagicLink =
    magicLink ||
    (activeHandoff?.token ? `${window.location.origin}/escalate/${activeHandoff.token}` : null);

  const slaInfo = getSlaProgress(currentTicket?.sla_due_at, currentTicket?.created_at);
  const currentImpactLevel = normalizeImpactLevel(currentTicket?.impact_level);
  const currentWorkgroup = getWorkgroupMeta(
    normalizeWorkgroupCategory(currentTicket?.workgroup_category)
  );
  const ticketAgeDays = currentTicket?.created_at
    ? (getTicketAgeDays(currentTicket.created_at, isResolved ? currentTicket.resolved_at : null) ?? 0)
    : 0;

  const openTriageModal = () => {
    setTriageImpactLevel(normalizeImpactLevel(currentTicket?.impact_level));
    setTriageWorkgroup(normalizeWorkgroupCategory(currentTicket?.workgroup_category));
    setTriageImpactDesc(currentTicket?.impact_description || '');
    setShowTriageModal(true);
  };

  const handleCopyLink = (link: string) => {
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePendingConfirm = async () => {
    if (!currentTicket?.id) return;
    setShowPendingConfirm(false);
    setIsProcessing(true);
    try {
      const randomToken = `P-${Math.random().toString(36).substring(2, 10).toUpperCase()}`;
      const result = await ticketService.updateStatus(
        currentTicket.id,
        'Pending',
        undefined,
        undefined,
        randomToken,
        expiryHours
      );
      if (result && 'escalation_token' in result) {
        const genToken = result.escalation_token as string;
        const genPin = (result as { escalation_pin?: string }).escalation_pin as string;
        setMagicLink(`${window.location.origin}/escalate/${genToken}`);
        setActiveHandoff({
          token: genToken,
          secure_pin: genPin,
          expires_at: new Date(Date.now() + expiryHours * 60 * 60 * 1000).toISOString(),
        });
      } else {
        setMagicLink(`${window.location.origin}/escalate/${randomToken}`);
      }
    } catch (err: unknown) {
      onWarn(t('common.messages.error'), err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setIsProcessing(false);
    }
  };

  const priorityLower = String(currentTicket?.priority || '').toLowerCase();
  const priorityVariant =
    priorityLower === 'critical' || priorityLower === 'วิกฤต'
      ? 'danger'
      : priorityLower === 'high' || priorityLower === 'สูง'
        ? 'warning'
        : priorityLower === 'medium' || priorityLower === 'ปกติ'
          ? 'info'
          : 'neutral';

  return (
    <aside
      aria-label={t('inbox.ticketInfo')}
      className={clsx(styles.inspectorPane, viewMode !== 'details' && styles.hiddenMobile)}
    >
      <div className={styles.inspectorHeader}>
        <h3 className={styles.inspectorSectionTitle}>
          <User size={14} aria-hidden="true" />
          <span>{t('inbox.customerInfo')}</span>
        </h3>
        <Button
          size="sm"
          variant="ghost"
          iconOnly
          onClick={() => setViewMode('chat')}
          aria-label={locale === 'th' ? 'กลับไปหน้าแชท' : 'Back to chat'}
          className={styles.mobileOnly}
        >
          <X size={16} aria-hidden="true" />
        </Button>
      </div>

      <div className={styles.hairlineCard}>
        {shouldShowCustomerMetaSkeleton ? (
          <div style={{ display: 'grid', gap: '10px' }}>
            <Skeleton width="100%" height={56} borderRadius={8} />
            <Skeleton width="80%" height={14} borderRadius={6} />
            <Skeleton width="65%" height={14} borderRadius={6} />
          </div>
        ) : (
          <>
            <div className={styles.customerProfileRow}>
              {customer?.avatar_url ? (
                <Image
                  src={customer.avatar_url}
                  alt={customer?.display_name || 'LINE customer'}
                  width={48}
                  height={48}
                  className={styles.customerAvatar}
                />
              ) : (
                <div className={styles.customerAvatar} aria-hidden="true">
                  <User size={22} />
                </div>
              )}
              <div style={{ minWidth: 0 }}>
                <p className={styles.customerName}>
                  {customer?.display_name || t('inbox.lineUser')}
                </p>
                {customer?.line_user_id && (
                  <code className={clsx(styles.lineIdChip, 'mono')}>
                    {customer.line_user_id.substring(0, 14)}...
                  </code>
                )}
              </div>
            </div>

            <div className={styles.kvList}>
              <div className={styles.kvRow}>
                <span className={styles.kvLabel}>{t('inbox.organization')}</span>
                <span className={styles.kvValue}>
                  {selectedChat.ticket_data?.organizations?.name || '-'}
                </span>
              </div>
              <div className={styles.kvRow}>
                <span className={styles.kvLabel}>{t('inbox.department')}</span>
                <span className={styles.kvValue}>{customer?.departments?.name || '-'}</span>
              </div>
              <div className={styles.kvRow}>
                <span className={styles.kvLabel}>{t('inbox.position')}</span>
                <span className={styles.kvValue}>{customer?.positions?.name || '-'}</span>
              </div>
            </div>
          </>
        )}
      </div>

      <h3 className={styles.inspectorSectionTitle}>
        <Layout size={14} aria-hidden="true" />
        <span>{t('inbox.ticketInfo')}</span>
      </h3>

      <div className={styles.hairlineCard}>
        {currentTicket ? (
          <>
            <div className={styles.kvRow} style={{ alignItems: 'center' }}>
              <span className={clsx(styles.ticketIdLarge, 'mono tabular-nums')}>
                #{currentTicket.ticket_no}
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {currentTicket?.priority && (
                  <Badge size="sm" variant={priorityVariant}>
                    {translateTicketPriority(currentTicket.priority, locale)}
                  </Badge>
                )}
                <Badge size="sm" variant={isResolved ? 'success' : 'primary'}>
                  {currentTicket.status}
                </Badge>
              </div>
            </div>

            <p className={styles.ticketSubject}>{currentTicket.subject}</p>

            {/* Clinical Triage Summary */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                <Badge size="sm" variant={currentImpactLevel === 'major' ? 'danger' : 'warning'}>
                  {currentImpactLevel === 'major'
                    ? locale === 'th'
                      ? 'เรื่องหลัก'
                      : 'Major'
                    : locale === 'th'
                      ? 'เรื่องรอง'
                      : 'Minor'}
                </Badge>
                <Badge size="sm" variant="neutral">
                  {locale === 'th' ? currentWorkgroup.labelTh : currentWorkgroup.labelEn}
                </Badge>
                {currentTicket.created_at && (
                  <span
                    className="tabular-nums"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      fontSize: '11px',
                      fontWeight: !isResolved && ticketAgeDays >= 3 ? 700 : 500,
                      color:
                        !isResolved && ticketAgeDays >= 3
                          ? 'var(--color-danger-text, var(--color-danger))'
                          : 'var(--color-text-muted)',
                    }}
                  >
                    <Clock size={11} aria-hidden="true" />
                    {isResolved
                      ? locale === 'th'
                        ? `ใช้เวลา ${ticketAgeDays} วัน`
                        : `${ticketAgeDays}d`
                      : locale === 'th'
                        ? `ค้าง ${ticketAgeDays} วัน`
                        : `${ticketAgeDays}d open`}
                  </span>
                )}
              </div>

              {currentTicket.impact_description && (
                <div
                  style={{
                    fontSize: '11px',
                    lineHeight: 1.4,
                    color: 'var(--color-danger-text, var(--color-danger))',
                    background: 'color-mix(in srgb, var(--color-danger) 8%, transparent)',
                    borderLeft: '2px solid var(--color-danger)',
                    padding: '4px 8px',
                    borderRadius: '4px',
                  }}
                >
                  <strong>{locale === 'th' ? 'ผลกระทบหน้างาน: ' : 'Impact: '}</strong>
                  {currentTicket.impact_description}
                </div>
              )}

              {(isOwner || isAdmin || agent?.id) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={openTriageModal}
                  leftIcon={<SlidersHorizontal size={13} aria-hidden="true" />}
                  style={{ justifyContent: 'flex-start', paddingLeft: '6px', marginTop: '2px' }}
                >
                  {locale === 'th' ? 'จัดหมวดหมู่ / ผลกระทบ (Triage)' : 'Edit Triage & Workgroup'}
                </Button>
              )}
            </div>

            {slaInfo && !isResolved && (
              <div className={styles.slaBlock}>
                <div className={styles.slaHeader}>
                  <span style={{ color: 'var(--color-text-muted)' }}>SLA</span>
                  <span
                    className="tabular-nums"
                    style={{
                      color:
                        slaInfo.tone === 'danger'
                          ? 'var(--color-danger-text)'
                          : slaInfo.tone === 'warning'
                            ? 'var(--color-warning-text)'
                            : 'var(--color-success-text)',
                    }}
                  >
                    {slaInfo.remainingMins < 0
                      ? `${locale === 'th' ? 'เกิน' : 'Over'} ${Math.abs(slaInfo.remainingMins)}m`
                      : `${slaInfo.remainingMins}m ${locale === 'th' ? 'เหลือ' : 'left'}`}
                  </span>
                </div>
                <div
                  className={styles.slaTrack}
                  role="progressbar"
                  aria-valuenow={slaInfo.elapsedPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="SLA progress"
                >
                  <div
                    className={styles.slaFill}
                    style={{
                      width: `${slaInfo.elapsedPct}%`,
                      background:
                        slaInfo.tone === 'danger'
                          ? 'var(--color-danger)'
                          : slaInfo.tone === 'warning'
                            ? 'var(--color-warning)'
                            : 'var(--color-success)',
                    }}
                  />
                </div>
              </div>
            )}
          </>
        ) : (
          <EmptyState compact title={t('inbox.noTicketInChat')} />
        )}
      </div>

      {currentTicket && isResolved && (
        <Button variant="secondary" fullWidth onClick={onCopySurvey}>
          {t('inbox.sendSurvey')}
        </Button>
      )}

      {currentTicket && !isResolved && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <h3 className={styles.inspectorSectionTitle}>{t('inbox.ticketHandoff')}</h3>
          <div className={styles.handoffGrid}>
            <Button
              size="sm"
              variant="secondary"
              loading={isProcessing}
              disabled={isProcessing || (isEscalatedOrPending && !!activeMagicLink)}
              onClick={() => setShowEscalateModal(true)}
              leftIcon={<AlertTriangle size={14} aria-hidden="true" />}
            >
              {t('inbox.escalate')}
            </Button>

            <Button
              size="sm"
              variant="warning"
              loading={isProcessing}
              disabled={isProcessing || (isEscalatedOrPending && !!activeMagicLink)}
              onClick={() => setShowPendingConfirm(true)}
              leftIcon={<Hourglass size={14} aria-hidden="true" />}
            >
              {t('inbox.pending')}
            </Button>
          </div>

          <Button
            size="sm"
            variant="secondary"
            fullWidth
            disabled={isProcessing}
            onClick={async () => {
              setShowTransferModal(true);
              if (staffOptions.length === 0) {
                const { data } = await supabase
                  .from('profiles')
                  .select('id, full_name')
                  .order('full_name', { ascending: true });
                if (data) {
                  setStaffOptions(
                    data.map((row) => ({
                      id: String(row.id),
                      full_name: String(row.full_name || row.id),
                    }))
                  );
                }
              }
            }}
            leftIcon={<User size={14} aria-hidden="true" />}
          >
            {locale === 'th' ? 'โอนงานให้เจ้าหน้าที่อื่น' : 'Transfer to Agent'}
          </Button>

          {activeMagicLink && (
            <div className={styles.magicLinkBox}>
              <span className={styles.magicLinkLabel}>{t('inbox.magicLinkReady')}</span>
              <div className={styles.magicLinkInputRow}>
                <input
                  readOnly
                  value={activeMagicLink}
                  aria-label={t('inbox.magicLinkReady')}
                  className={clsx(styles.magicLinkInput, 'mono')}
                />
                <Button
                  size="sm"
                  variant="primary"
                  iconOnly
                  onClick={() => handleCopyLink(activeMagicLink)}
                  aria-label={locale === 'th' ? 'คัดลอกลิงก์ส่งงาน' : 'Copy magic link'}
                >
                  {copied ? (
                    <CheckCircle2 size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                </Button>
              </div>
              <p style={{ margin: 0, fontSize: '11px', color: 'var(--color-text-muted)' }}>
                <Info size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} aria-hidden="true" />
                {t('inbox.pinCode')}:{' '}
                <strong className="mono tabular-nums">{activeHandoff?.secure_pin || '1234'}</strong>
              </p>
            </div>
          )}
        </div>
      )}

      <Button
        size="sm"
        variant="ghost"
        fullWidth
        onClick={onFetchGlobalHistory}
        leftIcon={<History size={14} aria-hidden="true" />}
      >
        {t('inbox.viewFullHistory')}
      </Button>

      <div className={styles.inspectorFooter}>
        {isSessionActive && (
          <Button
            variant="secondary"
            fullWidth
            onClick={onCloseSession}
            leftIcon={<X size={16} aria-hidden="true" />}
          >
            {t('inbox.endChat')}
          </Button>
        )}

        {currentTicket && isFixCompleted && (isOwner || isAdmin) && (
          <Button
            variant="danger"
            fullWidth
            disabled={isProcessing}
            onClick={() => setShowRejectFixModal(true)}
            leftIcon={<AlertTriangle size={16} aria-hidden="true" />}
          >
            {locale === 'th' ? 'ตีกลับให้แก้ไขใหม่ (Reject Fix)' : 'Reject & Request Rework'}
          </Button>
        )}

        {currentTicket && !isResolved && (isOwner || isAdmin) && (
          <Button
            variant="primary"
            fullWidth
            onClick={onResolve}
            leftIcon={<CheckCircle size={16} aria-hidden="true" />}
          >
            {isFixCompleted
              ? locale === 'th'
                ? 'ตรวจรับและปิดงาน (Approve & Resolve)'
                : 'Approve & Resolve'
              : t('inbox.resolveTicket')}
          </Button>
        )}
      </div>

      {/* Escalate Modal */}
      <Modal
        isOpen={showEscalateModal}
        onClose={() => setShowEscalateModal(false)}
        size="sm"
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={18} color="var(--color-danger)" aria-hidden="true" />
            {t('inbox.escalateTitle')}
          </span>
        }
        description={t('inbox.escalateSubtitle')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowEscalateModal(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={isProcessing}
              disabled={!escalationNote.trim() || isProcessing}
              onClick={async () => {
                if (!currentTicket?.id) return;
                setIsProcessing(true);
                try {
                  const randomToken = `E-${Math.random().toString(36).substring(2, 10).toUpperCase()}`;
                  const result = await ticketService.updateStatus(
                    currentTicket.id,
                    'Escalated',
                    undefined,
                    `[ESCALATION INSTRUCTIONS]: ${escalationNote}`,
                    randomToken,
                    expiryHours
                  );
                  if (result && 'escalation_token' in result) {
                    const genToken = result.escalation_token as string;
                    const genPin = (result as { escalation_pin?: string }).escalation_pin as string;
                    setMagicLink(`${window.location.origin}/escalate/${genToken}`);
                    setActiveHandoff({
                      token: genToken,
                      secure_pin: genPin,
                      expires_at: new Date(
                        Date.now() + expiryHours * 60 * 60 * 1000
                      ).toISOString(),
                    });
                  } else {
                    const link = `${window.location.origin}/escalate/${randomToken}`;
                    setMagicLink(link);
                    handleCopyLink(link);
                  }
                  setShowEscalateModal(false);
                  setEscalationNote('');
                } catch (err: unknown) {
                  onWarn(
                    t('common.messages.error'),
                    err instanceof Error ? err.message : 'Unknown error'
                  );
                } finally {
                  setIsProcessing(false);
                }
              }}
            >
              {t('inbox.confirmEscalate')}
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <Textarea
            label={t('inbox.escalateTitle')}
            required
            rows={4}
            value={escalationNote}
            onChange={(e) => setEscalationNote(e.target.value)}
            placeholder={t('inbox.escalatePlaceholder')}
          />
          <Select
            label={locale === 'th' ? 'กำหนดอายุลิงก์ส่งงาน (Link Expiry)' : 'Link Expiry'}
            value={expiryHours}
            onChange={(e) => setExpiryHours(Number(e.target.value))}
          >
            <option value={24}>{locale === 'th' ? '24 ชั่วโมง (1 วัน)' : '24 hours (1 day)'}</option>
            <option value={72}>{locale === 'th' ? '72 ชั่วโมง (3 วัน)' : '72 hours (3 days)'}</option>
            <option value={168}>{locale === 'th' ? '168 ชั่วโมง (7 วัน)' : '168 hours (7 days)'}</option>
            <option value={720}>{locale === 'th' ? '720 ชั่วโมง (30 วัน)' : '720 hours (30 days)'}</option>
          </Select>
        </div>
      </Modal>

      {/* Pending Confirm Modal */}
      <Modal
        isOpen={showPendingConfirm}
        onClose={() => setShowPendingConfirm(false)}
        size="sm"
        title={t('inbox.confirmPendingTitle')}
        description={t('inbox.confirmPendingBody')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowPendingConfirm(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={handlePendingConfirm}>
              {t('inbox.confirmPendingButton')}
            </Button>
          </>
        }
      >
        <Select
          label={locale === 'th' ? 'กำหนดอายุลิงก์ส่งงาน (Link Expiry)' : 'Link Expiry'}
          value={expiryHours}
          onChange={(e) => setExpiryHours(Number(e.target.value))}
        >
          <option value={24}>{locale === 'th' ? '24 ชั่วโมง (1 วัน)' : '24 hours (1 day)'}</option>
          <option value={72}>{locale === 'th' ? '72 ชั่วโมง (3 วัน)' : '72 hours (3 days)'}</option>
          <option value={168}>{locale === 'th' ? '168 ชั่วโมง (7 วัน)' : '168 hours (7 days)'}</option>
          <option value={720}>{locale === 'th' ? '720 ชั่วโมง (30 วัน)' : '720 hours (30 days)'}</option>
        </Select>
      </Modal>

      {/* Transfer to Agent Modal */}
      <Modal
        isOpen={showTransferModal}
        onClose={() => setShowTransferModal(false)}
        size="sm"
        title={locale === 'th' ? 'โอนงานให้เจ้าหน้าที่' : 'Transfer Ticket'}
        description={
          locale === 'th'
            ? 'เลือกเจ้าหน้าที่ผู้รับผิดชอบคนใหม่และระบุหมายเหตุการโอนงาน'
            : 'Select the receiving agent and provide a transfer note.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowTransferModal(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={isProcessing}
              disabled={!transferTargetId || isProcessing}
              onClick={async () => {
                if (!currentTicket?.id || !transferTargetId) return;
                setIsProcessing(true);
                try {
                  const updated = await ticketService.transfer(
                    currentTicket.id,
                    agent?.id,
                    transferTargetId,
                    undefined,
                    transferNote.trim() || undefined
                  );
                  if (updated && onTicketUpdated) {
                    onTicketUpdated({
                      ...currentTicket,
                      status: updated.status || 'Escalated',
                      assigned_agent_id: transferTargetId,
                    });
                  }
                  setShowTransferModal(false);
                  setTransferTargetId('');
                  setTransferNote('');
                  onTransfer();
                } catch (err: unknown) {
                  onWarn(
                    t('common.messages.error'),
                    err instanceof Error ? err.message : 'Transfer failed'
                  );
                } finally {
                  setIsProcessing(false);
                }
              }}
            >
              {locale === 'th' ? 'ยืนยันโอนงาน' : 'Confirm Transfer'}
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <Select
            label={locale === 'th' ? 'เจ้าหน้าที่ผู้รับงาน' : 'Target Agent'}
            required
            value={transferTargetId}
            onChange={(e) => setTransferTargetId(e.target.value)}
          >
            <option value="">
              {locale === 'th' ? '-- เลือกเจ้าหน้าที่ --' : '-- Select Agent --'}
            </option>
            {staffOptions
              .filter((s) => s.id !== agent?.id)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
          </Select>
          <Textarea
            label={locale === 'th' ? 'เหตุผล / หมายเหตุการโอนงาน' : 'Transfer Reason / Note'}
            value={transferNote}
            onChange={(e) => setTransferNote(e.target.value)}
            placeholder={
              locale === 'th'
                ? 'ระบุรายละเอียดเพื่อส่งต่อให้ผู้รับงาน...'
                : 'Add context for the receiving agent...'
            }
          />
        </div>
      </Modal>

      {/* Reject Fix Completed Modal */}
      <Modal
        isOpen={showRejectFixModal}
        onClose={() => setShowRejectFixModal(false)}
        size="sm"
        title={locale === 'th' ? 'ตีกลับงานให้แก้ไขใหม่' : 'Reject Fix & Request Rework'}
        description={
          locale === 'th'
            ? 'ระบุสิ่งที่ยังไม่ผ่านการตรวจสอบเพื่อส่งกลับให้ทีมแก้ไขต่อ'
            : 'Specify what needs further fixing before resolving.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowRejectFixModal(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={isProcessing}
              disabled={!rejectFixNote.trim() || isProcessing}
              onClick={async () => {
                if (!currentTicket?.id || !rejectFixNote.trim()) return;
                setIsProcessing(true);
                try {
                  const updated = await ticketService.reviewFixCompleted(
                    currentTicket.id,
                    'reject',
                    rejectFixNote.trim()
                  );
                  if (updated && onTicketUpdated) {
                    onTicketUpdated({
                      ...currentTicket,
                      status: updated.status || 'In Progress',
                    });
                  }
                  setShowRejectFixModal(false);
                  setRejectFixNote('');
                  onWarn(
                    locale === 'th' ? 'ตีกลับงานแก้ไขแล้ว' : 'Returned for Rework',
                    locale === 'th'
                      ? 'เปลี่ยนสถานะใบงานกลับไปดำเนินการแก้ไขต่อเรียบร้อยแล้ว'
                      : 'Ticket status returned for rework.'
                  );
                } catch (err: unknown) {
                  onWarn(
                    t('common.messages.error'),
                    err instanceof Error ? err.message : 'Reject failed'
                  );
                } finally {
                  setIsProcessing(false);
                }
              }}
            >
              {locale === 'th' ? 'ยืนยันตีกลับงาน' : 'Confirm Reject'}
            </Button>
          </>
        }
      >
        <Textarea
          label={locale === 'th' ? 'รายละเอียดที่ต้องแก้ไขเพิ่มเติม' : 'Rework Feedback'}
          required
          value={rejectFixNote}
          onChange={(e) => setRejectFixNote(e.target.value)}
          placeholder={
            locale === 'th'
              ? 'ระบุจุดที่ยังพบปัญหาหรือสิ่งที่ต้องการให้แก้ไขเพิ่ม...'
              : 'Describe what still needs fixing...'
          }
        />
      </Modal>
      {/* Triage & Workgroup Modal */}
      <Modal
        isOpen={showTriageModal}
        onClose={() => setShowTriageModal(false)}
        size="sm"
        title={locale === 'th' ? 'จัดหมวดหมู่และผลกระทบหน้างาน' : 'Clinical Triage & Workgroup'}
        description={
          locale === 'th'
            ? 'กำหนดระดับเรื่องหลัก/เรื่องรอง และกลุ่มงาน เพื่อให้บอร์ดติดตามโรงพยาบาลแสดงผลแม่นยำ'
            : 'Classify operational impact and HIS workgroup for the Hospital Portal.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowTriageModal(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={isProcessing}
              disabled={isProcessing}
              onClick={async () => {
                if (!currentTicket?.id) return;
                setIsProcessing(true);
                try {
                  await updateTicketTriageAction({
                    ticketId: currentTicket.id,
                    impactLevel: triageImpactLevel,
                    workgroupCategory: triageWorkgroup,
                    impactDescription: triageImpactDesc.trim() || null,
                  });
                  if (onTicketUpdated) {
                    onTicketUpdated({
                      ...currentTicket,
                      impact_level: triageImpactLevel,
                      workgroup_category: triageWorkgroup,
                      impact_description: triageImpactDesc.trim() || null,
                    });
                  }
                  setShowTriageModal(false);
                } catch (err: unknown) {
                  onWarn(
                    t('common.messages.error'),
                    err instanceof Error ? err.message : 'Failed to update triage'
                  );
                } finally {
                  setIsProcessing(false);
                }
              }}
            >
              {locale === 'th' ? 'บันทึกข้อมูล' : 'Save Triage'}
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label
              style={{
                display: 'block',
                fontSize: 'var(--text-xs)',
                fontWeight: 600,
                marginBottom: '6px',
                color: 'var(--color-text)',
              }}
            >
              {locale === 'th' ? 'ระดับความสำคัญหน้างาน' : 'Impact Level'}
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setTriageImpactLevel('major')}
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border:
                    triageImpactLevel === 'major'
                      ? '1.5px solid var(--color-danger)'
                      : '1px solid var(--color-border)',
                  background:
                    triageImpactLevel === 'major'
                      ? 'color-mix(in srgb, var(--color-danger) 10%, var(--color-surface))'
                      : 'var(--color-surface)',
                  color: 'var(--color-danger-text, var(--color-danger))',
                  fontWeight: 700,
                  fontSize: 'var(--text-xs)',
                  cursor: 'pointer',
                }}
              >
                {locale === 'th' ? 'เรื่องหลัก (Major)' : 'Major'}
              </button>
              <button
                type="button"
                onClick={() => setTriageImpactLevel('minor')}
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border:
                    triageImpactLevel === 'minor'
                      ? '1.5px solid var(--color-warning)'
                      : '1px solid var(--color-border)',
                  background:
                    triageImpactLevel === 'minor'
                      ? 'color-mix(in srgb, var(--color-warning) 12%, var(--color-surface))'
                      : 'var(--color-surface)',
                  color: 'var(--color-warning-text, var(--color-warning))',
                  fontWeight: 700,
                  fontSize: 'var(--text-xs)',
                  cursor: 'pointer',
                }}
              >
                {locale === 'th' ? 'เรื่องรอง (Minor)' : 'Minor'}
              </button>
            </div>
          </div>

          <Select
            label={locale === 'th' ? 'หมวดหมู่กลุ่มงาน (HIS Workgroup)' : 'Workgroup Category'}
            value={triageWorkgroup}
            onChange={(e) => setTriageWorkgroup(e.target.value as TicketWorkgroupCategory)}
          >
            {WORKGROUP_CATEGORIES.map((wg) => (
              <option key={wg.id} value={wg.id}>
                {locale === 'th' ? wg.labelTh : wg.labelEn}
              </option>
            ))}
          </Select>

          <Input
            label={locale === 'th' ? 'ผลกระทบหน้างาน (สั้นกระชับ)' : 'Operational Impact Note'}
            value={triageImpactDesc}
            onChange={(e) => setTriageImpactDesc(e.target.value)}
            placeholder={
              locale === 'th'
                ? 'เช่น ออกใบนัดไม่ได้ / กระทบงานเบิกจ่าย...'
                : 'e.g., Cannot print OPD queue slips'
            }
          />
        </div>
      </Modal>
    </aside>
  );
});
