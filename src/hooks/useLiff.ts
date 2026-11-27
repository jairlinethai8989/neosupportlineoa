'use client';
import {
  canUseMockLogin,
  useLiffInternal,
  useOptionalPortalLiffContext,
  type LiffContextValue,
  type LiffProfile,
  type PortalCustomerSummary,
  type PortalOrgOption,
} from '@/contexts/PortalLiffContext';

export { canUseMockLogin };
export type { LiffContextValue, LiffProfile, PortalCustomerSummary, PortalOrgOption };

/**
 * Shared LIFF hook.
 * Inside /portal/* (wrapped by PortalLiffProvider), returns the persistent session
 * immediately with zero re-initialization across page navigations.
 * Outside PortalLiffProvider (or when an explicitProjectSlug is passed), falls back to local state.
 */
export function useLiff(explicitProjectSlug?: string | null): LiffContextValue {
  const shared = useOptionalPortalLiffContext();
  const useShared = Boolean(shared && !explicitProjectSlug);
  const fallback = useLiffInternal(explicitProjectSlug, { disabled: useShared });
  return useShared && shared ? shared : fallback;
}
