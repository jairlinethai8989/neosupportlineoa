'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @next/next/no-img-element */
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowDown,
  ArrowUpRight,
  Clock,
  MessageCircle,
  Loader2,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileText,
  SendHorizontal,
  Paperclip,
  ShieldCheck,
  Star,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useLiff } from '@/hooks/useLiff';
import {
  sendPortalMessageAction,
  submitSurveyAction,
} from '@/app/actions/portalActions';
import { compressImage } from '@/lib/utils/imageCompression';
import {
  getPortalTicketProgress,
  type PortalProgressTone,
  type PortalTicketProgress,
} from '@/lib/portal/ticketProgress';
import styles from './ticket.module.css';

const TICKET_CACHE_PREFIX = 'neo_portal_ticket_cache_v1:';
const TICKET_CACHE_TTL_MS = 5 * 60 * 1000;

interface TicketCachePayload {
  ticket: any;
  conversationId: string | null;
  messages: any[];
  logs: any[];
  survey: { responded: boolean; value: number; hasSurveyRecord: boolean };
  cachedAt: number;
}

function readTicketCache(ticketId: string): TicketCachePayload | null {
  if (typeof window === 'undefined' || !ticketId) return null;
  try {
    const raw = sessionStorage.getItem(`${TICKET_CACHE_PREFIX}${ticketId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TicketCachePayload;
    if (!parsed?.ticket || typeof parsed.cachedAt !== 'number') return null;
    if (Date.now() - parsed.cachedAt > TICKET_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeTicketCache(ticketId: string, payload: Omit<TicketCachePayload, 'cachedAt'>) {
  if (typeof window === 'undefined' || !ticketId || !payload.ticket) return;
  try {
    sessionStorage.setItem(
      `${TICKET_CACHE_PREFIX}${ticketId}`,
      JSON.stringify({ ...payload, cachedAt: Date.now() })
    );
  } catch {
    // ignore storage errors
  }
}

const ChatAttachmentModal = React.lazy(() => import('@/components/chat/ChatAttachmentModal'));
const ImageEditorModal = React.lazy(() => import('@/components/modals/ImageEditorModal'));
const ImageViewerModal = React.lazy(() => import('@/components/modals/ImageViewerModal'));

const DEFAULT_ACCENT = '#1D4ED8';
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function getToneClass(tone: PortalProgressTone): string {
  switch (tone) {
    case 'success':
      return styles.toneSuccess;
    case 'warning':
      return styles.toneWarning;
    case 'danger':
      return styles.toneDanger;
    case 'info':
      return styles.toneInfo;
    case 'neutral':
      return styles.toneNeutral;
    default:
      return styles.toneAccent;
  }
}

function getPillClass(tone: PortalProgressTone): string {
  switch (tone) {
    case 'success':
      return styles.statusPillSuccess;
    case 'warning':
      return styles.statusPillWarning;
    case 'danger':
      return styles.statusPillDanger;
    case 'info':
      return styles.statusPillInfo;
    case 'neutral':
      return styles.statusPillNeutral;
    default:
      return styles.statusPillAccent;
  }
}

// 1. Memoized Message Bubble to prevent massive DOM re-renders during chat scrolling
interface MessageBubbleProps {
  msg: any;
  onImageClick: (url: string) => void;
}

const MessageBubble = React.memo(function MessageBubble({ msg, onImageClick }: MessageBubbleProps) {
  const isCustomer = msg.sender_type === 'customer';
  const mediaUrl = typeof msg.media_path === 'string' && msg.media_path ? msg.media_path : msg.content;
  const hasHttpMedia = typeof mediaUrl === 'string' && mediaUrl.startsWith('http');
  const isImg = hasHttpMedia && (msg.message_type === 'image' || Boolean(mediaUrl.match(/\.(jpeg|jpg|gif|png|webp)$/i)));
  const isDoc = hasHttpMedia && (msg.message_type === 'file' || msg.message_type === 'video' || msg.message_type === 'audio' || msg.message_type !== 'text');

  return (
    <div className={`${styles.bubbleRow} ${isCustomer ? styles.bubbleRowOut : styles.bubbleRowIn}`}>
      <div className={`${styles.bubble} ${isCustomer ? styles.bubbleOut : styles.bubbleIn}`}>
        {isImg ? (
          <button
            type="button"
            className={styles.imageButton}
            onClick={() => onImageClick(mediaUrl)}
            aria-label="เปิดดูรูปภาพที่แนบขนาดใหญ่"
            title="คลิกเพื่อทำการขยายภาพ"
          >
            <img
              src={mediaUrl}
              className={styles.imageThumb}
              alt={isCustomer ? 'รูปภาพที่คุณส่ง' : 'รูปภาพจากเจ้าหน้าที่'}
              loading="lazy"
            />
          </button>
        ) : isDoc ? (
          <a href={mediaUrl} target="_blank" rel="noreferrer" className={styles.fileLink}>
            <Paperclip size={16} aria-hidden="true" />
            <span>ดูไฟล์แนบ</span>
          </a>
        ) : (
          <p className={styles.bubbleText}>{msg.content}</p>
        )}
        <time className={styles.bubbleTime} dateTime={msg.created_at}>
          {new Date(msg.created_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false })}
        </time>
      </div>
    </div>
  );
});

// 2. Memoized Redesigned Customer Progress Card (Clear 3-answer checklist + 4-step stepper)
interface TicketProgressCardProps {
  progress: PortalTicketProgress;
  resolutionSummary?: string | null;
}

const FILL_CLASSES = [
  styles.stepperFill0,
  styles.stepperFill1,
  styles.stepperFill2,
  styles.stepperFill3
];

const TicketProgressCard = React.memo(function TicketProgressCard({
  progress,
  resolutionSummary,
}: TicketProgressCardProps) {
  const toneClass = getToneClass(progress.tone);
  const fillIdx = Math.max(0, Math.min(3, progress.stepIndex - 1));
  const steps = [
    { level: 1, label: 'แจ้งปัญหา' },
    { level: 2, label: progress.step2Label },
    { level: 3, label: 'รอตรวจสอบ' },
    { level: 4, label: 'ปิดงานแล้ว' },
  ];

  const BannerIcon = progress.isPending
    ? AlertTriangle
    : progress.isEscalated
      ? ArrowUpRight
      : progress.isFixCompleted
        ? ShieldCheck
        : progress.isResolved || progress.isClosed
          ? CheckCircle2
          : progress.claimed.done
            ? UserCheck
            : Clock;

  return (
    <section className={`${styles.card} ${styles.progressCard}`} aria-label="ความคืบหน้าใบงาน">
      {/* Status Hero Banner */}
      <div className={`${styles.progressBanner} ${toneClass}`}>
        <span className={styles.progressBannerIcon} aria-hidden="true">
          <BannerIcon size={20} />
        </span>
        <div className={styles.progressBannerBody}>
          <p className={styles.progressHeadline}>{progress.headline}</p>
          <p className={styles.progressDetail}>{progress.detail}</p>
        </div>
      </div>

      {/* 3 Explicit Quick-Answer Indicators: รับงานหรือยัง / ติดปัญหาไหม / ปิดงานได้ไหม */}
      <dl className={styles.quickChecks}>
        <div className={`${styles.quickCheckItem} ${progress.claimed.done ? styles.qcSuccess : styles.qcNeutral}`}>
          <dt className={styles.quickCheckLabel}>การรับงาน</dt>
          <dd className={styles.quickCheckValue}>
            {progress.claimed.done ? (
              <CheckCircle2 size={14} aria-hidden="true" />
            ) : (
              <Clock size={14} aria-hidden="true" />
            )}
            <span>{progress.claimed.label}</span>
          </dd>
        </div>

        <div className={`${styles.quickCheckItem} ${getToneClass(progress.issueState.tone)}`}>
          <dt className={styles.quickCheckLabel}>สถานะปัญหา</dt>
          <dd className={styles.quickCheckValue}>
            {progress.isPending ? (
              <AlertTriangle size={14} aria-hidden="true" />
            ) : progress.isEscalated ? (
              <ArrowUpRight size={14} aria-hidden="true" />
            ) : progress.issueState.tone === 'success' ? (
              <CheckCircle2 size={14} aria-hidden="true" />
            ) : (
              <Clock size={14} aria-hidden="true" />
            )}
            <span>{progress.issueState.label}</span>
          </dd>
        </div>

        <div className={`${styles.quickCheckItem} ${getToneClass(progress.closureState.tone)}`}>
          <dt className={styles.quickCheckLabel}>การปิดงาน</dt>
          <dd className={styles.quickCheckValue}>
            {progress.closureState.isClosed ? (
              <CheckCircle2 size={14} aria-hidden="true" />
            ) : progress.isPending ? (
              <XCircle size={14} aria-hidden="true" />
            ) : progress.closureState.canCloseSoon ? (
              <ShieldCheck size={14} aria-hidden="true" />
            ) : (
              <Clock size={14} aria-hidden="true" />
            )}
            <span>{progress.closureState.label}</span>
          </dd>
        </div>
      </dl>

      {/* 4-Step Visual Progress Bar */}
      <div className={`${styles.stepperTrack} ${toneClass}`}>
        <div className={styles.stepperTrackBg} aria-hidden="true" />
        <div className={`${styles.stepperTrackFill} ${FILL_CLASSES[fillIdx]}`} aria-hidden="true" />
        <ol className={styles.stepper} aria-label={`ความคืบหน้า: ${progress.badgeLabel}`}>
          {steps.map((step) => {
            const isAllDone = progress.stepIndex === 4 && !progress.isCanceled;
            const isCompleted = isAllDone || step.level < progress.stepIndex;
            const isActive = !isAllDone && step.level === progress.stepIndex;
            const stateClass = isCompleted ? styles.stepDone : isActive ? styles.stepActive : '';

            return (
              <li
                key={step.level}
                className={`${styles.step} ${stateClass}`}
                aria-current={isActive ? 'step' : undefined}
              >
                <span className={styles.stepNode} aria-hidden="true">
                  {isCompleted ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : isActive && progress.isPending ? (
                    <AlertTriangle size={14} />
                  ) : isActive && progress.isEscalated ? (
                    <ArrowUpRight size={14} />
                  ) : (
                    step.level
                  )}
                </span>
                <span className={styles.stepLabel}>{step.label}</span>
              </li>
            );
          })}
        </ol>
      </div>

      {resolutionSummary && (progress.isFixCompleted || progress.isResolved || progress.isClosed) && (
        <div className={styles.resolutionBox}>
          <p className={styles.resolutionBoxTitle}>สรุปการแก้ไขจากเจ้าหน้าที่</p>
          <p className={styles.resolutionBoxText}>{resolutionSummary}</p>
        </div>
      )}
    </section>
  );
});

export default function TicketDetailPage() {
  const { id } = useParams();
  const ticketId = Array.isArray(id) ? id[0] : id;
  const router = useRouter();
  const { isReady, profile, projectConfig, getIdToken, error: liffError, setMockLogin } = useLiff();
  const projectSlugParam =
    projectConfig && !projectConfig.is_default && projectConfig.slug
      ? `project=${encodeURIComponent(projectConfig.slug)}`
      : '';
  const portalHomeUrl = projectSlugParam ? `/portal?${projectSlugParam}` : '/portal';

  const isSurveyHandled = (tid: string) => {
    try {
      const dismissed = JSON.parse(sessionStorage.getItem('neo_portal_dismissed_surveys') || '[]');
      if (Array.isArray(dismissed) && dismissed.includes(tid)) return true;
      const submitted = JSON.parse(localStorage.getItem('neo_portal_submitted_surveys') || '[]');
      if (Array.isArray(submitted) && submitted.includes(tid)) return true;
    } catch {
      // ignore storage restrictions
    }
    return false;
  };

  const persistSurveyFlag = (tid: string, kind: 'dismissed' | 'submitted') => {
    try {
      const storage = kind === 'submitted' ? localStorage : sessionStorage;
      const key =
        kind === 'submitted' ? 'neo_portal_submitted_surveys' : 'neo_portal_dismissed_surveys';
      const current = JSON.parse(storage.getItem(key) || '[]');
      const next = Array.from(new Set([...(Array.isArray(current) ? current : []), tid])).slice(-80);
      storage.setItem(key, JSON.stringify(next));
    } catch {
      // ignore storage restrictions
    }
  };

  const accentColor =
    projectConfig?.primary_color && HEX_COLOR_PATTERN.test(projectConfig.primary_color.trim())
      ? projectConfig.primary_color.trim()
      : DEFAULT_ACCENT;
  const rootStyle = { '--portal-accent': accentColor } as React.CSSProperties;

  const [ticket, setTicket] = useState<any | null>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [messages, setMessages] = useState<any[]>([]);
  const [newMessage, setNewMessage] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [isAttachModalOpen, setIsAttachModalOpen] = useState<boolean>(false);
  const [isEditorOpen, setIsEditorOpen] = useState<boolean>(false);
  const [isViewerOpen, setIsViewerOpen] = useState<boolean>(false);
  const [editingImage, setEditingImage] = useState<string>('');
  const [viewingImage, setViewingImage] = useState<string>('');
  const [, setConversationId] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [showSurvey, setShowSurvey] = useState<boolean>(false);
  const [hasResponded, setHasResponded] = useState<boolean>(false);
  const [surveyScore, setSurveyScore] = useState<number>(0);
  const [surveyValue, setSurveyValue] = useState<number>(0);
  const [surveyHover, setSurveyHover] = useState<number>(0);
  const [surveyComment, setSurveyComment] = useState<string>('');
  const [submittingSurvey, setSubmittingSurvey] = useState<boolean>(false);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const hasRespondedRef = useRef(false);
  const ticketStatusRef = useRef<string | null>(null);
  const lastShowJumpRef = useRef(false);

  const scrollToLatest = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' });
  };

  // Throttled scroll listener to avoid layout recalculation on every pixel scroll
  const handleMessagesScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const target = event.currentTarget;
    const distanceFromBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    const shouldShow = distanceFromBottom > 120;
    if (shouldShow !== lastShowJumpRef.current) {
      lastShowJumpRef.current = shouldShow;
      setShowJumpToLatest(shouldShow);
    }
  };

  useEffect(() => {
    hasRespondedRef.current = hasResponded;
  }, [hasResponded]);

  useEffect(() => {
    ticketStatusRef.current = ticket?.status || null;
  }, [ticket?.status]);

  // 1. Fetch initial ticket data via parallel API route + instant sessionStorage SWR hydration
  useEffect(() => {
    if (!ticketId || !isReady) return;

    const controller = new AbortController();
    let cancelled = false;

    const cached = readTicketCache(ticketId);
    if (cached) {
      setTicket(cached.ticket);
      if (cached.conversationId) {
        setConversationId(cached.conversationId);
        conversationIdRef.current = cached.conversationId;
      }
      setMessages(cached.messages);
      setLogs(cached.logs);
      if (cached.survey?.responded) {
        setHasResponded(true);
        if (cached.survey.value) setSurveyScore(cached.survey.value);
      }
      setLoading(false);
    }

    async function fetchTicketData() {
      if (!ticketId) return;
      if (!cached) setLoading(true);
      try {
        const res = await fetch(`/api/portal/tickets/${encodeURIComponent(ticketId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lineUserId: profile?.userId || null,
            idToken: getIdToken(),
          }),
          signal: controller.signal,
        });

        const detail = (await res.json()) as {
          ticket: any;
          conversationId: string | null;
          messages: any[];
          logs: any[];
          survey: { responded: boolean; value: number; hasSurveyRecord: boolean };
          forbidden?: boolean;
        };
        if (cancelled) return;

        if (detail.forbidden || !detail.ticket) {
          if (detail.forbidden) {
            console.warn('Access denied: user does not own this ticket');
          }
          setTicket(null);
          setLoading(false);
          return;
        }

        const ticketData = detail.ticket as any;
        setTicket(ticketData);

        if (detail.conversationId) {
          setConversationId(detail.conversationId);
          conversationIdRef.current = detail.conversationId;
        }

        setMessages(detail.messages);
        setLogs(detail.logs);

        writeTicketCache(ticketId, {
          ticket: ticketData,
          conversationId: detail.conversationId,
          messages: detail.messages,
          logs: detail.logs,
          survey: detail.survey,
        });

        if (detail.survey.responded) {
          setHasResponded(true);
          if (detail.survey.value) setSurveyScore(detail.survey.value);
          persistSurveyFlag(ticketId, 'submitted');
        } else if (
          String(ticketData.status || '').toLowerCase() === 'resolved' &&
          !isSurveyHandled(ticketId)
        ) {
          setShowSurvey(true);
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'AbortError') {
          console.error('Error fetching ticket:', err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void fetchTicketData();

    return () => {
      cancelled = true;
      controller.abort();
      conversationIdRef.current = null;
      setConversationId(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReady, profile?.userId, ticketId]);

  // 2. Instant Broadcast + Postgres Realtime + fast 5s active fallback polling
  useEffect(() => {
    if (!ticketId) return;

    let active = true;
    let liveChannel: any = null;
    let supabaseClient: any = null;

    const refetchMessages = () => {
      void fetch(`/api/portal/tickets/${encodeURIComponent(ticketId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineUserId: profile?.userId || null,
          idToken: getIdToken(),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((detail) => {
          if (!active || !detail || detail.forbidden) return;
          if (detail.messages) setMessages(detail.messages);
          if (detail.ticket) setTicket(detail.ticket);
          if (detail.logs) setLogs(detail.logs);
          if (detail.ticket) {
            writeTicketCache(ticketId, {
              ticket: detail.ticket,
              conversationId: detail.conversationId || conversationIdRef.current,
              messages: detail.messages || [],
              logs: detail.logs || [],
              survey: detail.survey || { responded: false, value: 0, hasSurveyRecord: false },
            });
          }
        })
        .catch(() => {
          // ignore transient poll errors
        });
    };

    const handleMessageInsert = (msg: any) => {
      if (!msg || msg.is_internal) return;
      if (typeof msg.id === 'string' && msg.id.startsWith('sync_')) {
        refetchMessages();
        return;
      }
      setMessages(prev => {
        if (prev.some(m => m.id === msg.id)) return prev;
        if (msg.sender_type === 'customer') {
          const tempIdx = prev.findIndex(
            m => m.id?.toString().startsWith('temp_') && m.content === msg.content
          );
          if (tempIdx !== -1) {
            const next = [...prev];
            next[tempIdx] = msg;
            return next;
          }
        }
        return [...prev, msg];
      });
    };

    let poller: any = null;
    const startPoller = (intervalMs: number) => {
      if (poller) window.clearInterval(poller);
      poller = window.setInterval(() => {
        refetchMessages();
      }, intervalMs);
    };

    const isTicketTerminal = () => {
      const s = String(ticketStatusRef.current || '').toLowerCase();
      return s === 'resolved' || s === 'closed' || s === 'canceled';
    };

    // Broadcast delivers agent replies in ~150ms; 5s active fallback guarantees
    // zero slow messages even if WebSocket drops or anon RLS blocks postgres_changes.
    const getAdaptivePollInterval = () => {
      if (document.visibilityState !== 'visible') return 45000;
      if (isTicketTerminal()) return 45000;
      return 5000;
    };

    void import('@/lib/supabase').then(({ supabase }) => {
      if (!active) return;
      supabaseClient = supabase;

      liveChannel = supabase
        .channel(`portal-ticket-live-${ticketId}`)
        // Primary instant path (bypasses anon RLS — ~150ms delivery from staff UI & server actions)
        .on('broadcast', { event: 'new_message' }, (envelope: any) => {
          handleMessageInsert(envelope?.payload);
        })
        .on('broadcast', { event: 'message_unsent' }, (envelope: any) => {
          const p = envelope?.payload;
          if (!p?.id) return;
          setMessages(prev =>
            prev.map(m =>
              m.id === p.id
                ? { ...m, message_type: 'unsent', content: p.content || '[ข้อความถูกยกเลิก]' }
                : m
            )
          );
        })
        .on('broadcast', { event: 'ticket_status' }, (envelope: any) => {
          const p = envelope?.payload;
          if (!p?.status) return;
          setTicket((prev: any) =>
            prev
              ? {
                  ...prev,
                  status: p.status,
                  ...(p.assigned_agent_id !== undefined
                    ? { assigned_agent_id: p.assigned_agent_id }
                    : {}),
                  ...(p.resolution_summary !== undefined
                    ? { resolution_summary: p.resolution_summary }
                    : {}),
                }
              : prev
          );
          if (
            String(p.status).toLowerCase() === 'resolved' &&
            !hasRespondedRef.current &&
            !isSurveyHandled(ticketId)
          ) {
            setShowSurvey(true);
          }
          refetchMessages();
        })
        // Secondary Postgres Realtime listeners (work when anon SELECT policy allows)
        .on('postgres_changes', {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `ticket_id=eq.${ticketId}`,
        }, (payload: any) => {
          handleMessageInsert(payload.new);
        })
        .on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `ticket_id=eq.${ticketId}`,
        }, (payload: any) => {
          setMessages(prev => prev.map(m => m.id === payload.new.id ? payload.new : m));
        })
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'conversations',
          filter: `current_ticket_id=eq.${ticketId}`,
        }, (payload: any) => {
          const newCid = payload.new?.id || payload.old?.id;
          if (newCid && newCid !== conversationIdRef.current) {
            conversationIdRef.current = newCid;
            setConversationId(newCid);
          }
          refetchMessages();
        })
        .on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'tickets',
          filter: `id=eq.${ticketId}`,
        }, (payload: any) => {
          const nextTicket = payload.new;
          const cleanUpdate: any = {};
          Object.keys(nextTicket).forEach(key => {
            if (nextTicket[key] !== null && nextTicket[key] !== undefined) {
              cleanUpdate[key] = nextTicket[key];
            }
          });
          setTicket((prev: any) => prev ? { ...prev, ...cleanUpdate } : prev);
          refetchMessages();

          if (
            String(nextTicket?.status || '').toLowerCase() === 'resolved' &&
            !hasRespondedRef.current &&
            !isSurveyHandled(ticketId)
          ) {
            setShowSurvey(true);
          }
        })
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'csat_surveys',
          filter: `ticket_id=eq.${ticketId}`,
        }, (payload: any) => {
          const nextSurvey = payload.new;
          const value = nextSurvey?.score || 0;
          const responded = Boolean(nextSurvey?.responded_at || value > 0);
          if (responded) {
            setHasResponded(true);
            if (value) setSurveyScore(value);
            persistSurveyFlag(ticketId, 'submitted');
            setShowSurvey(false);
            return;
          }
          if (
            !hasRespondedRef.current &&
            !isSurveyHandled(ticketId) &&
            String(ticketStatusRef.current || payload.old?.status || '').toLowerCase() === 'resolved'
          ) {
            setShowSurvey(true);
          }
        })
        .subscribe((status: string, err?: unknown) => {
          console.log(`[Realtime] Channel status for ticket ${ticketId}:`, status, err || '');
          if (status === 'CHANNEL_ERROR' || status === 'CLOSED') {
            refetchMessages();
            supabase.realtime.connect();
          }
        });
    });

    const handleVisibilityChange = () => {
      startPoller(getAdaptivePollInterval());
      if (document.visibilityState === 'visible') {
        refetchMessages();
      }
    };

    startPoller(getAdaptivePollInterval());
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      active = false;
      if (poller) window.clearInterval(poller);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (supabaseClient && liveChannel) {
        supabaseClient.removeChannel(liveChannel);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticketId]);
  // NOTE: conversationId intentionally excluded — read via conversationIdRef to prevent channel teardown

  useEffect(() => {
    if (!ticketId) return;
    scrollToLatest('auto');
  }, [ticketId]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      scrollToLatest(messages.length > 1 ? 'smooth' : 'auto');
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages]);

  const handleEditExistingImage = (url: string) => {
    setViewingImage(url);
    setIsViewerOpen(true);
  };

  const handleSendMessage = async () => {
    if (!newMessage.trim()) return;

    const tempId = `temp_${Date.now()}`;
    const optimisticMsg = {
      id: tempId,
      content: newMessage,
      sender_type: 'customer',
      created_at: new Date().toISOString(),
      ticket_id: ticketId
    };
    setMessages((prev: any[]) => [...prev, optimisticMsg]);
    const messageToSend = newMessage;
    setNewMessage('');
    setSending(true);

    try {
      if (!profile?.userId) throw new Error('LINE profile not loaded');

      const sentMsg = await sendPortalMessageAction(
        ticketId as string,
        profile.userId,
        messageToSend,
        'text',
        getIdToken()
      );
      setMessages((prev: any[]) =>
        prev.map((m: any) => (m.id === tempId ? sentMsg : m))
      );
    } catch (err: any) {
      alert('Error sending message: ' + err.message);
      setMessages((prev: any[]) => prev.filter((m: any) => m !== optimisticMsg));
    } finally {
      setSending(false);
    }
  };

  const handleConfirmAttachment = async (file: File, type: 'image' | 'video' | 'file') => {
    setSending(true);
    try {
      let fileToUpload: File | Blob = file;
      let contentType = file.type;
      let ext = file.name.split('.').pop() || 'jpg';

      if (contentType.startsWith('image/')) {
        try {
          const compressed = await compressImage(file, { quality: 1.0 });
          fileToUpload = compressed;
          contentType = 'image/webp';
          ext = 'webp';
        } catch (err) {
          console.error('Portal detail compression failed:', err);
        }
      }

      const { supabase } = await import('@/lib/supabase');
      const fileName = `${ticketId}_${Date.now()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from('chat_media').upload(fileName, fileToUpload, { contentType });
      if (uploadError) throw uploadError;

      if (!profile?.userId) throw new Error('LINE profile not loaded');
      const dbType = type === 'image' ? 'image' : 'file';

      const { data: { publicUrl } } = supabase.storage.from('chat_media').getPublicUrl(fileName);
      await sendPortalMessageAction(
        ticketId as string,
        profile.userId,
        publicUrl,
        dbType,
        getIdToken()
      );
    } catch (err: any) {
      alert('Upload failed: ' + err.message);
    } finally {
      setSending(false);
    }
  };

  if (!isReady || loading) {
    return (
      <div className={styles.stateScreen} style={rootStyle}>
        <div className={styles.stateCard} role="status" aria-live="polite">
          <Loader2 className={`${styles.spinner} ${styles.stateIconAccent}`} size={32} aria-hidden="true" />
          <p className={styles.stateDesc}>กำลังโหลดข้อมูลใบงาน...</p>
        </div>
      </div>
    );
  }

  if (liffError || !profile) {
    return (
      <div className={styles.stateScreen} style={rootStyle}>
        <div className={`${styles.stateCard} ${styles.stateCardDanger}`}>
          <AlertCircle size={44} className={styles.stateIconDanger} aria-hidden="true" />
          <h2 className={styles.stateTitle}>ไม่สามารถเข้าถึงได้</h2>
          <p className={styles.stateDesc}>กรุณาเข้าใช้งานผ่านแอปพลิเคชัน LINE</p>
          <button
            type="button"
            className={styles.stateActionBtn}
            onClick={() => setMockLogin('U_MOCK_ADMIN', 'Guest Admin')}
          >
            ทดสอบระบบ (Mock Login)
          </button>
        </div>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className={styles.stateScreen} style={rootStyle}>
        <div className={styles.stateCard}>
          <AlertCircle size={44} className={styles.stateIconDanger} aria-hidden="true" />
          <h2 className={styles.stateTitle}>ไม่พบข้อมูลใบงาน</h2>
          <button
            type="button"
            className={styles.stateActionBtn}
            onClick={() => router.push(portalHomeUrl)}
          >
            กลับสู่หน้าหลัก
          </button>
        </div>
      </div>
    );
  }

  const progress = getPortalTicketProgress(ticket);

  const handleSubmitSurvey = async () => {
    if (surveyValue === 0 || !ticketId) return;
    setSubmittingSurvey(true);
    try {
      const result = await submitSurveyAction(ticketId, surveyValue, surveyComment);
      if (!result.success) {
        if (result.alreadySubmitted) {
          setHasResponded(true);
          persistSurveyFlag(ticketId, 'submitted');
          setShowSurvey(false);
          return;
        }
        throw new Error(result.error || 'ไม่สามารถบันทึกการประเมินได้');
      }
      setHasResponded(true);
      setSurveyScore(surveyValue);
      persistSurveyFlag(ticketId, 'submitted');
      setTimeout(() => setShowSurvey(false), 1800);
    } catch (err: any) {
      alert('ไม่สามารถบันทึกการประเมินได้: ' + err.message);
    } finally {
      setSubmittingSurvey(false);
    }
  };

  const filteredMessages = messages.filter((m: any) => m.message_type !== 'unsent' && !m.is_internal);
  const statusPillClass = getPillClass(progress.tone);

  const surveyRatingLabel =
    surveyValue === 5
      ? 'ยอดเยี่ยมที่สุด'
      : surveyValue === 4
        ? 'ดีมาก'
        : surveyValue === 3
          ? 'ดี'
          : surveyValue === 2
            ? 'พอใช้'
            : surveyValue === 1
              ? 'ควรปรับปรุง'
              : '';

  return (
    <div className={styles.root} style={rootStyle}>
      {/* Survey Modal Popup */}
      {showSurvey && (
        <div
          className={styles.surveyOverlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="survey-modal-title"
        >
          <div className={styles.surveyModal}>
            {hasResponded ? (
              <div className={styles.surveyThankYou}>
                <div className={styles.surveyThankIcon} aria-hidden="true">
                  <CheckCircle2 size={28} />
                </div>
                <h3 id="survey-modal-title" className={styles.surveyTitle}>ขอบคุณมากครับ!</h3>
                <p className={styles.surveySubtitle}>คะแนนของคุณถูกบันทึกเรียบร้อยแล้ว</p>
                <div className={styles.starRow} aria-label={`คะแนน ${surveyScore || surveyValue} จาก 5 ดาว`}>
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      size={28}
                      fill={s <= (surveyScore || surveyValue) ? '#d97706' : '#e2e8f0'}
                      color={s <= (surveyScore || surveyValue) ? '#d97706' : '#e2e8f0'}
                      aria-hidden="true"
                    />
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className={styles.surveyHeader}>
                  <div className={styles.surveyIconBadge} aria-hidden="true">
                    <Clock size={22} />
                  </div>
                  <h3 id="survey-modal-title" className={styles.surveyTitle}>ประเมินความพึงพอใจ</h3>
                  <p className={styles.surveySubtitle}>
                    งานหมายเลข <span className={styles.tabular}>#{ticket.ticket_no}</span> ได้รับการแก้ไขแล้ว ช่วยให้คะแนนเราหน่อยนะครับ
                  </p>
                </div>

                <div className={styles.starRow} role="radiogroup" aria-label="ให้คะแนนความพึงพอใจ">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = (surveyHover || surveyValue) >= star;
                    return (
                      <button
                        key={star}
                        type="button"
                        className={styles.starBtn}
                        onClick={() => setSurveyValue(star)}
                        onMouseEnter={() => setSurveyHover(star)}
                        onMouseLeave={() => setSurveyHover(0)}
                        aria-label={`ให้คะแนน ${star} ดาว`}
                        aria-pressed={surveyValue === star}
                      >
                        <Star
                          size={30}
                          fill={active ? '#d97706' : 'none'}
                          color={active ? '#d97706' : '#cbd5e1'}
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>
                <div className={styles.starLabel} aria-live="polite">
                  {surveyRatingLabel}
                </div>

                <label htmlFor="survey-comment-input" className={styles.srOnly}>
                  ข้อเสนอแนะเพิ่มเติม
                </label>
                <textarea
                  id="survey-comment-input"
                  placeholder="ข้อเสนอแนะเพิ่มเติม (ถ้ามี)..."
                  value={surveyComment}
                  onChange={(e) => setSurveyComment(e.target.value)}
                  className={styles.surveyTextarea}
                />

                <div className={styles.surveyActions}>
                  <button
                    type="button"
                    className={styles.surveySkipBtn}
                    onClick={() => {
                      if (ticketId) persistSurveyFlag(ticketId, 'dismissed');
                      setShowSurvey(false);
                    }}
                  >
                    ข้ามก่อน
                  </button>
                  <button
                    type="button"
                    className={styles.surveySubmitBtn}
                    onClick={handleSubmitSurvey}
                    disabled={submittingSurvey || surveyValue === 0}
                  >
                    {submittingSurvey ? 'กำลังส่ง...' : 'ส่งผลประเมิน'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Top Navigation & Ticket Status Header */}
      <header className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <button
            type="button"
            className={styles.backBtn}
            onClick={() => router.push(portalHomeUrl)}
            aria-label="กลับหน้ารายการใบงาน"
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <div className={styles.topBarMeta}>
            <h2 className={styles.ticketNumber}>ตั๋วเลขที่ #{ticket.ticket_no}</h2>
            <p className={styles.ticketSubjectSub}>{ticket.subject || 'แจ้งปัญหาทั่วไป'}</p>
          </div>
        </div>
        <span className={`${styles.statusPill} ${statusPillClass}`}>
          {progress.badgeLabel}
        </span>
      </header>

      {/* Prominent Customer Progress Card — immediately answers: รับงานหรือยัง / ติดปัญหาไหม / ปิดงานได้ไหม */}
      <TicketProgressCard
        progress={progress}
        resolutionSummary={ticket.resolution_summary || null}
      />

      {/* LINE-Native Chat Card */}
      <section className={styles.chatCard} aria-label="ห้องสนทนากับเจ้าหน้าที่">
        <div className={styles.chatHeader}>
          <h3 className={styles.chatHeaderTitle}>
            <MessageCircle size={17} className={styles.cardIcon} aria-hidden="true" />
            <span>สนทนากับเจ้าหน้าที่</span>
          </h3>
        </div>

        <div
          ref={messagesContainerRef}
          onScroll={handleMessagesScroll}
          className={styles.chatThread}
        >
          {filteredMessages.map((msg, idx) => (
            <MessageBubble key={msg.id || idx} msg={msg} onImageClick={handleEditExistingImage} />
          ))}
          {filteredMessages.length === 0 && (
            <p className={styles.emptyThread}>ยังไม่มีข้อความ เริ่มคุยกับเราได้เลยครับ</p>
          )}
          <div ref={messagesEndRef} />
        </div>

        {showJumpToLatest && (
          <button
            type="button"
            className={styles.jumpLatestBtn}
            onClick={() => scrollToLatest('smooth')}
            aria-label="เลื่อนลงไปข้อความล่าสุด"
          >
            <span>ล่าสุด</span>
            <ArrowDown size={14} aria-hidden="true" />
          </button>
        )}

        {ticket.status !== 'Resolved' && ticket.status !== 'Closed' ? (
          <div className={styles.composer}>
            <button
              type="button"
              className={styles.attachBtn}
              onClick={() => setIsAttachModalOpen(true)}
              title="แนบไฟล์หรือรูปภาพ"
              aria-label="แนบไฟล์หรือรูปภาพ"
            >
              <Paperclip size={18} aria-hidden="true" />
            </button>
            <label htmlFor="ticket-chat-input" className={styles.srOnly}>
              เขียนข้อความถึงเจ้าหน้าที่
            </label>
            <input
              id="ticket-chat-input"
              type="text"
              className={styles.composerInput}
              placeholder="เขียนข้อความถึงเจ้าหน้าที่..."
              aria-label="เขียนข้อความถึงเจ้าหน้าที่"
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
            />
            <button
              type="button"
              className={styles.sendBtn}
              onClick={handleSendMessage}
              disabled={sending}
              aria-label="ส่งข้อความ"
            >
              {sending ? (
                <Loader2 size={18} className={styles.spinner} aria-hidden="true" />
              ) : (
                <SendHorizontal size={18} aria-hidden="true" />
              )}
            </button>
          </div>
        ) : (
          <div className={styles.closedFooter}>
            <div className={styles.closedNotice}>
              <CheckCircle2 size={16} aria-hidden="true" />
              <p>ใบงานนี้เสร็จสมบูรณ์แล้ว ระบบปิดการสนทนาขอบคุณที่ใช้บริการครับ</p>
            </div>
            {(surveyScore > 0 || (hasResponded && surveyValue > 0)) && (
              <div className={styles.csatDisplay}>
                <span className={styles.csatLabel}>คะแนนที่คุณให้:</span>
                <div className={styles.csatStars} aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      size={16}
                      fill={s <= (surveyScore || surveyValue) ? '#d97706' : '#e2e8f0'}
                      color={s <= (surveyScore || surveyValue) ? '#d97706' : '#e2e8f0'}
                    />
                  ))}
                </div>
                <span className={styles.csatScoreText}>{surveyScore || surveyValue}/5</span>
              </div>
            )}
            {!hasResponded && (
              <button
                type="button"
                className={styles.rateBtn}
                onClick={() => setShowSurvey(true)}
              >
                <Star size={16} aria-hidden="true" />
                <span>ให้คะแนนการบริการ</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* Ticket Details Card */}
      <section className={styles.card} aria-label="ข้อมูลใบงาน">
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <FileText size={16} className={styles.cardIcon} aria-hidden="true" />
            <h3 className={styles.cardTitle}>ข้อมูลใบงาน</h3>
          </div>
        </div>

        <div className={styles.detailGroup}>
          <p className={styles.detailLabel}>หัวข้อที่แจ้ง</p>
          <p className={styles.detailSubject}>{ticket.subject || 'แจ้งปัญหาทั่วไป'}</p>
        </div>

        {ticket.module && (
          <div className={styles.detailGroup}>
            <p className={styles.detailLabel}>โมดูลที่เกี่ยวข้อง (Module)</p>
            <span className={styles.moduleBadge}>{ticket.module}</span>
          </div>
        )}

        {ticket.description && (
          <div className={styles.detailGroup}>
            <p className={styles.detailLabel}>รายละเอียด</p>
            <p className={styles.detailDescription}>{ticket.description}</p>
          </div>
        )}
      </section>

      {/* Activity Logs Timeline */}
      <section className={styles.card} aria-label="ประวัติการดำเนินการ">
        <div className={styles.cardHeader}>
          <div className={styles.cardTitleGroup}>
            <Clock size={16} className={styles.cardIcon} aria-hidden="true" />
            <h3 className={styles.cardTitle}>ประวัติการดำเนินการ</h3>
          </div>
        </div>

        {logs.length > 0 ? (
          <ol className={styles.timeline}>
            {logs.map((log, index) => (
              <li
                key={log.id}
                className={`${styles.timelineItem} ${index === 0 ? styles.timelineItemFirst : ''}`}
              >
                <span className={styles.timelineDot} aria-hidden="true" />
                <time className={styles.timelineTime} dateTime={log.created_at}>
                  {new Date(log.created_at).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
                <p className={styles.timelineAction}>
                  {log.action_type === 'status_change' ? `เปลี่ยนสถานะเป็น ${log.to_status}` : 'เริ่มดำเนินการ'}
                </p>
              </li>
            ))}
          </ol>
        ) : (
          <p className={styles.timelineEmpty}>กำลังรอเจ้าหน้าที่รับเรื่อง...</p>
        )}
      </section>

      <React.Suspense fallback={null}>
        <ChatAttachmentModal
          isOpen={isAttachModalOpen}
          onClose={() => setIsAttachModalOpen(false)}
          onConfirm={handleConfirmAttachment}
          onImageSelect={(dataUrl) => {
            setEditingImage(dataUrl);
            setIsEditorOpen(true);
            setIsAttachModalOpen(false);
          }}
        />
      </React.Suspense>

      {isEditorOpen && editingImage && (
        <React.Suspense fallback={null}>
          <ImageEditorModal
            imageUrl={editingImage}
            onClose={() => setIsEditorOpen(false)}
            onSave={async (blob) => {
              const file = new File([blob], `edit_${Date.now()}.jpg`, { type: 'image/jpeg' });
              await handleConfirmAttachment(file, 'image');
              setIsEditorOpen(false);
            }}
          />
        </React.Suspense>
      )}

      {isViewerOpen && viewingImage && (
        <React.Suspense fallback={null}>
          <ImageViewerModal
            imageUrl={viewingImage}
            onClose={() => setIsViewerOpen(false)}
            onEdit={(src: string) => {
              setIsViewerOpen(false);
              setEditingImage(src);
              setIsEditorOpen(true);
            }}
          />
        </React.Suspense>
      )}
    </div>
  );
}
