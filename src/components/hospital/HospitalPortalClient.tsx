'use client';
/* eslint-disable @next/next/no-img-element */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  Loader2,
  MessageSquarePlus,
  Moon,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sun,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import {
  getWorkgroupMeta,
  WORKGROUP_CATEGORIES,
  type TicketImpactLevel,
} from '@/lib/tickets/triage';
import { exportToExcel, printDataTable } from '@/lib/utils/exportUtils';
import type {
  HospitalPortalOverviewResponse,
  HospitalPortalStatusFilter,
  HospitalPortalTicketItem,
} from '@/types/hospitalPortal';
import styles from './hospital.module.css';

const STATUS_TH_MAP: Record<string, string> = {
  new: 'รอรับเรื่อง',
  'in progress': 'กำลังดำเนินการ',
  escalated: 'ส่งต่อทีมพัฒนา',
  pending: 'รอข้อมูลเพิ่มเติม',
  'fix completed': 'แก้ไขเสร็จ (รอตรวจรับ)',
  resolved: 'ปิดงานแล้ว',
  closed: 'ปิดงานแล้ว',
};

function translateStatusTh(status: string): string {
  return STATUS_TH_MAP[status.toLowerCase().trim()] || status;
}

function formatThaiDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function computeDateRange(preset: 'all' | '7d' | '30d' | '90d'): {
  startDate?: string;
  endDate?: string;
} {
  if (preset === 'all') return {};
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  const now = new Date();
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: now.toISOString().slice(0, 10),
  };
}

export function HospitalPortalClient() {
  const [token, setToken] = useState<string>('');
  const [tokenReady, setTokenReady] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<HospitalPortalStatusFilter>('open');
  const [impactFilter, setImpactFilter] = useState<TicketImpactLevel | 'all'>('all');
  const [datePreset, setDatePreset] = useState<'all' | '7d' | '30d' | '90d'>('all');
  const [searchInput, setSearchInput] = useState('');

  // Data state
  const [data, setData] = useState<HospitalPortalOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Interactive UI state
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // Reply modal state
  const [replyTarget, setReplyTarget] = useState<HospitalPortalTicketItem | null>(null);
  const [replyAuthor, setReplyAuthor] = useState('');
  const [replyMessage, setReplyMessage] = useState('');
  const [replySubmitting, setReplySubmitting] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Read token from URL hash (#token) client-side so it never hits server logs
  useEffect(() => {
    const syncToken = () => {
      const hashToken = window.location.hash.replace(/^#/, '').trim();
      setToken(hashToken);
      setTokenReady(true);
    };

    try {
      const savedTheme = localStorage.getItem('neo_hospital_portal_theme');
      if (savedTheme === 'dark') setDarkMode(true);
      const savedAuthor = localStorage.getItem('neo_hospital_portal_author');
      if (savedAuthor) setReplyAuthor(savedAuthor);
    } catch {
      // Ignore storage failures
    }

    syncToken();
    window.addEventListener('hashchange', syncToken);
    return () => window.removeEventListener('hashchange', syncToken);
  }, []);

  const toggleTheme = () => {
    setDarkMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('neo_hospital_portal_theme', next ? 'dark' : 'light');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const fetchOverview = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!token) {
        setLoading(false);
        setData(null);
        return;
      }

      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMsg(null);

      try {
        const range = computeDateRange(datePreset);
        const res = await fetch('/api/hospital-portal/overview', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-hospital-portal-token': token,
          },
          body: JSON.stringify({
            statusFilter,
            startDate: range.startDate,
            endDate: range.endDate,
          }),
        });

        const json = await res.json();
        if (!res.ok) {
          setErrorMsg(json.error || 'ไม่สามารถเปิดดูข้อมูลได้');
          setData(null);
          return;
        }
        setData(json as HospitalPortalOverviewResponse);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, statusFilter, datePreset]
  );

  useEffect(() => {
    if (!tokenReady) return;
    void fetchOverview();
  }, [tokenReady, fetchOverview]);

  // Lightweight background auto-refresh every 60 seconds when tab is visible
  useEffect(() => {
    if (!token || !data) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchOverview({ silent: true });
      }
    }, 60000);
    return () => window.clearInterval(interval);
  }, [token, data, fetchOverview]);

  // Client-side instant filtering by impact level & search term
  const visibleTickets = useMemo(() => {
    if (!data) return [];
    const q = searchInput.trim().toLowerCase();
    return data.tickets.filter((t) => {
      if (impactFilter !== 'all' && t.impactLevel !== impactFilter) return false;
      if (!q) return true;
      const hay = [
        t.ticketNo,
        t.subject,
        t.description,
        t.impactDescription || '',
        t.reporterName,
        t.departmentName || '',
        t.assignedAgentName || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data, impactFilter, searchInput]);

  // Group visible tickets by 6+1 workgroup categories
  const groupedWorkgroups = useMemo(() => {
    const map = new Map<string, HospitalPortalTicketItem[]>();
    for (const wg of WORKGROUP_CATEGORIES) {
      map.set(wg.id, []);
    }
    for (const ticket of visibleTickets) {
      const bucket = map.get(ticket.workgroupCategory) || map.get('uncategorized')!;
      bucket.push(ticket);
    }
    return WORKGROUP_CATEGORIES.map((wg) => ({
      meta: wg,
      tickets: map.get(wg.id) || [],
    })).filter((g) => g.tickets.length > 0);
  }, [visibleTickets]);

  const handleExportExcel = () => {
    if (!data || visibleTickets.length === 0) return;
    const rows = visibleTickets.map((t, idx) => ({
      ลำดับ: idx + 1,
      เลขใบงาน: t.ticketNo,
      ระดับผลกระทบ: t.impactLevel === 'major' ? 'เรื่องหลัก' : 'เรื่องรอง',
      กลุ่มงาน: getWorkgroupMeta(t.workgroupCategory).labelTh,
      หัวข้อ: t.subject,
      ผลกระทบหน้างาน: t.impactDescription || '-',
      สถานะ: translateStatusTh(t.status),
      'อายุงาน (วัน)': t.ageDays,
      ผู้แจ้ง: t.reporterName,
      ผู้รับผิดชอบ: t.assignedAgentName || 'รอรับเรื่อง',
      วันที่แจ้ง: formatThaiDateTime(t.createdAt),
    }));
    const safeOrg = (data.organization.abbreviation || data.organization.name).replace(/\s+/g, '_');
    void exportToExcel(rows, `HospitalPortal_${safeOrg}`);
  };

  const handlePrintPdf = () => {
    if (!data || visibleTickets.length === 0) return;
    const rows = visibleTickets.map((t, idx) => ({
      '#': idx + 1,
      เลขใบงาน: t.ticketNo,
      ระดับ: t.impactLevel === 'major' ? 'เรื่องหลัก' : 'เรื่องรอง',
      กลุ่มงาน: getWorkgroupMeta(t.workgroupCategory).labelTh,
      หัวข้อและผลกระทบ: t.impactDescription
        ? `${t.subject} (ผลกระทบ: ${t.impactDescription})`
        : t.subject,
      สถานะ: translateStatusTh(t.status),
      อายุงาน: `${t.ageDays} วัน`,
      ผู้รับผิดชอบ: t.assignedAgentName || 'รอรับเรื่อง',
    }));
    printDataTable(
      `สรุปรายการติดตามงาน — ${data.organization.name}`,
      rows,
      `อัปเดตเมื่อ ${formatThaiDateTime(data.generatedAt)} · ผ่านการคุ้มครองข้อมูลผู้ป่วย (PDPA Masked)`
    );
  };

  const handleSubmitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget || !token) return;
    setReplySubmitting(true);
    setReplyError(null);

    try {
      try {
        localStorage.setItem('neo_hospital_portal_author', replyAuthor.trim());
      } catch {
        // ignore
      }

      const res = await fetch('/api/hospital-portal/comment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hospital-portal-token': token,
        },
        body: JSON.stringify({
          ticketId: replyTarget.id,
          authorName: replyAuthor.trim(),
          message: replyMessage.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setReplyError(json.error || 'ส่งข้อความไม่สำเร็จ');
        return;
      }

      setReplyTarget(null);
      setReplyMessage('');
      setToastMessage('ส่งข้อมูลเพิ่มเติมถึงทีมงาน Neo Support เรียบร้อยแล้ว');
      window.setTimeout(() => setToastMessage(null), 4000);
      void fetchOverview({ silent: true });
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการส่งข้อมูล');
    } finally {
      setReplySubmitting(false);
    }
  };

  const shellClass = clsx(styles.shell, darkMode && styles.shellDark);

  // Missing token state
  if (tokenReady && !token) {
    return (
      <div className={shellClass}>
        <div className={styles.stateCenter}>
          <div className={styles.stateCard}>
            <AlertCircle size={36} color="var(--hp-danger)" />
            <h1 style={{ margin: 0, fontSize: '18px' }}>ไม่พบรหัสเข้าถึงบอร์ดติดตามงาน</h1>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--hp-text-muted)', lineHeight: 1.6 }}>
              กรุณาเปิดผ่านลิงก์เต็มที่ได้รับจากทีมงาน Neo Support (ซึ่งจะมีรหัส{' '}
              <code>#token</code> ต่อท้ายลิงก์)
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Initial loading state
  if (loading && !data) {
    return (
      <div className={shellClass}>
        <div className={styles.stateCenter}>
          <Loader2 className="animate-spin" size={32} color="var(--hp-primary)" />
          <p style={{ margin: 0, fontSize: '14px', color: 'var(--hp-text-muted)' }}>
            กำลังตรวจสอบสิทธิ์และโหลดบอร์ดติดตามงานโรงพยาบาล...
          </p>
        </div>
      </div>
    );
  }

  // Error / Unauthorized state
  if (errorMsg && !data) {
    return (
      <div className={shellClass}>
        <div className={styles.stateCenter}>
          <div className={styles.stateCard}>
            <AlertCircle size={36} color="var(--hp-danger)" />
            <h1 style={{ margin: 0, fontSize: '18px' }}>ไม่สามารถเข้าถึงบอร์ดติดตามงานได้</h1>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--hp-text-muted)', lineHeight: 1.6 }}>
              {errorMsg}
            </p>
            <button type="button" onClick={() => void fetchOverview()} className={styles.actionBtn}>
              <RefreshCw size={14} />
              <span>ลองใหม่อีกครั้ง</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className={shellClass}>
      {/* Sticky Top Header */}
      <header className={styles.topBar}>
        <div className={styles.topBarInner}>
          <div className={styles.brandGroup}>
            <div className={styles.brandMark} aria-hidden="true">
              <Building2 size={20} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h1 className={styles.orgTitle}>{data.organization.name}</h1>
              <div className={styles.orgSub}>
                <span>Neo Support · Hospital Command Portal</span>
                {data.project?.name && <span>• {data.project.name}</span>}
                <span>• อัปเดต {formatThaiDateTime(data.generatedAt)}</span>
              </div>
            </div>
          </div>

          <div className={styles.topActions}>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={visibleTickets.length === 0}
              className={styles.actionBtn}
              title="ส่งออกเป็นไฟล์ Excel (.xlsx)"
            >
              <FileSpreadsheet size={15} />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              disabled={visibleTickets.length === 0}
              className={styles.actionBtn}
              title="พิมพ์หรือบันทึกเป็น PDF"
            >
              <Printer size={15} />
              <span>PDF / พิมพ์</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchOverview({ silent: true })}
              disabled={refreshing}
              className={styles.actionBtn}
              title="รีเฟรชข้อมูลล่าสุด"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : undefined} />
              <span>รีเฟรช</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className={styles.actionBtn}
              aria-label={darkMode ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดกลางคืน'}
            >
              {darkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </div>
      </header>

      <main className={styles.container}>
        {toastMessage && (
          <div
            role="status"
            style={{
              padding: '12px 16px',
              borderRadius: '12px',
              background: 'var(--hp-success-soft)',
              border: '1px solid var(--hp-success)',
              color: 'var(--hp-success)',
              fontSize: '13px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <CheckCircle2 size={16} />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Primary KPI Filter Cards: Major vs Minor */}
        <section className={styles.kpiGrid} aria-label="สรุประดับความสำคัญงานค้าง">
          <button
            type="button"
            onClick={() => setImpactFilter((prev) => (prev === 'major' ? 'all' : 'major'))}
            className={clsx(styles.kpiCard, impactFilter === 'major' && styles.kpiCardMajorActive)}
          >
            <div className={styles.kpiMeta}>
              <span className={styles.kpiLabel} style={{ color: 'var(--hp-danger)' }}>
                เรื่องหลักที่ค้างอยู่ (Major)
              </span>
              <span className={styles.kpiHint}>
                กระทบงานบริการผู้ป่วยหรือระบบหยุดชะงัก · คลิกเพื่อกรอง
              </span>
            </div>
            <span className={styles.kpiValue} style={{ color: 'var(--hp-danger)' }}>
              {data.kpi.majorOpen}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setImpactFilter((prev) => (prev === 'minor' ? 'all' : 'minor'))}
            className={clsx(styles.kpiCard, impactFilter === 'minor' && styles.kpiCardMinorActive)}
          >
            <div className={styles.kpiMeta}>
              <span className={styles.kpiLabel} style={{ color: 'var(--hp-warning)' }}>
                เรื่องรองที่ค้างอยู่ (Minor)
              </span>
              <span className={styles.kpiHint}>
                งานทั่วไป ตั้งค่า รายงาน หรือปรับปรุงเพิ่ม · คลิกเพื่อกรอง
              </span>
            </div>
            <span className={styles.kpiValue} style={{ color: 'var(--hp-warning)' }}>
              {data.kpi.minorOpen}
            </span>
          </button>
        </section>

        {/* 4-Stage Status Strip */}
        <section className={styles.statusStrip} aria-label="สรุปสถานะใบงาน">
          <div className={styles.statusStat}>
            <span className={styles.statusStatLabel}>รอรับเรื่อง</span>
            <span className={styles.statusStatNum} style={{ color: 'var(--hp-primary)' }}>
              {data.kpi.unassigned}
            </span>
          </div>
          <div className={styles.statusStat}>
            <span className={styles.statusStatLabel}>กำลังดำเนินการ</span>
            <span className={styles.statusStatNum} style={{ color: 'var(--hp-warning)' }}>
              {data.kpi.inProgress}
            </span>
          </div>
          <div className={styles.statusStat}>
            <span className={styles.statusStatLabel}>ปิดแล้ว (30 วัน)</span>
            <span className={styles.statusStatNum} style={{ color: 'var(--hp-success)' }}>
              {data.kpi.closed30d}
            </span>
          </div>
          <div className={styles.statusStat}>
            <span className={styles.statusStatLabel}>ใบงานทั้งหมด</span>
            <span className={styles.statusStatNum}>{data.kpi.total}</span>
          </div>
        </section>

        {/* Filter & Search Toolbar */}
        <section className={styles.filterBar} aria-label="ตัวกรองรายการใบงาน">
          <div className={styles.pillGroup} role="tablist" aria-label="สถานะใบงาน">
            {(
              [
                { id: 'open', label: `ยังไม่เสร็จ (${data.kpi.openTotal})` },
                { id: 'closed_30d', label: `ปิดแล้ว 30 วัน (${data.kpi.closed30d})` },
                { id: 'all', label: `ทั้งหมด (${data.kpi.total})` },
              ] as Array<{ id: HospitalPortalStatusFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={clsx(styles.pill, statusFilter === tab.id && styles.pillActive)}
              >
                {tab.label}
              </button>
            ))}

            {impactFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setImpactFilter('all')}
                className={styles.pill}
                style={{ borderColor: 'var(--hp-danger)', color: 'var(--hp-danger)' }}
              >
                <span>ล้างตัวกรอง: {impactFilter === 'major' ? 'เรื่องหลัก' : 'เรื่องรอง'}</span>
                <X size={12} />
              </button>
            )}
          </div>

          <div className={styles.filterRight}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <Calendar size={14} color="var(--hp-text-subtle)" aria-hidden="true" />
              <select
                aria-label="ช่วงเวลา"
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as 'all' | '7d' | '30d' | '90d')}
                className={styles.selectInput}
              >
                <option value="all">ทุกช่วงเวลา</option>
                <option value="7d">7 วันล่าสุด</option>
                <option value="30d">30 วันล่าสุด</option>
                <option value="90d">90 วันล่าสุด</option>
              </select>
            </div>

            <div className={styles.searchWrap}>
              <Search size={14} className={styles.searchIcon} aria-hidden="true" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="ค้นหาเลขใบงาน, หัวข้อ, ผลกระทบ, ผู้แจ้ง..."
                aria-label="ค้นหาใบงาน"
                className={styles.searchInput}
              />
            </div>
          </div>
        </section>

        {/* Workgroup Sections */}
        {groupedWorkgroups.length === 0 ? (
          <div className={styles.stateCard} style={{ maxWidth: '100%', padding: '36px 20px' }}>
            <CheckCircle2 size={32} color="var(--hp-success)" />
            <div style={{ fontSize: '15px', fontWeight: 700 }}>ไม่พบรายการใบงานตามเงื่อนไขที่เลือก</div>
            <div style={{ fontSize: '12.5px', color: 'var(--hp-text-subtle)' }}>
              ลองเปลี่ยนแท็บสถานะ ช่วงเวลา หรือคำค้นหา
            </div>
          </div>
        ) : (
          groupedWorkgroups.map(({ meta, tickets }) => {
            const isCollapsed = Boolean(collapsedGroups[meta.id]);
            const majorInGroup = tickets.filter((t) => t.impactLevel === 'major').length;

            return (
              <section key={meta.id} className={styles.groupSection}>
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedGroups((prev) => ({ ...prev, [meta.id]: !prev[meta.id] }))
                  }
                  className={styles.groupHeader}
                  aria-expanded={!isCollapsed}
                >
                  <div className={styles.groupTitleWrap}>
                    {isCollapsed ? (
                      <ChevronRight size={16} color="var(--hp-text-muted)" />
                    ) : (
                      <ChevronDown size={16} color="var(--hp-text-muted)" />
                    )}
                    <span className={styles.groupDot} aria-hidden="true" />
                    <h2 className={styles.groupTitle}>{meta.labelTh}</h2>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {majorInGroup > 0 && (
                      <span className={styles.groupMajorBadge}>เรื่องหลัก {majorInGroup}</span>
                    )}
                    <span className={styles.groupCountBadge}>{tickets.length} รายการ</span>
                  </div>
                </button>

                {!isCollapsed && (
                  <div className={styles.cardList}>
                    {tickets.map((ticket, index) => {
                      const isClosed = ticket.statusGroup === 'closed';
                      const isExpanded = Boolean(expandedCards[ticket.id]);
                      const hasLongDesc = ticket.description.length > 210;

                      return (
                        <article
                          key={ticket.id}
                          className={clsx(
                            styles.ticketCard,
                            isClosed
                              ? styles.ticketCardClosed
                              : ticket.impactLevel === 'major'
                                ? styles.ticketCardMajor
                                : styles.ticketCardMinor
                          )}
                        >
                          <div className={styles.cardHeader}>
                            <div className={styles.cardTitleGroup}>
                              <span className={styles.seqBadge}>{index + 1}</span>
                              <span className={styles.ticketNo}>#{ticket.ticketNo}</span>
                              <span
                                className={clsx(
                                  styles.badge,
                                  ticket.impactLevel === 'major'
                                    ? styles.badgeMajor
                                    : styles.badgeMinor
                                )}
                              >
                                {ticket.impactLevel === 'major' ? 'เรื่องหลัก' : 'เรื่องรอง'}
                              </span>
                              <span
                                className={clsx(
                                  styles.badge,
                                  isClosed ? styles.badgeStatusClosed : styles.badgeStatusOpen
                                )}
                              >
                                {translateStatusTh(ticket.status)}
                              </span>
                            </div>

                            <span
                              className={clsx(
                                styles.ageChip,
                                !isClosed && ticket.ageDays >= 3 && styles.ageChipDanger
                              )}
                            >
                              <Clock size={12} aria-hidden="true" />
                              {isClosed
                                ? `ใช้เวลา ${ticket.ageDays} วัน`
                                : `ค้าง ${ticket.ageDays} วัน`}
                            </span>
                          </div>

                          <h3 className={styles.ticketSubject}>{ticket.subject}</h3>

                          {ticket.impactDescription && (
                            <div className={styles.impactBox}>
                              <strong>ผลกระทบหน้างาน: </strong>
                              {ticket.impactDescription}
                            </div>
                          )}

                          {ticket.description && ticket.description !== ticket.subject && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              <p
                                className={clsx(
                                  styles.ticketDesc,
                                  !isExpanded && hasLongDesc && styles.ticketDescClamped
                                )}
                              >
                                {ticket.description}
                              </p>
                              {hasLongDesc && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedCards((prev) => ({
                                      ...prev,
                                      [ticket.id]: !prev[ticket.id],
                                    }))
                                  }
                                  className={styles.expandBtn}
                                >
                                  {isExpanded ? 'ย่อรายละเอียด' : 'อ่านรายละเอียดเพิ่มเติม'}
                                </button>
                              )}
                            </div>
                          )}

                          {ticket.resolutionSummary && (
                            <div className={styles.resolutionBox}>
                              <strong>สรุปการแก้ไข: </strong>
                              {ticket.resolutionSummary}
                            </div>
                          )}

                          {ticket.attachments.length > 0 && (
                            <div className={styles.attachmentsRow}>
                              {ticket.attachments.map((url, imgIdx) => (
                                <button
                                  key={`${ticket.id}-img-${imgIdx}`}
                                  type="button"
                                  onClick={() => setLightboxUrl(url)}
                                  className={styles.thumbBtn}
                                  title="คลิกเพื่อดูภาพขนาดเต็ม"
                                >
                                  <img
                                    src={url}
                                    alt={`ภาพประกอบใบงาน ${ticket.ticketNo}`}
                                    className={styles.thumbImg}
                                  />
                                </button>
                              ))}
                            </div>
                          )}

                          {ticket.recentReplies.length > 0 && (
                            <div className={styles.repliesBox}>
                              <div
                                style={{
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  color: 'var(--hp-text-subtle)',
                                }}
                              >
                                ความคืบหน้า / การสื่อสารล่าสุด ({ticket.recentReplies.length})
                              </div>
                              {ticket.recentReplies.slice(-3).map((rep) => (
                                <div key={rep.id} className={styles.replyItem}>
                                  <div className={styles.replyHeader}>
                                    <strong
                                      style={{
                                        color:
                                          rep.senderType === 'agent'
                                            ? 'var(--hp-primary)'
                                            : 'var(--hp-text)',
                                      }}
                                    >
                                      {rep.senderType === 'agent'
                                        ? 'ทีมงาน Neo Support'
                                        : 'ฝั่งโรงพยาบาล'}
                                    </strong>
                                    <span style={{ color: 'var(--hp-text-subtle)' }}>
                                      {formatThaiDateTime(rep.createdAt)}
                                    </span>
                                  </div>
                                  <div style={{ whiteSpace: 'pre-wrap' }}>{rep.content}</div>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className={styles.metaRow}>
                            <div className={styles.metaLeft}>
                              <span className={styles.metaItem}>
                                <User size={13} aria-hidden="true" />
                                <span>
                                  ผู้แจ้ง: {ticket.reporterName}
                                  {ticket.departmentName ? ` (${ticket.departmentName})` : ''}
                                </span>
                              </span>
                              <span className={styles.metaItem}>
                                <UserCheck size={13} aria-hidden="true" />
                                <span>
                                  ผู้ดูแล: {ticket.assignedAgentName || 'รอรับเรื่อง'}
                                </span>
                              </span>
                              <span className={styles.metaItem}>
                                <Calendar size={13} aria-hidden="true" />
                                <span>แจ้งเมื่อ {formatThaiDateTime(ticket.createdAt)}</span>
                              </span>
                            </div>

                            {data.accessMode === 'view_and_respond' && !isClosed && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyError(null);
                                  setReplyTarget(ticket);
                                }}
                                className={clsx(styles.actionBtn, styles.actionBtnPrimary)}
                                style={{ height: '32px' }}
                              >
                                <MessageSquarePlus size={14} />
                                <span>ส่งข้อมูลเพิ่ม</span>
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })
        )}

        {/* PDPA Protection Footer */}
        <footer className={styles.pdpaBanner}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={16} color="var(--hp-success)" />
            <span>
              <strong>PDPA Smart Masking Active:</strong> ระบบปิดบังเลข HN, AN, บัตรประชาชน 13 หลัก
              และเบอร์โทรศัพท์อัตโนมัติบนบอร์ดแชร์นี้
            </span>
          </div>
          <span>
            สิทธิ์ลิงก์:{' '}
            <strong>
              {data.accessMode === 'view_and_respond'
                ? 'ดูสถานะและส่งข้อมูลเพิ่มเติม'
                : 'ดูสถานะอย่างเดียว (Read-Only)'}
            </strong>
          </span>
        </footer>
      </main>

      {/* Inline Reply Modal */}
      {replyTarget && (
        <div
          className={styles.backdrop}
          role="dialog"
          aria-modal="true"
          aria-label="ส่งข้อมูลเพิ่มเติมให้ทีมงาน"
          onClick={() => !replySubmitting && setReplyTarget(null)}
        >
          <form
            className={styles.modalCard}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitReply}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '16px' }}>ส่งข้อมูลเพิ่มเติมถึงทีมงาน NEO</h2>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: 'var(--hp-text-subtle)' }}>
                  ใบงาน #{replyTarget.ticketNo} · {replyTarget.subject}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                className={styles.actionBtn}
                style={{ width: '32px', height: '32px', padding: 0, justifyContent: 'center' }}
                aria-label="ปิดหน้าต่าง"
              >
                <X size={15} />
              </button>
            </div>

            {replyError && (
              <div
                role="alert"
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: 'var(--hp-danger-soft)',
                  color: 'var(--hp-danger)',
                  fontSize: '12px',
                }}
              >
                {replyError}
              </div>
            )}

            <div>
              <label htmlFor="hp-reply-author" className={styles.fieldLabel}>
                ชื่อ-สกุล / หน่วยงานผู้ส่งข้อมูล *
              </label>
              <input
                id="hp-reply-author"
                type="text"
                required
                value={replyAuthor}
                onChange={(e) => setReplyAuthor(e.target.value)}
                placeholder="เช่น คุณสมชาย (ศูนย์คอมพิวเตอร์)"
                className={styles.textInput}
              />
            </div>

            <div>
              <label htmlFor="hp-reply-msg" className={styles.fieldLabel}>
                รายละเอียดเพิ่มเติม *
              </label>
              <textarea
                id="hp-reply-msg"
                rows={4}
                required
                value={replyMessage}
                onChange={(e) => setReplyMessage(e.target.value)}
                placeholder="ระบุอาการเพิ่มเติม ผลการทดสอบ หรือเวลาที่สะดวกให้ทีมงานรีโมท..."
                className={styles.textArea}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                disabled={replySubmitting}
                onClick={() => setReplyTarget(null)}
                className={styles.actionBtn}
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={replySubmitting || !replyAuthor.trim() || !replyMessage.trim()}
                className={clsx(styles.actionBtn, styles.actionBtnPrimary)}
              >
                {replySubmitting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Send size={14} />
                )}
                <span>ส่งข้อมูล</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightboxUrl && (
        <div
          className={styles.backdrop}
          role="dialog"
          aria-modal="true"
          aria-label="ภาพขยาย"
          onClick={() => setLightboxUrl(null)}
        >
          <div style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              aria-label="ปิดภาพขยาย"
              style={{
                position: 'absolute',
                top: '-14px',
                right: '-14px',
                width: '34px',
                height: '34px',
                borderRadius: '999px',
                border: 'none',
                background: '#ffffff',
                color: '#0f172a',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
              }}
            >
              <X size={16} />
            </button>
            <img src={lightboxUrl} alt="ภาพประกอบใบงานขนาดเต็ม" className={styles.lightboxImg} />
          </div>
        </div>
      )}
    </div>
  );
}
