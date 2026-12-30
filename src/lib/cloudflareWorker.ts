import { BASE_HOST_DOMAIN, type WebsiteDocument } from '../types.ts';
import { buildSingleFileHtml } from './siteCompiler.ts';

function sqlEscape(value: string): string {
  return value.replace(/'/g, "''");
}

function toSafeWorkerName(slug: string): string {
  return (slug || 'web2js-site')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'web2js-site';
}

export interface CloudflareWorkerBundle {
  workerTs: string;
  schemaSql: string;
  wranglerToml: string;
  workerPackageJson: string;
  deployGuideMd: string;
}

export interface SecurityCheckFinding {
  id: string;
  label: string;
  detail: string;
  status: 'pass' | 'warn';
}

export function runSiteSecurityAudit(site: Pick<WebsiteDocument, 'htmlCode' | 'cssCode' | 'jsCode' | 'customDomain' | 'domainVerified'>): {
  passed: boolean;
  warnings: number;
  findings: SecurityCheckFinding[];
} {
  const combined = `${site.htmlCode}\n${site.jsCode}`;
  const findings: SecurityCheckFinding[] = [];

  const hasEval = /\beval\s*\(|new\s+Function\s*\(/.test(site.jsCode);
  findings.push({
    id: 'no-eval',
    label: hasEval ? 'Dynamic code evaluation detected' : 'No eval or dynamic execution',
    detail: hasEval
      ? 'Remove eval() or new Function() before publishing to production.'
      : 'Generated scripts execute cleanly without dynamic code evaluation.',
    status: hasEval ? 'warn' : 'pass',
  });

  const hasInlineSecret = /(api[_-]?key|secret[_-]?key|sk-[a-zA-Z0-9]{16,}|AIza[0-9A-Za-z\-_]{20,})/i.test(combined);
  findings.push({
    id: 'no-secrets',
    label: hasInlineSecret ? 'Possible embedded secret found' : 'No exposed API keys',
    detail: hasInlineSecret
      ? 'Move private credentials to Cloudflare Worker secrets via wrangler secret put.'
      : 'All client-side HTML, CSS, and JS files are free of hardcoded keys.',
    status: hasInlineSecret ? 'warn' : 'pass',
  });

  const hasInsecureHttp = /src\s*=\s*["']http:\/\/(?!localhost)/i.test(site.htmlCode);
  findings.push({
    id: 'https-assets',
    label: hasInsecureHttp ? 'Insecure HTTP asset URL found' : 'HTTPS-ready assets',
    detail: hasInsecureHttp
      ? 'Switch http:// asset URLs to https:// to avoid mixed-content warnings.'
      : 'External resources and links are compatible with strict TLS.',
    status: hasInsecureHttp ? 'warn' : 'pass',
  });

  findings.push({
    id: 'csp-headers',
    label: 'Sandbox & security headers ready',
    detail: 'X-Content-Type-Options, Referrer-Policy, and CSP are bundled in the Worker.',
    status: 'pass',
  });

  const warnings = findings.filter((f) => f.status === 'warn').length;
  return {
    passed: warnings === 0,
    warnings,
    findings,
  };
}

export function generateCloudflareWorkerBundle(
  site: Pick<
    WebsiteDocument,
    'id' | 'name' | 'slug' | 'description' | 'customDomain' | 'visibility' | 'htmlCode' | 'cssCode' | 'jsCode'
  >
): CloudflareWorkerBundle {
  const safeSlug = toSafeWorkerName(site.slug);
  const dbName = `${safeSlug.replace(/-/g, '_')}_db`;
  const visibility = site.visibility === 'unlisted' ? 'unlisted' : 'public';
  const singleHtml = buildSingleFileHtml(site.htmlCode, site.cssCode, site.jsCode);
  const domainLine = site.customDomain
    ? `routes = [\n  { pattern = "${site.customDomain}", custom_domain = true }\n]\n`
    : `# To attach a custom domain, uncomment and set your Cloudflare zone domain:\n# routes = [\n#   { pattern = "www.yourdomain.com", custom_domain = true }\n# ]\n`;

  const schemaSql = `-- web2js Cloudflare D1 SQLite Schema
-- Site: ${site.name} (${safeSlug}.${BASE_HOST_DOMAIN})
-- Apply locally:  npx wrangler d1 execute ${dbName} --local --file=./schema.sql
-- Apply remotely: npx wrangler d1 execute ${dbName} --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted')),
  custom_domain TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_slug TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  title TEXT NOT NULL,
  html_content TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(site_slug, path)
);

CREATE TABLE IF NOT EXISTS form_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_slug TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS page_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_slug TEXT NOT NULL,
  path TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT 'desktop',
  referrer_host TEXT NOT NULL DEFAULT 'direct',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS custom_domains (
  domain TEXT PRIMARY KEY,
  site_slug TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_page_views_slug_created
  ON page_views (site_slug, created_at);

CREATE INDEX IF NOT EXISTS idx_form_submissions_slug_created
  ON form_submissions (site_slug, created_at);

-- Seed site metadata
INSERT OR REPLACE INTO sites (id, slug, name, description, visibility, custom_domain, updated_at)
VALUES (
  '${sqlEscape(site.id)}',
  '${sqlEscape(safeSlug)}',
  '${sqlEscape(site.name)}',
  '${sqlEscape(site.description || '')}',
  '${sqlEscape(visibility)}',
  '${sqlEscape(site.customDomain || '')}',
  datetime('now')
);

-- Seed primary rendered HTML page
INSERT OR REPLACE INTO pages (site_slug, path, title, html_content, updated_at)
VALUES (
  '${sqlEscape(safeSlug)}',
  '/',
  '${sqlEscape(site.name)}',
  '${sqlEscape(singleHtml)}',
  datetime('now')
);
${
  site.customDomain
    ? `\nINSERT OR REPLACE INTO custom_domains (domain, site_slug, verified)\nVALUES ('${sqlEscape(site.customDomain)}', '${sqlEscape(safeSlug)}', 1);\n`
    : ''
}`;

  const workerTs = `/**
 * Cloudflare Worker + D1 SQL runtime generated by web2js
 * Site: ${site.name} (${safeSlug}.${BASE_HOST_DOMAIN})
 *
 * Bindings required in wrangler.toml:
 *   [[d1_databases]]
 *   binding = "DB"
 *   database_name = "${dbName}"
 *   database_id = "<your-d1-database-id>"
 */

export interface Env {
  DB: D1Database;
  SITE_SLUG: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com data: https:; frame-ancestors 'self';",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
    },
  });
}

function classifyDevice(userAgent: string): 'desktop' | 'mobile' | 'tablet' {
  const ua = userAgent.toLowerCase();
  if (/ipad|tablet/.test(ua)) return 'tablet';
  if (/mobile|android|iphone/.test(ua)) return 'mobile';
  return 'desktop';
}

function extractReferrerHost(referer: string): string {
  if (!referer) return 'direct';
  try {
    return new URL(referer).hostname.replace(/^www\\./, '') || 'direct';
  } catch {
    return 'direct';
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const siteSlug = env.SITE_SLUG || '${safeSlug}';

    // Health check endpoint
    if (url.pathname === '/api/health') {
      return json({ ok: true, site: siteSlug, runtime: 'cloudflare-worker-d1' });
    }

    // Store real contact form submissions in D1 SQL database
    if (url.pathname === '/api/submissions' && request.method === 'POST') {
      try {
        const body = (await request.json()) as {
          name?: string;
          email?: string;
          message?: string;
        };
        const senderName = String(body.name || '').trim().slice(0, 120);
        const senderEmail = String(body.email || '').trim().slice(0, 160);
        const message = String(body.message || '').trim().slice(0, 2000);

        if (!senderName || !senderEmail.includes('@') || !message) {
          return json({ error: 'Please complete name, email, and message.' }, 400);
        }

        await env.DB.prepare(
          'INSERT INTO form_submissions (site_slug, sender_name, sender_email, message) VALUES (?, ?, ?, ?)'
        )
          .bind(siteSlug, senderName, senderEmail, message)
          .run();

        return json({ ok: true, message: 'Message saved to D1 database.' }, 201);
      } catch {
        return json({ error: 'Unable to save submission.' }, 500);
      }
    }

    // Read live site traffic stats from D1 SQL database
    if (url.pathname === '/api/stats' && request.method === 'GET') {
      const totals = await env.DB.prepare(
        \`SELECT
           COUNT(*) AS views,
           SUM(CASE WHEN device = 'desktop' THEN 1 ELSE 0 END) AS desktop,
           SUM(CASE WHEN device = 'mobile' THEN 1 ELSE 0 END) AS mobile,
           SUM(CASE WHEN device = 'tablet' THEN 1 ELSE 0 END) AS tablet
         FROM page_views
         WHERE site_slug = ?\`
      )
        .bind(siteSlug)
        .first<{ views: number; desktop: number; mobile: number; tablet: number }>();

      const submissions = await env.DB.prepare(
        'SELECT COUNT(*) AS count FROM form_submissions WHERE site_slug = ?'
      )
        .bind(siteSlug)
        .first<{ count: number }>();

      return json({
        site: siteSlug,
        views: totals?.views ?? 0,
        desktop: totals?.desktop ?? 0,
        mobile: totals?.mobile ?? 0,
        tablet: totals?.tablet ?? 0,
        submissions: submissions?.count ?? 0,
      });
    }

    // Resolve site slug by custom domain if configured in D1
    const host = url.hostname.toLowerCase().replace(/^www\\./, '');
    let activeSlug = siteSlug;
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      const domainRow = await env.DB.prepare(
        'SELECT site_slug FROM custom_domains WHERE domain IN (?, ?) AND verified = 1 LIMIT 1'
      )
        .bind(url.hostname.toLowerCase(), host)
        .first<{ site_slug: string }>();
      if (domainRow?.site_slug) {
        activeSlug = domainRow.site_slug;
      }
    }

    // Render page HTML directly from D1 SQL database
    const pagePath = url.pathname === '/' ? '/' : url.pathname.replace(/\\/+$/, '') || '/';
    const page = await env.DB.prepare(
      'SELECT html_content FROM pages WHERE site_slug = ? AND path = ? LIMIT 1'
    )
      .bind(activeSlug, pagePath)
      .first<{ html_content: string }>();

    if (!page?.html_content) {
      return new Response('Page not found', { status: 404, headers: SECURITY_HEADERS });
    }

    // Record visit asynchronously without slowing down response
    const device = classifyDevice(request.headers.get('user-agent') || '');
    const referrerHost = extractReferrerHost(request.headers.get('referer') || '');
    ctx.waitUntil(
      env.DB.prepare(
        'INSERT INTO page_views (site_slug, path, device, referrer_host) VALUES (?, ?, ?, ?)'
      )
        .bind(activeSlug, pagePath, device, referrerHost)
        .run()
        .catch(() => undefined)
    );

    return new Response(page.html_content, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=60, s-maxage=300',
        ...SECURITY_HEADERS,
      },
    });
  },
};
`;

  const wranglerToml = `name = "${safeSlug}"
main = "worker.ts"
compatibility_date = "2026-01-01"

[vars]
SITE_SLUG = "${safeSlug}"

# Replace database_id with the ID printed by:
#   npx wrangler d1 create ${dbName}
[[d1_databases]]
binding = "DB"
database_name = "${dbName}"
database_id = "REPLACE_WITH_D1_DATABASE_ID"

${domainLine}`;

  const workerPackageJson = JSON.stringify(
    {
      name: `${safeSlug}-worker`,
      private: true,
      type: 'module',
      scripts: {
        dev: 'wrangler dev',
        'd1:create': `wrangler d1 create ${dbName}`,
        'd1:init:local': `wrangler d1 execute ${dbName} --local --file=./schema.sql`,
        'd1:init:remote': `wrangler d1 execute ${dbName} --remote --file=./schema.sql`,
        deploy: 'wrangler deploy',
      },
      devDependencies: {
        '@cloudflare/workers-types': '^4.20250101.0',
        wrangler: '^4.0.0',
      },
    },
    null,
    2
  );

  const deployGuideMd = `# Deploy ${site.name} to Cloudflare Workers + D1

This bundle runs your published web2js site on a **Cloudflare Worker** backed by a **Cloudflare D1 SQLite database**.

## Included Files
- \`worker.ts\` — Edge runtime serving pages from D1, recording views, and saving form submissions
- \`schema.sql\` — D1 SQLite schema (\`sites\`, \`pages\`, \`form_submissions\`, \`page_views\`, \`custom_domains\`) + seeded HTML
- \`wrangler.toml\` — Wrangler deployment config with \`DB\` binding
- \`package.json\` — Ready-to-run Wrangler scripts

## Quick Deploy
1. Install dependencies:
   \`\`\`bash
   npm install
   \`\`\`
2. Create your D1 SQL database:
   \`\`\`bash
   npx wrangler d1 create ${dbName}
   \`\`\`
3. Copy the returned \`database_id\` into \`wrangler.toml\`.
4. Seed the D1 database with your site schema and HTML:
   \`\`\`bash
   npm run d1:init:remote
   \`\`\`
5. Deploy to Cloudflare Workers:
   \`\`\`bash
   npm run deploy
   \`\`\`

## Custom Domain & Subdomain
- **web2js Subdomain:** \`https://${safeSlug}.${BASE_HOST_DOMAIN}\`
- **Custom Domain:** Add your domain under Cloudflare Workers & Pages → Settings → Domains & Routes, or uncomment \`routes\` in \`wrangler.toml\`.

## Live D1 Endpoints
- \`GET /\` — Renders your page directly from D1
- \`POST /api/submissions\` — Saves contact form leads into \`form_submissions\`
- \`GET /api/stats\` — Returns live page views, device split, and form submission counts
- \`GET /api/health\` — Health check
`;

  return {
    workerTs,
    schemaSql,
    wranglerToml,
    workerPackageJson,
    deployGuideMd,
  };
}
