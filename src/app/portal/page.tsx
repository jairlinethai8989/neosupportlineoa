'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useLiff, canUseMockLogin } from '@/hooks/useLiff';
import {
  getSurveyTicketAction,
  submitSurveyAction,
} from '@/app/actions/portalActions';
import {
  MessageSquare,
  Check,
  Clock,
  ShieldAlert,
  Settings,
  ChevronRight,
  RefreshCw,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Search,
  Star,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import {
  getPortalTicketProgress,
  type PortalProgressTone,
  type PortalTicketProgress,
} from '@/lib/portal/ticketProgress';
import { getPortalOrganizationChannel } from '@/modules/notifications/channels';
import styles from './portal.module.css';

const ProfileRegistrationModal = React.lazy(() => import('@/components/portal/ProfileRegistrationModal'));

const ITEMS_PER_PAGE = 5;
const PORTAL_HOME_CACHE_PREFIX = 'neo_portal_home_cache_v1:';
const PORTAL_HOME_CACHE_TTL_MS = 10 * 60 * 1000;

interface PortalHomeCachePayload {
  customer: any;
  activeTickets: any[];
  pastTickets: any[];
  totalHistory: number;
  cachedAt: number;
}

function readPortalHomeCache(cacheKey: string): PortalHomeCachePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(`${PORTAL_HOME_CACHE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PortalHomeCachePayload;
    if (!parsed?.customer?.organization_id || typeof parsed.cachedAt !== 'number') return null;
    if (Date.now() - parsed.cachedAt > PORTAL_HOME_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePortalHomeCache(cacheKey: string, payload: Omit<PortalHomeCachePayload, 'cachedAt'>) {
  if (typeof window === 'undefined' || !payload.customer?.organization_id) return;
  try {
    sessionStorage.setItem(
      `${PORTAL_HOME_CACHE_PREFIX}${cacheKey}`,
      JSON.stringify({ ...payload, cachedAt: Date.now() })
    );
  } catch {
    // ignore storage quota errors
  }
}

const RATING_LABELS: Record<number, string> = {
  1: 'ควรปรับปรุง',
  2: 'พอใช้',
  3: 'ดี',
  4: 'ดีมาก',
  5: 'ยอดเยี่ยมที่สุด',
};

function isSurveyEligibleStatus(status: unknown) {
  const s = String(status || '').toLowerCase();
  return s === 'resolved' || s === 'closed';
}

function getBadgeToneClass(tone: PortalProgressTone): string {
  switch (tone) {
    case 'success':
      return styles.badgeSuccess;
    case 'warning':
      return styles.badgeWarning;
    case 'danger':
      return styles.badgeDanger;
    case 'info':
      return styles.badgeInfo;
    case 'accent':
      return styles.badgeBrand;
    default:
      return styles.badgeNeutral;
  }
}

function getChipToneClass(tone: PortalProgressTone): string {
  switch (tone) {
    case 'success':
      return styles.statusChipSuccess;
    case 'warning':
      return styles.statusChipWarning;
    case 'danger':
      return styles.statusChipDanger;
    case 'info':
      return styles.statusChipInfo;
    case 'accent':
      return styles.statusChipBrand;
    default:
      return styles.statusChipNeutral;
  }
}

// 4-step visual progress stepper (แจ้งปัญหา -> รับงาน/แก้ไข หรือ ติดปัญหา -> รอตรวจสอบ -> ปิดงานแล้ว)
function ProgressStepper({ progress }: { progress: PortalTicketProgress }) {
  const steps = [
    { no: 1, label: 'แจ้งปัญหา' },
    { no: 2, label: progress.step2Label },
    { no: 3, label: 'รอตรวจสอบ' },
    { no: 4, label: 'ปิดงานแล้ว' },
  ];
  const toneClass =
    progress.tone === 'warning'
      ? styles.stepperWarning
      : progress.tone === 'info'
        ? styles.stepperInfo
        : progress.tone === 'success'
          ? styles.stepperSuccess
          : progress.tone === 'neutral'
            ? styles.stepperNeutral
            : undefined;

  return (
    <ol
      className={clsx(styles.stepper, toneClass)}
      aria-label={`ความคืบหน้า: ${progress.badgeLabel}`}
    >
      {steps.map((step) => {
        const isAllDone = progress.stepIndex === 4 && !progress.isCanceled;
        const done = isAllDone || step.no < progress.stepIndex;
        const isCurrent = !isAllDone && step.no === progress.stepIndex;
        return (
          <li
            key={step.no}
            className={clsx(styles.step, done && styles.stepDone, isCurrent && styles.stepCurrent)}
            aria-current={isCurrent ? 'step' : undefined}
          >
            <span className={styles.stepDot} aria-hidden="true">
              {done ? (
                <Check size={13} strokeWidth={3} />
              ) : isCurrent && progress.isPending ? (
                <AlertTriangle size={12} strokeWidth={2.6} />
              ) : isCurrent && progress.isEscalated ? (
                <ArrowUpRight size={13} strokeWidth={2.6} />
              ) : null}
            </span>
            <span>{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

// 1. Memoized Survey Modal to prevent full page re-renders during star hover/typing
interface PortalSurveyModalProps {
  showSurvey: boolean;
  pendingSurveyTicket: any;
  surveyValue: number;
  surveyHover: number;
  surveyComment: string;
  submittingSurvey: boolean;
  setSurveyValue: (val: number) => void;
  setSurveyHover: (val: number) => void;
  setSurveyComment: (val: string) => void;
  setShowSurvey: (val: boolean) => void;
  onSubmit: () => void;
}

const PortalSurveyModal = React.memo(function PortalSurveyModal({
  showSurvey,
  pendingSurveyTicket,
  surveyValue,
  surveyHover,
  surveyComment,
  submittingSurvey,
  setSurveyValue,
  setSurveyHover,
  setSurveyComment,
  setShowSurvey,
  onSubmit,
}: PortalSurveyModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const isVisible = showSurvey && Boolean(pendingSurveyTicket);

  useEffect(() => {
    if (!isVisible) return;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowSurvey(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isVisible, setShowSurvey]);

  if (!isVisible) return null;

  const activeValue = surveyHover || surveyValue;

  return (
    <div className={styles.overlay}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="portal-survey-title"
        tabIndex={-1}
      >
        <div className={styles.dialogHead}>
          <span className={styles.dialogIcon} aria-hidden="true">
            <Clock size={24} />
          </span>
          <h3 id="portal-survey-title" className={styles.dialogTitle}>
            ประเมินความพึงพอใจ
          </h3>
          <p className={styles.dialogText}>
            งานหมายเลข <span className={styles.tabular}>#{pendingSurveyTicket.ticket_no}</span> ได้รับการแก้ไขแล้ว
            ช่วยให้คะแนนเราหน่อยนะครับ
          </p>
        </div>

        <div role="radiogroup" aria-label="ให้คะแนนความพึงพอใจ 1 ถึง 5 ดาว" className={styles.stars}>
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={surveyValue === star}
              aria-label={`${star} ดาว - ${RATING_LABELS[star]}`}
              className={clsx(styles.star, activeValue >= star && styles.starOn)}
              onClick={() => setSurveyValue(star)}
              onMouseEnter={() => setSurveyHover(star)}
              onMouseLeave={() => setSurveyHover(0)}
            >
              <Star size={36} strokeWidth={2} aria-hidden="true" />
            </button>
          ))}
        </div>

        <div className={styles.ratingLabel} aria-live="polite">
          {RATING_LABELS[surveyValue] || ''}
        </div>

        <div className={styles.field}>
          <label htmlFor="portal-survey-comment" className={styles.label}>
            ข้อเสนอแนะเพิ่มเติม (ถ้ามี)
          </label>
          <textarea
            id="portal-survey-comment"
            placeholder="บอกเราได้ครับว่าชอบส่วนไหน หรืออยากให้ปรับปรุงอะไร"
            value={surveyComment}
            onChange={(event) => setSurveyComment(event.target.value)}
            className={styles.textarea}
          />
        </div>

        <div className={styles.dialogActions}>
          <button type="button" onClick={() => setShowSurvey(false)} className={clsx(styles.btn, styles.btnSecondary)}>
            ข้ามก่อน
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={submittingSurvey || surveyValue === 0}
            className={clsx(styles.btn, styles.btnPrimary)}
          >
            {submittingSurvey ? 'กำลังส่ง...' : 'ส่งผลประเมิน'}
          </button>
        </div>
      </div>
    </div>
  );
});

// 2. Memoized Ticket Card to prevent excessive rendering when main page states change
interface PortalTicketCardProps {
  ticket: any;
  isPast?: boolean;
  projectQuery?: string;
  currentCustomerId?: string | null;
  showReporter?: boolean;
}

const PortalTicketCard = React.memo(function PortalTicketCard({
  ticket,
  isPast = false,
  projectQuery = '',
  currentCustomerId = null,
  showReporter = false,
}: PortalTicketCardProps) {
  const href = `/portal/tickets/${ticket.id}${projectQuery}`;
  const isOwnTicket = !currentCustomerId || ticket.customer_id === currentCustomerId;
  const reporterName =
    ticket.reporter?.full_name ||
    ticket.reporter?.display_name ||
    (isOwnTicket ? 'คุณแจ้งเอง' : null);

  if (isPast) {
    const isCanceled = String(ticket.status || '').toLowerCase() === 'canceled';
    return (
      <Link href={href} className={clsx(styles.ticketLink, styles.ticketLinkPast)}>
        <div className={styles.ticketTop}>
          <div className={styles.ticketMain}>
            <p className={styles.ticketNo}>#{ticket.ticket_no}</p>
            {showReporter && reporterName && (
              <p className={styles.reporterTag}>
                {isOwnTicket ? 'แจ้งโดย: คุณ' : `แจ้งโดย: ${reporterName}`}
              </p>
            )}
            <div className={styles.ticketMeta}>
              <span className={clsx(styles.badge, isCanceled ? styles.badgeNeutral : styles.badgeSuccess)}>
                {isCanceled ? 'ยกเลิก' : 'สำเร็จ'}
              </span>
              <span>
                {new Date(ticket.resolved_at || ticket.created_at).toLocaleDateString('th-TH', {
                  day: 'numeric',
                  month: 'short',
                  year: '2-digit',
                })}
              </span>
            </div>
          </div>
          <ChevronRight size={18} className={styles.chevron} aria-hidden="true" />
        </div>
      </Link>
    );
  }

  const progress = getPortalTicketProgress(ticket);

  return (
    <Link href={href} className={styles.ticketLink}>
      <div className={styles.ticketTop}>
        <div className={styles.ticketMain}>
          <p className={styles.ticketNo}>#{ticket.ticket_no}</p>
          <p className={styles.ticketSubject}>{ticket.subject || 'แจ้งปัญหาทั่วไป'}</p>
          {showReporter && reporterName && (
            <p className={styles.reporterTag}>
              {isOwnTicket ? 'แจ้งโดย: คุณ' : `แจ้งโดย: ${reporterName}`}
            </p>
          )}
        </div>
        <span className={clsx(styles.badge, getBadgeToneClass(progress.tone))}>
          {progress.badgeLabel}
        </span>
      </div>
      <ProgressStepper progress={progress} />
      <div className={styles.ticketStatusStrip} aria-label="สรุปสถานะใบงาน">
        <span
          className={clsx(
            styles.statusChip,
            progress.claimed.done ? styles.statusChipSuccess : styles.statusChipNeutral
          )}
        >
          {progress.claimed.done ? (
            <CheckCircle2 size={12} aria-hidden="true" />
          ) : (
            <Clock size={12} aria-hidden="true" />
          )}
          {progress.claimed.done ? 'รับงานแล้ว' : 'ยังไม่รับงาน'}
        </span>
        <span className={clsx(styles.statusChip, getChipToneClass(progress.issueState.tone))}>
          {progress.isPending ? (
            <AlertTriangle size={12} aria-hidden="true" />
          ) : progress.isEscalated ? (
            <ArrowUpRight size={12} aria-hidden="true" />
          ) : null}
          {progress.issueState.label}
        </span>
        <span className={clsx(styles.statusChip, getChipToneClass(progress.closureState.tone))}>
          {progress.isPending ? <XCircle size={12} aria-hidden="true" /> : null}
          {progress.closureState.label}
        </span>
      </div>
    </Link>
  );
});

export default function PortalPage() {
  const {
    profile,
    idToken,
    isReady,
    error: liffError,
    projectConfig,
    projectOrganizations,
    customerData: sharedCustomerData,
    setCustomerData: setSharedCustomerData,
    login,
    setMockLogin,
  } = useLiff();
  const projectQuery =
    projectConfig && !projectConfig.is_default && projectConfig.slug
      ? `?project=${encodeURIComponent(projectConfig.slug)}`
      : '';
  const realProjectId =
    projectConfig?.id && projectConfig.id !== 'default-env-fallback' ? projectConfig.id : null;
  const [activeTickets, setActiveTickets] = useState<any[]>([]);
  const [pastTickets, setPastTickets] = useState<any[]>([]);
  const [ticketScope, setTicketScope] = useState<'mine' | 'organization'>('mine');
  const [orgActiveCount, setOrgActiveCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [customerData, setCustomerData] = useState<any>(sharedCustomerData || null);
  const [fetching, setFetching] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [needsRegistration, setNeedsRegistration] = useState(false);

  const ticketScopeRef = useRef<'mine' | 'organization'>(ticketScope);
  useEffect(() => {
    ticketScopeRef.current = ticketScope;
  }, [ticketScope]);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [totalHistory, setTotalHistory] = useState(0);
  const [showSurvey, setShowSurvey] = useState(false);
  const [pendingSurveyTicket, setPendingSurveyTicket] = useState<any | null>(null);
  const [surveyValue, setSurveyValue] = useState(0);
  const [surveyHover, setSurveyHover] = useState(0);
  const [surveyComment, setSurveyComment] = useState('');
  const [submittingSurvey, setSubmittingSurvey] = useState(false);

  // FIX #3: Use ref for historyPage so fetchTickets doesn't recreate on page change
  const historyPageRef = useRef(historyPage);
  useEffect(() => { historyPageRef.current = historyPage; }, [historyPage]);

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const debouncedSearchQueryRef = useRef(debouncedSearchQuery);
  useEffect(() => { debouncedSearchQueryRef.current = debouncedSearchQuery; }, [debouncedSearchQuery]);

  // FIX #1: Cache customerId & customer record in refs -> avoid re-querying customers table on every fetch
  const customerIdRef = useRef<string | null>(sharedCustomerData?.id || null);
  const customerDataRef = useRef<any>(sharedCustomerData || null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hydratedCacheKeyRef = useRef<string | null>(null);
  const dismissedSurveyIdsRef = useRef<Set<string>>(new Set());
  const submittedSurveyIdsRef = useRef<Set<string>>(new Set());

  // Hydrate dismissed / submitted survey IDs from browser storage so skipped or rated tickets never re-pop
  useEffect(() => {
    try {
      const dismissedRaw = sessionStorage.getItem('neo_portal_dismissed_surveys');
      if (dismissedRaw) {
        const parsed = JSON.parse(dismissedRaw);
        if (Array.isArray(parsed)) {
          parsed.forEach((id) => dismissedSurveyIdsRef.current.add(String(id)));
        }
      }
      const submittedRaw = localStorage.getItem('neo_portal_submitted_surveys');
      if (submittedRaw) {
        const parsed = JSON.parse(submittedRaw);
        if (Array.isArray(parsed)) {
          parsed.forEach((id) => submittedSurveyIdsRef.current.add(String(id)));
        }
      }
    } catch {
      // Ignore storage errors in restricted webviews
    }
  }, []);

  const markSurveyDismissed = useCallback((ticketId: string) => {
    if (!ticketId) return;
    dismissedSurveyIdsRef.current.add(ticketId);
    try {
      sessionStorage.setItem(
        'neo_portal_dismissed_surveys',
        JSON.stringify(Array.from(dismissedSurveyIdsRef.current).slice(-50))
      );
    } catch {
      // ignore
    }
  }, []);

  const markSurveySubmitted = useCallback((ticketId: string) => {
    if (!ticketId) return;
    submittedSurveyIdsRef.current.add(ticketId);
    dismissedSurveyIdsRef.current.add(ticketId);
    try {
      localStorage.setItem(
        'neo_portal_submitted_surveys',
        JSON.stringify(Array.from(submittedSurveyIdsRef.current).slice(-100))
      );
    } catch {
      // ignore
    }
  }, []);

  const applyPendingSurveyCandidate = useCallback((candidate: any | null) => {
    const candidateId = candidate?.id ? String(candidate.id) : null;
    if (
      !candidateId ||
      dismissedSurveyIdsRef.current.has(candidateId) ||
      submittedSurveyIdsRef.current.has(candidateId)
    ) {
      setPendingSurveyTicket(null);
      setShowSurvey(false);
      return;
    }
    setPendingSurveyTicket(candidate);
    setShowSurvey(true);
  }, []);

  // FIX #1: fetchTickets uses parallel non-blocking API route + sessionStorage SWR cache
  // FIX #3: reads historyPageRef.current and debouncedSearchQueryRef.current instead of states to keep callback stable
  const fetchTickets = useCallback(async (silent = false) => {
    if (!profile?.userId) return;
    if (inFlightRef.current && silent) return;

    if (!silent && abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    inFlightRef.current = true;

    if (!silent) setFetching(true);

    try {
      const page = historyPageRef.current;
      const query = debouncedSearchQueryRef.current;
      const scope = ticketScopeRef.current;

      const res = await fetch('/api/portal/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineUserId: profile.userId,
          idToken,
          projectId: realProjectId,
          projectSlug: projectConfig?.slug || null,
          page,
          pageSize: ITEMS_PER_PAGE,
          searchQuery: query,
          scope,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Portal bootstrap HTTP ${res.status}`);
      }

      const bootstrap = (await res.json()) as {
        customer: any;
        activeTickets: any[];
        pastTickets: any[];
        totalHistory: number;
        orgActiveCount?: number;
        pendingSurveyTicket: any | null;
      };

      const customer = bootstrap.customer as any;
      if (customer?.id) {
        customerIdRef.current = customer.id;
        customerDataRef.current = customer;
        setCustomerData(customer);
        setSharedCustomerData(customer);
      }

      if (!customer?.id || !customer?.organization_id) {
        setNeedsRegistration(true);
        setHasLoadedOnce(true);
        return;
      }

      setNeedsRegistration(false);
      setActiveTickets(bootstrap.activeTickets);
      setPastTickets(bootstrap.pastTickets);
      setTotalHistory(bootstrap.totalHistory);
      if (typeof bootstrap.orgActiveCount === 'number') {
        setOrgActiveCount(bootstrap.orgActiveCount);
      }
      setHasLoadedOnce(true);

      if (page === 1 && !query && scope === 'mine') {
        const cacheKey = `${profile.userId}:${realProjectId || 'default'}`;
        writePortalHomeCache(cacheKey, {
          customer,
          activeTickets: bootstrap.activeTickets,
          pastTickets: bootstrap.pastTickets,
          totalHistory: bootstrap.totalHistory,
        });
      }

      applyPendingSurveyCandidate(bootstrap.pendingSurveyTicket || null);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Portal Fetch Error:', err);
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      inFlightRef.current = false;
      setFetching(false);
    }
  }, [
    profile?.userId,
    idToken,
    realProjectId,
    projectConfig?.slug,
    applyPendingSurveyCandidate,
    setSharedCustomerData,
  ]);
  // NOTE: historyPage/debouncedSearchQuery/ticketScope intentionally excluded — read via refs to keep callback stable

  // Trigger re-fetch when historyPage, debouncedSearchQuery, or ticketScope changes
  useEffect(() => {
    if (profile?.userId && customerIdRef.current) {
      void fetchTickets(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyPage, debouncedSearchQuery, ticketScope]);

  // Initial load with instant SWR cache hydration + focus/popstate refresh (debounced)
  useEffect(() => {
    if (profile?.userId) {
      const cacheKey = `${profile.userId}:${realProjectId || 'default'}`;
      let hydratedFromCache = false;
      if (hydratedCacheKeyRef.current !== cacheKey) {
        hydratedCacheKeyRef.current = cacheKey;
        const cached = readPortalHomeCache(cacheKey);
        if (cached) {
          customerIdRef.current = cached.customer.id;
          customerDataRef.current = cached.customer;
          setCustomerData(cached.customer);
          setSharedCustomerData(cached.customer);
          setActiveTickets(cached.activeTickets);
          setPastTickets(cached.pastTickets);
          setTotalHistory(cached.totalHistory);
          setNeedsRegistration(false);
          setHasLoadedOnce(true);
          setFetching(false);
          hydratedFromCache = true;
        }
      }
      void fetchTickets(hydratedFromCache);
    }

    const scheduleRefresh = () => {
      if (!profile?.userId) return;
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
      refreshTimerRef.current = setTimeout(() => {
        void fetchTickets(true);
      }, 250);
    };

    window.addEventListener('focus', scheduleRefresh);
    window.addEventListener('popstate', scheduleRefresh);

    return () => {
      window.removeEventListener('focus', scheduleRefresh);
      window.removeEventListener('popstate', scheduleRefresh);
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
    };
  }, [fetchTickets, profile?.userId, realProjectId, setSharedCustomerData]);

  // Trigger CSAT survey directly if redirected with survey_ticket_id query parameter (via server action)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const surveyTicketId = params.get('survey_ticket_id');
    if (!surveyTicketId) return;

    // Immediately clean URL query param so refresh/focus never re-triggers it
    const cleanedUrl = new URL(window.location.href);
    cleanedUrl.searchParams.delete('survey_ticket_id');
    window.history.replaceState({}, '', cleanedUrl.toString());

    const checkDirectSurvey = async () => {
      try {
        if (submittedSurveyIdsRef.current.has(surveyTicketId)) return;
        const result = await getSurveyTicketAction(surveyTicketId);
        if (
          result.ticket &&
          !result.alreadySubmitted &&
          isSurveyEligibleStatus(result.ticket.status)
        ) {
          setPendingSurveyTicket(result.ticket);
          setShowSurvey(true);
        } else if (result.alreadySubmitted) {
          markSurveySubmitted(surveyTicketId);
        }
      } catch (err) {
        console.error('Failed to check direct survey ticket:', err);
      }
    };

    void checkDirectSurvey();
  }, [markSurveySubmitted]);

  // FIX #3: Lazy-load Supabase Realtime client so it doesn't bloat initial portal bundle
  // Phase 2 (Decision 1B): Subscribe to BOTH personal channel AND hospital-level Broadcast channel
  useEffect(() => {
    if (!customerData?.id) return;
    const customerId = customerData.id;
    const organizationId = customerData.organization_id || null;
    let active = true;
    let customerChannel: any = null;
    let orgChannel: any = null;
    let supabaseClient: any = null;

    void import('@/lib/supabase').then(({ supabase }) => {
      if (!active) return;
      supabaseClient = supabase;
      const triggerRefresh = () => {
        if (refreshTimerRef.current) {
          clearTimeout(refreshTimerRef.current);
        }
        refreshTimerRef.current = setTimeout(() => {
          void fetchTickets(true);
        }, 250);
      };
      customerChannel = supabase
        .channel(`portal-customer-live-${customerId}`)
        .on('broadcast', { event: 'ticket_status' }, triggerRefresh)
        .subscribe((status: string) => {
          console.log(`[Portal Realtime] Subscription status for customer ${customerId}:`, status);
        });

      if (organizationId) {
        orgChannel = supabase
          .channel(getPortalOrganizationChannel(organizationId))
          .on('broadcast', { event: 'ticket_status' }, triggerRefresh)
          .subscribe();
      }
    });

    return () => {
      active = false;
      if (supabaseClient && customerChannel) {
        supabaseClient.removeChannel(customerChannel);
      }
      if (supabaseClient && orgChannel) {
        supabaseClient.removeChannel(orgChannel);
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerData?.id, customerData?.organization_id]);
  // NOTE: fetchTickets/refreshPendingSurvey intentionally excluded to prevent re-subscribing

  // Fallback polling: 60s to avoid massive DB load
  useEffect(() => {
    if (!customerData?.id) return;

    let interval: ReturnType<typeof setInterval> | null = null;
    let stopped = false;

    const start = () => {
      if (interval) return;
      interval = setInterval(() => {
        if (stopped) return;
        void fetchTickets(true);
      }, 60000);
    };

    const stop = () => {
      if (!interval) return;
      clearInterval(interval);
      interval = null;
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') start();
      else stop();
    };

    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerData?.id]);

  const handleSubmitSurvey = useCallback(async () => {
    if (!pendingSurveyTicket?.id || surveyValue === 0) return;
    const submittedId = String(pendingSurveyTicket.id);
    setSubmittingSurvey(true);
    try {
      const result = await submitSurveyAction(submittedId, surveyValue, surveyComment);
      if (!result.success && !result.alreadySubmitted) {
        throw new Error(result.error || 'ไม่สามารถบันทึกการประเมินได้');
      }

      markSurveySubmitted(submittedId);
      setShowSurvey(false);
      setPendingSurveyTicket(null);
      setSurveyValue(0);
      setSurveyHover(0);
      setSurveyComment('');
      await fetchTickets(true);
    } catch (err: any) {
      alert('ไม่สามารถบันทึกการประเมินได้: ' + err.message);
    } finally {
      setSubmittingSurvey(false);
    }
  }, [pendingSurveyTicket, surveyValue, surveyComment, fetchTickets, markSurveySubmitted]);


  const accentStyle = projectConfig?.primary_color
    ? ({ '--portal-accent': projectConfig.primary_color } as React.CSSProperties)
    : undefined;
  const projectName = projectConfig?.name || 'Support Portal';
  const customerOrgName = customerData?.organizations?.name || '';
  const totalHistoryPages = Math.ceil(totalHistory / ITEMS_PER_PAGE) || 1;

  if (!isReady) {
    return (
      <div className={styles.root} style={accentStyle} role="status" aria-live="polite" aria-label="กำลังโหลดข้อมูล">
        <div className={styles.header}>
          <div className={styles.brand}>
            <span className={clsx(styles.skeleton)} style={{ width: 48, height: 48 }} />
            <div>
              <span className={styles.skeleton} style={{ width: 96, height: 12, marginBottom: 8 }} />
              <span className={styles.skeleton} style={{ width: 180, height: 22 }} />
            </div>
          </div>
        </div>
        <span className={styles.skeleton} style={{ width: '100%', height: 48, borderRadius: 10 }} />
        <div className={styles.list}>
          {[1, 2].map((i) => (
            <div key={i} className={styles.card}>
              <span className={styles.skeleton} style={{ width: 120, height: 18, marginBottom: 8 }} />
              <span className={styles.skeleton} style={{ width: '60%', height: 14, marginBottom: 16 }} />
              <span className={styles.skeleton} style={{ width: '100%', height: 24 }} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (liffError || !profile) {
    return (
      <div className={clsx(styles.root, styles.fatal)} style={accentStyle} role="alert">
        <ShieldAlert size={48} className={styles.fatalIcon} aria-hidden="true" />
        <h2>{liffError ? 'ไม่สามารถเชื่อมต่อ LINE ได้' : 'กรุณาเข้าสู่ระบบด้วย LINE'}</h2>
        <p>
          {liffError
            ? liffError
            : 'กรุณาเข้าสู่ระบบผ่านบัญชี LINE ของท่านเพื่อเริ่มต้นแจ้งปัญหาและติดตามสถานะใบงาน'}
        </p>
        {!liffError && (
          <button type="button" onClick={() => login()} className={clsx(styles.btn, styles.btnPrimary)}>
            เข้าสู่ระบบด้วย LINE
          </button>
        )}
        {canUseMockLogin && (
          <button type="button" onClick={() => setMockLogin()} className={clsx(styles.btn, styles.btnSecondary)}>
            จำลองสถานะการทำงาน (Mock Login)
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className={styles.root} style={accentStyle}>
        <PortalSurveyModal
          showSurvey={showSurvey}
          pendingSurveyTicket={pendingSurveyTicket}
          surveyValue={surveyValue}
          surveyHover={surveyHover}
          surveyComment={surveyComment}
          submittingSurvey={submittingSurvey}
          setSurveyValue={setSurveyValue}
          setSurveyHover={setSurveyHover}
          setSurveyComment={setSurveyComment}
          setShowSurvey={(show) => {
            if (!show && pendingSurveyTicket?.id) {
              markSurveyDismissed(String(pendingSurveyTicket.id));
            }
            setShowSurvey(show);
            if (!show && typeof window !== 'undefined') {
              const url = new URL(window.location.href);
              if (url.searchParams.has('survey_ticket_id')) {
                url.searchParams.delete('survey_ticket_id');
                window.history.replaceState({}, '', url.toString());
              }
            }
          }}
          onSubmit={handleSubmitSurvey}
        />

        <header className={styles.header}>
          <div className={styles.brand}>
            <div className={styles.logo}>
              {projectConfig?.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={projectConfig.logo_url} alt={`โลโก้ ${projectName}`} />
              ) : (
                <span aria-hidden="true">{projectName.charAt(0).toUpperCase()}</span>
              )}
            </div>
            <div className={styles.brandText}>
              <p className={styles.projectName}>{projectName}</p>
              <h2 className={styles.greeting}>สวัสดี, {profile?.displayName?.split(' ')[0] || 'คุณลูกค้า'}</h2>
              {customerOrgName && <p className={styles.orgLine}>{customerOrgName}</p>}
            </div>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              onClick={() => fetchTickets()}
              className={styles.iconBtn}
              aria-label="รีเฟรชข้อมูล"
            >
              <RefreshCw size={20} className={fetching ? styles.spin : undefined} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setIsEditModalOpen(true)}
              className={styles.iconBtn}
              aria-label="แก้ไขข้อมูลส่วนตัว"
            >
              <Settings size={20} aria-hidden="true" />
            </button>
          </div>
        </header>

        <section aria-label="เปิดใบงานใหม่">
          <Link href={`/portal/create${projectQuery}`} className={clsx(styles.btn, styles.btnPrimary, styles.btnBlock)}>
            <MessageSquare size={20} aria-hidden="true" />
            แจ้งปัญหา / เปิดใบงานใหม่
          </Link>
        </section>

        {customerData?.organization_id && (
          <div className={styles.scopeTabs} role="tablist" aria-label="ขอบเขตการแสดงใบงาน">
            <button
              type="button"
              role="tab"
              aria-selected={ticketScope === 'mine'}
              className={clsx(styles.scopeTab, ticketScope === 'mine' && styles.scopeTabActive)}
              onClick={() => {
                if (ticketScope !== 'mine') {
                  setTicketScope('mine');
                  setHistoryPage(1);
                }
              }}
            >
              เคสของฉัน
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={ticketScope === 'organization'}
              className={clsx(styles.scopeTab, ticketScope === 'organization' && styles.scopeTabActive)}
              onClick={() => {
                if (ticketScope !== 'organization') {
                  setTicketScope('organization');
                  setHistoryPage(1);
                }
              }}
            >
              <span>ทั้ง{projectConfig?.organization_label || 'โรงพยาบาล'}</span>
              {orgActiveCount > 0 && <span className={styles.scopeBadge}>{orgActiveCount}</span>}
            </button>
          </div>
        )}

        <section className={styles.section} aria-labelledby="portal-active-heading">
          <div className={styles.sectionHead}>
            <h3 id="portal-active-heading" className={styles.sectionTitle}>
              {ticketScope === 'organization'
                ? `ใบงานที่กำลังดำเนินการ (${customerOrgName || projectConfig?.organization_label || 'โรงพยาบาล'})`
                : 'ใบงานที่กำลังดำเนินการ'}
            </h3>
            {activeTickets.length > 0 && <span className={styles.countPill}>{activeTickets.length}</span>}
          </div>

          {fetching && !hasLoadedOnce ? (
            <div className={styles.list} role="status" aria-label="กำลังโหลดใบงาน">
              {[1, 2].map((i) => (
                <div key={i} className={styles.card}>
                  <span className={styles.skeleton} style={{ width: 120, height: 18, marginBottom: 8 }} />
                  <span className={styles.skeleton} style={{ width: '65%', height: 14, marginBottom: 14 }} />
                  <span className={styles.skeleton} style={{ width: '100%', height: 22 }} />
                </div>
              ))}
            </div>
          ) : activeTickets.length === 0 ? (
            <p className={styles.empty}>
              {ticketScope === 'organization'
                ? 'ขณะนี้ยังไม่มีใบงานค้างของโรงพยาบาล'
                : 'ขณะนี้คุณไม่มีใบงานที่ค้างอยู่'}
            </p>
          ) : (
            <ul className={styles.list}>
              {activeTickets.map((ticket) => (
                <li key={ticket.id}>
                  <PortalTicketCard
                    ticket={ticket}
                    projectQuery={projectQuery}
                    currentCustomerId={customerData?.id || null}
                    showReporter={ticketScope === 'organization'}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* History */}
        <section className={styles.section} aria-labelledby="portal-history-heading">
          <div className={styles.sectionHead}>
            <h3 id="portal-history-heading" className={styles.sectionTitle}>
              {ticketScope === 'organization' ? 'ประวัติการแจ้งงานทั้งโรงพยาบาล' : 'ประวัติการแจ้งงาน'}
            </h3>
          </div>

          <div className={styles.searchField}>
            <label htmlFor="portal-history-search" className={styles.srOnly}>
              ค้นหาประวัติตามเลขใบงานหรือหัวข้อเรื่อง
            </label>
            <Search size={18} className={styles.searchIcon} aria-hidden="true" />
            <input
              id="portal-history-search"
              type="search"
              placeholder="ค้นหาตามเลขใบงาน หรือ หัวข้อเรื่อง"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setHistoryPage(1);
              }}
              className={styles.searchInput}
            />
          </div>

          {fetching && !hasLoadedOnce ? (
            <div className={styles.list} role="status" aria-label="กำลังโหลดประวัติการแจ้งงาน">
              {[1, 2].map((i) => (
                <div key={i} className={styles.card}>
                  <span className={styles.skeleton} style={{ width: 140, height: 16, marginBottom: 8 }} />
                  <span className={styles.skeleton} style={{ width: '45%', height: 14 }} />
                </div>
              ))}
            </div>
          ) : pastTickets.length === 0 ? (
            <p className={styles.empty}>
              {searchQuery.trim() ? 'ไม่พบประวัติการแจ้งงานที่ตรงกับการค้นหา' : 'ยังไม่มีประวัติการแจ้งงาน'}
            </p>
          ) : (
            <>
              <ul className={styles.list}>
                {pastTickets.map((ticket) => (
                  <li key={ticket.id}>
                    <PortalTicketCard
                      ticket={ticket}
                      isPast
                      projectQuery={projectQuery}
                      currentCustomerId={customerData?.id || null}
                      showReporter={ticketScope === 'organization'}
                    />
                  </li>
                ))}
              </ul>
              <nav className={styles.pagination} aria-label="เลื่อนหน้าประวัติการแจ้งงาน">
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={historyPage === 1}
                  onClick={() => setHistoryPage(1)}
                  aria-label="หน้าแรก"
                >
                  <ChevronsLeft size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={historyPage === 1}
                  onClick={() => setHistoryPage((prev) => prev - 1)}
                  aria-label="หน้าก่อนหน้า"
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                  ก่อนหน้า
                </button>

                <span className={styles.pageInfo} aria-live="polite">
                  หน้า {historyPage} / {totalHistoryPages}
                </span>

                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={historyPage * ITEMS_PER_PAGE >= totalHistory}
                  onClick={() => setHistoryPage((prev) => prev + 1)}
                  aria-label="หน้าถัดไป"
                >
                  ถัดไป
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={styles.pageBtn}
                  disabled={historyPage * ITEMS_PER_PAGE >= totalHistory}
                  onClick={() => setHistoryPage(Math.ceil(totalHistory / ITEMS_PER_PAGE))}
                  aria-label="หน้าสุดท้าย"
                >
                  <ChevronsRight size={18} aria-hidden="true" />
                </button>
              </nav>
            </>
          )}
        </section>
      </div>

      {/* MODALS - Moved outside container to avoid transform-fixed ghosting */}
      <React.Suspense fallback={null}>
        <ProfileRegistrationModal
          isOpen={needsRegistration || isEditModalOpen}
          profile={profile}
          idToken={idToken}
          projectConfig={projectConfig}
          projectOrganizations={projectOrganizations}
          existingCustomer={customerData}
          onComplete={() => {
            setNeedsRegistration(false);
            setIsEditModalOpen(false);
            customerIdRef.current = null; // reset cache so customer data re-fetched
            customerDataRef.current = null;
            fetchTickets();
          }}
          onClose={() => setIsEditModalOpen(false)}
        />
      </React.Suspense>
    </>
  );
}
