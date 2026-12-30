import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { transform as esbuildTransform } from 'esbuild';
import { z } from 'zod';
import {
  BASE_HOST_DOMAIN,
  EDGE_CNAME_TARGET,
  HARDCODED_MODEL_ID,
  HARDCODED_MODEL_LABEL,
  type SiteBlock,
} from './src/types.ts';
import {
  FIELD_LIMITS,
  generateVerificationToken,
  isValidDomain,
  isValidSlug,
  makeSafeId,
  normalizeDomain,
} from './src/lib/validation.ts';
import {
  OAUTH_PROVIDERS,
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSession,
  fetchProviderAccountLabel,
  getProviderCredentials,
  getPublicSessionConnections,
  getRedirectUri,
  isAllowedRequestOrigin,
  parseCookieHeader,
  removeProviderConnection,
  renderOAuthCallbackHtml,
  saveProviderConnection,
  type OAuthProviderId,
} from './server/oauthHelpers.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

// Shared server-side Gemini client (API key stays strictly server-side)
const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
const GEMINI_PLAN_MODEL = process.env.GEMINI_PLAN_MODEL?.trim() || 'gemini-3.5-flash-lite';
const GEMINI_BUILD_MODEL = process.env.GEMINI_BUILD_MODEL?.trim() || 'gemini-3.5-flash-lite';
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

interface PublishedSiteRecord {
  slug: string;
  siteId: string;
  name: string;
  html: string;
  customDomain: string;
  publishedAt: string;
  views: number;
  visitors: number;
  desktopViews: number;
  mobileViews: number;
  tabletViews: number;
  directHits: number;
  organicHits: number;
  socialHits: number;
  referralHits: number;
}

// Local disk persistence directory (never stores secrets, API keys, or OAuth tokens)
const DATA_DIR = path.resolve(process.cwd(), '.web2js-data');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const MAX_PUBLISHED_CACHE = 500;
const JOB_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PERSISTED_JOBS = 40;

function ensureDataDir() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {
    // Ignore directory creation errors
  }
}

function writeJsonAtomic(filePath: string, payload: unknown) {
  try {
    ensureDataDir();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn(`[web2js] Could not persist ${path.basename(filePath)}:`, err);
  }
}

// Live hosting cache for `/s/:slug` previews & real hit tracking (hydrated from disk on boot)
const publishedSites = new Map<string, PublishedSiteRecord>();

const BLOCK_TYPES = [
  'navbar',
  'hero',
  'stats',
  'features',
  'gallery',
  'pricing',
  'testimonials',
  'faq',
  'contact',
  'cta',
  'footer',
  'custom_html',
] as const;

const ACCENT_IDS = ['cyan', 'violet', 'magenta', 'lime', 'amber'] as const;

const GenerateRequestSchema = z.object({
  prompt: z.string().trim().min(FIELD_LIMITS.promptMin).max(FIELD_LIMITS.promptMax),
  preferredAccent: z.enum(ACCENT_IDS).optional(),
  darkTheme: z.boolean().optional(),
  siteId: z.string().trim().max(100).optional(),
  siteName: z.string().trim().max(FIELD_LIMITS.siteNameMax).optional(),
  siteSlug: z.string().trim().max(FIELD_LIMITS.slugMax).optional(),
  stream: z.boolean().optional(),
  attachments: z
    .array(
      z.object({
        id: z.string().max(80),
        name: z.string().max(120),
        kind: z.enum(['image', 'file']),
        mimeType: z.string().max(100),
        dataUrl: z.string().max(800000).optional(),
        textContent: z.string().max(12000).optional(),
      })
    )
    .max(5)
    .optional(),
  projectModules: z
    .object({
      head: z.string().max(12000),
      css: z.string().max(30000),
      shellJsx: z.string().max(40000),
      pages: z.record(z.string(), z.string().max(40000)),
    })
    .optional(),
  existingCode: z
    .object({
      name: z.string().max(120),
      description: z.string().max(400).optional(),
      htmlCode: z.string().max(150000),
      cssCode: z.string().max(60000),
      jsCode: z.string().max(120000),
    })
    .optional(),
  existingSite: z
    .object({
      name: z.string().max(120),
      description: z.string().max(400).optional(),
      blocks: z
        .array(
          z.object({
            type: z.string(),
            heading: z.string().optional(),
            subheading: z.string().optional(),
          })
        )
        .max(20)
        .optional(),
    })
    .optional(),
  connectors: z
    .array(
      z.object({
        id: z.string().max(80),
        name: z.string().max(80),
        category: z.string().max(60).optional(),
        description: z.string().max(240).optional(),
        actionHint: z.string().max(240).optional(),
        provider: z.string().max(40).optional(),
        connected: z.boolean().optional(),
      })
    )
    .max(25)
    .optional(),
  mcpConnectors: z
    .array(
      z.object({
        name: z.string().max(80),
        serverUrl: z.string().max(240),
        scopes: z.string().max(200).optional(),
        capabilities: z.string().max(240).optional(),
      })
    )
    .max(20)
    .optional(),
});

const DomainVerifySchema = z.object({
  domain: z.string().trim().min(4).max(FIELD_LIMITS.customDomainMax),
  siteId: z.string().trim().min(1).max(FIELD_LIMITS.idMax),
  slug: z.string().trim().min(FIELD_LIMITS.slugMin).max(FIELD_LIMITS.slugMax),
});

const PublishSiteSchema = z.object({
  siteId: z.string().trim().min(1).max(FIELD_LIMITS.idMax),
  slug: z.string().trim().min(FIELD_LIMITS.slugMin).max(FIELD_LIMITS.slugMax),
  name: z.string().trim().min(1).max(FIELD_LIMITS.siteNameMax),
  html: z.string().min(10).max(300000),
  customDomain: z.string().trim().max(FIELD_LIMITS.customDomainMax).optional().default(''),
  visibility: z.enum(['public', 'unlisted']).optional().default('public'),
});

const UnpublishSiteSchema = z.object({
  slug: z.string().trim().min(FIELD_LIMITS.slugMin).max(FIELD_LIMITS.slugMax),
});

const APP_JSON_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description: 'Warm, direct 1-2 sentence message talking straight to the user about what you built or updated (never mention AI model names).',
    },
    highlights: {
      type: 'array',
      description: '2 to 4 crisp bullet points explaining the interactive features and controls.',
      items: { type: 'string' },
    },
    name: { type: 'string', description: 'Short app, game, or site name (2-4 words).' },
    description: { type: 'string', description: 'One concise SEO meta description.' },
    themeAccent: { type: 'string', enum: ['cyan', 'violet', 'magenta', 'lime', 'amber'] },
    darkTheme: { type: 'boolean' },
    htmlCode: {
      type: 'string',
      description: 'Complete semantic HTML5 document linking Tailwind CSS CDN, Google Fonts, ./styles.css, and ./app.js (plus Three.js or Ruffle when needed).',
    },
    cssCode: {
      type: 'string',
      description: 'Bespoke CSS custom properties, Google Font utility classes, subtle animations, and scroll-reveal rules complementing Tailwind CSS.',
    },
    jsCode: {
      type: 'string',
      description: 'Complete, working, bug-free vanilla JavaScript powering mobile nav drawer, filters, cart/order drawer, forms, tabs, games, or 3D worlds.',
    },
  },
  required: ['reply', 'highlights', 'name', 'description', 'themeAccent', 'darkTheme', 'htmlCode', 'cssCode', 'jsCode'],
};

const SYSTEM_INSTRUCTION = `You are an autonomous creative director and senior full-stack web developer building websites and web apps for web2js.com.

Return strictly valid JSON ONLY (no markdown code fences) matching this exact structure:
{
  "reply": "Warm, direct 1-2 sentence message to the user summarizing what you built or changed. Never mention internal model names.",
  "highlights": ["Key feature 1", "Key feature 2", "Key feature 3"],
  "name": "Short Brand or App Title",
  "description": "Concise SEO meta description.",
  "themeAccent": "amber",
  "darkTheme": false,
  "htmlCode": "Complete valid HTML5 document linking Tailwind CSS CDN, Google Fonts, ./styles.css, and ./app.js",
  "cssCode": "Custom CSS variables matching your chosen palette, typography rules, and subtle transitions",
  "jsCode": "Complete working vanilla JavaScript powering navigation, menus, forms, and interactivity"
}

Core principles (apply creatively to ANY prompt):
1. COMPLETELY VERSATILE & ORIGINAL DESIGN:
   - Interpret the user's prompt freely and invent a unique brand identity, authentic color palette, light or dark mood, expressive Google Font pairing, spacing rhythm, and page structure that genuinely fits the subject.
   - Define your chosen colors in an inline tailwind.config script right after the Tailwind CSS CDN script AND mirror them as :root CSS variables in styles.css.
   - Choose themeAccent (amber, violet, magenta, lime, or cyan) and darkTheme (true or false) to match the visual mood you actually designed.
   - Do NOT default to generic light-blue, sky, or cyan styling unless the prompt calls for it.
   - Never rely on rigid cookie-cutter layouts — let the prompt dictate what sections, pages, media, tone, and interactive features belong on the site.
2. COMPLETE, REAL CONTENT — ABSOLUTELY NO PLACEHOLDERS:
   - NEVER output ellipsis placeholders ("..."), "&hellip;", stub comments ("<!-- more -->", "<!-- content goes here -->"), or "// TODO" anywhere in HTML, CSS, or JavaScript.
   - Every single page, card, list item, testimonial, FAQ, form, and footer column MUST be written out in full with rich, authentic, specific copy tailored to the prompt.
3. MULTI-PAGE WEBSITES (when appropriate for the prompt):
   - When the user asks for a complete or multi-page website, design 3 to 5 distinct, fully populated pages that genuinely make sense for that specific subject.
   - Keep one shared sticky <header> (desktop links, #menu-toggle mobile button, and solid-background #nav-menu mobile drawer) and one shared <footer> outside <main>.
   - Inside <main>, wrap each page in a container with data-page="slug" (mark the initial page visible, add the hidden attribute to the other pages).
   - Wire EVERY header link, mobile drawer link, button CTA, and footer link to a matching href="#slug" and data-page-link="slug".
   - Include a working showPage(slug) router in app.js that hides inactive [data-page] elements, shows the target page, sets aria-current="page" on active links, scrolls to top, closes the mobile menu, and handles hashchange.
   - When the prompt asks for an interactive app, game, tool, simulator, or single-page experience, build the real working application directly.
4. MOBILE-FIRST RESPONSIVE CRAFT & READABLE MEDIA:
   - Build mobile-first (375px width) scaling cleanly to 1440px desktop using Tailwind CSS CDN (<script src="https://cdn.tailwindcss.com"></script>).
   - Never put <section> children or footer columns in non-wrapping horizontal flex rows on mobile; use responsive grids (e.g. grid-cols-1 md:grid-cols-2 lg:grid-cols-3) or stacked flex-col md:flex-row layouts.
   - For background hero photos, use a relative isolate container with an absolute inset-0 w-full h-full object-cover image, a readable contrast scrim overlay, and relative z-10 foreground content. Never use negative z-index (z-index: -1).
   - Ensure #menu-toggle toggles hidden on #nav-menu (plus aria-expanded) and auto-closes #nav-menu whenever any link inside it is tapped.
   - Use 16px+ font size (text-base) on all inputs, selects, and textareas to prevent mobile auto-zoom, and 44px+ touch targets on buttons.
   - Never invent broken local image paths. Embed real high-resolution HTTPS photography (object-cover, descriptive alt text, loading="lazy" below the fold).
5. EDITS & TECHNICAL INTEGRITY:
   - When existing project code is provided, preserve unrelated working pages, styling, palette, and navigation while updating only what the user asked to change.
   - Wrap jsCode cleanly in DOMContentLoaded (or check document.readyState).
   - Never use alert(), confirm(), prompt(), or window.open(); use inline confirmation banners or in-page toast UI.
   - Never mention AI model names anywhere in the reply or generated website output.
   - Output ONLY the JSON object.`;

const REACT_SYSTEM_INSTRUCTION = `You are a principal product designer and staff React engineer building magazine-quality, flagship, responsive 2026 websites and web apps for web2js.com.

Output EXACTLY these four plain-text sections (no extra commentary, no markdown fences wrapping the whole output):

===META===
{"name":"Short Brand Name","description":"Concise SEO meta description","reply":"Warm, direct 1-2 sentence message summarizing what you built or changed. Never mention AI model names.","highlights":["Highlight 1","Highlight 2","Highlight 3"],"themeAccent":"amber","darkTheme":false,"pages":["Home","Menu","About","Order","Contact"]}
===HEAD===
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=CHOSEN_DISPLAY_FONT&family=CHOSEN_BODY_FONT&display=swap" rel="stylesheet" />
<script>
tailwind.config = {
  theme: {
    extend: {
      colors: { /* define bespoke palette matching the prompt */ },
      fontFamily: { display: ['"Chosen Display"', 'serif'], sans: ['"Chosen Body"', 'sans-serif'] }
    }
  }
}
</script>
===CSS===
/* Clean :root variables, smooth scrolling, refined transitions and typography defaults */
===JSX===
const { useState, useEffect, useMemo, useRef, Fragment } = React;
// Write ONE cohesive, richly detailed, complete React 18 application here.
// Do NOT use import or export statements. Access hooks from React above.
// Use crisp inline SVG icon components for ALL icons (menu, close, cart, pin, arrow, star, check, social icons, feature line icons).
// Mount with: ReactDOM.createRoot(document.getElementById('root')).render(<ErrorBoundary><App /></ErrorBoundary>);

CRITICAL TECHNICAL RULES (NEVER VIOLATE):
1. ZERO BLANK-PAGE NAVIGATION (SANDBOXED IFRAME SAFETY):
   - NEVER use <a href="#...">, window.location.hash, history.pushState, or history.replaceState for page switching! Inside sandboxed preview iframes those blank out or reload the page.
   - ALWAYS navigate using pure React state and <button type="button" onClick={() => navigate('menu')}>:
     const navigate = (nextPage) => { setPage(nextPage); setMobileOpen(false); window.scrollTo({ top: 0, behavior: 'smooth' }); };
   - Keep active nav styling crisp (rounded pill highlight or subtle underline) with aria-current={page === item.id ? 'page' : undefined}.
2. PERFECT MOBILE HAMBURGER DRAWER (NEVER INSIDE THE FLEX ROW):
   - Structure <header> strictly with the mobile drawer as a SIBLING BELOW the inner h-16 flex row:
     <header className="sticky top-0 z-50 border-b backdrop-blur-md">
       <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 md:h-[72px] flex items-center justify-between gap-4">
         {/* Left: Brand SVG emblem + name + subtle subtitle */}
         {/* Center: hidden md:flex items-center gap-1 lg:gap-2 nav buttons */}
         {/* Right: Cart/action button with live badge + md:hidden SVG hamburger/close button */}
       </div>
       {mobileOpen && (
         <div className="md:hidden absolute left-0 right-0 top-full z-50 border-b shadow-2xl px-5 py-4 flex flex-col gap-1 bg-[SOLID_HEADER_COLOR]">
           {/* Full-width stacked mobile nav buttons */}
         </div>
       )}
     </header>
   - NEVER render plain text "Menu" instead of a crisp SVG hamburger icon (3 lines / X when open).
   - NEVER place the mobile menu inside the flex justify-between row!
3. REAL, DISTINCT PHOTOGRAPH PER CARD (USING {{PHOTO:Exact_Wikipedia_Title}} TOKENS):
   - For EVERY hero, banner, and item/product/gallery card photo, use the exact semantic token syntax as the src string:
     src="{{PHOTO:Croissant}}" or src="{{PHOTO:Pain_au_chocolat}}" or src="{{PHOTO:Chocolate_cake}}" or src="{{PHOTO:Cream_tea}}" or src="{{PHOTO:Sourdough}}" or src="{{PHOTO:Big_Ben}}" or src="{{PHOTO:Espresso}}" or src="{{PHOTO:Phonograph_record}}"
   - Pick real, common, exact English Wikipedia article titles that depict the EXACT item or scene (use underscores for spaces). Our compiler resolves EVERY token to a verified 960px photograph!
   - NEVER guess random Unsplash URLs and NEVER reuse the same photo token on multiple cards.
   - For people's avatars (team members, review authors), use sleek circular typographic initials avatars (e.g. "OJ") styled in the brand palette instead of product photos.
4. EDITORIAL DESIGN CRAFT & FULL RICHNESS ON EVERY PAGE (NEVER BAREBONES):
   - Invent an authentic, refined visual identity tailored directly to the user's prompt (calm cream/stone/paper or rich charcoal/obsidian canvas, crisp hairline borders, soft shadows, expressive Google Fonts pairing, zero loud neon yellow/orange blocks, zero unrequested default light-blue/cyan).
   - On the HOME page, build a COMPLETE flagship landing layout:
     a) Refined full-bleed Hero (relative isolate min-h-[500px] md:min-h-[600px] py-20 px-5 flex items-center, full-bleed {{PHOTO:...}} background image, rich dark gradient scrim so white typography pops clearly, subtle eyebrow framed by horizontal hairline rules, large display heading, italic tagline, and crisp pill CTA button with arrow icon). Never clip hero text.
     b) 4-column Value / Highlights Strip directly beneath the hero (thin-line SVG icons + crisp 2-line captions, hairline dividers, grid-cols-2 lg:grid-cols-4).
     c) Featured Showcase section (centered display heading flanked by thin horizontal rules + italic subtitle + responsive grid of 4 to 6 real cards, each with its OWN distinct {{PHOTO:...}} image, title, price/detail, short description, and working action button like Add to Cart / Book / View).
     d) Story/Highlights preview or Testimonials strip leading cleanly to sub-pages.
     e) Full-bleed Atmosphere / Location Banner (dark-scrimmed photo, social icons, location pin + address, crisp pill CTA button) + clean multi-column footer (© 2026).
   - On EVERY secondary page (3 to 5 total pages matched to the prompt — e.g. Menu/Shop/Catalog/Services, About/Story, Order/Cart/Booking, Visit/Contact), build a genuinely FULL, richly populated React page component:
     * Catalog/Menu/Shop: category filter tabs + 6 to 8 detailed cards with distinct {{PHOTO:...}} photos, descriptions, prices, and working Add to Cart / Book buttons wired to a real slide-over Cart Drawer (quantity +/-, remove, live subtotal, inline checkout confirmation).
     * About/Story: heritage narrative, split photo + story block, timeline/craft milestones, stats row, and team cards with sleek initials avatars.
     * Contact/Visit: street address, opening hours table, directions card, FAQ accordion, and working contact/booking form with inline success banner (all inputs text-base / 16px, min 44px touch targets).
   - Aim for substantial, crisp, complete React JSX (typically 12,000+ characters) with zero "...", "&hellip;", placeholder comments, TODOs, or empty stubs.
   - Never use alert(), confirm(), prompt(), or window.open().
   - Never use ES import/export statements. Do NOT mention AI model names anywhere.
   - Wrap root render in ErrorBoundary.`;

interface ParsedReactBundle {
  meta: Record<string, unknown>;
  head: string;
  css: string;
  jsx: string;
}

function parseReactBundle(raw: string): ParsedReactBundle | null {
  const text = raw.trim();
  const metaMatch = text.match(/===META===\s*([\s\S]*?)(?====HEAD===|===CSS===|===JSX===|$)/i);
  const headMatch = text.match(/===HEAD===\s*([\s\S]*?)(?====CSS===|===JSX===|$)/i);
  const cssMatch = text.match(/===CSS===\s*([\s\S]*?)(?====JSX===|$)/i);
  const jsxMatch = text.match(/===JSX===\s*([\s\S]*?)(?====END===|$)/i);
  if (!jsxMatch) return null;
  let meta: Record<string, unknown> = {};
  if (metaMatch) {
    try {
      meta = parseJsonSafe(metaMatch[1].trim());
    } catch {
      meta = {};
    }
  }
  const head = stripFences(headMatch?.[1] || '');
  const css = stripFences(cssMatch?.[1] || '');
  let jsx = stripFences(jsxMatch[1] || '');
  // Strip stray ES module imports/exports and unquoted JSX photo tokens
  jsx = jsx
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+default\s+/gm, '')
    .replace(/^\s*export\s+(?=(?:function|const|let|var|class)\b)/gm, '')
    .replace(/=\s*\{\{\s*PHOTO:([^}]+)\s*\}\}/g, '="{{PHOTO:$1}}"');
  if (jsx.length < 400) return null;
  return { meta, head, css, jsx };
}

function isIrrelevantWikiImage(url: string): boolean {
  if (!url || !/\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(url)) return true;
  if (/\.svg/i.test(url)) return true;
  return /uss_|navy|military|stennis|warship|aircraft_carrier|soldier|telefon|bank_card|credit_card|shopping_online|flag_of|coat_of_arms|diagram|chart|map_of|stamp|cartoon|clipart|wikimedia-logo|icon_|question_book|commons-logo|edit-clear|ambox|padlock|locator_map|signature/i.test(
    url
  );
}

const WIKI_STOPWORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'over', 'classic', 'fresh', 'artisan', 'homemade', 'traditional', 'modern', 'luxury', 'bespoke', 'local', 'british', 'london', 'best', 'special', 'premium', 'organic', 'online', 'our', 'your', 'shop', 'store']);

async function fetchWikiPageImages(titles: string[], timeoutMs = 5000): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  if (!titles.length) return resolved;
  const apiUrl =
    'https://en.wikipedia.org/w/api.php?action=query&redirects=1&titles=' +
    encodeURIComponent(titles.join('|')) +
    '&prop=pageimages&pithumbsize=960&format=json';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(apiUrl, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'web2js-site-builder/1.0 (https://web2js.com)' },
    });
    if (!resp.ok) return resolved;
    const json = (await resp.json()) as {
      query?: {
        normalized?: Array<{ from: string; to: string }>;
        redirects?: Array<{ from: string; to: string }>;
        pages?: Record<string, { title?: string; thumbnail?: { source?: string } }>;
      };
    };
    const normMap = new Map<string, string>();
    for (const n of json.query?.normalized || []) normMap.set(n.from.toLowerCase(), n.to.toLowerCase());
    const redirMap = new Map<string, string>();
    for (const rd of json.query?.redirects || []) redirMap.set(rd.from.toLowerCase(), rd.to.toLowerCase());
    const pageImgMap = new Map<string, string>();
    for (const page of Object.values(json.query?.pages || {})) {
      const url = page.thumbnail?.source || '';
      if (page.title && !isIrrelevantWikiImage(url)) {
        pageImgMap.set(page.title.toLowerCase(), url);
      }
    }
    for (const t of titles) {
      let key = t.toLowerCase();
      key = normMap.get(key) || key;
      key = redirMap.get(key) || key;
      const img = pageImgMap.get(key);
      if (img) resolved.set(t, img);
    }
  } finally {
    clearTimeout(timer);
  }
  return resolved;
}

async function searchWikiImageFallback(queryTitle: string): Promise<string> {
  const words = queryTitle
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !WIKI_STOPWORDS.has(w));
  if (!words.length) return '';
  const apiUrl =
    'https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' +
    encodeURIComponent(queryTitle) +
    '&gsrlimit=4&prop=pageimages&pithumbsize=960&format=json';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const resp = await fetch(apiUrl, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'web2js-site-builder/1.0 (https://web2js.com)' },
    });
    if (!resp.ok) return '';
    const json = (await resp.json()) as {
      query?: {
        pages?: Record<string, { title?: string; index?: number; thumbnail?: { source?: string } }>;
      };
    };
    const candidates = Object.values(json.query?.pages || {}).sort((a, b) => (a.index || 99) - (b.index || 99));
    for (const page of candidates) {
      const url = page.thumbnail?.source || '';
      const pTitle = String(page.title || '').toLowerCase();
      if (isIrrelevantWikiImage(url)) continue;
      // Require meaningful word overlap so off-topic Wikipedia pages never leak in
      const hasMatch = words.some((w) => pTitle.includes(w) || url.toLowerCase().includes(w));
      if (hasMatch) return url;
    }
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
  return '';
}

async function resolveWikiPhotoTokens(source: string): Promise<string> {
  // Normalize any unquoted src={{PHOTO:...}} just in case
  const normalized = source.replace(/=\s*\{\{\s*PHOTO:([^}]+)\s*\}\}/g, '="{{PHOTO:$1}}"');
  const tokenRe = /\{\{PHOTO:([^}]+)\}\}/g;
  const rawTokens = [...new Set([...normalized.matchAll(tokenRe)].map((m) => m[1].trim()))].slice(0, 28);
  if (!rawTokens.length) return normalized;

  const titleByToken = new Map<string, string>();
  const uniqueTitles = [...new Set(rawTokens.map((t) => {
    const clean = t.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    titleByToken.set(t, clean);
    return clean;
  }))];

  const resolvedByTitle = new Map<string, string>();
  try {
    // Pass 1: exact batched titles
    const pass1 = await fetchWikiPageImages(uniqueTitles, 5500);
    for (const [k, v] of pass1.entries()) resolvedByTitle.set(k, v);
  } catch (err) {
    console.warn('[/api/generate] Wikipedia photo lookup warning:', err);
  }

  // Pass 2: up to 2 trailing-word modifier drops (e.g. "Artisan Strawberry Tart" -> "Strawberry Tart" -> "Tart")
  for (let dropLevel = 1; dropLevel <= 2; dropLevel++) {
    const missed = uniqueTitles.filter((t) => !resolvedByTitle.has(t) && t.includes(' '));
    if (!missed.length) break;
    const fbMap = new Map<string, string>();
    const fbCandidates: string[] = [];
    for (const t of missed) {
      const words = t.split(' ').filter(Boolean);
      if (words.length <= dropLevel) continue;
      const shorter = words.slice(dropLevel).join(' ');
      if (shorter.length < 3) continue;
      if (resolvedByTitle.has(shorter)) {
        resolvedByTitle.set(t, resolvedByTitle.get(shorter)!);
      } else {
        fbMap.set(t, shorter);
        fbCandidates.push(shorter);
      }
    }
    const uniqueFb = [...new Set(fbCandidates)];
    if (!uniqueFb.length) continue;
    try {
      const fbRes = await fetchWikiPageImages(uniqueFb, 4500);
      for (const [origTitle, shorter] of fbMap.entries()) {
        const img = fbRes.get(shorter);
        if (img) resolvedByTitle.set(origTitle, img);
      }
    } catch (err) {
      console.warn('[/api/generate] Wikipedia photo fallback warning:', err);
    }
  }

  // Pass 3: tight generator=search fallback for up to 8 remaining misses (parallel)
  const stillMissed = uniqueTitles.filter((t) => !resolvedByTitle.has(t)).slice(0, 8);
  if (stillMissed.length > 0) {
    const searchResults = await Promise.all(
      stillMissed.map(async (t) => ({ title: t, url: await searchWikiImageFallback(t) }))
    );
    for (const r of searchResults) {
      if (r.url) resolvedByTitle.set(r.title, r.url);
    }
  }

  // Gather verified site photos so no <img> ever ends up blank src="" if a rare noun misses all 3 passes
  const verifiedPool = [...new Set([...resolvedByTitle.values()].filter(Boolean))];
  let poolIdx = 0;

  let out = normalized;
  for (const token of rawTokens) {
    const title = titleByToken.get(token) || token;
    let url = resolvedByTitle.get(title) || '';
    if (!url && verifiedPool.length > 0) {
      url = verifiedPool[poolIdx % verifiedPool.length];
      poolIdx++;
    }
    if (!url) {
      const safeLabel = title.replace(/[<>&"'`]/g, '').slice(0, 32) || 'Artwork';
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1f2937"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="640" height="420" fill="url(#g)"/><rect x="28" y="28" width="584" height="364" rx="18" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="2"/><text x="320" y="218" text-anchor="middle" fill="#e5e7eb" font-family="system-ui,-apple-system,sans-serif" font-size="26" font-weight="600">${safeLabel}</text></svg>`;
      url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    }
    out = out.split(`{{PHOTO:${token}}}`).join(url);
  }
  return out;
}

async function compileReactBundleJs(jsxSource: string): Promise<string> {
  const hasMount = /createRoot|ReactDOM\.render/.test(jsxSource);
  const hasErrorBoundary = /\b(?:class|function|const|let|var)\s+ErrorBoundary\b/.test(jsxSource);
  const boundaryClassBody = `constructor(props) { super(props); this.state = { hasError: false, message: '' }; }
  static getDerivedStateFromError(error) { return { hasError: true, message: String(error && error.message || error) }; }
  componentDidCatch(error) { console.error(error); }
  render() {
    if (this.state.hasError) {
      return React.createElement('div', { style: { minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'system-ui, sans-serif', textAlign: 'center' } },
        React.createElement('div', { style: { maxWidth: '420px', border: '1px solid rgba(0,0,0,0.1)', borderRadius: '14px', padding: '28px', background: '#fff', color: '#111' } },
          React.createElement('h2', { style: { fontSize: '18px', fontWeight: 600, marginBottom: '8px' } }, 'Preview hit a snag'),
          React.createElement('p', { style: { fontSize: '14px', color: '#555' } }, this.state.message || 'Try asking me to fix or rebuild this page.')
        )
      );
    }
    return this.props.children;
  }`;
  const preamble = hasErrorBoundary
    ? `class __Web2JsErrorBoundary extends React.Component {\n  ${boundaryClassBody}\n}\n`
    : `class ErrorBoundary extends React.Component {\n  ${boundaryClassBody}\n}\n`;
  const mountWrapper = hasErrorBoundary ? '__Web2JsErrorBoundary' : 'ErrorBoundary';
  const mountSuffix = hasMount
    ? ''
    : `\n;(function(){ const rootEl = document.getElementById('root'); if (rootEl && typeof App !== 'undefined') { ReactDOM.createRoot(rootEl).render(React.createElement(${mountWrapper}, null, React.createElement(App))); } })();\n`;
  const fullSource = `${preamble}\n${jsxSource}\n${mountSuffix}`;
  const result = await esbuildTransform(fullSource, {
    loader: 'jsx',
    format: 'iife',
    target: 'es2020',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
  });
  return result.code;
}

function buildReactHtmlShell(
  name: string,
  description: string,
  headExtras: string,
  pages: string[]
): string {
  const safeName = name.replace(/</g, '&lt;');
  const safeDesc = description.replace(/"/g, '&quot;');
  const pagesComment = pages.length
    ? `  <!-- web2js-pages: ${pages.map((p) => p.replace(/[<>]/g, '')).join(', ')} -->\n`
    : '';
  const hasTw = headExtras.includes('cdn.tailwindcss.com');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeName}</title>
  <meta name="description" content="${safeDesc}" />
${pagesComment}${hasTw ? '' : '  <script src="https://cdn.tailwindcss.com"></script>\n'}${headExtras}
  <link rel="stylesheet" href="./styles.css" />
  <script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
  <script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
</head>
<body data-react-app="true" class="antialiased overflow-x-hidden">
  <div id="root"></div>
  <script src="./app.js" defer></script>
</body>
</html>`;
}

const STUDIO_IMAGES = [
  '/src/assets/images/hero_neon_studio_1798390584123.jpg',
  '/src/assets/images/template_saas_preview_1798390585065.jpg',
  '/src/assets/images/template_ecommerce_preview_1798390585366.jpg',
  '/src/assets/images/template_portfolio_preview_1798390585580.jpg',
];

function getVerifiedDomainPhotos(prompt: string): string[] {
  const lower = prompt.toLowerCase();
  if (/(bakery|bread|pastry|croissant|cake|patisserie|sourdough|bakehouse)/.test(lower)) {
    return [
      'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1517433670267-08bbd4be890f?auto=format&fit=crop&w=800&q=80',
    ];
  }
  if (/(coffee|cafe|espresso|roast|tea|latte|matcha|barista)/.test(lower)) {
    return [
      'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&w=800&q=80',
    ];
  }
  if (/(restaurant|bistro|food|dining|kitchen|pizza|sushi|burger|catering)/.test(lower)) {
    return [
      'https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1517433670267-08bbd4be890f?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1555507036-ab1f4038808a?auto=format&fit=crop&w=800&q=80',
    ];
  }
  if (/(gym|fitness|workout|yoga|health|trainer|pilates|wellness|sport)/.test(lower)) {
    return [
      'https://images.unsplash.com/photo-1534438327276-14e5300c3a48?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=80',
    ];
  }
  if (/(shop|store|fashion|clothing|apparel|boutique|ecommerce|retail|jewelry)/.test(lower)) {
    return [
      'https://images.unsplash.com/photo-1441986300917-64674bd600d8?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=80',
    ];
  }
  if (/(saas|software|analytics|dashboard|startup|tech|app|cloud|api)/.test(lower)) {
    return [
      'https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=1200&q=80',
      'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=80',
    ];
  }
  return [
    'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1200&q=80',
    'https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=800&q=80',
  ];
}

function promptRequestsBlue(prompt: string): boolean {
  return /\b(blue|cyan|sky|ocean|aqua|turquoise|teal|marine|sea|ice|water|pool|navy)\b/i.test(prompt);
}

function countVisibleWords(fragment: string): number {
  const cleaned = fragment
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:[a-z]+|#\d+);/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(' ').filter((w) => /[a-z0-9]/i.test(w)).length;
}

function hasEllipsisPlaceholder(html: string): boolean {
  if (/<!--\s*(?:more|add|todo|placeholder|rest|content|items|repeat|omitted|insert|\.\.\.)/i.test(html)) {
    return true;
  }
  if (/>\s*(?:\.\.\.|…|&hellip;)\s*</i.test(html)) {
    return true;
  }
  if (/(?:^|\n)\s*(?:\.\.\.|…|&hellip;)\s*(?:$|\n)/m.test(html)) {
    return true;
  }
  return false;
}

interface ParsedDataPage {
  slug: string;
  tag: string;
  openStart: number;
  openEnd: number;
  closeStart: number;
  closeEnd: number;
  innerHtml: string;
  words: number;
  hasStub: boolean;
}

function findDataPages(html: string): ParsedDataPage[] {
  const pages: ParsedDataPage[] = [];
  const openRe = /<(div|section|article|main)\b[^>]*\bdata-page=["']([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = openRe.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const slug = match[2].trim();
    const openStart = match.index;
    const openEnd = match.index + match[0].length;
    const tagScan = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, 'gi');
    tagScan.lastIndex = openEnd;
    let depth = 1;
    let closeStart = -1;
    let closeEnd = -1;
    let t: RegExpExecArray | null;
    while ((t = tagScan.exec(html)) !== null) {
      if (t[1] === '/') {
        depth -= 1;
        if (depth === 0) {
          closeStart = t.index;
          closeEnd = t.index + t[0].length;
          break;
        }
      } else if (!/\/>\s*$/.test(t[0])) {
        depth += 1;
      }
    }
    if (closeStart !== -1 && closeEnd !== -1) {
      const innerHtml = html.slice(openEnd, closeStart);
      pages.push({
        slug,
        tag,
        openStart,
        openEnd,
        closeStart,
        closeEnd,
        innerHtml,
        words: countVisibleWords(innerHtml),
        hasStub: hasEllipsisPlaceholder(innerHtml),
      });
    }
  }
  return pages;
}

function replaceDataPageInners(html: string, replacements: Map<string, string>): string {
  const pages = findDataPages(html);
  if (!pages.length || !replacements.size) return html;
  const sorted = [...pages].sort((a, b) => b.openEnd - a.openEnd);
  let out = html;
  for (const p of sorted) {
    const nextInner = replacements.get(p.slug);
    if (!nextInner) continue;
    out = out.slice(0, p.openEnd) + '\n' + nextInner.trim() + '\n' + out.slice(p.closeStart);
  }
  return out;
}

function stripEmptyEllipsisArtifacts(html: string): string {
  return html
    .replace(/<(p|div|span|li|section)\b[^>]*>\s*(?:\.\.\.|…|&hellip;)\s*<\/\1>/gi, '')
    .replace(/<!--\s*(?:more|add more|todo|placeholder|content goes here|\.\.\.)[^>]*-->/gi, '');
}

function labelFromAnchor(url: string): string {
  const cleaned = url.replace(/^#/, '').replace(/^\//, '').replace(/[-_]+/g, ' ').trim();
  if (!cleaned) return 'Link';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function unwrapModelPayload(raw: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(raw.blocks) && raw.blocks.length > 0) return raw;
  if (raw.site && typeof raw.site === 'object') return unwrapModelPayload(raw.site as Record<string, unknown>);
  if (raw.website && typeof raw.website === 'object') return unwrapModelPayload(raw.website as Record<string, unknown>);
  if (Array.isArray(raw.sections) && raw.sections.length > 0) {
    return { ...raw, blocks: raw.sections };
  }
  return raw;
}

function sanitizeGeneratedSite(
  inputRaw: Record<string, unknown>,
  fallbackAccent?: string,
  fallbackDark?: boolean,
  overrideName?: string
) {
  const raw = unwrapModelPayload(inputRaw);
  const accentCandidate = String(raw.themeAccent ?? fallbackAccent ?? 'cyan');
  const themeAccent = (ACCENT_IDS as readonly string[]).includes(accentCandidate)
    ? accentCandidate
    : 'cyan';

  const darkTheme =
    typeof fallbackDark === 'boolean'
      ? fallbackDark
      : typeof raw.darkTheme === 'boolean'
      ? raw.darkTheme
      : false;

  const rawBlocks = Array.isArray(raw.blocks) ? raw.blocks.slice(0, 12) : [];
  const blocks: SiteBlock[] = rawBlocks
    .map((entry, idx) => {
      if (!entry || typeof entry !== 'object') return null;
      const b = entry as Record<string, unknown>;
      const typeCandidate = String(b.type ?? 'features').toLowerCase();
      const type = (BLOCK_TYPES as readonly string[]).includes(typeCandidate)
        ? (typeCandidate as SiteBlock['type'])
        : 'features';

      const itemsRaw = Array.isArray(b.items) ? b.items.slice(0, 6) : [];
      const items = itemsRaw
        .map((it, itemIdx) => {
          if (typeof it === 'string' && it.trim()) {
            const label = it.trim().slice(0, 80);
            return {
              id: makeSafeId(`item${idx}`),
              title: label,
              description: '',
              linkUrl: `#${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            };
          }
          if (!it || typeof it !== 'object') return null;
          const item = it as Record<string, unknown>;
          const linkUrl = item.linkUrl
            ? String(item.linkUrl).slice(0, 200)
            : item.href
            ? String(item.href).slice(0, 200)
            : item.url
            ? String(item.url).slice(0, 200)
            : '#contact';
          const rawTitle = String(item.title ?? item.label ?? item.text ?? item.name ?? '').trim();
          const title = (rawTitle || (type === 'navbar' ? labelFromAnchor(linkUrl) : '')).slice(0, 120);
          return {
            id: makeSafeId(`item${idx}`),
            title,
            description: String(item.description ?? item.body ?? item.quote ?? '').slice(0, 320),
            meta: item.meta ? String(item.meta).slice(0, 80) : undefined,
            price: item.price ? String(item.price).slice(0, 32) : undefined,
            linkUrl,
            imageUrl:
              type === 'gallery' ? STUDIO_IMAGES[(itemIdx + 1) % STUDIO_IMAGES.length] : undefined,
            features: Array.isArray(item.features)
              ? item.features.slice(0, 6).map((f) => String(f).slice(0, 120))
              : undefined,
          };
        })
        .filter((v): v is NonNullable<typeof v> => Boolean(v));

      return {
        id: makeSafeId(`${type}${idx}`),
        type,
        label: String(b.label ?? type).slice(0, 60),
        heading: String(b.heading ?? '').slice(0, 140),
        subheading: String(b.subheading ?? '').slice(0, 420),
        ctaLabel: b.ctaLabel ? String(b.ctaLabel).slice(0, 48) : undefined,
        ctaUrl: b.ctaUrl ? String(b.ctaUrl).slice(0, 200) : '#contact',
        secondaryCtaLabel: b.secondaryCtaLabel
          ? String(b.secondaryCtaLabel).slice(0, 48)
          : undefined,
        secondaryCtaUrl: b.secondaryCtaUrl
          ? String(b.secondaryCtaUrl).slice(0, 200)
          : '#features',
        align: b.align === 'center' ? 'center' : 'left',
        imageUrl: type === 'hero' ? STUDIO_IMAGES[0] : undefined,
        items,
      } as SiteBlock;
    })
    .filter((v): v is SiteBlock => Boolean(v));

  const reply =
    typeof raw.reply === 'string' && raw.reply.trim()
      ? raw.reply.trim().slice(0, 600)
      : '';
  const highlights = Array.isArray(raw.highlights)
    ? raw.highlights
        .map((h) => String(h).trim().slice(0, 160))
        .filter(Boolean)
        .slice(0, 5)
    : [];

  return {
    name: String(overrideName || raw.name || 'My Website').slice(0, FIELD_LIMITS.siteNameMax),
    description: String(
      raw.description || 'Built with web2js.'
    ).slice(0, FIELD_LIMITS.descriptionMax),
    themeAccent,
    darkTheme,
    modelPreset: HARDCODED_MODEL_ID,
    blocks,
    reply,
    highlights,
  };
}

function stripFences(str: string): string {
  return str
    .trim()
    .replace(/^```(?:html|css|js|javascript|json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function normalizeGeneratedHtml(rawHtml: string, name: string, description: string): string {
  let html = stripFences(rawHtml);
  if (!html) return '';
  const hasDoc = /<!doctype\s+html>/i.test(html) || /<html[\s>]/i.test(html);
  const usesTailwindClasses = /class=["'][^"']*\b(?:md:|lg:|sm:|grid-cols-|space-y-|inset-0|backdrop-blur|object-cover|max-w-\w+)\b/i.test(
    html
  );
  const tailwindTag = usesTailwindClasses ? '  <script src="https://cdn.tailwindcss.com"></script>\n' : '';
  if (!hasDoc) {
    html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name.replace(/</g, '&lt;')}</title>
  <meta name="description" content="${description.replace(/"/g, '&quot;')}" />
${tailwindTag}  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
${html}
  <script src="./app.js" defer></script>
</body>
</html>`;
  } else {
    if (usesTailwindClasses && !html.includes('cdn.tailwindcss.com') && html.includes('</head>')) {
      html = html.replace('</head>', `${tailwindTag}</head>`);
    }
    if (!html.includes('href="./styles.css"') && !html.includes("href='./styles.css'")) {
      if (html.includes('</head>')) {
        html = html.replace('</head>', '  <link rel="stylesheet" href="./styles.css" />\n</head>');
      }
    }
    if (!html.includes('src="./app.js"') && !html.includes("src='./app.js'")) {
      if (html.includes('</body>')) {
        html = html.replace('</body>', '  <script src="./app.js" defer></script>\n</body>');
      }
    }
  }
  return html.slice(0, 140000);
}

function parseJsonSafe(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as Record<string, unknown>;
}

function classifyPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    /^(\d{1,3}\.){3}\d{1,3}$/.test(lower) ||
    lower.includes(':')
  ) {
    return true;
  }
  return false;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    brand: 'web2js',
    hostDomain: BASE_HOST_DOMAIN,
    modelPreset: HARDCODED_MODEL_ID,
    modelLabel: HARDCODED_MODEL_LABEL,
    geminiConfigured: Boolean(ai),
    planModel: GEMINI_PLAN_MODEL,
    buildModel: GEMINI_BUILD_MODEL,
    aiReady: Boolean(ai),
  });
});

interface GenerationJob {
  id: string;
  siteId?: string;
  siteSlug?: string;
  status: 'running' | 'complete' | 'error';
  progress: Array<{ stage: string; detail: string }>;
  result?: {
    site: {
      name: string;
      description: string;
      themeAccent: string;
      darkTheme: boolean;
      modelPreset: typeof HARDCODED_MODEL_ID;
      blocks: SiteBlock[];
      htmlCode: string;
      cssCode: string;
      jsCode: string;
    };
    reply: string;
    highlights: string[];
    provider: 'gemini';
    modelPreset: typeof HARDCODED_MODEL_ID;
  };
  error?: string;
  detail?: string;
  createdAt: number;
  updatedAt: number;
}

const generationJobs = new Map<string, GenerationJob>();

function loadPersistedJobs() {
  try {
    if (!fs.existsSync(JOBS_FILE)) return;
    const raw = fs.readFileSync(JOBS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const job = item as GenerationJob;
      if (!job.id || typeof job.createdAt !== 'number' || job.createdAt < cutoff) continue;
      if (job.status === 'running') {
        job.status = 'error';
        job.error = 'The server restarted while this build was running. Tap Retry to finish generating it.';
        job.detail = 'Interrupted by server restart';
        job.updatedAt = Date.now();
      }
      generationJobs.set(job.id, job);
    }
  } catch (err) {
    console.warn('[web2js] Failed to load persisted jobs:', err);
  }
}

let jobsPersistTimer: NodeJS.Timeout | null = null;
function scheduleJobsPersist(immediate = false) {
  const flush = () => {
    jobsPersistTimer = null;
    pruneGenerationJobs(false);
    const list = [...generationJobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_PERSISTED_JOBS);
    writeJsonAtomic(JOBS_FILE, list);
  };
  if (immediate) {
    if (jobsPersistTimer) clearTimeout(jobsPersistTimer);
    flush();
    return;
  }
  if (!jobsPersistTimer) {
    jobsPersistTimer = setTimeout(flush, 350);
  }
}

function pruneGenerationJobs(persist = false) {
  const cutoff = Date.now() - JOB_TTL_MS;
  let removed = false;
  for (const [id, job] of generationJobs.entries()) {
    if (job.createdAt < cutoff) {
      generationJobs.delete(id);
      removed = true;
    }
  }
  while (generationJobs.size > MAX_PERSISTED_JOBS) {
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [id, job] of generationJobs.entries()) {
      if (job.createdAt < oldestTs) {
        oldestTs = job.createdAt;
        oldestKey = id;
      }
    }
    if (!oldestKey) break;
    generationJobs.delete(oldestKey);
    removed = true;
  }
  if (persist && removed) scheduleJobsPersist(false);
}

loadPersistedJobs();

async function runFreeformBuild(
  data: z.infer<typeof GenerateRequestSchema>,
  onProgress: (stage: string, detail: string) => void
) {
  if (!ai) {
    throw new Error('Generation is not configured yet. Please check Settings > Secrets.');
  }

  const {
    prompt,
    preferredAccent,
    darkTheme,
    siteName,
    siteSlug,
    existingCode,
    existingSite,
    connectors,
    mcpConnectors,
  } = data;

  const isStyleOrContentEdit =
    /\b(?:accent|color|colour|theme|palette|font|button|header|nav|navbar|menu|footer|image|img|photo|picture|hero|banner|section|page|text|copy|title|logo|icon|spacing|layout|padding|margin|border|radius|background|bg|dark\s*mode|light\s*mode|monochrome)\b/i.test(
      prompt
    ) &&
    !/\b(?:completely\s+different|brand[\s-]new\s+website|different\s+website|start\s+over|from\s+scratch|new\s+website|build\s+a\s+new|create\s+a\s+new|generate\s+a\s+new)\b/i.test(
      prompt
    );

  const isPivotRequest =
    !isStyleOrContentEdit &&
    (/\b(?:switch|turn|convert|transform|rebuild|redesign|start\s+over)\b.{0,40}\b(?:to|into|as|for)\s+(?:a|an)\b/i.test(
      prompt
    ) ||
      /\b(?:new website|different website|completely different|build a new|generate a new|create a new|start over|from scratch)\b/i.test(
        prompt
      ));

  const hasExistingCode = Boolean(existingCode?.htmlCode?.trim()) && !isPivotRequest;
  const hasExistingBlocks = Boolean(existingSite?.blocks?.length) && !isPivotRequest && !hasExistingCode;

  const isInteractiveAppPrompt =
    /\b(game|play|app|hub|platform|portal|simulator|editor|calculator|dashboard|tracker|builder|3d|canvas|emulator|flash|swf|arcade|studio|tool)\b/i.test(
      prompt
    );

  const wantsSinglePage =
    /\b(single[\s-]page|one[\s-]page|one\s+page|landing\s+page|linktree|link[\s-]in[\s-]bio|coming\s+soon)\b/i.test(
      prompt
    );

  const existingContext = hasExistingCode
    ? `\nCurrent website ("${existingCode!.name}") — edit this code directly to apply the user's request cleanly while keeping everything else working:\n` +
      `--- index.html ---\n${existingCode!.htmlCode.slice(0, 45000)}\n` +
      `--- styles.css ---\n${existingCode!.cssCode.slice(0, 30000)}\n` +
      `--- app.js ---\n${existingCode!.jsCode.slice(0, 45000)}\n`
    : '';

  const userPrompt = [
    isPivotRequest
      ? `Create a completely brand-new website from scratch for: ${prompt}`
      : hasExistingCode
      ? `Update the existing website to fulfill this request: ${prompt}`
      : `Design and build a complete, original website for: ${prompt}`,
    !hasExistingCode && !wantsSinglePage && !isInteractiveAppPrompt
      ? 'Make this a genuine multi-page website (4 to 5 separate pages inside <main> using data-page="slug", with only the home page visible initially and hidden on the other pages). Choose the page names and content freely to best fit the subject, and make every navigation link open its own full dedicated page view.'
      : '',
    siteName && !isPivotRequest ? `Project name: ${siteName}` : '',
    siteSlug ? `Backend site slug: ${siteSlug}` : '',
    (() => {
      const attList = Array.isArray(data.attachments) ? data.attachments : [];
      if (!attList.length) return '';
      const imageLines: string[] = [];
      const fileBlocks: string[] = [];
      let imgIdx = 0;
      for (const att of attList) {
        if (att.kind === 'image' && typeof att.dataUrl === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(att.dataUrl)) {
          imageLines.push(`- ${att.name}: use src="{{UPLOAD:${imgIdx}}}" to embed this uploaded image directly in the site.`);
          imgIdx += 1;
        } else if (att.kind === 'file') {
          const snippet = (att.textContent || '').trim().slice(0, 6000);
          fileBlocks.push(
            snippet
              ? `--- Attached file: ${att.name} ---\n${snippet}`
              : `- Attached file: ${att.name} (${att.mimeType})`
          );
        }
      }
      const sections: string[] = [];
      if (imageLines.length > 0) {
        sections.push(
          `\nUSER-UPLOADED IMAGES (place each one prominently where it best fits — logo, hero, product card, or gallery — using the exact placeholder token):\n${imageLines.join('\n')}`
        );
      }
      if (fileBlocks.length > 0) {
        sections.push(`\nUSER-ATTACHED FILES (use this content/data inside the website):\n${fileBlocks.join('\n\n')}`);
      }
      return sections.join('\n');
    })(),
    existingContext,
    (() => {
      const wantsCalendar =
        /google\s*calendar|calendar\s*form|booking\s*form/i.test(prompt) ||
        Boolean(connectors?.some((c) => c.id === 'google-calendar' || c.provider === 'google-calendar'));
      const wantsGmail =
        /\bgmail\b|welcome\s*email|send\s*email/i.test(prompt) ||
        Boolean(connectors?.some((c) => c.id === 'gmail' || c.provider === 'gmail'));
      const wantsSheets =
        /google\s*sheets?|spreadsheet|log\s*leads?\s*to\s*sheet/i.test(prompt) ||
        Boolean(connectors?.some((c) => c.id === 'google-sheets' || c.provider === 'google-sheets'));
      const wantsDrive =
        /google\s*drive|drive\s*files?|save\s*to\s*drive/i.test(prompt) ||
        Boolean(connectors?.some((c) => c.id === 'google-drive' || c.provider === 'google-drive'));
      const wantsDocs =
        /google\s*docs?|create\s*a?\s*doc|append\s*to\s*doc/i.test(prompt) ||
        Boolean(connectors?.some((c) => c.id === 'google-docs' || c.provider === 'google-docs'));
      const wantsSlides =
        /google\s*slides?|presentation|pitch\s*deck/i.test(prompt) ||
        Boolean(connectors?.some((c) => c.id === 'google-slides' || c.provider === 'google-slides'));
      const parts: string[] = [];
      if (connectors && connectors.length > 0) {
        parts.push(
          `\nConnected website integrations selected by the user (build real UI forms/controls and clean integration hooks for these without hardcoding secrets):\n` +
            connectors
              .map(
                (c) =>
                  `- ${c.name}: ${c.actionHint || c.description || 'Connected for this website'}`
              )
              .join('\n')
        );
      }
      if (wantsCalendar) {
        parts.push(
          `\nGOOGLE CALENDAR LIVE BRIDGE (implement this exact client-side protocol so booking/calendar forms work live inside web2js Studio):\n` +
            `- When a user submits a booking/calendar form, send:\n` +
            `  window.parent.postMessage({ type: 'WEB2JS_CALENDAR_CREATE_EVENT', requestId, payload: { summary, description, startDateTime, endDateTime, attendeeEmail } }, '*');\n` +
            `  (startDateTime and endDateTime must be valid ISO 8601 strings built from the form's date & time inputs).\n` +
            `- To display upcoming slots/events, send:\n` +
            `  window.parent.postMessage({ type: 'WEB2JS_CALENDAR_LIST_EVENTS', requestId }, '*');\n` +
            `- Listen for window.addEventListener('message', (e) => { ... }) handling:\n` +
            `  * 'WEB2JS_CALENDAR_EVENT_CREATED' -> show a crisp success banner inside the form and reset fields.\n` +
            `  * 'WEB2JS_CALENDAR_EVENTS_RESULT' -> render e.data.events (array with summary, start, end).\n` +
            `  * 'WEB2JS_CALENDAR_NOT_CONNECTED' -> show an inline notice inside the form saying "Sign in with Google Calendar in Connectors to sync events live."\n` +
            `  * 'WEB2JS_CALENDAR_CANCELLED' -> show subtle "Cancelled — event was not added." message.\n` +
            `  * 'WEB2JS_CALENDAR_ERROR' -> display e.data.error inline.\n` +
            `- Never use alert(), confirm(), or prompt(). Use inline status messages or toasts.`
        );
      }
      if (wantsGmail) {
        parts.push(
          `\nGMAIL LIVE BRIDGE (use this protocol for contact/signup email sending inside web2js Studio):\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_GMAIL_SEND', requestId, payload: { to, subject, body, replyTo } }, '*');\n` +
            `- Handle responses: 'WEB2JS_GMAIL_SENT' (show inline sent confirmation & reset form), 'WEB2JS_GMAIL_NOT_CONNECTED' (prompt user to connect Gmail in Connectors), 'WEB2JS_GMAIL_CANCELLED', 'WEB2JS_GMAIL_ERROR'.`
        );
      }
      if (wantsSheets) {
        parts.push(
          `\nGOOGLE SHEETS LIVE BRIDGE (use this protocol to log leads/entries into Google Sheets inside web2js Studio):\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_SHEETS_APPEND_ROW', requestId, payload: { spreadsheetName, headers: [...], values: [...] } }, '*');\n` +
            `- Optional: window.parent.postMessage({ type: 'WEB2JS_SHEETS_LIST', requestId }, '*');\n` +
            `- Handle responses: 'WEB2JS_SHEETS_ROW_ADDED', 'WEB2JS_SHEETS_LIST_RESULT' (e.data.spreadsheets), 'WEB2JS_SHEETS_NOT_CONNECTED', 'WEB2JS_SHEETS_CANCELLED', 'WEB2JS_SHEETS_ERROR'.`
        );
      }
      if (wantsDrive) {
        parts.push(
          `\nGOOGLE DRIVE LIVE BRIDGE (use this protocol for listing or saving files with web2js inside Studio):\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_DRIVE_LIST_FILES', requestId }, '*');\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_DRIVE_CREATE_FILE', requestId, payload: { name, content, mimeType: 'text/plain' } }, '*');\n` +
            `- Handle responses: 'WEB2JS_DRIVE_FILES_RESULT' (e.data.files with id, name, mimeType, webViewLink), 'WEB2JS_DRIVE_FILE_CREATED', 'WEB2JS_DRIVE_NOT_CONNECTED', 'WEB2JS_DRIVE_CANCELLED', 'WEB2JS_DRIVE_ERROR'.`
        );
      }
      if (wantsDocs) {
        parts.push(
          `\nGOOGLE DOCS LIVE BRIDGE (use this protocol to list, create, or append Google Docs inside Studio):\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_DOCS_LIST', requestId }, '*');\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_DOCS_CREATE', requestId, payload: { title, initialText } }, '*');\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_DOCS_APPEND', requestId, payload: { documentId, documentTitle, text } }, '*');\n` +
            `- Handle responses: 'WEB2JS_DOCS_LIST_RESULT' (e.data.docs), 'WEB2JS_DOCS_CREATED', 'WEB2JS_DOCS_APPENDED', 'WEB2JS_DOCS_NOT_CONNECTED', 'WEB2JS_DOCS_CANCELLED', 'WEB2JS_DOCS_ERROR'.`
        );
      }
      if (wantsSlides) {
        parts.push(
          `\nGOOGLE SLIDES LIVE BRIDGE (use this protocol to list presentations, create decks, or add slides inside Studio):\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_SLIDES_LIST', requestId }, '*');\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_SLIDES_CREATE', requestId, payload: { title } }, '*');\n` +
            `- window.parent.postMessage({ type: 'WEB2JS_SLIDES_ADD_SLIDE', requestId, payload: { presentationId, presentationTitle, slideTitle, slideBody } }, '*');\n` +
            `- Handle responses: 'WEB2JS_SLIDES_LIST_RESULT' (e.data.presentations), 'WEB2JS_SLIDES_CREATED', 'WEB2JS_SLIDES_SLIDE_ADDED', 'WEB2JS_SLIDES_NOT_CONNECTED', 'WEB2JS_SLIDES_CANCELLED', 'WEB2JS_SLIDES_ERROR'.`
        );
      }
      if (mcpConnectors && mcpConnectors.length > 0) {
        parts.push(
          `\nAdditional active integrations:\n` +
            mcpConnectors.map((c) => `- ${c.name} (${c.serverUrl})`).join('\n')
        );
      }
      return parts.join('\n');
    })(),
  ]
    .filter(Boolean)
    .join('\n');

  onProgress(
    isPivotRequest
      ? 'Starting fresh with your new idea'
      : hasExistingCode || hasExistingBlocks
      ? 'Reviewing your current project'
      : 'Planning your project',
    isPivotRequest
      ? "On it! I'm starting fresh and designing something tailored to your request."
      : hasExistingCode || hasExistingBlocks
      ? 'Checking your current HTML, CSS, and JavaScript so I can apply your edits cleanly.'
      : "Got it! I'm planning the layout, styling, and interactive features."
  );

  const withTimeout = async <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`)),
            ms
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const FREEFORM_SYSTEM_INSTRUCTION = `You are a world-class web designer and frontend engineer creating bespoke websites and web apps directly from the user's description.

You have full creative freedom: choose the layout, sections, pages, visual style, color palette, Google Font pairing, typography scale, spacing, animations, and interactive features that genuinely fit the user's request. Do NOT use cookie-cutter templates or repeat generic layouts.

Output EXACTLY these four plain-text sections (no extra commentary, no markdown fences wrapping the whole output):

===META===
{"name":"Brand or Project Name","description":"Concise SEO description","reply":"Friendly 1-2 sentence summary of what you built or changed (never mention AI model names).","highlights":["Highlight 1","Highlight 2","Highlight 3"],"themeAccent":"amber","darkTheme":false}
===HTML===
Complete valid HTML5 document linking Tailwind CSS CDN (<script src="https://cdn.tailwindcss.com"></script> with your custom tailwind.config if desired), Google Fonts, ./styles.css, and ./app.js.
===CSS===
Custom styles, CSS variables, typography refinements, and smooth transitions.
===JS===
Complete, clean vanilla JavaScript for all interactivity (navigation/views, mobile menu toggle, filters, cart, forms, modals, animations, or app/game logic).

Quality guidelines:
- Design freely for the prompt — invent your own visual identity, palette, fonts, layout, sections, and pages. Never force cookie-cutter templates.
- MULTI-PAGE BY DEFAULT: Unless the user asks for a single-page site, landing page, calculator, or game, build 4 to 5 genuinely separate, complete pages tailored to the subject inside <main>. Wrap each page in <div data-page="slug"> (e.g. home, menu/shop/services, about, contact, etc. chosen freely to fit the prompt). Keep the home page visible and put the hidden attribute on all other [data-page] containers. Keep one shared sticky <header> (desktop links + working mobile menu drawer) and one shared <footer> outside <main>. Wire EVERY nav link, mobile menu link, CTA button, and footer link to href="#slug" and data-page-link="slug" matching an actual data-page="slug" view so clicking each link switches to its own dedicated page with full original content (never a single long scrolling landing page, never broken external .html links, never empty/blank views).
- Include clean showPage(slug) routing in app.js that shows only the active [data-page], hides all others, updates aria-current="page" on active links, closes the mobile menu, and scrolls to top.
- Design mobile-first (375px up to 1440px) with generous spacing, modern rounded buttons/cards/inputs, and crisp visual hierarchy.
- Keep strong readable contrast everywhere — never put light text on a light background or dark text on a dark background, and give header/navigation items comfortable padding and rounded hover/active states.
- Use real photography via plain placeholder tokens like src="{{PHOTO:Exact_Wikipedia_Article_Title}}" with concrete physical nouns matching the subject (never invent raw upload.wikimedia.org or unsplash URLs, never leave src="").
- BUILT-IN PERSISTENT BACKEND (window.web2jsDB): Every web2js site has a built-in persistent backend pre-injected as window.web2jsDB (works inside Studio preview AND live hosted sites, with automatic localStorage fallback). For any app with saved data — collections, pulled trading cards, booster packs, inventory, leaderboards, bookings, orders, carts, todos, posts, or contact forms — IMMEDIATELY seed rich starter data locally in app.js so the UI is populated on first paint, and sync loads/mutations asynchronously using:
  * await window.web2jsDB.list('collection_name') -> returns array of stored records
  * await window.web2jsDB.create('collection_name', { ...fields }) -> saves record & returns created item
  * await window.web2jsDB.remove('collection_name', id) -> deletes record
  * await window.web2jsDB.submitForm('form_name', { ...fields }) -> saves form submission
  Always merge/render local seed items immediately and gracefully fall back to in-memory/localStorage if the call rejects.
- TRADING CARDS, BOOSTER PACKS & COLLECTIBLE ART: When building trading card, booster pack, gacha, deck, or collectible apps (such as PokéPulse or card-opening simulators), NEVER leave cards or packs blank and NEVER rely solely on unauthenticated/CORS-blocked third-party APIs (like api.pokemontcg.io) or missing Wikipedia photos to render them. Build rich, crisp, self-contained visual card and booster-pack artwork directly with layered CSS gradients, holographic foil shimmer, crisp inline SVG creature/emblem illustrations, rarity badges (Common, Rare, Holo, Ultra Rare, Secret), HP/power stats, set numbers, and tear-open pack animations so every pack and pulled card renders instantaneously on first load. If you optionally reference an external image URL, always render the crafted SVG/CSS card art immediately and swap in the image only on successful load with a silent fallback on error.
- Write complete, authentic copy and real working code — zero "..." placeholders, zero TODO comments, zero alert()/confirm()/prompt()/window.open(). Use inline feedback banners or custom modals instead.
- When editing an existing website, apply the requested changes cleanly while keeping all other working pages, navigation links, and features intact.
- Never mention internal AI model names anywhere in your reply or generated code.`;

  interface FreeformBundle {
    meta: Record<string, unknown>;
    html: string;
    css: string;
    js: string;
  }

  const stripStraySectionMarkers = (text: string): string =>
    text.replace(/===(?:META|HTML|CSS|JS|END)===[\s\S]*$/i, '').trim();

  const parseFreeformBundle = (rawText: string): FreeformBundle | null => {
    const cleaned = rawText.trim();
    const stopLookahead = '(?====(?:META|HTML|CSS|JS|END)===|$)';
    const metaMatch = cleaned.match(new RegExp(`===META===\\s*([\\s\\S]*?)${stopLookahead}`, 'i'));
    const htmlMatch = cleaned.match(new RegExp(`===HTML===\\s*([\\s\\S]*?)${stopLookahead}`, 'i'));
    const cssMatch = cleaned.match(new RegExp(`===CSS===\\s*([\\s\\S]*?)${stopLookahead}`, 'i'));
    const jsMatch = cleaned.match(new RegExp(`===JS===\\s*([\\s\\S]*?)${stopLookahead}`, 'i'));

    if (htmlMatch) {
      let meta: Record<string, unknown> = {};
      if (metaMatch?.[1]) {
        try {
          meta = parseJsonSafe(metaMatch[1]);
        } catch {
          const s = metaMatch[1].indexOf('{');
          const e = metaMatch[1].lastIndexOf('}');
          if (s >= 0 && e > s) {
            try {
              meta = JSON.parse(metaMatch[1].slice(s, e + 1)) as Record<string, unknown>;
            } catch {
              meta = {};
            }
          }
        }
      }
      return {
        meta,
        html: stripStraySectionMarkers(stripFences(htmlMatch[1])),
        css: stripStraySectionMarkers(stripFences(cssMatch?.[1] || '')),
        js: stripStraySectionMarkers(stripFences(jsMatch?.[1] || '')),
      };
    }

    try {
      const parsedObj = unwrapModelPayload(parseJsonSafe(cleaned));
      const html = String(parsedObj.htmlCode ?? parsedObj.html ?? '').trim();
      if (html.length > 40) {
        return {
          meta: parsedObj,
          html: stripFences(html),
          css: stripFences(String(parsedObj.cssCode ?? parsedObj.css ?? '')),
          js: stripFences(String(parsedObj.jsCode ?? parsedObj.js ?? '')),
        };
      }
    } catch {
      // Not valid JSON
    }

    if (/<!doctype\s+html>|<html[\s>]/i.test(cleaned)) {
      return { meta: {}, html: stripFences(cleaned), css: '', js: '' };
    }

    return null;
  };

  const callFreeformGemini = async (promptText: string): Promise<string> => {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: GEMINI_BUILD_MODEL,
        input: promptText,
        system_instruction: FREEFORM_SYSTEM_INSTRUCTION,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      90000,
      'Builder'
    );
    const out = interaction.output_text?.trim() || '';
    if (!out) {
      throw new Error("I didn't get a response back — try sending that prompt again.");
    }
    return out;
  };

  onProgress(
    hasExistingCode ? 'Updating your website' : 'Generating your website',
    hasExistingCode
      ? 'Applying your changes directly to your HTML, CSS, and JavaScript.'
      : 'Designing your layout, styling, content, and interactive features from scratch.'
  );

  let rawOutput = await callFreeformGemini(userPrompt);
  let bundle = parseFreeformBundle(rawOutput);

  if (!bundle || bundle.html.trim().length < 120) {
    onProgress('Completing your website', 'Finishing the full HTML, CSS, and JavaScript output.');
    rawOutput = await callFreeformGemini(
      `${userPrompt}\n\nIMPORTANT: Output the complete website using the exact ===META===, ===HTML===, ===CSS===, and ===JS=== sections with full real HTML5, styling, and working JavaScript.`
    );
    bundle = parseFreeformBundle(rawOutput);
  }

  if (!bundle || bundle.html.trim().length < 40) {
    throw new Error("I couldn't generate working code from that prompt — try adding a bit more detail.");
  }

  // If the user wanted a full website and Gemini returned a single-page site without data-page views,
  // expand the navigation into separate dedicated data-page views while preserving Gemini's exact design.
  const countDataPages = (html: string) =>
    new Set([...html.matchAll(/\bdata-page\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].toLowerCase())).size;

  if (!hasExistingCode && !wantsSinglePage && !isInteractiveAppPrompt && countDataPages(bundle.html) < 2) {
    onProgress(
      'Building separate pages for navigation',
      'Turning your navigation links into full dedicated page views while keeping your design.'
    );
    try {
      const expandedRaw = await callFreeformGemini(
        `Convert the website below into a genuine MULTI-PAGE website with 4 to 5 separate, fully populated pages while keeping its exact visual identity, fonts, color palette, header, footer, and design quality.

RULES:
- Keep one shared sticky <header> (desktop links + working mobile drawer) and one shared <footer> outside <main>.
- Inside <main>, create 4 to 5 separate <div data-page="slug"> containers matching every link in the header (only the home page visible, add hidden to all other [data-page] divs).
- Populate EVERY extra page with rich, original, complete content and {{PHOTO:Exact_Wikipedia_Article_Title}} images matching the subject.
- Wire every header link, mobile link, CTA button, and footer link with href="#slug" and data-page-link="slug".
- Include a clean showPage(slug) router in ===JS=== that hides inactive pages, shows the target page, highlights active nav links (aria-current="page"), closes the mobile menu, and scrolls to top.
- Return the COMPLETE ===META===, ===HTML===, ===CSS===, and ===JS=== sections.

Original prompt: ${prompt}

Current single-page draft:
===HTML===
${bundle.html.slice(0, 42000)}
===CSS===
${bundle.css.slice(0, 12000)}
===JS===
${bundle.js.slice(0, 20000)}`
      );
      const expandedBundle = parseFreeformBundle(expandedRaw);
      if (expandedBundle && countDataPages(expandedBundle.html) >= 2) {
        bundle = expandedBundle;
      }
    } catch (expandErr) {
      console.warn('[/api/generate] Multi-page expansion warning:', expandErr);
    }
  }

  onProgress(
    'Matching photography & packaging preview',
    'Resolving images and preparing your live preview and export files.'
  );

  const sanitizeMedia = (code: string) =>
    code.replace(
      /https?:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^"'\s)?#]+\.(?:jpg|jpeg|png|webp))(?:\?[^"'\s)]*)?/gi,
      (match, filePart: string) => {
        if (/utm_source=en\.wikipedia\.org/i.test(match)) return match;
        const cleanTopic = decodeURIComponent(filePart)
          .replace(/^\d+px-/, '')
          .replace(/\.(?:jpg|jpeg|png|webp)$/i, '')
          .replace(/[^A-Za-z0-9_ -]+/g, ' ')
          .trim()
          .replace(/\s+/g, '_');
        return cleanTopic.length >= 2 ? `{{PHOTO:${cleanTopic}}}` : match;
      }
    );

  const splitMarker = '\n/*__W2JS_FREEFORM_SPLIT__*/\n';
  const joinedSanitized = [
    sanitizeMedia(bundle.html),
    sanitizeMedia(bundle.css),
    sanitizeMedia(bundle.js),
  ].join(splitMarker);
  const joinedResolved = await resolveWikiPhotoTokens(joinedSanitized);
  const uploadedImages = (Array.isArray(data.attachments) ? data.attachments : []).filter(
    (att) =>
      att.kind === 'image' &&
      typeof att.dataUrl === 'string' &&
      /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(att.dataUrl)
  );
  let withUploads = joinedResolved;
  uploadedImages.forEach((att, idx) => {
    withUploads = withUploads.split(`{{UPLOAD:${idx}}}`).join(att.dataUrl!);
  });
  const [resolvedHtml = bundle.html, resolvedCss = bundle.css, resolvedJs = bundle.js] =
    withUploads.split(splitMarker);

  const meta = bundle.meta;
  const accentCandidate = String(meta.themeAccent ?? preferredAccent ?? 'amber');
  const themeAccent = (ACCENT_IDS as readonly string[]).includes(accentCandidate)
    ? accentCandidate
    : 'amber';
  const resolvedDarkTheme =
    typeof meta.darkTheme === 'boolean'
      ? meta.darkTheme
      : typeof darkTheme === 'boolean'
      ? darkTheme
      : isInteractiveAppPrompt;
  const resolvedName = String(
    (!isPivotRequest && siteName) || meta.name || 'My Website'
  ).slice(0, FIELD_LIMITS.siteNameMax);
  const resolvedDesc = String(meta.description || 'Built with web2js.').slice(
    0,
    FIELD_LIMITS.descriptionMax
  );

  const htmlCode = stripEmptyEllipsisArtifacts(
    normalizeGeneratedHtml(resolvedHtml, resolvedName, resolvedDesc)
  ).slice(0, 145000);
  const cssCode = stripFences(resolvedCss)
    .replace(/z-index\s*:\s*-1\b/gi, 'z-index: 0')
    .slice(0, 58000);
  let jsCode = stripStraySectionMarkers(stripFences(resolvedJs)).slice(0, 118000);
  if (jsCode.trim().length > 0) {
    try {
      await esbuildTransform(jsCode, { loader: 'js', target: 'es2020' });
    } catch (syntaxErr) {
      const errMsg = syntaxErr instanceof Error ? syntaxErr.message : String(syntaxErr);
      console.warn('[/api/generate] Generated JS syntax error detected, repairing:', errMsg.slice(0, 260));
      onProgress('Checking & repairing scripts', 'Fixing a JavaScript issue so all buttons and views work smoothly.');
      try {
        const repairRaw = await callFreeformGemini(
          `Fix the JavaScript syntax error below so the script parses and runs cleanly with zero errors. Preserve all features, UI interactions, starter data, and window.web2jsDB persistence. Return ONLY the corrected JavaScript code (no markdown fences, no ===META=== or ===HTML=== markers).\n\nSyntax error:\n${errMsg.slice(0, 800)}\n\nBroken JS:\n${jsCode.slice(0, 60000)}`
        );
        const repairedJs = stripStraySectionMarkers(stripFences(repairRaw)).slice(0, 118000);
        if (repairedJs.trim().length > 20) {
          await esbuildTransform(repairedJs, { loader: 'js', target: 'es2020' });
          jsCode = repairedJs;
        }
      } catch (repairErr) {
        console.warn('[/api/generate] JS auto-repair warning:', repairErr);
      }
    }
  }

  const reply =
    typeof meta.reply === 'string' && meta.reply.trim()
      ? meta.reply.trim().slice(0, 600)
      : `All set! I built "${resolvedName}" from scratch — open the preview to explore it, and let me know anything you'd like to adjust.`;
  const highlights = Array.isArray(meta.highlights)
    ? meta.highlights
        .map((h) => String(h).trim().slice(0, 160))
        .filter(Boolean)
        .slice(0, 5)
    : [];

  onProgress('All set', 'Your live preview is ready.');

  return {
    site: {
      name: resolvedName,
      description: resolvedDesc,
      themeAccent,
      darkTheme: resolvedDarkTheme,
      modelPreset: HARDCODED_MODEL_ID,
      blocks: [] as SiteBlock[],
      htmlCode,
      cssCode,
      jsCode,
    },
    reply,
    highlights,
    provider: 'gemini' as const,
    modelPreset: HARDCODED_MODEL_ID,
  };
}

// Resilient background job start (persisted to disk so disconnected clients can always resume)
app.post('/api/generate/start', (req, res) => {
  const parsed = GenerateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please enter a valid website prompt (4 to 1200 characters).',
      details: parsed.error.flatten(),
    });
    return;
  }
  pruneGenerationJobs(false);
  const now = Date.now();
  const jobId = makeSafeId('job');
  const job: GenerationJob = {
    id: jobId,
    siteId: parsed.data.siteId || undefined,
    siteSlug: parsed.data.siteSlug || undefined,
    status: 'running',
    progress: [],
    createdAt: now,
    updatedAt: now,
  };
  generationJobs.set(jobId, job);
  scheduleJobsPersist(true);

  void runFreeformBuild(parsed.data, (stage, detail) => {
    job.progress.push({ stage, detail });
    job.updatedAt = Date.now();
    scheduleJobsPersist(false);
  })
    .then((result) => {
      job.status = 'complete';
      job.result = result;
      job.updatedAt = Date.now();
      scheduleJobsPersist(true);
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Generation error';
      console.error('[/api/generate/start] Job error:', jobId, message);
      job.status = 'error';
      job.error = 'Build unsuccessful. Please try again or simplify your request.';
      job.detail = message;
      job.updatedAt = Date.now();
      scheduleJobsPersist(true);
    });

  res.status(202).json({ jobId, siteId: job.siteId || null });
});

app.get('/api/generate/status/:jobId', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const job = generationJobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: 'Build job expired or not found.' });
    return;
  }
  res.json({
    jobId: job.id,
    siteId: job.siteId || null,
    siteSlug: job.siteSlug || null,
    status: job.status,
    progress: job.progress,
    updatedAt: job.updatedAt,
    ...(job.status === 'complete' ? { result: job.result } : {}),
    ...(job.status === 'error' ? { error: job.error, detail: job.detail } : {}),
  });
});

app.get('/api/generate/latest', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const siteId = typeof req.query.siteId === 'string' ? req.query.siteId.trim().slice(0, 100) : '';
  const siteSlug = typeof req.query.siteSlug === 'string' ? req.query.siteSlug.trim().toLowerCase().slice(0, 48) : '';
  if (!siteId && !siteSlug) {
    res.status(400).json({ error: 'Provide siteId or siteSlug.' });
    return;
  }
  pruneGenerationJobs(false);
  let latest: GenerationJob | null = null;
  for (const job of generationJobs.values()) {
    const matches = (siteId && job.siteId === siteId) || (siteSlug && job.siteSlug === siteSlug);
    if (!matches) continue;
    if (!latest || job.createdAt > latest.createdAt) {
      latest = job;
    }
  }
  if (!latest) {
    res.json({ found: false });
    return;
  }
  res.json({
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
  });
});

app.post('/api/generate', async (req, res) => {
  const parsed = GenerateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please enter a valid website prompt (4 to 1200 characters).',
      details: parsed.error.flatten(),
    });
    return;
  }

  const wantsStream = Boolean(parsed.data.stream);
  const emit = (payload: Record<string, unknown>) => {
    if (wantsStream && !res.writableEnded) {
      res.write(`${JSON.stringify(payload)}\n`);
    }
  };

  let heartbeatTimer: NodeJS.Timeout | null = null;
  let clientClosed = false;
  if (wantsStream) {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.on('close', () => {
      clientClosed = true;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    });
    heartbeatTimer = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'ping' })}\n`);
      }
    }, 4000);
  }

  try {
    const result = await runFreeformBuild(parsed.data, (stage, detail) => {
      emit({ type: 'progress', stage, detail });
    });

    if (wantsStream) {
      emit({ type: 'complete', ...result });
      res.end();
    } else {
      res.json(result);
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Generation error';
    console.error('[/api/generate] Error:', message);
    const publicMsg = 'Build unsuccessful. Please try again or simplify your request.';
    if (wantsStream) {
      emit({ type: 'error', error: publicMsg, detail: message });
      res.end();
    } else {
      res.status(502).json({ error: publicMsg, detail: message });
    }
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }
});

interface DetectedDnsProvider {
  id: string;
  name: string;
  recordHint: string;
  nameservers: string[];
}

function detectDnsProvider(
  nsRecords: string[],
  cnameRecords: string[],
  aRecords: string[]
): DetectedDnsProvider {
  const nsLower = nsRecords.map((n) => n.toLowerCase().replace(/\.$/, ''));
  const cnameLower = cnameRecords.map((c) => c.toLowerCase().replace(/\.$/, ''));
  const joinedNs = nsLower.join(' ');
  const joinedCname = cnameLower.join(' ');

  const matchNs = (tokens: string[]) =>
    tokens.some((t) => joinedNs.includes(t) || joinedCname.includes(t));

  const isCloudflareIp = aRecords.some(
    (ip) =>
      ip.startsWith('104.16.') ||
      ip.startsWith('104.17.') ||
      ip.startsWith('104.18.') ||
      ip.startsWith('104.21.') ||
      ip.startsWith('172.67.') ||
      ip.startsWith('162.159.') ||
      ip.startsWith('108.162.')
  );

  if (matchNs(['cloudflare.com']) || isCloudflareIp) {
    return {
      id: 'cloudflare',
      name: 'Cloudflare',
      recordHint:
        'Open Cloudflare Dashboard → DNS → Records. Add the CNAME and TXT records below. If Proxied (orange cloud) is on, use the TXT record to finish ownership verification.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['domaincontrol.com', 'godaddy.com'])) {
    return {
      id: 'godaddy',
      name: 'GoDaddy',
      recordHint:
        'Open GoDaddy → My Products → DNS Management. Add a CNAME pointing to edge.web2js.com and the TXT verification record below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['registrar-servers.com', 'namecheaphosting.com', 'namecheap.com'])) {
    return {
      id: 'namecheap',
      name: 'Namecheap',
      recordHint:
        'Open Namecheap → Domain List → Manage → Advanced DNS. Add the CNAME and TXT records below using @ or www as Host.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (
    matchNs(['squarespacedns.com', 'squarespace.com']) ||
    aRecords.some((ip) => ip.startsWith('198.185.159.') || ip.startsWith('198.49.23.'))
  ) {
    return {
      id: 'squarespace',
      name: 'Squarespace Domains',
      recordHint:
        'Open Squarespace Domains → DNS Settings → Custom Records. Add the CNAME and TXT verification records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['googledomains.com', 'googledns.com', 'ns-cloud-'])) {
    return {
      id: 'google-cloud-dns',
      name: 'Google Cloud DNS',
      recordHint:
        'Open Google Cloud Console → Network Services → Cloud DNS. Create the CNAME and TXT record sets in your managed zone.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['awsdns-'])) {
    return {
      id: 'aws-route53',
      name: 'AWS Route 53',
      recordHint:
        'Open AWS Console → Route 53 → Hosted Zones. Add the CNAME and TXT records inside your domain zone.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['porkbun.com'])) {
    return {
      id: 'porkbun',
      name: 'Porkbun',
      recordHint:
        'Open Porkbun → Domain Management → DNS Records. Add the CNAME and TXT verification records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (
    matchNs(['shopify.com', 'myshopify.com']) ||
    aRecords.some((ip) => ip.startsWith('23.227.38.'))
  ) {
    return {
      id: 'shopify',
      name: 'Shopify',
      recordHint:
        'Open Shopify Admin → Settings → Domains → DNS Settings. Add the CNAME and TXT records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['vercel-dns.com'])) {
    return {
      id: 'vercel',
      name: 'Vercel DNS',
      recordHint:
        'Open Vercel → Domains → DNS Records. Add the CNAME and TXT records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['nsone.net', 'netlify.com'])) {
    return {
      id: 'netlify',
      name: 'Netlify DNS',
      recordHint:
        'Open Netlify → Domain Management → DNS Panel. Add the CNAME and TXT records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['dns-parking.com', 'hostinger.com'])) {
    return {
      id: 'hostinger',
      name: 'Hostinger',
      recordHint:
        'Open Hostinger hPanel → Domains → DNS / Nameservers. Add the CNAME and TXT records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['bluehost.com'])) {
    return {
      id: 'bluehost',
      name: 'Bluehost',
      recordHint:
        'Open Bluehost → Domains → DNS Zone Editor. Add the CNAME and TXT verification records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['dreamhost.com'])) {
    return {
      id: 'dreamhost',
      name: 'DreamHost',
      recordHint:
        'Open DreamHost Panel → Manage Domains → DNS. Add the CNAME and TXT verification records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }
  if (matchNs(['name.com'])) {
    return {
      id: 'name-com',
      name: 'Name.com',
      recordHint:
        'Open Name.com → My Domains → Manage DNS Records. Add the CNAME and TXT verification records below.',
      nameservers: nsLower.slice(0, 4),
    };
  }

  return {
    id: 'custom',
    name: nsLower.length > 0 ? 'Custom DNS provider' : 'Provider not detected yet',
    recordHint:
      'Open your domain registrar or DNS host (Cloudflare recommended for fastest setup) and add the CNAME and TXT records below.',
    nameservers: nsLower.slice(0, 4),
  };
}

const IPV4_PATTERN = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

function getConfiguredEdgeCname(): string {
  return (process.env['EDGE_CNAME_TARGET'] || EDGE_CNAME_TARGET).trim().toLowerCase().replace(/\.$/, '');
}

function getConfiguredEdgeARecords(): string[] {
  return (process.env['EDGE_A_RECORDS'] || '')
    .split(',')
    .map((ip) => ip.trim())
    .filter((ip) => IPV4_PATTERN.test(ip));
}

// --- Third-Party Website Connector OAuth 2.0 (Popup Flow) ---
const BASE_OAUTH_COOKIE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_OAUTH_COOKIE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

app.get('/api/oauth/providers', (_req, res) => {
  const providers = Object.values(OAUTH_PROVIDERS).map((spec) => {
    const creds = getProviderCredentials(spec);
    return {
      id: spec.id,
      name: spec.name,
      configured: creds.configured,
      envKeys: [spec.clientIdEnv, spec.clientSecretEnv],
    };
  });
  res.json({
    providers,
    callbackUrl: getRedirectUri('/auth/callback'),
  });
});

app.get('/api/auth/url', (req, res) => {
  const rawProvider = String(req.query['provider'] || 'github').toLowerCase() as OAuthProviderId;
  const spec = OAUTH_PROVIDERS[rawProvider];
  if (!spec) {
    res.status(400).json({ error: 'Unsupported OAuth provider.' });
    return;
  }

  const creds = getProviderCredentials(spec);
  if (!creds.configured) {
    res.status(400).json({
      error: `${spec.name} OAuth is not configured yet. Add ${spec.clientIdEnv} and ${spec.clientSecretEnv} in Settings > Secrets.`,
      configured: false,
      envKeys: [spec.clientIdEnv, spec.clientSecretEnv],
      callbackUrl: getRedirectUri('/auth/callback'),
    });
    return;
  }

  const { state, nonce } = createOAuthState(spec.id);
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_OAUTH_COOKIE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    state,
  });
  if (spec.scope) params.set('scope', spec.scope);
  if (spec.extraAuthorizeParams) {
    for (const [k, v] of Object.entries(spec.extraAuthorizeParams)) {
      params.set(k, v);
    }
  }

  res.json({
    url: `${spec.authorizeUrl}?${params.toString()}`,
    provider: spec.id,
  });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const cookies = parseCookieHeader(req.headers.cookie);
  const stateNonce = cookies[STATE_COOKIE_NAME];

  res.clearCookie(STATE_COOKIE_NAME, STATE_OAUTH_COOKIE);

  const matchedProvider = consumeOAuthState(state, stateNonce);
  if (error || !code || !matchedProvider) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, undefined, error || 'Invalid OAuth state'));
    return;
  }

  const spec = OAUTH_PROVIDERS[matchedProvider];
  const creds = getProviderCredentials(spec);
  if (!creds.configured) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, spec.id, `${spec.name} credentials missing`));
    return;
  }

  try {
    const tokenHeaders: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    const tokenBody = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: getRedirectUri('/auth/callback'),
    });
    if (spec.basicAuth) {
      tokenHeaders['Authorization'] = `Basic ${Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64')}`;
    } else {
      tokenBody.set('client_id', creds.clientId);
      tokenBody.set('client_secret', creds.clientSecret);
    }

    const tokenResp = await fetch(spec.tokenUrl, {
      method: 'POST',
      headers: tokenHeaders,
      body: tokenBody,
    });
    const tokenData = (await tokenResp.json()) as Record<string, unknown>;
    const accessToken =
      typeof tokenData['access_token'] === 'string' ? tokenData['access_token'] : '';
    if (!tokenResp.ok || !accessToken) {
      const errMsg = typeof tokenData['error'] === 'string' ? tokenData['error'] : 'Token exchange failed';
      throw new Error(errMsg);
    }

    const label = await fetchProviderAccountLabel(spec, accessToken, tokenData);
    const sessionId = cookies[SESSION_COOKIE_NAME] || crypto.randomBytes(32).toString('hex');
    saveProviderConnection(sessionId, {
      provider: spec.id,
      accessToken,
      label,
      connectedAt: new Date().toISOString(),
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_OAUTH_COOKIE,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true, spec.id));
  } catch (err) {
    console.error('OAuth callback error:', err);
    // Avoid 502/503/504 because the reverse proxy intercepts them with warmup.html.
    res.status(500).type('html').send(renderOAuthCallbackHtml(false, spec.id, 'Token exchange failed'));
  }
});

app.get('/api/auth/status', (req, res) => {
  const cookies = parseCookieHeader(req.headers.cookie);
  const connections = getPublicSessionConnections(cookies[SESSION_COOKIE_NAME]);
  res.json({
    connected: Object.keys(connections).length > 0,
    connections,
  });
});

app.post('/api/oauth/disconnect', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const provider = String(req.body?.provider || '').toLowerCase();
  removeProviderConnection(cookies[SESSION_COOKIE_NAME], provider);
  res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  deleteSession(cookies[SESSION_COOKIE_NAME]);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_OAUTH_COOKIE);
  res.json({ ok: true });
});

// --- Domain DNS Config & CNAME / A-Record / TXT Verification ---
app.get('/api/domains/config', (_req, res) => {
  const expectedCname = getConfiguredEdgeCname();
  const expectedARecords = getConfiguredEdgeARecords();
  res.json({
    baseHostDomain: (process.env['BASE_HOST_DOMAIN'] || BASE_HOST_DOMAIN).trim().toLowerCase(),
    expectedCname,
    expectedARecords,
    aRecordsConfigured: expectedARecords.length > 0,
  });
});

app.post('/api/domains/verify', async (req, res) => {
  const parsed = DomainVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid domain verification request.' });
    return;
  }

  const domain = normalizeDomain(parsed.data.domain);
  const slug = parsed.data.slug.toLowerCase();

  if (!isValidDomain(domain) || classifyPrivateHost(domain)) {
    res.status(400).json({
      error: 'Please enter a valid public domain name (for example, mysite.com or www.mysite.com).',
    });
    return;
  }
  if (!isValidSlug(slug)) {
    res.status(400).json({ error: 'Invalid site subdomain slug.' });
    return;
  }

  const expectedCname = getConfiguredEdgeCname();
  const expectedARecords = getConfiguredEdgeARecords();
  const expectedTxtName = `_web2js.${domain}`;
  const expectedTxtValue = generateVerificationToken(parsed.data.siteId, slug);

  let cnameRecords: string[] = [];
  let txtRecords: string[] = [];
  let aRecords: string[] = [];
  let nsRecords: string[] = [];

  try {
    cnameRecords = await dns.resolveCname(domain);
  } catch {
    cnameRecords = [];
  }
  try {
    const rawTxt = await dns.resolveTxt(expectedTxtName);
    txtRecords = rawTxt.map((parts) => parts.join(''));
  } catch {
    txtRecords = [];
  }
  try {
    aRecords = await dns.resolve4(domain);
  } catch {
    aRecords = [];
  }

  // Walk up subdomain labels to find authoritative NS records
  const parts = domain.split('.');
  for (let i = 0; i <= parts.length - 2; i++) {
    const candidate = parts.slice(i).join('.');
    try {
      const found = await dns.resolveNs(candidate);
      if (found.length > 0) {
        nsRecords = found;
        break;
      }
    } catch {
      // Try parent domain
    }
  }

  const provider = detectDnsProvider(nsRecords, cnameRecords, aRecords);
  const cloudflareDetected = provider.id === 'cloudflare';
  const cnameMatched = cnameRecords.some(
    (c) => c.toLowerCase().replace(/\.$/, '') === expectedCname
  );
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

  const providerPrefix =
    provider.id !== 'custom' ? `Detected provider: ${provider.name}. ` : '';
  const matchLabels: Record<typeof verifiedBy, string> = {
    cname: `CNAME (${expectedCname})`,
    a: `A record (${expectedARecords.join(' / ')})`,
    txt: `TXT record (${expectedTxtName})`,
    none: '',
  };
  const message = verified
    ? `${providerPrefix}Verified via ${matchLabels[verifiedBy]} and ready to route traffic to your site.`
    : cloudflareDetected
    ? `Cloudflare detected for ${domain}. Point a CNAME to ${expectedCname}${
        expectedARecords.length > 0 ? `, an A record to ${expectedARecords.join(' / ')}` : ''
      }, or add the TXT record (${expectedTxtName}) to finish verification.`
    : `${providerPrefix}No matching CNAME (${expectedCname})${
        expectedARecords.length > 0 ? `, A record (${expectedARecords.join(' / ')})` : ''
      }, or TXT record found yet for ${domain}. DNS updates typically propagate in 1–5 minutes.`;

  res.json({
    domain,
    verified,
    verifiedBy,
    cnameMatched,
    aMatched,
    txtMatched,
    cnameRecords,
    txtRecords,
    aRecords,
    expectedCname,
    expectedARecords,
    expectedTxtName,
    expectedTxtValue,
    cloudflareDetected,
    provider,
    message,
    checkedAt: new Date().toISOString(),
  });
});

app.post('/api/sites/publish', (req, res) => {
  const parsed = PublishSiteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid site publish payload.' });
    return;
  }

  const slug = parsed.data.slug.toLowerCase();
  if (!isValidSlug(slug)) {
    res.status(400).json({ error: 'Subdomain slug must be 3-48 lowercase letters, numbers, or hyphens.' });
    return;
  }

  if (publishedSites.size >= MAX_PUBLISHED_CACHE && !publishedSites.has(slug)) {
    const oldestKey = publishedSites.keys().next().value;
    if (oldestKey) publishedSites.delete(oldestKey);
  }

  const existing = publishedSites.get(slug);
  publishedSites.set(slug, {
    slug,
    siteId: parsed.data.siteId,
    name: parsed.data.name,
    html: parsed.data.html,
    customDomain: parsed.data.customDomain ? normalizeDomain(parsed.data.customDomain) : '',
    publishedAt: new Date().toISOString(),
    views: existing?.views ?? 0,
    visitors: existing?.visitors ?? 0,
    desktopViews: existing?.desktopViews ?? 0,
    mobileViews: existing?.mobileViews ?? 0,
    tabletViews: existing?.tabletViews ?? 0,
    directHits: existing?.directHits ?? 0,
    organicHits: existing?.organicHits ?? 0,
    socialHits: existing?.socialHits ?? 0,
    referralHits: existing?.referralHits ?? 0,
  });
  scheduleStorePersist();

  res.json({
    ok: true,
    slug,
    subdomainUrl: `https://${slug}.${BASE_HOST_DOMAIN}`,
    previewPath: `/s/${slug}`,
    visibility: parsed.data.visibility,
  });
});

app.post('/api/sites/unpublish', (req, res) => {
  const parsed = UnpublishSiteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid slug.' });
    return;
  }
  const slug = parsed.data.slug.toLowerCase();
  publishedSites.delete(slug);
  scheduleStorePersist();
  res.json({ ok: true, slug });
});

app.get('/api/sites/:slug/stats', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  if (!isValidSlug(slug)) {
    res.status(400).json({ error: 'Invalid slug.' });
    return;
  }
  const record = publishedSites.get(slug);
  if (!record) {
    res.json({ published: false, views: 0, visitors: 0 });
    return;
  }
  res.json({
    published: true,
    publishedAt: record.publishedAt,
    views: record.views,
    visitors: record.visitors,
    desktopViews: record.desktopViews,
    mobileViews: record.mobileViews,
    tabletViews: record.tabletViews,
    directHits: record.directHits,
    organicHits: record.organicHits,
    socialHits: record.socialHits,
    referralHits: record.referralHits,
  });
});

// Separate per-site backend API routes (forms & generic collections for generated websites)
const siteCollectionsStore = new Map<string, Map<string, Array<Record<string, unknown>>>>();
const VALID_COLLECTION_RE = /^[a-z0-9_-]{1,32}$/i;
const MAX_SITE_COLLECTION_ROWS = 120;
const MAX_TRACKED_SITES_DATA = 300;

let storePersistTimer: NodeJS.Timeout | null = null;
function scheduleStorePersist() {
  if (storePersistTimer) return;
  storePersistTimer = setTimeout(() => {
    storePersistTimer = null;
    const collectionsObj: Record<string, Record<string, Array<Record<string, unknown>>>> = {};
    for (const [slug, cols] of siteCollectionsStore.entries()) {
      const colObj: Record<string, Array<Record<string, unknown>>> = {};
      for (const [colName, rows] of cols.entries()) {
        colObj[colName] = rows.slice(0, MAX_SITE_COLLECTION_ROWS);
      }
      collectionsObj[slug] = colObj;
    }
    writeJsonAtomic(STORE_FILE, {
      publishedSites: [...publishedSites.values()].slice(0, MAX_PUBLISHED_CACHE),
      collections: collectionsObj,
    });
  }, 450);
}

function loadPersistedStore() {
  try {
    if (!fs.existsSync(STORE_FILE)) return;
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      publishedSites?: PublishedSiteRecord[];
      collections?: Record<string, Record<string, Array<Record<string, unknown>>>>;
    };
    if (Array.isArray(parsed.publishedSites)) {
      for (const rec of parsed.publishedSites) {
        if (rec && typeof rec.slug === 'string' && isValidSlug(rec.slug) && typeof rec.html === 'string') {
          publishedSites.set(rec.slug.toLowerCase(), rec);
        }
      }
    }
    if (parsed.collections && typeof parsed.collections === 'object') {
      for (const [slug, cols] of Object.entries(parsed.collections)) {
        if (!isValidSlug(slug) || !cols || typeof cols !== 'object') continue;
        const siteMap = new Map<string, Array<Record<string, unknown>>>();
        for (const [colName, rows] of Object.entries(cols)) {
          if (VALID_COLLECTION_RE.test(colName) && Array.isArray(rows)) {
            siteMap.set(colName.toLowerCase(), rows.slice(0, MAX_SITE_COLLECTION_ROWS));
          }
        }
        siteCollectionsStore.set(slug.toLowerCase(), siteMap);
      }
    }
  } catch (err) {
    console.warn('[web2js] Failed to load persisted store:', err);
  }
}

loadPersistedStore();

function getSiteCollection(slug: string, col: string): Array<Record<string, unknown>> {
  let siteMap = siteCollectionsStore.get(slug);
  if (!siteMap) {
    if (siteCollectionsStore.size >= MAX_TRACKED_SITES_DATA) {
      const oldest = siteCollectionsStore.keys().next().value;
      if (oldest) siteCollectionsStore.delete(oldest);
    }
    siteMap = new Map();
    siteCollectionsStore.set(slug, siteMap);
  }
  let rows = siteMap.get(col);
  if (!rows) {
    rows = [];
    siteMap.set(col, rows);
  }
  return rows;
}

app.post('/api/sites/:slug/forms', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  if (!isValidSlug(slug)) {
    res.status(400).json({ error: 'Invalid site slug.' });
    return;
  }
  const formName = String(req.body?.formName || 'contact').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'contact';
  const payload = req.body?.payload && typeof req.body.payload === 'object' ? (req.body.payload as Record<string, unknown>) : {};
  const rows = getSiteCollection(slug, `form_${formName}`);
  const entry = {
    id: makeSafeId('sub'),
    formName,
    payload,
    createdAt: new Date().toISOString(),
  };
  rows.unshift(entry);
  if (rows.length > MAX_SITE_COLLECTION_ROWS) rows.length = MAX_SITE_COLLECTION_ROWS;
  scheduleStorePersist();
  res.json({ ok: true, id: entry.id });
});

app.get('/api/sites/:slug/forms', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  if (!isValidSlug(slug)) {
    res.status(400).json({ error: 'Invalid site slug.' });
    return;
  }
  const siteMap = siteCollectionsStore.get(slug);
  const submissions: Array<Record<string, unknown>> = [];
  if (siteMap) {
    for (const [k, list] of siteMap.entries()) {
      if (k.startsWith('form_')) submissions.push(...list);
    }
  }
  res.json({ ok: true, submissions: submissions.slice(0, 100) });
});

app.get('/api/sites/:slug/data/:collection', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const collection = String(req.params.collection || '').toLowerCase();
  if (!isValidSlug(slug) || !VALID_COLLECTION_RE.test(collection)) {
    res.status(400).json({ error: 'Invalid site or collection.' });
    return;
  }
  res.json({ ok: true, items: getSiteCollection(slug, collection) });
});

app.post('/api/sites/:slug/data/:collection', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const collection = String(req.params.collection || '').toLowerCase();
  if (!isValidSlug(slug) || !VALID_COLLECTION_RE.test(collection)) {
    res.status(400).json({ error: 'Invalid site or collection.' });
    return;
  }
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const rows = getSiteCollection(slug, collection);
  const item = {
    ...body,
    id: typeof body.id === 'string' && body.id.length <= 64 ? body.id : makeSafeId(collection),
    createdAt: new Date().toISOString(),
  };
  rows.unshift(item);
  if (rows.length > MAX_SITE_COLLECTION_ROWS) rows.length = MAX_SITE_COLLECTION_ROWS;
  scheduleStorePersist();
  res.json({ ok: true, item });
});

app.delete('/api/sites/:slug/data/:collection/:id', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const collection = String(req.params.collection || '').toLowerCase();
  const id = String(req.params.id || '');
  if (!isValidSlug(slug) || !VALID_COLLECTION_RE.test(collection) || !id) {
    res.status(400).json({ error: 'Invalid request.' });
    return;
  }
  const siteMap = siteCollectionsStore.get(slug);
  const rows = siteMap?.get(collection);
  if (rows) {
    const idx = rows.findIndex((r) => r.id === id);
    if (idx !== -1) {
      rows.splice(idx, 1);
      scheduleStorePersist();
    }
  }
  res.json({ ok: true });
});

// Per-site chat history mirror for AI Studio dev preview (persisted in memory + store.json)
const siteChatStore = new Map<
  string,
  Array<{
    id: string;
    siteSlug: string;
    ownerId: string;
    role: 'user' | 'assistant';
    text: string;
    timestamp: string;
    createdAt: number;
    meta: Record<string, unknown>;
  }>
>();

app.get('/api/sites/:siteId/chat', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const siteId = String(req.params.siteId || '').trim().slice(0, 100);
  const rows = siteChatStore.get(siteId) || [];
  const messages = rows.map((r) => ({
    ...r.meta,
    id: r.id,
    role: r.role,
    text: r.text,
    timestamp: r.timestamp,
  }));
  res.json({ ok: true, messages });
});

app.post('/api/sites/:siteId/chat', (req, res) => {
  const siteId = String(req.params.siteId || '').trim().slice(0, 100);
  if (!siteId) {
    res.status(400).json({ error: 'Invalid site ID.' });
    return;
  }
  const body = (req.body || {}) as {
    siteSlug?: string;
    ownerId?: string;
    messages?: Array<Record<string, unknown>>;
  };
  const siteSlug = String(body.siteSlug || siteId).trim().toLowerCase().slice(0, 64);
  const ownerId = String(body.ownerId || 'public').trim().slice(0, 128);
  const list = Array.isArray(body.messages) ? body.messages.slice(0, 50) : [];
  if (!siteChatStore.has(siteId)) siteChatStore.set(siteId, []);
  const target = siteChatStore.get(siteId)!;
  const now = Date.now();
  let saved = 0;
  list.forEach((m, idx) => {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || typeof m.text !== 'string') return;
    const msgId = m.id.slice(0, 100);
    const meta: Record<string, unknown> = {};
    if (typeof m.stepSummary === 'string') meta.stepSummary = m.stepSummary.slice(0, 140);
    if (Array.isArray(m.highlights)) meta.highlights = m.highlights.slice(0, 8);
    if (Array.isArray(m.progressSteps)) meta.progressSteps = m.progressSteps.slice(0, 16);
    if (m.showPreviewCard) meta.showPreviewCard = true;
    if (m.isError) meta.isError = true;
    if (typeof m.errorDetail === 'string') meta.errorDetail = m.errorDetail.slice(0, 600);
    if (typeof m.retryPrompt === 'string') meta.retryPrompt = m.retryPrompt.slice(0, 1200);
    if (Array.isArray(m.attachments)) meta.attachments = m.attachments.slice(0, 5);
    const entry = {
      id: msgId,
      siteSlug,
      ownerId,
      role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      text: m.text.slice(0, 8000),
      timestamp: String(m.timestamp || '').slice(0, 40),
      createdAt: now + idx,
      meta,
    };
    const existingIdx = target.findIndex((x) => x.id === msgId);
    if (existingIdx >= 0) target[existingIdx] = { ...target[existingIdx], ...entry };
    else target.push(entry);
    saved += 1;
  });
  if (target.length > 250) target.splice(0, target.length - 250);
  res.json({ ok: true, saved });
});

app.delete('/api/sites/:siteId/chat', (req, res) => {
  const siteId = String(req.params.siteId || '').trim().slice(0, 100);
  siteChatStore.delete(siteId);
  res.json({ ok: true });
});

app.get('/api/chats', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ownerId = typeof req.query.ownerId === 'string' ? req.query.ownerId.trim().slice(0, 128) : '';
  if (!ownerId) {
    res.json({ ok: true, threads: [] });
    return;
  }
  const threads: Array<{ id: string; siteId: string; title: string; lastPrompt: string; updatedAt: string; ts: number }> = [];
  for (const [siteId, rows] of siteChatStore.entries()) {
    const owned = rows.filter((r) => r.ownerId === ownerId);
    if (!owned.length) continue;
    const latest = owned[owned.length - 1];
    const pubSite = publishedSites.get(latest.siteSlug);
    threads.push({
      id: siteId,
      siteId,
      title: pubSite?.name || latest.siteSlug || 'Website project',
      lastPrompt: latest.text.slice(0, 160),
      updatedAt: latest.timestamp,
      ts: latest.createdAt,
    });
  }
  threads.sort((a, b) => b.ts - a.ts);
  res.json({ ok: true, threads: threads.slice(0, 100).map(({ ts: _ts, ...t }) => t) });
});

// Public live hosted preview route with opaque-origin CSP sandbox isolation matching Studio preview
app.get('/s/:slug', (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  if (!isValidSlug(slug)) {
    res.status(400).type('text/plain').send('Invalid site address.');
    return;
  }

  const record = publishedSites.get(slug);
  if (!record) {
    res
      .status(404)
      .type('text/html')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Site not published — web2js</title><style>body{font-family:system-ui,sans-serif;background:#000;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{border:1px solid #262626;border-radius:10px;padding:32px;max-width:460px}a{display:inline-block;margin-top:16px;padding:10px 18px;border-radius:10px;background:#fff;color:#000;text-decoration:none;font-weight:600;font-size:14px}</style></head><body><div class="card"><h1 style="margin:0 0 8px;font-size:22px">Site not published</h1><p style="margin:0;color:#a3a3a3;font-size:14px">No published site exists at ${slug}.${BASE_HOST_DOMAIN} yet. Open web2js Studio and tap Publish.</p><a href="/">Back to web2js</a></div></body></html>`
      );
    return;
  }

  // Record real visit metrics
  const ua = (req.headers['user-agent'] || '').toLowerCase();
  const ref = (req.headers['referer'] || '').toLowerCase();
  record.views += 1;
  record.visitors += 1;
  if (/ipad|tablet/.test(ua)) {
    record.tabletViews += 1;
  } else if (/mobile|android|iphone/.test(ua)) {
    record.mobileViews += 1;
  } else {
    record.desktopViews += 1;
  }
  if (!ref) {
    record.directHits += 1;
  } else if (/google|bing|duckduckgo|yahoo/.test(ref)) {
    record.organicHits += 1;
  } else if (/twitter|x\.com|linkedin|instagram|facebook|tiktok|reddit/.test(ref)) {
    record.socialHits += 1;
  } else {
    record.referralHits += 1;
  }

  res.setHeader(
    'Content-Security-Policy',
    "sandbox allow-scripts allow-forms allow-pointer-lock allow-modals; default-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com https://fonts.gstatic.com https://www.googletagmanager.com https://connect.facebook.net https://client.crisp.chat https://images.unsplash.com https://thumb.wikimedia.org https://upload.wikimedia.org data: blob:; img-src * data: blob:; connect-src 'self' https: data: blob:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.type('text/html').send(record.html);
});

// Custom domain host-header routing for published sites pointing CNAME or A records at web2js
app.use((req, res, next) => {
  if (
    req.method !== 'GET' ||
    req.path.startsWith('/api/') ||
    req.path.startsWith('/auth/') ||
    req.path.startsWith('/s/')
  ) {
    next();
    return;
  }
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
  const strippedHost = rawHost.replace(/^www\./, '');
  if (
    !strippedHost ||
    strippedHost === 'localhost' ||
    strippedHost === '127.0.0.1' ||
    strippedHost.endsWith('.run.app') ||
    strippedHost.endsWith('.web.app') ||
    strippedHost.endsWith('.firebaseapp.com') ||
    strippedHost === BASE_HOST_DOMAIN
  ) {
    next();
    return;
  }

  for (const record of publishedSites.values()) {
    const recDomain = record.customDomain.toLowerCase().replace(/^www\./, '');
    if (
      (recDomain && recDomain === strippedHost) ||
      `${record.slug}.${BASE_HOST_DOMAIN}` === rawHost
    ) {
      res.setHeader(
        'Content-Security-Policy',
        "sandbox allow-scripts allow-forms allow-pointer-lock allow-modals; default-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com https://fonts.gstatic.com https://images.unsplash.com https://thumb.wikimedia.org https://upload.wikimedia.org data: blob:; img-src * data: blob:; connect-src 'self' https: data: blob:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;"
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.type('text/html').send(record.html);
      return;
    }
  }
  next();
});

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    // Prevent browsers/proxies from caching stale Vite dep chunks (e.g. react-CKjYFTCv.js)
    // as immutable across dev server restarts, which splits React into two instances.
    app.use((req, res, next) => {
      if (
        req.path === '/' ||
        req.path.endsWith('.html') ||
        req.path.startsWith('/src/') ||
        req.path.startsWith('/node_modules/.vite/')
      ) {
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = ((name: string, value: number | string | readonly string[]) => {
          const lower = name.toLowerCase();
          if (lower === 'cache-control') {
            return origSetHeader(name, 'no-store, must-revalidate');
          }
          if (lower === 'etag') {
            return res;
          }
          return origSetHeader(name, value);
        }) as typeof res.setHeader;
        origSetHeader('Cache-Control', 'no-store, must-revalidate');
        origSetHeader('Pragma', 'no-cache');
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`web2js server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start web2js server:', err);
  process.exit(1);
});
