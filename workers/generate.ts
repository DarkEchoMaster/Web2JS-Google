/**
 * Pure Web-API website generator for Cloudflare Workers.
 * Zero Node.js imports — uses `fetch` directly against the Gemini Interactions API
 * (`https://generativelanguage.googleapis.com/v1beta/interactions`) and Wikipedia REST API.
 */

export interface GenerateEnv {
  GEMINI_API_KEY?: string;
  GEMINI_BUILD_MODEL?: string;
}

export interface AttachmentInput {
  id: string;
  name: string;
  kind: 'image' | 'file';
  mimeType: string;
  dataUrl?: string;
  textContent?: string;
}

export interface ConnectorInput {
  id?: string;
  provider?: string;
  name: string;
  description?: string;
  actionHint?: string;
}

export interface McpConnectorInput {
  name: string;
  serverUrl: string;
}

export interface GenerateRequestPayload {
  prompt: string;
  preferredAccent?: (typeof ACCENT_IDS)[number];
  darkTheme?: boolean;
  siteId?: string;
  siteName?: string;
  siteSlug?: string;
  stream?: boolean;
  attachments?: AttachmentInput[];
  connectors?: ConnectorInput[];
  mcpConnectors?: McpConnectorInput[];
  existingCode?: {
    name: string;
    htmlCode: string;
    cssCode: string;
    jsCode: string;
  };
  existingSite?: {
    name?: string;
    blocks?: Array<{ type?: string; heading?: string; subheading?: string }>;
  };
}

export interface GeneratedBuildResult {
  site: {
    name: string;
    description: string;
    themeAccent: string;
    darkTheme: boolean;
    modelPreset: string;
    blocks: Array<Record<string, unknown>>;
    htmlCode: string;
    cssCode: string;
    jsCode: string;
  };
  reply: string;
  highlights: string[];
  provider: 'gemini';
  modelPreset: string;
}

const ACCENT_IDS = ['cyan', 'violet', 'magenta', 'lime', 'amber'] as const;
const HARDCODED_MODEL_ID = 'gemini-3.5-flash-lite';
const FIELD_LIMITS = {
  promptMin: 4,
  promptMax: 1200,
  siteNameMax: 60,
  descriptionMax: 220,
  slugMax: 48,
};

const WIKI_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'over',
  'classic',
  'fresh',
  'artisan',
  'homemade',
  'traditional',
  'modern',
  'luxury',
  'bespoke',
  'local',
  'british',
  'london',
  'best',
  'special',
  'premium',
  'organic',
  'online',
  'our',
  'your',
  'shop',
  'store',
]);

function asTrimmedString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

export function validateGenerateRequest(
  raw: unknown
): { ok: true; data: GenerateRequestPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Please enter a valid website prompt (4 to 1200 characters).' };
  }
  const obj = raw as Record<string, unknown>;
  const prompt = asTrimmedString(obj.prompt, FIELD_LIMITS.promptMax);
  if (prompt.length < FIELD_LIMITS.promptMin) {
    return { ok: false, error: 'Please enter a valid website prompt (4 to 1200 characters).' };
  }

  const preferredAccent =
    typeof obj.preferredAccent === 'string' &&
    (ACCENT_IDS as readonly string[]).includes(obj.preferredAccent)
      ? (obj.preferredAccent as (typeof ACCENT_IDS)[number])
      : undefined;

  const attachments: AttachmentInput[] = Array.isArray(obj.attachments)
    ? obj.attachments
        .slice(0, 5)
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a) => ({
          id: asTrimmedString(a.id, 80) || 'att',
          name: asTrimmedString(a.name, 120) || 'attachment',
          kind: a.kind === 'image' ? 'image' : 'file',
          mimeType: asTrimmedString(a.mimeType, 100) || 'application/octet-stream',
          dataUrl: typeof a.dataUrl === 'string' ? a.dataUrl.slice(0, 800000) : undefined,
          textContent: typeof a.textContent === 'string' ? a.textContent.slice(0, 12000) : undefined,
        }))
    : [];

  const connectors: ConnectorInput[] = Array.isArray(obj.connectors)
    ? obj.connectors
        .slice(0, 12)
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          id: asTrimmedString(c.id, 60) || undefined,
          provider: asTrimmedString(c.provider, 60) || undefined,
          name: asTrimmedString(c.name, 80) || 'Integration',
          description: asTrimmedString(c.description, 240) || undefined,
          actionHint: asTrimmedString(c.actionHint, 300) || undefined,
        }))
    : [];

  const mcpConnectors: McpConnectorInput[] = Array.isArray(obj.mcpConnectors)
    ? obj.mcpConnectors
        .slice(0, 10)
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          name: asTrimmedString(c.name, 80) || 'Connector',
          serverUrl: asTrimmedString(c.serverUrl, 240),
        }))
        .filter((c) => c.serverUrl.length > 0)
    : [];

  let existingCode: GenerateRequestPayload['existingCode'];
  if (obj.existingCode && typeof obj.existingCode === 'object') {
    const ec = obj.existingCode as Record<string, unknown>;
    const htmlCode = typeof ec.htmlCode === 'string' ? ec.htmlCode.slice(0, 150000) : '';
    if (htmlCode.trim().length > 0) {
      existingCode = {
        name: asTrimmedString(ec.name, 120) || 'My Website',
        htmlCode,
        cssCode: typeof ec.cssCode === 'string' ? ec.cssCode.slice(0, 65000) : '',
        jsCode: typeof ec.jsCode === 'string' ? ec.jsCode.slice(0, 125000) : '',
      };
    }
  }

  let existingSite: GenerateRequestPayload['existingSite'];
  if (obj.existingSite && typeof obj.existingSite === 'object') {
    const es = obj.existingSite as Record<string, unknown>;
    existingSite = {
      name: asTrimmedString(es.name, 120) || undefined,
      blocks: Array.isArray(es.blocks)
        ? es.blocks
            .slice(0, 20)
            .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
            .map((b) => ({
              type: asTrimmedString(b.type, 40) || undefined,
              heading: asTrimmedString(b.heading, 160) || undefined,
              subheading: asTrimmedString(b.subheading, 320) || undefined,
            }))
        : undefined,
    };
  }

  return {
    ok: true,
    data: {
      prompt,
      preferredAccent,
      darkTheme: typeof obj.darkTheme === 'boolean' ? obj.darkTheme : undefined,
      siteId: asTrimmedString(obj.siteId, 100) || undefined,
      siteName: asTrimmedString(obj.siteName, FIELD_LIMITS.siteNameMax) || undefined,
      siteSlug: asTrimmedString(obj.siteSlug, FIELD_LIMITS.slugMax).toLowerCase() || undefined,
      stream: Boolean(obj.stream),
      attachments: attachments.length ? attachments : undefined,
      connectors: connectors.length ? connectors : undefined,
      mcpConnectors: mcpConnectors.length ? mcpConnectors : undefined,
      existingCode,
      existingSite,
    },
  };
}

function stripFences(str: string): string {
  return str
    .trim()
    .replace(/^```(?:html|css|js|javascript|json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function stripStraySectionMarkers(text: string): string {
  return text.replace(/===(?:META|HTML|CSS|JS|END)===[\s\S]*$/i, '').trim();
}

function stripEmptyEllipsisArtifacts(html: string): string {
  return html
    .replace(/<(p|div|span|li|section)\b[^>]*>\s*(?:\.\.\.|…|&hellip;)\s*<\/\1>/gi, '')
    .replace(/<!--\s*(?:more|add more|todo|placeholder|content goes here|\.\.\.)[^>]*-->/gi, '');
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

function unwrapModelPayload(raw: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(raw.blocks) && raw.blocks.length > 0) return raw;
  if (raw.site && typeof raw.site === 'object') {
    return unwrapModelPayload(raw.site as Record<string, unknown>);
  }
  if (raw.website && typeof raw.website === 'object') {
    return unwrapModelPayload(raw.website as Record<string, unknown>);
  }
  if (Array.isArray(raw.sections) && raw.sections.length > 0) {
    return { ...raw, blocks: raw.sections };
  }
  return raw;
}

function normalizeGeneratedHtml(rawHtml: string, name: string, description: string): string {
  let html = stripFences(rawHtml);
  if (!html) return '';
  const hasDoc = /<!doctype\s+html>/i.test(html) || /<html[\s>]/i.test(html);
  const usesTailwindClasses =
    /class=["'][^"']*\b(?:md:|lg:|sm:|grid-cols-|space-y-|inset-0|backdrop-blur|object-cover|max-w-\w+)\b/i.test(
      html
    );
  const tailwindTag = usesTailwindClasses
    ? '  <script src="https://cdn.tailwindcss.com"></script>\n'
    : '';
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

function isIrrelevantWikiImage(url: string): boolean {
  if (!url || !/\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(url)) return true;
  if (/\.svg/i.test(url)) return true;
  return /uss_|navy|military|stennis|warship|aircraft_carrier|soldier|telefon|bank_card|credit_card|shopping_online|flag_of|coat_of_arms|diagram|chart|map_of|stamp|cartoon|clipart|wikimedia-logo|icon_|question_book|commons-logo|edit-clear|ambox|padlock|locator_map|signature/i.test(
    url
  );
}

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
  } catch {
    // Graceful fallback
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
    const candidates = Object.values(json.query?.pages || {}).sort(
      (a, b) => (a.index || 99) - (b.index || 99)
    );
    for (const page of candidates) {
      const url = page.thumbnail?.source || '';
      const pTitle = String(page.title || '').toLowerCase();
      if (isIrrelevantWikiImage(url)) continue;
      if (words.some((w) => pTitle.includes(w) || url.toLowerCase().includes(w))) {
        return url;
      }
    }
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
  return '';
}

async function resolveWikiPhotoTokens(source: string): Promise<string> {
  const normalized = source.replace(/=\s*\{\{\s*PHOTO:([^}]+)\s*\}\}/g, '="{{PHOTO:$1}}"');
  const tokenRe = /\{\{PHOTO:([^}]+)\}\}/g;
  const rawTokens = [...new Set([...normalized.matchAll(tokenRe)].map((m) => m[1].trim()))].slice(0, 28);
  if (!rawTokens.length) return normalized;

  const titleByToken = new Map<string, string>();
  const uniqueTitles = [
    ...new Set(
      rawTokens.map((t) => {
        const clean = t.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
        titleByToken.set(t, clean);
        return clean;
      })
    ),
  ];

  const resolvedByTitle = new Map<string, string>();
  const pass1 = await fetchWikiPageImages(uniqueTitles, 5500);
  for (const [k, v] of pass1.entries()) resolvedByTitle.set(k, v);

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
    const fbRes = await fetchWikiPageImages(uniqueFb, 4500);
    for (const [origTitle, shorter] of fbMap.entries()) {
      const img = fbRes.get(shorter);
      if (img) resolvedByTitle.set(origTitle, img);
    }
  }

  const stillMissed = uniqueTitles.filter((t) => !resolvedByTitle.has(t)).slice(0, 8);
  if (stillMissed.length > 0) {
    const searchResults = await Promise.all(
      stillMissed.map(async (t) => ({ title: t, url: await searchWikiImageFallback(t) }))
    );
    for (const r of searchResults) {
      if (r.url) resolvedByTitle.set(r.title, r.url);
    }
  }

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

function parseFreeformBundle(rawText: string): FreeformBundle | null {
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
    // Not JSON
  }

  if (/<!doctype\s+html>|<html[\s>]/i.test(cleaned)) {
    return { meta: {}, html: stripFences(cleaned), css: '', js: '' };
  }

  return null;
}

/**
 * Extracts text from a Gemini Interactions API REST payload, handling both
 * top-level `output_text` and trailing `model_output` steps.
 */
function extractInteractionText(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  const chunks: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i] as Record<string, unknown> | undefined;
    if (!step) continue;
    if (step.type !== 'model_output') {
      if (chunks.length > 0) break;
      continue;
    }
    const content = Array.isArray(step.content) ? step.content : [];
    const stepText: string[] = [];
    for (const part of content) {
      const p = part as Record<string, unknown> | undefined;
      if (p && p.type === 'text' && typeof p.text === 'string') {
        stepText.push(p.text);
      }
    }
    if (stepText.length > 0) {
      chunks.unshift(stepText.join(''));
    }
  }
  return chunks.join('').trim();
}

async function callGeminiInteractions(
  env: GenerateEnv,
  promptText: string,
  timeoutMs = 90000
): Promise<string> {
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not set on this Cloudflare Worker yet. Add it under Workers & Pages → web2js-google → Settings → Variables and Secrets.'
    );
  }
  const model = (env.GEMINI_BUILD_MODEL || '').trim() || HARDCODED_MODEL_ID;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify({
        model,
        input: promptText,
        system_instruction: FREEFORM_SYSTEM_INSTRUCTION,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      let errMsg = `Gemini API error (${resp.status})`;
      try {
        const errJson = JSON.parse(errText) as { error?: { message?: string } };
        if (errJson.error?.message) errMsg = errJson.error.message;
      } catch {
        if (errText.trim()) errMsg = `${errMsg}: ${errText.slice(0, 220)}`;
      }
      throw new Error(errMsg);
    }

    const payload = (await resp.json()) as Record<string, unknown>;
    const out = extractInteractionText(payload);
    if (!out) {
      throw new Error("I didn't get a response back — try sending that prompt again.");
    }
    return out;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Builder timed out after ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lightweight delimiter sanity check for Worker runtimes where esbuild isn't available.
 * Catches truncated scripts (unclosed quotes/braces/parens) while skipping comments & strings.
 */
function detectLikelyTruncatedJs(code: string): string | null {
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '`') inTemplate = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    else if (ch === '{') brace++;
    else if (ch === '}') brace--;
    else if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
  }

  if (inSingle || inDouble || inTemplate) return 'Unterminated string or template literal';
  if (inBlockComment) return 'Unterminated block comment';
  if (brace !== 0) return `Unbalanced curly braces (delta ${brace})`;
  if (paren !== 0) return `Unbalanced parentheses (delta ${paren})`;
  if (bracket !== 0) return `Unbalanced square brackets (delta ${bracket})`;
  return null;
}

export async function runWorkerFreeformBuild(
  data: GenerateRequestPayload,
  env: GenerateEnv,
  onProgress: (stage: string, detail: string) => void | Promise<void>
): Promise<GeneratedBuildResult> {
  if (!(env.GEMINI_API_KEY || '').trim()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on this Cloudflare Worker. Add it in Workers & Pages → web2js-google → Settings → Variables and Secrets.'
    );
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
        if (
          att.kind === 'image' &&
          typeof att.dataUrl === 'string' &&
          /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(att.dataUrl)
        ) {
          imageLines.push(
            `- ${att.name}: use src="{{UPLOAD:${imgIdx}}}" to embed this uploaded image directly in the site.`
          );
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
        sections.push(
          `\nUSER-ATTACHED FILES (use this content/data inside the website):\n${fileBlocks.join('\n\n')}`
        );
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

  await onProgress(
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

  await onProgress(
    hasExistingCode ? 'Updating your website' : 'Generating your website',
    hasExistingCode
      ? 'Applying your changes directly to your HTML, CSS, and JavaScript.'
      : 'Designing your layout, styling, content, and interactive features from scratch.'
  );

  let rawOutput = await callGeminiInteractions(env, userPrompt);
  let bundle = parseFreeformBundle(rawOutput);

  if (!bundle || bundle.html.trim().length < 120) {
    await onProgress(
      'Completing your website',
      'Finishing the full HTML, CSS, and JavaScript output.'
    );
    rawOutput = await callGeminiInteractions(
      env,
      `${userPrompt}\n\nIMPORTANT: Output the complete website using the exact ===META===, ===HTML===, ===CSS===, and ===JS=== sections with full real HTML5, styling, and working JavaScript.`
    );
    bundle = parseFreeformBundle(rawOutput);
  }

  if (!bundle || bundle.html.trim().length < 40) {
    throw new Error("I couldn't generate working code from that prompt — try adding a bit more detail.");
  }

  const countDataPages = (html: string) =>
    new Set([...html.matchAll(/\bdata-page\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1].toLowerCase())).size;

  if (!hasExistingCode && !wantsSinglePage && !isInteractiveAppPrompt && countDataPages(bundle.html) < 2) {
    await onProgress(
      'Building separate pages for navigation',
      'Turning your navigation links into full dedicated page views while keeping your design.'
    );
    try {
      const expandedRaw = await callGeminiInteractions(
        env,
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
    } catch {
      // Preserve valid initial draft
    }
  }

  await onProgress(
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
  const resolvedName = String((!isPivotRequest && siteName) || meta.name || 'My Website').slice(
    0,
    FIELD_LIMITS.siteNameMax
  );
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
    const syntaxIssue = detectLikelyTruncatedJs(jsCode);
    if (syntaxIssue) {
      await onProgress(
        'Checking & repairing scripts',
        'Fixing a JavaScript issue so all buttons and views work smoothly.'
      );
      try {
        const repairRaw = await callGeminiInteractions(
          env,
          `Fix the JavaScript syntax error below so the script parses and runs cleanly with zero errors. Preserve all features, UI interactions, starter data, and window.web2jsDB persistence. Return ONLY the corrected JavaScript code (no markdown fences, no ===META=== or ===HTML=== markers).\n\nSyntax error:\n${syntaxIssue}\n\nBroken JS:\n${jsCode.slice(0, 60000)}`
        );
        const repairedJs = stripStraySectionMarkers(stripFences(repairRaw)).slice(0, 118000);
        if (repairedJs.trim().length > 20 && !detectLikelyTruncatedJs(repairedJs)) {
          jsCode = repairedJs;
        }
      } catch {
        // Keep best-effort JS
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

  await onProgress('All set', 'Your live preview is ready.');

  return {
    site: {
      name: resolvedName,
      description: resolvedDesc,
      themeAccent,
      darkTheme: resolvedDarkTheme,
      modelPreset: HARDCODED_MODEL_ID,
      blocks: [],
      htmlCode,
      cssCode,
      jsCode,
    },
    reply,
    highlights,
    provider: 'gemini',
    modelPreset: HARDCODED_MODEL_ID,
  };
}
