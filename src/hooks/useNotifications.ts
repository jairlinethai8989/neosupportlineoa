'use client';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import { type StaffLocale, getStaffMessage } from '@/lib/i18n/staff';
import { isSlaBreached, slaMinutesRemaining } from '@/lib/utils/slaUtils';
import {
  STAFF_GLOBAL_CHANNEL,
  getStaffProjectChannel,
  type StaffCustomerMessageEventPayload,
  type StaffNewTicketEventPayload,
  type StaffTicketUpdatedEventPayload,
} from '@/modules/notifications/channels';

import type { 
  NotifType, 
  AppNotification, 
  ToastNotif 
} from '@/types/notifications';

export type { NotifType, AppNotification, ToastNotif };

// Track which SLA warnings we've already toasted to avoid repeated firing
const SOUND_MODE_KEY = 'neo_notif_sound_mode_v1';
const SOUND_VOICE_KEY = 'neo_notif_voice_v1';
const MAX_TOASTS = 4;
const VOICE_AUDIO_SRC = {
  female: '/audio/new-ticket-female.mp3',
  male: '/audio/new-ticket-male.mp3',
} as const;

export type NotificationSoundMode = 'beep' | 'beep-retro' | 'beep-cosmic' | 'beep-digital' | 'beep-alert' | 'voice';
export type NotificationVoiceOption = 'female' | 'male';

export type SoundTestFailureCode =
  | 'NO_AUDIO_CONTEXT'
  | 'AUDIO_RESUME_BLOCKED'
  | 'AUDIO_PLAYBACK_FAILED';

export type SoundTestResult =
  | { ok: true; hint: string }
  | { ok: false; code: SoundTestFailureCode; detail: string; hint: string };

export interface RealtimeDbEvent {
  table: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  payload: unknown;
  occurredAt: number;
}

export function useNotifications(
  agentId: string | null,
  role: string | null = null,
  locale: StaffLocale = 'th',
  userProfile: any = null,
  initialCounts: { newTicketsCount: number; inboxCount: number } | null = null,
  effectiveProjectIds: string[] | null = null
) {
  // User-specific localStorage keys to isolate notification clear/read state between users
  const userStorageKey = useMemo(() => agentId ? `neo_notif_read_ids_v1_${agentId}` : 'neo_notif_read_ids_v1', [agentId]);
  const userClearBeforeKey = useMemo(() => agentId ? `neo_notif_clear_before_ms_v1_${agentId}` : 'neo_notif_clear_before_ms_v1', [agentId]);
  const userWarnedSlaKey = useMemo(() => agentId ? `neo_sla_warned_ids_v1_${agentId}` : 'neo_sla_warned_ids_v1', [agentId]);

  // --- States ---
  const [logNotifs, setLogNotifs] = useState<AppNotification[]>([]);
  const [slaNotifs, setSlaNotifs] = useState<AppNotification[]>([]);
  const [toasts, setToasts] = useState<ToastNotif[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [slaAlertCount, setSlaAlertCount] = useState(0);
  const [newTicketsCount, setNewTicketsCount] = useState(initialCounts?.newTicketsCount ?? 0);
  const [inboxCount, setInboxCount] = useState(initialCounts?.inboxCount ?? 0);
  const [lastDbEvent, setLastDbEvent] = useState<RealtimeDbEvent | null>(null);
  const hasInitialCountsRef = useRef(Boolean(initialCounts));
  const initialProjectScopeKeyRef = useRef<string | undefined>(undefined);

  const notifications = useMemo(() => {
    return [...slaNotifs, ...logNotifs].sort((a, b) => {
      // SLA breached first, then warning, then by date
      const priority = (n: AppNotification) => n.type === 'sla' ? 0 : n.type === 'sla_warning' ? 1 : 2;
      if (priority(a) !== priority(b)) return priority(a) - priority(b);
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [logNotifs, slaNotifs]);
  
  // Notification Preferences (Per User)
  const [prefNewTicket, setPrefNewTicket] = useState(true);
  const [prefNewMessage, setPrefNewMessage] = useState(true);
  const [prefTransfer, setPrefTransfer] = useState(true);
  const [prefSlaWarning, setPrefSlaWarning] = useState(true);

  const [isMuted, setIsMuted] = useState(true); // Default to muted (browser policy friendly)
  const [soundMode, setSoundModeState] = useState<NotificationSoundMode>('beep');
  const [soundVoice, setSoundVoiceState] = useState<NotificationVoiceOption>('female');

  // --- Refs ---
  const isFirstLoad = useRef(true);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioPrimedRef = useRef(false);
  const voiceAudioRef = useRef<Record<NotificationVoiceOption, HTMLAudioElement | null>>({
    female: null,
    male: null,
  });
  const logsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slaRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const newTicketsCountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inboxCountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // --- 1. Basic Audio Helpers ---
  const getAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    const AnyWindow = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const Ctx = AnyWindow.AudioContext ?? AnyWindow.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioContextRef.current) {
      audioContextRef.current = new Ctx();
    }
    return audioContextRef.current;
  }, []);

  const primeAudio = useCallback(async () => {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      await ctx.resume();
    }
    if (typeof window !== 'undefined') {
      (Object.keys(VOICE_AUDIO_SRC) as NotificationVoiceOption[]).forEach((voice) => {
        if (!voiceAudioRef.current[voice]) {
          const audio = new Audio(VOICE_AUDIO_SRC[voice]);
          audio.preload = 'auto';
          voiceAudioRef.current[voice] = audio;
        }
      });
    }
    if (audioPrimedRef.current) return;
    const primeVoiceClip = async (voice: NotificationVoiceOption) => {
      const audio = voiceAudioRef.current[voice];
      if (!audio) return;
      try {
        audio.muted = true;
        audio.currentTime = 0;
        await audio.play();
        audio.pause();
      } catch {
        // Ignore
      } finally {
        audio.currentTime = 0;
        audio.muted = false;
      }
    };
    await Promise.all((Object.keys(VOICE_AUDIO_SRC) as NotificationVoiceOption[]).map(primeVoiceClip));
    audioPrimedRef.current = true;
  }, [getAudioContext]);

  const playBeep = useCallback(
    async (pattern: 'confirm' | 'newTicket') => {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state !== 'running') {
        await ctx.resume();
      }
      const now = ctx.currentTime;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(1, now);
      masterGain.connect(ctx.destination);

      const playTone = (
        start: number,
        duration: number,
        frequency: number,
        type: OscillatorType,
        peakGain: number
      ) => {
        const osc = ctx.createOscillator();
        const toneGain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(frequency, start);
        osc.connect(toneGain);
        toneGain.connect(masterGain);
        toneGain.gain.setValueAtTime(0.0001, start);
        toneGain.gain.exponentialRampToValueAtTime(peakGain, start + 0.015);
        toneGain.gain.exponentialRampToValueAtTime(peakGain * 0.65, start + duration * 0.45);
        toneGain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        osc.start(start);
        osc.stop(start + duration + 0.02);
      };

      if (pattern === 'confirm') {
        playTone(now + 0.02, 0.22, 987.77, 'triangle', 0.1);
        playTone(now + 0.035, 0.18, 1975.53, 'sine', 0.035);
        return;
      }

      // Check current soundMode to determine Beep style
      switch (soundMode) {
        case 'beep-retro':
          // Retro 8-bit arpeggio sound
          playTone(now + 0.02, 0.08, 523.25, 'square', 0.07); // C5
          playTone(now + 0.10, 0.08, 659.25, 'square', 0.07); // E5
          playTone(now + 0.18, 0.08, 783.99, 'square', 0.07); // G5
          playTone(now + 0.26, 0.22, 1046.50, 'square', 0.07); // C6
          break;
        case 'beep-cosmic':
          // Cosmic echo sweeping sound
          playTone(now + 0.02, 0.4, 880.00, 'sine', 0.08); // A5
          playTone(now + 0.12, 0.35, 1109.73, 'triangle', 0.04); // C#6 (Subtle harmony)
          playTone(now + 0.22, 0.3, 1318.51, 'sine', 0.03); // E6
          break;
        case 'beep-digital':
          // Fast digital double chime pulse
          playTone(now + 0.02, 0.12, 1200, 'sine', 0.1);
          playTone(now + 0.14, 0.18, 1600, 'sine', 0.08);
          break;
        case 'beep-alert':
          // Urgent support notification alert
          playTone(now + 0.02, 0.15, 880.00, 'sawtooth', 0.05); // Dual sawtooth C6/A5 tone
          playTone(now + 0.02, 0.15, 1046.50, 'triangle', 0.1); 
          playTone(now + 0.20, 0.25, 880.00, 'sawtooth', 0.05);
          playTone(now + 0.20, 0.25, 1046.50, 'triangle', 0.1);
          break;
        case 'beep':
        default:
          // Standard classic beep
          playTone(now + 0.02, 0.24, 1046.5, 'triangle', 0.12);
          playTone(now + 0.035, 0.2, 2093, 'sine', 0.04);
          playTone(now + 0.28, 0.34, 783.99, 'triangle', 0.11);
          playTone(now + 0.3, 0.26, 1567.98, 'sine', 0.03);
          break;
      }
    },
    [getAudioContext, soundMode]
  );

  const announceMuteState = useCallback((muted: boolean) => {
    if (muted) return;
    void playBeep('confirm');
  }, [playBeep]);

  // --- 2. Action Helpers ---
  const playVoiceClip = useCallback(async (voice: NotificationVoiceOption) => {
    if (typeof window === 'undefined') {
      throw new Error('Voice playback requires a browser environment');
    }
    let template = voiceAudioRef.current[voice];
    if (!template) {
      template = new Audio(VOICE_AUDIO_SRC[voice]);
      template.preload = 'auto';
      voiceAudioRef.current[voice] = template;
    }
    template.pause();
    template.currentTime = 0;
    template.volume = 1;
    await template.play();
  }, []);

  const playNewTicketSound = useCallback(() => {
    if (isMuted || !prefNewTicket) return;
    if (soundMode === 'voice') {
      void playVoiceClip(soundVoice).catch(() => {
        void playBeep('newTicket');
      });
      return;
    }
    void playBeep('newTicket');
  }, [isMuted, playBeep, playVoiceClip, soundMode, soundVoice, prefNewTicket]);

  const showBrowserNotification = useCallback((title: string, body: string) => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      new Notification(title, { body, icon: '/logo.png' });
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then(p => {
        if (p === 'granted') new Notification(title, { body, icon: '/logo.png' });
      });
    }
  }, []);

  // --- 3. Preferences & Settings ---
  const toggleMute = useCallback(() => {
    setIsMuted(prev => {
      const next = !prev;
      localStorage.setItem('neo_notif_muted', String(next));
      if (agentId) {
        void supabase.from('profiles').update({ notif_sound_enabled: !next }).eq('id', agentId);
      }
      if (!next) {
        void primeAudio().then(() => announceMuteState(false)).catch(() => {});
      }
      return next;
    });
  }, [agentId, announceMuteState, primeAudio]);

  const setSoundMode = useCallback((next: NotificationSoundMode) => {
    setSoundModeState(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(SOUND_MODE_KEY, next);
    }
    if (agentId) {
      void supabase.from('profiles').update({ notif_sound_mode: next }).eq('id', agentId);
    }
  }, [agentId]);

  const setSoundVoice = useCallback((next: NotificationVoiceOption) => {
    setSoundVoiceState(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(SOUND_VOICE_KEY, next);
    }
    if (agentId) {
      void supabase.from('profiles').update({ notif_sound_voice: next }).eq('id', agentId);
    }
  }, [agentId]);

  const updatePreference = useCallback(async (key: string, value: boolean) => {
    if (!agentId) return;
    if (key === 'new_ticket') setPrefNewTicket(value);
    if (key === 'new_message') setPrefNewMessage(value);
    if (key === 'transfer') setPrefTransfer(value);
    if (key === 'sla_warning') setPrefSlaWarning(value);
    const dbKey = `notif_event_${key}`;
    await supabase.from('profiles').update({ [dbKey]: value }).eq('id', agentId);
  }, [agentId]);

  const testSound = useCallback(async (): Promise<SoundTestResult> => {
    const hint = 'ถ้าไม่ได้ยิน ให้ตรวจว่าแท็บ/เว็บไม่ถูก Mute และ Site settings > Sound เป็น Allow';
    if (soundMode === 'voice') {
      try {
        await playVoiceClip(soundVoice);
        const voiceLabel = soundVoice === 'female' 
          ? getStaffMessage(locale, 'notificationsHub.alerts.voiceFemale') 
          : getStaffMessage(locale, 'notificationsHub.alerts.voiceMale');
        return { ok: true, hint: `กำลังใช้ ${voiceLabel} • ${hint}` };
      } catch (err) {
        return { ok: false, code: 'AUDIO_PLAYBACK_FAILED', detail: String(err), hint };
      }
    }
    try {
      await playBeep('newTicket');
      return { ok: true, hint };
    } catch (err) {
      return { ok: false, code: 'AUDIO_RESUME_BLOCKED', detail: String(err), hint };
    }
  }, [playBeep, playVoiceClip, soundMode, soundVoice, locale]);

  // --- 4. Notification Helpers ---

  const getReadIds = useCallback((): string[] => {
    if (typeof window === 'undefined') return [];
    try { return JSON.parse(localStorage.getItem(userStorageKey) || '[]'); } catch { return []; }
  }, [userStorageKey]);

  const getClearBeforeMs = useCallback((): number => {
    if (typeof window === 'undefined') return 0;
    const raw = localStorage.getItem(userClearBeforeKey);
    if (!raw) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [userClearBeforeKey]);

  const getWarnedIds = useCallback((): string[] => {
    if (typeof window === 'undefined') return [];
    try { return JSON.parse(localStorage.getItem(userWarnedSlaKey) || '[]'); } catch { return []; }
  }, [userWarnedSlaKey]);

  const saveWarnedId = useCallback((id: string) => {
    if (typeof window === 'undefined') return;
    const ids = JSON.parse(localStorage.getItem(userWarnedSlaKey) || '[]') as string[];
    if (!ids.includes(id)) {
      const next = [...ids, id].slice(-100);
      localStorage.setItem(userWarnedSlaKey, JSON.stringify(next));
    }
  }, [userWarnedSlaKey]);

  const addToast = useCallback((toast: ToastNotif) => {
    if (toast.type === 'message' && !prefNewMessage) return;
    if (toast.type === 'ticket' && !prefNewTicket) return;
    if ((toast.type === 'sla' || toast.type === 'sla_warning') && !prefSlaWarning) return;
    
    setToasts(prev => [toast, ...prev].slice(0, MAX_TOASTS));
    showBrowserNotification(toast.title, toast.body);
  }, [showBrowserNotification, prefNewMessage, prefNewTicket, prefSlaWarning]);

  const dismissToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const markAsRead = useCallback((id: string) => {
    const update = (list: AppNotification[]) => list.map(n => n.id === id ? { ...n, isRead: true } : n);
    setLogNotifs(prev => update(prev));
    setSlaNotifs(prev => update(prev));

    if (typeof window !== 'undefined') {
      const readIds = JSON.parse(localStorage.getItem(userStorageKey) || '[]') as string[];
      if (!readIds.includes(id)) {
        localStorage.setItem(userStorageKey, JSON.stringify([...readIds, id]));
      }
    }
  }, [userStorageKey]);

  const markAllRead = useCallback(() => {
    const update = (list: AppNotification[]) => list.map(n => ({ ...n, isRead: true }));
    setLogNotifs(prev => update(prev));
    setSlaNotifs(prev => update(prev));

    if (typeof window !== 'undefined') {
      const allIds = [...logNotifs, ...slaNotifs].map(n => n.id);
      localStorage.setItem(userStorageKey, JSON.stringify(allIds));
    }
  }, [logNotifs, slaNotifs, userStorageKey]);

  const clearNotifications = useCallback(() => {
    const currentIds = [...logNotifs, ...slaNotifs].map(n => n.id);
    setLogNotifs([]);
    setSlaNotifs([]);
    setToasts([]);
    if (typeof window !== 'undefined') {
      const existingReadIds = getReadIds();
      const mergedReadIds = Array.from(new Set([...existingReadIds, ...currentIds]));
      localStorage.setItem(userStorageKey, JSON.stringify(mergedReadIds.slice(-1000)));
      localStorage.setItem(userClearBeforeKey, String(Date.now()));
    }
  }, [getReadIds, logNotifs, slaNotifs, userStorageKey, userClearBeforeKey]);

  // Effect to sync unread counts whenever notifications change
  useEffect(() => {
    setUnreadCount(notifications.filter((n: AppNotification) => !n.isRead).length);
    setSlaAlertCount(notifications.filter((n: AppNotification) => (n.type === 'sla' || n.type === 'sla_warning') && !n.isRead).length);
  }, [notifications]);

  // --- 5. Data Fetching ---
  const fetchLogs = useCallback(async () => {
    if (!agentId) return;
    const readIds = getReadIds();
    const clearBeforeMs = getClearBeforeMs();
    const isAdmin = role === 'Administrator';
    let query = supabase
      .from('ticket_logs')
      .select('*, tickets(ticket_no, subject)')
      .order('created_at', { ascending: false })
      .limit(30);

    if (!isAdmin) {
      query = query.or(`to_user_id.eq.${agentId},performer_id.eq.${agentId}`);
    }

    const { data } = await query;
    if (!data) return;
    const notifs: AppNotification[] = data
      .filter((row) => {
        if (!clearBeforeMs) return true;
        const createdAtMs = new Date(row.created_at).getTime();
        return Number.isFinite(createdAtMs) && createdAtMs > clearBeforeMs;
      })
      .map((row) => {
        const id = row.id?.toString() ?? `${row.ticket_id}-${row.created_at}`;
        const isRead = readIds.includes(id);
        let title = getStaffMessage(locale, 'notificationsHub.alerts.updateTitle');
        if (row.action_type === 'transfer' && row.to_user_id === agentId) {
          title = getStaffMessage(locale, 'notificationsHub.alerts.transferBody').replace('#{no}', `#${row.tickets?.ticket_no ?? ''}`);
        } else if (row.action_type === 'claim') {
          title = getStaffMessage(locale, 'notificationsHub.alerts.claimBody').replace('#{no}', `#${row.tickets?.ticket_no ?? ''}`);
        } else if (row.action_type === 'resolve') {
          title = getStaffMessage(locale, 'notificationsHub.alerts.resolveBody').replace('#{no}', `#${row.tickets?.ticket_no ?? ''}`);
        }
        return { id, type: 'ticket', title, body: row.tickets?.subject ?? row.note ?? '-', ticketNo: row.tickets?.ticket_no, ticketId: row.ticket_id, createdAt: row.created_at, isRead };
      });
    setLogNotifs(notifs);
  }, [agentId, role, getClearBeforeMs, getReadIds, locale]);

  const fetchNewTicketsCount = useCallback(async () => {
    if (Array.isArray(effectiveProjectIds) && effectiveProjectIds.length === 0) {
      setNewTicketsCount(0);
      return;
    }
    let query = supabase
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'New');
    if (effectiveProjectIds && effectiveProjectIds.length > 0) {
      query = query.in('project_id', effectiveProjectIds);
    }
    const { count } = await query;
    if (count !== null) setNewTicketsCount(count);
  }, [effectiveProjectIds]);

  const fetchInboxCount = useCallback(async () => {
    if (Array.isArray(effectiveProjectIds) && effectiveProjectIds.length === 0) {
      setInboxCount(0);
      return;
    }
    let query = supabase
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'active');
    if (effectiveProjectIds && effectiveProjectIds.length > 0) {
      query = query.in('project_id', effectiveProjectIds);
    }
    const { count } = await query;
    if (count !== null) setInboxCount(count);
  }, [effectiveProjectIds]);

  const fetchSlaBreaches = useCallback(async () => {
    const twoHoursFromNow = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    
    // Everyone sees all SLA breaches by default (as requested)
    const query = supabase
      .from('tickets')
      .select('id, ticket_no, subject, sla_due_at, status, priority')
      .lt('sla_due_at', twoHoursFromNow)
      .not('status', 'in', '("Resolved","Closed")')
      .order('sla_due_at', { ascending: true })
      .limit(20);

    const { data } = await query;
    if (!data) return;
    const readIds = getReadIds();
    const warnedIds = getWarnedIds();
    const slaNotifs: AppNotification[] = [];
    for (const t of data) {
      const mins = slaMinutesRemaining(t);
      const breached = isSlaBreached(t);
      if (breached) {
        const id = `sla-breach-${t.id}`;
        slaNotifs.push({ id, type: 'sla', title: getStaffMessage(locale, 'notificationsHub.alerts.slaBreachedTitle').replace('#{no}', `#${t.ticket_no}`), body: getStaffMessage(locale, 'notificationsHub.alerts.slaBreachedBody'), ticketNo: t.ticket_no, ticketId: t.id, createdAt: t.sla_due_at, isRead: readIds.includes(id), minutesRemaining: mins });
        if (!warnedIds.includes(id) && !isFirstLoad.current) {
          addToast({ id: `toast-${id}-${Date.now()}`, type: 'sla', title: getStaffMessage(locale, 'notificationsHub.alerts.slaBreachedTitle').replace('#{no}', `#${t.ticket_no}`), body: t.subject || getStaffMessage(locale, 'notificationsHub.alerts.slaBreachedBody'), ticketId: t.id, ticketNo: t.ticket_no, duration: 8000 });
          if (prefSlaWarning && !isMuted) void playBeep('newTicket');
          saveWarnedId(id);
        }
      } else if (mins <= 30) {
        const id = `sla-warn-${t.id}`;
        slaNotifs.push({ id, type: 'sla_warning', title: getStaffMessage(locale, 'notificationsHub.alerts.slaWarningTitle').replace('{mins}', String(mins)).replace('#{no}', `#${t.ticket_no}`), body: t.subject || getStaffMessage(locale, 'notificationsHub.alerts.slaWarningBody').replace('{mins}', String(mins)), ticketNo: t.ticket_no, ticketId: t.id, createdAt: t.sla_due_at, isRead: readIds.includes(id), minutesRemaining: mins });
        if (!warnedIds.includes(id) && !isFirstLoad.current) {
          addToast({ id: `toast-${id}-${Date.now()}`, type: 'sla_warning', title: getStaffMessage(locale, 'notificationsHub.alerts.slaWarningTitle').replace('{mins}', String(mins)).replace('#{no}', `#${t.ticket_no}`), body: `#${t.ticket_no} · ${t.subject ?? ''}`, ticketId: t.id, ticketNo: t.ticket_no, duration: 6000 });
          if (prefSlaWarning && !isMuted) void playBeep('newTicket');
          saveWarnedId(id);
        }
      }
    }
    if (slaNotifs.length > 0) {
      setSlaNotifs(slaNotifs);
    }
  }, [getReadIds, getWarnedIds, saveWarnedId, addToast, locale, isMuted, playBeep, prefSlaWarning]);

  const scheduleFetchLogs = useCallback((delayMs = 300) => {
    if (logsRefreshTimerRef.current) clearTimeout(logsRefreshTimerRef.current);
    logsRefreshTimerRef.current = setTimeout(() => { void fetchLogs(); }, delayMs);
  }, [fetchLogs]);

  const scheduleFetchNewTicketsCount = useCallback((delayMs = 800) => {
    if (newTicketsCountTimerRef.current) clearTimeout(newTicketsCountTimerRef.current);
    newTicketsCountTimerRef.current = setTimeout(() => { void fetchNewTicketsCount(); }, delayMs);
  }, [fetchNewTicketsCount]);

  const scheduleFetchInboxCount = useCallback((delayMs = 800) => {
    if (inboxCountTimerRef.current) clearTimeout(inboxCountTimerRef.current);
    inboxCountTimerRef.current = setTimeout(() => { void fetchInboxCount(); }, delayMs);
  }, [fetchInboxCount]);

  const scheduleFetchSlaBreaches = useCallback((delayMs = 1200) => {
    if (slaRefreshTimerRef.current) clearTimeout(slaRefreshTimerRef.current);
    slaRefreshTimerRef.current = setTimeout(() => { void fetchSlaBreaches(); }, delayMs);
  }, [fetchSlaBreaches]);

  // Create stable refs for callbacks and dynamic preferences to prevent realtime re-subscription loops
  const prefTransferRef = useRef(prefTransfer);
  const prefNewMessageRef = useRef(prefNewMessage);
  const addToastRef = useRef(addToast);
  const playNewTicketSoundRef = useRef(playNewTicketSound);
  const fetchLogsRef = useRef(fetchLogs);
  const fetchNewTicketsCountRef = useRef(fetchNewTicketsCount);
  const fetchInboxCountRef = useRef(fetchInboxCount);
  const scheduleFetchLogsRef = useRef(scheduleFetchLogs);
  const scheduleFetchNewTicketsCountRef = useRef(scheduleFetchNewTicketsCount);
  const scheduleFetchInboxCountRef = useRef(scheduleFetchInboxCount);
  const scheduleFetchSlaBreachesRef = useRef(scheduleFetchSlaBreaches);

  const effectiveProjectIdsRef = useRef<string[] | null>(effectiveProjectIds);
  const notifiedTicketIdsRef = useRef<Set<string>>(new Set());
  const notifiedMessageIdsRef = useRef<Set<string>>(new Set());

  // Sync refs with the latest state values on render
  useEffect(() => { effectiveProjectIdsRef.current = effectiveProjectIds; }, [effectiveProjectIds]);
  useEffect(() => { prefTransferRef.current = prefTransfer; }, [prefTransfer]);
  useEffect(() => { prefNewMessageRef.current = prefNewMessage; }, [prefNewMessage]);
  useEffect(() => { addToastRef.current = addToast; }, [addToast]);
  useEffect(() => { playNewTicketSoundRef.current = playNewTicketSound; }, [playNewTicketSound]);
  useEffect(() => { fetchLogsRef.current = fetchLogs; }, [fetchLogs]);
  useEffect(() => { fetchNewTicketsCountRef.current = fetchNewTicketsCount; }, [fetchNewTicketsCount]);
  useEffect(() => { fetchInboxCountRef.current = fetchInboxCount; }, [fetchInboxCount]);
  useEffect(() => { scheduleFetchLogsRef.current = scheduleFetchLogs; }, [scheduleFetchLogs]);
  useEffect(() => { scheduleFetchNewTicketsCountRef.current = scheduleFetchNewTicketsCount; }, [scheduleFetchNewTicketsCount]);
  useEffect(() => { scheduleFetchInboxCountRef.current = scheduleFetchInboxCount; }, [scheduleFetchInboxCount]);
  useEffect(() => { scheduleFetchSlaBreachesRef.current = scheduleFetchSlaBreaches; }, [scheduleFetchSlaBreaches]);

  // --- 6. Effects ---
  
  // Effect 1: Load configuration and profile settings once on mount or when userProfile changes
  useEffect(() => {
    if (!agentId) return;
    
    if (typeof window !== 'undefined') {
      const m = localStorage.getItem('neo_notif_muted'); if (m !== null) setIsMuted(m === 'true');
      const mode = localStorage.getItem(SOUND_MODE_KEY); if (mode) setSoundModeState(mode as NotificationSoundMode);
      const voice = localStorage.getItem(SOUND_VOICE_KEY); if (voice === 'female' || voice === 'male') setSoundVoiceState(voice as NotificationVoiceOption);
    }

    if (userProfile) {
      if (typeof userProfile.notif_sound_enabled === 'boolean') setIsMuted(!userProfile.notif_sound_enabled);
      if (typeof userProfile.notif_sound_mode === 'string' && userProfile.notif_sound_mode) setSoundModeState(userProfile.notif_sound_mode as NotificationSoundMode);
      if (userProfile.notif_sound_voice === 'female' || userProfile.notif_sound_voice === 'male') setSoundVoiceState(userProfile.notif_sound_voice);
      if (typeof userProfile.notif_event_new_ticket === 'boolean') setPrefNewTicket(userProfile.notif_event_new_ticket);
      if (typeof userProfile.notif_event_new_message === 'boolean') setPrefNewMessage(userProfile.notif_event_new_message);
      if (typeof userProfile.notif_event_transfer === 'boolean') setPrefTransfer(userProfile.notif_event_transfer);
      if (typeof userProfile.notif_event_sla_warning === 'boolean') setPrefSlaWarning(userProfile.notif_event_sla_warning);
    }
  }, [agentId, userProfile]);

  // Effect 1b: Re-fetch scoped sidebar counts when user switches active project
  const projectScopeKey = effectiveProjectIds ? effectiveProjectIds.join(',') : 'all';
  useEffect(() => {
    if (!agentId) return;
    if (initialProjectScopeKeyRef.current === undefined) {
      initialProjectScopeKeyRef.current = projectScopeKey;
      return;
    }
    if (initialProjectScopeKeyRef.current !== projectScopeKey) {
      initialProjectScopeKeyRef.current = projectScopeKey;
      void fetchNewTicketsCount();
      void fetchInboxCount();
    }
  }, [agentId, projectScopeKey, fetchNewTicketsCount, fetchInboxCount]);

  // Effect 2: Setup real-time subscriptions (after ensuring Realtime JWT auth) and initialize log/SLA fetching
  useEffect(() => {
    if (!agentId) return;

    let cancelled = false;
    let consolidatedChannel: ReturnType<typeof supabase.channel> | null = null;
    let scopedBroadcastChannels: Array<ReturnType<typeof supabase.channel>> = [];
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;

    const handleCustomerMessageEvent = (row: Partial<StaffCustomerMessageEventPayload>) => {
      if (isFirstLoad.current || !prefNewMessageRef.current) return;

      const scoped = effectiveProjectIdsRef.current;
      if (Array.isArray(scoped)) {
        if (scoped.length === 0) return;
        if (row.project_id && !scoped.includes(row.project_id)) return;
      }

      const msgId = row.id ? String(row.id) : '';
      if (msgId) {
        if (notifiedMessageIdsRef.current.has(msgId)) return;
        notifiedMessageIdsRef.current.add(msgId);
        if (notifiedMessageIdsRef.current.size > 100) {
          const oldest = notifiedMessageIdsRef.current.values().next().value;
          if (oldest) notifiedMessageIdsRef.current.delete(oldest);
        }
      }

      const titleBase = getStaffMessage(locale, 'notificationsHub.alerts.newMessageTitle');
      const title = row.ticket_no ? `${titleBase} #${row.ticket_no}` : titleBase;
      const snippet = (row.content || '').slice(0, 80);
      const body = row.customer_name ? `${row.customer_name}: ${snippet}` : snippet;

      addToastRef.current({
        id: `t-msg-${msgId || Date.now()}`,
        type: 'message',
        title,
        body,
        conversationId: row.conversation_id || undefined,
        ticketId: row.ticket_id || undefined,
        ticketNo: row.ticket_no || undefined,
      });
    };

    const handleHandoffOrTicketUpdateEvent = (payload: Partial<StaffTicketUpdatedEventPayload>) => {
      setLastDbEvent({
        table: 'tickets',
        action: 'UPDATE',
        payload: { new: payload },
        occurredAt: Date.now(),
      });
      scheduleFetchNewTicketsCountRef.current(450);
      scheduleFetchLogsRef.current(300);

      if (isFirstLoad.current || !prefTransferRef.current) return;
      const isRecipient =
        payload.target_agent_id === agentId || payload.assigned_agent_id === agentId;
      if (!isRecipient) return;

      const ticketLabel = payload.ticket_no ? `#${payload.ticket_no}` : '';
      addToastRef.current({
        id: `t-handoff-${payload.id || Date.now()}-${payload.status || ''}`,
        type: 'ticket',
        title: `อัปเดตงาน ${ticketLabel} (${payload.status || 'Updated'})`.trim(),
        body: payload.note || 'มีอัปเดตการส่งต่องานของคุณ',
        ticketId: payload.id || undefined,
        ticketNo: payload.ticket_no || undefined,
      });
      playNewTicketSoundRef.current();
    };

    const handleNewTicketEvent = (row: Partial<StaffNewTicketEventPayload>) => {
      scheduleFetchNewTicketsCountRef.current(400);
      const statusLower = String(row.status || 'new').toLowerCase();
      if (statusLower !== 'new' || isFirstLoad.current) return;

      const scoped = effectiveProjectIdsRef.current;
      if (Array.isArray(scoped)) {
        if (scoped.length === 0) return;
        if (row.project_id && !scoped.includes(row.project_id)) return;
      }

      const ticketId = row.id ? String(row.id) : '';
      if (ticketId) {
        if (notifiedTicketIdsRef.current.has(ticketId)) return;
        notifiedTicketIdsRef.current.add(ticketId);
        if (notifiedTicketIdsRef.current.size > 100) {
          const oldest = notifiedTicketIdsRef.current.values().next().value;
          if (oldest) notifiedTicketIdsRef.current.delete(oldest);
        }
      }

      const titleBase = getStaffMessage(locale, 'notificationsHub.alerts.newTicketTitle');
      const title = row.ticket_no ? `${titleBase} #${row.ticket_no}` : titleBase;
      const bodyText = row.subject
        ? (row.organization_name ? `${row.organization_name} · ${row.subject}` : row.subject)
        : (row.ticket_no ? `#${row.ticket_no}` : titleBase);

      addToastRef.current({
        id: `t-tkt-${ticketId || Date.now()}`,
        type: 'ticket',
        title,
        body: bodyText,
        ticketId: ticketId || undefined,
        ticketNo: row.ticket_no,
      });
      playNewTicketSoundRef.current();
    };

    const cleanupChannels = () => {
      if (consolidatedChannel) {
        void supabase.removeChannel(consolidatedChannel);
        consolidatedChannel = null;
      }
      if (scopedBroadcastChannels.length > 0) {
        for (const ch of scopedBroadcastChannels) {
          void supabase.removeChannel(ch);
        }
        scopedBroadcastChannels = [];
      }
    };

    const setupRealtimeChannels = async () => {
      try {
        // Critical: hydrate Realtime WebSocket with the authenticated user's JWT
        // BEFORE subscribing to RLS-protected postgres_changes tables (SSR fast-boot skips client getSession).
        const { data: { session } } = await supabase.auth.getSession();
        if (cancelled) return;
        if (session?.access_token) {
          await supabase.realtime.setAuth(session.access_token);
        }
      } catch (err) {
        console.warn('[Notifications] Failed to sync Realtime auth token:', err);
      }

      if (cancelled) return;
      cleanupChannels();

      const scheduleRetry = () => {
        if (cancelled || retryTimer) return;
        const delayMs = Math.min(30_000, 2000 * Math.pow(2, retryAttempt));
        retryAttempt = Math.min(retryAttempt + 1, 4);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (!cancelled) void setupRealtimeChannels();
        }, delayMs);
      };

      consolidatedChannel = supabase.channel(`global-notifications-${agentId}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'ticket_logs' }, (p) => {
          setLastDbEvent({ table: 'ticket_logs', action: p.eventType as any, payload: p, occurredAt: Date.now() });
          if (p.eventType !== 'INSERT') return;
          const row = p.new as any; if (row.to_user_id !== agentId && row.performer_id !== agentId) return;
          scheduleFetchLogsRef.current(250); scheduleFetchSlaBreachesRef.current(900);
          if (isFirstLoad.current || !prefTransferRef.current) return;
          addToastRef.current({ id: `t-log-${Date.now()}`, type: 'ticket', title: 'ใบงานได้รับการอัปเดต', body: row.note || 'ดูรายละเอียดในกล่องข้อความ', ticketId: row.ticket_id });
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => {
          const row = p.new as any; if (row.sender_type !== 'customer' || row.message_type === 'system') return;
          handleCustomerMessageEvent({
            id: row.id,
            ticket_id: row.ticket_id,
            conversation_id: row.conversation_id,
            content: typeof row.content === 'string' ? row.content : '',
            message_type: row.message_type || 'text',
          });
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tickets' }, (p) => {
          setLastDbEvent({ table: 'tickets', action: 'INSERT', payload: p, occurredAt: Date.now() });
          const row = p.new as any;
          handleNewTicketEvent(row);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tickets' }, (p) => {
          setLastDbEvent({ table: 'tickets', action: 'UPDATE', payload: p, occurredAt: Date.now() });
          const ns = String((p.new as any).status).toLowerCase();
          const ps = String((p.old as any).status).toLowerCase();
          if (ns === 'new' || ps === 'new') scheduleFetchNewTicketsCountRef.current(450);
        })
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'tickets' }, (p) => {
          setLastDbEvent({ table: 'tickets', action: 'DELETE', payload: p, occurredAt: Date.now() });
          scheduleFetchNewTicketsCountRef.current(450);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, (p) => {
          setLastDbEvent({ table: 'conversations', action: p.eventType as any, payload: p, occurredAt: Date.now() });
          scheduleFetchInboxCountRef.current(400);
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            retryAttempt = 0;
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            scheduleRetry();
          }
        });

      // Phase 1 Scoped Realtime Broadcast channels (immune to WALRUS/RLS lag & scales across projects)
      const scoped = effectiveProjectIdsRef.current;
      const broadcastTopics =
        Array.isArray(scoped)
          ? scoped.slice(0, 10).map((pid) => getStaffProjectChannel(pid))
          : [STAFF_GLOBAL_CHANNEL];

      scopedBroadcastChannels = broadcastTopics.map((topic) =>
        supabase
          .channel(topic)
          .on('broadcast', { event: 'new_ticket' }, (msg) => {
            const payload = (msg?.payload || {}) as Partial<StaffNewTicketEventPayload>;
            setLastDbEvent({
              table: 'tickets',
              action: 'INSERT',
              payload: { new: payload },
              occurredAt: Date.now(),
            });
            handleNewTicketEvent(payload);
          })
          .on('broadcast', { event: 'customer_message' }, (msg) => {
            const payload = (msg?.payload || {}) as Partial<StaffCustomerMessageEventPayload>;
            scheduleFetchInboxCountRef.current(400);
            handleCustomerMessageEvent(payload);
          })
          .on('broadcast', { event: 'ticket_updated' }, (msg) => {
            const payload = (msg?.payload || {}) as Partial<StaffTicketUpdatedEventPayload>;
            handleHandoffOrTicketUpdateEvent(payload);
          })
          .on('broadcast', { event: 'handoff_updated' }, (msg) => {
            const payload = (msg?.payload || {}) as Partial<StaffTicketUpdatedEventPayload>;
            handleHandoffOrTicketUpdateEvent(payload);
          })
          .subscribe()
      );
    };

    const initTimer = setTimeout(() => {
      void fetchLogsRef.current();
      if (!hasInitialCountsRef.current) {
        void fetchNewTicketsCountRef.current();
        void fetchInboxCountRef.current();
      }
      scheduleFetchSlaBreachesRef.current(1200);
    }, 2200);

    void setupRealtimeChannels();

    const { data: { subscription: authSubscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) {
        void supabase.realtime.setAuth(session.access_token);
      }
    });

    const slaInterval = setInterval(() => { scheduleFetchSlaBreachesRef.current(0); }, 120_000);
    const firstLoadTimer = setTimeout(() => { isFirstLoad.current = false; }, 1500);

    return () => {
      cancelled = true;
      authSubscription.unsubscribe();
      cleanupChannels();
      if (retryTimer) clearTimeout(retryTimer);
      clearTimeout(initTimer);
      clearInterval(slaInterval); clearTimeout(firstLoadTimer);
      if (logsRefreshTimerRef.current) clearTimeout(logsRefreshTimerRef.current);
      if (slaRefreshTimerRef.current) clearTimeout(slaRefreshTimerRef.current);
      if (newTicketsCountTimerRef.current) clearTimeout(newTicketsCountTimerRef.current);
      if (inboxCountTimerRef.current) clearTimeout(inboxCountTimerRef.current);
    };
  }, [agentId, role, locale, projectScopeKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const unlockAudio = () => { void primeAudio().catch(() => {}); };
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio);
    return () => { window.removeEventListener('pointerdown', unlockAudio); window.removeEventListener('keydown', unlockAudio); };
  }, [primeAudio]);

  return useMemo(() => ({
    notifications, toasts, unreadCount, slaAlertCount, newTicketsCount, inboxCount, lastDbEvent, isMuted, soundMode, soundVoice,
    prefNewTicket, prefNewMessage, prefTransfer, prefSlaWarning, setSoundMode, setSoundVoice, updatePreference, testSound, toggleMute,
    markAsRead, markAllRead, clearNotifications, dismissToast, addToast
  }), [
    notifications, toasts, unreadCount, slaAlertCount, newTicketsCount, inboxCount, lastDbEvent, isMuted, soundMode, soundVoice,
    prefNewTicket, prefNewMessage, prefTransfer, prefSlaWarning, setSoundMode, setSoundVoice, updatePreference, testSound, toggleMute,
    markAsRead, markAllRead, clearNotifications, dismissToast, addToast
  ]);
}
