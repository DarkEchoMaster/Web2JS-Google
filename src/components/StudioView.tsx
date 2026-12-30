import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Paperclip,
  Plug2,
  Plus,
  RefreshCw,
  Save,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BASE_HOST_DOMAIN,
  type NeonAccentId,
  type WebsiteDocument,
} from '../types.ts';
import { buildSingleFileHtml } from '../lib/siteCompiler.ts';
import { downloadSiteZip } from '../lib/exportZip.ts';
import { BrandMark } from './BrandMark.tsx';
import { BottomSheet } from './BottomSheet.tsx';
import {
  CalendarEventConfirmModal,
  type PendingCalendarEventAction,
} from './CalendarEventConfirmModal.tsx';
import {
  CalendarAuthError,
  createGoogleCalendarEvent,
  isGoogleCalendarConnected,
  listGoogleCalendarEvents,
} from '../lib/googleCalendar.ts';
import {
  addGoogleSlideWithText,
  appendGoogleDocText,
  appendGoogleSheetRow,
  createGoogleDoc,
  createGoogleDriveFile,
  createGooglePresentation,
  createGoogleSpreadsheet,
  isGoogleWorkspaceConnected,
  listAppDocs,
  listAppPresentations,
  listAppSpreadsheets,
  listGoogleDriveFiles,
  sendGmailMessage,
  WorkspaceAuthError,
} from '../lib/googleWorkspace.ts';
import {
  WorkspaceConfirmModal,
  type PendingWorkspaceAction,
} from './WorkspaceConfirmModal.tsx';

export interface ChatAttachment {
  id: string;
  name: string;
  kind: 'image' | 'file';
  mimeType: string;
  sizeBytes?: number;
  dataUrl?: string;
  textContent?: string;
}

const MAX_ATTACHMENTS = 5;
const MAX_TEXT_CHARS = 10000;
const TEXT_EXT_RE = /\.(txt|md|csv|json|xml|svg|html?|css|js|ts|tsx|jsx|yml|yaml|env|sql)$/i;

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read file'));
    reader.readAsText(file);
  });
}

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Could not read image'));
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => resolve(rawUrl);
      img.onload = () => {
        try {
          const maxDim = 960;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round((img.width || 1) * scale));
          const h = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          const out = canvas.toDataURL(outMime, outMime === 'image/jpeg' ? 0.78 : undefined);
          resolve(out.length > 650000 ? canvas.toDataURL('image/jpeg', 0.65) : out);
        } catch {
          resolve(rawUrl);
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

function describeSiteStatus(site: WebsiteDocument): string {
  const htmlLen = site.htmlCode?.trim().length ?? 0;
  if (htmlLen > 100 || site.blocks.length > 0) {
    return site.status === 'published' ? 'Live' : 'Ready';
  }
  return 'Draft';
}

export interface GenerationStep {
  stage: string;
  detail: string;
}

export interface StudioMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  attachments?: ChatAttachment[];
  stepSummary?: string;
  highlights?: string[];
  progressSteps?: GenerationStep[];
  showPreviewCard?: boolean;
  isError?: boolean;
  errorDetail?: string;
  retryPrompt?: string;
}

interface StudioViewProps {
  site: WebsiteDocument;
  messages: StudioMessage[];
  liveProgress: GenerationStep[];
  onClose: () => void;
  onUpdateSite?: (updater: (prev: WebsiteDocument) => WebsiteDocument) => void;
  onUpdateCodeFile?: (file: 'htmlCode' | 'cssCode' | 'jsCode', content: string) => void;
  onSendPrompt: (
    prompt: string,
    accent: NeonAccentId,
    darkTheme: boolean,
    attachments?: ChatAttachment[]
  ) => Promise<void>;
  onSave: () => Promise<void>;
  onOpenPublishSheet: () => void;
  onOpenAnalytics: () => void;
  onOpenConnectors?: () => void;
  onDeleteSite: () => Promise<void>;
  prefillPrompt?: string | null;
  onClearPrefill?: () => void;
  generating: boolean;
  saving: boolean;
  publishing: boolean;
  isDirty: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
}

type MobilePane = 'chat' | 'preview';

export function StudioView({
  site,
  messages,
  liveProgress,
  onClose,
  onSendPrompt,
  onSave,
  onOpenPublishSheet,
  onOpenAnalytics,
  onOpenConnectors,
  onDeleteSite,
  prefillPrompt,
  onClearPrefill,
  generating,
  saving,
  publishing,
  isDirty,
  statusMessage,
  errorMessage,
}: StudioViewProps) {
  const [mobilePane, setMobilePane] = useState<MobilePane>('chat');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);
  const [pendingCalendarReq, setPendingCalendarReq] = useState<{
    action: PendingCalendarEventAction;
    requestId?: string;
  } | null>(null);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [pendingWorkspaceReq, setPendingWorkspaceReq] = useState<{
    action: PendingWorkspaceAction;
    requestId?: string;
    pendingHeaders?: string[];
    replyType:
      | 'WEB2JS_GMAIL_SENT'
      | 'WEB2JS_SHEETS_ROW_ADDED'
      | 'WEB2JS_DRIVE_FILE_CREATED'
      | 'WEB2JS_DOCS_CREATED'
      | 'WEB2JS_DOCS_APPENDED'
      | 'WEB2JS_SLIDES_CREATED'
      | 'WEB2JS_SLIDES_SLIDE_ADDED';
    cancelType:
      | 'WEB2JS_GMAIL_CANCELLED'
      | 'WEB2JS_SHEETS_CANCELLED'
      | 'WEB2JS_DRIVE_CANCELLED'
      | 'WEB2JS_DOCS_CANCELLED'
      | 'WEB2JS_SLIDES_CANCELLED';
    notConnectedType:
      | 'WEB2JS_GMAIL_NOT_CONNECTED'
      | 'WEB2JS_SHEETS_NOT_CONNECTED'
      | 'WEB2JS_DRIVE_NOT_CONNECTED'
      | 'WEB2JS_DOCS_NOT_CONNECTED'
      | 'WEB2JS_SLIDES_NOT_CONNECTED';
    errorType:
      | 'WEB2JS_GMAIL_ERROR'
      | 'WEB2JS_SHEETS_ERROR'
      | 'WEB2JS_DRIVE_ERROR'
      | 'WEB2JS_DOCS_ERROR'
      | 'WEB2JS_SLIDES_ERROR';
  } | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);

  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const anyFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (prefillPrompt) {
      setPrompt(prefillPrompt);
      setMobilePane('chat');
      onClearPrefill?.();
    }
  }, [prefillPrompt, onClearPrefill]);

  useEffect(() => {
    if (!attachMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (attachMenuWrapRef.current && !attachMenuWrapRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setAttachMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [attachMenuOpen]);

  useEffect(() => {
    if (!uploadNotice) return;
    const timer = window.setTimeout(() => setUploadNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [uploadNotice]);

  useEffect(() => {
    const postToPreview = (message: Record<string, unknown>) => {
      previewIframeRef.current?.contentWindow?.postMessage(message, '*');
    };

    const handleMessage = async (event: MessageEvent) => {
      const iframeWindow = previewIframeRef.current?.contentWindow;
      if (!iframeWindow || event.source !== iframeWindow) return;
      const data = event.data as
        | {
            type?: string;
            requestId?: string;
            op?: string;
            collection?: string;
            id?: string;
            formName?: string;
            payload?: {
              summary?: string;
              description?: string;
              startDateTime?: string;
              endDateTime?: string;
              attendeeEmail?: string;
              [key: string]: unknown;
            };
          }
        | undefined;
      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'WEB2JS_DB_REQUEST' && data.requestId) {
        const slug = (site.slug || '').toLowerCase();
        const collection = String(data.collection || '').toLowerCase();
        const validSlug = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/.test(slug);
        const validCol = /^[a-z0-9_-]{1,32}$/.test(collection);
        if (!validSlug) {
          postToPreview({
            type: 'WEB2JS_DB_RESPONSE',
            requestId: data.requestId,
            ok: false,
            error: 'Invalid site slug.',
          });
          return;
        }
        try {
          let resp: Response;
          if (data.op === 'list' && validCol) {
            resp = await fetch(
              `/api/sites/${encodeURIComponent(slug)}/data/${encodeURIComponent(collection)}`,
              { cache: 'no-store' }
            );
          } else if (data.op === 'create' && validCol) {
            resp = await fetch(
              `/api/sites/${encodeURIComponent(slug)}/data/${encodeURIComponent(collection)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data.payload && typeof data.payload === 'object' ? data.payload : {}),
              }
            );
          } else if (data.op === 'remove' && validCol && data.id) {
            resp = await fetch(
              `/api/sites/${encodeURIComponent(slug)}/data/${encodeURIComponent(collection)}/${encodeURIComponent(String(data.id))}`,
              { method: 'DELETE' }
            );
          } else if (data.op === 'submitForm') {
            resp = await fetch(`/api/sites/${encodeURIComponent(slug)}/forms`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                formName: String(data.formName || 'contact').slice(0, 24),
                payload: data.payload && typeof data.payload === 'object' ? data.payload : {},
              }),
            });
          } else {
            postToPreview({
              type: 'WEB2JS_DB_RESPONSE',
              requestId: data.requestId,
              ok: false,
              error: 'Unsupported database operation.',
            });
            return;
          }
          const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
          postToPreview({
            type: 'WEB2JS_DB_RESPONSE',
            requestId: data.requestId,
            ok: resp.ok,
            data: json,
            error: resp.ok ? undefined : String(json.error || `Backend returned ${resp.status}`),
          });
        } catch (err) {
          postToPreview({
            type: 'WEB2JS_DB_RESPONSE',
            requestId: data.requestId,
            ok: false,
            error: err instanceof Error ? err.message : 'Backend request failed.',
          });
        }
        return;
      }

      if (data.type === 'WEB2JS_CALENDAR_LIST_EVENTS') {
        if (!isGoogleCalendarConnected()) {
          postToPreview({
            type: 'WEB2JS_CALENDAR_NOT_CONNECTED',
            requestId: data.requestId,
          });
          return;
        }
        try {
          const events = await listGoogleCalendarEvents(10);
          postToPreview({
            type: 'WEB2JS_CALENDAR_EVENTS_RESULT',
            requestId: data.requestId,
            events,
          });
        } catch (err) {
          postToPreview({
            type: err instanceof CalendarAuthError
              ? 'WEB2JS_CALENDAR_NOT_CONNECTED'
              : 'WEB2JS_CALENDAR_ERROR',
            requestId: data.requestId,
            error: err instanceof Error ? err.message : 'Could not load calendar events.',
          });
        }
      } else if (data.type === 'WEB2JS_CALENDAR_CREATE_EVENT') {
        if (!isGoogleCalendarConnected()) {
          postToPreview({
            type: 'WEB2JS_CALENDAR_NOT_CONNECTED',
            requestId: data.requestId,
          });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        const startIso = payload.startDateTime || new Date(Date.now() + 3600000).toISOString();
        const endIso =
          payload.endDateTime ||
          new Date(new Date(startIso).getTime() + 30 * 60 * 1000).toISOString();
        setPendingCalendarReq({
          requestId: data.requestId,
          action: {
            mode: 'create',
            summary: payload.summary || 'Website Booking',
            description: payload.description || '',
            startDateTime: startIso,
            endDateTime: endIso,
            attendeeEmail: payload.attendeeEmail || '',
          },
        });
      } else if (data.type === 'WEB2JS_GMAIL_SEND') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({
            type: 'WEB2JS_GMAIL_NOT_CONNECTED',
            requestId: data.requestId,
          });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        setPendingWorkspaceReq({
          requestId: data.requestId,
          replyType: 'WEB2JS_GMAIL_SENT',
          cancelType: 'WEB2JS_GMAIL_CANCELLED',
          notConnectedType: 'WEB2JS_GMAIL_NOT_CONNECTED',
          errorType: 'WEB2JS_GMAIL_ERROR',
          action: {
            kind: 'gmail-send',
            to: String(payload.to || '').trim(),
            subject: String(payload.subject || 'Message from website').trim(),
            body: String(payload.body || ''),
            replyTo: payload.replyTo ? String(payload.replyTo) : undefined,
          },
        });
      } else if (data.type === 'WEB2JS_SHEETS_LIST') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({
            type: 'WEB2JS_SHEETS_NOT_CONNECTED',
            requestId: data.requestId,
          });
          return;
        }
        try {
          const spreadsheets = await listAppSpreadsheets(15);
          postToPreview({
            type: 'WEB2JS_SHEETS_LIST_RESULT',
            requestId: data.requestId,
            spreadsheets,
          });
        } catch (err) {
          postToPreview({
            type: err instanceof WorkspaceAuthError
              ? 'WEB2JS_SHEETS_NOT_CONNECTED'
              : 'WEB2JS_SHEETS_ERROR',
            requestId: data.requestId,
            error: err instanceof Error ? err.message : 'Could not load spreadsheets.',
          });
        }
      } else if (data.type === 'WEB2JS_SHEETS_APPEND_ROW') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({
            type: 'WEB2JS_SHEETS_NOT_CONNECTED',
            requestId: data.requestId,
          });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        const values = Array.isArray(payload.values)
          ? payload.values.map((v: unknown) => String(v ?? ''))
          : [new Date().toISOString(), String(payload.value || '')];
        try {
          let spreadsheetId = String(payload.spreadsheetId || '').trim();
          let spreadsheetName = String(payload.spreadsheetName || 'Website Submissions').trim();
          if (!spreadsheetId) {
            const existing = await listAppSpreadsheets(1);
            if (existing.length > 0) {
              spreadsheetId = existing[0].id;
              spreadsheetName = existing[0].name;
            } else {
              spreadsheetName = `${spreadsheetName} (new spreadsheet)`;
            }
          }
          setPendingWorkspaceReq({
            requestId: data.requestId,
            replyType: 'WEB2JS_SHEETS_ROW_ADDED',
            cancelType: 'WEB2JS_SHEETS_CANCELLED',
            notConnectedType: 'WEB2JS_SHEETS_NOT_CONNECTED',
            errorType: 'WEB2JS_SHEETS_ERROR',
            pendingHeaders: Array.isArray(payload.headers)
              ? payload.headers.map((h: unknown) => String(h ?? ''))
              : undefined,
            action: {
              kind: 'sheets-append',
              spreadsheetId,
              spreadsheetName,
              values,
            },
          });
        } catch (err) {
          postToPreview({
            type: err instanceof WorkspaceAuthError
              ? 'WEB2JS_SHEETS_NOT_CONNECTED'
              : 'WEB2JS_SHEETS_ERROR',
            requestId: data.requestId,
            error: err instanceof Error ? err.message : 'Could not prepare spreadsheet row.',
          });
        }
      } else if (data.type === 'WEB2JS_DRIVE_LIST_FILES') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({
            type: 'WEB2JS_DRIVE_NOT_CONNECTED',
            requestId: data.requestId,
          });
          return;
        }
        try {
          const files = await listGoogleDriveFiles(20);
          postToPreview({
            type: 'WEB2JS_DRIVE_FILES_RESULT',
            requestId: data.requestId,
            files,
          });
        } catch (err) {
          postToPreview({
            type: err instanceof WorkspaceAuthError
              ? 'WEB2JS_DRIVE_NOT_CONNECTED'
              : 'WEB2JS_DRIVE_ERROR',
            requestId: data.requestId,
            error: err instanceof Error ? err.message : 'Could not load Drive files.',
          });
        }
      } else if (data.type === 'WEB2JS_DRIVE_CREATE_FILE') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({
            type: 'WEB2JS_DRIVE_NOT_CONNECTED',
            requestId: data.requestId,
          });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        setPendingWorkspaceReq({
          requestId: data.requestId,
          replyType: 'WEB2JS_DRIVE_FILE_CREATED',
          cancelType: 'WEB2JS_DRIVE_CANCELLED',
          notConnectedType: 'WEB2JS_DRIVE_NOT_CONNECTED',
          errorType: 'WEB2JS_DRIVE_ERROR',
          action: {
            kind: 'drive-create',
            name: String(payload.name || 'website-file.txt').trim(),
            content: String(payload.content || ''),
            mimeType: payload.mimeType ? String(payload.mimeType) : 'text/plain',
          },
        });
      } else if (data.type === 'WEB2JS_DOCS_LIST') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({ type: 'WEB2JS_DOCS_NOT_CONNECTED', requestId: data.requestId });
          return;
        }
        try {
          const docs = await listAppDocs(20);
          postToPreview({ type: 'WEB2JS_DOCS_LIST_RESULT', requestId: data.requestId, docs });
        } catch (err) {
          postToPreview({
            type: err instanceof WorkspaceAuthError ? 'WEB2JS_DOCS_NOT_CONNECTED' : 'WEB2JS_DOCS_ERROR',
            requestId: data.requestId,
            error: err instanceof Error ? err.message : 'Could not load Google Docs.',
          });
        }
      } else if (data.type === 'WEB2JS_DOCS_CREATE') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({ type: 'WEB2JS_DOCS_NOT_CONNECTED', requestId: data.requestId });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        setPendingWorkspaceReq({
          requestId: data.requestId,
          replyType: 'WEB2JS_DOCS_CREATED',
          cancelType: 'WEB2JS_DOCS_CANCELLED',
          notConnectedType: 'WEB2JS_DOCS_NOT_CONNECTED',
          errorType: 'WEB2JS_DOCS_ERROR',
          action: {
            kind: 'docs-create',
            title: String(payload.title || 'Untitled Document').trim(),
            initialText: payload.initialText ? String(payload.initialText) : undefined,
          },
        });
      } else if (data.type === 'WEB2JS_DOCS_APPEND') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({ type: 'WEB2JS_DOCS_NOT_CONNECTED', requestId: data.requestId });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        setPendingWorkspaceReq({
          requestId: data.requestId,
          replyType: 'WEB2JS_DOCS_APPENDED',
          cancelType: 'WEB2JS_DOCS_CANCELLED',
          notConnectedType: 'WEB2JS_DOCS_NOT_CONNECTED',
          errorType: 'WEB2JS_DOCS_ERROR',
          action: {
            kind: 'docs-append',
            documentId: String(payload.documentId || '').trim(),
            documentTitle: String(payload.documentTitle || 'Google Doc').trim(),
            text: String(payload.text || ''),
          },
        });
      } else if (data.type === 'WEB2JS_SLIDES_LIST') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({ type: 'WEB2JS_SLIDES_NOT_CONNECTED', requestId: data.requestId });
          return;
        }
        try {
          const presentations = await listAppPresentations(20);
          postToPreview({
            type: 'WEB2JS_SLIDES_LIST_RESULT',
            requestId: data.requestId,
            presentations,
          });
        } catch (err) {
          postToPreview({
            type: err instanceof WorkspaceAuthError ? 'WEB2JS_SLIDES_NOT_CONNECTED' : 'WEB2JS_SLIDES_ERROR',
            requestId: data.requestId,
            error: err instanceof Error ? err.message : 'Could not load Google Slides.',
          });
        }
      } else if (data.type === 'WEB2JS_SLIDES_CREATE') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({ type: 'WEB2JS_SLIDES_NOT_CONNECTED', requestId: data.requestId });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        setPendingWorkspaceReq({
          requestId: data.requestId,
          replyType: 'WEB2JS_SLIDES_CREATED',
          cancelType: 'WEB2JS_SLIDES_CANCELLED',
          notConnectedType: 'WEB2JS_SLIDES_NOT_CONNECTED',
          errorType: 'WEB2JS_SLIDES_ERROR',
          action: {
            kind: 'slides-create',
            title: String(payload.title || 'Untitled Presentation').trim(),
          },
        });
      } else if (data.type === 'WEB2JS_SLIDES_ADD_SLIDE') {
        if (!isGoogleWorkspaceConnected()) {
          postToPreview({ type: 'WEB2JS_SLIDES_NOT_CONNECTED', requestId: data.requestId });
          onOpenConnectors?.();
          return;
        }
        const payload = data.payload || {};
        setPendingWorkspaceReq({
          requestId: data.requestId,
          replyType: 'WEB2JS_SLIDES_SLIDE_ADDED',
          cancelType: 'WEB2JS_SLIDES_CANCELLED',
          notConnectedType: 'WEB2JS_SLIDES_NOT_CONNECTED',
          errorType: 'WEB2JS_SLIDES_ERROR',
          action: {
            kind: 'slides-add-slide',
            presentationId: String(payload.presentationId || '').trim(),
            presentationTitle: String(payload.presentationTitle || 'Google Slides').trim(),
            slideTitle: String(payload.slideTitle || 'New Slide').trim(),
            slideBody: payload.slideBody ? String(payload.slideBody) : undefined,
          },
        });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onOpenConnectors, site.slug]);

  const handleConfirmPendingCalendar = async () => {
    if (!pendingCalendarReq) return;
    const { action, requestId } = pendingCalendarReq;
    const postToPreview = (message: Record<string, unknown>) => {
      previewIframeRef.current?.contentWindow?.postMessage(message, '*');
    };
    setCalendarBusy(true);
    try {
      const created = await createGoogleCalendarEvent({
        summary: action.summary,
        description: action.description,
        startDateTime: action.startDateTime || new Date().toISOString(),
        endDateTime:
          action.endDateTime || new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        attendeeEmail: action.attendeeEmail,
      });
      postToPreview({
        type: 'WEB2JS_CALENDAR_EVENT_CREATED',
        requestId,
        event: created,
      });
      setPendingCalendarReq(null);
    } catch (err) {
      postToPreview({
        type:
          err instanceof CalendarAuthError
            ? 'WEB2JS_CALENDAR_NOT_CONNECTED'
            : 'WEB2JS_CALENDAR_ERROR',
        requestId,
        error: err instanceof Error ? err.message : 'Could not add calendar event.',
      });
      setPendingCalendarReq(null);
    } finally {
      setCalendarBusy(false);
    }
  };

  const handleCancelPendingCalendar = () => {
    if (pendingCalendarReq) {
      previewIframeRef.current?.contentWindow?.postMessage(
        {
          type: 'WEB2JS_CALENDAR_CANCELLED',
          requestId: pendingCalendarReq.requestId,
        },
        '*'
      );
    }
    setPendingCalendarReq(null);
  };

  const handleConfirmPendingWorkspace = async () => {
    if (!pendingWorkspaceReq) return;
    const { action, requestId, replyType, notConnectedType, errorType } = pendingWorkspaceReq;
    const postToPreview = (message: Record<string, unknown>) => {
      previewIframeRef.current?.contentWindow?.postMessage(message, '*');
    };
    setWorkspaceBusy(true);
    try {
      let result: unknown = null;
      if (action.kind === 'gmail-send') {
        result = await sendGmailMessage({
          to: action.to,
          subject: action.subject,
          body: action.body,
          replyTo: action.replyTo,
        });
      } else if (action.kind === 'sheets-append') {
        let targetId = action.spreadsheetId;
        if (!targetId) {
          const cleanTitle = action.spreadsheetName.replace(/\s*\(new spreadsheet\)$/i, '').trim() || 'Website Submissions';
          const created = await createGoogleSpreadsheet(
            cleanTitle,
            pendingWorkspaceReq.pendingHeaders
          );
          targetId = created.spreadsheetId;
        }
        result = await appendGoogleSheetRow({
          spreadsheetId: targetId,
          values: action.values,
        });
      } else if (action.kind === 'drive-create') {
        result = await createGoogleDriveFile({
          name: action.name,
          content: action.content,
          mimeType: action.mimeType,
        });
      } else if (action.kind === 'docs-create') {
        result = await createGoogleDoc(action.title, action.initialText);
      } else if (action.kind === 'docs-append') {
        result = await appendGoogleDocText(action.documentId, action.text);
      } else if (action.kind === 'slides-create') {
        result = await createGooglePresentation(action.title);
      } else if (action.kind === 'slides-add-slide') {
        result = await addGoogleSlideWithText(
          action.presentationId,
          action.slideTitle,
          action.slideBody
        );
      }
      postToPreview({
        type: replyType,
        requestId,
        result,
      });
      setPendingWorkspaceReq(null);
    } catch (err) {
      postToPreview({
        type: err instanceof WorkspaceAuthError ? notConnectedType : errorType,
        requestId,
        error: err instanceof Error ? err.message : 'Google Workspace action failed.',
      });
      setPendingWorkspaceReq(null);
    } finally {
      setWorkspaceBusy(false);
    }
  };

  const handleCancelPendingWorkspace = () => {
    if (pendingWorkspaceReq) {
      previewIframeRef.current?.contentWindow?.postMessage(
        {
          type: pendingWorkspaceReq.cancelType,
          requestId: pendingWorkspaceReq.requestId,
        },
        '*'
      );
    }
    setPendingWorkspaceReq(null);
  };

  const previewHtml = useMemo(
    () => buildSingleFileHtml(site.htmlCode, site.cssCode, site.jsCode, site.slug),
    [site.htmlCode, site.cssCode, site.jsCode, site.slug]
  );

  const previewKey = useMemo(() => {
    let hash = 0;
    const sample = `${site.id}|${site.name}|${previewHtml.length}|${previewHtml.slice(0, 240)}|${previewHtml.slice(-240)}`;
    for (let i = 0; i < sample.length; i++) {
      hash = (hash * 31 + sample.charCodeAt(i)) | 0;
    }
    return `${site.id}-${hash}`;
  }, [site.id, site.name, previewHtml]);

  async function handleFilesPicked(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    setAttachMenuOpen(false);
    if (files.length === 0) return;

    const remainingSlots = MAX_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setUploadNotice(`You can attach up to ${MAX_ATTACHMENTS} items per message.`);
      return;
    }

    const picked = files.slice(0, remainingSlots);
    setUploadBusy(true);
    try {
      const added: ChatAttachment[] = [];
      for (const file of picked) {
        const isImage = file.type.startsWith('image/');
        if (isImage) {
          if (file.size > 12 * 1024 * 1024) {
            setUploadNotice(`${file.name} is too large (max 12 MB).`);
            continue;
          }
          const dataUrl = await compressImageToDataUrl(file);
          added.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            kind: 'image',
            mimeType: file.type || 'image/jpeg',
            sizeBytes: file.size,
            dataUrl,
          });
        } else {
          if (file.size > 5 * 1024 * 1024) {
            setUploadNotice(`${file.name} is too large (max 5 MB).`);
            continue;
          }
          let textContent: string | undefined;
          if (file.type.startsWith('text/') || TEXT_EXT_RE.test(file.name)) {
            const rawText = await readFileAsText(file);
            textContent = rawText.slice(0, MAX_TEXT_CHARS).trim();
          }
          added.push({
            id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            kind: 'file',
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            textContent,
          });
        }
      }
      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added].slice(0, MAX_ATTACHMENTS));
      }
    } catch {
      setUploadNotice('Could not attach one of those files. Please try again.');
    } finally {
      setUploadBusy(false);
    }
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  }

  function submitPrompt() {
    const cleaned = prompt.trim();
    const hasAttachments = attachments.length > 0;
    if ((!cleaned && !hasAttachments) || generating) return;
    if (cleaned.length < 4 && !hasAttachments) return;
    const outgoingPrompt =
      cleaned ||
      `Use the attached ${attachments.length === 1 ? 'file' : 'files'} (${attachments
        .map((a) => a.name)
        .join(', ')}) to update this website.`;
    const outgoingAttachments = hasAttachments ? [...attachments] : undefined;
    setPrompt('');
    setAttachments([]);
    setAttachMenuOpen(false);
    setMobilePane('chat');
    void onSendPrompt(outgoingPrompt, site.themeAccent, site.darkTheme, outgoingAttachments);
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    submitPrompt();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitPrompt();
    }
  }

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard may be unavailable
    }
  }

  const shareUrl = `https://${site.slug}.${BASE_HOST_DOMAIN}`;
  const canSend = !generating && (prompt.trim().length >= 4 || attachments.length > 0);

  return (
    <div className="fixed inset-0 h-[100dvh] z-40 flex flex-col bg-white dark:bg-black text-black dark:text-white">
      {/* Monochrome 10px Top Bar */}
      <header className="h-15 px-4 flex items-center justify-between gap-3 bg-white dark:bg-black border-b border-neutral-200 dark:border-neutral-800 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to projects"
          className="w-9 h-9 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center shrink-0 cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-900"
        >
          <X className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className="h-9 px-3.5 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center gap-2 min-w-0 max-w-[260px] cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-900"
        >
          <BrandMark className="w-5 h-5 shrink-0" />
          <span className="font-semibold text-sm truncate">{site.name}</span>
          <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobilePane(mobilePane === 'chat' ? 'preview' : 'chat')}
            aria-label={mobilePane === 'chat' ? 'Show preview' : 'Show chat'}
            className="lg:hidden w-9 h-9 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
          >
            {mobilePane === 'chat' ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void onSave()}
            disabled={saving}
            className="hidden lg:inline-flex h-9 px-3.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold items-center gap-1.5 whitespace-nowrap cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : isDirty ? 'Save' : 'Saved'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenPublishSheet}
            disabled={publishing}
            className="hidden lg:inline-flex primary-btn h-9 px-4 text-xs font-semibold items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <span>{publishing ? 'Publishing...' : site.status === 'published' ? 'Published' : 'Publish'}</span>
          </button>
        </div>
      </header>

      {/* Main Split: Chat + Live Preview */}
      <div className="flex-1 min-h-0 min-w-0 grid lg:grid-cols-[410px_1fr] overflow-hidden relative">
        {/* CHAT PANE */}
        <section
          className={`${
            mobilePane === 'chat' ? 'flex' : 'hidden'
          } lg:flex flex-col min-h-0 min-w-0 w-full max-w-full overflow-x-hidden bg-white dark:bg-black lg:border-r lg:border-neutral-200 lg:dark:border-neutral-800`}
        >
          {(statusMessage || errorMessage) && (
            <div
              className={`mx-4 mt-3 px-3.5 py-2 rounded-[10px] text-xs flex items-center justify-between gap-2 border min-w-0 ${
                errorMessage
                  ? 'border-black dark:border-white bg-neutral-100 dark:bg-neutral-900'
                  : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A]'
              }`}
            >
              <span className="min-w-0 truncate">{errorMessage || statusMessage}</span>
              {!errorMessage && site.status === 'published' && (
                <a
                  href={`/s/${site.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline whitespace-nowrap inline-flex items-center gap-1 shrink-0"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* Thread */}
          <div className="flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-hidden px-4 py-5 space-y-5">
            {messages.map((msg) => (
              <div key={msg.id} className="space-y-2.5 min-w-0 max-w-full">
                {msg.role === 'user' ? (
                  <div className="ml-auto max-w-[85%] space-y-2">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {msg.attachments.map((att) =>
                          att.kind === 'image' && att.dataUrl ? (
                            <img
                              key={att.id}
                              src={att.dataUrl}
                              alt={att.name}
                              className="w-20 h-20 object-cover rounded-[10px] border border-neutral-200 dark:border-neutral-800"
                            />
                          ) : (
                            <div
                              key={att.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs max-w-[200px]"
                            >
                              <FileText className="w-3.5 h-3.5 shrink-0 text-neutral-500" />
                              <span className="truncate">{att.name}</span>
                            </div>
                          )
                        )}
                      </div>
                    )}
                    <div className="rounded-[10px] bg-black text-white dark:bg-white dark:text-black px-3.5 py-2.5 text-sm leading-relaxed break-words [overflow-wrap:anywhere]">
                      {msg.text}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5 text-sm leading-relaxed min-w-0 max-w-full">
                    <div className="flex items-center gap-2 text-xs font-semibold text-neutral-500">
                      <BrandMark className="w-4 h-4 shrink-0" />
                      <span>web2js</span>
                      <span>·</span>
                      <span className="font-normal">{msg.timestamp}</span>
                    </div>

                    {msg.stepSummary && (
                      <div className="text-xs font-medium text-neutral-500 border-l-2 border-neutral-300 dark:border-neutral-700 pl-2.5 break-words [overflow-wrap:anywhere]">
                        {msg.stepSummary}
                      </div>
                    )}

                    {msg.progressSteps && msg.progressSteps.length > 0 && (
                      <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0A0A0A] p-3 space-y-1.5 min-w-0">
                        {msg.progressSteps.map((step, i) => (
                          <div key={`${step.stage}-${i}`} className="flex items-start gap-2 text-xs min-w-0">
                            <Check className="w-3.5 h-3.5 shrink-0 mt-0.5 text-black dark:text-white" />
                            <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                              <span className="font-semibold">{step.stage}</span>
                              {step.detail && (
                                <span className="text-neutral-500"> — {step.detail}</span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.isError ? (
                      <div className="rounded-[10px] border border-black dark:border-white bg-neutral-50 dark:bg-[#0D0D0D] p-3.5 space-y-3 min-w-0">
                        <div className="text-sm font-semibold break-words">{msg.text}</div>
                        {expandedErrorId === msg.id && msg.errorDetail && (
                          <p className="text-xs font-mono text-neutral-600 dark:text-neutral-400 break-words [overflow-wrap:anywhere]">
                            {msg.errorDetail}
                          </p>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedErrorId(expandedErrorId === msg.id ? null : msg.id)
                            }
                            className="h-9 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs font-semibold cursor-pointer"
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (msg.retryPrompt) {
                                void onSendPrompt(
                                  msg.retryPrompt,
                                  site.themeAccent,
                                  site.darkTheme
                                );
                              }
                            }}
                            className="primary-btn h-9 text-xs font-semibold cursor-pointer"
                          >
                            Try again
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="text-neutral-800 dark:text-neutral-200 break-words [overflow-wrap:anywhere]">
                          {msg.text}
                        </p>
                        {msg.highlights && msg.highlights.length > 0 && (
                          <ul className="space-y-1 text-xs text-neutral-600 dark:text-neutral-400 pl-4 list-disc min-w-0">
                            {msg.highlights.map((h, i) => (
                              <li key={i} className="break-words [overflow-wrap:anywhere]">
                                {h}
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}

                    {/* Inline Preview & Publish Card */}
                    {msg.showPreviewCard && !msg.isError && (
                      <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0D0D0D] p-3.5 space-y-3 min-w-0">
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold truncate">{site.name}</div>
                            <div className="text-[11px] font-mono text-neutral-500 truncate">
                              {site.slug}.{BASE_HOST_DOMAIN} · {describeSiteStatus(site)}
                            </div>
                          </div>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 shrink-0">
                            {site.status === 'published' ? 'Published' : 'Draft'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setMobilePane('preview')}
                            className="h-9 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                            <span>Preview</span>
                          </button>
                          <button
                            type="button"
                            onClick={onOpenPublishSheet}
                            className="primary-btn h-9 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Publish</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-3 text-xs text-neutral-400">
                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.text)}
                        aria-label="Copy message"
                        className="hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        {copiedKey === msg.id ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* Live streaming generation progress */}
            {generating && (
              <div className="rounded-[10px] border border-black/15 dark:border-white/20 bg-neutral-50 dark:bg-[#0A0A0A] p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Working on your website...</span>
                </div>
                <div className="space-y-1.5">
                  {liveProgress.map((step, i) => {
                    const isLatest = i === liveProgress.length - 1;
                    return (
                      <div key={`${step.stage}-${i}`} className="flex items-start gap-2 text-xs">
                        {isLatest ? (
                          <Loader2 className="w-3 h-3 animate-spin shrink-0 mt-0.5 text-neutral-500" />
                        ) : (
                          <Check className="w-3 h-3 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <span className={isLatest ? 'font-semibold' : 'text-neutral-600 dark:text-neutral-400'}>
                            {step.stage}
                          </span>
                          {step.detail && (
                            <span className="text-neutral-500"> — {step.detail}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Hidden file pickers for images, documents, and general attachments */}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => void handleFilesPicked(e)}
            className="hidden"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.csv,.json,.xml,.svg,.html,.css,.js,.ts,.tsx,.jsx,.pdf,.doc,.docx"
            multiple
            onChange={(e) => void handleFilesPicked(e)}
            className="hidden"
          />
          <input
            ref={anyFileInputRef}
            type="file"
            multiple
            onChange={(e) => void handleFilesPicked(e)}
            className="hidden"
          />

          {/* Chat Composer */}
          <form onSubmit={handleFormSubmit} className="p-3.5 border-t border-neutral-200 dark:border-neutral-800 shrink-0">
            <div className="rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 p-3">
              {uploadNotice && (
                <div className="mb-2 text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                  {uploadNotice}
                </div>
              )}

              {attachments.length > 0 && (
                <div className="mb-2.5 flex flex-wrap gap-2">
                  {attachments.map((att) => (
                    <div
                      key={att.id}
                      className="relative group flex items-center gap-2 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 p-1.5 pr-7 max-w-[190px]"
                    >
                      {att.kind === 'image' && att.dataUrl ? (
                        <img
                          src={att.dataUrl}
                          alt={att.name}
                          className="w-8 h-8 rounded-[6px] object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-[6px] bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4 text-neutral-600 dark:text-neutral-300" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium truncate">{att.name}</div>
                        {att.sizeBytes ? (
                          <div className="text-[10px] text-neutral-500">{formatBytes(att.sizeBytes)}</div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeAttachment(att.id)}
                        aria-label={`Remove ${att.name}`}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-white dark:bg-black border border-neutral-300 dark:border-neutral-700 flex items-center justify-center cursor-pointer hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <textarea
                ref={textareaRef}
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Tell me what to build or change..."
                className="w-full resize-none bg-transparent text-sm placeholder:text-neutral-400 focus:outline-none"
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <div ref={attachMenuWrapRef} className="relative">
                    {attachMenuOpen && (
                      <div
                        role="menu"
                        aria-label="Upload attachments"
                        className="absolute left-0 bottom-[calc(100%+10px)] z-50 w-56 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0D0D0D] shadow-xl p-1.5 space-y-0.5"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => imageInputRef.current?.click()}
                          className="w-full px-3 py-2.5 rounded-[8px] flex items-center gap-2.5 text-left text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                        >
                          <ImageIcon className="w-4 h-4 text-neutral-500 shrink-0" />
                          <span>Upload image</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => fileInputRef.current?.click()}
                          className="w-full px-3 py-2.5 rounded-[8px] flex items-center gap-2.5 text-left text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                        >
                          <FileText className="w-4 h-4 text-neutral-500 shrink-0" />
                          <span>Upload file</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => anyFileInputRef.current?.click()}
                          className="w-full px-3 py-2.5 rounded-[8px] flex items-center gap-2.5 text-left text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                        >
                          <Paperclip className="w-4 h-4 text-neutral-500 shrink-0" />
                          <span>Attach from device</span>
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={uploadBusy}
                      onClick={() => {
                        textareaRef.current?.blur();
                        setAttachMenuOpen((prev) => !prev);
                      }}
                      aria-label="Upload images, files, or attachments"
                      aria-expanded={attachMenuOpen}
                      className="w-8 h-8 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer disabled:opacity-50"
                    >
                      {uploadBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : attachMenuOpen ? (
                        <X className="w-4 h-4" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {onOpenConnectors && (
                    <button
                      type="button"
                      onClick={onOpenConnectors}
                      aria-label="Open connectors"
                      title="Connectors"
                      className="h-8 px-2.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center gap-1.5 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
                    >
                      <Plug2 className="w-3.5 h-3.5" />
                      <span>Connectors</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={!canSend}
                    aria-label="Send prompt"
                    className="primary-btn w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </form>
        </section>

        {/* LIVE PREVIEW PANE */}
        <section
          className={`${
            mobilePane === 'preview' ? 'flex' : 'hidden'
          } lg:flex flex-col min-h-0 bg-neutral-100 dark:bg-[#050505] relative`}
        >
          <div
            className={
              previewFullscreen
                ? 'fixed inset-0 z-50 bg-black flex flex-col'
                : 'flex-1 min-h-0 p-0 lg:p-4 relative'
            }
          >
            {previewFullscreen && (
              <div className="h-11 px-4 bg-black text-white border-b border-neutral-800 flex items-center justify-between shrink-0">
                <span className="text-xs font-semibold truncate">{site.name}</span>
                <button
                  type="button"
                  onClick={() => setPreviewFullscreen(false)}
                  className="h-7 px-2.5 rounded-[10px] border border-neutral-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-neutral-900"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit fullscreen</span>
                </button>
              </div>
            )}
            <iframe
              ref={previewIframeRef}
              key={previewKey}
              title={`${site.name} preview`}
              srcDoc={previewHtml}
              sandbox="allow-scripts allow-pointer-lock allow-forms allow-modals"
              className={
                previewFullscreen
                  ? 'flex-1 w-full h-full border-0 bg-white dark:bg-black'
                  : 'w-full h-full border-0 bg-white dark:bg-black lg:rounded-[10px] lg:border lg:border-neutral-300 lg:dark:border-neutral-800'
              }
            />
          </div>

          {/* Bottom Preview Action Bar */}
          <div className="h-[62px] px-4 bg-white dark:bg-black border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobilePane('chat')}
              className="lg:hidden h-9 px-3.5 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Chat</span>
            </button>

            <div className="hidden lg:flex items-center gap-2 text-xs text-neutral-500">
              <span className="font-mono">{site.slug}.{BASE_HOST_DOMAIN}</span>
              {isDirty && <span>· Unsaved</span>}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Expand preview fullscreen"
                onClick={() => setPreviewFullscreen(true)}
                className="w-9 h-9 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Project options"
                onClick={() => setSheetOpen(true)}
                className="w-9 h-9 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onOpenPublishSheet}
                className="primary-btn h-9 px-4 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {site.status === 'published' ? 'Published' : 'Publish'}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* PROJECT SHEET */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
          setConfirmDelete(false);
        }}
        ariaLabel="Project options"
        maxWidthClass="sm:max-w-[440px]"
        maxHeightClass="max-h-[88vh]"
      >
        <div className="px-5 pb-5 pt-1 space-y-4 overflow-y-auto flex-1">
          {/* Compact Summary Card */}
          <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BrandMark className="w-5 h-5 shrink-0" />
                <span className="font-semibold text-sm truncate">{site.name}</span>
              </div>
              <span className="text-xs text-neutral-500 shrink-0">
                {describeSiteStatus(site)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-neutral-500">
              <span className="font-mono truncate">{site.slug}.{BASE_HOST_DOMAIN}</span>
              <span className="font-semibold text-black dark:text-white">
                {site.status === 'published' ? 'Published' : 'Draft'}
              </span>
            </div>
          </div>

          {confirmDelete && (
            <div className="rounded-[10px] border border-black dark:border-white bg-neutral-50 dark:bg-neutral-900 p-3.5 space-y-2.5">
              <div className="text-xs font-semibold">Delete “{site.name}” permanently?</div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="h-8 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSheetOpen(false);
                    setConfirmDelete(false);
                    void onDeleteSite();
                  }}
                  className="primary-btn h-8 px-3 text-xs font-semibold cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          {/* Dual Action Tiles: Share & Publish */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleCopy('share', shareUrl)}
              className="h-[78px] rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#111111] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex flex-col items-center justify-center gap-1.5 font-semibold text-xs cursor-pointer"
            >
              {copiedKey === 'share' ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
              <span>{copiedKey === 'share' ? 'Copied' : 'Share URL'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSheetOpen(false);
                onOpenPublishSheet();
              }}
              className="h-[78px] rounded-[10px] bg-black text-white dark:bg-white dark:text-black flex flex-col items-center justify-center gap-1.5 font-semibold text-xs cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Publish</span>
            </button>
          </div>

          {/* Menu */}
          <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
            <button
              type="button"
              disabled={generating}
              onClick={() => {
                setSheetOpen(false);
                setMobilePane('chat');
                void onSendPrompt(
                  `Regenerate the entire "${site.name}" website from scratch with a rich mobile-first and desktop-responsive multi-page layout, crisp visuals, detailed content, working navigation, and interactive controls.`,
                  site.themeAccent,
                  site.darkTheme
                );
              }}
              className="w-full py-3 flex items-center gap-3 text-left hover:opacity-70 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className="w-4 h-4 text-neutral-500" />
              <span>Regenerate website</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSheetOpen(false);
                onOpenAnalytics();
              }}
              className="w-full py-3 flex items-center gap-3 text-left hover:opacity-70 cursor-pointer"
            >
              <BarChart3 className="w-4 h-4 text-neutral-500" />
              <span>Analytics</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSheetOpen(false);
                void downloadSiteZip(site);
              }}
              className="w-full py-3 flex items-center gap-3 text-left hover:opacity-70 cursor-pointer"
            >
              <Download className="w-4 h-4 text-neutral-500" />
              <span>Export ZIP</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSheetOpen(false);
                void onSave();
              }}
              disabled={saving}
              className="w-full py-3 flex items-center gap-3 text-left hover:opacity-70 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4 text-neutral-500" />
              <span>{saving ? 'Saving...' : 'Save project'}</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="w-full py-3 flex items-center gap-3 text-left hover:opacity-70 cursor-pointer font-medium"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete site</span>
            </button>
          </div>
        </div>
      </BottomSheet>

      <CalendarEventConfirmModal
        action={pendingCalendarReq?.action ?? null}
        busy={calendarBusy}
        onCancel={handleCancelPendingCalendar}
        onConfirm={() => void handleConfirmPendingCalendar()}
      />

      <WorkspaceConfirmModal
        action={pendingWorkspaceReq?.action ?? null}
        busy={workspaceBusy}
        onCancel={handleCancelPendingWorkspace}
        onConfirm={() => void handleConfirmPendingWorkspace()}
      />
    </div>
  );
}
