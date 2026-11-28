'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import liff from '@line/liff';
import type { ProjectPublicConfig } from '@/types/project';
import type { PortalPublicConfigBundle } from '@/lib/server/portalConfig';
import type { PortalSessionPayload } from '@/lib/auth/portalSession';

export interface LiffProfile {
  userId: string;
  displayName: string;
  pictureUrl?: string;
}

export interface PortalOrgOption {
  id: string;
  name: string;
  abbreviation?: string | null;
  project_id?: string | null;
}

export interface PortalCustomerSummary {
  id: string;
  display_name?: string | null;
  full_name?: string | null;
  organization_id?: string | null;
  department_id?: string | null;
  position_id?: string | null;
  project_id?: string | null;
  organizations?: { name?: string | null; abbreviation?: string | null } | null;
}

export interface LiffContextValue {
  profile: LiffProfile | null;
  idToken: string | null;
  isReady: boolean;
  error: string | null;
  projectConfig: ProjectPublicConfig | null;
  projectOrganizations: PortalOrgOption[];
  projectSubjectTypes: string[];
  customerData: PortalCustomerSummary | null;
  setCustomerData: (customer: PortalCustomerSummary | null) => void;
  login: () => void;
  logout: () => void;
  getIdToken: () => string | null;
  setMockLogin: (userId?: string, displayName?: string) => void;
}

export const canUseMockLogin =
  process.env.NODE_ENV !== 'production' ||
  process.env.NEXT_PUBLIC_ENABLE_LIFF_MOCK === 'true';

const PROJECT_CFG_CACHE_PREFIX = 'neo_portal_project_cfg_v1:';
const PROJECT_CFG_TTL_MS = 5 * 60 * 1000;
const PROFILE_SYNC_CACHE_PREFIX = 'neo_portal_profile_synced_v1:';
const PROFILE_SYNC_TTL_MS = 30 * 60 * 1000;

interface CachedProjectConfigPayload {
  project: ProjectPublicConfig;
  organizations: PortalOrgOption[];
  subjectTypes: string[];
  cachedAt: number;
}

// Module-level deduplication for liff.init() across React StrictMode & navigations
let initializedLiffId: string | null = null;
let pendingLiffInit: { liffId: string; promise: Promise<void> } | null = null;

async function ensureLiffInitialized(liffId: string): Promise<void> {
  if (initializedLiffId === liffId) return;
  if (pendingLiffInit && pendingLiffInit.liffId === liffId) {
    return pendingLiffInit.promise;
  }

  const initPromise = liff
    .init({ liffId })
    .then(() => {
      initializedLiffId = liffId;
    })
    .finally(() => {
      if (pendingLiffInit?.liffId === liffId) {
        pendingLiffInit = null;
      }
    });

  pendingLiffInit = { liffId, promise: initPromise };
  return initPromise;
}

function readCachedProjectConfig(cacheKey: string): CachedProjectConfigPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(`${PROJECT_CFG_CACHE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedProjectConfigPayload;
    if (!parsed?.project || typeof parsed.cachedAt !== 'number') return null;
    if (Date.now() - parsed.cachedAt > PROJECT_CFG_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedProjectConfig(
  cacheKey: string,
  payload: Omit<CachedProjectConfigPayload, 'cachedAt'>
) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(
      `${PROJECT_CFG_CACHE_PREFIX}${cacheKey}`,
      JSON.stringify({ ...payload, cachedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota / webview restrictions
  }
}

function wasRecentlySynced(syncKey: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = sessionStorage.getItem(`${PROFILE_SYNC_CACHE_PREFIX}${syncKey}`);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < PROFILE_SYNC_TTL_MS;
  } catch {
    return false;
  }
}

function markSyncedNow(syncKey: string) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(`${PROFILE_SYNC_CACHE_PREFIX}${syncKey}`, String(Date.now()));
  } catch {
    // Ignore storage restrictions
  }
}

function detectPortalContext(): { projectSlug: string | null; ticketId: string | null } {
  if (typeof window === 'undefined') {
    return { projectSlug: null, ticketId: null };
  }
  const params = new URLSearchParams(window.location.search);
  const projectSlug = params.get('project')?.trim() || null;
  const ticketMatch = /^\/portal\/tickets\/([^/?#]+)/.exec(window.location.pathname);
  const ticketId = ticketMatch?.[1] || null;
  return { projectSlug, ticketId };
}

function buildFallbackProjectConfig(liffId: string | null): ProjectPublicConfig {
  return {
    id: 'default-env-fallback',
    slug: 'default',
    name: 'Neo Support',
    code: 'NEO',
    organization_label: 'โรงพยาบาล',
    logo_url: null,
    primary_color: '#1d4ed8',
    line_liff_id: liffId,
    line_bot_id: process.env.NEXT_PUBLIC_LINE_BOT_ID?.trim() || null,
    is_default: true,
    is_active: true,
  };
}

export const PortalLiffContext = createContext<LiffContextValue | null>(null);

export function useLiffInternal(
  explicitProjectSlug?: string | null,
  options?: {
    disabled?: boolean;
    initialConfig?: PortalPublicConfigBundle | null;
    initialSession?: PortalSessionPayload | null;
  }
): LiffContextValue {
  const disabled = Boolean(options?.disabled);
  const initialConfig = options?.initialConfig ?? null;
  const initialSession = options?.initialSession ?? null;
  const pathname = usePathname();

  const canUseInitialSession = Boolean(initialSession?.lineUserId);
  const [isReady, setIsReady] = useState<boolean>(() => canUseInitialSession);
  const [profile, setProfile] = useState<LiffProfile | null>(() =>
    initialSession?.lineUserId
      ? {
          userId: initialSession.lineUserId,
          displayName: initialSession.displayName || 'คุณลูกค้า',
          pictureUrl: initialSession.pictureUrl || undefined,
        }
      : null
  );
  const [idToken, setIdToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projectConfig, setProjectConfig] = useState<ProjectPublicConfig | null>(
    () => initialConfig?.project ?? null
  );
  const [projectOrganizations, setProjectOrganizations] = useState<PortalOrgOption[]>(
    () => initialConfig?.organizations ?? []
  );
  const [projectSubjectTypes, setProjectSubjectTypes] = useState<string[]>(
    () => initialConfig?.subjectTypes ?? []
  );
  const [customerData, setCustomerData] = useState<PortalCustomerSummary | null>(null);

  const idTokenRef = useRef<string | null>(null);
  const loadedContextKeyRef = useRef<string | null>(null);
  const syncedKeyRef = useRef<string | null>(null);
  const initialConfigRef = useRef<PortalPublicConfigBundle | null>(initialConfig);
  const initialSessionRef = useRef<PortalSessionPayload | null>(initialSession);

  useEffect(() => {
    idTokenRef.current = idToken;
  }, [idToken]);

  // Background, non-blocking profile sync (throttled to once every 30 min per session)
  // Uses a dedicated API route instead of a Server Action so it NEVER blocks page loads or form submits.
  useEffect(() => {
    if (disabled || !profile?.userId || !projectConfig) return;
    const currentProfile = profile;
    const currentProjectId =
      projectConfig.id && projectConfig.id !== 'default-env-fallback'
        ? projectConfig.id
        : null;
    const syncKey = `${currentProfile.userId}:${currentProjectId || 'default'}`;

    if (syncedKeyRef.current === syncKey || wasRecentlySynced(syncKey)) {
      syncedKeyRef.current = syncKey;
      return;
    }

    const timer = window.setTimeout(() => {
      syncedKeyRef.current = syncKey;
      markSyncedNow(syncKey);

      void fetch('/api/portal/sync-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lineUserId: currentProfile.userId,
          idToken: idTokenRef.current,
          projectId: currentProjectId,
          projectSlug: projectConfig?.slug || null,
          displayName: currentProfile.displayName,
          pictureUrl: currentProfile.pictureUrl || null,
        }),
        keepalive: true,
      }).catch(() => {
        // Non-critical background metadata sync
      });
    }, 1500);

    return () => {
      window.clearTimeout(timer);
    };
  }, [disabled, profile, projectConfig]);

  useEffect(() => {
    if (disabled) return;
    let cancelled = false;

    const ctx = detectPortalContext();
    const slugToLoad = explicitProjectSlug ?? ctx.projectSlug;
    // Key by project slug (or ticketId only when slug is absent AND we haven't already loaded a project)
    const desiredContextKey = slugToLoad
      ? `slug:${slugToLoad}`
      : loadedContextKeyRef.current
        ? loadedContextKeyRef.current
        : ctx.ticketId
          ? `ticket:${ctx.ticketId}`
          : 'slug:default';

    // Already initialized for this project context — zero work on intra-portal navigation!
    if (loadedContextKeyRef.current === desiredContextKey && isReady) {
      return;
    }

    const initLiff = async () => {
      try {
        const cacheKey = slugToLoad || (ctx.ticketId ? `ticket:${ctx.ticketId}` : 'default');
        const cachedCfg = readCachedProjectConfig(cacheKey);
        const serverCfg = initialConfigRef.current;
        const serverCfgMatches = Boolean(
          serverCfg?.project &&
            (!slugToLoad || serverCfg.project.slug === slugToLoad) &&
            !ctx.ticketId
        );
        const effectivePreloadedCfg = cachedCfg
          ? cachedCfg
          : serverCfgMatches && serverCfg
            ? {
                project: serverCfg.project,
                organizations: serverCfg.organizations,
                subjectTypes: serverCfg.subjectTypes,
                cachedAt: Date.now(),
              }
            : null;
        const envDefaultLiffId = process.env.NEXT_PUBLIC_LIFF_ID?.trim() || null;

        if (effectivePreloadedCfg && !cancelled) {
          setProjectConfig(effectivePreloadedCfg.project);
          setProjectOrganizations(effectivePreloadedCfg.organizations);
          setProjectSubjectTypes(effectivePreloadedCfg.subjectTypes);
          if (serverCfgMatches && !cachedCfg) {
            writeCachedProjectConfig(cacheKey, {
              project: effectivePreloadedCfg.project,
              organizations: effectivePreloadedCfg.organizations,
              subjectTypes: effectivePreloadedCfg.subjectTypes,
            });
          }
        } else if (!slugToLoad && envDefaultLiffId && !cancelled) {
          // Optimistically seed default project config so UI and LIFF start immediately
          setProjectConfig((prev) => prev || buildFallbackProjectConfig(envDefaultLiffId));
        }

        const qs = new URLSearchParams();
        if (slugToLoad) qs.set('project', slugToLoad);
        if (!slugToLoad && ctx.ticketId) qs.set('ticketId', ctx.ticketId);
        const queryString = qs.toString();

        const fetchProjectConfig = async (): Promise<ProjectPublicConfig | null> => {
          try {
            const res = await fetch(
              `/api/portal/project-config${queryString ? `?${queryString}` : ''}`
            );
            if (!res.ok) return effectivePreloadedCfg?.project || null;
            const payload = (await res.json()) as {
              project?: ProjectPublicConfig;
              organizations?: PortalOrgOption[];
              subjectTypes?: string[];
            };
            if (!cancelled && payload.project) {
              const orgs = payload.organizations || [];
              const subjects = payload.subjectTypes || [];
              setProjectConfig(payload.project);
              setProjectOrganizations(orgs);
              setProjectSubjectTypes(subjects);
              writeCachedProjectConfig(cacheKey, {
                project: payload.project,
                organizations: orgs,
                subjectTypes: subjects,
              });
              return payload.project;
            }
            return payload.project || effectivePreloadedCfg?.project || null;
          } catch (cfgErr) {
            console.warn('Portal project-config fetch failed, using fallback:', cfgErr);
            return effectivePreloadedCfg?.project || null;
          }
        };

        // Determine if we can start liff.init() IN PARALLEL with project-config fetch
        const optimisticLiffId =
          effectivePreloadedCfg?.project?.line_liff_id || (!slugToLoad ? envDefaultLiffId : null);

        let resolvedProject: ProjectPublicConfig | null = effectivePreloadedCfg?.project || null;
        let activeLiffId = optimisticLiffId;

        // Instant-boot path: when a signed portal session cookie already hydrated profile
        // AND server/cached config matches this project, mark ready immediately (0ms)
        // and verify/hydrate LIFF token quietly in the background.
        const hasMatchingCookieSession = Boolean(
          initialSessionRef.current?.lineUserId &&
            (!slugToLoad ||
              !initialSessionRef.current.projectSlug ||
              initialSessionRef.current.projectSlug === slugToLoad)
        );
        if (hasMatchingCookieSession && optimisticLiffId && !cancelled) {
          loadedContextKeyRef.current = desiredContextKey;
          setIsReady(true);
        }

        if (optimisticLiffId) {
          // Run project-config fetch and liff.init() in parallel!
          // If config came fresh from Server Layout or <60s sessionStorage cache, skip blocking fetch.
          const isConfigAlreadyFresh =
            serverCfgMatches ||
            Boolean(cachedCfg && Date.now() - cachedCfg.cachedAt < 60_000);

          if (isConfigAlreadyFresh) {
            if (!serverCfgMatches) {
              void fetchProjectConfig();
            }
            await ensureLiffInitialized(optimisticLiffId);
          } else {
            const [fetchedProject] = await Promise.all([
              fetchProjectConfig(),
              ensureLiffInitialized(optimisticLiffId),
            ]);
            resolvedProject = fetchedProject || resolvedProject;
            const actualLiffId = resolvedProject?.line_liff_id || envDefaultLiffId;
            if (actualLiffId && actualLiffId !== optimisticLiffId) {
              activeLiffId = actualLiffId;
              await ensureLiffInitialized(actualLiffId);
            }
          }
        } else {
          resolvedProject = await fetchProjectConfig();
          activeLiffId = resolvedProject?.line_liff_id || envDefaultLiffId;
          if (!activeLiffId) {
            if (!cancelled) {
              setError('LIFF ID is missing in project settings or environment.');
              setIsReady(true);
            }
            return;
          }
          await ensureLiffInitialized(activeLiffId);
        }

        if (cancelled) return;

        if (liff.isLoggedIn()) {
          let rawToken: string | null = null;
          try {
            rawToken = liff.getIDToken() || null;
          } catch {
            rawToken = null;
          }
          idTokenRef.current = rawToken;
          setIdToken(rawToken);

          // Fast path: decoded ID token gives userId/name/picture SYNCHRONOUSLY (0ms)
          // avoiding a 300-800ms remote HTTP call to api.line.me/v2/profile.
          let decoded: { sub?: string; name?: string; picture?: string } | null = null;
          try {
            decoded = liff.getDecodedIDToken() as {
              sub?: string;
              name?: string;
              picture?: string;
            } | null;
          } catch {
            decoded = null;
          }

          if (decoded?.sub) {
            const fastProfile: LiffProfile = {
              userId: decoded.sub,
              displayName: decoded.name || 'คุณลูกค้า',
              pictureUrl: decoded.picture,
            };
            setProfile(fastProfile);
            loadedContextKeyRef.current = desiredContextKey;
            setIsReady(true);

            // If displayName was absent from ID token claims, hydrate in background
            if (!decoded.name) {
              void liff
                .getProfile()
                .then((p) => {
                  if (!cancelled && p?.userId) {
                    setProfile({
                      userId: p.userId,
                      displayName: p.displayName,
                      pictureUrl: p.pictureUrl,
                    });
                  }
                })
                .catch(() => {
                  // Keep fastProfile
                });
            }
            return;
          }

          // Fallback when decoded ID token is unavailable
          const p = await liff.getProfile();
          if (cancelled) return;
          setProfile({
            userId: p.userId,
            displayName: p.displayName,
            pictureUrl: p.pictureUrl,
          });
          loadedContextKeyRef.current = desiredContextKey;
          setIsReady(true);
          return;
        }

        if (liff.isInClient()) {
          liff.login();
          return;
        }

        loadedContextKeyRef.current = desiredContextKey;
        setIsReady(true);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        console.error('LIFF init error:', err);
        if (!cancelled) {
          setError('Failed to initialize LIFF: ' + message);
          setIsReady(true);
        }
      }
    };

    void initLiff();
    return () => {
      cancelled = true;
    };
  }, [disabled, explicitProjectSlug, pathname, isReady]);

  const login = useCallback(() => {
    if (!liff.isLoggedIn()) {
      liff.login();
    }
  }, []);

  const logout = useCallback(() => {
    if (liff.isLoggedIn()) {
      liff.logout();
      window.location.reload();
    }
  }, []);

  const getIdToken = useCallback(() => {
    if (idTokenRef.current) return idTokenRef.current;
    try {
      const fresh = liff.getIDToken() || null;
      if (fresh) idTokenRef.current = fresh;
      return fresh;
    } catch {
      return null;
    }
  }, []);

  const setMockLogin = useCallback(
    (userId = 'U_MOCK_ADMIN', displayName = 'Mock Test User') => {
      if (!canUseMockLogin) {
        setError('Mock login is disabled in production.');
        return;
      }
      setProfile({ userId, displayName });
      idTokenRef.current = null;
      setIdToken(null);
      setError(null);
      setIsReady(true);
    },
    []
  );

  return useMemo(
    () => ({
      profile,
      idToken,
      isReady,
      error,
      projectConfig,
      projectOrganizations,
      projectSubjectTypes,
      customerData,
      setCustomerData,
      login,
      logout,
      getIdToken,
      setMockLogin,
    }),
    [
      profile,
      idToken,
      isReady,
      error,
      projectConfig,
      projectOrganizations,
      projectSubjectTypes,
      customerData,
      login,
      logout,
      getIdToken,
      setMockLogin,
    ]
  );
}

export function PortalLiffProvider({
  children,
  initialConfig = null,
  initialSession = null,
}: {
  children: React.ReactNode;
  initialConfig?: PortalPublicConfigBundle | null;
  initialSession?: PortalSessionPayload | null;
}) {
  const value = useLiffInternal(undefined, { initialConfig, initialSession });
  return <PortalLiffContext.Provider value={value}>{children}</PortalLiffContext.Provider>;
}

export function useOptionalPortalLiffContext(): LiffContextValue | null {
  return useContext(PortalLiffContext);
}
