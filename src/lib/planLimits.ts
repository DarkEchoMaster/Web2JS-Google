export type WorkspacePlanTier = 'free' | 'professional' | 'enterprise';

export const CREDIT_COST_BUILD = 3;
export const CREDIT_COST_EDIT = 1;

export interface CreditPack {
  id: string;
  name: string;
  credits: number;
  price: string;
  perCredit: string;
}

export const CREDIT_PACKS: CreditPack[] = [
  {
    id: 'pack-starter',
    name: 'Starter',
    credits: 100,
    price: '$9',
    perCredit: '$0.09/credit',
  },
  {
    id: 'pack-growth',
    name: 'Growth',
    credits: 350,
    price: '$25',
    perCredit: '$0.07/credit',
  },
  {
    id: 'pack-scale',
    name: 'Scale',
    credits: 1000,
    price: '$59',
    perCredit: '$0.06/credit',
  },
];

export interface PlanDefinition {
  id: WorkspacePlanTier;
  name: string;
  price: string;
  annualPrice: string;
  period: string;
  summary: string;
  monthlyCredits: number;
  maxProjects: number | null; // null = unlimited
  maxMcpConnectors: number | null; // null = unlimited
  allowCustomDomains: boolean;
  prioritySupport: boolean;
  features: string[];
  featured?: boolean;
}

export const WORKSPACE_PLANS: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Free',
    price: '$0',
    annualPrice: '$0',
    period: '/month',
    summary: 'Try building and publishing with a starter monthly credit balance.',
    monthlyCredits: 15,
    maxProjects: 2,
    maxMcpConnectors: 2,
    allowCustomDomains: false,
    prioritySupport: false,
    features: [
      '15 credits/month (up to 5 full builds)',
      'Up to 2 saved projects',
      'Up to 2 active connectors',
      'Free web2js.com subdomains',
      'Live preview & source ZIP export',
    ],
  },
  {
    id: 'professional',
    name: 'Professional',
    price: '$29',
    annualPrice: '$24',
    period: '/month',
    summary: 'For creators and freelancers shipping custom-domain sites every week.',
    monthlyCredits: 300,
    maxProjects: 25,
    maxMcpConnectors: 8,
    allowCustomDomains: true,
    prioritySupport: false,
    featured: true,
    features: [
      '300 credits/month (~100 full builds)',
      'Up to 25 saved projects',
      'Up to 8 active connectors',
      'Custom domains with auto DNS detection',
      'Full analytics & source ZIP export',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    price: '$129',
    annualPrice: '$99',
    period: '/month',
    summary: 'For agencies and teams managing client sites with pooled credits.',
    monthlyCredits: 2000,
    maxProjects: null,
    maxMcpConnectors: null,
    allowCustomDomains: true,
    prioritySupport: true,
    features: [
      '2,000 pooled credits/month (~666 builds)',
      'Unlimited saved projects & workspaces',
      'Unlimited connectors',
      'Custom domains with auto DNS detection',
      'Priority live support & onboarding',
    ],
  },
];

export const PLAN_STORAGE_KEY = 'web2js_selected_plan_v1';
const CREDITS_STORAGE_PREFIX = 'web2js_monthly_credits_v2_';

export function normalizePlanTier(raw: string | null | undefined): WorkspacePlanTier {
  if (raw === 'enterprise') return 'enterprise';
  if (raw === 'professional' || raw === 'premium' || raw === 'pro') return 'professional';
  return 'free';
}

export function getPlanConfig(tier: WorkspacePlanTier): PlanDefinition {
  return WORKSPACE_PLANS.find((p) => p.id === tier) ?? WORKSPACE_PLANS[0];
}

export function getCurrentMonthKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

interface StoredCreditRecord {
  monthKey: string;
  used: number;
}

export function getCreditsUsedThisMonth(userId: string): number {
  const monthKey = getCurrentMonthKey();
  try {
    const raw = localStorage.getItem(`${CREDITS_STORAGE_PREFIX}${userId}`);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<StoredCreditRecord>;
    if (parsed.monthKey !== monthKey || typeof parsed.used !== 'number') return 0;
    return Math.max(0, Math.floor(parsed.used));
  } catch {
    return 0;
  }
}

export function consumeCredits(userId: string, amount = CREDIT_COST_EDIT): number {
  const monthKey = getCurrentMonthKey();
  const nextUsed = getCreditsUsedThisMonth(userId) + Math.max(0, Math.floor(amount));
  try {
    const payload: StoredCreditRecord = { monthKey, used: nextUsed };
    localStorage.setItem(`${CREDITS_STORAGE_PREFIX}${userId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
  return nextUsed;
}

export function getCreditsRemaining(tier: WorkspacePlanTier, usedThisMonth: number): number {
  const cfg = getPlanConfig(tier);
  return Math.max(0, cfg.monthlyCredits - usedThisMonth);
}

export function formatCreditsLabel(tier: WorkspacePlanTier, usedThisMonth: number): string {
  const cfg = getPlanConfig(tier);
  const remaining = Math.max(0, cfg.monthlyCredits - usedThisMonth);
  return `${remaining.toLocaleString()}/${cfg.monthlyCredits.toLocaleString()} credits left`;
}

// Backwards-compatible aliases
export const getCreditsUsedToday = getCreditsUsedThisMonth;
export const consumeDailyCredit = consumeCredits;
