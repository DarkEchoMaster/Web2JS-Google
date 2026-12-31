/**
 * Cloudflare Workers + D1 SQL + Static Assets runtime for web2js.
 *
 * Self-contained Web API & D1 interfaces keep `tsc --noEmit` green alongside
 * Node/Express (`server.ts`) without requiring conflicting global worker types.
 *
 * Supports:
 * - Static SPA hosting via `env.ASSETS` (Cloudflare Workers Assets / Pages)
 * - D1 SQLite persistence (`sites`, `custom_domains`, `analytics_days`, `site_collections`,
 *   `oauth_pending_states`, `oauth_connections`, `generation_jobs`)
 * - Custom domain host routing (`Host` header lookup in D1) + `/s/:slug` hosting
 * - DNS verification via Cloudflare DNS-over-HTTPS (CNAME, A record, and TXT)
 * - Popup 3P OAuth 2.0 flow with browser-bound state cookies & server-side token storage
 * - Google Gemini website generation via `env.GEMINI_API_KEY`
 */

import {
  runWorkerFreeformBuild,
  validateGenerateRequest,
  type GeneratedBuildResult,
} from './generate.ts';

interface D1Result<T = Record<string, unknown>> {
  results?: T[];
  success: boolean;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch?(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface WorkerEnv {
  DB?: D1Database;
  ASSETS?: AssetsFetcher;
  APP_URL?: string;
  BASE_HOST_DOMAIN?: string;
  EDGE_CNAME_TARGET?: string;
  EDGE_A_RECORDS?: string;
  GEMINI_API_KEY?: string;
  GEMINI_BUILD_MODEL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  SLACK_CLIENT_ID?: string;
  SLACK_CLIENT_SECRET?: string;
  NOTION_CLIENT_ID?: string;
  NOTION_CLIENT_SECRET?: string;
  MAILCHIMP_CLIENT_ID?: string;
  MAILCHIMP_CLIENT_SECRET?: string;
}

const STATE_COOKIE_NAME = 'oauth_state_nonce';
const SESSION_COOKIE_NAME = 'oauth_session';
const STATE_TTL_MS = 10 * 60 * 1000;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
const DOMAIN_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
const COLLECTION_RE = /^[a-z0-9_-]{1,32}$/i;

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const SITE_SANDBOX_CSP =
  "sandbox allow-scripts allow-forms allow-pointer-lock allow-modals; default-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com https://fonts.gstatic.com https://images.unsplash.com https://thumb.wikimedia.org https://upload.wikimedia.org data: blob:; img-src * data: blob:; connect-src 'self' https: data: blob:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;";

interface OAuthProviderSpec {
  id: 'github' | 'discord' | 'slack' | 'notion' | 'mailchimp';
  name: string;
  clientIdKey: keyof WorkerEnv;
  clientSecretKey: keyof WorkerEnv;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  basicAuth?: boolean;
  extraAuthorizeParams?: Record<string, string>;
}

const OAUTH_PROVIDERS: Record<string, OAuthProviderSpec> = {
  github: {
    id: 'github',
    name: 'GitHub',
    clientIdKey: 'GITHUB_CLIENT_ID',
    clientSecretKey: 'GITHUB_CLIENT_SECRET',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
  },
  discord: {
    id: 'discord',
    name: 'Discord',
    clientIdKey: 'DISCORD_CLIENT_ID',
    clientSecretKey: 'DISCORD_CLIENT_SECRET',
    authorizeUrl: 'https://discord.com/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    scope: 'identify email',
  },
  slack: {
    id: 'slack',
    name: 'Slack',
    clientIdKey: 'SLACK_CLIENT_ID',
    clientSecretKey: 'SLACK_CLIENT_SECRET',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scope: 'incoming-webhook,users:read',
  },
  notion: {
    id: 'notion',
    name: 'Notion',
    clientIdKey: 'NOTION_CLIENT_ID',
    clientSecretKey: 'NOTION_CLIENT_SECRET',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scope: '',
    basicAuth: true,
    extraAuthorizeParams: { owner: 'user' },
  },
  mailchimp: {
    id: 'mailchimp',
    name: 'Mailchimp',
    clientIdKey: 'MAILCHIMP_CLIENT_ID',
    clientSecretKey: 'MAILCHIMP_CLIENT_SECRET',
    authorizeUrl: 'https://login.mailchimp.com/oauth2/authorize',
    tokenUrl: 'https://login.mailchimp.com/oauth2/token',
    scope: '',
  },
};

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...(extraHeaders || {}),
    },
  });
}

function getAppUrl(env: WorkerEnv, requestUrl: URL): string {
  const configured = (env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  return requestUrl.origin.replace(/\/+$/, '');
}

function getExpectedARecords(env: WorkerEnv): string[] {
  return (env.EDGE_A_RECORDS || '')
    .split(',')
    .map((ip) => ip.trim())
    .filter((ip) => IPV4_RE.test(ip));
}

function parseCookies(header: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function randomHex(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAllowedOrigin(request: Request, env: WorkerEnv, requestUrl: URL): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  const expected = new URL(getAppUrl(env, requestUrl)).origin;
  return origin === expected;
}

function isPrivateHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === '0.0.0.0' ||
    lower.startsWith('127.') ||
    lower.startsWith('10.') ||
    lower.startsWith('192.168.') ||
    lower.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)
  ) {
    return true;
  }
  return false;
}

function generateVerificationToken(siteId: string, slug: string): string {
  const input = `${siteId}:${slug}:web2js-verify`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `web2js-verify=${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

async function queryDoh(name: string, type: 'CNAME' | 'A' | 'TXT' | 'NS'): Promise<string[]> {
  try {
    const endpoint = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`;
    const res = await fetch(endpoint, { headers: { Accept: 'application/dns-json' } });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      Answer?: Array<{ type: number; data: string }>;
    };
    const typeMap: Record<typeof type, number> = { A: 1, NS: 2, CNAME: 5, TXT: 16 };
    return (data.Answer || [])
      .filter((a) => a.type === typeMap[type])
      .map((a) => a.data.replace(/^"|"$/g, '').replace(/\.$/, ''));
  } catch {
    return [];
  }
}

function detectProviderFromDns(nsRecords: string[], aRecords: string[]) {
  const joinedNs = nsRecords.join(' ').toLowerCase();
  const isCfIp = aRecords.some(
    (ip) =>
      ip.startsWith('104.16.') ||
      ip.startsWith('104.17.') ||
      ip.startsWith('104.18.') ||
      ip.startsWith('104.21.') ||
      ip.startsWith('172.67.') ||
      ip.startsWith('162.159.')
  );
  if (joinedNs.includes('cloudflare.com') || isCfIp) {
    return {
      id: 'cloudflare',
      name: 'Cloudflare',
      recordHint:
        'Open Cloudflare Dashboard → DNS → Records. Point a CNAME to the target below (or A record for root domains) and add the TXT record if Proxied is enabled.',
      nameservers: nsRecords.slice(0, 4),
    };
  }
  if (joinedNs.includes('domaincontrol.com') || joinedNs.includes('godaddy.com')) {
    return {
      id: 'godaddy',
      name: 'GoDaddy',
      recordHint:
        'Open GoDaddy → DNS Management. Add a CNAME record for www (or A record for @) and the TXT record below.',
      nameservers: nsRecords.slice(0, 4),
    };
  }
  if (joinedNs.includes('registrar-servers.com') || joinedNs.includes('namecheap.com')) {
    return {
      id: 'namecheap',
      name: 'Namecheap',
      recordHint:
        'Open Namecheap → Domain List → Manage → Advanced DNS. Add a CNAME or A record plus the TXT record below.',
      nameservers: nsRecords.slice(0, 4),
    };
  }
  return {
    id: 'custom',
    name: nsRecords.length > 0 ? 'Custom DNS provider' : 'Provider not detected yet',
    recordHint:
      'Add either a CNAME record (for subdomains/www) or an A record (for root domains), or verify ownership with the TXT record below.',
    nameservers: nsRecords.slice(0, 4),
  };
}

function renderOAuthCallbackHtml(success: boolean, provider: string, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider }
    : { type: 'OAUTH_AUTH_ERROR', provider, error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Connection complete. This window will close automatically.'
    : 'Connection failed. You can close this window and try again.';
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>OAuth Callback</title></head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

function classifyDevice(ua: string): 'desktop' | 'mobile' | 'tablet' {
  const lower = ua.toLowerCase();
  if (/ipad|tablet/.test(lower)) return 'tablet';
  if (/mobile|android|iphone/.test(lower)) return 'mobile';
  return 'desktop';
}

function recordAnalytics(
  env: WorkerEnv,
  slug: string,
  request: Request,
  ctx: WorkerExecutionContext
): void {
  if (!env.DB) return;
  const dayKey = new Date().toISOString().slice(0, 10);
  const device = classifyDevice(request.headers.get('user-agent') || '');
  const ref = (request.headers.get('referer') || '').toLowerCase();
  const isDirect = !ref ? 1 : 0;
  const isOrganic = ref && /google|bing|duckduckgo|yahoo/.test(ref) ? 1 : 0;
  const isSocial = ref && /twitter|x\.com|linkedin|instagram|facebook|tiktok|reddit/.test(ref) ? 1 : 0;
  const isReferral = !isDirect && !isOrganic && !isSocial ? 1 : 0;
  const dDesk = device === 'desktop' ? 1 : 0;
  const dMob = device === 'mobile' ? 1 : 0;
  const dTab = device === 'tablet' ? 1 : 0;

  ctx.waitUntil(
    Promise.all([
      env.DB.prepare(
        `UPDATE sites SET views_count = views_count + 1, unique_visitors = unique_visitors + 1 WHERE slug = ?`
      )
        .bind(slug)
        .run(),
      env.DB.prepare(
        `INSERT INTO analytics_days
          (day_key, site_slug, views, visitors, desktop_views, mobile_views, tablet_views, direct_hits, organic_hits, social_hits, referral_hits)
         VALUES (?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(day_key, site_slug) DO UPDATE SET
           views = views + 1,
           visitors = visitors + 1,
           desktop_views = desktop_views + excluded.desktop_views,
           mobile_views = mobile_views + excluded.mobile_views,
           tablet_views = tablet_views + excluded.tablet_views,
           direct_hits = direct_hits + excluded.direct_hits,
           organic_hits = organic_hits + excluded.organic_hits,
           social_hits = social_hits + excluded.social_hits,
           referral_hits = referral_hits + excluded.referral_hits,
           updated_at = datetime('now')`
      )
        .bind(dayKey, slug, dDesk, dMob, dTab, isDirect, isOrganic, isSocial, isReferral)
        .run(),
    ]).catch(() => undefined)
  );
}

function servePublishedHtml(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=60, s-maxage=300',
      'Content-Security-Policy': SITE_SANDBOX_CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

const D1_TABLE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL DEFAULT '',
    photo_url TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'email',
    plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'studio')),
    credits_remaining INTEGER NOT NULL DEFAULT 15,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS sites (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL DEFAULT 'public',
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted')),
    theme_accent TEXT NOT NULL DEFAULT 'cyan',
    dark_theme INTEGER NOT NULL DEFAULT 0,
    custom_domain TEXT NOT NULL DEFAULT '',
    domain_verified INTEGER NOT NULL DEFAULT 0,
    cloudflare_proxied INTEGER NOT NULL DEFAULT 1,
    html_code TEXT NOT NULL DEFAULT '',
    css_code TEXT NOT NULL DEFAULT '',
    js_code TEXT NOT NULL DEFAULT '',
    compiled_html TEXT NOT NULL DEFAULT '',
    views_count INTEGER NOT NULL DEFAULT 0,
    unique_visitors INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    published_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS custom_domains (
    domain TEXT PRIMARY KEY,
    site_slug TEXT NOT NULL,
    site_id TEXT NOT NULL,
    record_type TEXT NOT NULL DEFAULT 'none' CHECK (record_type IN ('cname', 'a', 'txt', 'none')),
    verified INTEGER NOT NULL DEFAULT 0,
    cloudflare_proxied INTEGER NOT NULL DEFAULT 1,
    txt_token TEXT NOT NULL DEFAULT '',
    last_checked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS analytics_days (
    day_key TEXT NOT NULL,
    site_slug TEXT NOT NULL,
    views INTEGER NOT NULL DEFAULT 0,
    visitors INTEGER NOT NULL DEFAULT 0,
    desktop_views INTEGER NOT NULL DEFAULT 0,
    mobile_views INTEGER NOT NULL DEFAULT 0,
    tablet_views INTEGER NOT NULL DEFAULT 0,
    direct_hits INTEGER NOT NULL DEFAULT 0,
    organic_hits INTEGER NOT NULL DEFAULT 0,
    social_hits INTEGER NOT NULL DEFAULT 0,
    referral_hits INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (day_key, site_slug)
  )`,
  `CREATE TABLE IF NOT EXISTS site_collections (
    id TEXT PRIMARY KEY,
    site_slug TEXT NOT NULL,
    collection TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_pending_states (
    state_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    nonce_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_sessions (
    session_id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    account_handle TEXT NOT NULL DEFAULT '',
    account_email TEXT NOT NULL DEFAULT '',
    account_name TEXT NOT NULL DEFAULT '',
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL DEFAULT '',
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS oauth_connections (
    session_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    account_handle TEXT NOT NULL DEFAULT '',
    account_email TEXT NOT NULL DEFAULT '',
    account_name TEXT NOT NULL DEFAULT '',
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL DEFAULT '',
    connected_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (session_id, provider)
  )`,
  `CREATE TABLE IF NOT EXISTS generation_jobs (
    id TEXT PRIMARY KEY,
    site_id TEXT NOT NULL DEFAULT '',
    site_slug TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('running', 'complete', 'error')),
    progress_json TEXT NOT NULL DEFAULT '[]',
    result_json TEXT,
    error_message TEXT,
    error_detail TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS site_chat_messages (
    id TEXT PRIMARY KEY,
    site_id TEXT NOT NULL,
    site_slug TEXT NOT NULL,
    owner_id TEXT NOT NULL DEFAULT 'public',
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    text TEXT NOT NULL,
    timestamp_label TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  )`,
];

// Run BEFORE creating indexes so pre-existing D1 tables missing newer columns migrate cleanly.
const D1_MIGRATION_ALTERS = [
  `ALTER TABLE generation_jobs ADD COLUMN site_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE generation_jobs ADD COLUMN site_slug TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE generation_jobs ADD COLUMN error_detail TEXT`,
];

const D1_INDEX_STATEMENTS = [
  `CREATE INDEX IF NOT EXISTS idx_sites_owner ON sites (owner_id, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_sites_status_slug ON sites (status, slug)`,
  `CREATE INDEX IF NOT EXISTS idx_sites_custom_domain ON sites (custom_domain) WHERE custom_domain != ''`,
  `CREATE INDEX IF NOT EXISTS idx_custom_domains_site ON custom_domains (site_id)`,
  `CREATE INDEX IF NOT EXISTS idx_site_collections_lookup ON site_collections (site_slug, collection, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON oauth_pending_states (expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_oauth_sessions_expiry ON oauth_sessions (expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_generation_jobs_created ON generation_jobs (created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_generation_jobs_site ON generation_jobs (site_id, site_slug, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_site_chat_lookup ON site_chat_messages (site_id, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_site_chat_owner ON site_chat_messages (owner_id, created_at DESC)`,
];

const JOB_TTL_MS = 2 * 60 * 60 * 1000;

interface WorkerJobRecord {
  id: string;
  siteId: string;
  siteSlug: string;
  status: 'running' | 'complete' | 'error';
  progress: Array<{ stage: string; detail: string }>;
  result?: GeneratedBuildResult;
  error?: string;
  detail?: string;
  createdAt: number;
  updatedAt: number;
}

const memoryJobsFallback = new Map<string, WorkerJobRecord>();

async function upsertJobRecord(db: D1Database | undefined, job: WorkerJobRecord): Promise<void> {
  // Always keep memory fallback warm in case of transient D1 replica lag inside the same isolate.
  memoryJobsFallback.set(job.id, { ...job, progress: [...job.progress] });
  if (!db) return;
  try {
    await db
      .prepare(
        `INSERT INTO generation_jobs (id, site_id, site_slug, status, progress_json, result_json, error_message, error_detail, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           progress_json = excluded.progress_json,
           result_json = excluded.result_json,
           error_message = excluded.error_message,
           error_detail = excluded.error_detail,
           updated_at = excluded.updated_at`
      )
      .bind(
        job.id,
        job.siteId,
        job.siteSlug,
        job.status,
        JSON.stringify(job.progress),
        job.result ? JSON.stringify(job.result) : null,
        job.error || null,
        job.detail || null,
        job.createdAt,
        job.updatedAt
      )
      .run();
  } catch {
    // Legacy-schema fallback if an older D1 table hasn't finished column migration yet.
    await db
      .prepare(
        `INSERT INTO generation_jobs (id, status, progress_json, result_json, error_message, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           progress_json = excluded.progress_json,
           result_json = excluded.result_json,
           error_message = excluded.error_message,
           updated_at = excluded.updated_at`
      )
      .bind(
        job.id,
        job.status,
        JSON.stringify(job.progress),
        job.result ? JSON.stringify(job.result) : null,
        job.detail || job.error || null,
        job.createdAt,
        job.updatedAt
      )
      .run()
      .catch(() => undefined);
  }
}

function rowToJobRecord(row: Record<string, unknown>): WorkerJobRecord {
  let progress: Array<{ stage: string; detail: string }> = [];
  if (typeof row.progress_json === 'string' && row.progress_json) {
    try {
      const parsed = JSON.parse(row.progress_json);
      if (Array.isArray(parsed)) progress = parsed;
    } catch {
      progress = [];
    }
  }
  let result: GeneratedBuildResult | undefined;
  if (typeof row.result_json === 'string' && row.result_json) {
    try {
      result = JSON.parse(row.result_json) as GeneratedBuildResult;
    } catch {
      result = undefined;
    }
  }
  return {
    id: String(row.id || ''),
    siteId: String(row.site_id || ''),
    siteSlug: String(row.site_slug || ''),
    status: (row.status === 'complete' || row.status === 'error' ? row.status : 'running') as WorkerJobRecord['status'],
    progress,
    result,
    error: typeof row.error_message === 'string' ? row.error_message : undefined,
    detail: typeof row.error_detail === 'string' ? row.error_detail : undefined,
    createdAt: Number(row.created_at || Date.now()),
    updatedAt: Number(row.updated_at || Date.now()),
  };
}

let d1SchemaInitPromise: Promise<boolean> | null = null;

function ensureD1Schema(db: D1Database | undefined): Promise<boolean> {
  if (!db) return Promise.resolve(false);
  if (!d1SchemaInitPromise) {
    d1SchemaInitPromise = (async () => {
      try {
        // Phase 1: Create all tables.
        if (typeof db.batch === 'function') {
          await db.batch(D1_TABLE_STATEMENTS.map((sql) => db.prepare(sql)));
        } else {
          for (const sql of D1_TABLE_STATEMENTS) {
            await db.prepare(sql).run();
          }
        }
        // Phase 2: Migrate pre-existing tables BEFORE creating indexes on newer columns.
        for (const alterSql of D1_MIGRATION_ALTERS) {
          await db.prepare(alterSql).run().catch(() => undefined);
        }
        // Phase 3: Create indexes individually so one warning never blocks the rest.
        for (const idxSql of D1_INDEX_STATEMENTS) {
          await db.prepare(idxSql).run().catch(() => undefined);
        }
        return true;
      } catch {
        // Reset so the next request retries if D1 was transiently unavailable.
        d1SchemaInitPromise = null;
        return false;
      }
    })();
  }
  return d1SchemaInitPromise;
}

const STATIC_ASSET_EXT_RE = /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|json|txt|xml)$/i;

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const baseHostDomain = (env.BASE_HOST_DOMAIN || 'web2js.com').trim().toLowerCase();
    const expectedCname = (env.EDGE_CNAME_TARGET || 'edge.web2js.com').trim().toLowerCase();
    const expectedARecords = getExpectedARecords(env);

    // Fast path: serve static Vite bundle assets directly without touching D1.
    if (
      request.method === 'GET' &&
      env.ASSETS &&
      !path.startsWith('/api/') &&
      !path.startsWith('/auth/') &&
      !path.startsWith('/s/') &&
      (path.startsWith('/assets/') || STATIC_ASSET_EXT_RE.test(path))
    ) {
      return env.ASSETS.fetch(request);
    }

    // Bootstrap D1 schema automatically on first Worker request touching backend/domains.
    const isBackendRoute =
      path.startsWith('/api/') || path.startsWith('/auth/') || path.startsWith('/s/');
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const isCustomOrSubdomainHost =
      Boolean(host) &&
      host !== 'localhost' &&
      host !== '127.0.0.1' &&
      host !== baseHostDomain &&
      !host.endsWith('.workers.dev') &&
      !host.endsWith('.pages.dev');

    if (env.DB && (isBackendRoute || isCustomOrSubdomainHost)) {
      await ensureD1Schema(env.DB);
    }

    // 1. Health check (reports D1 binding state honestly)
    if (path === '/api/health' && request.method === 'GET') {
      let d1Ready = false;
      let schemaInitialized = false;
      if (env.DB) {
        schemaInitialized = await ensureD1Schema(env.DB);
        try {
          await env.DB.prepare('SELECT 1 AS ok').first();
          d1Ready = true;
        } catch {
          d1Ready = false;
        }
      }
      return json({
        ok: true,
        runtime: 'cloudflare-worker',
        d1Binding: 'DB',
        d1DatabaseName: 'web2js',
        d1Bound: Boolean(env.DB),
        d1Connected: d1Ready,
        schemaInitialized,
        aiConfigured: Boolean((env.GEMINI_API_KEY || '').trim()),
        baseHostDomain,
        expectedCname,
        aRecordsConfigured: expectedARecords.length > 0,
      });
    }

    // 1b. Native Cloudflare Worker AI website generation & editing (zero Node.js)
    if (path === '/api/generate/start' && request.method === 'POST') {
      const rawBody = await request.json().catch(() => null);
      const parsed = validateGenerateRequest(rawBody);
      if (!parsed.ok) {
        return json({ error: parsed.error }, 400);
      }
      if (!(env.GEMINI_API_KEY || '').trim()) {
        return json(
          {
            error:
              'GEMINI_API_KEY is not configured on this Cloudflare Worker yet. Add it under Workers & Pages → web2js-google → Settings → Variables and Secrets.',
          },
          503
        );
      }

      const now = Date.now();
      const jobId = `job_${randomHex(8)}`;
      const job: WorkerJobRecord = {
        id: jobId,
        siteId: parsed.data.siteId || '',
        siteSlug: parsed.data.siteSlug || '',
        status: 'running',
        progress: [],
        createdAt: now,
        updatedAt: now,
      };
      await upsertJobRecord(env.DB, job);

      // Throttle D1 progress writes (no crons, no per-request DELETE sweeps) to stay minimal on writes.
      let lastProgressWriteAt = now;
      const PROGRESS_WRITE_INTERVAL_MS = 4500;
      const workPromise = runWorkerFreeformBuild(parsed.data, env, async (stage, detail) => {
        job.progress.push({ stage, detail });
        const tick = Date.now();
        job.updatedAt = tick;
        if (tick - lastProgressWriteAt >= PROGRESS_WRITE_INTERVAL_MS) {
          lastProgressWriteAt = tick;
          await upsertJobRecord(env.DB, job);
        }
      })
        .then(async (result) => {
          job.status = 'complete';
          job.result = result;
          job.updatedAt = Date.now();
          await upsertJobRecord(env.DB, job);
        })
        .catch(async (err: unknown) => {
          const message = err instanceof Error ? err.message : 'Generation error';
          job.status = 'error';
          job.error = 'Build unsuccessful. Please try again or simplify your request.';
          job.detail = message;
          job.updatedAt = Date.now();
          await upsertJobRecord(env.DB, job);
        });

      ctx.waitUntil(workPromise);
      return json({ jobId, siteId: job.siteId || null }, 202, { 'Cache-Control': 'no-store' });
    }

    // 1d. Batched per-project chat history backed by D1 (minimal reads/writes, zero crons)
    const chatMatch = path.match(/^\/api\/sites\/([^/]+)\/chat$/);
    if (chatMatch) {
      const siteId = decodeURIComponent(chatMatch[1]).trim().slice(0, 100);
      if (!siteId) return json({ error: 'Invalid site ID.' }, 400);

      if (request.method === 'GET') {
        if (!env.DB) return json({ ok: true, messages: [] });
        const rows = await env.DB.prepare(
          `SELECT id, role, text, timestamp_label, meta_json, created_at
           FROM site_chat_messages
           WHERE site_id = ?
           ORDER BY created_at ASC
           LIMIT 250`
        )
          .bind(siteId)
          .all<{
            id: string;
            role: 'user' | 'assistant';
            text: string;
            timestamp_label: string;
            meta_json: string;
            created_at: number;
          }>()
          .catch(() => ({ results: [] }));
        const messages = (rows.results || []).map((row) => {
          let meta: Record<string, unknown> = {};
          try {
            meta = JSON.parse(row.meta_json || '{}') as Record<string, unknown>;
          } catch {
            meta = {};
          }
          return {
            ...meta,
            id: row.id,
            role: row.role,
            text: row.text,
            timestamp: row.timestamp_label,
          };
        });
        return json({ ok: true, messages }, 200, { 'Cache-Control': 'no-store' });
      }

      if (request.method === 'POST') {
        if (!env.DB) return json({ ok: true, saved: 0 });
        const body = (await request.json().catch(() => ({}))) as {
          siteSlug?: string;
          ownerId?: string;
          messages?: Array<Record<string, unknown>>;
        };
        const siteSlug = String(body.siteSlug || siteId).trim().toLowerCase().slice(0, 64);
        const ownerId = String(body.ownerId || 'public').trim().slice(0, 128);
        const list = Array.isArray(body.messages) ? body.messages.slice(0, 50) : [];
        if (list.length === 0) return json({ ok: true, saved: 0 });

        const baseTs = Date.now();
        const stmts = list
          .filter((m) => m && typeof m === 'object' && typeof m.id === 'string' && typeof m.text === 'string')
          .map((m, idx) => {
            const msgId = String(m.id).slice(0, 100);
            const role = m.role === 'user' ? 'user' : 'assistant';
            const text = String(m.text).slice(0, 8000);
            const timestampLabel = String(m.timestamp || '').slice(0, 40);
            const meta: Record<string, unknown> = {};
            if (typeof m.stepSummary === 'string') meta.stepSummary = m.stepSummary.slice(0, 140);
            if (Array.isArray(m.highlights)) meta.highlights = m.highlights.slice(0, 8);
            if (Array.isArray(m.progressSteps)) meta.progressSteps = m.progressSteps.slice(0, 16);
            if (m.showPreviewCard) meta.showPreviewCard = true;
            if (m.isError) meta.isError = true;
            if (typeof m.errorDetail === 'string') meta.errorDetail = m.errorDetail.slice(0, 600);
            if (typeof m.retryPrompt === 'string') meta.retryPrompt = m.retryPrompt.slice(0, 1200);
            if (Array.isArray(m.attachments)) {
              meta.attachments = m.attachments.slice(0, 5).map((a) => {
                const att = a as Record<string, unknown>;
                return {
                  id: String(att.id || '').slice(0, 80),
                  name: String(att.name || 'file').slice(0, 120),
                  kind: att.kind === 'image' ? 'image' : 'file',
                  mimeType: String(att.mimeType || 'application/octet-stream').slice(0, 100),
                  ...(typeof att.sizeBytes === 'number' ? { sizeBytes: att.sizeBytes } : {}),
                };
              });
            }
            return env.DB!.prepare(
              `INSERT INTO site_chat_messages (id, site_id, site_slug, owner_id, role, text, timestamp_label, meta_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 text = excluded.text,
                 timestamp_label = excluded.timestamp_label,
                 meta_json = excluded.meta_json`
            ).bind(
              msgId,
              siteId,
              siteSlug,
              ownerId,
              role,
              text,
              timestampLabel,
              JSON.stringify(meta),
              baseTs + idx
            );
          });

        if (stmts.length === 0) return json({ ok: true, saved: 0 });
        if (typeof env.DB.batch === 'function') {
          await env.DB.batch(stmts);
        } else {
          for (const stmt of stmts) await stmt.run();
        }
        return json({ ok: true, saved: stmts.length });
      }

      if (request.method === 'DELETE') {
        if (env.DB) {
          await env.DB.prepare(`DELETE FROM site_chat_messages WHERE site_id = ?`)
            .bind(siteId)
            .run()
            .catch(() => undefined);
        }
        return json({ ok: true });
      }
    }

    if (path === '/api/chats' && request.method === 'GET') {
      const ownerId = (url.searchParams.get('ownerId') || '').trim().slice(0, 128);
      if (!ownerId || !env.DB) return json({ ok: true, threads: [] });
      const rows = await env.DB.prepare(
        `SELECT m.site_id, m.site_slug, m.text, m.timestamp_label, m.created_at, s.name AS site_name
         FROM site_chat_messages m
         LEFT JOIN sites s ON s.id = m.site_id
         WHERE m.owner_id = ?
           AND m.created_at = (
             SELECT MAX(m2.created_at)
             FROM site_chat_messages m2
             WHERE m2.site_id = m.site_id AND m2.owner_id = ?
           )
         ORDER BY m.created_at DESC
         LIMIT 100`
      )
        .bind(ownerId, ownerId)
        .all<{
          site_id: string;
          site_slug: string;
          text: string;
          timestamp_label: string;
          created_at: number;
          site_name?: string | null;
        }>()
        .catch(() => ({ results: [] }));
      const threads = (rows.results || []).map((row) => ({
        id: row.site_id,
        siteId: row.site_id,
        title: row.site_name || row.site_slug || 'Website project',
        lastPrompt: row.text.slice(0, 160),
        updatedAt: row.timestamp_label || new Date(row.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      }));
      return json({ ok: true, threads }, 200, { 'Cache-Control': 'no-store' });
    }

    const jobStatusMatch = path.match(/^\/api\/generate\/status\/([^/]+)$/);
    if (jobStatusMatch && request.method === 'GET') {
      const jobId = decodeURIComponent(jobStatusMatch[1]);
      let job: WorkerJobRecord | null = null;
      if (env.DB) {
        let row: Record<string, unknown> | null = null;
        try {
          row = await env.DB.prepare(
            `SELECT id, site_id, site_slug, status, progress_json, result_json, error_message, error_detail, created_at, updated_at
             FROM generation_jobs WHERE id = ? LIMIT 1`
          )
            .bind(jobId)
            .first<Record<string, unknown>>();
        } catch {
          // Legacy-schema fallback if an older D1 table lacks site_id / site_slug / error_detail.
          row = await env.DB.prepare(
            `SELECT id, status, progress_json, result_json, error_message, created_at, updated_at
             FROM generation_jobs WHERE id = ? LIMIT 1`
          )
            .bind(jobId)
            .first<Record<string, unknown>>()
            .catch(() => null);
        }
        if (row) job = rowToJobRecord(row);
      }
      if (!job) {
        job = memoryJobsFallback.get(jobId) || null;
      }
      if (!job) {
        return json({ error: 'Build job expired or not found.' }, 404, { 'Cache-Control': 'no-store' });
      }
      return json(
        {
          jobId: job.id,
          siteId: job.siteId || null,
          siteSlug: job.siteSlug || null,
          status: job.status,
          progress: job.progress,
          updatedAt: job.updatedAt,
          ...(job.status === 'complete' ? { result: job.result } : {}),
          ...(job.status === 'error' ? { error: job.error, detail: job.detail } : {}),
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (path === '/api/generate/latest' && request.method === 'GET') {
      const siteId = (url.searchParams.get('siteId') || '').trim().slice(0, 100);
      const siteSlug = (url.searchParams.get('siteSlug') || '').trim().toLowerCase().slice(0, 48);
      if (!siteId && !siteSlug) {
        return json({ error: 'Provide siteId or siteSlug.' }, 400);
      }
      let latest: WorkerJobRecord | null = null;
      if (env.DB) {
        const row = siteId && siteSlug
          ? await env.DB.prepare(
              `SELECT id, site_id, site_slug, status, progress_json, result_json, error_message, error_detail, created_at, updated_at
               FROM generation_jobs
               WHERE (site_id = ? OR site_slug = ?) AND created_at >= ?
               ORDER BY created_at DESC LIMIT 1`
            )
              .bind(siteId, siteSlug, Date.now() - JOB_TTL_MS)
              .first<Record<string, unknown>>()
              .catch(() => null)
          : siteId
          ? await env.DB.prepare(
              `SELECT id, site_id, site_slug, status, progress_json, result_json, error_message, error_detail, created_at, updated_at
               FROM generation_jobs
               WHERE site_id = ? AND created_at >= ?
               ORDER BY created_at DESC LIMIT 1`
            )
              .bind(siteId, Date.now() - JOB_TTL_MS)
              .first<Record<string, unknown>>()
              .catch(() => null)
          : await env.DB.prepare(
              `SELECT id, site_id, site_slug, status, progress_json, result_json, error_message, error_detail, created_at, updated_at
               FROM generation_jobs
               WHERE site_slug = ? AND created_at >= ?
               ORDER BY created_at DESC LIMIT 1`
            )
              .bind(siteSlug, Date.now() - JOB_TTL_MS)
              .first<Record<string, unknown>>()
              .catch(() => null);
        if (row) latest = rowToJobRecord(row);
      }
      if (!latest) {
        for (const candidate of memoryJobsFallback.values()) {
          if (candidate.createdAt < Date.now() - JOB_TTL_MS) continue;
          const match = (siteId && candidate.siteId === siteId) || (siteSlug && candidate.siteSlug === siteSlug);
          if (!match) continue;
          if (!latest || candidate.createdAt > latest.createdAt) latest = candidate;
        }
      }
      if (!latest) {
        return json({ found: false }, 200, { 'Cache-Control': 'no-store' });
      }
      return json(
        {
          found: true,
          jobId: latest.id,
          siteId: latest.siteId || null,
          siteSlug: latest.siteSlug || null,
          status: latest.status,
          progress: latest.progress,
          createdAt: latest.createdAt,
          updatedAt: latest.updatedAt,
          ...(latest.status === 'complete' ? { result: latest.result } : {}),
          ...(latest.status === 'error' ? { error: latest.error, detail: latest.detail } : {}),
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (path === '/api/generate' && request.method === 'POST') {
      const rawBody = await request.json().catch(() => null);
      const parsed = validateGenerateRequest(rawBody);
      if (!parsed.ok) {
        return json({ error: parsed.error }, 400);
      }
      if (!parsed.data.stream) {
        try {
          const result = await runWorkerFreeformBuild(parsed.data, env, () => undefined);
          return json(result);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Generation error';
          return json(
            { error: 'Build unsuccessful. Please try again or simplify your request.', detail: message },
            502
          );
        }
      }

      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const encoder = new TextEncoder();
      const writeEvent = async (payload: Record<string, unknown>) => {
        try {
          await writer.write(encoder.encode(`${JSON.stringify(payload)}\n`));
        } catch {
          // Client closed stream
        }
      };

      const streamTask = (async () => {
        try {
          const result = await runWorkerFreeformBuild(parsed.data, env, async (stage, detail) => {
            await writeEvent({ type: 'progress', stage, detail });
          });
          await writeEvent({ type: 'complete', ...result });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Generation error';
          await writeEvent({
            type: 'error',
            error: 'Build unsuccessful. Please try again or simplify your request.',
            detail: message,
          });
        } finally {
          await writer.close().catch(() => undefined);
        }
      })();
      ctx.waitUntil(streamTask);

      return new Response(readable, {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          ...SECURITY_HEADERS,
        },
      });
    }

    // 1c. Generic contact form submissions endpoint (used by published sites)
    if (path === '/api/submissions' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        slug?: string;
        name?: string;
        email?: string;
        message?: string;
      };
      const slug = String(body.slug || 'default-site')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .slice(0, 48) || 'default-site';
      const id = `sub_${randomHex(8)}`;
      if (env.DB) {
        await env.DB.prepare(
          `INSERT INTO site_collections (id, site_slug, collection, payload_json) VALUES (?, ?, ?, ?)`
        )
          .bind(
            id,
            slug,
            'form_contact',
            JSON.stringify({
              name: String(body.name || '').slice(0, 120),
              email: String(body.email || '').slice(0, 180),
              message: String(body.message || '').slice(0, 2000),
            })
          )
          .run()
          .catch(() => undefined);
      }
      return json({ ok: true, id });
    }

    // 2. Domain DNS configuration endpoint
    if (path === '/api/domains/config' && request.method === 'GET') {
      return json({
        baseHostDomain,
        expectedCname,
        expectedARecords,
        aRecordsConfigured: expectedARecords.length > 0,
      });
    }

    // 3. DNS verification via Cloudflare DNS-over-HTTPS (CNAME, A record, or TXT)
    if (path === '/api/domains/verify' && request.method === 'POST') {
      try {
        const body = (await request.json()) as {
          domain?: string;
          siteId?: string;
          slug?: string;
        };
        const domain = String(body.domain || '')
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\//, '')
          .replace(/\/.*$/, '')
          .replace(/\.$/, '');
        const slug = String(body.slug || '').trim().toLowerCase();
        const siteId = String(body.siteId || '').trim().slice(0, 100);

        if (!DOMAIN_RE.test(domain) || isPrivateHost(domain)) {
          return json({ error: 'Enter a valid public domain name.' }, 400);
        }
        if (!SLUG_RE.test(slug)) {
          return json({ error: 'Invalid site subdomain slug.' }, 400);
        }

        const expectedTxtName = `_web2js.${domain}`;
        const expectedTxtValue = generateVerificationToken(siteId, slug);

        const [cnameRecords, aRecords, txtRecords] = await Promise.all([
          queryDoh(domain, 'CNAME'),
          queryDoh(domain, 'A'),
          queryDoh(expectedTxtName, 'TXT'),
        ]);

        let nsRecords: string[] = [];
        const parts = domain.split('.');
        for (let i = 0; i <= parts.length - 2; i++) {
          const found = await queryDoh(parts.slice(i).join('.'), 'NS');
          if (found.length > 0) {
            nsRecords = found;
            break;
          }
        }

        const provider = detectProviderFromDns(nsRecords, aRecords);
        const cnameMatched = cnameRecords.some((c) => c.toLowerCase() === expectedCname);
        const aMatched =
          expectedARecords.length > 0 && aRecords.some((ip) => expectedARecords.includes(ip));
        const txtMatched = txtRecords.some((t) => t.trim() === expectedTxtValue);
        const verified = cnameMatched || aMatched || txtMatched;
        const verifiedBy: 'cname' | 'a' | 'txt' | 'none' = cnameMatched
          ? 'cname'
          : aMatched
          ? 'a'
          : txtMatched
          ? 'txt'
          : 'none';

        if (env.DB) {
          await env.DB.prepare(
            `INSERT INTO custom_domains (domain, site_slug, site_id, record_type, verified, txt_token, last_checked_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
             ON CONFLICT(domain) DO UPDATE SET
               record_type = excluded.record_type,
               verified = excluded.verified,
               txt_token = excluded.txt_token,
               last_checked_at = datetime('now'),
               updated_at = datetime('now')`
          )
            .bind(domain, slug, siteId, verifiedBy, verified ? 1 : 0, expectedTxtValue)
            .run()
            .catch(() => undefined);
        }

        const labelMap: Record<typeof verifiedBy, string> = {
          cname: `CNAME record pointing to ${expectedCname}`,
          a: `A record pointing to ${expectedARecords.join(' / ')}`,
          txt: `TXT ownership record (${expectedTxtName})`,
          none: '',
        };

        const message = verified
          ? `Verified via ${labelMap[verifiedBy]}. Ready to route traffic.`
          : `No matching CNAME (${expectedCname})${
              expectedARecords.length ? `, A record (${expectedARecords.join(' / ')})` : ''
            }, or TXT record found yet for ${domain}.`;

        return json({
          domain,
          verified,
          verifiedBy,
          cnameMatched,
          aMatched,
          txtMatched,
          cnameRecords,
          aRecords,
          txtRecords,
          expectedCname,
          expectedARecords,
          expectedTxtName,
          expectedTxtValue,
          cloudflareDetected: provider.id === 'cloudflare',
          provider,
          message,
          checkedAt: new Date().toISOString(),
        });
      } catch {
        return json({ error: 'Unable to complete DNS verification.' }, 500);
      }
    }

    // 4. OAuth Provider discovery
    if (path === '/api/oauth/providers' && request.method === 'GET') {
      const appUrl = getAppUrl(env, url);
      const providers = Object.values(OAUTH_PROVIDERS).map((spec) => ({
        id: spec.id,
        name: spec.name,
        configured: Boolean(env[spec.clientIdKey] && env[spec.clientSecretKey]),
        envKeys: [spec.clientIdKey, spec.clientSecretKey],
      }));
      return json({ providers, callbackUrl: `${appUrl}/auth/callback` });
    }

    // 5. OAuth Authorization URL generator (browser-bound state cookie stored in D1)
    if (path === '/api/auth/url' && request.method === 'GET') {
      const providerId = (url.searchParams.get('provider') || 'github').toLowerCase();
      const spec = OAUTH_PROVIDERS[providerId];
      if (!spec) return json({ error: 'Unsupported OAuth provider.' }, 400);

      const clientId = String(env[spec.clientIdKey] || '').trim();
      const clientSecret = String(env[spec.clientSecretKey] || '').trim();
      if (!clientId || !clientSecret) {
        return json(
          {
            error: `${spec.name} OAuth is not configured yet. Add ${spec.clientIdKey} and ${spec.clientSecretKey} as Worker secrets.`,
            configured: false,
            callbackUrl: `${getAppUrl(env, url)}/auth/callback`,
          },
          400
        );
      }
      if (!env.DB) {
        return json({ error: 'D1 database binding (DB) is required for OAuth state storage.' }, 500);
      }

      const state = randomHex(32);
      const nonce = randomHex(32);
      const nonceHash = await sha256Hex(nonce);
      const expiresAt = Date.now() + STATE_TTL_MS;

      await env.DB.prepare(
        `INSERT INTO oauth_pending_states (state_key, provider, nonce_hash, expires_at) VALUES (?, ?, ?, ?)`
      )
        .bind(state, spec.id, nonceHash, expiresAt)
        .run();

      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `${getAppUrl(env, url)}/auth/callback`,
        response_type: 'code',
        state,
      });
      if (spec.scope) params.set('scope', spec.scope);
      if (spec.extraAuthorizeParams) {
        for (const [k, v] of Object.entries(spec.extraAuthorizeParams)) {
          params.set(k, v);
        }
      }

      const headers = {
        'Set-Cookie': `${STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=600`,
      };
      return json({ url: `${spec.authorizeUrl}?${params.toString()}`, provider: spec.id }, 200, headers);
    }

    // 6. OAuth Callback (with and without trailing slash)
    if ((path === '/auth/callback' || path === '/auth/callback/') && request.method === 'GET') {
      const clearStateCookie = `${STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=0`;
      const errorParam = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const cookies = parseCookies(request.headers.get('cookie'));
      const nonceCookie = cookies[STATE_COOKIE_NAME];

      if (errorParam || !code || !state || !nonceCookie || !env.DB) {
        return new Response(
          renderOAuthCallbackHtml(false, 'unknown', errorParam || 'Invalid OAuth state'),
          {
            status: 400,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Set-Cookie': clearStateCookie,
            },
          }
        );
      }

      const pending = await env.DB.prepare(
        `SELECT provider, nonce_hash, expires_at FROM oauth_pending_states WHERE state_key = ? LIMIT 1`
      )
        .bind(state)
        .first<{ provider: string; nonce_hash: string; expires_at: number }>();

      await env.DB.prepare(`DELETE FROM oauth_pending_states WHERE state_key = ?`)
        .bind(state)
        .run();

      const actualHash = await sha256Hex(nonceCookie);
      if (
        !pending ||
        pending.expires_at <= Date.now() ||
        !constantTimeEqual(pending.nonce_hash, actualHash)
      ) {
        return new Response(renderOAuthCallbackHtml(false, 'unknown', 'OAuth state expired or invalid'), {
          status: 400,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Set-Cookie': clearStateCookie,
          },
        });
      }

      const spec = OAUTH_PROVIDERS[pending.provider];
      const clientId = String(env[spec.clientIdKey] || '').trim();
      const clientSecret = String(env[spec.clientSecretKey] || '').trim();
      const redirectUri = `${getAppUrl(env, url)}/auth/callback`;

      try {
        const tokenHeaders: Record<string, string> = {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        };
        const tokenBody = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        });
        if (spec.basicAuth) {
          tokenHeaders['Authorization'] = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
        } else {
          tokenBody.set('client_id', clientId);
          tokenBody.set('client_secret', clientSecret);
        }

        const tokenResp = await fetch(spec.tokenUrl, {
          method: 'POST',
          headers: tokenHeaders,
          body: tokenBody,
        });
        const tokenJson = (await tokenResp.json()) as {
          access_token?: string;
          refresh_token?: string;
          scope?: string;
          error?: string;
          team?: { name?: string };
          workspace_name?: string;
        };
        if (!tokenResp.ok || !tokenJson.access_token) {
          throw new Error(tokenJson.error || 'Token exchange failed');
        }

        const sessionId = cookies[SESSION_COOKIE_NAME] || randomHex(32);
        const accountName = tokenJson.team?.name || tokenJson.workspace_name || spec.name;

        await env.DB.prepare(
          `INSERT INTO oauth_connections (session_id, provider, account_name, access_token, refresh_token, scope, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(session_id, provider) DO UPDATE SET
             account_name = excluded.account_name,
             access_token = excluded.access_token,
             refresh_token = excluded.refresh_token,
             scope = excluded.scope,
             updated_at = datetime('now')`
        )
          .bind(
            sessionId,
            spec.id,
            accountName,
            tokenJson.access_token,
            tokenJson.refresh_token || '',
            tokenJson.scope || spec.scope
          )
          .run();

        const respHeaders = new Headers({ 'Content-Type': 'text/html; charset=utf-8' });
        respHeaders.append('Set-Cookie', clearStateCookie);
        respHeaders.append(
          'Set-Cookie',
          `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=604800`
        );
        return new Response(renderOAuthCallbackHtml(true, spec.id), {
          status: 200,
          headers: respHeaders,
        });
      } catch {
        return new Response(renderOAuthCallbackHtml(false, spec.id, 'Token exchange failed'), {
          status: 500,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Set-Cookie': clearStateCookie,
          },
        });
      }
    }

    // 7. OAuth status (returns metadata only, never tokens)
    if (path === '/api/auth/status' && request.method === 'GET') {
      const sid = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE_NAME];
      if (!sid || !env.DB) return json({ connected: false, connections: {} });
      const rows = await env.DB.prepare(
        `SELECT provider, account_handle, account_email, account_name, connected_at FROM oauth_connections WHERE session_id = ?`
      )
        .bind(sid)
        .all<{
          provider: string;
          account_handle: string;
          account_email: string;
          account_name: string;
          connected_at: string;
        }>();
      const connections: Record<string, { connected: boolean; label: string; connectedAt: string }> = {};
      for (const row of rows.results || []) {
        connections[row.provider] = {
          connected: true,
          label: row.account_handle || row.account_email || row.account_name || row.provider,
          connectedAt: row.connected_at,
        };
      }
      return json({ connected: Object.keys(connections).length > 0, connections });
    }

    // 8. OAuth disconnect / logout with strict Origin CSRF check
    if ((path === '/api/oauth/disconnect' || path === '/api/auth/logout') && request.method === 'POST') {
      if (!isAllowedOrigin(request, env, url)) {
        return json({ error: 'Forbidden origin' }, 403);
      }
      const sid = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE_NAME];
      if (sid && env.DB) {
        if (path === '/api/oauth/disconnect') {
          const body = (await request.json().catch(() => ({}))) as { provider?: string };
          const providerId = String(body.provider || '').toLowerCase();
          await env.DB.prepare(`DELETE FROM oauth_connections WHERE session_id = ? AND provider = ?`)
            .bind(sid, providerId)
            .run();
        } else {
          await env.DB.prepare(`DELETE FROM oauth_connections WHERE session_id = ?`)
            .bind(sid)
            .run();
        }
      }
      const extraHeaders =
        path === '/api/auth/logout'
          ? {
              'Set-Cookie': `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0`,
            }
          : undefined;
      return json({ ok: true }, 200, extraHeaders);
    }

    // 9. Publish / Unpublish / List / Stats backed by D1 SQLite
    if (path === '/api/sites/publish' && request.method === 'POST') {
      if (!env.DB) return json({ error: 'D1 database binding (DB) is not configured.' }, 500);
      const body = (await request.json()) as {
        siteId?: string;
        slug?: string;
        name?: string;
        html?: string;
        customDomain?: string;
        visibility?: 'public' | 'unlisted';
      };
      const slug = String(body.slug || '').trim().toLowerCase();
      if (!SLUG_RE.test(slug)) return json({ error: 'Invalid subdomain slug.' }, 400);
      const siteId = String(body.siteId || slug).slice(0, 100);
      const name = String(body.name || slug).slice(0, 120);
      const html = String(body.html || '');
      const visibility = body.visibility === 'unlisted' ? 'unlisted' : 'public';
      const customDomain = String(body.customDomain || '').trim().toLowerCase();

      await env.DB.prepare(
        `INSERT INTO sites (id, slug, name, status, visibility, custom_domain, compiled_html, published_at, updated_at)
         VALUES (?, ?, ?, 'published', ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(slug) DO UPDATE SET
           name = excluded.name,
           status = 'published',
           visibility = excluded.visibility,
           custom_domain = excluded.custom_domain,
           compiled_html = excluded.compiled_html,
           published_at = datetime('now'),
           updated_at = datetime('now')`
      )
        .bind(siteId, slug, name, visibility, customDomain, html)
        .run();

      return json({
        ok: true,
        slug,
        subdomainUrl: `https://${slug}.${baseHostDomain}`,
        previewPath: `/s/${slug}`,
        visibility,
      });
    }

    if (path === '/api/sites/unpublish' && request.method === 'POST') {
      if (!env.DB) return json({ error: 'D1 database binding (DB) is not configured.' }, 500);
      const body = (await request.json()) as { slug?: string };
      const slug = String(body.slug || '').trim().toLowerCase();
      if (!SLUG_RE.test(slug)) return json({ error: 'Invalid slug.' }, 400);
      await env.DB.prepare(`UPDATE sites SET status = 'draft', updated_at = datetime('now') WHERE slug = ?`)
        .bind(slug)
        .run();
      return json({ ok: true, slug });
    }

    const statsMatch = path.match(/^\/api\/sites\/([^/]+)\/stats$/);
    if (statsMatch && request.method === 'GET') {
      const slug = statsMatch[1].toLowerCase();
      if (!SLUG_RE.test(slug)) return json({ error: 'Invalid slug.' }, 400);
      if (!env.DB) return json({ published: false, views: 0, visitors: 0 });
      const site = await env.DB.prepare(
        `SELECT status, published_at, views_count, unique_visitors FROM sites WHERE slug = ? LIMIT 1`
      )
        .bind(slug)
        .first<{ status: string; published_at: string; views_count: number; unique_visitors: number }>();
      if (!site || site.status !== 'published') {
        return json({ published: false, views: 0, visitors: 0 });
      }
      const agg = await env.DB.prepare(
        `SELECT
           COALESCE(SUM(desktop_views), 0) AS desktopViews,
           COALESCE(SUM(mobile_views), 0) AS mobileViews,
           COALESCE(SUM(tablet_views), 0) AS tabletViews,
           COALESCE(SUM(direct_hits), 0) AS directHits,
           COALESCE(SUM(organic_hits), 0) AS organicHits,
           COALESCE(SUM(social_hits), 0) AS socialHits,
           COALESCE(SUM(referral_hits), 0) AS referralHits
         FROM analytics_days WHERE site_slug = ?`
      )
        .bind(slug)
        .first<Record<string, number>>();
      return json({
        published: true,
        publishedAt: site.published_at,
        views: site.views_count,
        visitors: site.unique_visitors,
        desktopViews: agg?.desktopViews ?? 0,
        mobileViews: agg?.mobileViews ?? 0,
        tabletViews: agg?.tabletViews ?? 0,
        directHits: agg?.directHits ?? 0,
        organicHits: agg?.organicHits ?? 0,
        socialHits: agg?.socialHits ?? 0,
        referralHits: agg?.referralHits ?? 0,
      });
    }

    // 10. Per-site forms & D1 collections
    const formMatch = path.match(/^\/api\/sites\/([^/]+)\/forms$/);
    if (formMatch && env.DB) {
      const slug = formMatch[1].toLowerCase();
      if (!SLUG_RE.test(slug)) return json({ error: 'Invalid site slug.' }, 400);
      if (request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          formName?: string;
          payload?: Record<string, unknown>;
        };
        const formName = String(body.formName || 'contact').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'contact';
        const id = `sub_${randomHex(8)}`;
        await env.DB.prepare(
          `INSERT INTO site_collections (id, site_slug, collection, payload_json) VALUES (?, ?, ?, ?)`
        )
          .bind(id, slug, `form_${formName}`, JSON.stringify(body.payload || {}))
          .run();
        return json({ ok: true, id });
      }
      if (request.method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT id, collection, payload_json, created_at FROM site_collections
           WHERE site_slug = ? AND collection LIKE 'form_%' ORDER BY created_at DESC LIMIT 100`
        )
          .bind(slug)
          .all<{ id: string; collection: string; payload_json: string; created_at: string }>();
        const submissions = (rows.results || []).map((r) => ({
          id: r.id,
          formName: r.collection.replace(/^form_/, ''),
          payload: JSON.parse(r.payload_json),
          createdAt: r.created_at,
        }));
        return json({ ok: true, submissions });
      }
    }

    const colMatch = path.match(/^\/api\/sites\/([^/]+)\/data\/([^/]+)(?:\/([^/]+))?$/);
    if (colMatch && env.DB) {
      const slug = colMatch[1].toLowerCase();
      const collection = colMatch[2].toLowerCase();
      const itemId = colMatch[3];
      if (!SLUG_RE.test(slug) || !COLLECTION_RE.test(collection)) {
        return json({ error: 'Invalid site or collection.' }, 400);
      }
      if (request.method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT id, payload_json, created_at FROM site_collections
           WHERE site_slug = ? AND collection = ? ORDER BY created_at DESC LIMIT 120`
        )
          .bind(slug, collection)
          .all<{ id: string; payload_json: string; created_at: string }>();
        const items = (rows.results || []).map((r) => ({
          ...JSON.parse(r.payload_json),
          id: r.id,
          createdAt: r.created_at,
        }));
        return json({ ok: true, items });
      }
      if (request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const id =
          typeof body['id'] === 'string' && body['id'].length <= 64
            ? body['id']
            : `${collection}_${randomHex(8)}`;
        await env.DB.prepare(
          `INSERT INTO site_collections (id, site_slug, collection, payload_json) VALUES (?, ?, ?, ?)`
        )
          .bind(id, slug, collection, JSON.stringify(body))
          .run();
        return json({ ok: true, item: { ...body, id, createdAt: new Date().toISOString() } });
      }
      if (request.method === 'DELETE' && itemId) {
        await env.DB.prepare(
          `DELETE FROM site_collections WHERE id = ? AND site_slug = ? AND collection = ?`
        )
          .bind(itemId, slug, collection)
          .run();
        return json({ ok: true });
      }
    }

    // 11. Public `/s/:slug` hosting directly from D1
    const sitePathMatch = path.match(/^\/s\/([^/]+)\/?$/);
    if (sitePathMatch && request.method === 'GET' && env.DB) {
      const slug = sitePathMatch[1].toLowerCase();
      if (!SLUG_RE.test(slug)) return new Response('Invalid site address.', { status: 400 });
      const site = await env.DB.prepare(
        `SELECT compiled_html, status FROM sites WHERE slug = ? LIMIT 1`
      )
        .bind(slug)
        .first<{ compiled_html: string; status: string }>();
      if (!site || site.status !== 'published' || !site.compiled_html) {
        return new Response('Site not published.', { status: 404, headers: SECURITY_HEADERS });
      }
      recordAnalytics(env, slug, request, ctx);
      return servePublishedHtml(site.compiled_html);
    }

    // 12. Custom domain host routing (serves verified custom domains straight from D1)
    if (env.DB && isCustomOrSubdomainHost) {
      if (host.endsWith(`.${baseHostDomain}`)) {
        const subSlug = host.slice(0, -(baseHostDomain.length + 1));
        if (SLUG_RE.test(subSlug)) {
          const site = await env.DB.prepare(
            `SELECT compiled_html, status FROM sites WHERE slug = ? LIMIT 1`
          )
            .bind(subSlug)
            .first<{ compiled_html: string; status: string }>();
          if (site?.status === 'published' && site.compiled_html) {
            recordAnalytics(env, subSlug, request, ctx);
            return servePublishedHtml(site.compiled_html);
          }
        }
      } else {
        const domainRow = await env.DB.prepare(
          `SELECT s.slug, s.compiled_html
           FROM custom_domains cd
           JOIN sites s ON s.slug = cd.site_slug
           WHERE cd.domain IN (?, ?) AND cd.verified = 1 AND s.status = 'published'
           LIMIT 1`
        )
          .bind(url.hostname.toLowerCase(), host)
          .first<{ slug: string; compiled_html: string }>();
        if (domainRow?.compiled_html) {
          recordAnalytics(env, domainRow.slug, request, ctx);
          return servePublishedHtml(domainRow.compiled_html);
        }
      }
    }

    // Never return SPA HTML for unknown API endpoints.
    if (path.startsWith('/api/')) {
      return json({ error: 'API route not found' }, 404);
    }

    // 13. Fallback to built Vite React SPA assets
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return json({ error: 'Not found' }, 404);
  },
};
