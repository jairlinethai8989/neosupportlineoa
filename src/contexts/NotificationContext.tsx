'use client';
import React, { createContext, useContext } from 'react';
import {
  useNotifications,
  AppNotification,
  ToastNotif,
  NotificationSoundMode,
  NotificationVoiceOption,
  SoundTestResult,
  RealtimeDbEvent,
} from '@/hooks/useNotifications';
import { useStaffLocale } from './StaffLocaleContext';
import { useAppContext } from './AppContext';

export type NotifTab = 'all' | 'unread' | 'sla';

interface NotificationContextValue {
  notifications: AppNotification[];
  toasts: ToastNotif[];
  unreadCount: number;
  slaAlertCount: number;
  markAsRead: (id: string) => void;
  markAllRead: () => void;
  clearNotifications: () => void;
  dismissToast: (id: string) => void;
  addToast: (toast: ToastNotif) => void;
  agentId: string | null;
  newTicketsCount: number;
  inboxCount: number;
  lastDbEvent: RealtimeDbEvent | null;
  isMuted: boolean;
  soundMode: NotificationSoundMode;
  soundVoice: NotificationVoiceOption;
  prefNewTicket: boolean;
  prefNewMessage: boolean;
  prefTransfer: boolean;
  prefSlaWarning: boolean;
  setSoundMode: (mode: NotificationSoundMode) => void;
  setSoundVoice: (voice: NotificationVoiceOption) => void;
  updatePreference: (key: string, value: boolean) => void;
  testSound: () => Promise<SoundTestResult>;
  toggleMute: () => void;
}

interface NotificationActionsContextValue {
  markAsRead: (id: string) => void;
  markAllRead: () => void;
  clearNotifications: () => void;
  dismissToast: (id: string) => void;
  addToast: (toast: ToastNotif) => void;
  setSoundMode: (mode: NotificationSoundMode) => void;
  setSoundVoice: (voice: NotificationVoiceOption) => void;
  updatePreference: (key: string, value: boolean) => void;
  testSound: () => Promise<SoundTestResult>;
  toggleMute: () => void;
}

const NotificationActionsContext = createContext<NotificationActionsContextValue>({
  markAsRead: () => {},
  markAllRead: () => {},
  clearNotifications: () => {},
  dismissToast: () => {},
  addToast: () => {},
  setSoundMode: () => {},
  setSoundVoice: () => {},
  updatePreference: () => {},
  testSound: async () => ({ ok: false, code: 'NO_AUDIO_CONTEXT', detail: 'Not initialized', hint: '' }),
  toggleMute: () => {},
});

const NotificationDbEventContext = createContext<RealtimeDbEvent | null>(null);

const NotificationContext = createContext<NotificationContextValue>({
  notifications: [],
  toasts: [],
  unreadCount: 0,
  slaAlertCount: 0,
  markAsRead: () => {},
  markAllRead: () => {},
  clearNotifications: () => {},
  dismissToast: () => {},
  addToast: () => {},
  agentId: null,
  newTicketsCount: 0,
  inboxCount: 0,
  lastDbEvent: null,
  isMuted: true,
  soundMode: 'beep',
  soundVoice: 'female',
  prefNewTicket: true,
  prefNewMessage: true,
  prefTransfer: true,
  prefSlaWarning: true,
  setSoundMode: () => {},
  setSoundVoice: () => {},
  updatePreference: () => {},
  testSound: async () => ({ ok: false, code: 'NO_AUDIO_CONTEXT', detail: 'Not initialized', hint: '' }),
  toggleMute: () => {},
});

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { authUserId, userProfile, initialCounts, effectiveProjectIds } = useAppContext();
  const fallbackProfileId =
    typeof userProfile?.id === 'string' && userProfile.id !== 'profile-bypass'
      ? userProfile.id
      : null;
  const agentId = authUserId || fallbackProfileId;

  const { locale } = useStaffLocale();
  const role = userProfile?.role || null;
  const notif = useNotifications(
    agentId,
    role,
    locale,
    userProfile,
    initialCounts,
    effectiveProjectIds
  );

  const actionsValue = React.useMemo<NotificationActionsContextValue>(() => ({
    markAsRead: notif.markAsRead,
    markAllRead: notif.markAllRead,
    clearNotifications: notif.clearNotifications,
    dismissToast: notif.dismissToast,
    addToast: notif.addToast,
    setSoundMode: notif.setSoundMode,
    setSoundVoice: notif.setSoundVoice,
    updatePreference: notif.updatePreference,
    testSound: notif.testSound,
    toggleMute: notif.toggleMute,
  }), [
    notif.markAsRead,
    notif.markAllRead,
    notif.clearNotifications,
    notif.dismissToast,
    notif.addToast,
    notif.setSoundMode,
    notif.setSoundVoice,
    notif.updatePreference,
    notif.testSound,
    notif.toggleMute,
  ]);

  const value = React.useMemo(() => ({
    ...notif,
    agentId
  }), [notif, agentId]);

  return (
    <NotificationActionsContext.Provider value={actionsValue}>
      <NotificationDbEventContext.Provider value={notif.lastDbEvent}>
        <NotificationContext.Provider value={value}>
          {children}
        </NotificationContext.Provider>
      </NotificationDbEventContext.Provider>
    </NotificationActionsContext.Provider>
  );
}

export function useNotificationContext() {
  return useContext(NotificationContext);
}

/**
 * Subscribe ONLY to stable notification actions (addToast, dismissToast, etc.)
 * without re-rendering when unread counts, toast lists, or realtime DB events change.
 */
export function useNotificationActions() {
  return useContext(NotificationActionsContext);
}

/**
 * Subscribe ONLY to the latest realtime DB event without re-rendering when
 * unread counts, toast lists, or audio preferences change.
 */
export function useNotificationDbEvent() {
  return useContext(NotificationDbEventContext);
}
