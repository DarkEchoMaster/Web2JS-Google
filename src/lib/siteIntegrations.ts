import { isGoogleWorkspaceConnected } from './googleWorkspace.ts';

export type ConnectorCategory = 'home' | 'grow' | 'sell';
export type ConnectorProvider =
  | 'google-calendar'
  | 'gmail'
  | 'google-sheets'
  | 'google-drive'
  | 'google-docs'
  | 'google-slides'
  | 'oauth'
  | 'standard'
  | 'custom';
export type OAuthConnectorId = 'github' | 'discord' | 'slack' | 'notion' | 'mailchimp';

export function isGoogleWorkspaceProvider(provider: ConnectorProvider): boolean {
  return (
    provider === 'google-calendar' ||
    provider === 'gmail' ||
    provider === 'google-sheets' ||
    provider === 'google-drive' ||
    provider === 'google-docs' ||
    provider === 'google-slides'
  );
}

export interface ConnectorItem {
  id: string;
  name: string;
  categories: ConnectorCategory[];
  description: string;
  actionHint: string;
  promptExample: string;
  searchKeywords: string;
  provider: ConnectorProvider;
  oauthProvider?: OAuthConnectorId;
  enabled: boolean;
  isCustom?: boolean;
}

const CONNECTORS_STORAGE_KEY = 'web2js_connectors_v2';

export const DEFAULT_CONNECTORS: ConnectorItem[] = [
  {
    id: 'google-search-console',
    name: 'Google Search Console',
    categories: ['home', 'grow'],
    description: 'Track search rankings, indexing status, and top keywords for your published site.',
    actionHint: 'Add sitemap & search indexing hooks',
    promptExample: 'Connect my site metadata and sitemap for Google Search Console',
    searchKeywords: 'seo search ranking sitemap indexing keywords google',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'firebase-cloud-messaging',
    name: 'Firebase Cloud Messaging',
    categories: ['home', 'grow'],
    description: 'Send browser push alerts and updates when users interact with your website.',
    actionHint: 'Add push notification opt-in prompt',
    promptExample: 'Add a push notification opt-in wired for Firebase Cloud Messaging',
    searchKeywords: 'push notifications alerts messages fcm firebase welcome',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    categories: ['home', 'grow'],
    description: 'Sign in once with Google so booking and calendar forms on your websites can view slots and add events.',
    actionHint: 'Sync booking & calendar forms with Google Calendar',
    promptExample: 'Connect the calendar form with my Google Calendar',
    searchKeywords: 'calendar booking schedule appointment meeting event form google',
    provider: 'google-calendar',
    enabled: false,
  },
  {
    id: 'firecrawl',
    name: 'Firecrawl',
    categories: ['home', 'grow'],
    description: 'Pull structured website content and feeds directly into pages or knowledge sections.',
    actionHint: 'Add live content import workflow',
    promptExample: 'Add a content import panel prepared for Firecrawl',
    searchKeywords: 'scrape crawl import content feed firecrawl',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'google-ads',
    name: 'Google Ads',
    categories: ['home', 'grow', 'sell'],
    description: 'Measure landing page conversions and campaign sign-ups from Google Ads.',
    actionHint: 'Track conversions on CTAs and forms',
    promptExample: 'Add conversion tracking events for Google Ads on my signup form',
    searchKeywords: 'ads conversion tracking campaign marketing ppc google',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'microsoft-outlook',
    name: 'Microsoft Outlook',
    categories: ['home', 'sell'],
    description: 'Connect contact forms and follow-up actions with your Microsoft Outlook mailbox.',
    actionHint: 'Send follow-ups & schedule via Outlook',
    promptExample: 'Connect my contact form notifications to Microsoft Outlook',
    searchKeywords: 'email outlook microsoft mail contact welcome signs up calendar',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'google-analytics',
    name: 'Google Analytics',
    categories: ['home', 'grow'],
    description: 'Track page views, button clicks, and conversion funnels across your website.',
    actionHint: 'Add event tracking across key actions',
    promptExample: 'Add Google Analytics event tracking to navigation and forms',
    searchKeywords: 'analytics traffic stats visitors events ga4 google',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'gmail',
    name: 'Gmail',
    categories: ['home', 'grow'],
    description: 'Send welcome emails, contact replies, and signup confirmations directly from your connected Gmail account.',
    actionHint: 'Send a welcome email when someone signs up',
    promptExample: 'Connect the signup form to send a welcome email with Gmail',
    searchKeywords: 'email gmail welcome message signup contact mail google',
    provider: 'gmail',
    enabled: false,
  },
  {
    id: 'google-sheets',
    name: 'Google Sheets',
    categories: ['home', 'grow', 'sell'],
    description: 'Create spreadsheets and automatically log form entries, leads, and orders into live rows.',
    actionHint: 'Log form leads to Google Sheets',
    promptExample: 'Connect the lead form to log entries into Google Sheets',
    searchKeywords: 'spreadsheet sheets leads table export csv google',
    provider: 'google-sheets',
    enabled: false,
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    categories: ['home', 'grow'],
    description: 'Save website exports, notes, and downloadable resources to Google Drive files created with web2js.',
    actionHint: 'Save and list resources in Google Drive',
    promptExample: 'Connect the resources page to save and list files from Google Drive',
    searchKeywords: 'files storage docs pdf folder drive google',
    provider: 'google-drive',
    enabled: false,
  },
  {
    id: 'google-docs',
    name: 'Google Docs',
    categories: ['home', 'grow'],
    description: 'Create and update Google Docs directly from website forms, drafts, or notes.',
    actionHint: 'Create or append content to Google Docs',
    promptExample: 'Connect this form to save submissions into a Google Doc',
    searchKeywords: 'docs document writing notes draft report google',
    provider: 'google-docs',
    enabled: false,
  },
  {
    id: 'google-slides',
    name: 'Google Slides',
    categories: ['home', 'grow'],
    description: 'Create presentation decks and add new slides from website content or proposals.',
    actionHint: 'Create decks and append slides in Google Slides',
    promptExample: 'Add a button to generate a summary deck in Google Slides',
    searchKeywords: 'slides presentation deck pitch powerpoint google',
    provider: 'google-slides',
    enabled: false,
  },
  {
    id: 'stripe',
    name: 'Stripe',
    categories: ['sell'],
    description: 'Accept card payments, subscriptions, and one-time checkouts on your site.',
    actionHint: 'Add checkout flow & pricing buttons',
    promptExample: 'Connect my pricing buttons to a Stripe checkout flow',
    searchKeywords: 'payments checkout billing cards stripe subscribe shop',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'shopify',
    name: 'Shopify',
    categories: ['sell'],
    description: 'Sync storefront product cards, cart items, and checkout links from Shopify.',
    actionHint: 'Connect product catalog & cart',
    promptExample: 'Connect the store product grid to Shopify checkout',
    searchKeywords: 'ecommerce store cart products shopify sell',
    provider: 'standard',
    enabled: false,
  },
  {
    id: 'github',
    name: 'GitHub',
    categories: ['home', 'grow'],
    description: 'Link your GitHub account to sync repositories, issues, and publish releases from your workflow.',
    actionHint: 'Connect GitHub via OAuth 2.0',
    promptExample: 'Connect my portfolio showcase with my GitHub repositories',
    searchKeywords: 'github repo git code oauth developer deploy',
    provider: 'oauth',
    oauthProvider: 'github',
    enabled: false,
  },
  {
    id: 'discord',
    name: 'Discord',
    categories: ['home', 'grow'],
    description: 'Connect your Discord account to link community invites, alerts, and member sign-ins.',
    actionHint: 'Connect Discord via OAuth 2.0',
    promptExample: 'Add a community hub connected to Discord',
    searchKeywords: 'discord chat community server alerts oauth',
    provider: 'oauth',
    oauthProvider: 'discord',
    enabled: false,
  },
  {
    id: 'mailchimp',
    name: 'Mailchimp',
    categories: ['grow', 'sell'],
    description: 'Capture newsletter sign-ups and send automated welcome emails to subscribers.',
    actionHint: 'Send a welcome email when someone signs up',
    promptExample: 'Connect the newsletter form to Mailchimp',
    searchKeywords: 'newsletter welcome email subscriber audience mailchimp marketing oauth',
    provider: 'oauth',
    oauthProvider: 'mailchimp',
    enabled: false,
  },
  {
    id: 'slack',
    name: 'Slack',
    categories: ['grow'],
    description: 'Post instant team alerts whenever a visitor submits a booking or inquiry form.',
    actionHint: 'Notify a Slack channel on form submit',
    promptExample: 'Send an alert to Slack when someone submits the contact form',
    searchKeywords: 'chat alerts team notify webhook slack oauth',
    provider: 'oauth',
    oauthProvider: 'slack',
    enabled: false,
  },
  {
    id: 'notion',
    name: 'Notion',
    categories: ['grow'],
    description: 'Publish help docs, changelogs, or roadmap databases from Notion.',
    actionHint: 'Sync docs & database entries',
    promptExample: 'Connect the docs section with Notion',
    searchKeywords: 'docs wiki database notes notion oauth',
    provider: 'oauth',
    oauthProvider: 'notion',
    enabled: false,
  },
];

export function loadConnectors(): ConnectorItem[] {
  let stored: ConnectorItem[] | null = null;
  try {
    const raw = localStorage.getItem(CONNECTORS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) stored = parsed as ConnectorItem[];
    }
  } catch {
    stored = null;
  }

  const enabledMap = new Map<string, boolean>();
  const customItems: ConnectorItem[] = [];

  if (stored) {
    for (const item of stored) {
      if (item.isCustom) {
        customItems.push(item);
      } else {
        enabledMap.set(item.id, Boolean(item.enabled));
      }
    }
  }

  const workspaceLive = isGoogleWorkspaceConnected();

  const merged = DEFAULT_CONNECTORS.map((item) => ({
    ...item,
    enabled: isGoogleWorkspaceProvider(item.provider)
      ? workspaceLive
      : item.provider === 'oauth'
      ? false
      : Boolean(enabledMap.get(item.id)),
  }));

  return [...merged, ...customItems];
}

export function saveConnectors(items: ConnectorItem[]): void {
  try {
    const toStore = items.map((item) => ({
      ...item,
      // Do not persist Google Workspace or OAuth connected states — always reflect live session.
      enabled:
        isGoogleWorkspaceProvider(item.provider) || item.provider === 'oauth'
          ? false
          : item.enabled,
    }));
    localStorage.setItem(CONNECTORS_STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // Ignore storage errors
  }
}

export function getActiveConnectorsForPrompt(): Array<{
  id: string;
  name: string;
  category: string;
  description: string;
  actionHint: string;
  provider: string;
  connected: boolean;
}> {
  return loadConnectors()
    .filter((item) => item.enabled)
    .map((item) => ({
      id: item.id,
      name: item.name,
      category: item.categories.join(', '),
      description: item.description,
      actionHint: item.actionHint,
      provider: item.provider,
      connected: true,
    }));
}

// Keep legacy compatibility exports so siteCompiler.ts builds cleanly
export interface SiteIntegrationConfig {
  id: string;
  enabled: boolean;
  value: string;
}

export function loadSiteIntegrations(): SiteIntegrationConfig[] {
  return [];
}

export function injectSiteIntegrations(
  html: string,
  _integrations: SiteIntegrationConfig[]
): string {
  return html;
}
