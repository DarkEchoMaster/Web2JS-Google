// Shared validation patterns synchronized verbatim with firebase-blueprint.json

export const VALID_ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;
export const VALID_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$/;
export const VALID_DAY_KEY_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const VALID_DOMAIN_PATTERN =
  /^(?=.{4,120}$)(?!-)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export const FIELD_LIMITS = {
  idMax: 128,
  displayNameMax: 100,
  emailMax: 160,
  photoUrlMax: 500,
  siteNameMin: 1,
  siteNameMax: 80,
  slugMin: 3,
  slugMax: 48,
  descriptionMax: 300,
  customDomainMax: 120,
  blocksMax: 30,
  htmlCodeMax: 150000,
  cssCodeMax: 60000,
  jsCodeMax: 120000,
  promptMin: 4,
  promptMax: 1200,
} as const;

export function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, FIELD_LIMITS.slugMax);
  if (cleaned.length < FIELD_LIMITS.slugMin) {
    return `site-${cleaned || 'luna'}`.slice(0, FIELD_LIMITS.slugMax);
  }
  return cleaned.replace(/-+$/g, '');
}

export function isValidSlug(slug: string): boolean {
  return (
    slug.length >= FIELD_LIMITS.slugMin &&
    slug.length <= FIELD_LIMITS.slugMax &&
    VALID_SLUG_PATTERN.test(slug)
  );
}

export function isValidDomain(domain: string): boolean {
  const normalized = domain.trim().toLowerCase();
  if (!normalized) return false;
  return VALID_DOMAIN_PATTERN.test(normalized);
}

export function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

export function sanitizeUrl(url?: string): string {
  if (!url) return '#';
  const trimmed = url.trim();
  if (!trimmed) return '#';
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:' ||
      parsed.protocol === 'tel:'
    ) {
      return trimmed;
    }
    return '#';
  } catch {
    return '#';
  }
}

export function makeSafeId(prefix = 'id'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${rand}`;
}

export function getTodayDayKey(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function clampString(value: string, maxLen: number): string {
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

export function generateVerificationToken(siteId: string, slug: string): string {
  const raw = `${siteId}-${slug}-web2js`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `web2js-verify=${slug}-${hex}`;
}
