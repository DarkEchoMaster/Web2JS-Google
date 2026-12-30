-- web2js Cloudflare D1 (SQLite) Database Schema
-- Compatible with Cloudflare Workers + Static Assets and Cloudflare Pages Functions
--
-- Database binding: DB (database_name: web2js, database_id: bece9dbc-6fa9-48fd-b1f4-53afa7c39b1f)
-- Apply locally:
--   npx wrangler d1 execute web2js --local --file=./schema.sql
-- Apply remotely:
--   npx wrangler d1 execute web2js --remote --file=./schema.sql

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  photo_url TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'email',
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'studio')),
  credits_remaining INTEGER NOT NULL DEFAULT 15,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sites (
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
);

CREATE INDEX IF NOT EXISTS idx_sites_owner ON sites (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_sites_status_slug ON sites (status, slug);
CREATE INDEX IF NOT EXISTS idx_sites_custom_domain ON sites (custom_domain) WHERE custom_domain != '';

CREATE TABLE IF NOT EXISTS custom_domains (
  domain TEXT PRIMARY KEY,
  site_slug TEXT NOT NULL,
  site_id TEXT NOT NULL,
  record_type TEXT NOT NULL DEFAULT 'none' CHECK (record_type IN ('cname', 'a', 'txt', 'none')),
  verified INTEGER NOT NULL DEFAULT 0,
  cloudflare_proxied INTEGER NOT NULL DEFAULT 1,
  txt_token TEXT NOT NULL DEFAULT '',
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (site_slug) REFERENCES sites (slug) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_custom_domains_site ON custom_domains (site_id);

CREATE TABLE IF NOT EXISTS analytics_days (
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
  PRIMARY KEY (day_key, site_slug),
  FOREIGN KEY (site_slug) REFERENCES sites (slug) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS site_collections (
  id TEXT PRIMARY KEY,
  site_slug TEXT NOT NULL,
  collection TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (site_slug) REFERENCES sites (slug) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_site_collections_lookup
  ON site_collections (site_slug, collection, created_at DESC);

CREATE TABLE IF NOT EXISTS oauth_pending_states (
  state_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  nonce_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON oauth_pending_states (expires_at);

CREATE TABLE IF NOT EXISTS oauth_sessions (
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
);

CREATE INDEX IF NOT EXISTS idx_oauth_sessions_expiry ON oauth_sessions (expires_at);

CREATE TABLE IF NOT EXISTS oauth_connections (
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
);

CREATE TABLE IF NOT EXISTS generation_jobs (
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
);

CREATE INDEX IF NOT EXISTS idx_generation_jobs_created ON generation_jobs (created_at);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_site ON generation_jobs (site_id, site_slug, created_at DESC);

CREATE TABLE IF NOT EXISTS site_chat_messages (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  site_slug TEXT NOT NULL,
  owner_id TEXT NOT NULL DEFAULT 'public',
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  text TEXT NOT NULL,
  timestamp_label TEXT NOT NULL DEFAULT '',
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_site_chat_lookup ON site_chat_messages (site_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_site_chat_owner ON site_chat_messages (owner_id, created_at DESC);
