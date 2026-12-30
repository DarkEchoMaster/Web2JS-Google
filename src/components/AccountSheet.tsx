import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  HelpCircle,
  Inbox,
  LogOut,
  Mail,
  MessageSquare,
  Moon,
  Plug2,
  Send,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { WebsiteDocument } from '../types.ts';
import type { ChatThreadSummary } from './ChatsView.tsx';
import {
  formatCreditsLabel,
  getPlanConfig,
  type WorkspacePlanTier,
} from '../lib/planLimits.ts';
import { BottomSheet } from './BottomSheet.tsx';
import mcpThumb from '../assets/images/whatsnew_mcp_oauth_1798396091419.jpg';
import creditsThumb from '../assets/images/whatsnew_credits_tiers_1798396091828.jpg';
import publishThumb from '../assets/images/whatsnew_publish_domains_1798396090858.jpg';

type SubPanel = 'menu' | 'inbox' | 'whats-new' | 'settings' | 'support' | 'docs';

interface SupportMessage {
  id: string;
  sender: 'user' | 'system';
  text: string;
  topic?: string;
  timestamp: string;
  ticketId?: string;
}

interface WhatsNewItem {
  id: string;
  title: string;
  summary: string;
  date: string;
  image: string;
  details: string[];
}

const WHATS_NEW_ITEMS: WhatsNewItem[] = [
  {
    id: 'mcp-oauth',
    title: 'One-tap connectors & Google Calendar',
    summary: 'Sign in once with Google Calendar or enable website connectors like Search Console, Analytics, Outlook, and Stripe.',
    date: 'New',
    image: mcpThumb,
    details: [
      'Sign in with Google Calendar to let booking and calendar forms view upcoming events and create new bookings with your permission.',
      'Search connectors by what you want to do, such as sending welcome emails or syncing bookings.',
      'Tap "Use in prompt" on any connector to wire it straight into your website.',
    ],
  },
  {
    id: 'monthly-credits',
    title: 'Monthly credits & updated Free / Pro / Enterprise plans',
    summary: 'Predictable monthly credit pools powered by fast Google Gemini generation.',
    date: 'New',
    image: creditsThumb,
    details: [
      'Free ($0/mo) includes 15 credits/month, up to 2 projects, and 2 active connectors.',
      'Professional ($29/mo) includes 300 credits/month, up to 25 projects, 8 connectors, and custom domains.',
      'Enterprise ($129/mo) includes 2,000 pooled credits/month, unlimited projects & connectors, and priority support.',
    ],
  },
  {
    id: 'publish-domains',
    title: 'Unified Publish & auto-detected domains',
    summary: 'Connect custom domains directly inside Publish with automatic DNS provider detection.',
    date: 'Recent',
    image: publishThumb,
    details: [
      'Removed the separate Domains page so publishing, subdomains, and custom domains live in one sheet.',
      'Automatically detects Cloudflare (recommended), GoDaddy, Namecheap, Squarespace, Route 53, Porkbun, and more.',
      'New projects and chats are created immediately when a build starts so you never lose drafts.',
    ],
  },
];

function supportStorageKey(email: string): string {
  return `web2js_support_thread_v1_${email.toLowerCase() || 'guest'}`;
}

function loadSupportThread(email: string): SupportMessage[] {
  try {
    const raw = localStorage.getItem(supportStorageKey(email));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SupportMessage[]) : [];
  } catch {
    return [];
  }
}

interface AccountSheetProps {
  open: boolean;
  displayName: string;
  userEmail: string;
  userInitial: string;
  photoURL?: string;
  emailVerified: boolean;
  darkMode: boolean;
  currentPlan: WorkspacePlanTier;
  creditsUsedToday: number;
  sites: WebsiteDocument[];
  chatThreads: ChatThreadSummary[];
  activeWorkspaceName: string;
  onClose: () => void;
  onToggleDarkMode: () => void;
  onOpenPlans: () => void;
  onOpenConnectors: () => void;
  onOpenAnalytics: () => void;
  onOpenSite: (site: WebsiteDocument) => void;
  onResendVerification: () => void;
  onSignOut: () => void;
}

export function AccountSheet({
  open,
  displayName,
  userEmail,
  userInitial,
  photoURL,
  emailVerified,
  darkMode,
  currentPlan,
  creditsUsedToday,
  sites,
  chatThreads,
  activeWorkspaceName,
  onClose,
  onToggleDarkMode,
  onOpenPlans,
  onOpenConnectors,
  onOpenAnalytics,
  onOpenSite,
  onResendVerification,
  onSignOut,
}: AccountSheetProps) {
  const [panel, setPanel] = useState<SubPanel>('menu');
  const [verificationSent, setVerificationSent] = useState(false);
  const [expandedNewsId, setExpandedNewsId] = useState<string | null>(WHATS_NEW_ITEMS[0].id);

  // Live Support state
  const [supportTopic, setSupportTopic] = useState('Build & Editing');
  const [supportDraft, setSupportDraft] = useState('');
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>(() =>
    loadSupportThread(userEmail)
  );

  useEffect(() => {
    if (open) {
      setSupportMessages(loadSupportThread(userEmail));
    }
  }, [open, userEmail]);

  const planConfig = getPlanConfig(currentPlan);
  const publishedSites = sites.filter((s) => s.status === 'published');
  const creditsLabel = formatCreditsLabel(currentPlan, creditsUsedToday);
  const creditPercent = Math.max(
    0,
    Math.min(100, ((planConfig.monthlyCredits - creditsUsedToday) / planConfig.monthlyCredits) * 100)
  );

  function handleClose() {
    setPanel('menu');
    onClose();
  }

  function handleSendSupport(e: FormEvent) {
    e.preventDefault();
    const cleaned = supportDraft.trim();
    if (!cleaned) return;
    const now = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const ticketId = `W2J-${String(Date.now()).slice(-5)}`;
    const userMsg: SupportMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: cleaned,
      topic: supportTopic,
      timestamp: now,
    };
    const confirmMsg: SupportMessage = {
      id: `s-${Date.now() + 1}`,
      sender: 'system',
      ticketId,
      text: planConfig.prioritySupport
        ? `Priority ticket ${ticketId} created under ${supportTopic}. Our support team is alerted and will reply to ${userEmail}.`
        : `Ticket ${ticketId} logged under ${supportTopic}. We'll follow up at ${userEmail}. You can also email support@web2js.com directly for urgent help.`,
      timestamp: now,
    };
    const next = [...supportMessages, userMsg, confirmMsg];
    setSupportMessages(next);
    setSupportDraft('');
    try {
      localStorage.setItem(supportStorageKey(userEmail), JSON.stringify(next.slice(-30)));
    } catch {
      // Ignore storage errors
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={handleClose}
      ariaLabel="Account menu"
      maxWidthClass="sm:max-w-[480px]"
      maxHeightClass="max-h-[90vh]"
    >
      {/* Sub-panel header */}
      {panel !== 'menu' && (
        <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setPanel('menu')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-black dark:text-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>
              {panel === 'inbox' && 'Inbox'}
              {panel === 'whats-new' && "What's new"}
              {panel === 'settings' && 'Account settings'}
              {panel === 'support' && 'Live support'}
              {panel === 'docs' && 'Documentation'}
            </span>
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close account sheet"
            className="w-8 h-8 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Body */}
      <div className="overflow-y-auto flex-1">
        {panel === 'menu' && (
          <div className="py-2">
            {/* Profile Header */}
            <button
              type="button"
              onClick={() => setPanel('settings')}
              className="w-full px-5 py-3.5 flex items-center gap-3.5 hover:bg-neutral-50 dark:hover:bg-neutral-900/70 transition-colors text-left cursor-pointer"
            >
              <span className="w-11 h-11 rounded-[10px] bg-black text-white dark:bg-white dark:text-black font-bold text-base flex items-center justify-center overflow-hidden shrink-0">
                {photoURL ? (
                  <img
                    src={photoURL}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  userInitial
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-bold text-black dark:text-white truncate">
                  {displayName}
                </div>
                <div className="text-xs text-neutral-500 truncate">{userEmail}</div>
              </div>
              <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
            </button>

            {/* Daily Credits Compact Meter */}
            <div className="mx-5 my-2 p-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-black dark:text-white">
                  {planConfig.name} plan
                </span>
                <span className="text-neutral-600 dark:text-neutral-400 tabular-nums">
                  {creditsLabel}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-black dark:bg-white transition-all"
                  style={{ width: `${creditPercent}%` }}
                />
              </div>
            </div>

            <div className="px-2 py-1">
              <button
                type="button"
                onClick={() => setPanel('inbox')}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <Inbox className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span className="flex-1">Inbox</span>
                {publishedSites.length > 0 && (
                  <span className="text-xs font-medium text-neutral-500">
                    {publishedSites.length}
                  </span>
                )}
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setPanel('whats-new')}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <span className="relative shrink-0">
                  <Bell className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300" />
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-black dark:bg-white ring-2 ring-white dark:ring-[#0A0A0A]" />
                </span>
                <span className="flex-1">What&apos;s new</span>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>
            </div>

            <div className="my-1.5 mx-5 border-t border-neutral-200 dark:border-neutral-800" />

            <div className="px-2 py-1">
              <button
                type="button"
                onClick={() => setPanel('settings')}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <Settings className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span className="flex-1">Account settings</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onOpenPlans();
                }}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <CreditCard className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span className="flex-1">Plans &amp; credits</span>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300">
                  {planConfig.name}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onOpenConnectors();
                }}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <Plug2 className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span className="flex-1">Connectors</span>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onOpenAnalytics();
                }}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <BarChart3 className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span className="flex-1">Analytics</span>
              </button>

              <button
                type="button"
                onClick={() => setPanel('support')}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <HelpCircle className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span className="flex-1">Live support</span>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setPanel('docs')}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <BookOpen className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span className="flex-1">Documentation</span>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={onToggleDarkMode}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                {darkMode ? (
                  <Sun className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                ) : (
                  <Moon className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                )}
                <span className="flex-1">Appearance</span>
                <span className="text-xs text-neutral-500 font-medium">
                  {darkMode ? 'Dark' : 'Light'}
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>
            </div>

            <div className="my-1.5 mx-5 border-t border-neutral-200 dark:border-neutral-800" />

            <div className="px-2 pb-3">
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onSignOut();
                }}
                className="w-full px-3.5 py-3 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3.5 text-[15px] font-medium text-black dark:text-white text-left cursor-pointer"
              >
                <LogOut className="w-[18px] h-[18px] text-neutral-700 dark:text-neutral-300 shrink-0" />
                <span>Log out</span>
              </button>
            </div>
          </div>
        )}

        {panel === 'inbox' && (
          <div className="p-5 space-y-3">
            {publishedSites.length === 0 && chatThreads.length === 0 ? (
              <div className="py-12 text-center">
                <Inbox className="w-8 h-8 mx-auto text-neutral-400 mb-3" />
                <p className="text-sm font-semibold text-black dark:text-white">
                  No activity yet
                </p>
                <p className="text-xs text-neutral-500 mt-1">
                  Published sites and recent builds will appear here.
                </p>
              </div>
            ) : (
              <>
                {publishedSites.map((site) => (
                  <button
                    key={site.id}
                    type="button"
                    onClick={() => {
                      handleClose();
                      onOpenSite(site);
                    }}
                    className="w-full p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-black dark:text-white truncate">
                        {site.name} is live
                      </div>
                      <div className="text-xs text-neutral-500 truncate mt-0.5">
                        {site.customDomain || `${site.slug}.web2js.com`}
                      </div>
                    </div>
                    <span className="text-xs font-medium text-neutral-500 shrink-0">
                      {site.viewsCount || 0} views
                    </span>
                  </button>
                ))}
                {chatThreads.slice(0, 6).map((thread) => {
                  const matched = sites.find((s) => s.id === thread.siteId);
                  return (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => {
                        if (matched) {
                          handleClose();
                          onOpenSite(matched);
                        }
                      }}
                      className="w-full p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900 text-left cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-black dark:text-white truncate">
                          {thread.title}
                        </span>
                        <span className="text-[11px] text-neutral-500 shrink-0">
                          {thread.updatedAt}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500 truncate mt-0.5">
                        {thread.lastPrompt}
                      </p>
                    </button>
                  );
                })}
              </>
            )}
          </div>
        )}

        {panel === 'whats-new' && (
          <div className="p-5 space-y-3.5">
            {WHATS_NEW_ITEMS.map((item) => {
              const expanded = expandedNewsId === item.id;
              return (
                <article
                  key={item.id}
                  className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-white dark:bg-[#0D0D0D]"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedNewsId(expanded ? null : item.id)}
                    className="w-full text-left cursor-pointer"
                  >
                    <div className="aspect-[16/9] w-full bg-neutral-100 dark:bg-neutral-900 overflow-hidden border-b border-neutral-200 dark:border-neutral-800">
                      <img
                        src={item.image}
                        alt={item.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-black dark:text-white leading-snug">
                          {item.title}
                        </h3>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 shrink-0">
                          {item.date}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                        {item.summary}
                      </p>
                      <div className="pt-1 flex items-center gap-1 text-xs font-semibold text-black dark:text-white">
                        <span>{expanded ? 'Hide details' : 'Read more'}</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            expanded ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </div>
                  </button>

                  {expanded && (
                    <div className="px-4 pb-4 pt-2 border-t border-neutral-100 dark:border-neutral-900 space-y-2 bg-neutral-50/70 dark:bg-neutral-950">
                      {item.details.map((line) => (
                        <div key={line} className="flex items-start gap-2 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                          <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{line}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {panel === 'settings' && (
          <div className="p-5 space-y-4">
            <div className="p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-neutral-500">Display name</span>
                <span className="text-sm font-semibold text-black dark:text-white truncate">
                  {displayName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-neutral-500">Email</span>
                <span className="text-sm font-medium text-black dark:text-white truncate">
                  {userEmail}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-neutral-500">Verification</span>
                {emailVerified ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-black dark:text-white">
                    <Check className="w-3.5 h-3.5" /> Verified
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onResendVerification();
                      setVerificationSent(true);
                    }}
                    className="text-xs font-semibold underline cursor-pointer"
                  >
                    {verificationSent ? 'Link sent' : 'Send link'}
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-neutral-500">Workspace</span>
                <span className="text-sm font-medium text-black dark:text-white truncate">
                  {activeWorkspaceName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-neutral-500">Current plan</span>
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    onOpenPlans();
                  }}
                  className="text-sm font-semibold text-black dark:text-white underline cursor-pointer"
                >
                  {planConfig.name}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-neutral-500">Monthly credits</span>
                <span className="text-xs font-semibold tabular-nums">{creditsLabel}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800">
                <div className="text-xs text-neutral-500">Saved sites</div>
                <div className="text-2xl font-bold mt-1">
                  {sites.length}
                  {planConfig.maxProjects !== null && (
                    <span className="text-sm font-normal text-neutral-500">
                      /{planConfig.maxProjects}
                    </span>
                  )}
                </div>
              </div>
              <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800">
                <div className="text-xs text-neutral-500">Published</div>
                <div className="text-2xl font-bold mt-1">{publishedSites.length}</div>
              </div>
            </div>

            <button
              type="button"
              onClick={onToggleDarkMode}
              className="w-full h-11 px-4 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-sm font-semibold flex items-center justify-between cursor-pointer"
            >
              <span>Theme appearance</span>
              <span className="text-neutral-500">{darkMode ? 'Dark mode' : 'Light mode'}</span>
            </button>
          </div>
        )}

        {panel === 'support' && (
          <div className="p-5 space-y-4">
            {/* Live Support Header */}
            <div className="p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <MessageSquare className="w-4 h-4" />
                  <span>Live support desk</span>
                </div>
                <p className="text-xs text-neutral-500">
                  {planConfig.prioritySupport
                    ? 'Enterprise priority queue enabled.'
                    : 'Send a message to start a support ticket.'}
                </p>
              </div>
              <a
                href={`mailto:support@web2js.com?subject=${encodeURIComponent(
                  `[web2js ${planConfig.name}] ${supportTopic}`
                )}`}
                className="h-8 px-2.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Email</span>
              </a>
            </div>

            {/* Thread */}
            <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-3 min-h-[160px] max-h-[240px] overflow-y-auto bg-white dark:bg-[#0D0D0D]">
              {supportMessages.length === 0 ? (
                <div className="py-6 text-center text-xs text-neutral-500">
                  Need help with a build, custom domain, connector, or billing? Drop a message below to open a ticket.
                </div>
              ) : (
                supportMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${
                      m.sender === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[88%] rounded-[10px] px-3 py-2 text-xs leading-relaxed ${
                        m.sender === 'user'
                          ? 'bg-black text-white dark:bg-white dark:text-black'
                          : 'border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300'
                      }`}
                    >
                      {m.topic && (
                        <div className="text-[10px] opacity-70 mb-0.5 font-semibold">
                          {m.topic}
                        </div>
                      )}
                      {m.text}
                    </div>
                    <span className="text-[10px] text-neutral-400 mt-1">{m.timestamp}</span>
                  </div>
                ))
              )}
            </div>

            {/* Live Support Composer */}
            <form onSubmit={handleSendSupport} className="space-y-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {['Build & Editing', 'Custom Domains', 'Connectors', 'Credits & Billing'].map(
                  (topic) => (
                    <button
                      key={topic}
                      type="button"
                      onClick={() => setSupportTopic(topic)}
                      className={`px-2.5 py-1 rounded-[10px] text-[11px] font-semibold whitespace-nowrap border cursor-pointer ${
                        supportTopic === topic
                          ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {topic}
                    </button>
                  )
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={supportDraft}
                  onChange={(e) => setSupportDraft(e.target.value)}
                  placeholder="Describe what you need help with..."
                  className="flex-1 min-w-0 h-10 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-sm focus:outline-none focus:border-black dark:focus:border-white"
                />
                <button
                  type="submit"
                  disabled={!supportDraft.trim()}
                  aria-label="Send support message"
                  className="primary-btn h-10 px-3.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </div>
            </form>

            {/* Quick FAQ */}
            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
              <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800">
                <h3 className="text-xs font-semibold">Custom domain not verifying?</h3>
                <p className="text-[11px] text-neutral-500 mt-1 leading-relaxed">
                  Open Publish → Add domain, copy the CNAME and TXT records into your DNS host, wait 1–5 minutes, and click Verify.
                </p>
              </div>
              <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800">
                <h3 className="text-xs font-semibold">How do credits work?</h3>
                <p className="text-[11px] text-neutral-500 mt-1 leading-relaxed">
                  Each full multi-page website build uses 3 credits and each follow-up edit uses 1 credit. Monthly credits reset on the 1st of every month.
                </p>
              </div>
            </div>
          </div>
        )}

        {panel === 'docs' && (
          <div className="p-5 space-y-3">
            {[
              {
                title: '1. Instant projects & chats',
                body: 'When you submit a prompt, web2js immediately creates a saved draft project and chat thread while your HTML, CSS, and JavaScript are being built.',
              },
              {
                title: '2. Build & edit any web project',
                body: 'Describe websites, hubs, tools, portfolios, 2D games, or 3D experiences. Follow-up prompts edit your existing code in place, or ask to pivot to start fresh.',
              },
              {
                title: '3. Credits & plan tiers',
                body: 'Free ($0/mo) gives 15 monthly credits (2 projects, 2 connectors). Professional ($29/mo) gives 300 monthly credits (25 projects, 8 connectors, custom domains). Enterprise ($129/mo) gives 2,000 pooled monthly credits with unlimited projects and connectors.',
              },
              {
                title: '4. Connectors & Google Calendar',
                body: 'Open Connectors to sign in with Google Calendar or enable integrations like Google Analytics, Search Console, Outlook, and Stripe. Once enabled, ask in chat — for example, "Connect the calendar form with my Google Calendar."',
              },
              {
                title: '5. Publish & custom domains',
                body: 'Open Publish in Studio or Projects to claim a free web2js.com subdomain, set public/unlisted visibility, or add a custom domain with automatic DNS provider detection.',
              },
              {
                title: '6. Analytics & source export',
                body: 'Monitor live views, traffic sources, and device splits on desktop or mobile. Export clean index.html, styles.css, and app.js as a single HTML file or ZIP anytime.',
              },
            ].map((doc) => (
              <div
                key={doc.title}
                className="p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 space-y-1"
              >
                <h3 className="text-sm font-semibold text-black dark:text-white">{doc.title}</h3>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {doc.body}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
