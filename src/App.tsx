import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  signOut,
  type User,
} from 'firebase/auth';
import { ArrowLeft, ChevronRight, Menu, Moon, Sun, X } from 'lucide-react';
import { auth } from './lib/firebase.ts';
import {
  deleteSiteRecord,
  ensureUserProfile,
  fetchUserSites,
  reserveSubdomain,
  saveNewSite,
  updateSiteContent,
  updateSiteDomainSettings,
  updateSiteOrganization,
  updateSitePublishState,
} from './lib/firestoreService.ts';
import { buildSingleFileHtml, compileSiteFiles } from './lib/siteCompiler.ts';
import { STARTER_TEMPLATES } from './lib/templates.ts';
import { makeSafeId, slugify } from './lib/validation.ts';
import {
  deleteSiteChatHistory,
  fetchChatThreadsFromDb,
  fetchSiteChatHistory,
  persistSiteChatMessages,
  readCachedSiteMessages,
} from './lib/chatStore.ts';
import {
  BASE_HOST_DOMAIN,
  HARDCODED_MODEL_ID,
  type NeonAccentId,
  type SiteBlock,
  type UserProfile,
  type WebsiteDocument,
} from './types.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { BrandMark } from './components/BrandMark.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { LandingView } from './components/LandingView.tsx';
import { LoggedInHome, type WorkspaceOption } from './components/LoggedInHome.tsx';
import { FloatingDock, type DockTab } from './components/FloatingDock.tsx';
import { ProjectsView } from './components/ProjectsView.tsx';
import { ChatsView, type ChatThreadSummary } from './components/ChatsView.tsx';
import {
  StudioView,
  type ChatAttachment,
  type GenerationStep,
  type StudioMessage,
} from './components/StudioView.tsx';
import { PublishSheet } from './components/PublishSheet.tsx';
import { AccountSheet } from './components/AccountSheet.tsx';
import { ConnectorsSheet } from './components/ConnectorsSheet.tsx';
import { PlansSheet } from './components/PlansSheet.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import {
  CREDIT_COST_BUILD,
  CREDIT_COST_EDIT,
  PLAN_STORAGE_KEY,
  consumeCredits,
  getCreditsRemaining,
  getCreditsUsedThisMonth,
  getPlanConfig,
  normalizePlanTier,
  type WorkspacePlanTier,
} from './lib/planLimits.ts';
import { getActiveConnectorsForPrompt } from './lib/siteIntegrations.ts';
import {
  loadProjectModulesLocal,
  saveProjectModulesLocal,
  type ProjectModules,
  type ValidationReport,
} from './lib/projectManifest.ts';

type Screen =
  | 'landing'
  | 'home'
  | 'projects'
  | 'chats'
  | 'studio'
  | 'analytics';

function createBlankDraft(): WebsiteDocument {
  const baseTemplate = STARTER_TEMPLATES[0];
  const blocks = baseTemplate.blocks().slice(0, 2);
  const compiled = compileSiteFiles({
    name: 'Untitled Site',
    description: 'Built with web2js.',
    accentId: 'cyan',
    darkTheme: false,
    blocks,
  });
  return {
    id: makeSafeId('site'),
    ownerId: 'local',
    name: 'Untitled Site',
    slug: slugify(`site-${Math.random().toString(36).slice(2, 6)}`),
    description: 'Built with web2js.',
    modelPreset: HARDCODED_MODEL_ID,
    themeAccent: 'cyan',
    darkTheme: false,
    status: 'draft',
    visibility: 'public',
    folder: '',
    customDomain: '',
    domainVerified: false,
    cloudflareProxied: true,
    blocksCount: blocks.length,
    blocks,
    htmlCode: compiled.htmlCode,
    cssCode: compiled.cssCode,
    jsCode: compiled.jsCode,
    viewsCount: 0,
    uniqueVisitors: 0,
  };
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function deriveProjectTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/^(generate|create|build|make|design)\s+(me\s+)?(a|an|the)?\s*/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  const words = (cleaned || prompt.trim() || 'New website').split(/\s+/).slice(0, 5).join(' ');
  const capped = words.length > 42 ? `${words.slice(0, 42).trim()}…` : words;
  return capped ? capped.charAt(0).toUpperCase() + capped.slice(1) : 'New website';
}

function loadChatThreads(uid: string): ChatThreadSummary[] {
  try {
    const raw = localStorage.getItem(`web2js_chats_${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ChatThreadSummary[]) : [];
  } catch {
    return [];
  }
}

function saveChatThreads(uid: string, list: ChatThreadSummary[]) {
  try {
    localStorage.setItem(`web2js_chats_${uid}`, JSON.stringify(list.slice(0, 40)));
  } catch {
    // Ignore storage quota errors
  }
}

const ACTIVE_JOB_STORAGE_KEY = 'web2js_active_job';
const ACTIVE_JOB_MAX_AGE_MS = 2 * 60 * 60 * 1000;

interface ActiveJobMeta {
  jobId: string;
  siteId: string;
  siteSlug: string;
  siteName: string;
  ownerId: string;
  prompt: string;
  isExistingSite: boolean;
  accent: NeonAccentId;
  darkTheme: boolean;
  startedAt: number;
}

function saveActiveJob(meta: ActiveJobMeta) {
  try {
    localStorage.setItem(ACTIVE_JOB_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage errors
  }
}

function loadActiveJob(): ActiveJobMeta | null {
  try {
    const raw = localStorage.getItem(ACTIVE_JOB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveJobMeta>;
    if (!parsed || typeof parsed.jobId !== 'string' || typeof parsed.siteId !== 'string') return null;
    if (typeof parsed.startedAt === 'number' && Date.now() - parsed.startedAt > ACTIVE_JOB_MAX_AGE_MS) {
      localStorage.removeItem(ACTIVE_JOB_STORAGE_KEY);
      return null;
    }
    return {
      jobId: parsed.jobId,
      siteId: parsed.siteId,
      siteSlug: typeof parsed.siteSlug === 'string' ? parsed.siteSlug : '',
      siteName: typeof parsed.siteName === 'string' ? parsed.siteName : 'Website',
      ownerId: typeof parsed.ownerId === 'string' ? parsed.ownerId : 'local',
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
      isExistingSite: Boolean(parsed.isExistingSite),
      accent: (parsed.accent || 'cyan') as NeonAccentId,
      darkTheme: Boolean(parsed.darkTheme),
      startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function clearActiveJob(expectedJobId?: string) {
  try {
    if (expectedJobId) {
      const current = loadActiveJob();
      if (current && current.jobId !== expectedJobId) return;
    }
    localStorage.removeItem(ACTIVE_JOB_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface GeneratedSitePayload {
  name: string;
  description: string;
  themeAccent: NeonAccentId;
  darkTheme: boolean;
  blocks?: SiteBlock[];
  htmlCode?: string;
  cssCode?: string;
  jsCode?: string;
}

interface CompletedGenerationPayload {
  site?: GeneratedSitePayload;
  modules?: ProjectModules;
  validation?: ValidationReport;
  reply?: string;
  highlights?: string[];
  error?: string;
  detail?: string;
}

async function pollGenerationJob(
  jobId: string,
  collectedSteps: GenerationStep[],
  onProgress: (steps: GenerationStep[]) => void
): Promise<CompletedGenerationPayload> {
  let lastProgressCount = collectedSteps.length;
  let transientErrors = 0;
  let notFoundRetries = 0;
  let pollAttempt = 0;
  const deadline = Date.now() + 240000;

  const sleepWithWake = (ms: number) =>
    new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('online', onWake);
        document.removeEventListener('visibilitychange', onVis);
        resolve();
      };
      const onWake = () => done();
      const onVis = () => {
        if (document.visibilityState === 'visible') done();
      };
      const timer = setTimeout(done, ms);
      window.addEventListener('online', onWake, { once: true });
      document.addEventListener('visibilitychange', onVis);
    });

  while (Date.now() < deadline) {
    let statusData: {
      status: 'running' | 'complete' | 'error';
      progress?: Array<{ stage: string; detail: string }>;
      result?: CompletedGenerationPayload;
      error?: string;
      detail?: string;
    };
    try {
      const pollRes = await fetch(`/api/generate/status/${encodeURIComponent(jobId)}`, {
        cache: 'no-store',
      });
      if (pollRes.status === 404) {
        notFoundRetries += 1;
        if (notFoundRetries <= 2) {
          await sleepWithWake(1200 * notFoundRetries);
          continue;
        }
        const fatal = new Error('Your build session expired or was interrupted by a restart. Please tap Retry.');
        (fatal as Error & { fatalJobError?: boolean; jobNotFound?: boolean }).fatalJobError = true;
        (fatal as Error & { fatalJobError?: boolean; jobNotFound?: boolean }).jobNotFound = true;
        throw fatal;
      }
      if (!pollRes.ok) {
        throw new Error(`Status check returned ${pollRes.status}`);
      }
      statusData = (await pollRes.json()) as typeof statusData;
      transientErrors = 0;
      notFoundRetries = 0;
      pollAttempt += 1;
    } catch (pollErr) {
      if ((pollErr as Error & { fatalJobError?: boolean })?.fatalJobError) {
        throw pollErr;
      }
      transientErrors += 1;
      if (transientErrors >= 30) {
        throw new Error(
          'Still having trouble reaching the server — your build keeps running in the background and will restore automatically once you reconnect.'
        );
      }
      await sleepWithWake(Math.min(8000, 2800 + transientErrors * 600));
      continue;
    }

    if (Array.isArray(statusData.progress) && statusData.progress.length > lastProgressCount) {
      for (let i = lastProgressCount; i < statusData.progress.length; i++) {
        collectedSteps.push(statusData.progress[i]);
      }
      lastProgressCount = statusData.progress.length;
      onProgress([...collectedSteps]);
    }

    if (statusData.status === 'complete' && statusData.result) {
      return statusData.result;
    }
    if (statusData.status === 'error') {
      const fatal = new Error(statusData.error || statusData.detail || 'Generation error');
      (fatal as Error & { fatalJobError?: boolean }).fatalJobError = true;
      throw fatal;
    }

    // Gentle adaptive backoff keeps Cloudflare D1 read usage very low while still feeling responsive.
    const baseDelay = pollAttempt < 3 ? 2500 : pollAttempt < 8 ? 3800 : 5200;
    const delay =
      typeof document !== 'undefined' && document.visibilityState !== 'visible'
        ? Math.max(baseDelay, 8000)
        : baseDelay;
    await sleepWithWake(delay);
  }

  throw new Error('This build is taking longer than expected — keep this tab open or check back shortly to restore it.');
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('web2js_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [screen, setScreen] = useState<Screen>('landing');
  const [menuOpen, setMenuOpen] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'signup' | 'signin'>('signup');
  const [authSubtitle, setAuthSubtitle] = useState<string | null>(null);

  const [pendingPrompt, setPendingPrompt] = useState<{
    prompt: string;
    accent: NeonAccentId;
    darkTheme: boolean;
  } | null>(null);

  const [sites, setSites] = useState<WebsiteDocument[]>([]);
  const [sitesLoading, setSitesLoading] = useState(false);
  const [activeSite, setActiveSite] = useState<WebsiteDocument>(() => createBlankDraft());
  const [savedSiteIds, setSavedSiteIds] = useState<Set<string>>(new Set());
  const [isDirty, setIsDirty] = useState(false);

  const [publishSheetOpen, setPublishSheetOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [connectorsSheetOpen, setConnectorsSheetOpen] = useState(false);
  const [connectorsInitialTab, setConnectorsInitialTab] = useState<'home' | 'all' | 'analytics' | 'seo'>('home');
  const [prefillStudioPrompt, setPrefillStudioPrompt] = useState<string | null>(null);
  const [plansSheetOpen, setPlansSheetOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<WorkspacePlanTier>(() => {
    try {
      return normalizePlanTier(localStorage.getItem(PLAN_STORAGE_KEY));
    } catch {
      return 'free';
    }
  });
  const [creditsUsedToday, setCreditsUsedToday] = useState<number>(0);
  const [customWorkspaces, setCustomWorkspaces] = useState<WorkspaceOption[]>(() => {
    try {
      const raw = localStorage.getItem('web2js_workspaces_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) return parsed as WorkspaceOption[];
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('default');

  const [chatThreads, setChatThreads] = useState<ChatThreadSummary[]>([]);
  const [studioMessages, setStudioMessages] = useState<StudioMessage[]>([
    {
      id: 'init',
      role: 'assistant',
      text: "Hey! Tell me what kind of website you'd like to build or change, and I'll put together a live preview you can edit and publish.",
      timestamp: nowTimeLabel(),
    },
  ]);

  const [generating, setGenerating] = useState(false);
  const [liveProgress, setLiveProgress] = useState<GenerationStep[]>([]);
  const [homeOverlayOpen, setHomeOverlayOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeJobPollRef = useRef<string | null>(null);
  const savedSiteIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    savedSiteIdsRef.current = savedSiteIds;
  }, [savedSiteIds]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('web2js_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  const syncPublishedPreview = useCallback(async (site: WebsiteDocument) => {
    if (site.status !== 'published') return;
    const singleHtml = buildSingleFileHtml(site.htmlCode, site.cssCode, site.jsCode, site.slug);
    await fetch('/api/sites/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteId: site.id,
        slug: site.slug,
        name: site.name,
        html: singleHtml,
        customDomain: site.customDomain || '',
        visibility: site.visibility || 'public',
      }),
    }).catch(() => undefined);
  }, []);

  const loadSites = useCallback(async (uid: string) => {
    setSitesLoading(true);
    try {
      const list = await fetchUserSites(uid);
      setSites(list);
      setSavedSiteIds(new Set(list.map((s) => s.id)));
    } catch (err) {
      console.error('Failed to fetch user sites:', err);
    } finally {
      setSitesLoading(false);
    }
  }, []);

  const recordChatThread = useCallback(
    (uid: string, siteId: string, title: string, lastPrompt: string) => {
      setChatThreads((prev) => {
        const next: ChatThreadSummary[] = [
          {
            id: siteId,
            siteId,
            title,
            lastPrompt,
            updatedAt: nowTimeLabel(),
          },
          ...prev.filter((t) => t.siteId !== siteId),
        ];
        saveChatThreads(uid, next);
        return next;
      });
    },
    []
  );
  const applyCompletedGeneration = useCallback(
    async ({
      completed,
      workingDoc,
      prompt,
      targetUser,
      collectedSteps,
      draftSavedPromise,
      restored,
    }: {
      completed: CompletedGenerationPayload;
      workingDoc: WebsiteDocument;
      prompt: string;
      targetUser: User | null;
      collectedSteps: GenerationStep[];
      draftSavedPromise?: Promise<boolean> | null;
      restored?: boolean;
    }) => {
      const hasCustomCode = Boolean(completed?.site?.htmlCode && completed.site.htmlCode.length > 40);
      const hasBlocks = Boolean(completed?.site?.blocks && completed.site.blocks.length > 0);
      if (!completed?.site || (!hasCustomCode && !hasBlocks)) {
        throw new Error(
          completed?.error || 'Could not generate working code. Please try rephrasing your prompt.'
        );
      }

      const generated = completed.site;
      const blocks = Array.isArray(generated.blocks) ? generated.blocks : [];
      const compiled = hasCustomCode
        ? {
            htmlCode: generated.htmlCode!,
            cssCode: generated.cssCode || '',
            jsCode: generated.jsCode || '',
          }
        : compileSiteFiles({
            name: generated.name,
            description: generated.description,
            accentId: generated.themeAccent,
            darkTheme: generated.darkTheme,
            blocks,
          });

      const nextDoc: WebsiteDocument = {
        ...workingDoc,
        name: generated.name,
        slug: workingDoc.slug || slugify(generated.name),
        description: generated.description,
        themeAccent: generated.themeAccent,
        darkTheme: generated.darkTheme,
        blocksCount: blocks.length,
        blocks,
        htmlCode: compiled.htmlCode,
        cssCode: compiled.cssCode,
        jsCode: compiled.jsCode,
      };

      setActiveSite(nextDoc);
      setSites((prev) => [nextDoc, ...prev.filter((s) => s.id !== nextDoc.id)]);
      setIsDirty(true);

      if (completed.modules) {
        saveProjectModulesLocal(nextDoc.id, completed.modules);
      }

      if (nextDoc.status === 'published' && nextDoc.slug) {
        void syncPublishedPreview(nextDoc);
      }

      if (targetUser) {
        recordChatThread(targetUser.uid, nextDoc.id, nextDoc.name, prompt);
        if (targetUser.emailVerified) {
          try {
            const draftWasSaved = draftSavedPromise ? await draftSavedPromise : false;
            if (draftWasSaved || savedSiteIdsRef.current.has(nextDoc.id)) {
              await updateSiteContent(nextDoc);
            } else {
              await saveNewSite(nextDoc);
              setSavedSiteIds((prev) => new Set(prev).add(nextDoc.id));
              await reserveSubdomain(nextDoc.slug, nextDoc.id, targetUser.uid).catch(
                () => undefined
              );
            }
            await loadSites(targetUser.uid);
            setIsDirty(false);
          } catch (saveErr) {
            console.error('Auto-save after generation failed:', saveErr);
          }
        }
      }

      const valScore = completed.validation?.score;
      const assistantMsg: StudioMessage = {
        id: makeSafeId('asst'),
        role: 'assistant',
        stepSummary: restored
          ? 'Restored completed build'
          : typeof valScore === 'number'
          ? `Built & validated (${valScore}%)`
          : 'Website ready',
        progressSteps: collectedSteps,
        text:
          completed?.reply ||
          `All done! I put together "${generated.name}" for you. Take a look at the preview and tell me anything you'd like to adjust.`,
        highlights: completed?.highlights,
        showPreviewCard: true,
        timestamp: nowTimeLabel(),
      };
      setStudioMessages((prev) => [...prev, assistantMsg]);
      void persistSiteChatMessages({
        siteId: nextDoc.id,
        siteSlug: nextDoc.slug,
        ownerId: targetUser?.uid || nextDoc.ownerId || 'public',
        messages: [assistantMsg],
      });
      setStatusMessage(
        restored ? `Restored "${generated.name}"` : `Ready: "${generated.name}"`
      );
      return nextDoc;
    },
    [loadSites, recordChatThread, syncPublishedPreview]
  );

  const resumeSavedJob = useCallback(
    async (
      meta: ActiveJobMeta,
      targetUser: User | null,
      fallbackDoc?: WebsiteDocument | null
    ) => {
      if (activeJobPollRef.current === meta.jobId) return;
      activeJobPollRef.current = meta.jobId;

      const workingDoc: WebsiteDocument =
        fallbackDoc || {
          id: meta.siteId,
          ownerId: targetUser?.uid || meta.ownerId || 'local',
          name: meta.siteName || deriveProjectTitle(meta.prompt || 'Recovered Website'),
          slug: meta.siteSlug || slugify(`${meta.siteName || 'site'}-${meta.siteId.slice(-4)}`),
          description: meta.prompt.slice(0, 140) || 'Built with web2js.',
          modelPreset: HARDCODED_MODEL_ID,
          themeAccent: meta.accent || 'cyan',
          darkTheme: Boolean(meta.darkTheme),
          status: 'draft',
          visibility: 'public',
          folder: '',
          customDomain: '',
          domainVerified: false,
          cloudflareProxied: true,
          blocksCount: 0,
          blocks: [],
          htmlCode: '',
          cssCode: '',
          jsCode: '',
          viewsCount: 0,
          uniqueVisitors: 0,
        };

      setActiveSite(workingDoc);
      setSites((prev) => (prev.some((s) => s.id === workingDoc.id) ? prev : [workingDoc, ...prev]));
      setGenerating(true);
      setErrorMessage(null);
      setStatusMessage('Reconnected to your background build...');
      setLiveProgress([
        {
          stage: 'Reconnecting to build',
          detail: 'Checking your background generation so nothing is lost.',
        },
      ]);
      setScreen('studio');

      const collectedSteps: GenerationStep[] = [];
      try {
        const completed = await pollGenerationJob(meta.jobId, collectedSteps, (steps) => {
          setLiveProgress(steps);
        });
        await applyCompletedGeneration({
          completed,
          workingDoc,
          prompt: meta.prompt || `Restore ${workingDoc.name}`,
          targetUser,
          collectedSteps,
          restored: true,
        });
        clearActiveJob(meta.jobId);
      } catch (err) {
        const errFlags = err as Error & { fatalJobError?: boolean; jobNotFound?: boolean };
        const isFatal = Boolean(errFlags?.fatalJobError);
        const isStaleNotFound = Boolean(errFlags?.jobNotFound);
        const msg = err instanceof Error ? err.message : 'Could not resume your build right now.';
        if (isFatal) {
          clearActiveJob(meta.jobId);
        }
        // Silently discard expired auto-resume entries instead of showing a scary error card on reload.
        if (isStaleNotFound) {
          setStatusMessage(null);
          return;
        }
        const resumeErrMsg: StudioMessage = {
          id: makeSafeId('err'),
          role: 'assistant',
          text: isFatal ? 'Build unsuccessful' : 'Waiting to reconnect',
          isError: true,
          errorDetail: msg,
          retryPrompt: meta.prompt || undefined,
          timestamp: nowTimeLabel(),
        };
        setStudioMessages((prev) => [...prev, resumeErrMsg]);
        void persistSiteChatMessages({
          siteId: workingDoc.id,
          siteSlug: workingDoc.slug,
          ownerId: targetUser?.uid || workingDoc.ownerId || 'public',
          messages: [resumeErrMsg],
        });
        setErrorMessage(msg);
      } finally {
        activeJobPollRef.current = null;
        setGenerating(false);
        setLiveProgress([]);
      }
    },
    [applyCompletedGeneration]
  );

  const checkLatestBackendJobForSite = useCallback(
    async (site: WebsiteDocument, targetUser: User | null) => {
      if (generating || activeJobPollRef.current) return;
      try {
        const params = new URLSearchParams({
          siteId: site.id,
          ...(site.slug ? { siteSlug: site.slug } : {}),
        });
        const res = await fetch(`/api/generate/latest?${params.toString()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          found?: boolean;
          jobId?: string;
          status?: 'running' | 'complete' | 'error';
          result?: CompletedGenerationPayload;
          progress?: GenerationStep[];
        };
        if (!data.found || !data.jobId) return;
        if (data.status === 'complete' && data.result) {
          await applyCompletedGeneration({
            completed: data.result,
            workingDoc: site,
            prompt: site.description || `Build ${site.name}`,
            targetUser,
            collectedSteps: Array.isArray(data.progress) ? data.progress : [],
            restored: true,
          });
          clearActiveJob(data.jobId);
        } else if (data.status === 'running') {
          const meta: ActiveJobMeta = {
            jobId: data.jobId,
            siteId: site.id,
            siteSlug: site.slug,
            siteName: site.name,
            ownerId: targetUser?.uid || site.ownerId,
            prompt: site.description || '',
            isExistingSite: false,
            accent: site.themeAccent,
            darkTheme: site.darkTheme,
            startedAt: Date.now(),
          };
          saveActiveJob(meta);
          void resumeSavedJob(meta, targetUser, site);
        }
      } catch {
        // Ignore silent recovery check errors
      }
    },
    [applyCompletedGeneration, generating, resumeSavedJob]
  );
  const runGeneration = useCallback(
    async (
      prompt: string,
      accent: NeonAccentId,
      siteDarkTheme: boolean,
      targetUser: User | null,
      existingSite?: WebsiteDocument | null,
      attachments?: ChatAttachment[]
    ) => {
      const planConfig = getPlanConfig(selectedPlan);
      const ownerId = targetUser?.uid || 'local';
      const creditCost = existingSite ? CREDIT_COST_EDIT : CREDIT_COST_BUILD;
      const usedNow = getCreditsUsedThisMonth(ownerId);
      const remaining = getCreditsRemaining(selectedPlan, usedNow);

      if (remaining < creditCost) {
        setCreditsUsedToday(usedNow);
        setErrorMessage(
          `This ${existingSite ? 'edit' : 'build'} needs ${creditCost} ${creditCost === 1 ? 'credit' : 'credits'}, and you have ${remaining} left on the ${planConfig.name} plan this month. Upgrade or add a credit pack to continue.`
        );
        setPlansSheetOpen(true);
        return;
      }

      if (!existingSite && planConfig.maxProjects !== null && sites.length >= planConfig.maxProjects) {
        setErrorMessage(
          `You've reached the ${planConfig.maxProjects}-project limit on the ${planConfig.name} plan. Delete a project or upgrade to create more.`
        );
        setPlansSheetOpen(true);
        return;
      }

      // Immediately consume weighted credits (3 for a full build, 1 for a follow-up edit)
      const nextUsed = consumeCredits(ownerId, creditCost);
      setCreditsUsedToday(nextUsed);

      // Immediately create and show the draft project & chat thread before files return
      let workingDoc: WebsiteDocument;
      let isNewDraft = false;

      if (existingSite && existingSite.ownerId === ownerId) {
        workingDoc = existingSite;
      } else {
        isNewDraft = true;
        const tempName = deriveProjectTitle(prompt);
        const shortSuffix = Math.random().toString(36).slice(2, 6);
        workingDoc = {
          id: makeSafeId('site'),
          ownerId,
          name: tempName,
          slug: slugify(`${tempName}-${shortSuffix}`),
          description: prompt.slice(0, 140),
          modelPreset: HARDCODED_MODEL_ID,
          themeAccent: accent,
          darkTheme: siteDarkTheme,
          status: 'draft',
          visibility: 'public',
          folder: '',
          customDomain: '',
          domainVerified: false,
          cloudflareProxied: true,
          blocksCount: 0,
          blocks: [],
          htmlCode: '',
          cssCode: '',
          jsCode: '',
          viewsCount: 0,
          uniqueVisitors: 0,
        };
      }

      setActiveSite(workingDoc);
      setIsDirty(true);

      let draftSavedPromise: Promise<boolean> | null = null;
      if (isNewDraft) {
        setSites((prev) => [workingDoc, ...prev.filter((s) => s.id !== workingDoc.id)]);
        if (targetUser) {
          recordChatThread(targetUser.uid, workingDoc.id, workingDoc.name, prompt);
          if (targetUser.emailVerified) {
            const draftSnapshot = workingDoc;
            draftSavedPromise = (async () => {
              try {
                await saveNewSite(draftSnapshot);
                setSavedSiteIds((prev) => new Set(prev).add(draftSnapshot.id));
                await reserveSubdomain(draftSnapshot.slug, draftSnapshot.id, targetUser.uid).catch(
                  () => undefined
                );
                return true;
              } catch (saveErr) {
                console.error('Initial draft save failed:', saveErr);
                return false;
              }
            })();
          }
        }
        const userMsg: StudioMessage = {
          id: makeSafeId('msg'),
          role: 'user',
          text: prompt,
          attachments: attachments && attachments.length > 0 ? attachments : undefined,
          timestamp: nowTimeLabel(),
        };
        setStudioMessages([userMsg]);
        void persistSiteChatMessages({
          siteId: workingDoc.id,
          siteSlug: workingDoc.slug,
          ownerId: targetUser?.uid || workingDoc.ownerId || 'public',
          messages: [userMsg],
        });
      } else {
        if (targetUser) {
          recordChatThread(targetUser.uid, workingDoc.id, workingDoc.name, prompt);
        }
        const userMsg: StudioMessage = {
          id: makeSafeId('msg'),
          role: 'user',
          text: prompt,
          attachments: attachments && attachments.length > 0 ? attachments : undefined,
          timestamp: nowTimeLabel(),
        };
        setStudioMessages((prev) => [...prev, userMsg]);
        void persistSiteChatMessages({
          siteId: workingDoc.id,
          siteSlug: workingDoc.slug,
          ownerId: targetUser?.uid || workingDoc.ownerId || 'public',
          messages: [userMsg],
        });
      }

      setGenerating(true);
      setLiveProgress([
        {
          stage: existingSite ? 'Reading your request' : 'Getting started',
          detail: existingSite
            ? "Got it — I'm looking over your current site and planning the updates."
            : "Created your draft project and chat — now sketching out your website.",
        },
      ]);
      setErrorMessage(null);
      setStatusMessage(null);
      setScreen('studio');

      const collectedSteps: GenerationStep[] = [];
      const activeConnectors = getActiveConnectorsForPrompt();

      let activeJobId: string | null = null;
      try {
        const requestBody = JSON.stringify({
          prompt,
          siteId: workingDoc.id,
          siteSlug: workingDoc.slug,
          ...(existingSite ? { preferredAccent: accent, darkTheme: siteDarkTheme } : {}),
          ...(activeConnectors.length > 0 ? { connectors: activeConnectors } : {}),
          ...(attachments && attachments.length > 0
            ? {
                attachments: attachments.map((a) => ({
                  id: a.id,
                  name: a.name,
                  kind: a.kind,
                  mimeType: a.mimeType,
                  ...(a.kind === 'image' && a.dataUrl ? { dataUrl: a.dataUrl } : {}),
                  ...(a.kind === 'file' && a.textContent ? { textContent: a.textContent } : {}),
                })),
              }
            : {}),
          ...(existingSite ? (() => {
            const savedMods = loadProjectModulesLocal(existingSite.id);
            return savedMods ? { projectModules: savedMods } : {};
          })() : {}),
          ...(existingSite && existingSite.htmlCode.trim().length > 40
            ? {
                existingCode: {
                  name: existingSite.name,
                  description: existingSite.description,
                  htmlCode: existingSite.htmlCode.slice(0, 140000),
                  cssCode: existingSite.cssCode.slice(0, 58000),
                  jsCode: existingSite.jsCode.slice(0, 118000),
                },
              }
            : existingSite && existingSite.blocks.length >= 2
            ? {
                existingSite: {
                  name: existingSite.name,
                  description: existingSite.description,
                  blocks: existingSite.blocks.map((b) => ({
                    type: b.type,
                    heading: b.heading,
                    subheading: b.subheading,
                  })),
                },
              }
            : {}),
        });

        const startRes = await fetch('/api/generate/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: requestBody,
        });

        if (!startRes.ok) {
          const errJson = (await startRes.json().catch(() => ({}))) as { error?: string; detail?: string };
          throw new Error(errJson.error || errJson.detail || `Generation failed (${startRes.status}).`);
        }

        const { jobId } = (await startRes.json()) as { jobId?: string };
        if (!jobId) {
          throw new Error('Could not start website build job. Please try again.');
        }

        activeJobId = jobId;
        activeJobPollRef.current = jobId;
        saveActiveJob({
          jobId,
          siteId: workingDoc.id,
          siteSlug: workingDoc.slug,
          siteName: workingDoc.name,
          ownerId,
          prompt,
          isExistingSite: Boolean(existingSite),
          accent,
          darkTheme: siteDarkTheme,
          startedAt: Date.now(),
        });

        const completed = await pollGenerationJob(jobId, collectedSteps, (steps) => {
          setLiveProgress(steps);
        });

        await applyCompletedGeneration({
          completed,
          workingDoc,
          prompt,
          targetUser,
          collectedSteps,
          draftSavedPromise,
        });
        clearActiveJob(jobId);
      } catch (err) {
        const isFatal = Boolean((err as Error & { fatalJobError?: boolean })?.fatalJobError);
        const rawErr =
          err instanceof Error ? err.message : 'Network error while reaching the generator backend.';
        const errText = /^(Load failed|Failed to fetch|NetworkError)/i.test(rawErr)
          ? 'Connection dropped — your build keeps running in the background. Keep this page open or reopen the project once you reconnect to restore it.'
          : rawErr;
        if (isFatal && activeJobId) {
          clearActiveJob(activeJobId);
        }
        const errMsg: StudioMessage = {
          id: makeSafeId('err'),
          role: 'assistant',
          text: activeJobId && !isFatal ? 'Connection interrupted' : 'Build unsuccessful',
          isError: true,
          errorDetail: errText,
          retryPrompt: prompt,
          timestamp: nowTimeLabel(),
        };
        setStudioMessages((prev) => [...prev, errMsg]);
        void persistSiteChatMessages({
          siteId: workingDoc.id,
          siteSlug: workingDoc.slug,
          ownerId: targetUser?.uid || workingDoc.ownerId || 'public',
          messages: [errMsg],
        });
        setErrorMessage(errText);
      } finally {
        if (activeJobId && activeJobPollRef.current === activeJobId) {
          activeJobPollRef.current = null;
        }
        setGenerating(false);
        setLiveProgress([]);
      }
    },
    [applyCompletedGeneration, recordChatThread, selectedPlan, sites.length]
  );

  // Firebase auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          const prof = await ensureUserProfile(nextUser);
          setProfile(prof);
        } catch (err) {
          console.error('Profile sync error:', err);
        }
        setCreditsUsedToday(getCreditsUsedThisMonth(nextUser.uid));
        const localThreads = loadChatThreads(nextUser.uid);
        setChatThreads(localThreads);
        void fetchChatThreadsFromDb(nextUser.uid).then((remoteThreads) => {
          if (!remoteThreads || remoteThreads.length === 0) return;
          setChatThreads((prev) => {
            const byId = new Map<string, ChatThreadSummary>();
            for (const t of prev) byId.set(t.siteId, t);
            for (const t of remoteThreads) {
              if (!byId.has(t.siteId)) byId.set(t.siteId, t);
            }
            const merged = [...byId.values()];
            saveChatThreads(nextUser.uid, merged);
            return merged;
          });
        });
        await loadSites(nextUser.uid);
        setActiveSite((prev) =>
          prev.ownerId === 'local' ? { ...prev, ownerId: nextUser.uid } : prev
        );
        setScreen((prev) => (prev === 'landing' ? 'home' : prev));
      } else {
        setProfile(null);
        setSites([]);
        setChatThreads([]);
        setCreditsUsedToday(0);
        setSavedSiteIds(new Set());
        setScreen('landing');
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadSites]);

  // Auto-resume any interrupted background build after reload, login, or reconnecting online
  useEffect(() => {
    if (!authReady || !user || sitesLoading) return;
    const tryResume = () => {
      if (generating || activeJobPollRef.current) return;
      const saved = loadActiveJob();
      if (!saved) return;
      if (saved.ownerId && saved.ownerId !== 'local' && saved.ownerId !== user.uid) return;
      const match = sites.find((s) => s.id === saved.siteId) || null;
      void resumeSavedJob(saved, user, match);
    };
    tryResume();
    window.addEventListener('online', tryResume);
    return () => window.removeEventListener('online', tryResume);
  }, [authReady, generating, resumeSavedJob, sites, sitesLoading, user]);

  // Execute queued prompt immediately after signing in
  useEffect(() => {
    if (!user || !pendingPrompt) return;
    const queued = pendingPrompt;
    setPendingPrompt(null);
    setAuthSubtitle(null);
    setAuthModalOpen(false);
    void runGeneration(queued.prompt, queued.accent, queued.darkTheme, user, null);
  }, [user, pendingPrompt, runGeneration]);

  function openAuth(mode: 'signup' | 'signin', subtitle?: string) {
    setAuthInitialMode(mode);
    setAuthSubtitle(subtitle ?? null);
    setMenuOpen(false);
    setAuthModalOpen(true);
  }

  // Prompt-first sign-in gate
  function handleRequestGenerate(prompt: string, accent: NeonAccentId) {
    if (!user) {
      setPendingPrompt({ prompt, accent, darkTheme: darkMode });
      openAuth(
        'signup',
        'Create a free account or log in to generate and save your website.'
      );
      return;
    }
    void runGeneration(prompt, accent, darkMode, user, null);
  }

  function handleOpenBlankStudio() {
    if (!user) {
      openAuth('signup', 'Create a free account or log in to open the web2js studio.');
      return;
    }
    const planConfig = getPlanConfig(selectedPlan);
    if (planConfig.maxProjects !== null && sites.length >= planConfig.maxProjects) {
      setErrorMessage(
        `You've reached the ${planConfig.maxProjects}-project limit on the ${planConfig.name} plan. Delete a project or upgrade to create more.`
      );
      setPlansSheetOpen(true);
      return;
    }
    const next = createBlankDraft();
    next.ownerId = user.uid;
    setActiveSite(next);
    setSites((prev) => [next, ...prev.filter((s) => s.id !== next.id)]);
    recordChatThread(user.uid, next.id, next.name, 'Started a blank workspace');
    setIsDirty(false);
    const initMsg: StudioMessage = {
      id: makeSafeId('init'),
      role: 'assistant',
      text: "Fresh workspace ready! Tell me what you'd like to build, or tap + to upload images and files.",
      timestamp: nowTimeLabel(),
    };
    setStudioMessages([initMsg]);
    void persistSiteChatMessages({
      siteId: next.id,
      siteSlug: next.slug,
      ownerId: user.uid,
      messages: [initMsg],
    });
    setScreen('studio');
  }

  function openSiteWithChat(site: WebsiteDocument) {
    setActiveSite(site);
    setIsDirty(false);
    setStatusMessage(null);
    setErrorMessage(null);
    const hasSiteContent = site.blocks.length > 0 || site.htmlCode.trim().length > 100;
    const fallbackMessage: StudioMessage = {
      id: makeSafeId('open'),
      role: 'assistant',
      stepSummary: hasSiteContent ? 'Website ready' : 'Draft ready — send a prompt to build',
      text: hasSiteContent
        ? `I opened "${site.name}" for you. Tell me what you'd like to update, or jump into Preview and Publish below.`
        : `I opened your draft "${site.name}". Send a prompt or attach files below to build it now.`,
      showPreviewCard: hasSiteContent,
      timestamp: nowTimeLabel(),
    };
    const cached = readCachedSiteMessages(site.id);
    setStudioMessages(cached.length > 0 ? cached : [fallbackMessage]);
    setScreen('studio');
    // Single-read fetch from D1 (deduped per site per session in chatStore.ts).
    void fetchSiteChatHistory(site.id, site.slug).then((history) => {
      if (history.length > 0) {
        setStudioMessages(history);
      }
    });
  }

  function handleUpdateSite(updater: (prev: WebsiteDocument) => WebsiteDocument) {
    setActiveSite((prev) => {
      const next = updater(prev);
      const compiled = compileSiteFiles({
        name: next.name,
        description: next.description,
        accentId: next.themeAccent,
        darkTheme: next.darkTheme,
        blocks: next.blocks,
      });
      return {
        ...next,
        blocksCount: next.blocks.length,
        htmlCode: compiled.htmlCode,
        cssCode: compiled.cssCode,
        jsCode: compiled.jsCode,
      };
    });
    setIsDirty(true);
  }

  function handleUpdateCodeFile(file: 'htmlCode' | 'cssCode' | 'jsCode', content: string) {
    setActiveSite((prev) => ({ ...prev, [file]: content }));
    setIsDirty(true);
  }

  async function ensureVerifiedAuth(): Promise<User | null> {
    if (!user) {
      openAuth('signup');
      return null;
    }
    if (!user.emailVerified) {
      setErrorMessage('Verify your email link first to save or publish to your account.');
      return null;
    }
    return user;
  }

  async function handleSaveSite() {
    const authed = await ensureVerifiedAuth();
    if (!authed) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const cleanedSlug = slugify(activeSite.slug || activeSite.name);
      const payload: WebsiteDocument = {
        ...activeSite,
        ownerId: authed.uid,
        slug: cleanedSlug,
      };
      if (savedSiteIds.has(payload.id)) {
        await updateSiteContent(payload);
      } else {
        await saveNewSite(payload);
        setSavedSiteIds((prev) => new Set(prev).add(payload.id));
        await reserveSubdomain(cleanedSlug, payload.id, authed.uid).catch(() => undefined);
      }
      setActiveSite(payload);
      setIsDirty(false);
      if (payload.status === 'published' && payload.slug) {
        const liveHtml = buildSingleFileHtml(payload.htmlCode, payload.cssCode, payload.jsCode, payload.slug);
        void fetch('/api/sites/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteId: payload.id,
            slug: payload.slug,
            name: payload.name,
            html: liveHtml,
            customDomain: payload.customDomain || '',
            visibility: payload.visibility || 'public',
          }),
        }).catch(() => undefined);
      }
      await loadSites(authed.uid);
      setStatusMessage(
        payload.status === 'published'
          ? `Saved and updated live site "${payload.name}".`
          : `Saved "${payload.name}".`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishSite(options: {
    slug: string;
    visibility: 'public' | 'unlisted';
    customDomain: string;
  }) {
    setPublishing(true);
    setErrorMessage(null);
    try {
      const cleanedSlug = slugify(options.slug || activeSite.name);
      const singleHtml = buildSingleFileHtml(
        activeSite.htmlCode,
        activeSite.cssCode,
        activeSite.jsCode,
        cleanedSlug
      );
      const res = await fetch('/api/sites/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteId: activeSite.id,
          slug: cleanedSlug,
          name: activeSite.name,
          html: singleHtml,
          customDomain: options.customDomain,
          visibility: options.visibility,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMessage(data.error || 'Publish failed.');
        return;
      }

      const nextDoc: WebsiteDocument = {
        ...activeSite,
        slug: cleanedSlug,
        visibility: options.visibility,
        customDomain: options.customDomain,
        status: 'published',
        ownerId: user?.uid || 'local',
      };

      if (user && user.emailVerified) {
        await reserveSubdomain(cleanedSlug, nextDoc.id, user.uid).catch(() => undefined);
        if (savedSiteIds.has(nextDoc.id)) {
          await updateSitePublishState(nextDoc, 'published', options.visibility);
          if (options.customDomain !== activeSite.customDomain) {
            await updateSiteDomainSettings(nextDoc.id, {
              slug: cleanedSlug,
              customDomain: options.customDomain,
              domainVerified: false,
              cloudflareProxied: nextDoc.cloudflareProxied,
            });
          }
        } else {
          await saveNewSite(nextDoc);
          setSavedSiteIds((prev) => new Set(prev).add(nextDoc.id));
        }
        await loadSites(user.uid);
      }

      setActiveSite(nextDoc);
      setIsDirty(false);
      setPublishSheetOpen(false);
      setStatusMessage(`Live at ${cleanedSlug}.${BASE_HOST_DOMAIN}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not publish website.');
    } finally {
      setPublishing(false);
    }
  }

  async function handleUnpublishSite() {
    await fetch('/api/sites/unpublish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: activeSite.slug }),
    }).catch(() => undefined);

    const nextDoc: WebsiteDocument = { ...activeSite, status: 'draft' };
    if (user && user.emailVerified && savedSiteIds.has(activeSite.id)) {
      await updateSitePublishState(nextDoc, 'draft', nextDoc.visibility);
      await loadSites(user.uid);
    }
    setActiveSite(nextDoc);
    setPublishSheetOpen(false);
    setStatusMessage(`Unpublished "${activeSite.name}".`);
  }

  async function handleDuplicateSite(site: WebsiteDocument) {
    const authed = await ensureVerifiedAuth();
    if (!authed) return;
    const planConfig = getPlanConfig(selectedPlan);
    if (planConfig.maxProjects !== null && sites.length >= planConfig.maxProjects) {
      setErrorMessage(
        `You've reached the ${planConfig.maxProjects}-project limit on the ${planConfig.name} plan. Upgrade to duplicate more projects.`
      );
      setPlansSheetOpen(true);
      return;
    }
    const copyName = `${site.name} Copy`.slice(0, 80);
    const copyDoc: WebsiteDocument = {
      ...site,
      id: makeSafeId('site'),
      ownerId: authed.uid,
      name: copyName,
      slug: slugify(`${site.slug}-${Math.random().toString(36).slice(2, 5)}`),
      status: 'draft',
      customDomain: '',
      domainVerified: false,
      viewsCount: 0,
      uniqueVisitors: 0,
    };
    await saveNewSite(copyDoc);
    await loadSites(authed.uid);
  }

  async function handleOrganizeSite(
    site: WebsiteDocument,
    payload: { name?: string; folder?: string }
  ) {
    const authed = await ensureVerifiedAuth();
    if (!authed) return;
    await updateSiteOrganization(site.id, payload);
    if (activeSite.id === site.id) {
      setActiveSite((prev) => ({
        ...prev,
        ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
        ...(typeof payload.folder === 'string' ? { folder: payload.folder } : {}),
      }));
    }
    await loadSites(authed.uid);
  }

  async function handleSaveDomainSettings(
    site: WebsiteDocument,
    payload: {
      slug: string;
      customDomain: string;
      domainVerified: boolean;
      cloudflareProxied: boolean;
    }
  ) {
    const authed = await ensureVerifiedAuth();
    if (!authed) return;
    await reserveSubdomain(payload.slug, site.id, authed.uid);
    if (savedSiteIds.has(site.id)) {
      await updateSiteDomainSettings(site.id, payload);
    } else {
      await saveNewSite({ ...site, ...payload, ownerId: authed.uid });
      setSavedSiteIds((prev) => new Set(prev).add(site.id));
    }
    if (activeSite.id === site.id) {
      setActiveSite({ ...site, ...payload, ownerId: authed.uid });
    }
    await loadSites(authed.uid);
  }

  async function handleDeleteSite(site: WebsiteDocument) {
    const authed = await ensureVerifiedAuth();
    if (!authed) return;
    await fetch('/api/sites/unpublish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: site.slug }),
    }).catch(() => undefined);
    await deleteSiteRecord(site.id, site.slug);
    void deleteSiteChatHistory(site.id);
    await loadSites(authed.uid);
    if (activeSite.id === site.id) {
      setActiveSite(createBlankDraft());
      setIsDirty(false);
      setPublishSheetOpen(false);
      if (screen === 'studio') setScreen('projects');
    }
  }

  const fullName =
    profile?.displayName || user?.displayName || user?.email?.split('@')[0] || 'Creator';
  const firstName = fullName.split(' ')[0];
  const userInitial = firstName.slice(0, 1).toUpperCase();

  const dockActive: DockTab =
    screen === 'projects' ? 'projects' : screen === 'chats' ? 'chats' : 'home';

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-white text-black dark:bg-black dark:text-white transition-colors">
        {/* Email Verification Reminder Banner */}
        {user && !user.emailVerified && (
          <div className="relative z-50 bg-neutral-100 dark:bg-neutral-900 border-b border-neutral-300 dark:border-neutral-700 px-5 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>Verify {user.email} to unlock cloud saving and custom domains.</span>
            <button
              type="button"
              onClick={() =>
                sendEmailVerification(user)
                  .then(() => setStatusMessage('Verification link sent.'))
                  .catch(() => setErrorMessage('Could not resend link.'))
              }
              className="font-semibold underline cursor-pointer"
            >
              Resend link
            </button>
          </div>
        )}

        {/* SIGNED-OUT LANDING SHELL (NO TEMPLATES) */}
        {!user && (
          <>
            <header className="sticky top-0 z-40 h-16 bg-white/95 dark:bg-black/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
              <div className="max-w-[1280px] mx-auto h-full px-5 sm:px-6 flex items-center justify-between gap-6">
                <button
                  type="button"
                  onClick={() => setScreen('landing')}
                  className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <BrandMark className="w-8 h-8" />
                  <span>web2js</span>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setDarkMode((prev) => !prev)}
                    aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                    className="w-9 h-9 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
                  >
                    {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  </button>
                  {!authReady ? (
                    <div className="w-24 h-9 rounded-[10px] bg-neutral-100 dark:bg-neutral-900 animate-pulse" />
                  ) : (
                    <button
                      type="button"
                      onClick={() => openAuth('signup')}
                      className="primary-btn h-9 px-4 text-xs sm:text-sm font-semibold whitespace-nowrap cursor-pointer"
                    >
                      Get started
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMenuOpen(true)}
                    aria-label="Open menu"
                    className="w-9 h-9 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
                  >
                    <Menu className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </header>

            {menuOpen && (
              <div className="fixed inset-0 z-50 bg-white dark:bg-black flex flex-col">
                <div className="h-16 px-5 flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800">
                  <div className="flex items-center gap-2.5 font-display text-xl font-bold">
                    <BrandMark className="w-8 h-8" />
                    <span>web2js</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openAuth('signup')}
                      className="primary-btn h-9 px-4 text-xs font-semibold cursor-pointer"
                    >
                      Get started
                    </button>
                    <button
                      type="button"
                      onClick={() => setMenuOpen(false)}
                      aria-label="Close menu"
                      className="w-9 h-9 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="flex-1 px-6 py-4 divide-y divide-neutral-200 dark:divide-neutral-800">
                  {[
                    { label: 'Studio', action: handleOpenBlankStudio },
                    {
                      label: 'Projects',
                      action: () => openAuth('signin', 'Log in to manage your saved websites.'),
                    },
                    {
                      label: 'Analytics',
                      action: () => openAuth('signin', 'Log in to view site traffic and analytics.'),
                    },
                    {
                      label: 'Plans',
                      action: () => setPlansSheetOpen(true),
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        item.action();
                      }}
                      className="w-full py-5 flex items-center justify-between text-lg font-medium text-left cursor-pointer"
                    >
                      <span>{item.label}</span>
                      <ChevronRight className="w-4 h-4 text-neutral-500" />
                    </button>
                  ))}
                </div>
                <div className="p-6 border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => openAuth('signin')}
                    className="h-11 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-sm font-semibold cursor-pointer"
                  >
                    Log in
                  </button>
                  <button
                    type="button"
                    onClick={() => openAuth('signup')}
                    className="primary-btn h-11 text-sm font-semibold cursor-pointer"
                  >
                    Get started
                  </button>
                </div>
              </div>
            )}

            <LandingView
              generating={generating}
              onGenerateFromPrompt={handleRequestGenerate}
              onOpenStudio={handleOpenBlankStudio}
              onOpenPlans={() => setPlansSheetOpen(true)}
            />

            <footer className="border-t border-neutral-200 dark:border-neutral-800 py-8 px-6">
              <div className="max-w-[1160px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-neutral-500">
                <div className="flex items-center gap-2.5">
                  <BrandMark className="w-6 h-6" />
                  <span className="font-display font-bold text-sm text-black dark:text-white">
                    web2js
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>web2js.com</span>
                </div>
                <div className="flex items-center gap-5">
                  <button
                    type="button"
                    onClick={() => setPlansSheetOpen(true)}
                    className="hover:text-black dark:hover:text-white cursor-pointer"
                  >
                    Plans
                  </button>
                  <button
                    type="button"
                    onClick={() => openAuth('signin')}
                    className="hover:text-black dark:hover:text-white cursor-pointer"
                  >
                    Log in
                  </button>
                </div>
              </div>
            </footer>
          </>
        )}

        {/* LOGGED-IN APP SHELL */}
        {user && (
          <>
            {screen === 'home' && (() => {
              const allWorkspaces: WorkspaceOption[] = [
                { id: 'default', name: `${firstName}'s web2js` },
                ...customWorkspaces,
              ];
              return (
                <LoggedInHome
                  firstName={firstName}
                  userInitial={userInitial}
                  photoURL={profile?.photoURL || user.photoURL || undefined}
                  darkMode={darkMode}
                  currentPlan={selectedPlan}
                  creditsUsedToday={creditsUsedToday}
                  generating={generating}
                  sitesCount={sites.length}
                  publishedCount={sites.filter((s) => s.status === 'published').length}
                  workspaces={allWorkspaces}
                  activeWorkspaceId={activeWorkspaceId}
                  onSelectWorkspace={setActiveWorkspaceId}
                  onCreateWorkspace={(name) => {
                    const next: WorkspaceOption = {
                      id: makeSafeId('ws'),
                      name,
                    };
                    setCustomWorkspaces((prev) => {
                      const updated = [...prev, next];
                      try {
                        localStorage.setItem('web2js_workspaces_v1', JSON.stringify(updated));
                      } catch {
                        // Ignore storage errors
                      }
                      return updated;
                    });
                    setActiveWorkspaceId(next.id);
                  }}
                  onToggleDarkMode={() => setDarkMode((prev) => !prev)}
                  onGenerate={handleRequestGenerate}
                  onOpenPlans={() => setPlansSheetOpen(true)}
                  onOpenAccountSheet={() => setAccountSheetOpen(true)}
                  onOpenConnectors={(tab = 'all') => {
                    setConnectorsInitialTab(tab);
                    setConnectorsSheetOpen(true);
                  }}
                  onOpenBlankStudio={handleOpenBlankStudio}
                  onOverlayChange={setHomeOverlayOpen}
                />
              );
            })()}

            {screen === 'projects' && (
              <ProjectsView
                ownerName={fullName}
                sites={sites}
                loading={sitesLoading}
                onNewProject={() => setScreen('home')}
                onOpenProject={(site) => {
                  openSiteWithChat(site);
                  if (site.blocks.length === 0 && site.htmlCode.trim().length <= 100) {
                    void checkLatestBackendJobForSite(site, user);
                  }
                }}
                onPublishProject={(site) => {
                  setActiveSite(site);
                  setPublishSheetOpen(true);
                }}
                onDuplicateProject={handleDuplicateSite}
                onOrganizeProject={handleOrganizeSite}
                onOpenAnalytics={(site) => {
                  setActiveSite(site);
                  setScreen('analytics');
                }}
                onDeleteProject={handleDeleteSite}
              />
            )}

            {screen === 'chats' && (
              <ChatsView
                threads={chatThreads}
                onNewChat={() => setScreen('home')}
                onOpenThread={(thread) => {
                  const found = sites.find((s) => s.id === thread.siteId);
                  if (found) {
                    openSiteWithChat(found);
                  } else {
                    const cached = readCachedSiteMessages(thread.siteId);
                    if (cached.length > 0) setStudioMessages(cached);
                    void fetchSiteChatHistory(thread.siteId, '').then((history) => {
                      if (history.length > 0) setStudioMessages(history);
                    });
                    setScreen('studio');
                  }
                }}
              />
            )}

            {screen === 'studio' && (
              <StudioView
                site={activeSite}
                messages={studioMessages}
                liveProgress={liveProgress}
                onClose={() => setScreen('projects')}
                onUpdateSite={handleUpdateSite}
                onUpdateCodeFile={handleUpdateCodeFile}
                onSendPrompt={(prompt, accent, siteDark, attachments) =>
                  runGeneration(prompt, accent, siteDark, user, activeSite, attachments)
                }
                onSave={handleSaveSite}
                onOpenPublishSheet={() => setPublishSheetOpen(true)}
                onOpenAnalytics={() => setScreen('analytics')}
                onOpenConnectors={() => {
                  setConnectorsInitialTab('home');
                  setConnectorsSheetOpen(true);
                }}
                onDeleteSite={() => handleDeleteSite(activeSite)}
                prefillPrompt={prefillStudioPrompt}
                onClearPrefill={() => setPrefillStudioPrompt(null)}
                generating={generating}
                saving={saving}
                publishing={publishing}
                isDirty={isDirty}
                statusMessage={statusMessage}
                errorMessage={errorMessage}
              />
            )}

            {screen === 'analytics' && (
              <div className="min-h-screen bg-white dark:bg-black pb-28">
                <header className="sticky top-0 z-30 h-16 px-5 bg-white/95 dark:bg-black/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => setScreen('projects')}
                    className="h-9 px-3.5 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Projects</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDarkMode((prev) => !prev)}
                    aria-label="Toggle theme"
                    className="w-9 h-9 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
                  >
                    {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  </button>
                </header>

                <AnalyticsView
                  signedIn
                  userId={user.uid}
                  emailVerified={user.emailVerified}
                  sites={sites}
                  onSignIn={() => openAuth('signin')}
                  onRefreshSites={async () => {
                    await loadSites(user.uid);
                  }}
                />
              </div>
            )}

            {screen !== 'studio' && (
              <FloatingDock
                active={dockActive}
                hidden={screen === 'home' && homeOverlayOpen}
                onChange={(tab) => setScreen(tab)}
              />
            )}

            <PublishSheet
              open={publishSheetOpen}
              site={activeSite}
              publishing={publishing}
              allowCustomDomains={getPlanConfig(selectedPlan).allowCustomDomains}
              onOpenPlans={() => setPlansSheetOpen(true)}
              onClose={() => setPublishSheetOpen(false)}
              onPublish={handlePublishSite}
              onUnpublish={handleUnpublishSite}
              onSaveDomain={(payload) => handleSaveDomainSettings(activeSite, payload)}
              onDeleteSite={() => handleDeleteSite(activeSite)}
            />

            <AccountSheet
              open={accountSheetOpen}
              displayName={fullName}
              userEmail={user.email || ''}
              userInitial={userInitial}
              photoURL={profile?.photoURL || user.photoURL || undefined}
              emailVerified={user.emailVerified}
              darkMode={darkMode}
              currentPlan={selectedPlan}
              creditsUsedToday={creditsUsedToday}
              sites={sites}
              chatThreads={chatThreads}
              activeWorkspaceName={
                activeWorkspaceId === 'default'
                  ? `${firstName}'s web2js`
                  : customWorkspaces.find((w) => w.id === activeWorkspaceId)?.name ||
                    `${firstName}'s web2js`
              }
              onClose={() => setAccountSheetOpen(false)}
              onToggleDarkMode={() => setDarkMode((prev) => !prev)}
              onOpenPlans={() => setPlansSheetOpen(true)}
              onOpenConnectors={() => {
                setConnectorsInitialTab('home');
                setConnectorsSheetOpen(true);
              }}
              onOpenAnalytics={() => setScreen('analytics')}
              onOpenSite={(site) => {
                setActiveSite(site);
                setIsDirty(false);
                void syncPublishedPreview(site);
                setScreen('studio');
              }}
              onResendVerification={() => {
                void sendEmailVerification(user).catch(() =>
                  setErrorMessage('Could not resend link.')
                );
              }}
              onSignOut={() => void signOut(auth)}
            />

            <ConnectorsSheet
              open={connectorsSheetOpen}
              initialTab={connectorsInitialTab}
              currentPlan={selectedPlan}
              onOpenPlans={() => setPlansSheetOpen(true)}
              onClose={() => setConnectorsSheetOpen(false)}
              onUsePrompt={(examplePrompt) => {
                if (screen === 'studio') {
                  setPrefillStudioPrompt(examplePrompt);
                } else {
                  void handleRequestGenerate(examplePrompt, activeSite.themeAccent);
                }
              }}
              onIntegrationsChanged={() => {
                setActiveSite((prev) => ({ ...prev }));
              }}
            />
          </>
        )}

        <PlansSheet
          open={plansSheetOpen}
          currentPlan={selectedPlan}
          creditsUsedToday={creditsUsedToday}
          onSelectPlan={(plan) => {
            setSelectedPlan(plan);
            try {
              localStorage.setItem(PLAN_STORAGE_KEY, plan);
            } catch {
              // Ignore storage errors
            }
          }}
          onClose={() => setPlansSheetOpen(false)}
        />

        <AuthModal
          open={authModalOpen}
          initialMode={authInitialMode}
          subtitle={authSubtitle}
          queuedPrompt={pendingPrompt?.prompt ?? null}
          onClose={() => {
            setAuthModalOpen(false);
            setAuthSubtitle(null);
          }}
        />
      </div>
    </ErrorBoundary>
  );
}
