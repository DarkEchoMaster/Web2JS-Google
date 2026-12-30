import type { StudioMessage } from '../components/StudioView.tsx';
import type { ChatThreadSummary } from '../components/ChatsView.tsx';

const CHAT_CACHE_PREFIX = 'web2js_chat_v1_';
const MAX_CACHED_MESSAGES = 200;

/** Track which sites we've already fetched from the DB in this tab to avoid repeat reads. */
const loadedSiteChatIds = new Set<string>();
const loadedOwnerThreadIds = new Set<string>();

function sanitizeMessageForDb(msg: StudioMessage): StudioMessage {
  return {
    id: msg.id,
    role: msg.role,
    text: String(msg.text || '').slice(0, 8000),
    timestamp: String(msg.timestamp || '').slice(0, 40),
    ...(msg.stepSummary ? { stepSummary: msg.stepSummary.slice(0, 140) } : {}),
    ...(Array.isArray(msg.highlights) && msg.highlights.length > 0
      ? { highlights: msg.highlights.slice(0, 8).map((h) => String(h).slice(0, 200)) }
      : {}),
    ...(Array.isArray(msg.progressSteps) && msg.progressSteps.length > 0
      ? {
          progressSteps: msg.progressSteps.slice(0, 16).map((p) => ({
            stage: String(p.stage || '').slice(0, 120),
            detail: String(p.detail || '').slice(0, 240),
          })),
        }
      : {}),
    ...(msg.showPreviewCard ? { showPreviewCard: true } : {}),
    ...(msg.isError ? { isError: true } : {}),
    ...(msg.errorDetail ? { errorDetail: String(msg.errorDetail).slice(0, 600) } : {}),
    ...(msg.retryPrompt ? { retryPrompt: String(msg.retryPrompt).slice(0, 1200) } : {}),
    // Store attachment metadata only (never large base64 data URLs) to keep D1 rows compact.
    ...(Array.isArray(msg.attachments) && msg.attachments.length > 0
      ? {
          attachments: msg.attachments.slice(0, 5).map((att) => ({
            id: att.id,
            name: String(att.name || 'file').slice(0, 120),
            kind: att.kind,
            mimeType: String(att.mimeType || 'application/octet-stream').slice(0, 100),
            ...(typeof att.sizeBytes === 'number' ? { sizeBytes: att.sizeBytes } : {}),
          })),
        }
      : {}),
  };
}

export function readCachedSiteMessages(siteId: string): StudioMessage[] {
  if (!siteId) return [];
  try {
    const raw = localStorage.getItem(`${CHAT_CACHE_PREFIX}${siteId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StudioMessage[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedSiteMessages(siteId: string, messages: StudioMessage[]): void {
  if (!siteId) return;
  try {
    const trimmed = messages.slice(-MAX_CACHED_MESSAGES).map(sanitizeMessageForDb);
    localStorage.setItem(`${CHAT_CACHE_PREFIX}${siteId}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCachedSiteMessages(siteId: string): void {
  if (!siteId) return;
  loadedSiteChatIds.delete(siteId);
  try {
    localStorage.removeItem(`${CHAT_CACHE_PREFIX}${siteId}`);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Loads full chat history for a project once per session from Cloudflare D1 (with local cache fallback).
 * Returns null if already fetched and nothing newer needed.
 */
export async function fetchSiteChatHistory(
  siteId: string,
  siteSlug: string,
  force = false
): Promise<StudioMessage[]> {
  const cached = readCachedSiteMessages(siteId);
  if (!siteId) return cached;
  if (!force && loadedSiteChatIds.has(siteId)) {
    return cached;
  }

  try {
    const qs = siteSlug ? `?siteSlug=${encodeURIComponent(siteSlug)}` : '';
    const res = await fetch(`/api/sites/${encodeURIComponent(siteId)}/chat${qs}`, {
      cache: 'no-store',
    });
    if (!res.ok) return cached;
    const data = (await res.json()) as { ok?: boolean; messages?: StudioMessage[] };
    loadedSiteChatIds.add(siteId);
    if (!Array.isArray(data.messages)) return cached;
    if (data.messages.length === 0 && cached.length > 0) {
      return cached;
    }
    writeCachedSiteMessages(siteId, data.messages);
    return data.messages;
  } catch {
    return cached;
  }
}

/**
 * Persists one or more chat messages in a single batched POST request to D1.
 */
export async function persistSiteChatMessages(payload: {
  siteId: string;
  siteSlug: string;
  ownerId: string;
  messages: StudioMessage[];
}): Promise<void> {
  if (!payload.siteId || !payload.messages.length) return;
  const cleanMessages = payload.messages.map(sanitizeMessageForDb);

  // Merge immediately into local cache so switching projects is instantaneous.
  const existing = readCachedSiteMessages(payload.siteId);
  const byId = new Map<string, StudioMessage>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of cleanMessages) byId.set(m.id, m);
  writeCachedSiteMessages(payload.siteId, [...byId.values()]);
  loadedSiteChatIds.add(payload.siteId);

  try {
    await fetch(`/api/sites/${encodeURIComponent(payload.siteId)}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteSlug: payload.siteSlug || payload.siteId,
        ownerId: payload.ownerId || 'public',
        messages: cleanMessages,
      }),
    });
  } catch {
    // Non-fatal: messages stay cached locally until next interaction
  }
}

export async function deleteSiteChatHistory(siteId: string): Promise<void> {
  clearCachedSiteMessages(siteId);
  if (!siteId) return;
  try {
    await fetch(`/api/sites/${encodeURIComponent(siteId)}/chat`, {
      method: 'DELETE',
    });
  } catch {
    // Non-fatal
  }
}

/**
 * Fetches latest chat thread summaries once per signed-in user session to populate ChatsView across devices.
 */
export async function fetchChatThreadsFromDb(ownerId: string): Promise<ChatThreadSummary[] | null> {
  if (!ownerId || loadedOwnerThreadIds.has(ownerId)) return null;
  try {
    const res = await fetch(`/api/chats?ownerId=${encodeURIComponent(ownerId)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; threads?: ChatThreadSummary[] };
    loadedOwnerThreadIds.add(ownerId);
    return Array.isArray(data.threads) ? data.threads : null;
  } catch {
    return null;
  }
}
