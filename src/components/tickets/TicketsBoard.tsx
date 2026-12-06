'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Loader2,
  MessageCircle,
  User,
  UserCheck,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { clsx } from 'clsx';
import { Badge, Button } from '@/components/ui';
import { useStaffLocale } from '@/contexts/StaffLocaleContext';
import { translateTicketPriority, translateTicketStatus } from '@/lib/i18n/staff';
import {
  getTicketAgeDays,
  getWorkgroupMeta,
  normalizeImpactLevel,
  normalizeWorkgroupCategory,
} from '@/lib/tickets/triage';
import type { TicketWorkspaceTicket } from '@/types/tickets';
import styles from '@/app/(dashboard)/tickets/tickets-workspace.module.css';

// Column order in the workspace board following natural left-to-right lifecycle:
// Intake -> Active Work -> Waiting -> Escalated -> Ready to Close -> Closed.
const WORKFLOW = ['New', 'In Progress', 'Pending', 'Escalated', 'Fix Completed', 'Resolved'] as const;
const COLUMN_PAGE_SIZE = 10;
const DRAG_THRESHOLD_PX = 4;

const CARD_DATE_FORMATTER = new Intl.DateTimeFormat('th-TH', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
});

const CARD_TIME_FORMATTER = new Intl.DateTimeFormat('th-TH', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const STATUS_ACCENT: Record<string, string> = {
  New: 'var(--color-primary)',
  'In Progress': 'var(--color-warning)',
  Pending: 'var(--color-danger)',
  Escalated: 'var(--color-info)',
  'Fix Completed': '#0d9488',
  Resolved: 'var(--color-success)',
};

function getTicketDuration(createdAt: string) {
  const diff = Date.now() - new Date(createdAt).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remainingMins = mins % 60;
  if (hours < 24) return `${hours}h ${remainingMins}m`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function PriorityBadge({ priority, locale }: { priority: string; locale: 'th' | 'en' }) {
  const p = String(priority || 'medium').toLowerCase().trim();
  const variant =
    p === 'critical' || p === 'วิกฤต'
      ? 'danger'
      : p === 'high' || p === 'สูง'
        ? 'warning'
        : p === 'medium' || p === 'ปกติ' || p === 'กลาง'
          ? 'info'
          : 'neutral';

  return (
    <Badge size="sm" variant={variant} dot>
      {translateTicketPriority(priority || 'Medium', locale)}
    </Badge>
  );
}

interface BoardTicketCardProps {
  ticket: TicketWorkspaceTicket;
  convId: string | undefined;
  isClaiming: boolean;
  isViewOnly: boolean;
  locale: 'th' | 'en';
  onClaim: (ticketId: string) => void;
  t: (key: string) => string;
}

const BoardTicketCard = React.memo(function BoardTicketCard({
  ticket,
  convId,
  isClaiming,
  isViewOnly,
  locale,
  onClaim,
  t,
}: BoardTicketCardProps) {
  const normalizedStatus = String(ticket.status || '').toLowerCase();
  const isNew = normalizedStatus === 'new';
  const isInProgress = normalizedStatus === 'in progress';
  const chatHref = convId ? `/inbox?cid=${convId}&tid=${ticket.id}` : `/inbox?tid=${ticket.id}`;
  const hospitalName = ticket.organizations?.name || t('tickets.noHospital');
  const isClaimDisabled = isClaiming || isViewOnly;
  const impactLevel = normalizeImpactLevel(ticket.impact_level);
  const workgroup = getWorkgroupMeta(normalizeWorkgroupCategory(ticket.workgroup_category));
  const isClosedStatus = normalizedStatus === 'resolved' || normalizedStatus === 'closed';
  const ageDays =
    getTicketAgeDays(ticket.created_at, isClosedStatus ? ticket.resolved_at : null) ?? 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const customer = ticket.customers as any;
  const createdAt = ticket.created_at;
  const createdDate = createdAt ? new Date(createdAt) : null;

  return (
    <article className={styles.ticketCard}>
      <div className={styles.cardTopRow}>
        <Link href={`/tickets/${ticket.id}`} className={clsx(styles.ticketNoLink, 'tabular-nums')}>
          #{ticket.ticket_no}
        </Link>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
          }}
        >
          {impactLevel === 'major' && (
            <Badge size="sm" variant="danger">
              {locale === 'th' ? 'เรื่องหลัก' : 'Major'}
            </Badge>
          )}
          <PriorityBadge priority={ticket.priority || ''} locale={locale} />
        </div>
      </div>

      {createdAt && createdDate && (
        <div className={styles.cardDateRow}>
          <span className="tabular-nums">
            {CARD_DATE_FORMATTER.format(createdDate)} • {CARD_TIME_FORMATTER.format(createdDate)}
          </span>
          <span
            className={clsx(styles.durationChip, 'tabular-nums')}
            style={
              !isClosedStatus && ageDays >= 3
                ? {
                    color: 'var(--color-danger-text, var(--color-danger))',
                    fontWeight: 700,
                  }
                : undefined
            }
          >
            <Clock size={11} aria-hidden="true" />
            {!isClosedStatus && ageDays >= 1
              ? locale === 'th'
                ? `ค้าง ${ageDays} วัน`
                : `${ageDays}d open`
              : getTicketDuration(createdAt)}
          </span>
        </div>
      )}

      <div className={styles.cardOrg}>{hospitalName}</div>
      <h3 className={styles.cardSubject}>{ticket.subject}</h3>

      {(workgroup.id !== 'uncategorized' || ticket.impact_description) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '6px' }}>
          {workgroup.id !== 'uncategorized' && (
            <span
              style={{
                fontSize: '10px',
                fontWeight: 600,
                color: 'var(--color-text-muted)',
                background: 'var(--color-canvas)',
                border: '1px solid var(--color-border)',
                borderRadius: '6px',
                padding: '2px 6px',
                width: 'fit-content',
              }}
            >
              {locale === 'th' ? workgroup.labelTh : workgroup.labelEn}
            </span>
          )}
          {ticket.impact_description && (
            <div
              style={{
                fontSize: '11px',
                lineHeight: 1.35,
                color: 'var(--color-danger-text, var(--color-danger))',
                background: 'color-mix(in srgb, var(--color-danger) 8%, transparent)',
                borderLeft: '2px solid var(--color-danger)',
                padding: '3px 6px',
                borderRadius: '4px',
              }}
            >
              <strong>{locale === 'th' ? 'ผลกระทบ: ' : 'Impact: '}</strong>
              {ticket.impact_description}
            </div>
          )}
        </div>
      )}

      <div className={styles.cardFooter}>
        <div className={styles.cardEntities}>
          <div className={styles.entityRow}>
            <span className={styles.entityIcon} aria-hidden="true">
              <User size={11} />
            </span>
            <span className={styles.entityName}>
              {customer?.full_name || customer?.display_name || t('tickets.noData')}
            </span>
          </div>

          <div className={styles.entityRow}>
            <span className={styles.entityIcon} aria-hidden="true">
              <UserCheck size={11} />
            </span>
            {ticket.assigned_agent ? (
              <span
                className={styles.agentPill}
                style={{
                  background: ticket.assigned_agent.theme_color || 'var(--color-primary-solid)',
                }}
              >
                {ticket.assigned_agent.display_name}
              </span>
            ) : (
              <span>{t('tickets.noData')}</span>
            )}
          </div>
        </div>

        <div className={styles.cardActions}>
          {isNew && (
            <Button
              size="sm"
              variant="primary"
              iconOnly
              disabled={isClaimDisabled}
              onClick={() => onClaim(ticket.id)}
              title={
                isViewOnly
                  ? t('tickets.viewOnlyAccess')
                  : isClaiming
                    ? t('tickets.claiming')
                    : t('tickets.claimTicket')
              }
              aria-label={t('tickets.claimTicket')}
            >
              {isClaiming ? (
                <Loader2 className="animate-spin" size={14} aria-hidden="true" />
              ) : (
                <Zap size={14} aria-hidden="true" />
              )}
            </Button>
          )}

          {!isNew &&
            (isInProgress ||
              (convId &&
                !['resolved', 'closed', 'pending', 'escalated', 'fix completed'].includes(
                  normalizedStatus
                ))) && (
              <Link
                href={chatHref}
                title={t('tickets.openInboxChat')}
                aria-label={t('tickets.openInboxChat')}
                className={clsx(styles.iconLinkBtn, styles.iconLinkBtnPrimary)}
              >
                <MessageCircle size={15} aria-hidden="true" />
              </Link>
            )}

          <Link
            href={`/tickets/${ticket.id}`}
            title={t('tickets.openTicketDetails')}
            aria-label={t('tickets.openTicketDetails')}
            className={styles.iconLinkBtn}
          >
            <ExternalLink size={15} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
});

interface TicketsBoardProps {
  claimingId: string | null;
  filteredTickets: TicketWorkspaceTicket[];
  getConvId: (ticket: TicketWorkspaceTicket) => string | undefined;
  handleClaim: (ticketId: string) => void;
  isViewOnly: boolean;
}

export const TicketsBoard = React.memo(function TicketsBoard({
  claimingId,
  filteredTickets,
  getConvId,
  handleClaim,
  isViewOnly,
}: TicketsBoardProps) {
  const { locale, t } = useStaffLocale();
  const boardRef = useRef<HTMLDivElement>(null);
  const [columnPages, setColumnPages] = useState<Record<string, number>>({});
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, select, textarea')) {
      return;
    }

    const board = boardRef.current;
    if (!board) return;

    dragCleanupRef.current?.();

    const startClientX = e.clientX;
    const startScrollLeft = board.scrollLeft;
    let hasDragged = false;
    let pendingScrollLeft: number | null = null;
    let rafId: number | null = null;

    const flushScroll = () => {
      rafId = null;
      if (pendingScrollLeft !== null && boardRef.current) {
        boardRef.current.scrollLeft = pendingScrollLeft;
      }
    };

    const onWindowMouseMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startClientX;
      if (!hasDragged) {
        if (Math.abs(dx) < DRAG_THRESHOLD_PX) return;
        hasDragged = true;
        board.setAttribute('data-dragging', 'true');
      }
      pendingScrollLeft = startScrollLeft - dx * 1.5;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushScroll);
      }
    };

    const stopDrag = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (hasDragged) {
        board.removeAttribute('data-dragging');
      }
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('blur', stopDrag);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = stopDrag;
    window.addEventListener('mousemove', onWindowMouseMove, { passive: true });
    window.addEventListener('mouseup', stopDrag);
    window.addEventListener('blur', stopDrag);
  }, []);

  const ticketsByColumn = useMemo(() => {
    const grouped = new Map<string, TicketWorkspaceTicket[]>();
    for (const columnId of WORKFLOW) {
      grouped.set(columnId.toLowerCase(), []);
    }
    for (const ticket of filteredTickets) {
      const key = String(ticket.status || '').toLowerCase();
      const bucket = grouped.get(key);
      if (bucket) {
        bucket.push(ticket);
      }
    }
    return grouped;
  }, [filteredTickets]);

  return (
    <div
      ref={boardRef}
      className={clsx(styles.boardContainer, 'custom-scrollbar')}
      onMouseDown={handleMouseDown}
    >
      <div className={styles.boardColumnsWrap}>
        {WORKFLOW.map((columnId) => {
          const columnTickets = ticketsByColumn.get(columnId.toLowerCase()) || [];
          const accent = STATUS_ACCENT[columnId] || 'var(--color-text-muted)';

          const totalPages = Math.max(1, Math.ceil(columnTickets.length / COLUMN_PAGE_SIZE));
          const currentPage = Math.min(columnPages[columnId] || 1, totalPages);

          const paginatedTickets = columnTickets.slice(
            (currentPage - 1) * COLUMN_PAGE_SIZE,
            currentPage * COLUMN_PAGE_SIZE
          );

          return (
            <section
              key={columnId}
              aria-label={translateTicketStatus(columnId, locale)}
              className={styles.boardColumn}
              style={{ '--col-accent': accent } as React.CSSProperties}
            >
              <div className={styles.boardColumnHeader}>
                <h2 className={styles.boardColumnTitle}>
                  <span className={styles.boardColumnDot} aria-hidden="true" />
                  <span>{translateTicketStatus(columnId, locale)}</span>
                </h2>

                <div className={styles.boardColumnControls}>
                  {totalPages > 1 && (
                    <div className={styles.columnPager}>
                      <Button
                        size="sm"
                        variant="ghost"
                        iconOnly
                        disabled={currentPage === 1}
                        onClick={() =>
                          setColumnPages((prev) => ({
                            ...prev,
                            [columnId]: Math.max(1, currentPage - 1),
                          }))
                        }
                        aria-label={locale === 'th' ? 'ก่อนหน้า' : 'Previous'}
                      >
                        <ChevronLeft size={14} aria-hidden="true" />
                      </Button>
                      <span className={clsx(styles.columnPagerLabel, 'tabular-nums')}>
                        {currentPage}/{totalPages}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        iconOnly
                        disabled={currentPage === totalPages}
                        onClick={() =>
                          setColumnPages((prev) => ({
                            ...prev,
                            [columnId]: Math.min(totalPages, currentPage + 1),
                          }))
                        }
                        aria-label={locale === 'th' ? 'ถัดไป' : 'Next'}
                      >
                        <ChevronRight size={14} aria-hidden="true" />
                      </Button>
                    </div>
                  )}

                  <Badge size="sm" variant="neutral">
                    {columnTickets.length}
                  </Badge>
                </div>
              </div>

              <div className={clsx(styles.boardCardsWrap, 'column-scroll-container')}>
                {paginatedTickets.map((ticket) => (
                  <BoardTicketCard
                    key={ticket.id}
                    ticket={ticket}
                    convId={getConvId(ticket)}
                    isClaiming={claimingId === ticket.id}
                    isViewOnly={isViewOnly}
                    locale={locale}
                    onClaim={handleClaim}
                    t={t}
                  />
                ))}

                {columnTickets.length === 0 && (
                  <div className={styles.emptyColumn}>{t('tickets.emptyColumn')}</div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
});
