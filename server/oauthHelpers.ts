import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

export type OAuthProviderId = 'github' | 'discord' | 'slack' | 'notion' | 'mailchimp';

export interface OAuthProviderSpec {
  id: OAuthProviderId;
  name: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  profileUrl?: string;
  basicAuth?: boolean;
  extraAuthorizeParams?: Record<string, string>;
}

export const OAUTH_PROVIDERS: Record<OAuthProviderId, OAuthProviderSpec> = {
  github: {
    id: 'github',
    name: 'GitHub',
    clientIdEnv: 'GITHUB_CLIENT_ID',
    clientSecretEnv: 'GITHUB_CLIENT_SECRET',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
    profileUrl: 'https://api.github.com/user',
  },
  discord: {
    id: 'discord',
    name: 'Discord',
    clientIdEnv: 'DISCORD_CLIENT_ID',
    clientSecretEnv: 'DISCORD_CLIENT_SECRET',
    authorizeUrl: 'https://discord.com/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    scope: 'identify email',
    profileUrl: 'https://discord.com/api/users/@me',
  },
  slack: {
    id: 'slack',
    name: 'Slack',
    clientIdEnv: 'SLACK_CLIENT_ID',
    clientSecretEnv: 'SLACK_CLIENT_SECRET',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scope: 'incoming-webhook,users:read',
  },
  notion: {
    id: 'notion',
    name: 'Notion',
    clientIdEnv: 'NOTION_CLIENT_ID',
    clientSecretEnv: 'NOTION_CLIENT_SECRET',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scope: '',
    basicAuth: true,
    extraAuthorizeParams: { owner: 'user' },
  },
  mailchimp: {
    id: 'mailchimp',
    name: 'Mailchimp',
    clientIdEnv: 'MAILCHIMP_CLIENT_ID',
    clientSecretEnv: 'MAILCHIMP_CLIENT_SECRET',
    authorizeUrl: 'https://login.mailchimp.com/oauth2/authorize',
    tokenUrl: 'https://login.mailchimp.com/oauth2/token',
    scope: '',
    profileUrl: 'https://login.mailchimp.com/oauth2/metadata',
  },
};

export interface ConnectedAccount {
  provider: OAuthProviderId;
  accessToken: string;
  label: string;
  connectedAt: string;
}

interface PendingStateEntry {
  provider: OAuthProviderId;
  nonceHash: string;
  expiresAt: number;
}

interface SessionEntry {
  connections: Record<string, ConnectedAccount>;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __oauthPendingStates?: Map<string, PendingStateEntry>;
  __oauthSessions?: Map<string, SessionEntry>;
};

const pendingStates = (globalStore.__oauthPendingStates ??= new Map());
const sessions = (globalStore.__oauthSessions ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const parsed: Record<string, string> = {};
  if (!header) return parsed;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    try {
      parsed[key] = decodeURIComponent(value);
    } catch {
      parsed[key] = value;
    }
  }
  return parsed;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(provider: OAuthProviderId): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    provider,
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): OAuthProviderId | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const match =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);
  return match ? entry.provider : null;
}

export function saveProviderConnection(
  sessionId: string,
  account: ConnectedAccount
): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const existing = sessions.get(sessionId);
  const connections = existing && existing.expiresAt > now ? { ...existing.connections } : {};
  connections[account.provider] = account;
  sessions.set(sessionId, {
    connections,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getPublicSessionConnections(
  sessionId: string | undefined
): Record<string, { connected: boolean; label: string; connectedAt: string }> {
  if (!sessionId) return {};
  const entry = sessions.get(sessionId);
  if (!entry) return {};
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return {};
  }
  const summary: Record<string, { connected: boolean; label: string; connectedAt: string }> = {};
  for (const [provider, conn] of Object.entries(entry.connections) as Array<[string, ConnectedAccount]>) {
    summary[provider] = {
      connected: true,
      label: conn.label,
      connectedAt: conn.connectedAt,
    };
  }
  return summary;
}

export function removeProviderConnection(
  sessionId: string | undefined,
  providerId: string
): void {
  if (!sessionId) return;
  const entry = sessions.get(sessionId);
  if (!entry) return;
  delete entry.connections[providerId];
  if (Object.keys(entry.connections).length === 0) {
    sessions.delete(sessionId);
  }
}

export function deleteSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function getProviderCredentials(spec: OAuthProviderSpec): {
  clientId: string;
  clientSecret: string;
  configured: boolean;
} {
  const clientId = (process.env[spec.clientIdEnv] || '').trim();
  const clientSecret = (process.env[spec.clientSecretEnv] || '').trim();
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
  };
}

export async function fetchProviderAccountLabel(
  spec: OAuthProviderSpec,
  accessToken: string,
  tokenData: Record<string, unknown>
): Promise<string> {
  if (spec.id === 'slack') {
    const team = tokenData['team'] as { name?: string } | undefined;
    return team?.name ? `${team.name} (Slack)` : 'Slack Workspace';
  }
  if (spec.id === 'notion') {
    const ws = typeof tokenData['workspace_name'] === 'string' ? tokenData['workspace_name'] : '';
    return ws || 'Notion Workspace';
  }
  if (!spec.profileUrl) return spec.name;

  try {
    const resp = await fetch(spec.profileUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'User-Agent': 'web2js-oauth-connector',
      },
    });
    if (!resp.ok) return spec.name;
    const profile = (await resp.json()) as Record<string, unknown>;
    if (spec.id === 'github') {
      const login = typeof profile['login'] === 'string' ? profile['login'] : '';
      return login ? `@${login}` : 'GitHub Account';
    }
    if (spec.id === 'discord') {
      const username = typeof profile['username'] === 'string' ? profile['username'] : '';
      return username ? `@${username}` : 'Discord Account';
    }
    if (spec.id === 'mailchimp') {
      const accountName = typeof profile['accountname'] === 'string' ? profile['accountname'] : '';
      const login = profile['login'] as { email?: string } | undefined;
      return accountName || login?.email || 'Mailchimp Account';
    }
    return spec.name;
  } catch {
    return spec.name;
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  provider?: string,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: provider || '' }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider: provider || '',
        error: errorMessage || 'Authentication failed',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Connection successful. This window will close automatically.'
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
