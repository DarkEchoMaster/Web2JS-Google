import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  CreditCard,
  FileText,
  Flame,
  FolderOpen,
  Globe,
  Loader2,
  Mail,
  Megaphone,
  MessageSquare,
  Plug2,
  Plus,
  Presentation,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  isGoogleWorkspaceProvider,
  loadConnectors,
  saveConnectors,
  type ConnectorCategory,
  type ConnectorItem,
  type OAuthConnectorId,
} from '../lib/siteIntegrations.ts';
import {
  CalendarAuthError,
  connectGoogleCalendar,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  disconnectGoogleCalendar,
  formatCalendarEventTime,
  getGoogleCalendarEmail,
  isGoogleCalendarConnected,
  listGoogleCalendarEvents,
  subscribeGoogleCalendarState,
  type GoogleCalendarEvent,
} from '../lib/googleCalendar.ts';
import {
  addGoogleSlideWithText,
  appendGoogleDocText,
  appendGoogleSheetRow,
  createGoogleDoc,
  createGoogleDriveFile,
  createGooglePresentation,
  createGoogleSpreadsheet,
  deleteGoogleDriveFile,
  formatDriveMimeLabel,
  listAppDocs,
  listAppPresentations,
  listAppSpreadsheets,
  listGoogleDriveFiles,
  sendGmailMessage,
  WorkspaceAuthError,
  type WorkspaceDriveFile,
} from '../lib/googleWorkspace.ts';
import { getPlanConfig, type WorkspacePlanTier } from '../lib/planLimits.ts';
import { BottomSheet } from './BottomSheet.tsx';
import {
  CalendarEventConfirmModal,
  type PendingCalendarEventAction,
} from './CalendarEventConfirmModal.tsx';
import {
  WorkspaceConfirmModal,
  type PendingWorkspaceAction,
} from './WorkspaceConfirmModal.tsx';

type ConnectorTab = 'home' | 'all' | 'enabled' | 'grow' | 'sell';

interface ConnectorsSheetProps {
  open: boolean;
  initialTab?: string;
  currentPlan: WorkspacePlanTier;
  onOpenPlans: () => void;
  onClose: () => void;
  onIntegrationsChanged?: () => void;
  onUsePrompt?: (prompt: string) => void;
}

function renderConnectorIcon(id: string) {
  const cls = 'w-5 h-5';
  switch (id) {
    case 'google-search-console':
      return <Globe className={cls} />;
    case 'firebase-cloud-messaging':
      return <Bell className={cls} />;
    case 'google-calendar':
      return <Calendar className={cls} />;
    case 'firecrawl':
      return <Flame className={cls} />;
    case 'google-ads':
      return <Megaphone className={cls} />;
    case 'microsoft-outlook':
      return <Mail className={cls} />;
    case 'google-analytics':
      return <BarChart3 className={cls} />;
    case 'gmail':
      return <Mail className={cls} />;
    case 'google-sheets':
      return <Table2 className={cls} />;
    case 'google-drive':
      return <FolderOpen className={cls} />;
    case 'google-docs':
      return <FileText className={cls} />;
    case 'google-slides':
      return <Presentation className={cls} />;
    case 'stripe':
      return <CreditCard className={cls} />;
    case 'shopify':
      return <ShoppingBag className={cls} />;
    case 'mailchimp':
      return <Mail className={cls} />;
    case 'slack':
      return <MessageSquare className={cls} />;
    case 'discord':
      return <MessageSquare className={cls} />;
    case 'github':
      return <Globe className={cls} />;
    case 'notion':
      return <BookOpen className={cls} />;
    default:
      return <Plug2 className={cls} />;
  }
}

function GoogleGIcon() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="w-4 h-4 shrink-0"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function ConnectorsSheet({
  open,
  initialTab = 'home',
  currentPlan,
  onOpenPlans,
  onClose,
  onIntegrationsChanged,
  onUsePrompt,
}: ConnectorsSheetProps) {
  const [tab, setTab] = useState<ConnectorTab>('home');
  const [query, setQuery] = useState('');
  const [connectors, setConnectors] = useState<ConnectorItem[]>(() => loadConnectors());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [customMenuOpen, setCustomMenuOpen] = useState(false);
  const [addingCustom, setAddingCustom] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Custom connector draft
  const [customName, setCustomName] = useState('');
  const [customDescription, setCustomDescription] = useState('');
  const [customCategory, setCustomCategory] = useState<ConnectorCategory>('home');

  // Google Workspace live state (Calendar, Gmail, Sheets, Drive share one in-memory session)
  const [calendarConnected, setCalendarConnected] = useState<boolean>(() =>
    isGoogleCalendarConnected()
  );
  const [calendarEmail, setCalendarEmail] = useState<string | null>(() =>
    getGoogleCalendarEmail()
  );
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [calendarEvents, setCalendarEvents] = useState<GoogleCalendarEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingCalendarEventAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [limitNotice, setLimitNotice] = useState<string | null>(null);

  // Gmail / Sheets / Drive live states
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);
  const [pendingWorkspaceAction, setPendingWorkspaceAction] =
    useState<PendingWorkspaceAction | null>(null);
  const [workspaceConfirmBusy, setWorkspaceConfirmBusy] = useState(false);

  const [gmailTo, setGmailTo] = useState('');
  const [gmailSubject, setGmailSubject] = useState('Welcome from web2js');
  const [gmailBody, setGmailBody] = useState(
    'Thanks for signing up! This is a test email sent from the Gmail connector.'
  );

  const [spreadsheets, setSpreadsheets] = useState<WorkspaceDriveFile[]>([]);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [newSheetTitle, setNewSheetTitle] = useState('Website Leads');

  const [driveFiles, setDriveFiles] = useState<WorkspaceDriveFile[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [newDriveName, setNewDriveName] = useState('website-notes.txt');

  const [docs, setDocs] = useState<WorkspaceDriveFile[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState('Website Brief');

  const [presentations, setPresentations] = useState<WorkspaceDriveFile[]>([]);
  const [slidesLoading, setSlidesLoading] = useState(false);
  const [newDeckTitle, setNewDeckTitle] = useState('Website Pitch Deck');

  // Third-party popup OAuth live state (stored server-side in HttpOnly session cookies)
  const [oauthProviders, setOauthProviders] = useState<
    Record<string, { configured: boolean; envKeys: string[] }>
  >({});
  const [oauthConnections, setOauthConnections] = useState<
    Record<string, { connected: boolean; label: string; connectedAt: string }>
  >({});
  const [oauthCallbackUrl, setOauthCallbackUrl] = useState<string>('');
  const [oauthBusy, setOauthBusy] = useState<string | null>(null);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [copiedCb, setCopiedCb] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const planConfig = getPlanConfig(currentPlan);

  const stopOAuthPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshOAuthState = useCallback(async () => {
    try {
      const [provRes, statusRes] = await Promise.all([
        fetch('/api/oauth/providers', { credentials: 'include' }),
        fetch('/api/auth/status', { credentials: 'include' }),
      ]);
      if (provRes.ok) {
        const provData = (await provRes.json()) as {
          providers?: Array<{ id: string; configured: boolean; envKeys: string[] }>;
          callbackUrl?: string;
        };
        const map: Record<string, { configured: boolean; envKeys: string[] }> = {};
        for (const p of provData.providers || []) {
          map[p.id] = { configured: p.configured, envKeys: p.envKeys };
        }
        setOauthProviders(map);
        if (provData.callbackUrl) setOauthCallbackUrl(provData.callbackUrl);
      }
      if (statusRes.ok) {
        const statusData = (await statusRes.json()) as {
          connections?: Record<string, { connected: boolean; label: string; connectedAt: string }>;
        };
        setOauthConnections(statusData.connections || {});
      }
    } catch {
      // Ignore transient network errors when checking OAuth status
    }
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopOAuthPolling();
        popupRef.current = null;
        setOauthBusy(null);
        setOauthError(null);
        void refreshOAuthState().then(() => {
          onIntegrationsChanged?.();
        });
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopOAuthPolling();
        popupRef.current = null;
        setOauthBusy(null);
        setOauthError(event.data?.error || 'Connection failed. Please try again.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopOAuthPolling();
    };
  }, [onIntegrationsChanged, refreshOAuthState, stopOAuthPolling]);

  useEffect(() => {
    const sync = () => {
      setCalendarConnected(isGoogleCalendarConnected());
      setCalendarEmail(getGoogleCalendarEmail());
      setConnectors(loadConnectors());
    };
    const unsub = subscribeGoogleCalendarState(sync);
    return unsub;
  }, []);

  useEffect(() => {
    if (open) {
      setConnectors(loadConnectors());
      setCalendarConnected(isGoogleCalendarConnected());
      setCalendarEmail(getGoogleCalendarEmail());
      setLimitNotice(null);
      setCalendarError(null);
      setWorkspaceNotice(null);
      setOauthError(null);
      void refreshOAuthState();
      if (initialTab === 'analytics' || initialTab === 'seo' || initialTab === 'grow') {
        setTab('grow');
      } else if (initialTab === 'sell') {
        setTab('sell');
      } else if (initialTab === 'enabled') {
        setTab('enabled');
      } else if (initialTab === 'all') {
        setTab('all');
      } else {
        setTab('home');
      }
    } else {
      setSelectedId(null);
      setAddingCustom(false);
      setSettingsOpen(false);
      setCustomMenuOpen(false);
    }
  }, [open, initialTab, refreshOAuthState]);

  const loadEvents = async () => {
    if (!isGoogleCalendarConnected()) {
      setCalendarEvents([]);
      return;
    }
    setEventsLoading(true);
    setCalendarError(null);
    try {
      const items = await listGoogleCalendarEvents(8);
      setCalendarEvents(items);
    } catch (err) {
      if (err instanceof CalendarAuthError) {
        setCalendarError(err.message);
        setCalendarEvents([]);
      } else {
        setCalendarError(err instanceof Error ? err.message : 'Could not load events.');
      }
    } finally {
      setEventsLoading(false);
    }
  };

  const loadSpreadsheets = useCallback(async () => {
    if (!isGoogleCalendarConnected()) {
      setSpreadsheets([]);
      return;
    }
    setSheetsLoading(true);
    setCalendarError(null);
    try {
      const files = await listAppSpreadsheets(12);
      setSpreadsheets(files);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setCalendarError(err.message);
        setSpreadsheets([]);
      } else {
        setCalendarError(err instanceof Error ? err.message : 'Could not load spreadsheets.');
      }
    } finally {
      setSheetsLoading(false);
    }
  }, []);

  const loadDriveFiles = useCallback(async () => {
    if (!isGoogleCalendarConnected()) {
      setDriveFiles([]);
      return;
    }
    setDriveLoading(true);
    setCalendarError(null);
    try {
      const files = await listGoogleDriveFiles(15);
      setDriveFiles(files);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setCalendarError(err.message);
        setDriveFiles([]);
      } else {
        setCalendarError(err instanceof Error ? err.message : 'Could not load Drive files.');
      }
    } finally {
      setDriveLoading(false);
    }
  }, []);

  const loadDocs = useCallback(async () => {
    if (!isGoogleCalendarConnected()) {
      setDocs([]);
      return;
    }
    setDocsLoading(true);
    setCalendarError(null);
    try {
      const files = await listAppDocs(12);
      setDocs(files);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setCalendarError(err.message);
        setDocs([]);
      } else {
        setCalendarError(err instanceof Error ? err.message : 'Could not load Google Docs.');
      }
    } finally {
      setDocsLoading(false);
    }
  }, []);

  const loadPresentations = useCallback(async () => {
    if (!isGoogleCalendarConnected()) {
      setPresentations([]);
      return;
    }
    setSlidesLoading(true);
    setCalendarError(null);
    try {
      const files = await listAppPresentations(12);
      setPresentations(files);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setCalendarError(err.message);
        setPresentations([]);
      } else {
        setCalendarError(err instanceof Error ? err.message : 'Could not load Google Slides.');
      }
    } finally {
      setSlidesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !calendarConnected) return;
    if (selectedId === 'google-calendar') {
      void loadEvents();
    } else if (selectedId === 'google-sheets') {
      void loadSpreadsheets();
    } else if (selectedId === 'google-drive') {
      void loadDriveFiles();
    } else if (selectedId === 'google-docs') {
      void loadDocs();
    } else if (selectedId === 'google-slides') {
      void loadPresentations();
    } else if (selectedId === 'gmail' && calendarEmail && !gmailTo) {
      setGmailTo(calendarEmail);
    }
  }, [open, selectedId, calendarConnected, calendarEmail, gmailTo, loadDocs, loadDriveFiles, loadPresentations, loadSpreadsheets]);

  const enabledCount = useMemo(
    () =>
      connectors.filter((c) => {
        if (isGoogleWorkspaceProvider(c.provider)) return calendarConnected;
        if (c.provider === 'oauth' && c.oauthProvider) {
          return Boolean(oauthConnections[c.oauthProvider]?.connected);
        }
        return c.enabled;
      }).length,
    [connectors, calendarConnected, oauthConnections]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return connectors.filter((item) => {
      const liveConnected = isGoogleWorkspaceProvider(item.provider)
        ? calendarConnected
        : item.provider === 'oauth' && item.oauthProvider
        ? Boolean(oauthConnections[item.oauthProvider]?.connected)
        : item.enabled;
      if (tab === 'enabled' && !liveConnected) return false;
      if (tab === 'home' && !item.categories.includes('home') && !item.isCustom) return false;
      if (tab === 'grow' && !item.categories.includes('grow')) return false;
      if (tab === 'sell' && !item.categories.includes('sell')) return false;
      if (!q) return true;
      const haystack = `${item.name} ${item.description} ${item.actionHint} ${item.searchKeywords}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [connectors, tab, query, calendarConnected, oauthConnections]);

  const selectedConnector = useMemo(
    () => connectors.find((c) => c.id === selectedId) ?? null,
    [connectors, selectedId]
  );

  function persist(next: ConnectorItem[]) {
    setConnectors(next);
    saveConnectors(next);
    onIntegrationsChanged?.();
  }

  function checkConnectorLimit(): boolean {
    if (
      planConfig.maxMcpConnectors !== null &&
      enabledCount >= planConfig.maxMcpConnectors
    ) {
      setLimitNotice(
        `Your ${planConfig.name} plan allows up to ${planConfig.maxMcpConnectors} active connectors. Upgrade to connect more.`
      );
      return false;
    }
    setLimitNotice(null);
    return true;
  }

  function isConnectorLiveConnected(item: ConnectorItem): boolean {
    if (isGoogleWorkspaceProvider(item.provider)) return calendarConnected;
    if (item.provider === 'oauth' && item.oauthProvider) {
      return Boolean(oauthConnections[item.oauthProvider]?.connected);
    }
    return item.enabled;
  }

  function handleToggleStandard(item: ConnectorItem) {
    if (isGoogleWorkspaceProvider(item.provider) || item.provider === 'oauth') {
      setSelectedId(item.id);
      return;
    }
    if (!item.enabled && !checkConnectorLimit()) {
      setSelectedId(item.id);
      return;
    }
    const next = connectors.map((c) =>
      c.id === item.id ? { ...c, enabled: !c.enabled } : c
    );
    persist(next);
  }

  async function handleConnectOAuth(providerId: OAuthConnectorId) {
    if (!oauthConnections[providerId]?.connected && !checkConnectorLimit()) return;
    setOauthError(null);
    setOauthBusy(providerId);
    try {
      const resp = await fetch(`/api/auth/url?provider=${encodeURIComponent(providerId)}`, {
        credentials: 'include',
      });
      const data = (await resp.json()) as {
        url?: string;
        error?: string;
        callbackUrl?: string;
      };
      if (!resp.ok || !data.url) {
        if (data.callbackUrl) setOauthCallbackUrl(data.callbackUrl);
        throw new Error(data.error || 'Could not start OAuth connection.');
      }

      const popup = window.open(data.url, `web2js_oauth_${providerId}`, 'width=600,height=720');
      if (!popup) {
        setOauthBusy(null);
        setOauthError('Please allow popups for this site to connect your account.');
        return;
      }
      popupRef.current = popup;
      stopOAuthPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopOAuthPolling();
        popupRef.current = null;
        setOauthBusy(null);
        void refreshOAuthState();
      }, 500);
    } catch (err) {
      setOauthBusy(null);
      setOauthError(err instanceof Error ? err.message : 'Connection failed.');
    }
  }

  async function handleDisconnectOAuth(providerId: OAuthConnectorId) {
    setOauthError(null);
    setOauthBusy(providerId);
    try {
      await fetch('/api/oauth/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId }),
      });
      await refreshOAuthState();
      onIntegrationsChanged?.();
    } catch {
      setOauthError('Could not disconnect account right now.');
    } finally {
      setOauthBusy(null);
    }
  }

  async function handleSignInGoogleCalendar() {
    if (!calendarConnected && !checkConnectorLimit()) return;
    setCalendarBusy(true);
    setCalendarError(null);
    setWorkspaceNotice(null);
    try {
      const res = await connectGoogleCalendar();
      setCalendarConnected(true);
      setCalendarEmail(res.email);
      if (res.email && !gmailTo) setGmailTo(res.email);
      setConnectors(loadConnectors());
      onIntegrationsChanged?.();
      if (selectedId === 'google-calendar') {
        await loadEvents();
      } else if (selectedId === 'google-sheets') {
        await loadSpreadsheets();
      } else if (selectedId === 'google-drive') {
        await loadDriveFiles();
      } else if (selectedId === 'google-docs') {
        await loadDocs();
      } else if (selectedId === 'google-slides') {
        await loadPresentations();
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.';
      setCalendarError(msg);
    } finally {
      setCalendarBusy(false);
    }
  }

  function handleDisconnectGoogleCalendar() {
    disconnectGoogleCalendar();
    setCalendarConnected(false);
    setCalendarEmail(null);
    setCalendarEvents([]);
    setSpreadsheets([]);
    setDriveFiles([]);
    setDocs([]);
    setPresentations([]);
    setWorkspaceNotice(null);
    setConnectors(loadConnectors());
    onIntegrationsChanged?.();
  }

  async function handleConfirmWorkspaceAction() {
    if (!pendingWorkspaceAction) return;
    setWorkspaceConfirmBusy(true);
    setCalendarError(null);
    setWorkspaceNotice(null);
    try {
      switch (pendingWorkspaceAction.kind) {
        case 'gmail-send': {
          await sendGmailMessage({
            to: pendingWorkspaceAction.to,
            subject: pendingWorkspaceAction.subject,
            body: pendingWorkspaceAction.body,
            replyTo: pendingWorkspaceAction.replyTo,
          });
          setWorkspaceNotice(`Email sent to ${pendingWorkspaceAction.to}.`);
          break;
        }
        case 'sheets-create': {
          const created = await createGoogleSpreadsheet(
            pendingWorkspaceAction.title,
            pendingWorkspaceAction.headers
          );
          setWorkspaceNotice(`Created spreadsheet “${created.title}”.`);
          await loadSpreadsheets();
          break;
        }
        case 'sheets-append': {
          await appendGoogleSheetRow({
            spreadsheetId: pendingWorkspaceAction.spreadsheetId,
            values: pendingWorkspaceAction.values,
          });
          setWorkspaceNotice(`Added a row to “${pendingWorkspaceAction.spreadsheetName}”.`);
          break;
        }
        case 'drive-create': {
          const file = await createGoogleDriveFile({
            name: pendingWorkspaceAction.name,
            content: pendingWorkspaceAction.content,
            mimeType: pendingWorkspaceAction.mimeType,
          });
          setWorkspaceNotice(`Saved “${file.name}” to Google Drive.`);
          await loadDriveFiles();
          break;
        }
        case 'drive-delete': {
          await deleteGoogleDriveFile(pendingWorkspaceAction.fileId);
          setWorkspaceNotice(`Deleted “${pendingWorkspaceAction.name}”.`);
          await loadDriveFiles();
          break;
        }
        case 'docs-create': {
          const doc = await createGoogleDoc(
            pendingWorkspaceAction.title,
            pendingWorkspaceAction.initialText
          );
          setWorkspaceNotice(`Created Google Doc “${doc.title}”.`);
          await loadDocs();
          break;
        }
        case 'docs-append': {
          await appendGoogleDocText(
            pendingWorkspaceAction.documentId,
            pendingWorkspaceAction.text
          );
          setWorkspaceNotice(`Added text to “${pendingWorkspaceAction.documentTitle}”.`);
          break;
        }
        case 'slides-create': {
          const deck = await createGooglePresentation(pendingWorkspaceAction.title);
          setWorkspaceNotice(`Created deck “${deck.title}”.`);
          await loadPresentations();
          break;
        }
        case 'slides-add-slide': {
          await addGoogleSlideWithText(
            pendingWorkspaceAction.presentationId,
            pendingWorkspaceAction.slideTitle,
            pendingWorkspaceAction.slideBody
          );
          setWorkspaceNotice(`Added slide to “${pendingWorkspaceAction.presentationTitle}”.`);
          break;
        }
      }
      setPendingWorkspaceAction(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setCalendarError(err.message);
        setPendingWorkspaceAction(null);
      } else {
        setCalendarError(err instanceof Error ? err.message : 'Google Workspace action failed.');
        setPendingWorkspaceAction(null);
      }
    } finally {
      setWorkspaceConfirmBusy(false);
    }
  }

  function handleCreateTestEvent() {
    const start = new Date();
    start.setHours(start.getHours() + 1, 0, 0, 0);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    setPendingAction({
      mode: 'create',
      summary: 'Website Booking Test',
      description: 'Test event added from web2js Google Calendar connector.',
      startDateTime: start.toISOString(),
      endDateTime: end.toISOString(),
    });
  }

  async function handleConfirmCalendarAction() {
    if (!pendingAction) return;
    setConfirmBusy(true);
    setCalendarError(null);
    try {
      if (pendingAction.mode === 'create' && pendingAction.startDateTime && pendingAction.endDateTime) {
        await createGoogleCalendarEvent({
          summary: pendingAction.summary,
          description: pendingAction.description,
          startDateTime: pendingAction.startDateTime,
          endDateTime: pendingAction.endDateTime,
          attendeeEmail: pendingAction.attendeeEmail,
        });
      } else if (pendingAction.mode === 'delete' && pendingAction.eventId) {
        await deleteGoogleCalendarEvent(pendingAction.eventId);
      }
      setPendingAction(null);
      await loadEvents();
    } catch (err) {
      if (err instanceof CalendarAuthError) {
        setCalendarError(err.message);
        setPendingAction(null);
      } else {
        setCalendarError(err instanceof Error ? err.message : 'Calendar update failed.');
      }
    } finally {
      setConfirmBusy(false);
    }
  }

  function handleAddCustom(e: FormEvent) {
    e.preventDefault();
    const cleanedName = customName.trim();
    if (!cleanedName) return;
    if (!checkConnectorLimit()) return;
    const item: ConnectorItem = {
      id: `custom-${Date.now()}`,
      name: cleanedName,
      categories: [customCategory],
      description:
        customDescription.trim() ||
        `Connects your website forms and actions with ${cleanedName}.`,
      actionHint: customDescription.trim() || `Connect with ${cleanedName}`,
      promptExample: `Connect my website with ${cleanedName}`,
      searchKeywords: `${cleanedName} ${customDescription}`.toLowerCase(),
      provider: 'custom',
      enabled: true,
      isCustom: true,
    };
    persist([...connectors, item]);
    setCustomName('');
    setCustomDescription('');
    setCustomCategory('home');
    setAddingCustom(false);
    setTab('enabled');
  }

  function handleRemoveCustom(id: string) {
    const next = connectors.filter((c) => c.id !== id);
    persist(next);
    setSelectedId(null);
  }

  function handleDisconnectAll() {
    disconnectGoogleCalendar();
    const next = connectors.map((c) => ({ ...c, enabled: false }));
    persist(next);
    setCalendarConnected(false);
    setCalendarEmail(null);
    setCalendarEvents([]);
    setLimitNotice(null);
  }

  const tabs: Array<{ id: ConnectorTab; label: string }> = [
    { id: 'home', label: 'Home' },
    { id: 'all', label: 'All connectors' },
    { id: 'enabled', label: 'Enabled' },
    { id: 'grow', label: 'Grow' },
    { id: 'sell', label: 'Sell' },
  ];

  return (
    <>
      <BottomSheet
        open={open}
        onClose={onClose}
        ariaLabel="Connectors"
        maxWidthClass="sm:max-w-[520px]"
        maxHeightClass="max-h-[90vh]"
      >
        {/* Header matching screenshot layout */}
        <div className="px-5 pt-2 pb-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {(selectedConnector || addingCustom || settingsOpen) ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setAddingCustom(false);
                  setSettingsOpen(false);
                  setLimitNotice(null);
                }}
                aria-label="Back to connectors"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-black dark:text-white cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="truncate">
                  {addingCustom
                    ? 'Add custom'
                    : settingsOpen
                    ? 'Connector settings'
                    : selectedConnector?.name}
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <Plug2 className="w-5 h-5 text-black dark:text-white shrink-0" />
                <h2 className="font-display text-lg font-bold tracking-tight text-black dark:text-white">
                  Connectors
                </h2>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 relative">
            {!selectedConnector && !addingCustom && !settingsOpen && (
              <>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setCustomMenuOpen((prev) => !prev)}
                    className="h-9 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-semibold text-black dark:text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Add custom</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  {customMenuOpen && (
                    <div className="absolute right-0 top-11 z-20 w-52 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 shadow-lg p-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMenuOpen(false);
                          setAddingCustom(true);
                        }}
                        className="w-full px-3 py-2 rounded-[8px] text-left text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add custom connection</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMenuOpen(false);
                          setSelectedId('google-calendar');
                        }}
                        className="w-full px-3 py-2 rounded-[8px] text-left text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Google Calendar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMenuOpen(false);
                          setSelectedId('gmail');
                        }}
                        className="w-full px-3 py-2 rounded-[8px] text-left text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Gmail</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMenuOpen(false);
                          setSelectedId('google-sheets');
                        }}
                        className="w-full px-3 py-2 rounded-[8px] text-left text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                      >
                        <Table2 className="w-3.5 h-3.5" />
                        <span>Google Sheets</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMenuOpen(false);
                          setSelectedId('google-drive');
                        }}
                        className="w-full px-3 py-2 rounded-[8px] text-left text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Google Drive</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMenuOpen(false);
                          setSelectedId('google-docs');
                        }}
                        className="w-full px-3 py-2 rounded-[8px] text-left text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Google Docs</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMenuOpen(false);
                          setSelectedId('google-slides');
                        }}
                        className="w-full px-3 py-2 rounded-[8px] text-left text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                      >
                        <Presentation className="w-3.5 h-3.5" />
                        <span>Google Slides</span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Connector settings"
                  className="w-9 h-9 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] flex items-center justify-center text-black dark:text-white cursor-pointer"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </>
            )}

            {(selectedConnector || addingCustom || settingsOpen) && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close connectors"
                className="w-9 h-9 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-5 pb-6">
          {/* Limit Notice */}
          {limitNotice && (
            <div className="mb-3 p-3 rounded-[10px] border border-black dark:border-white bg-neutral-100 dark:bg-neutral-900 flex items-center justify-between gap-3">
              <p className="text-xs text-black dark:text-white">{limitNotice}</p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPlans();
                }}
                className="primary-btn h-8 px-3 text-xs font-semibold shrink-0 cursor-pointer"
              >
                Upgrade
              </button>
            </div>
          )}

          {/* LIST VIEW (matching screenshot) */}
          {!selectedConnector && !addingCustom && !settingsOpen && (
            <div className="space-y-3">
              {/* Search bar */}
              <div className="relative">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Send a welcome email when someone signs up..."
                  className="w-full h-11 pl-10 pr-4 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] text-sm text-black dark:text-white placeholder:text-neutral-400 outline-none focus:border-black dark:focus:border-white"
                />
              </div>

              {/* Segmented Filter Tabs */}
              <div className="p-1 rounded-[10px] bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center gap-1 overflow-x-auto">
                {tabs.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`h-8 px-3.5 rounded-[8px] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-black text-black dark:text-white shadow-sm border border-neutral-200 dark:border-neutral-700'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      {item.label}
                      {item.id === 'enabled' && enabledCount > 0 ? ` (${enabledCount})` : ''}
                    </button>
                  );
                })}
              </div>

              {/* Vertical Connector Rows */}
              <div className="space-y-2.5 pt-1">
                {filtered.length === 0 ? (
                  <div className="py-10 px-4 text-center rounded-[10px] border border-dashed border-neutral-300 dark:border-neutral-700">
                    <p className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
                      {tab === 'enabled'
                        ? 'No connectors enabled yet.'
                        : 'No matching connectors found.'}
                    </p>
                    <p className="text-xs text-neutral-500 mt-1">
                      {tab === 'enabled'
                        ? 'Tap + next to Google Calendar or any connector to link it to your website.'
                        : 'Try another search term or add a custom connection.'}
                    </p>
                  </div>
                ) : (
                  filtered.map((item) => {
                    const liveConnected = isConnectorLiveConnected(item);
                    const oauthLabel =
                      item.provider === 'oauth' && item.oauthProvider
                        ? oauthConnections[item.oauthProvider]?.label
                        : null;
                    return (
                      <div
                        key={item.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedId(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(item.id);
                          }
                        }}
                        className="w-full px-3.5 py-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 flex items-center justify-center shrink-0 text-black dark:text-white">
                            {renderConnectorIcon(item.id)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[15px] font-semibold text-black dark:text-white truncate">
                              {item.name}
                            </div>
                            {liveConnected && (
                              <div className="text-[11px] text-neutral-500 truncate">
                                {isGoogleWorkspaceProvider(item.provider) && calendarEmail
                                  ? `Connected as ${calendarEmail}`
                                  : oauthLabel
                                  ? `Connected as ${oauthLabel}`
                                  : 'Connected'}
                              </div>
                            )}
                            {!liveConnected && isGoogleWorkspaceProvider(item.provider) && (
                              <div className="text-[11px] text-neutral-500 truncate">
                                Google Workspace sign-in
                              </div>
                            )}
                            {!liveConnected && item.provider === 'oauth' && (
                              <div className="text-[11px] text-neutral-500 truncate">
                                OAuth 2.0 connection
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleStandard(item);
                          }}
                          aria-label={
                            liveConnected ? `Manage ${item.name}` : `Connect ${item.name}`
                          }
                          className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                            liveConnected
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                          }`}
                        >
                          {liveConnected ? (
                            <Check className="w-4 h-4" />
                          ) : (
                            <Plus className="w-5 h-5" />
                          )}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* CONNECTOR DETAIL VIEW */}
          {selectedConnector && !addingCustom && !settingsOpen && (
            <div className="space-y-4 pt-1">
              <div className="p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0D0D] flex items-start gap-3">
                <div className="w-11 h-11 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black flex items-center justify-center shrink-0 text-black dark:text-white">
                  {renderConnectorIcon(selectedConnector.id)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-black dark:text-white truncate">
                      {selectedConnector.name}
                    </h3>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-[10px] border shrink-0 ${
                        isConnectorLiveConnected(selectedConnector)
                          ? 'bg-black text-white dark:bg-white dark:text-black border-black dark:border-white'
                          : 'border-neutral-300 dark:border-neutral-700 text-neutral-500'
                      }`}
                    >
                      {isConnectorLiveConnected(selectedConnector) ? 'Connected' : 'Not connected'}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed mt-1">
                    {selectedConnector.description}
                  </p>
                </div>
              </div>

              {/* REAL GOOGLE WORKSPACE CONNECTORS (Calendar, Gmail, Sheets, Drive) */}
              {isGoogleWorkspaceProvider(selectedConnector.provider) ? (
                <div className="space-y-4">
                  {calendarError && (
                    <div className="p-3 rounded-[10px] border border-black dark:border-white bg-neutral-100 dark:bg-neutral-900 space-y-2">
                      <p className="text-xs text-black dark:text-white">{calendarError}</p>
                      <button
                        type="button"
                        onClick={() => void handleSignInGoogleCalendar()}
                        className="text-xs font-semibold underline cursor-pointer"
                      >
                        Try signing in again
                      </button>
                    </div>
                  )}

                  {workspaceNotice && (
                    <div className="p-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 flex items-center gap-2 text-xs text-black dark:text-white">
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>{workspaceNotice}</span>
                    </div>
                  )}

                  {!calendarConnected ? (
                    <div className="p-5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] text-center space-y-4">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-black dark:text-white">
                          Sign in to connect {selectedConnector.name}
                        </p>
                        <p className="text-xs text-neutral-500 leading-relaxed max-w-[350px] mx-auto">
                          One Google sign-in connects Calendar, Gmail, Sheets, Drive, Docs, and Slides so your websites can schedule events, send emails, log rows, and manage selected files, docs, and decks with your permission.
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={calendarBusy}
                        onClick={() => void handleSignInGoogleCalendar()}
                        className="w-full max-w-[280px] mx-auto h-11 px-4 rounded-[10px] bg-white text-[#1f1f1f] border border-[#747775] hover:bg-neutral-50 active:bg-neutral-100 text-sm font-medium inline-flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        {calendarBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin text-black" />
                        ) : (
                          <GoogleGIcon />
                        )}
                        <span>{calendarBusy ? 'Connecting...' : 'Sign in with Google'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-black dark:text-white">
                            Google Workspace connected
                          </p>
                          <p className="text-xs text-neutral-500 truncate">
                            {calendarEmail || 'Signed in with Google'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleDisconnectGoogleCalendar}
                          className="h-8 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-black dark:text-white cursor-pointer shrink-0"
                        >
                          Disconnect
                        </button>
                      </div>

                      {selectedConnector.provider === 'google-calendar' && (
                        <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] overflow-hidden">
                          <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-black dark:text-white">
                              Upcoming events
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={handleCreateTestEvent}
                                className="text-[11px] font-semibold underline cursor-pointer"
                              >
                                + Test event
                              </button>
                              <button
                                type="button"
                                onClick={() => void loadEvents()}
                                disabled={eventsLoading}
                                aria-label="Refresh events"
                                className="w-7 h-7 rounded-[8px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${eventsLoading ? 'animate-spin' : ''}`}
                                />
                              </button>
                            </div>
                          </div>

                          {eventsLoading ? (
                            <div className="p-3.5 space-y-2">
                              {[0, 1, 2].map((idx) => (
                                <div
                                  key={idx}
                                  className="h-11 rounded-[8px] bg-neutral-100 dark:bg-neutral-900 animate-pulse"
                                />
                              ))}
                            </div>
                          ) : calendarEvents.length === 0 ? (
                            <p className="p-5 text-center text-xs text-neutral-500">
                              No upcoming events on your primary calendar.
                            </p>
                          ) : (
                            <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[220px] overflow-y-auto">
                              {calendarEvents.map((ev) => (
                                <div
                                  key={ev.id}
                                  className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                                >
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-black dark:text-white truncate">
                                      {ev.summary || 'Untitled event'}
                                    </p>
                                    <p className="text-[11px] text-neutral-500 truncate">
                                      {formatCalendarEventTime(ev)}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingAction({
                                        mode: 'delete',
                                        eventId: ev.id,
                                        summary: ev.summary || 'Untitled event',
                                        startDateTime: ev.start.dateTime || ev.start.date,
                                      })
                                    }
                                    aria-label={`Delete ${ev.summary}`}
                                    className="w-7 h-7 rounded-[8px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-500 hover:text-black dark:hover:text-white shrink-0 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {selectedConnector.provider === 'gmail' && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!gmailTo.trim()) return;
                            setWorkspaceNotice(null);
                            setPendingWorkspaceAction({
                              kind: 'gmail-send',
                              to: gmailTo.trim(),
                              subject: gmailSubject.trim() || 'Welcome from web2js',
                              body: gmailBody,
                            });
                          }}
                          className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] space-y-2.5"
                        >
                          <p className="text-xs font-semibold text-black dark:text-white">
                            Send a test email
                          </p>
                          <input
                            type="email"
                            required
                            value={gmailTo}
                            onChange={(e) => setGmailTo(e.target.value)}
                            placeholder="recipient@example.com"
                            className="w-full h-9 px-3 rounded-[8px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs outline-none focus:border-black dark:focus:border-white"
                          />
                          <input
                            type="text"
                            required
                            value={gmailSubject}
                            onChange={(e) => setGmailSubject(e.target.value)}
                            placeholder="Subject"
                            className="w-full h-9 px-3 rounded-[8px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs outline-none focus:border-black dark:focus:border-white"
                          />
                          <textarea
                            rows={2}
                            value={gmailBody}
                            onChange={(e) => setGmailBody(e.target.value)}
                            placeholder="Message"
                            className="w-full p-2.5 rounded-[8px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs outline-none focus:border-black dark:focus:border-white resize-none"
                          />
                          <button
                            type="submit"
                            className="primary-btn w-full h-9 rounded-[10px] text-xs font-semibold cursor-pointer"
                          >
                            Review &amp; send email
                          </button>
                        </form>
                      )}

                      {selectedConnector.provider === 'google-sheets' && (
                        <div className="space-y-3">
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              setWorkspaceNotice(null);
                              setPendingWorkspaceAction({
                                kind: 'sheets-create',
                                title: newSheetTitle.trim() || 'Website Leads',
                                headers: ['Timestamp', 'Name', 'Email', 'Message'],
                              });
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={newSheetTitle}
                              onChange={(e) => setNewSheetTitle(e.target.value)}
                              placeholder="New spreadsheet title"
                              className="flex-1 h-9 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] text-xs outline-none focus:border-black dark:focus:border-white"
                            />
                            <button
                              type="submit"
                              className="primary-btn h-9 px-3 rounded-[10px] text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              + Create
                            </button>
                          </form>

                          <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] overflow-hidden">
                            <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-black dark:text-white">
                                Spreadsheets used with web2js
                              </span>
                              <button
                                type="button"
                                onClick={() => void loadSpreadsheets()}
                                disabled={sheetsLoading}
                                aria-label="Refresh spreadsheets"
                                className="w-7 h-7 rounded-[8px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${sheetsLoading ? 'animate-spin' : ''}`}
                                />
                              </button>
                            </div>
                            {sheetsLoading ? (
                              <div className="p-3.5 space-y-2">
                                {[0, 1].map((idx) => (
                                  <div
                                    key={idx}
                                    className="h-11 rounded-[8px] bg-neutral-100 dark:bg-neutral-900 animate-pulse"
                                  />
                                ))}
                              </div>
                            ) : spreadsheets.length === 0 ? (
                              <p className="p-5 text-center text-xs text-neutral-500">
                                Create a spreadsheet above to log form entries live.
                              </p>
                            ) : (
                              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[220px] overflow-y-auto">
                                {spreadsheets.map((sheet) => (
                                  <div
                                    key={sheet.id}
                                    className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-black dark:text-white truncate">
                                        {sheet.name}
                                      </p>
                                      {sheet.webViewLink && (
                                        <a
                                          href={sheet.webViewLink}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-[11px] text-neutral-500 underline inline-flex items-center gap-0.5"
                                        >
                                          Open <ArrowUpRight className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingWorkspaceAction({
                                          kind: 'sheets-append',
                                          spreadsheetId: sheet.id,
                                          spreadsheetName: sheet.name,
                                          values: [
                                            new Date().toISOString(),
                                            'Test Visitor',
                                            calendarEmail || 'test@example.com',
                                            'Sample lead from web2js',
                                          ],
                                        })
                                      }
                                      className="h-7 px-2.5 rounded-[8px] border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold shrink-0 cursor-pointer"
                                    >
                                      + Test row
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {selectedConnector.provider === 'google-drive' && (
                        <div className="space-y-3">
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              setWorkspaceNotice(null);
                              setPendingWorkspaceAction({
                                kind: 'drive-create',
                                name: newDriveName.trim() || 'website-notes.txt',
                                content: `Saved from web2js on ${new Date().toLocaleString()}.`,
                                mimeType: 'text/plain',
                              });
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={newDriveName}
                              onChange={(e) => setNewDriveName(e.target.value)}
                              placeholder="File name (e.g. notes.txt)"
                              className="flex-1 h-9 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] text-xs outline-none focus:border-black dark:focus:border-white"
                            />
                            <button
                              type="submit"
                              className="primary-btn h-9 px-3 rounded-[10px] text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              + Save file
                            </button>
                          </form>

                          <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] overflow-hidden">
                            <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-black dark:text-white">
                                Files used with web2js
                              </span>
                              <button
                                type="button"
                                onClick={() => void loadDriveFiles()}
                                disabled={driveLoading}
                                aria-label="Refresh Drive files"
                                className="w-7 h-7 rounded-[8px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${driveLoading ? 'animate-spin' : ''}`}
                                />
                              </button>
                            </div>
                            {driveLoading ? (
                              <div className="p-3.5 space-y-2">
                                {[0, 1].map((idx) => (
                                  <div
                                    key={idx}
                                    className="h-11 rounded-[8px] bg-neutral-100 dark:bg-neutral-900 animate-pulse"
                                  />
                                ))}
                              </div>
                            ) : driveFiles.length === 0 ? (
                              <p className="p-5 text-center text-xs text-neutral-500">
                                No Drive files saved with web2js yet.
                              </p>
                            ) : (
                              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[220px] overflow-y-auto">
                                {driveFiles.map((file) => (
                                  <div
                                    key={file.id}
                                    className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-black dark:text-white truncate">
                                        {file.name}
                                      </p>
                                      <div className="flex items-center gap-2 text-[11px] text-neutral-500">
                                        <span>{formatDriveMimeLabel(file.mimeType)}</span>
                                        {file.webViewLink && (
                                          <a
                                            href={file.webViewLink}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="underline inline-flex items-center gap-0.5"
                                          >
                                            Open <ArrowUpRight className="w-3 h-3" />
                                          </a>
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingWorkspaceAction({
                                          kind: 'drive-delete',
                                          fileId: file.id,
                                          name: file.name,
                                        })
                                      }
                                      aria-label={`Delete ${file.name}`}
                                      className="w-7 h-7 rounded-[8px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-500 hover:text-black dark:hover:text-white shrink-0 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {selectedConnector.provider === 'google-docs' && (
                        <div className="space-y-3">
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              setWorkspaceNotice(null);
                              setPendingWorkspaceAction({
                                kind: 'docs-create',
                                title: newDocTitle.trim() || 'Website Brief',
                                initialText: `Created from web2js on ${new Date().toLocaleString()}.`,
                              });
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={newDocTitle}
                              onChange={(e) => setNewDocTitle(e.target.value)}
                              placeholder="New Google Doc title"
                              className="flex-1 h-9 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] text-xs outline-none focus:border-black dark:focus:border-white"
                            />
                            <button
                              type="submit"
                              className="primary-btn h-9 px-3 rounded-[10px] text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              + Create
                            </button>
                          </form>

                          <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] overflow-hidden">
                            <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-black dark:text-white">
                                Documents used with web2js
                              </span>
                              <button
                                type="button"
                                onClick={() => void loadDocs()}
                                disabled={docsLoading}
                                aria-label="Refresh Google Docs"
                                className="w-7 h-7 rounded-[8px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${docsLoading ? 'animate-spin' : ''}`}
                                />
                              </button>
                            </div>
                            {docsLoading ? (
                              <div className="p-3.5 space-y-2">
                                {[0, 1].map((idx) => (
                                  <div
                                    key={idx}
                                    className="h-11 rounded-[8px] bg-neutral-100 dark:bg-neutral-900 animate-pulse"
                                  />
                                ))}
                              </div>
                            ) : docs.length === 0 ? (
                              <p className="p-5 text-center text-xs text-neutral-500">
                                Create a Google Doc above to draft and update content live.
                              </p>
                            ) : (
                              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[220px] overflow-y-auto">
                                {docs.map((doc) => (
                                  <div
                                    key={doc.id}
                                    className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-black dark:text-white truncate">
                                        {doc.name}
                                      </p>
                                      {doc.webViewLink && (
                                        <a
                                          href={doc.webViewLink}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-[11px] text-neutral-500 underline inline-flex items-center gap-0.5"
                                        >
                                          Open <ArrowUpRight className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingWorkspaceAction({
                                          kind: 'docs-append',
                                          documentId: doc.id,
                                          documentTitle: doc.name,
                                          text: `Website note added on ${new Date().toLocaleString()}.`,
                                        })
                                      }
                                      className="h-7 px-2.5 rounded-[8px] border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold shrink-0 cursor-pointer"
                                    >
                                      + Add note
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {selectedConnector.provider === 'google-slides' && (
                        <div className="space-y-3">
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              setWorkspaceNotice(null);
                              setPendingWorkspaceAction({
                                kind: 'slides-create',
                                title: newDeckTitle.trim() || 'Website Pitch Deck',
                              });
                            }}
                            className="flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={newDeckTitle}
                              onChange={(e) => setNewDeckTitle(e.target.value)}
                              placeholder="New presentation title"
                              className="flex-1 h-9 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] text-xs outline-none focus:border-black dark:focus:border-white"
                            />
                            <button
                              type="submit"
                              className="primary-btn h-9 px-3 rounded-[10px] text-xs font-semibold shrink-0 cursor-pointer"
                            >
                              + Create
                            </button>
                          </form>

                          <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] overflow-hidden">
                            <div className="px-3.5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-black dark:text-white">
                                Presentations used with web2js
                              </span>
                              <button
                                type="button"
                                onClick={() => void loadPresentations()}
                                disabled={slidesLoading}
                                aria-label="Refresh Google Slides"
                                className="w-7 h-7 rounded-[8px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${slidesLoading ? 'animate-spin' : ''}`}
                                />
                              </button>
                            </div>
                            {slidesLoading ? (
                              <div className="p-3.5 space-y-2">
                                {[0, 1].map((idx) => (
                                  <div
                                    key={idx}
                                    className="h-11 rounded-[8px] bg-neutral-100 dark:bg-neutral-900 animate-pulse"
                                  />
                                ))}
                              </div>
                            ) : presentations.length === 0 ? (
                              <p className="p-5 text-center text-xs text-neutral-500">
                                Create a presentation above to add slides live.
                              </p>
                            ) : (
                              <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-[220px] overflow-y-auto">
                                {presentations.map((deck) => (
                                  <div
                                    key={deck.id}
                                    className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-black dark:text-white truncate">
                                        {deck.name}
                                      </p>
                                      {deck.webViewLink && (
                                        <a
                                          href={deck.webViewLink}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-[11px] text-neutral-500 underline inline-flex items-center gap-0.5"
                                        >
                                          Open <ArrowUpRight className="w-3 h-3" />
                                        </a>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingWorkspaceAction({
                                          kind: 'slides-add-slide',
                                          presentationId: deck.id,
                                          presentationTitle: deck.name,
                                          slideTitle: 'Website Overview',
                                          slideBody: `Added from web2js on ${new Date().toLocaleString()}.`,
                                        })
                                      }
                                      className="h-7 px-2.5 rounded-[8px] border border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold shrink-0 cursor-pointer"
                                    >
                                      + Test slide
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : selectedConnector.provider === 'oauth' && selectedConnector.oauthProvider ? (
                <div className="p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] space-y-3">
                  {oauthError && (
                    <div className="p-3 rounded-[10px] border border-black dark:border-white bg-neutral-100 dark:bg-neutral-900 text-xs text-black dark:text-white leading-relaxed">
                      {oauthError}
                    </div>
                  )}

                  {oauthConnections[selectedConnector.oauthProvider]?.connected ? (
                    <div className="space-y-3">
                      <div className="p-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-black dark:text-white">
                            {selectedConnector.name} connected via OAuth
                          </p>
                          <p className="text-xs text-neutral-500 truncate">
                            {oauthConnections[selectedConnector.oauthProvider].label}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={oauthBusy === selectedConnector.oauthProvider}
                          onClick={() => void handleDisconnectOAuth(selectedConnector.oauthProvider!)}
                          className="h-8 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          Disconnect
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                        Connect {selectedConnector.name} securely using OAuth 2.0 popup sign-in. Tokens are kept strictly server-side in an encrypted HTTP-only session.
                      </p>

                      <button
                        type="button"
                        disabled={oauthBusy === selectedConnector.oauthProvider}
                        onClick={() => void handleConnectOAuth(selectedConnector.oauthProvider!)}
                        className="primary-btn w-full h-11 rounded-[10px] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        {oauthBusy === selectedConnector.oauthProvider && (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        )}
                        <span>
                          {oauthBusy === selectedConnector.oauthProvider
                            ? 'Waiting for sign-in...'
                            : `Connect ${selectedConnector.name}`}
                        </span>
                      </button>

                      {!oauthProviders[selectedConnector.oauthProvider]?.configured && (
                        <div className="p-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 space-y-2 text-[11px]">
                          <p className="font-semibold text-black dark:text-white">
                            One-time OAuth setup required
                          </p>
                          <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">
                            Add{' '}
                            <span className="font-mono text-black dark:text-white">
                              {(oauthProviders[selectedConnector.oauthProvider]?.envKeys || []).join(' & ')}
                            </span>{' '}
                            in Settings &gt; Secrets (or Worker secrets) and register this callback URL:
                          </p>
                          <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[8px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black font-mono">
                            <span className="truncate">
                              {oauthCallbackUrl || `${window.location.origin}/auth/callback`}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const cb = oauthCallbackUrl || `${window.location.origin}/auth/callback`;
                                void navigator.clipboard.writeText(cb).catch(() => undefined);
                                setCopiedCb(true);
                                window.setTimeout(() => setCopiedCb(false), 1500);
                              }}
                              className="inline-flex items-center gap-1 font-sans font-semibold underline shrink-0 cursor-pointer"
                            >
                              {copiedCb ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedCb ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] space-y-3">
                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    Enable {selectedConnector.name} to let the generator build forms, hooks, and actions tailored for it whenever you ask in chat.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleToggleStandard(selectedConnector)}
                    className={`w-full h-11 rounded-[10px] text-sm font-semibold cursor-pointer ${
                      selectedConnector.enabled
                        ? 'border border-neutral-300 dark:border-neutral-700 text-black dark:text-white'
                        : 'primary-btn'
                    }`}
                  >
                    {selectedConnector.enabled
                      ? `Disconnect ${selectedConnector.name}`
                      : `Connect ${selectedConnector.name}`}
                  </button>
                  {selectedConnector.isCustom && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCustom(selectedConnector.id)}
                      className="w-full h-9 rounded-[10px] text-xs font-medium text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      Remove custom connector
                    </button>
                  )}
                </div>
              )}

              {/* Prompt Shortcut */}
              <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0D0D] space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
                  Try saying in chat
                </p>
                <p className="text-xs text-black dark:text-white">
                  &ldquo;{selectedConnector.promptExample}&rdquo;
                </p>
                {onUsePrompt && (
                  <button
                    type="button"
                    onClick={() => {
                      onUsePrompt(selectedConnector.promptExample);
                      onClose();
                    }}
                    className="h-9 px-3.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Use in prompt</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ADD CUSTOM FORM */}
          {addingCustom && (
            <form onSubmit={handleAddCustom} className="space-y-4 pt-1">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-black dark:text-white block">
                  Connection name
                </label>
                <input
                  type="text"
                  required
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="e.g. Square Bookings, HubSpot, Zapier"
                  className="w-full h-11 px-3.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] text-sm outline-none focus:border-black dark:focus:border-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-black dark:text-white block">
                  What should it do on your website?
                </label>
                <textarea
                  rows={3}
                  value={customDescription}
                  onChange={(e) => setCustomDescription(e.target.value)}
                  placeholder="e.g. Send booking confirmations and customer details when someone submits the form"
                  className="w-full p-3.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] text-sm outline-none focus:border-black dark:focus:border-white resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-black dark:text-white block">
                  Category
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['home', 'grow', 'sell'] as ConnectorCategory[]).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCustomCategory(cat)}
                      className={`h-9 rounded-[10px] border text-xs font-semibold capitalize cursor-pointer ${
                        customCategory === cat
                          ? 'bg-black text-white dark:bg-white dark:text-black border-black dark:border-white'
                          : 'border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                className="primary-btn w-full h-11 text-sm font-semibold cursor-pointer"
              >
                Add connector
              </button>
            </form>
          )}

          {/* SETTINGS VIEW */}
          {settingsOpen && (
            <div className="space-y-3 pt-1">
              <div className="p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0D0D] space-y-2">
                <div className="flex items-center justify-between text-sm font-semibold">
                  <span>Active connectors</span>
                  <span>
                    {enabledCount}
                    {planConfig.maxMcpConnectors !== null
                      ? ` / ${planConfig.maxMcpConnectors}`
                      : ' (Unlimited)'}
                  </span>
                </div>
                <p className="text-xs text-neutral-500">
                  Plan: {planConfig.name}. Enabled connectors are automatically shared with the website builder so you can connect forms and features just by asking.
                </p>
                {planConfig.maxMcpConnectors !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenPlans();
                    }}
                    className="primary-btn h-9 px-3.5 text-xs font-semibold cursor-pointer mt-1"
                  >
                    Upgrade plan
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleDisconnectAll}
                className="w-full h-10 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-black dark:text-white cursor-pointer"
              >
                Disconnect all connectors
              </button>
            </div>
          )}
        </div>
      </BottomSheet>

      <CalendarEventConfirmModal
        action={pendingAction}
        busy={confirmBusy}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => void handleConfirmCalendarAction()}
      />

      <WorkspaceConfirmModal
        action={pendingWorkspaceAction}
        busy={workspaceConfirmBusy}
        onCancel={() => setPendingWorkspaceAction(null)}
        onConfirm={() => void handleConfirmWorkspaceAction()}
      />
    </>
  );
}
