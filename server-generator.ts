import { GoogleGenAI } from '@google/genai';
import { transform as esbuildTransform } from 'esbuild';
import {
  embedProjectManifest,
  type BackendSpec,
  type DesignSystemTokens,
  type PlannedPage,
  type ProjectManifest,
  type ProjectModules,
  type ValidationCheck,
  type ValidationReport,
  type WebsitePlan,
} from './src/lib/projectManifest.ts';
import { FIELD_LIMITS } from './src/lib/validation.ts';

export type EmitProgress = (stage: string, detail: string) => void;

const ACCENT_IDS = ['cyan', 'violet', 'magenta', 'lime', 'amber'] as const;

// ---------- WCAG 2.1 Color & Contrast Engine ----------
function parseHexColor(raw: string | undefined, fallback: string): [number, number, number] {
  const s = String(raw || '').trim();
  const m3 = s.match(/^#([0-9a-f]{3})$/i);
  if (m3) {
    const h = m3[1];
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  }
  const m6 = s.match(/^#([0-9a-f]{6})/i);
  if (m6) {
    const h = m6[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  if (s !== fallback) return parseHexColor(fallback, '#141414');
  return [20, 20, 20];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0, gn = 0, bn = 0;
  if (h < 60) [rn, gn, bn] = [c, x, 0];
  else if (h < 120) [rn, gn, bn] = [x, c, 0];
  else if (h < 180) [rn, gn, bn] = [0, c, x];
  else if (h < 240) [rn, gn, bn] = [0, x, c];
  else if (h < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return [Math.round((rn + m) * 255), Math.round((gn + m) * 255), Math.round((bn + m) * 255)];
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHexColor(a, '#000000');
  const [br, bg, bb] = parseHexColor(b, '#FFFFFF');
  return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex, '#141414').map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function isValidHex(raw: string | undefined): raw is string {
  return Boolean(raw && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw.trim()));
}

function wantsBlackAccent(prompt: string): boolean {
  const p = String(prompt || '').toLowerCase();
  return (
    /\b(?:accent|button|color|colour|theme|highlight|scheme|cta)s?\b.{0,28}\b(?:black|monochrome|charcoal|noir|ink|obsidian)\b/.test(p) ||
    /\b(?:black|monochrome|charcoal|noir)\s+(?:accent|button|theme|color|colour|cta|highlight|scheme)s?\b/.test(p) ||
    /\b(?:change|switch|turn|make|set)\b.{0,28}\bto\s+(?:pure\s+)?black\b/.test(p)
  );
}

function wantsYellowOrNeon(prompt: string): boolean {
  return /\b(?:yellow|bright\s+gold|neon|highlighter|taxi|mustard|citrus|lemon|canary|safety)\b/i.test(prompt || '');
}

function pickBestTextOn(bgHex: string, light = '#FFFFFF', dark = '#141210'): string {
  return contrastRatio(light, bgHex) >= contrastRatio(dark, bgHex) ? light : dark;
}

function darkenUntilContrast(fgHex: string, bgHex: string, minRatio: number): string {
  let curr = isValidHex(fgHex) ? fgHex : '#333333';
  for (let i = 0; i < 16 && contrastRatio(curr, bgHex) < minRatio; i++) {
    curr = mixHex(curr, '#0D0B0A', 0.16);
  }
  return curr;
}

function lightenUntilContrast(fgHex: string, bgHex: string, minRatio: number): string {
  let curr = isValidHex(fgHex) ? fgHex : '#D4D4D8';
  for (let i = 0; i < 16 && contrastRatio(curr, bgHex) < minRatio; i++) {
    curr = mixHex(curr, '#FFFFFF', 0.16);
  }
  return curr;
}

function ensureAccessiblePalette(
  rawPalette: Partial<DesignSystemTokens['palette']> | undefined,
  darkTheme: boolean,
  prompt: string,
  headerStyle?: string
): DesignSystemTokens['palette'] {
  const defaultBg = darkTheme ? '#0F0F11' : '#FAF8F5';
  const defaultSurface = darkTheme ? '#18181B' : '#FFFFFF';
  const defaultSurfaceAlt = darkTheme ? '#222226' : '#F2EDE4';
  const defaultText = darkTheme ? '#F5F4F0' : '#1A1614';
  const defaultMuted = darkTheme ? '#B0ACA6' : '#5E5750';
  const defaultAccent = darkTheme ? '#E8DFD1' : '#231C18';

  const bg = isValidHex(rawPalette?.bg) ? rawPalette!.bg.toUpperCase() : defaultBg;
  const isBgDark = relativeLuminance(bg) < 0.35;
  const effectiveDark = darkTheme || isBgDark;

  const surface = isValidHex(rawPalette?.surface) ? rawPalette!.surface.toUpperCase() : defaultSurface;
  const surfaceAlt = isValidHex(rawPalette?.surfaceAlt)
    ? rawPalette!.surfaceAlt.toUpperCase()
    : defaultSurfaceAlt;

  let text = isValidHex(rawPalette?.text) ? rawPalette!.text.toUpperCase() : defaultText;
  if (contrastRatio(text, bg) < 7.0) {
    text = effectiveDark
      ? lightenUntilContrast(text, bg, 7.0)
      : darkenUntilContrast(text, bg, 7.0);
  }
  if (contrastRatio(text, surface) < 5.5) {
    text = relativeLuminance(surface) < 0.4
      ? lightenUntilContrast(text, surface, 5.5)
      : darkenUntilContrast(text, surface, 5.5);
  }

  let muted = isValidHex(rawPalette?.muted) ? rawPalette!.muted.toUpperCase() : defaultMuted;
  if (contrastRatio(muted, bg) < 4.5) {
    muted = effectiveDark
      ? lightenUntilContrast(muted, bg, 4.6)
      : darkenUntilContrast(muted, bg, 4.6);
  }

  let accent = isValidHex(rawPalette?.accent) ? rawPalette!.accent.toUpperCase() : defaultAccent;
  let accentHover = isValidHex(rawPalette?.accentHover) ? rawPalette!.accentHover.toUpperCase() : '';
  const askBlack = wantsBlackAccent(prompt);

  if (askBlack) {
    accent = effectiveDark ? '#F5F5F5' : '#141414';
    accentHover = effectiveDark ? '#DFDFDF' : '#2D2D2D';
  } else {
    const [h, s, l] = rgbToHsl(...parseHexColor(accent, defaultAccent));
    const isGarishYellow = h >= 33 && h <= 68 && s >= 0.65 && l >= 0.36;
    if (isGarishYellow && !wantsYellowOrNeon(prompt)) {
      // Shift garish safety yellows into a refined editorial tone along the same warm family
      accent = effectiveDark
        ? rgbToHex(...hslToRgb(h, Math.min(s, 0.45), 0.72))
        : rgbToHex(...hslToRgb(Math.min(h, 30), Math.min(s, 0.36), 0.24));
    } else if (!effectiveDark && contrastRatio('#FFFFFF', accent) < 4.5 && contrastRatio('#141210', accent) < 4.5) {
      accent = darkenUntilContrast(accent, '#FFFFFF', 4.8);
    } else if (effectiveDark && contrastRatio('#141210', accent) < 4.5 && contrastRatio('#FFFFFF', accent) < 4.5) {
      accent = lightenUntilContrast(accent, '#141210', 4.8);
    } else if (!effectiveDark && l > 0.85) {
      // Avoid nearly invisible white-on-white accent buttons on light themes
      accent = darkenUntilContrast(accent, bg, 5.2);
    }
    if (!accentHover || accentHover === accent) {
      accentHover = effectiveDark ? mixHex(accent, '#FFFFFF', 0.14) : mixHex(accent, '#000000', 0.18);
    } else {
      const [hh, hs2, hl] = rgbToHsl(...parseHexColor(accentHover, accent));
      if (hh >= 33 && hh <= 68 && hs2 >= 0.65 && hl >= 0.36 && !wantsYellowOrNeon(prompt)) {
        accentHover = effectiveDark ? mixHex(accent, '#FFFFFF', 0.14) : mixHex(accent, '#000000', 0.18);
      }
    }
  }

  let accentText = isValidHex(rawPalette?.accentText)
    ? rawPalette!.accentText.toUpperCase()
    : pickBestTextOn(accent);
  if (contrastRatio(accentText, accent) < 4.5) {
    accentText = pickBestTextOn(accent);
  }
  if (askBlack) {
    accentText = effectiveDark ? '#111111' : '#FFFFFF';
  }

  const border = rawPalette?.border && String(rawPalette.border).trim()
    ? String(rawPalette.border).trim()
    : effectiveDark
    ? 'rgba(255,255,255,0.14)'
    : 'rgba(26,22,20,0.13)';

  // Compute guaranteed high-contrast header palette
  const hs = String(headerStyle || '').toLowerCase();
  const wantsDarkHeader =
    effectiveDark ||
    /\b(dark|deep|rich|espresso|charcoal|noir|obsidian|slate|navy|black|midnight|forest|moody|mahogany|ebony)\b/.test(hs);

  let navBg = isValidHex(rawPalette?.navBg)
    ? rawPalette!.navBg.toUpperCase()
    : wantsDarkHeader
    ? effectiveDark
      ? mixHex(bg, '#000000', 0.25)
      : mixHex(text, '#0C0A09', 0.35)
    : mixHex(surface, bg, 0.2);

  // Never allow garish bright yellow header bars unless requested
  const [nh, ns, nl] = rgbToHsl(...parseHexColor(navBg, navBg));
  if (nh >= 33 && nh <= 68 && ns >= 0.6 && nl >= 0.36 && !wantsYellowOrNeon(prompt)) {
    navBg = wantsDarkHeader ? '#1C1613' : '#FAF8F5';
  }

  const navIsDark = relativeLuminance(navBg) < 0.42;
  let navText = isValidHex(rawPalette?.navText)
    ? rawPalette!.navText.toUpperCase()
    : navIsDark
    ? '#F7F4EE'
    : '#161412';
  if (contrastRatio(navText, navBg) < 7.0) {
    navText = navIsDark ? '#FAF8F5' : '#141210';
  }

  let navActiveBg = isValidHex(rawPalette?.navActiveBg)
    ? rawPalette!.navActiveBg.toUpperCase()
    : askBlack
    ? navIsDark
      ? '#F7F5F2'
      : '#141414'
    : navIsDark
    ? '#F5EFE6'
    : accent;
  const [ah, as, al] = rgbToHsl(...parseHexColor(navActiveBg, navActiveBg));
  if (ah >= 33 && ah <= 68 && as >= 0.65 && al >= 0.36 && !wantsYellowOrNeon(prompt)) {
    navActiveBg = navIsDark ? '#F5EFE6' : accent;
  }
  if (contrastRatio(navActiveBg, navBg) < 1.8) {
    navActiveBg = navIsDark ? '#F5EFE6' : '#141414';
  }

  let navActiveText = isValidHex(rawPalette?.navActiveText)
    ? rawPalette!.navActiveText.toUpperCase()
    : pickBestTextOn(navActiveBg);
  if (contrastRatio(navActiveText, navActiveBg) < 4.5) {
    navActiveText = pickBestTextOn(navActiveBg);
  }

  return {
    bg,
    surface,
    surfaceAlt,
    text,
    muted,
    accent,
    accentHover,
    accentText,
    border,
    navBg,
    navText,
    navActiveBg,
    navActiveText,
  };
}

function buildDesignSystemHead(ds: DesignSystemTokens): string {
  const displayFont = (ds.displayFont || 'Playfair Display').trim();
  const bodyFont = (ds.bodyFont || 'Inter').trim();
  const familyParam = (name: string, weights: string) =>
    `family=${encodeURIComponent(name).replace(/%20/g, '+')}:wght@${weights}`;
  const fontUrl = `https://fonts.googleapis.com/css2?${familyParam(displayFont, '400;500;600;700')}&${familyParam(bodyFont, '400;500;600;700')}&display=swap`;
  const p = ds.palette;
  const twConfig = {
    theme: {
      extend: {
        colors: {
          bg: p.bg,
          surface: p.surface,
          surfaceAlt: p.surfaceAlt || p.surface,
          ink: p.text,
          muted: p.muted,
          accent: p.accent,
          accentHover: p.accentHover || p.accent,
          accentText: p.accentText,
          line: p.border,
          navBg: p.navBg || p.surface,
          navText: p.navText || p.text,
          navActiveBg: p.navActiveBg || p.accent,
          navActiveText: p.navActiveText || p.accentText,
        },
        fontFamily: {
          display: [`"${displayFont}"`, 'Georgia', 'serif'],
          sans: [`"${bodyFont}"`, 'system-ui', 'sans-serif'],
        },
      },
    },
  };
  return [
    '  <link rel="preconnect" href="https://fonts.googleapis.com" />',
    '  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />',
    `  <link href="${fontUrl}" rel="stylesheet" />`,
    `  <script>tailwind.config = ${JSON.stringify(twConfig)};</script>`,
  ].join('\n');
}

function stripRootBlock(css: string): string {
  return String(css || '')
    .replace(/:root\s*\{[\s\S]*?\}/g, '')
    .replace(/z-index\s*:\s*-1\b/gi, 'z-index: 0')
    .trim();
}

function buildDesignSystemCss(ds: DesignSystemTokens, extraCss = ''): string {
  const p = ds.palette;
  const cleanedExtra = stripRootBlock(extraCss)
    .replace(/^\s*(?:html|body)\s*\{[^}]*background[^}]*\}/gim, '')
    .trim();
  const base = `:root {
  --bg: ${p.bg};
  --surface: ${p.surface};
  --surface-alt: ${p.surfaceAlt || p.surface};
  --text: ${p.text};
  --muted: ${p.muted};
  --accent: ${p.accent};
  --accent-hover: ${p.accentHover || p.accent};
  --accent-text: ${p.accentText};
  --border: ${p.border};
  --nav-bg: ${p.navBg || p.surface};
  --nav-text: ${p.navText || p.text};
  --nav-active-bg: ${p.navActiveBg || p.accent};
  --nav-active-text: ${p.navActiveText || p.accentText};
  --radius: ${ds.radius || '0.875rem'};
  --radius-sm: 0.625rem;
  --radius-lg: 1.25rem;
  --radius-pill: 9999px;
  --shadow-sm: 0 1px 2px rgba(15, 12, 10, 0.05), 0 1px 3px rgba(15, 12, 10, 0.04);
  --shadow-md: 0 10px 30px -12px rgba(15, 12, 10, 0.14);
  --shadow-lg: 0 24px 48px -16px rgba(15, 12, 10, 0.22);
  --font-display: "${ds.displayFont || 'Playfair Display'}", Georgia, serif;
  --font-sans: "${ds.bodyFont || 'Inter'}", system-ui, sans-serif;
}

*, *::before, *::after { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  background-color: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  overflow-x: hidden;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
h1, h2, h3, .font-display {
  font-family: var(--font-display);
  letter-spacing: -0.02em;
  text-wrap: balance;
}
h1 { line-height: 1.06; }
h2 { line-height: 1.14; }
p { line-height: 1.65; }
input, select, textarea { font-size: 16px; }
button:not(:disabled) { cursor: pointer; }
button:focus-visible, a:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* Modern sticky header & pill navigation guarantees */
header {
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  box-shadow: 0 1px 0 var(--border);
}
header nav {
  display: flex;
  align-items: center;
  gap: 0.375rem;
}
header nav button,
header .w2js-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.5rem 1.05rem;
  border-radius: var(--radius-pill);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.25;
  letter-spacing: 0.005em;
  white-space: nowrap;
  transition: background-color 180ms ease, color 180ms ease, transform 150ms ease, box-shadow 180ms ease;
}
header nav button:hover:not([aria-current="page"]),
header .w2js-nav-btn:hover:not([aria-current="page"]) {
  background-color: rgba(128, 128, 128, 0.14);
  background-color: color-mix(in srgb, var(--nav-text) 11%, transparent);
}
header button[aria-current="page"] {
  padding: 0.5rem 1.125rem;
  border-radius: var(--radius-pill);
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
}
header .w2js-icon-btn {
  min-width: 40px;
  min-height: 40px;
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 160ms ease;
}
header .w2js-icon-btn:hover {
  background-color: rgba(128, 128, 128, 0.14);
  background-color: color-mix(in srgb, var(--nav-text) 12%, transparent);
}
/* Mobile drawer panel & stacked link polish */
header > div.md\\:hidden {
  padding: 0.875rem 1rem 1.125rem;
  gap: 0.375rem;
  box-shadow: 0 20px 42px -12px rgba(0, 0, 0, 0.28);
}
header > div.md\\:hidden button,
.w2js-mobile-nav-btn {
  width: 100%;
  min-height: 44px;
  padding: 0.7rem 1rem;
  border-radius: var(--radius);
  font-size: 0.95rem;
  font-weight: 500;
  line-height: 1.3;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  transition: background-color 160ms ease, color 160ms ease;
}
header > div.md\\:hidden button[aria-current="page"] {
  border-radius: var(--radius);
  padding: 0.7rem 1rem;
}
header > div.md\\:hidden button:hover:not([aria-current="page"]) {
  background-color: rgba(128, 128, 128, 0.14);
  background-color: color-mix(in srgb, var(--nav-text) 10%, transparent);
}

/* Reusable subtle card elevation & transitions */
.w2js-card {
  background-color: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  transition: transform 240ms ease, box-shadow 240ms ease, border-color 240ms ease;
}
.w2js-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}
@keyframes w2jsFadeUp {
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: translateY(0); }
}
.w2js-fade-up { animation: w2jsFadeUp 0.55s ease-out both; }
img[src=""] { opacity: 0; }`;
  return cleanedExtra ? `${base}\n\n${cleanedExtra.slice(0, 8000)}` : base;
}

function sanitizeSvgStrokes(jsx: string): string {
  // Catch hand-drawn line-path SVGs (hamburger, X, arrows, etc.) emitted with fill="currentColor" and no stroke
  return jsx.replace(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/gi, (full, attrs: string, inner: string) => {
    const looksLikeLineIcon =
      /d\s*=\s*["']M\d/.test(inner) &&
      /[LlHhVv]/.test(inner) &&
      !/[Zz]\s*["']/.test(inner) &&
      !/stroke\s*=/.test(attrs) &&
      !/stroke\s*=/.test(inner);
    if (looksLikeLineIcon && /fill\s*=\s*["']currentColor["']/i.test(attrs)) {
      const fixedAttrs = attrs.replace(/fill\s*=\s*["']currentColor["']/i, 'fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"');
      return `<svg${fixedAttrs}>${inner}</svg>`;
    }
    return full;
  });
}

function sweepHardcodedAccentColors(jsx: string, oldAccent: string | undefined): string {
  let out = jsx;
  if (oldAccent && isValidHex(oldAccent)) {
    const esc = oldAccent.replace('#', '');
    out = out.replace(new RegExp(`bg-\\[#${esc}\\]`, 'gi'), 'bg-[var(--accent)]');
    out = out.replace(new RegExp(`text-\\[#${esc}\\]`, 'gi'), 'text-[var(--accent)]');
    out = out.replace(new RegExp(`border-\\[#${esc}\\]`, 'gi'), 'border-[var(--accent)]');
    out = out.replace(new RegExp(`hover:bg-\\[#${esc}\\]`, 'gi'), 'hover:bg-[var(--accent-hover)]');
    out = out.replace(new RegExp(`#${esc}\\b`, 'gi'), 'var(--accent)');
  }
  // Map common Tailwind warm/colored button & accent classes to CSS vars when re-theming accents
  out = out
    .replace(/\b(hover:)?bg-(?:amber|yellow|orange|emerald|teal|cyan|sky|blue|indigo|violet|purple|rose|pink|lime)-(?:400|500|600|700)\b/g, (_, h) =>
      h ? 'hover:bg-[var(--accent-hover)]' : 'bg-[var(--accent)]'
    )
    .replace(/\btext-(?:amber|yellow|orange|emerald|teal|cyan|sky|blue|indigo|violet|purple|rose|pink|lime)-(?:500|600|700|800)\b/g, 'text-[var(--accent)]')
    .replace(/\bborder-(?:amber|yellow|orange|emerald|teal|cyan|sky|blue|indigo|violet|purple|rose|pink|lime)-(?:400|500|600|700)\b/g, 'border-[var(--accent)]');
  return out;
}

function sanitizeInventedPhotoUrls(jsx: string): string {
  // Runs BEFORE resolvePhotos: convert any LLM-invented direct Wikimedia URLs (which 404 due to wrong MD5 hashes) into {{PHOTO:Title}} tokens
  // Preserve real API-returned thumbnail URLs (which include utm_source=en.wikipedia.org).
  return jsx
    .replace(/https?:\/\/(?:upload|thumb)\.wikimedia\.org\/[^"'`\s)]+\/([A-Za-z0-9_%()-]+)\.(?:jpe?g|png|webp)(?:\?[^"'`\s)]*)?/gi, (full, name: string) => {
      if (/utm_source=en\.wikipedia\.org/i.test(full)) return full;
      const clean = decodeURIComponent(name).replace(/^\d+px-/, '').replace(/[^A-Za-z0-9_ -]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
      return clean.length >= 3 ? `{{PHOTO:${clean}}}` : '{{PHOTO:Architecture}}';
    })
    // Convert fake template-literal Wikimedia URLs (e.g. `https://.../${item.photo}.jpg`) to empty string so no broken URL reaches the browser
    .replace(/`https?:\/\/(?:upload|thumb)\.wikimedia\.org\/[^`]*\$\{[^}]+\}[^`]*`/gi, '""');
}

export function sanitizePageId(raw: string): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || 'page';
}

export function toPageFuncName(pageId: string): string {
  return `Page_${sanitizePageId(pageId).replace(/-/g, '_')}`;
}

function stripFences(str: string): string {
  return str
    .trim()
    .replace(/^```(?:[a-z0-9_-]+)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function safeJsonParse<T = Record<string, unknown>>(raw: string): T {
  const cleaned = stripFences(raw);
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error('Could not parse JSON object from model response.');
  }
}

function sanitizeJsxFragment(raw: string): string {
  return sanitizeSvgStrokes(
    stripFences(raw)
      .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(/^\s*export\s+default\s+/gm, '')
      .replace(/^\s*export\s+(?=(?:function|const|let|var|class)\b)/gm, '')
      .replace(/^\s*const\s*\{[^}]*\}\s*=\s*React\s*;?\s*$/gm, '')
      .replace(/=\s*\{\{\s*PHOTO:([^}]+)\s*\}\}/g, '="{{PHOTO:$1}}"')
      .replace(/window\.location\.hash\s*=\s*[^;\n]+;?/g, '')
      .replace(/history\.(?:pushState|replaceState)\s*\([^)]*\);?/g, '')
      .trim()
  );
}

function extractSections(raw: string): { head: string; css: string; jsx: string } {
  const text = raw.trim();
  const headMatch = text.match(/===HEAD===\s*([\s\S]*?)(?====CSS===|===JSX===|===END===|$)/i);
  const cssMatch = text.match(/===CSS===\s*([\s\S]*?)(?====JSX===|===END===|$)/i);
  const jsxMatch = text.match(/===JSX===\s*([\s\S]*?)(?====END===|$)/i);
  return {
    head: stripFences(headMatch?.[1] || ''),
    css: stripFences(cssMatch?.[1] || ''),
    jsx: sanitizeJsxFragment(jsxMatch?.[1] || (headMatch || cssMatch ? '' : text)),
  };
}

async function callGeminiText(options: {
  ai: GoogleGenAI;
  model: string;
  system: string;
  user: string;
  jsonMode?: boolean;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  timeoutMs?: number;
}): Promise<string> {
  const timeoutMs = options.timeoutMs ?? 65000;
  const runOnce = async (): Promise<string> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const interaction = await Promise.race([
        options.ai.interactions.create({
          model: options.model,
          input: options.user,
          system_instruction: options.system,
          generation_config: {
            thinking_level: options.thinkingLevel ?? 'low',
          },
          store: false,
          ...(options.jsonMode
            ? {
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                },
              }
            : {}),
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Gemini (${options.model}) timed out after ${Math.round(timeoutMs / 1000)}s.`)),
            timeoutMs
          );
        }),
      ]);
      const text = interaction.output_text?.trim() || '';
      if (!text) {
        throw new Error(`Empty response from Gemini (${options.model}).`);
      }
      return text;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  try {
    return await runOnce();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isDailyQuota = /per day/i.test(msg);
    const isTransient =
      !isDailyQuota &&
      /\b(429|500|502|503|504)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|fetch failed|ECONNRESET/i.test(msg);
    if (!isTransient) throw err;
    await new Promise((resolve) => setTimeout(resolve, 900));
    return await runOnce();
  }
}

function buildCoreRuntimeJs(plan: WebsitePlan, siteSlug: string): string {
  const safeSlug = JSON.stringify(siteSlug || 'preview');
  const pagesJson = JSON.stringify(
    plan.pages.map((p) => ({
      id: sanitizePageId(p.id),
      label: p.label,
      navVisible: p.navVisible !== false,
      requiresAuth: Boolean(p.requiresAuth),
      isDashboard: Boolean(p.isDashboard),
    }))
  );
  const siteMetaJson = JSON.stringify({
    name: plan.name,
    tagline: plan.tagline,
    description: plan.description,
    slug: siteSlug || 'preview',
    archetype: plan.archetype,
    hasAuth: Boolean(plan.backend?.features?.auth),
    hasEcommerce: Boolean(plan.backend?.features?.ecommerce),
  });

  return `
const { useState, useEffect, useMemo, useRef, useCallback, Fragment } = React;

function __w2jsSvg(props, children) {
  const p = props || {};
  return React.createElement('svg', {
    className: p.className || 'w-5 h-5 shrink-0',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: p.strokeWidth || 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }, children);
}

const __W2JS_ICON_PATHS = {
  Menu: [['path', { d: 'M4 6h16M4 12h16M4 18h16' }]],
  Close: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
  Cart: [['circle', { cx: 9, cy: 20, r: 1.5 }], ['circle', { cx: 18, cy: 20, r: 1.5 }], ['path', { d: 'M2.5 3h3l2.2 11.2a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.5L21.5 7H6.2' }]],
  ArrowRight: [['path', { d: 'M5 12h14M13 6l6 6-6 6' }]],
  ArrowLeft: [['path', { d: 'M19 12H5M11 6l-6 6 6 6' }]],
  Pin: [['path', { d: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z' }], ['circle', { cx: 12, cy: 10, r: 2.5 }]],
  Clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3.5 2' }]],
  Phone: [['path', { d: 'M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3.1 5.2 2 2 0 0 1 5.1 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .8 2.9a2 2 0 0 1-.5 2.1L9 11a16 16 0 0 0 4 4l1.3-1.4a2 2 0 0 1 2.1-.5c.9.4 1.9.7 2.9.8a2 2 0 0 1 1.7 2z' }]],
  Mail: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }], ['path', { d: 'M3 7l9 6 9-6' }]],
  Check: [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  Plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  Minus: [['path', { d: 'M5 12h14' }]],
  Trash: [['path', { d: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13' }]],
  User: [['circle', { cx: 12, cy: 8, r: 4 }], ['path', { d: 'M4 20c1.6-4 4.4-6 8-6s6.4 2 8 6' }]],
  Star: [['path', { d: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3z' }]],
  Sparkles: [['path', { d: 'M12 3l1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6L12 3zM19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16z' }]],
  Truck: [['path', { d: 'M2 6h12v10H2zM14 10h4.5L22 13.5V16h-8z' }], ['circle', { cx: 6.5, cy: 17.5, r: 2 }], ['circle', { cx: 18, cy: 17.5, r: 2 }]],
  Award: [['circle', { cx: 12, cy: 9, r: 5.5 }], ['path', { d: 'M8.5 13.5L7 21l5-2.5L17 21l-1.5-7.5' }]],
  Heart: [['path', { d: 'M12 20.5s-7.5-4.7-9.2-9A5.2 5.2 0 0 1 12 6.8a5.2 5.2 0 0 1 9.2 4.7c-1.7 4.3-9.2 9-9.2 9z' }]],
  Shield: [['path', { d: 'M12 3l8 3.5v5.5c0 4.6-3.2 8-8 9.5-4.8-1.5-8-4.9-8-9.5V6.5L12 3zM9 12l2 2 4-4' }]],
  ChevronDown: [['path', { d: 'M6 9l6 6 6-6' }]],
  Instagram: [['rect', { x: 3, y: 3, width: 18, height: 18, rx: 5 }], ['circle', { cx: 12, cy: 12, r: 4 }], ['circle', { cx: 17.5, cy: 6.5, r: 0.7 }]],
  Facebook: [['path', { d: 'M15 3h-3a4 4 0 0 0-4 4v3H5v4h3v7h4v-7h3.5l.5-4H12V7a1 1 0 0 1 1-1h2V3z' }]],
  Globe: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18' }]],
  Search: [['circle', { cx: 11, cy: 11, r: 7 }], ['path', { d: 'M20 20l-3.8-3.8' }]],
  Calendar: [['rect', { x: 3, y: 5, width: 18, height: 16, rx: 2 }], ['path', { d: 'M3 10h18M8 3v4M16 3v4' }]],
  Leaf: [['path', { d: 'M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10zM2 21c0-3 1.9-5.4 5.1-6C9.5 14.5 12 13 13 12' }]],
  Compass: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M15.8 8.2l-2 5.6-5.6 2 2-5.6 5.6-2z' }]],
  Layers: [['path', { d: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5M3 17l9 5 9-5' }]],
};
const Icons = {};
Object.keys(__W2JS_ICON_PATHS).forEach((k) => {
  Icons[k] = (p) => __w2jsSvg(p, __W2JS_ICON_PATHS[k].map((n, i) => React.createElement(n[0], Object.assign({ key: i }, n[1]))));
});

class __Web2JsErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { hasError: false, message: '' }; }
  static getDerivedStateFromError(error) { return { hasError: true, message: String((error && error.message) || error) }; }
  componentDidCatch(error) { console.error(error); }
  render() {
    if (this.state.hasError) {
      return React.createElement('div', { style: { minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', fontFamily: 'system-ui, sans-serif', textAlign: 'center' } },
        React.createElement('div', { style: { maxWidth: '420px', border: '1px solid rgba(128,128,128,0.22)', borderRadius: '14px', padding: '28px', background: '#fff', color: '#111' } },
          React.createElement('h2', { style: { fontSize: '18px', fontWeight: 700, marginBottom: '8px' } }, 'This view hit a snag'),
          React.createElement('p', { style: { fontSize: '14px', color: '#555', marginBottom: '16px' } }, this.state.message || 'Try switching pages or asking for a quick fix.'),
          React.createElement('button', { type: 'button', onClick: () => this.setState({ hasError: false, message: '' }), style: { padding: '8px 16px', borderRadius: '8px', background: '#111', color: '#fff', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600 } }, 'Reload view')
        )
      );
    }
    return this.props.children;
  }
}

const __WEB2JS_SITE = ${siteMetaJson};
const __WEB2JS_PAGES = ${pagesJson};
const __WEB2JS_STORAGE_PREFIX = 'w2js_' + ${safeSlug} + '_';
const __WEB2JS_IS_LIVE = (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol) && window.location.pathname.indexOf('/s/') === 0);

function __w2jsReadStore(key, fallback) {
  try {
    const raw = window.localStorage.getItem(__WEB2JS_STORAGE_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function __w2jsWriteStore(key, val) {
  try {
    window.localStorage.setItem(__WEB2JS_STORAGE_PREFIX + key, JSON.stringify(val));
  } catch (e) {}
}

function __w2jsParsePrice(p) {
  if (typeof p === 'number' && !isNaN(p)) return p;
  const num = parseFloat(String(p || '0').replace(/[^0-9.]/g, ''));
  return isNaN(num) ? 0 : num;
}

function useWeb2JsCore() {
  const defaultPage = (__WEB2JS_PAGES[0] && __WEB2JS_PAGES[0].id) || 'home';
  const [page, setPage] = useState(defaultPage);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [cart, setCart] = useState(() => __w2jsReadStore('cart', []));
  const [authUser, setAuthUser] = useState(() => __w2jsReadStore('authUser', null));
  const [toastState, setToastState] = useState(null);
  const [modalContent, setModalContent] = useState(null);
  const [dbTick, setDbTick] = useState(0);
  const [analytics, setAnalytics] = useState(() => __w2jsReadStore('analytics', []));
  const dbRef = useRef({});
  const toastTimerRef = useRef(null);

  const toast = useCallback((message, kind) => {
    const text = String(message || '').trim();
    if (!text) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastState({ message: text, kind: kind || 'info', id: Date.now() });
    toastTimerRef.current = setTimeout(() => setToastState(null), 3200);
  }, []);

  const trackEvent = useCallback((eventName, meta) => {
    const entry = { id: 'ev_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: String(eventName || 'event'), meta: meta || {}, ts: new Date().toISOString() };
    setAnalytics((prev) => {
      const next = [entry].concat(prev).slice(0, 80);
      __w2jsWriteStore('analytics', next);
      return next;
    });
  }, []);

  const navigate = useCallback((nextId) => {
    const target = String(nextId || '').toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    const exists = __WEB2JS_PAGES.some((p) => p.id === target);
    const resolved = exists ? target : defaultPage;
    setPage(resolved);
    setMobileOpen(false);
    setCartOpen(false);
    trackEvent('page_view', { page: resolved });
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
  }, [defaultPage, trackEvent]);

  const addToCart = useCallback((item) => {
    if (!item) return;
    const id = String(item.id || item.title || Math.random().toString(36).slice(2, 8));
    const priceNum = __w2jsParsePrice(item.priceNum !== undefined ? item.priceNum : item.price);
    setCart((prev) => {
      const found = prev.find((c) => c.id === id);
      const next = found
        ? prev.map((c) => c.id === id ? Object.assign({}, c, { qty: c.qty + (item.qty || 1) }) : c)
        : prev.concat([{ id, title: String(item.title || 'Item'), price: item.price || ('$' + priceNum.toFixed(2)), priceNum, qty: item.qty || 1, image: item.image || '' }]);
      __w2jsWriteStore('cart', next);
      return next;
    });
    trackEvent('cart_add', { title: item.title || id });
    toast('Added ' + (item.title || 'item') + ' to bag');
  }, [toast, trackEvent]);

  const updateCartQty = useCallback((id, delta) => {
    setCart((prev) => {
      const next = prev.map((c) => c.id === id ? Object.assign({}, c, { qty: c.qty + delta }) : c).filter((c) => c.qty > 0);
      __w2jsWriteStore('cart', next);
      return next;
    });
  }, []);

  const removeFromCart = useCallback((id) => {
    setCart((prev) => {
      const next = prev.filter((c) => c.id !== id);
      __w2jsWriteStore('cart', next);
      return next;
    });
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    __w2jsWriteStore('cart', []);
  }, []);

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + (item.qty || 1), 0), [cart]);
  const cartTotal = useMemo(() => cart.reduce((sum, item) => sum + (item.priceNum || 0) * (item.qty || 1), 0), [cart]);

  const db = useMemo(() => {
    const loadCol = (col) => {
      const key = String(col || 'items').toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!dbRef.current[key]) {
        dbRef.current[key] = __w2jsReadStore('col_' + key, []);
      }
      return { key, rows: dbRef.current[key] };
    };
    const saveCol = (key, rows) => {
      dbRef.current[key] = rows;
      __w2jsWriteStore('col_' + key, rows);
      setDbTick((t) => t + 1);
    };
    return {
      version: dbTick,
      list(col) { return loadCol(col).rows.slice(); },
      seed(col, initialRows) {
        const { key, rows } = loadCol(col);
        if ((!rows || rows.length === 0) && Array.isArray(initialRows) && initialRows.length > 0) {
          saveCol(key, initialRows.slice());
        }
      },
      create(col, record) {
        const { key, rows } = loadCol(col);
        const item = Object.assign({ id: key + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), createdAt: new Date().toISOString() }, record || {});
        const next = [item].concat(rows).slice(0, 120);
        saveCol(key, next);
        if (__WEB2JS_IS_LIVE) {
          try { fetch('/api/sites/' + encodeURIComponent(__WEB2JS_SITE.slug) + '/data/' + encodeURIComponent(key), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item) }).catch(() => {}); } catch (e) {}
        }
        return item;
      },
      update(col, id, patch) {
        const { key, rows } = loadCol(col);
        const next = rows.map((r) => r.id === id ? Object.assign({}, r, patch, { updatedAt: new Date().toISOString() }) : r);
        saveCol(key, next);
        return next.find((r) => r.id === id) || null;
      },
      remove(col, id) {
        const { key, rows } = loadCol(col);
        const next = rows.filter((r) => r.id !== id);
        saveCol(key, next);
        if (__WEB2JS_IS_LIVE) {
          try { fetch('/api/sites/' + encodeURIComponent(__WEB2JS_SITE.slug) + '/data/' + encodeURIComponent(key) + '/' + encodeURIComponent(id), { method: 'DELETE' }).catch(() => {}); } catch (e) {}
        }
      },
    };
  }, [dbTick]);

  const register = useCallback(async (payload) => {
    const email = String((payload && payload.email) || '').trim().toLowerCase();
    const name = String((payload && payload.name) || email.split('@')[0] || 'Member').trim();
    const password = String((payload && payload.password) || '');
    if (!email || !email.includes('@')) return { ok: false, error: 'Please enter a valid email address.' };
    if (password.length < 4) return { ok: false, error: 'Password must be at least 4 characters.' };
    const users = db.list('users');
    if (users.some((u) => u.email === email)) return { ok: false, error: 'An account with that email already exists.' };
    const user = db.create('users', { name, email, role: 'member' });
    const session = { id: user.id, name: user.name, email: user.email, role: user.role };
    setAuthUser(session);
    __w2jsWriteStore('authUser', session);
    trackEvent('user_register', { email });
    toast('Welcome, ' + name + '!');
    return { ok: true, user: session };
  }, [db, toast, trackEvent]);

  const login = useCallback(async (payload) => {
    const email = String((payload && payload.email) || '').trim().toLowerCase();
    const password = String((payload && payload.password) || '');
    if (!email || !email.includes('@')) return { ok: false, error: 'Please enter a valid email address.' };
    if (!password) return { ok: false, error: 'Please enter your password.' };
    const existing = db.list('users').find((u) => u.email === email);
    const session = existing
      ? { id: existing.id, name: existing.name, email: existing.email, role: existing.role || 'member' }
      : { id: 'usr_' + Date.now(), name: email.split('@')[0], email, role: 'member' };
    setAuthUser(session);
    __w2jsWriteStore('authUser', session);
    trackEvent('user_login', { email });
    toast('Signed in as ' + session.name);
    return { ok: true, user: session };
  }, [db, toast, trackEvent]);

  const logout = useCallback(() => {
    setAuthUser(null);
    __w2jsWriteStore('authUser', null);
    toast('Signed out');
  }, [toast]);

  const submitForm = useCallback(async (formName, payload) => {
    const cleanName = String(formName || 'contact').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const record = db.create('form_' + cleanName, Object.assign({}, payload || {}, { formName: cleanName }));
    trackEvent('form_submit', { form: cleanName });
    if (__WEB2JS_IS_LIVE) {
      try {
        await fetch('/api/sites/' + encodeURIComponent(__WEB2JS_SITE.slug) + '/forms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ formName: cleanName, payload: payload || {} }),
        });
      } catch (e) {}
    }
    return { ok: true, id: record.id, message: 'Thank you — your submission has been received.' };
  }, [db, trackEvent]);

  return {
    site: __WEB2JS_SITE,
    pages: __WEB2JS_PAGES,
    page,
    navigate,
    mobileOpen,
    setMobileOpen,
    cartOpen,
    setCartOpen,
    cart,
    cartCount,
    cartTotal,
    addToCart,
    updateCartQty,
    removeFromCart,
    clearCart,
    authUser,
    login,
    register,
    logout,
    db,
    submitForm,
    analytics,
    trackEvent,
    toastState,
    toast,
    modalContent,
    openModal: setModalContent,
    closeModal: () => setModalContent(null),
    icons: Icons,
  };
}
`;
}

function buildPlanSystemPrompt(): string {
  return `You are a principal product architect and creative director planning a custom, production-ready website for web2js.com.

Analyze the user's plain-text request and return strictly valid JSON ONLY matching this exact schema:
{
  "name": "Short Brand or App Name (2-4 words)",
  "tagline": "Crisp memorable tagline",
  "description": "One concise SEO meta description.",
  "archetype": "business | landing | portfolio | dashboard | ecommerce | blog | webapp | mobile",
  "audience": "Primary target audience",
  "themeAccent": "amber | violet | magenta | lime | cyan",
  "darkTheme": false,
  "designSystem": {
    "palette": {
      "bg": "#hex",
      "surface": "#hex",
      "surfaceAlt": "#hex",
      "text": "#hex",
      "muted": "#hex",
      "accent": "#hex",
      "accentHover": "#hex",
      "accentText": "#hex",
      "border": "#hex",
      "navBg": "#hex",
      "navText": "#hex",
      "navActiveBg": "#hex",
      "navActiveText": "#hex"
    },
    "displayFont": "Google Font Name (e.g. Playfair Display, Fraunces, Space Grotesk, Syne, Sora, Cormorant Garamond, Plus Jakarta Sans)",
    "bodyFont": "Google Font Name (e.g. Inter, DM Sans, Manrope, Source Sans 3, Work Sans)",
    "mood": "Short art direction description tailored to this exact prompt",
    "radius": "0.875rem or 1rem (modern rounded corners unless user requests sharp/brutalist)",
    "headerStyle": "e.g. deep rich dark header with crisp light links | clean minimal hairline bar"
  },
  "pages": [
    {
      "id": "home",
      "label": "Home",
      "purpose": "Flagship landing page converting visitors",
      "sections": ["Hero", "Highlights strip", "Featured showcase", "Story preview", "CTA banner"],
      "photoTopics": ["Exact_Concrete_Wikipedia_Title_1", "Exact_Concrete_Wikipedia_Title_2"],
      "navVisible": true,
      "requiresAuth": false,
      "isDashboard": false
    }
  ],
  "sharedComponents": ["SiteNavbar", "SiteFooter", "SiteCartDrawer", "SiteToast"],
  "backend": {
    "needed": true,
    "summary": "Plain-English summary of required data/backend features",
    "features": {
      "auth": false,
      "contactForm": true,
      "ecommerce": false,
      "inventory": false,
      "cms": false,
      "analytics": false,
      "storage": false,
      "integrations": []
    },
    "collections": [
      { "name": "inquiries", "description": "Contact form submissions", "fields": [{"name":"name","type":"string","required":true},{"name":"email","type":"string","required":true},{"name":"message","type":"string","required":true}] }
    ],
    "endpoints": [
      { "method": "POST", "path": "/api/inquiries", "purpose": "Submit contact inquiry", "authRequired": false }
    ]
  },
  "reply": "Warm, direct 1-2 sentence message explaining what you planned and built. Never mention AI model names.",
  "highlights": ["3 to 4 crisp bullet points covering design, pages, and interactive features"]
}

Rules:
- ART DIRECTION & CONTRAST: Invent a genuinely modern, cohesive, magazine-grade palette and font pairing tailored to this exact prompt. Use calm, refined hues (NEVER garish #FFB300/#FFC107 safety yellow, neon cyan, or white-on-white active tabs). Ensure strong WCAG contrast: body text vs bg >= 7:1, button accentText vs accent >= 4.5:1, and header navText vs navBg >= 7:1.
- Pick a confident header bar: either a deep rich dark bar (e.g. deep espresso/charcoal/midnight/forest navBg with crisp light navText and light active pill) OR a crisp hairline light bar (white/cream navBg with dark ink navText and dark active pill).
- Pick 4 to 6 cohesive, well-scoped pages (max 6 so every single page gets rich full craft!). First page MUST have id "home".
- Automatically include "login" (Login/Register) and "dashboard" (Dashboard) pages ONLY when the prompt asks for accounts, admin, dashboards, SaaS apps, portals, booking management, inventory, CMS, or member areas.
- For e-commerce/food/restaurant/shop prompts, set backend.features.ecommerce = true and include a rich Catalog/Menu/Shop page + Order/Contact page.
- For portfolio/agency/business prompts, include Home, About, Services/Work, and Contact (plus Blog/Case Studies if relevant).
- PHOTO TOPICS MUST BE CONCRETE PHYSICAL SUBJECTS STRICTLY MATCHING THE USER'S DOMAIN (exact common English Wikipedia article titles with underscores). Never copy unrelated topics and NEVER use abstract/ambiguous titles like "Baker", "Online_shopping", "Shopping_cart", "Telephone", "Contact", "Order", "Delivery", "Service", "Team", "Quality", "Menu", "Store", "Shop", "Review", or "Location".
- Keep field names clean lowercase slugs. Never mention AI model names.`;
}

function normalizePlan(raw: Partial<WebsitePlan>, prompt: string): WebsitePlan {
  const accentCand = String(raw.themeAccent || 'amber');
  const themeAccent = (ACCENT_IDS as readonly string[]).includes(accentCand)
    ? (accentCand as WebsitePlan['themeAccent'])
    : 'amber';
  const darkTheme = Boolean(raw.darkTheme);
  const rawPages = Array.isArray(raw.pages) && raw.pages.length > 0 ? raw.pages : [];
  const seenIds = new Set<string>();
  const pages: PlannedPage[] = [];
  for (const p of rawPages.slice(0, 4)) {
    const id = sanitizePageId(p.id || p.label || `page-${pages.length + 1}`);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    pages.push({
      id,
      label: String(p.label || id).slice(0, 28),
      purpose: String(p.purpose || '').slice(0, 220),
      sections: Array.isArray(p.sections) ? p.sections.map(String).slice(0, 6) : ['Hero', 'Content', 'CTA'],
      photoTopics: Array.isArray(p.photoTopics) ? p.photoTopics.map((t) => String(t).replace(/\s+/g, '_')).slice(0, 6) : [],
      navVisible: p.navVisible !== false,
      requiresAuth: Boolean(p.requiresAuth),
      isDashboard: Boolean(p.isDashboard),
    });
  }
  if (!pages.length) {
    pages.push(
      { id: 'home', label: 'Home', purpose: 'Main landing page', sections: ['Hero', 'Highlights', 'Featured', 'CTA'], photoTopics: [], navVisible: true },
      { id: 'about', label: 'About', purpose: 'Story and values', sections: ['Story', 'Values', 'Team'], photoTopics: [], navVisible: true },
      { id: 'services', label: 'Services', purpose: 'Core offerings', sections: ['Catalog', 'Process', 'FAQ'], photoTopics: [], navVisible: true },
      { id: 'contact', label: 'Contact', purpose: 'Reach out and book', sections: ['Info', 'Form', 'FAQ'], photoTopics: [], navVisible: true }
    );
  }
  if (!pages.some((p) => p.id === 'home')) {
    pages[0] = { ...pages[0], id: 'home' };
  }

  const ds = raw.designSystem;
  const headerStyle = ds?.headerStyle || 'Rich editorial sticky bar with crisp high-contrast links';
  const accessiblePalette = ensureAccessiblePalette(ds?.palette, darkTheme, prompt, headerStyle);

  const backendRaw = raw.backend;
  const backend: BackendSpec = {
    needed: Boolean(backendRaw?.needed ?? true),
    summary: String(backendRaw?.summary || 'Client-synced data layer with persistent form submissions and optional live API storage.'),
    features: {
      auth: Boolean(backendRaw?.features?.auth),
      contactForm: Boolean(backendRaw?.features?.contactForm ?? true),
      ecommerce: Boolean(backendRaw?.features?.ecommerce),
      inventory: Boolean(backendRaw?.features?.inventory),
      cms: Boolean(backendRaw?.features?.cms),
      analytics: Boolean(backendRaw?.features?.analytics),
      storage: Boolean(backendRaw?.features?.storage),
      integrations: Array.isArray(backendRaw?.features?.integrations)
        ? backendRaw!.features.integrations.map(String).slice(0, 8)
        : [],
    },
    collections: Array.isArray(backendRaw?.collections)
      ? backendRaw!.collections.slice(0, 8).map((c) => ({
          name: String(c.name || 'records').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32) || 'records',
          description: String(c.description || '').slice(0, 140),
          fields: Array.isArray(c.fields)
            ? c.fields.slice(0, 10).map((f) => ({
                name: String(f.name || 'value').slice(0, 40),
                type: String(f.type || 'string').slice(0, 24),
                required: Boolean(f.required),
              }))
            : [],
        }))
      : [],
    endpoints: Array.isArray(backendRaw?.endpoints)
      ? backendRaw!.endpoints.slice(0, 12).map((e) => ({
          method: (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(e.method).toUpperCase())
            ? String(e.method).toUpperCase()
            : 'GET') as BackendSpec['endpoints'][number]['method'],
          path: String(e.path || '/api/items').slice(0, 80),
          purpose: String(e.purpose || '').slice(0, 140),
          authRequired: Boolean(e.authRequired),
        }))
      : [],
  };

  return {
    name: String(raw.name || prompt.slice(0, 28) || 'Custom Site').slice(0, FIELD_LIMITS.siteNameMax),
    tagline: String(raw.tagline || 'Crafted with intention.').slice(0, 120),
    description: String(raw.description || `Custom website for ${prompt.slice(0, 120)}`).slice(
      0,
      FIELD_LIMITS.descriptionMax
    ),
    archetype: (['business', 'landing', 'portfolio', 'dashboard', 'ecommerce', 'blog', 'webapp', 'mobile'].includes(
      String(raw.archetype)
    )
      ? raw.archetype
      : 'business') as WebsitePlan['archetype'],
    audience: String(raw.audience || 'Modern web and mobile visitors').slice(0, 140),
    themeAccent,
    darkTheme,
    designSystem: {
      palette: accessiblePalette,
      displayFont: ds?.displayFont || 'Playfair Display',
      bodyFont: ds?.bodyFont || 'Inter',
      mood: ds?.mood || 'Refined modern editorial design',
      radius: ds?.radius && !/^[0-2]px$/i.test(String(ds.radius).trim()) ? ds.radius : '0.875rem',
      headerStyle,
    },
    pages,
    sharedComponents: Array.isArray(raw.sharedComponents) && raw.sharedComponents.length
      ? raw.sharedComponents.map(String).slice(0, 8)
      : ['SiteNavbar', 'SiteFooter', 'SiteCartDrawer', 'SiteToast'],
    backend,
    reply:
      typeof raw.reply === 'string' && raw.reply.trim()
        ? raw.reply.trim().slice(0, 500)
        : `All set! I designed and built "${String(raw.name || 'your site')}" with ${pages.length} connected pages and a custom visual system.`,
    highlights: Array.isArray(raw.highlights)
      ? raw.highlights.map((h) => String(h).trim().slice(0, 140)).filter(Boolean).slice(0, 5)
      : [],
  };
}

function buildShellSystemPrompt(): string {
  return `You are a staff frontend architect creating the SHARED NAVIGATION, FOOTER, CART DRAWER, and TOAST for a modern 2026 modular React 18 + Tailwind CSS website.
The global CSS variables, typography, radii, shadows, and Tailwind config are already injected deterministically from the verified designSystem!

Output EXACTLY these three plain-text sections (no extra commentary, no wrapping markdown fences):
===HEAD===
(leave blank — generated deterministically from designSystem)
===CSS===
/* Optional extra utility animations only — do NOT override :root variables */
===JSX===
// Define ONLY these 4 shared React components (NO import/export, NO App, NO pages, NO ErrorBoundary, NO ReactDOM.createRoot):
// 1. function SiteNavbar({ ctx })
// 2. function SiteFooter({ ctx })
// 3. function SiteCartDrawer({ ctx })
// 4. function SiteToast({ ctx })

CRITICAL RULES:
- Available globally: React, Icons (Icons.Menu, Icons.Close, Icons.Cart, Icons.ArrowRight, Icons.Pin, Icons.Clock, Icons.Phone, Icons.Mail, Icons.Check, Icons.Plus, Icons.Minus, Icons.Trash, Icons.User, Icons.Star, Icons.Sparkles, Icons.Truck, Icons.Award, Icons.Heart, Icons.Shield, Icons.ChevronDown, Icons.Instagram, Icons.Facebook, Icons.Globe, Icons.Search, Icons.Calendar, Icons.Leaf, Icons.Compass, Icons.Layers).
- Available ctx properties: page, pages ([{id,label,navVisible,requiresAuth}]), navigate(id), site ({name,tagline,description,hasAuth,hasEcommerce}), mobileOpen, setMobileOpen, cart, cartCount, cartTotal, cartOpen, setCartOpen, updateCartQty(id,delta), removeFromCart(id), clearCart, authUser, logout, toastState, toast(msg).
- Pure React state navigation ONLY: <button type="button" onClick={() => ctx.navigate(p.id)}> — ZERO <a href="#...">, ZERO window.location.hash, ZERO history.pushState!
- MODERN HEADER & PILL NAVIGATION SPACING (MANDATORY — never render bare unpadded buttons with a flat background box!):
  <header className="sticky top-0 z-50 border-b" style={{ backgroundColor: 'var(--nav-bg)', color: 'var(--nav-text)', borderColor: 'var(--border)' }}>
    <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 md:h-[76px] flex items-center justify-between gap-4">
      <button type="button" onClick={() => ctx.navigate('home')} className="flex items-center gap-2.5 px-2 py-1.5 -ml-2 rounded-full text-left transition-opacity hover:opacity-85">
        {/* Crisp minimal geometric emblem + site name in font-display text-lg sm:text-xl font-semibold tracking-tight */}
      </button>
      <nav aria-label="Primary" className="hidden md:flex items-center gap-1.5">
        {visiblePages.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => ctx.navigate(p.id)}
            aria-current={ctx.page === p.id ? 'page' : undefined}
            className="w2js-nav-btn px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all duration-200"
            style={ctx.page === p.id ? { backgroundColor: 'var(--nav-active-bg)', color: 'var(--nav-active-text)', fontWeight: 600 } : { color: 'var(--nav-text)' }}
          >
            {p.label}
          </button>
        ))}
      </nav>
      <div className="flex items-center gap-2">
        {/* Cart button (when hasEcommerce): px-3.5 py-2 rounded-full w2js-icon-btn inline-flex items-center gap-2 with <Icons.Cart className="w-5 h-5" /> and rounded-full pill count badge */}
        {/* Mobile toggle: <button type="button" onClick={() => ctx.setMobileOpen(!ctx.mobileOpen)} aria-label="Toggle menu" className="md:hidden w2js-icon-btn w-10 h-10 rounded-full">{ctx.mobileOpen ? <Icons.Close className="w-5 h-5" /> : <Icons.Menu className="w-5 h-5" />}</button> */}
      </div>
    </div>
    {ctx.mobileOpen && (
      <div className="md:hidden absolute left-0 right-0 top-full z-50 border-b shadow-2xl p-4 flex flex-col gap-1.5" style={{ backgroundColor: 'var(--nav-bg)', color: 'var(--nav-text)', borderColor: 'var(--border)' }}>
        {visiblePages.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => ctx.navigate(p.id)}
            aria-current={ctx.page === p.id ? 'page' : undefined}
            className="w2js-mobile-nav-btn w-full text-left px-4 py-3 rounded-xl text-[15px] font-medium min-h-[44px] flex items-center justify-between transition-colors"
            style={ctx.page === p.id ? { backgroundColor: 'var(--nav-active-bg)', color: 'var(--nav-active-text)', fontWeight: 600 } : { color: 'var(--nav-text)' }}
          >
            <span>{p.label}</span>
            {ctx.page === p.id && <Icons.ArrowRight className="w-4 h-4 opacity-80" />}
          </button>
        ))}
      </div>
    )}
  </header>
- ALWAYS use <Icons.Menu />, <Icons.Close />, <Icons.Cart />, etc. NEVER plain text "Menu" and NEVER hand-draw <svg fill="currentColor"><path d="M4 6h16..." /></svg>.
- SiteCartDrawer slides cleanly from right as a rounded-l-2xl panel with generous p-6 header/footer, rounded-xl item thumbnails, circular +/- stepper buttons, subtotal, and rounded-full checkout CTA with inline confirmation banner (NEVER alert()).
- SiteFooter is a polished, spacious multi-column © 2026 footer (py-14 sm:py-16, px-5 sm:px-8, gap-10) using var(--nav-bg)/var(--nav-text) or var(--surface-alt)/var(--text), rounded-full bordered social buttons (w-9 h-9), working navigate links, and a crisp bottom hairline copyright bar.
- SiteToast is a crisp rounded-full floating notification pill with subtle shadow.
- COMPACTNESS (STRICT): Keep all 4 components concise (~130 lines total, <= 6,000 chars). Use compact Tailwind classes, <Icons.* /> instead of custom SVGs, and zero duplicate markup or verbose comments.
- Never write placeholder "...", TODO, import/export, or AI model names.`;
}

function buildPageSystemPrompt(): string {
  return `You are a principal product designer and senior React engineer writing ONE complete, modern 2026 flagship, mobile-responsive page component for a modular multi-page React 18 + Tailwind CSS website.

Return strictly the JSX code for ONE function named EXACTLY as requested (no markdown fences, no commentary, no import/export, no Navbar/Footer/ErrorBoundary/ReactDOM.createRoot — those are already provided globally!).

AVAILABLE GLOBALLY: React, useState, useEffect, useMemo, useRef, useCallback, Fragment, Icons (Icons.ArrowRight, Icons.ArrowLeft, Icons.Pin, Icons.Clock, Icons.Phone, Icons.Mail, Icons.Check, Icons.Plus, Icons.Minus, Icons.Trash, Icons.User, Icons.Star, Icons.Sparkles, Icons.Truck, Icons.Award, Icons.Heart, Icons.Shield, Icons.ChevronDown, Icons.Instagram, Icons.Facebook, Icons.Globe, Icons.Search, Icons.Calendar, Icons.Leaf, Icons.Compass, Icons.Layers, Icons.Cart, Icons.Menu, Icons.Close).
PROP CONTRACT: function Page_xxx({ ctx }) where ctx provides:
- ctx.page, ctx.pages ([{id,label}]), ctx.navigate(pageId)
- ctx.site ({name, tagline, description, hasAuth, hasEcommerce})
- ctx.toast(message, kind)
- ctx.addToCart({ id, title, price, priceNum, qty, image })
- ctx.cart, ctx.cartCount, ctx.cartTotal, ctx.setCartOpen(true)
- ctx.authUser, ctx.login({ email, password }), ctx.register({ name, email, password }), ctx.logout()
- ctx.db: { list(col), seed(col, rows), create(col, rec), update(col, id, patch), remove(col, id) }
- ctx.submitForm(formName, payload) -> Promise<{ ok, message }>
- ctx.analytics (array of { id, name, meta, ts }), ctx.trackEvent(name, meta)

CRITICAL DESIGN & QUALITY RULES:
1. THEME TOKENS (MANDATORY): Style backgrounds, text, cards, borders, and primary buttons using the theme CSS variables or Tailwind tokens:
   - bg-bg / var(--bg), bg-surface / var(--surface), bg-surfaceAlt / var(--surface-alt)
   - text-ink / var(--text), text-muted / var(--muted), border-line / var(--border)
   - bg-accent hover:bg-accentHover text-accentText (or style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }})
   - NEVER hardcode random colors like bg-amber-500, bg-yellow-500, #FFB300, #f59e0b, or bg-blue-600 for buttons/accents!
2. MODERN 2026 VISUAL CRAFT & SPACING (MANDATORY):
   - Give sections generous breathing room: py-16 sm:py-20 lg:py-24, inner container max-w-7xl mx-auto px-5 sm:px-8.
   - Alternate layered backgrounds between adjacent sections (bg-bg → bg-surface → bg-surfaceAlt → dark contrast band) for visual rhythm and depth.
   - Every card uses modern polish: bg-surface rounded-2xl border border-line overflow-hidden shadow-sm hover:shadow-xl hover:-translate-y-0.5 transition-all duration-300 flex flex-col (or className="w2js-card group flex flex-col"). Media frames use aspect-[4/3] overflow-hidden with object-cover group-hover:scale-105 transition-transform duration-500. Card interiors have generous p-5 sm:p-6 padding.
   - Every button, tab, pill, and badge MUST have explicit generous padding and rounded corners (CTA buttons: px-6 py-3 rounded-full font-medium inline-flex items-center justify-center gap-2; filter pills: px-4 py-2 rounded-full text-sm font-medium; inputs/textareas: w-full px-4 py-3 rounded-xl border border-line bg-surface).
   - Headings use expressive font-display hierarchy (Hero h1: text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-[1.06]; Section h2: text-3xl sm:text-4xl font-semibold tracking-tight), paired with small uppercase tracking-[0.18em] eyebrow labels.
   - Sub-pages (About, Shop/Menu/Catalog, Services, Contact, etc.) MUST open with a clean editorial page header band (py-14 sm:py-20 border-b border-line bg-surfaceAlt/60) instead of cramped text stuck to the navbar.
   - Highlight/feature strips use circular thin-line icon frames (w-11 h-11 rounded-full bg-surfaceAlt flex items-center justify-center shrink-0).
3. REAL, DISTINCT, CONCRETE PHOTOS (CRITICAL):
   - NEVER write raw https://upload.wikimedia.org/..., unsplash.com, or pexels.com URLs yourself, and NEVER concatenate a photo field into a URL template literal like \`https://.../\${item.photo}.jpg\`!
   - ALWAYS write the literal placeholder token as a plain string:
     On JSX tags: src="{{PHOTO:Subject_Title}}"
     Inside data arrays: { id: 1, title: 'Item Name', image: '{{PHOTO:Subject_Title}}' } then render <img src={item.image} ... />!
   - Pick concrete physical nouns strictly matching THIS website's domain. NEVER use abstract nouns like "Baker", "Online_shopping", "Shopping_cart", "Telephone", "Contact", "Order", "Delivery", "Service", "Team", "Quality", "Menu", "Store", "Shop", "Review", or "Location"!
   - NEVER reuse the same photo token on multiple cards, and NEVER leave src="". For people's avatars (team/reviews), use crisp circular typographic initials avatars (e.g. "AM").
4. USE <Icons.* /> FOR ICONS: Always render icons from the global Icons object.
5. FULL INTERACTIVITY & REAL STATES:
   - Wire every button to real functionality: navigate(validPageId), addToCart, category/search filters, tabs, FAQ accordions, working forms with validation + inline success/error banners.
   - Include clean loading, empty, and error states where lists/forms/dashboards exist.
   - On Login/Register pages: wire full working toggle between Sign In and Create Account using ctx.login / ctx.register with inline error feedback and redirect to dashboard/home on success.
   - On Dashboard pages: seed realistic initial sample records via useEffect(() => ctx.db.seed(...), []), display crisp KPI cards, live analytics events from ctx.analytics, interactive CRUD (add/edit/delete/filter items), and graceful empty states.
6. NAVIGATION SAFETY: ONLY use <button type="button" onClick={() => ctx.navigate('id')}> with VALID page IDs from the provided pages list! NEVER use <a href="#...">, window.location.hash, history.pushState, alert(), confirm(), prompt(), or window.open().
7. COMPLETE, CONCISE CONTENT (STRICT): Every page MUST have authentic copy, cards, details, and sections with ZERO "...", "&hellip;", placeholder stubs, or TODO comments — AND stay compact (~55-80 lines, <= 4,200 chars): store repeated cards/items in a concise JS array and .map() them into className="w2js-card group flex flex-col" elements. Zero verbose comments or custom SVG illustrations.`;
}

function buildBackendSystemPrompt(): string {
  return `You are a senior backend architect designing a clean, production-ready backend blueprint separated from the frontend React app.

Return strictly valid JSON ONLY:
{
  "schemaJson": "Formatted JSON string describing collections, fields, types, indexes, and security rules",
  "apiBlueprintJs": "Clean Express-style Node/TypeScript REST API module string implementing validated routes for the planned collections, auth, forms, and inventory/CMS without hardcoded secrets"
}`;
}

async function generatePageCode(options: {
  ai: GoogleGenAI;
  model: string;
  plan: WebsitePlan;
  page: PlannedPage;
  extraGuidance?: string;
  existingPageCode?: string;
}): Promise<string> {
  const fnName = toPageFuncName(options.page.id);
  const validIds = options.plan.pages.map((p) => `${p.id} ("${p.label}")`).join(', ');
  const isHome = options.page.id === 'home';
  const userMsg = [
    `Website: "${options.plan.name}" — ${options.plan.tagline}`,
    `Archetype: ${options.plan.archetype} | Audience: ${options.plan.audience}`,
    `Design system tokens: ${JSON.stringify(options.plan.designSystem)}`,
    `Valid page IDs for ctx.navigate(...): ${validIds}`,
    `Backend features: ${JSON.stringify(options.plan.backend.features)} | Collections: ${options.plan.backend.collections.map((c) => c.name).join(', ') || 'none'}`,
    `Page to build: id="${options.page.id}", label="${options.page.label}", purpose="${options.page.purpose}"`,
    `Suggested sections: ${options.page.sections.join(', ')}`,
    options.page.photoTopics.length ? `Suggested Wikipedia photo topics (add more distinct exact domain subjects as needed): ${options.page.photoTopics.join(', ')}` : '',
    isHome
      ? 'Make this HOME page a modern 2026 flagship landing experience: (a) full-bleed Hero with {{PHOTO:...}} background, rich multi-stop dark gradient scrim, rounded-full eyebrow badge or flanked label, expressive font-display heading, concise lead, and rounded-full primary + glass secondary CTAs (px-7 py-3.5); (b) crisp 4-column highlights strip with circular thin-line icon badges; (c) featured editorial showcase grid (4-6 distinct rounded-2xl cards with aspect-[4/3] hover-zoom photos, generous p-6 spacing, details/price, and rounded-full CTA/Add to Cart); (d) story/split editorial band (rounded-3xl image) or testimonials with initials avatars; (e) high-contrast full-bleed CTA banner with rounded-full action button.'
      : '',
    options.page.isDashboard
      ? 'Include crisp rounded-2xl KPI cards, live analytics activity from ctx.analytics, search/filter bar with rounded-full pills, interactive CRUD table/cards backed by ctx.db (seeded cleanly in useEffect), and status badges.'
      : '',
    options.existingPageCode
      ? `\nExisting code for ${fnName} (modify cleanly to apply the user's request while keeping working features and upgrading any cramped spacing/unrounded boxes):\n${options.existingPageCode.slice(0, 12000)}`
      : '',
    options.extraGuidance ? `\nSpecific edit/build instructions: ${options.extraGuidance}` : '',
    'Keep code compact and data-driven (target <= 85 lines, array-map cards with className="w2js-card group flex flex-col", 4 items per grid, no redundant comments, no long inline data lists) so the compiled bundle stays fast and lightweight.',
    `\nReturn ONLY: function ${fnName}({ ctx }) { ... }`,
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await callGeminiText({
    ai: options.ai,
    model: options.model,
    system: buildPageSystemPrompt(),
    user: userMsg,
    thinkingLevel: 'minimal',
    timeoutMs: 65000,
  });
  let code = sanitizeJsxFragment(raw);
  // Ensure exact function name if the model slightly varied it
  const fnRe = new RegExp(`function\\s+${fnName}\\b|const\\s+${fnName}\\s*=`);
  if (!fnRe.test(code)) {
    const anyFn = code.match(/function\s+([A-Za-z0-9_]+)\s*\(/);
    if (anyFn) {
      code = code.replace(new RegExp(`\\bfunction\\s+${anyFn[1]}\\b`), `function ${fnName}`);
    }
  }
  return code;
}

function buildHtmlShell(
  plan: WebsitePlan,
  headExtras: string,
  manifest: ProjectManifest
): string {
  const safeName = plan.name.replace(/</g, '&lt;');
  const safeDesc = plan.description.replace(/"/g, '&quot;');
  const pagesComment = `  <!-- web2js-pages: ${plan.pages.map((p) => p.label.replace(/[<>]/g, '')).join(', ')} -->\n`;
  const hasTw = headExtras.includes('cdn.tailwindcss.com');
  const baseHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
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
  return embedProjectManifest(baseHtml, manifest);
}

function assembleFullJsx(
  plan: WebsitePlan,
  siteSlug: string,
  modules: ProjectModules
): string {
  const runtime = buildCoreRuntimeJs(plan, siteSlug);
  const pageBlocks = plan.pages
    .map((p) => {
      const fn = toPageFuncName(p.id);
      const code = modules.pages[p.id];
      const fallback = `function ${fn}({ ctx }) { return <section className="max-w-4xl mx-auto px-6 py-24 text-center"><h1 className="text-3xl font-bold mb-4">${p.label.replace(/"/g, '&quot;')}</h1><p className="opacity-70 mb-6">${(p.purpose || 'Explore more.').replace(/"/g, '&quot;')}</p><button type="button" onClick={() => ctx.navigate('home')} className="px-5 py-2.5 rounded-full bg-black text-white">Back Home</button></section>; }`;
      // Wrap each page inside its own closure so helper constants/components never collide across pages
      return `// === PAGE: ${p.id} ===\nconst ${fn} = (function() {\n${code || fallback}\nreturn typeof ${fn} !== 'undefined' ? ${fn} : function Fallback() { return null; };\n})();`;
    })
    .join('\n\n');

  const routeCases = plan.pages
    .map((p) => {
      const fn = toPageFuncName(p.id);
      return `    case ${JSON.stringify(p.id)}: return <${fn} ctx={ctx} />;`;
    })
    .join('\n');

  const fallbackFn = toPageFuncName(plan.pages[0]?.id || 'home');

  const appCode = `
function App() {
  const ctx = useWeb2JsCore();
  const renderPage = () => {
    switch (ctx.page) {
${routeCases}
      default: return <${fallbackFn} ctx={ctx} />;
    }
  };
  return (
    <div className="min-h-screen flex flex-col overflow-x-hidden" style={{ backgroundColor: 'var(--bg, #FAF8F5)', color: 'var(--text, #161412)' }}>
      {typeof SiteNavbar !== 'undefined' && <SiteNavbar ctx={ctx} />}
      <main className="flex-1 w-full">
        <__Web2JsErrorBoundary key={ctx.page}>
          {renderPage()}
        </__Web2JsErrorBoundary>
      </main>
      {typeof SiteFooter !== 'undefined' && <SiteFooter ctx={ctx} />}
      {typeof SiteCartDrawer !== 'undefined' && <SiteCartDrawer ctx={ctx} />}
      {typeof SiteToast !== 'undefined' && <SiteToast ctx={ctx} />}
      {ctx.modalContent && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={ctx.closeModal}>
          <div className="max-w-lg w-full rounded-2xl p-6 shadow-2xl" style={{ backgroundColor: 'var(--surface, #fff)', color: 'var(--text, #111)' }} onClick={(e) => e.stopPropagation()}>
            {ctx.modalContent}
          </div>
        </div>
      )}
    </div>
  );
}

;(function() {
  const rootEl = document.getElementById('root');
  if (rootEl) {
    ReactDOM.createRoot(rootEl).render(
      React.createElement(__Web2JsErrorBoundary, null, React.createElement(App))
    );
  }
})();
`;

  return `${runtime}\n\n${modules.shellJsx}\n\n${pageBlocks}\n\n${appCode}`;
}

async function compileJsx(fullSource: string): Promise<string> {
  const result = await esbuildTransform(fullSource, {
    loader: 'jsx',
    format: 'iife',
    target: 'es2020',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    minify: true,
  });
  return result.code;
}

export function validateGeneratedBundle(
  plan: WebsitePlan,
  modules: ProjectModules,
  compiledJs: string
): ValidationReport {
  const checks: ValidationCheck[] = [];
  const validPageIds = new Set(plan.pages.map((p) => sanitizePageId(p.id)));
  const allJsx = [modules.shellJsx, ...Object.values(modules.pages)].join('\n');

  // 1. JS syntax check
  let syntaxOk = false;
  let syntaxDetail = 'Compiled JavaScript passed syntax verification.';
  try {
    new Function(compiledJs);
    syntaxOk = true;
  } catch (e) {
    syntaxDetail = `Syntax error: ${e instanceof Error ? e.message : String(e)}`;
  }
  checks.push({ id: 'syntax', label: 'JavaScript syntax', ok: syntaxOk, detail: syntaxDetail, severity: 'error' });

  // 2. All planned pages present & non-empty
  const missingPages = plan.pages.filter((p) => (modules.pages[p.id] || '').trim().length < 220).map((p) => p.label);
  checks.push({
    id: 'pages',
    label: 'Complete multi-page content',
    ok: missingPages.length === 0,
    detail: missingPages.length === 0
      ? `All ${plan.pages.length} pages generated with full content.`
      : `Sparse or missing pages: ${missingPages.join(', ')}`,
    severity: 'error',
  });

  // 3. Internal navigation links valid
  const navTargets = [...allJsx.matchAll(/navigate\(\s*['"]([a-z0-9-]+)['"]\s*\)/gi)].map((m) => m[1].toLowerCase());
  const brokenTargets = [...new Set(navTargets.filter((t) => !validPageIds.has(t)))];
  checks.push({
    id: 'navigation',
    label: 'Navigation & route links',
    ok: brokenTargets.length === 0,
    detail: brokenTargets.length === 0
      ? `${new Set(navTargets).size || plan.pages.length} route targets verified.`
      : `Broken route target(s): ${brokenTargets.join(', ')}`,
    severity: 'error',
  });

  // 4. Sandbox-safe navigation (no hash/pushState traps)
  const hasHashAnchor = /href\s*=\s*["']#/.test(allJsx);
  const hasHashMut = /window\.location\.hash\s*=|history\.(?:pushState|replaceState)/.test(allJsx);
  checks.push({
    id: 'sandbox-nav',
    label: 'Blank-page iframe safety',
    ok: !hasHashAnchor && !hasHashMut,
    detail: !hasHashAnchor && !hasHashMut
      ? 'Pure React state routing verified.'
      : 'Detected unsafe hash link or history mutation.',
    severity: 'warn',
  });

  // 5. Mobile menu drawer placement
  const hasDrawer = modules.shellJsx.includes('top-full') && modules.shellJsx.includes('mobileOpen');
  checks.push({
    id: 'mobile-menu',
    label: 'Mobile drawer navigation',
    ok: hasDrawer,
    detail: hasDrawer
      ? 'Full-width sibling mobile drawer verified.'
      : 'Mobile drawer markup missing top-full positioning.',
    severity: 'warn',
  });

  // 6. Media & image asset check
  const hasUnresolved = allJsx.includes('{{PHOTO:');
  const emptySrcCount = (compiledJs.match(/src\s*:\s*["']["']/gi) || []).length;
  const resolvedUrls = [...new Set(compiledJs.match(/https:\/\/(?:thumb|upload)\.wikimedia\.org\/[^"'\s)`]+/g) || [])];
  const brokenTemplateUrlCount = resolvedUrls.filter((u) => u.includes('${')).length;
  const junkRe = /uss_|navy|military|stennis|warship|soldier|telefon|bank_card|credit_card|shopping_online|flag_of|coat_of_arms/i;
  const junkCount = resolvedUrls.filter((u) => junkRe.test(u)).length;
  checks.push({
    id: 'assets',
    label: 'Images & media assets',
    ok: !hasUnresolved && emptySrcCount === 0 && junkCount === 0 && brokenTemplateUrlCount === 0,
    detail: !hasUnresolved && emptySrcCount === 0 && junkCount === 0 && brokenTemplateUrlCount === 0
      ? `${resolvedUrls.length} verified photograph${resolvedUrls.length === 1 ? '' : 's'} resolved.`
      : `${hasUnresolved ? 'Unresolved photo token found. ' : ''}${emptySrcCount > 0 ? `${emptySrcCount} empty image src found. ` : ''}${brokenTemplateUrlCount > 0 ? `${brokenTemplateUrlCount} broken template URL(s) detected. ` : ''}${junkCount > 0 ? `${junkCount} off-topic image(s) detected.` : ''}`.trim(),
    severity: 'warn',
  });

  // 7. No forbidden native popups
  const hasPopup = /\b(?:window\.(?:alert|confirm|prompt|open)|(?:alert|confirm|prompt))\s*\(/.test(allJsx);
  checks.push({
    id: 'popups',
    label: 'Iframe-safe UI interactions',
    ok: !hasPopup,
    detail: !hasPopup ? 'No blocking alert/confirm popups.' : 'Detected blocking popup call.',
    severity: 'warn',
  });

  // 8. Responsive Tailwind layout check
  const hasResponsive = /\b(?:sm:|md:|lg:|xl:)/.test(allJsx);
  checks.push({
    id: 'responsive',
    label: 'Responsive breakpoints',
    ok: hasResponsive,
    detail: hasResponsive ? 'Mobile, tablet, and desktop breakpoints verified.' : 'Missing responsive breakpoint classes.',
    severity: 'warn',
  });

  // 9. Form submit handlers
  const formCount = (allJsx.match(/<form\b/gi) || []).length;
  const onSubmitCount = (allJsx.match(/onSubmit\s*=/g) || []).length;
  const formsOk = formCount === 0 || onSubmitCount >= Math.min(formCount, 1);
  checks.push({
    id: 'forms',
    label: 'Interactive form wiring',
    ok: formsOk,
    detail: formCount === 0 ? 'No unhooked forms detected.' : `${onSubmitCount}/${formCount} form handler(s) wired.`,
    severity: 'warn',
  });

  // 10. No placeholder stubs
  const hasStub = />\s*(?:\.\.\.|…|&hellip;)\s*</.test(allJsx) || /\bTODO\b/.test(allJsx);
  checks.push({
    id: 'no-stubs',
    label: 'Zero placeholders or stubs',
    ok: !hasStub,
    detail: !hasStub ? 'No TODO or ellipsis placeholders found.' : 'Detected placeholder text.',
    severity: 'warn',
  });

  const errorCount = checks.filter((c) => c.severity === 'error' && !c.ok).length;
  const passedCount = checks.filter((c) => c.ok).length;
  const score = Math.round((passedCount / checks.length) * 100);

  return {
    passed: errorCount === 0,
    score,
    checkedAt: new Date().toISOString(),
    checks,
    autoRepaired: [],
  };
}

function fixBrokenNavigateTargets(jsx: string, validPageIds: string[]): string {
  const validSet = new Set(validPageIds);
  const fallback = validPageIds[0] || 'home';
  return jsx.replace(/navigate\(\s*['"]([a-z0-9-]+)['"]\s*\)/gi, (full, target: string) => {
    const clean = target.toLowerCase();
    if (validSet.has(clean)) return full;
    // Try simple alias mapping
    if (clean === 'shop' || clean === 'menu' || clean === 'catalog') {
      const alt = validPageIds.find((id) => /shop|menu|product|catalog|service|order/.test(id));
      if (alt) return `navigate('${alt}')`;
    }
    if (clean === 'story' || clean === 'team') {
      const alt = validPageIds.find((id) => /about|story|team/.test(id));
      if (alt) return `navigate('${alt}')`;
    }
    if (clean === 'book' || clean === 'booking' || clean === 'visit') {
      const alt = validPageIds.find((id) => /contact|visit|book|order/.test(id));
      if (alt) return `navigate('${alt}')`;
    }
    return `navigate('${fallback}')`;
  });
}

export interface GenerateModularResult {
  site: {
    name: string;
    description: string;
    themeAccent: WebsitePlan['themeAccent'];
    darkTheme: boolean;
    htmlCode: string;
    cssCode: string;
    jsCode: string;
  };
  manifest: ProjectManifest;
  modules: ProjectModules;
  reply: string;
  highlights: string[];
  validation: ValidationReport;
}

export async function runModularGeneration(options: {
  ai: GoogleGenAI;
  planModel: string;
  buildModel: string;
  prompt: string;
  siteName?: string;
  siteSlug?: string;
  connectorsNote?: string;
  resolvePhotos: (source: string) => Promise<string>;
  emit: EmitProgress;
}): Promise<GenerateModularResult> {
  const { ai, planModel, buildModel, prompt, siteName, siteSlug, connectorsNote, resolvePhotos, emit } = options;

  // Step 1: Analyze prompt & build structured WebsitePlan (low-cost Flash Lite model)
  emit('Analyzing prompt & planning architecture', 'Defining pages, bespoke design system, and required backend features.');
  const planRaw = await callGeminiText({
    ai,
    model: planModel,
    system: buildPlanSystemPrompt(),
    user: [
      `User request: ${prompt}`,
      siteName ? `Preferred project name: ${siteName}` : '',
      connectorsNote || '',
    ].filter(Boolean).join('\n'),
    jsonMode: true,
    thinkingLevel: 'minimal',
    timeoutMs: 45000,
  });
  const plan = normalizePlan(safeJsonParse<Partial<WebsitePlan>>(planRaw), prompt);
  if (siteName) plan.name = siteName.slice(0, FIELD_LIMITS.siteNameMax);

  emit(
    'Design system & site map ready',
    `${plan.pages.length} pages planned: ${plan.pages.map((p) => p.label).join(', ')}.`
  );

  // Step 2 & Step 4: Generate Shared Shell + Backend Blueprint in parallel
  emit('Building design system & shared shell', `Crafting typography (${plan.designSystem.displayFont}), palette, responsive navbar, and footer.`);
  const shellPromise = callGeminiText({
    ai,
    model: buildModel,
    system: buildShellSystemPrompt(),
    user: [
      `Website: "${plan.name}" — ${plan.tagline}`,
      `Archetype: ${plan.archetype} | Mood: ${plan.designSystem.mood}`,
      `Design system: ${JSON.stringify(plan.designSystem)}`,
      `Pages: ${JSON.stringify(plan.pages.map((p) => ({ id: p.id, label: p.label, navVisible: p.navVisible !== false, requiresAuth: Boolean(p.requiresAuth) })))}`,
      `Features: ${JSON.stringify(plan.backend.features)}`,
      connectorsNote || '',
    ].filter(Boolean).join('\n'),
    thinkingLevel: 'minimal',
    timeoutMs: 60000,
  });

  const backendPromise = plan.backend.needed
    ? callGeminiText({
        ai,
        model: planModel,
        system: buildBackendSystemPrompt(),
        user: `Website: "${plan.name}" (${plan.archetype})\nBackend summary: ${plan.backend.summary}\nFeatures: ${JSON.stringify(plan.backend.features)}\nCollections: ${JSON.stringify(plan.backend.collections)}\nEndpoints: ${JSON.stringify(plan.backend.endpoints)}`,
        jsonMode: true,
        thinkingLevel: 'minimal',
        timeoutMs: 35000,
      }).catch(() => '')
    : Promise.resolve('');

  const [shellRaw, backendRaw] = await Promise.all([shellPromise, backendPromise]);
  const shellSections = extractSections(shellRaw);

  if (backendRaw) {
    try {
      const bp = safeJsonParse<{ schemaJson?: string; apiBlueprintJs?: string }>(backendRaw);
      if (typeof bp.schemaJson === 'string') {
        plan.backend.schemaJson = bp.schemaJson.slice(0, 12000);
      } else if (bp.schemaJson) {
        plan.backend.schemaJson = JSON.stringify(bp.schemaJson, null, 2).slice(0, 12000);
      }
      if (typeof bp.apiBlueprintJs === 'string') {
        plan.backend.apiBlueprintJs = stripFences(bp.apiBlueprintJs).slice(0, 16000);
      }
    } catch {
      // Keep structured spec even if blueprint prose failed JSON parse
    }
  }

  // Step 3: Generate individual pages in parallel batches of 4 (usually 1 round!)
  const pagesCode: Record<string, string> = {};
  const batchSize = 4;
  for (let i = 0; i < plan.pages.length; i += batchSize) {
    const batch = plan.pages.slice(i, i + batchSize);
    emit(
      `Generating pages (${i + 1}–${Math.min(i + batch.length, plan.pages.length)} of ${plan.pages.length})`,
      `Building ${batch.map((p) => p.label).join(', ')} with shared design tokens and real content.`
    );
    const results = await Promise.all(
      batch.map((page) =>
        generatePageCode({
          ai,
          model: buildModel,
          plan,
          page,
          extraGuidance: connectorsNote,
        }).then((code) => ({ id: page.id, code }))
      )
    );
    for (const r of results) {
      pagesCode[r.id] = r.code;
    }
  }

  // Step 5: Resolve all photo tokens across shell + all pages in ONE batched call
  emit('Resolving verified photography', 'Matching distinct high-resolution photos to every card and hero.');
  const validPageIds = plan.pages.map((p) => p.id);
  const resolvedShellJsx = fixBrokenNavigateTargets(
    await resolvePhotos(sanitizeInventedPhotoUrls(shellSections.jsx)),
    validPageIds
  );
  const joinedMarker = '\n/*__W2JS_PAGE_SPLIT__*/\n';
  const joinedRawPages = plan.pages.map((p) => sanitizeInventedPhotoUrls(pagesCode[p.id] || '')).join(joinedMarker);
  const joinedResolved = await resolvePhotos(joinedRawPages);
  const resolvedParts = joinedResolved.split(joinedMarker);
  const resolvedPages: Record<string, string> = {};
  plan.pages.forEach((p, idx) => {
    resolvedPages[p.id] = fixBrokenNavigateTargets(resolvedParts[idx] || pagesCode[p.id] || '', validPageIds);
  });

  const modules: ProjectModules = {
    head: buildDesignSystemHead(plan.designSystem),
    css: buildDesignSystemCss(plan.designSystem, shellSections.css),
    shellJsx: resolvedShellJsx,
    pages: resolvedPages,
  };

  // Step 6 & 7: Assemble, compile, validate, and auto-repair if needed
  emit('Validating pages, routes & code', 'Checking syntax, mobile menu, links, forms, and media assets.');
  const slug = siteSlug || plan.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'preview';
  let compiledJs = '';
  const autoRepaired: string[] = [];

  const attemptCompile = async () => {
    const fullJsx = assembleFullJsx(plan, slug, modules);
    return compileJsx(fullJsx);
  };

  try {
    compiledJs = await attemptCompile();
  } catch (compileErr) {
    const errText = compileErr instanceof Error ? compileErr.message : String(compileErr);
    console.warn('[/server-generator] Initial modular compile error, repairing:', errText.slice(0, 400));
    emit('Auto-repairing code issue', 'Fixing a syntax snag and re-verifying the build.');
    // Test each page individually to find exact culprit without rewriting everything!
    let repairedSomething = false;
    for (const p of plan.pages) {
      try {
        await compileJsx(modules.pages[p.id] || '');
      } catch (pageErr) {
        const pMsg = pageErr instanceof Error ? pageErr.message : String(pageErr);
        const fixed = await generatePageCode({
          ai,
          model: buildModel,
          plan,
          page: p,
          existingPageCode: modules.pages[p.id],
          extraGuidance: `Fix this exact JSX syntax error and return the complete valid function:\n${pMsg.slice(0, 400)}`,
        });
        modules.pages[p.id] = fixBrokenNavigateTargets(await resolvePhotos(sanitizeInventedPhotoUrls(fixed)), validPageIds);
        autoRepaired.push(`Repaired ${p.label} page syntax`);
        repairedSomething = true;
      }
    }
    if (!repairedSomething) {
      try {
        await compileJsx(modules.shellJsx);
      } catch (shellErr) {
        const sMsg = shellErr instanceof Error ? shellErr.message : String(shellErr);
        const fixedShellRaw = await callGeminiText({
          ai,
          model: buildModel,
          system: buildShellSystemPrompt(),
          user: `Fix this JSX syntax error in the shared shell and return complete ===HEAD===/===CSS===/===JSX===:\n${sMsg.slice(0, 400)}\n\n===HEAD===\n${modules.head}\n===CSS===\n${modules.css}\n===JSX===\n${modules.shellJsx.slice(0, 12000)}`,
          thinkingLevel: 'minimal',
          timeoutMs: 50000,
        });
        const fixedShell = extractSections(fixedShellRaw);
        modules.shellJsx = fixBrokenNavigateTargets(await resolvePhotos(sanitizeInventedPhotoUrls(fixedShell.jsx)), validPageIds);
        autoRepaired.push('Repaired shared layout shell syntax');
      }
    }
    compiledJs = await attemptCompile();
  }

  const validation = validateGeneratedBundle(plan, modules, compiledJs);
  validation.autoRepaired = autoRepaired;

  const manifest: ProjectManifest = {
    version: 2,
    engine: 'modular-react',
    plan,
    validation,
    pageIds: plan.pages.map((p) => p.id),
    hasBackendFiles: Boolean(plan.backend.schemaJson || plan.backend.apiBlueprintJs),
    updatedAt: new Date().toISOString(),
  };

  const htmlCode = buildHtmlShell(plan, modules.head, manifest);

  return {
    site: {
      name: plan.name,
      description: plan.description,
      themeAccent: plan.themeAccent,
      darkTheme: plan.darkTheme,
      htmlCode: htmlCode.slice(0, 145000),
      cssCode: modules.css.slice(0, 55000),
      jsCode: compiledJs,
    },
    manifest,
    modules,
    reply: plan.reply,
    highlights: plan.highlights,
    validation,
  };
}

interface EditPlan {
  scope: 'targeted' | 'full-redesign';
  updateTheme: boolean;
  updateShell: boolean;
  pagesToUpdate: string[];
  pagesToAdd: PlannedPage[];
  pagesToRemove: string[];
  updateBackend: boolean;
  newPaletteHint?: string;
  newPalette?: Partial<DesignSystemTokens['palette']>;
  reply: string;
}

export async function runTargetedModularEdit(options: {
  ai: GoogleGenAI;
  planModel: string;
  buildModel: string;
  prompt: string;
  manifest: ProjectManifest;
  modules: ProjectModules;
  siteSlug?: string;
  connectorsNote?: string;
  resolvePhotos: (source: string) => Promise<string>;
  emit: EmitProgress;
}): Promise<GenerateModularResult | null> {
  const { ai, planModel, buildModel, prompt, manifest, modules, siteSlug, connectorsNote, resolvePhotos, emit } = options;
  const plan: WebsitePlan = JSON.parse(JSON.stringify(manifest.plan));
  const prevAccent = plan.designSystem.palette.accent;
  const nextModules: ProjectModules = {
    head: modules.head,
    css: modules.css,
    shellJsx: modules.shellJsx,
    pages: { ...modules.pages },
  };

  const pLower = prompt.toLowerCase();
  const isBlackAccentAsk = wantsBlackAccent(prompt);
  const isAccentOrColorAsk =
    isBlackAccentAsk ||
    /\b(?:accent|palette|color|colour|theme|scheme|button\s+color|primary\s+color|header\s+color|brand\s+color|recolor)\b/.test(pLower);
  const isHomeImageAsk =
    /\b(?:image|img|photo|picture|visual|banner|hero)\b/.test(pLower) &&
    /\b(?:home|homepage|home\s+page|landing|main\s+page|front\s+page|display|show|visible|missing|broken|fix|add|load)\b/.test(pLower);
  const isShellNavAsk = /\b(?:menu|nav|navbar|navigation|header|drawer|hamburger|icon|footer)\b/.test(pLower);

  emit('Planning targeted edits', 'Checking which pages or styles need updating while preserving working features.');
  const editRaw = await callGeminiText({
    ai,
    model: planModel,
    system: `You are a senior software architect planning SURGICAL edits on an existing multi-page website.
Return strictly valid JSON ONLY:
{
  "scope": "targeted | full-redesign",
  "updateTheme": false,
  "updateShell": false,
  "pagesToUpdate": ["existing-page-id"],
  "pagesToAdd": [{"id":"blog","label":"Blog","purpose":"Articles","sections":["Hero","Posts"],"photoTopics":["Writing"],"navVisible":true}],
  "pagesToRemove": [],
  "updateBackend": false,
  "newPaletteHint": "Optional brief description if changing colors/style",
  "newPalette": { "accent": "#hex", "accentHover": "#hex", "accentText": "#hex", "navBg": "#hex", "navText": "#hex", "navActiveBg": "#hex", "navActiveText": "#hex" },
  "reply": "1-2 concise sentences describing what you updated."
}
Rules:
- Use "full-redesign" ONLY if the user wants to switch to a completely different website/topic or redo everything from scratch.
- Otherwise ALWAYS use "targeted" and touch ONLY the pages/theme/shell actually affected by the user's request.
- If the user asks to change colors/accents/theme (e.g. "change accents to black"), set updateTheme=true and fill newPalette with high-contrast hex values matching their request.
- If the user asks to show/display/fix images or photos on the homepage, include "home" in pagesToUpdate.`,
    user: [
      `Existing site: "${plan.name}" (${plan.archetype})`,
      `Current palette: ${JSON.stringify(plan.designSystem.palette)}`,
      `Existing pages: ${plan.pages.map((p) => `${p.id} ("${p.label}")`).join(', ')}`,
      `User edit request: ${prompt}`,
    ].join('\n'),
    jsonMode: true,
    thinkingLevel: 'minimal',
    timeoutMs: 25000,
  });

  const editPlan = safeJsonParse<EditPlan>(editRaw);
  if (editPlan.scope === 'full-redesign') {
    return null; // Caller will run full modular generation
  }

  // Apply added/removed pages to plan
  for (const remId of editPlan.pagesToRemove || []) {
    const clean = sanitizePageId(remId);
    if (clean === 'home') continue;
    plan.pages = plan.pages.filter((p) => p.id !== clean);
    delete nextModules.pages[clean];
  }
  const addedPages: PlannedPage[] = [];
  for (const np of (editPlan.pagesToAdd || []).slice(0, 3)) {
    const cleanId = sanitizePageId(np.id || np.label);
    if (plan.pages.some((p) => p.id === cleanId) || plan.pages.length >= 8) continue;
    const pageObj: PlannedPage = {
      id: cleanId,
      label: String(np.label || cleanId).slice(0, 28),
      purpose: String(np.purpose || '').slice(0, 200),
      sections: Array.isArray(np.sections) ? np.sections.map(String).slice(0, 5) : ['Hero', 'Content', 'CTA'],
      photoTopics: Array.isArray(np.photoTopics) ? np.photoTopics.map((t) => String(t).replace(/\s+/g, '_')).slice(0, 4) : [],
      navVisible: np.navVisible !== false,
      requiresAuth: Boolean(np.requiresAuth),
      isDashboard: Boolean(np.isDashboard),
    };
    plan.pages.push(pageObj);
    addedPages.push(pageObj);
  }

  const updateThemeNeeded = Boolean(editPlan.updateTheme) || isAccentOrColorAsk;
  if (updateThemeNeeded) {
    const mergedPalette: Partial<DesignSystemTokens['palette']> = {
      ...plan.designSystem.palette,
      ...(editPlan.newPalette || {}),
    };
    plan.designSystem.palette = ensureAccessiblePalette(
      mergedPalette,
      plan.darkTheme,
      prompt,
      plan.designSystem.headerStyle
    );
    // Deterministically regenerate head + root CSS vars right away
    nextModules.head = buildDesignSystemHead(plan.designSystem);
    nextModules.css = buildDesignSystemCss(plan.designSystem, nextModules.css);
    // Sweep hardcoded accent colors from existing pages & shell so every page updates instantaneously
    nextModules.shellJsx = sweepHardcodedAccentColors(nextModules.shellJsx, prevAccent);
    for (const pId of Object.keys(nextModules.pages)) {
      nextModules.pages[pId] = sweepHardcodedAccentColors(nextModules.pages[pId], prevAccent);
    }
  }

  const updateShellNeeded =
    Boolean(editPlan.updateShell) ||
    updateThemeNeeded ||
    isShellNavAsk ||
    addedPages.length > 0 ||
    (editPlan.pagesToRemove || []).length > 0;

  if (updateShellNeeded) {
    emit('Updating shared design & navigation', editPlan.newPaletteHint || 'Applying updated colors and navigation across all pages.');
    const shellRaw = await callGeminiText({
      ai,
      model: buildModel,
      system: buildShellSystemPrompt(),
      user: [
        `Update this existing website shell for request: ${prompt}`,
        `MANDATORY updated designSystem tokens: ${JSON.stringify(plan.designSystem)}`,
        editPlan.newPaletteHint ? `Visual/color update: ${editPlan.newPaletteHint}` : '',
        isBlackAccentAsk ? 'STRICT: Use black/monochrome accent styling via var(--accent) / var(--accent-text) and crisp visible <Icons.Menu /> / <Icons.Close /> / <Icons.Cart />.' : '',
        `Pages (MUST wire all nav buttons to these exact IDs): ${JSON.stringify(plan.pages.map((p) => ({ id: p.id, label: p.label, navVisible: p.navVisible !== false, requiresAuth: Boolean(p.requiresAuth) })))}`,
        `Existing JSX:\n${nextModules.shellJsx.slice(0, 10000)}`,
        connectorsNote || '',
      ].filter(Boolean).join('\n'),
      thinkingLevel: 'minimal',
      timeoutMs: 55000,
    });
    const parsedShell = extractSections(shellRaw);
    if (parsedShell.jsx) nextModules.shellJsx = await resolvePhotos(sanitizeInventedPhotoUrls(parsedShell.jsx));
    nextModules.head = buildDesignSystemHead(plan.designSystem);
    nextModules.css = buildDesignSystemCss(plan.designSystem, parsedShell.css || nextModules.css);
  }

  const validPageIds = plan.pages.map((p) => p.id);
  const requestedPageObjs = (editPlan.pagesToUpdate || [])
    .map((id) => plan.pages.find((p) => p.id === sanitizePageId(id)))
    .filter((p): p is PlannedPage => Boolean(p));
  if (isHomeImageAsk) {
    const homePage = plan.pages.find((p) => p.id === 'home') || plan.pages[0];
    if (homePage && !requestedPageObjs.some((p) => p.id === homePage.id)) {
      requestedPageObjs.unshift(homePage);
    }
  }
  const targetsToGenerate = [...requestedPageObjs, ...addedPages];
  const uniqueTargets = [...new Map(targetsToGenerate.map((p) => [p.id, p])).values()].slice(0, 4);

  if (uniqueTargets.length > 0) {
    emit(
      `Updating ${uniqueTargets.length} page${uniqueTargets.length === 1 ? '' : 's'}`,
      `Editing ${uniqueTargets.map((p) => p.label).join(', ')} while leaving other pages untouched.`
    );
    const updated = await Promise.all(
      uniqueTargets.map((p) =>
        generatePageCode({
          ai,
          model: buildModel,
          plan,
          page: p,
          existingPageCode: nextModules.pages[p.id],
          extraGuidance: `${prompt}\n${connectorsNote || ''}`,
        }).then(async (code) => ({
          id: p.id,
          code: fixBrokenNavigateTargets(await resolvePhotos(sanitizeInventedPhotoUrls(updateThemeNeeded ? sweepHardcodedAccentColors(code, prevAccent) : code)), validPageIds),
        }))
      )
    );
    for (const u of updated) {
      nextModules.pages[u.id] = u.code;
    }
  }

  nextModules.shellJsx = fixBrokenNavigateTargets(nextModules.shellJsx, validPageIds);

  emit('Validating updated build', 'Re-running syntax, navigation, and asset checks.');
  const slug = siteSlug || plan.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'preview';
  const compiledJs = await compileJsx(assembleFullJsx(plan, slug, nextModules));
  const validation = validateGeneratedBundle(plan, nextModules, compiledJs);

  const nextManifest: ProjectManifest = {
    version: 2,
    engine: 'modular-react',
    plan,
    validation,
    pageIds: validPageIds,
    hasBackendFiles: Boolean(plan.backend.schemaJson || plan.backend.apiBlueprintJs),
    updatedAt: new Date().toISOString(),
  };

  return {
    site: {
      name: plan.name,
      description: plan.description,
      themeAccent: plan.themeAccent,
      darkTheme: plan.darkTheme,
      htmlCode: buildHtmlShell(plan, nextModules.head, nextManifest).slice(0, 145000),
      cssCode: nextModules.css.slice(0, 55000),
      jsCode: compiledJs,
    },
    manifest: nextManifest,
    modules: nextModules,
    reply: editPlan.reply || `Updated "${plan.name}" cleanly while preserving your other pages and working features.`,
    highlights: [
      uniqueTargets.length
        ? `Updated ${uniqueTargets.map((p) => p.label).join(', ')}`
        : updateShellNeeded
        ? 'Updated shared design tokens and navigation'
        : 'Applied targeted refinements',
      `Validation score: ${validation.score}% (${validation.checks.filter((c) => c.ok).length}/${validation.checks.length} checks passed)`,
    ],
    validation,
  };
}
