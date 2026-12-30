export type BlockType =
  | 'navbar'
  | 'hero'
  | 'features'
  | 'stats'
  | 'gallery'
  | 'pricing'
  | 'testimonials'
  | 'faq'
  | 'contact'
  | 'cta'
  | 'footer'
  | 'custom_html';

export type NeonAccentId = 'cyan' | 'violet' | 'magenta' | 'lime' | 'amber';

export interface NeonAccentPreset {
  id: NeonAccentId;
  label: string;
  primary: string;
  secondary: string;
  glow: string;
  textOnPrimary: string;
}

export const NEON_ACCENTS: Record<NeonAccentId, NeonAccentPreset> = {
  cyan: {
    id: 'cyan',
    label: 'Electric Cyan',
    primary: '#00E5FF',
    secondary: '#7C3AED',
    glow: 'rgba(0, 229, 255, 0.25)',
    textOnPrimary: '#060811',
  },
  violet: {
    id: 'violet',
    label: 'Ultra Violet',
    primary: '#8B5CF6',
    secondary: '#FF2E93',
    glow: 'rgba(139, 92, 246, 0.28)',
    textOnPrimary: '#FFFFFF',
  },
  magenta: {
    id: 'magenta',
    label: 'Neon Magenta',
    primary: '#FF2E93',
    secondary: '#00E5FF',
    glow: 'rgba(255, 46, 147, 0.25)',
    textOnPrimary: '#FFFFFF',
  },
  lime: {
    id: 'lime',
    label: 'Pulse Lime',
    primary: '#A3FF12',
    secondary: '#00E5FF',
    glow: 'rgba(163, 255, 18, 0.22)',
    textOnPrimary: '#081004',
  },
  amber: {
    id: 'amber',
    label: 'Solar Amber',
    primary: '#FF9F0A',
    secondary: '#FF2E93',
    glow: 'rgba(255, 159, 10, 0.25)',
    textOnPrimary: '#110900',
  },
};

export interface BlockItem {
  id: string;
  title: string;
  description: string;
  meta?: string;
  price?: string;
  badge?: string;
  linkUrl?: string;
  imageUrl?: string;
  features?: string[];
}

export interface SiteBlock {
  id: string;
  type: BlockType;
  label: string;
  heading: string;
  subheading: string;
  ctaLabel?: string;
  ctaUrl?: string;
  secondaryCtaLabel?: string;
  secondaryCtaUrl?: string;
  align?: 'left' | 'center';
  imageUrl?: string;
  customHtml?: string;
  items?: BlockItem[];
}

export interface WebsiteDocument {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  description: string;
  modelPreset: 'gemini-helium' | 'gemini-3.5-flash-lite' | 'chatgpt-luna';
  themeAccent: NeonAccentId;
  darkTheme: boolean;
  status: 'draft' | 'published';
  visibility?: 'public' | 'unlisted';
  folder?: string;
  customDomain: string;
  domainVerified: boolean;
  cloudflareProxied: boolean;
  blocksCount: number;
  blocks: SiteBlock[];
  htmlCode: string;
  cssCode: string;
  jsCode: string;
  viewsCount: number;
  uniqueVisitors: number;
  createdAt?: unknown;
  updatedAt?: unknown;
  publishedAt?: unknown;
}

export interface AnalyticsDay {
  dayKey: string;
  siteId: string;
  ownerId: string;
  views: number;
  visitors: number;
  desktopViews: number;
  mobileViews: number;
  tabletViews: number;
  directHits: number;
  organicHits: number;
  socialHits: number;
  referralHits: number;
  avgDurationSec: number;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  plan: 'free' | 'pro' | 'studio';
}

export interface DnsCheckResult {
  domain: string;
  verified: boolean;
  verifiedBy?: 'cname' | 'a' | 'txt' | 'none';
  cnameMatched?: boolean;
  aMatched?: boolean;
  txtMatched?: boolean;
  cnameRecords: string[];
  txtRecords: string[];
  aRecords: string[];
  expectedCname: string;
  expectedARecords?: string[];
  expectedTxtName: string;
  expectedTxtValue: string;
  cloudflareDetected: boolean;
  provider?: {
    id: string;
    name: string;
    recordHint: string;
    nameservers: string[];
  };
  message: string;
  checkedAt: string;
}

export type AppView = 'landing' | 'studio' | 'sites' | 'analytics' | 'domains';

export const HARDCODED_MODEL_ID = 'gemini-3.5-flash-lite' as const;
export const HARDCODED_MODEL_LABEL = 'Google Gemini';
export const BASE_HOST_DOMAIN = 'web2js.com';
export const EDGE_CNAME_TARGET = 'edge.web2js.com';
