import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  Download,
  Globe,
  Link2Off,
  Lock,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  BASE_HOST_DOMAIN,
  EDGE_CNAME_TARGET,
  type DnsCheckResult,
  type WebsiteDocument,
} from '../types.ts';
import {
  generateVerificationToken,
  isValidDomain,
  isValidSlug,
  normalizeDomain,
  slugify,
} from '../lib/validation.ts';
import {
  runSiteSecurityAudit,
} from '../lib/cloudflareWorker.ts';
import { downloadSiteZip } from '../lib/exportZip.ts';
import { BrandMark } from './BrandMark.tsx';
import { BottomSheet } from './BottomSheet.tsx';

interface PublishSheetProps {
  open: boolean;
  site: WebsiteDocument;
  publishing: boolean;
  allowCustomDomains: boolean;
  onOpenPlans: () => void;
  onClose: () => void;
  onPublish: (options: {
    slug: string;
    visibility: 'public' | 'unlisted';
    customDomain: string;
  }) => Promise<void>;
  onUnpublish: () => Promise<void>;
  onSaveDomain: (payload: {
    slug: string;
    customDomain: string;
    domainVerified: boolean;
    cloudflareProxied: boolean;
  }) => Promise<void>;
  onDeleteSite: () => Promise<void>;
}

export function PublishSheet({
  open,
  site,
  publishing,
  allowCustomDomains,
  onOpenPlans,
  onClose,
  onPublish,
  onUnpublish,
  onSaveDomain,
  onDeleteSite,
}: PublishSheetProps) {
  const [slugInput, setSlugInput] = useState(site.slug);
  const [editingSlug, setEditingSlug] = useState(false);
  const [visibility, setVisibility] = useState<'public' | 'unlisted'>(
    site.visibility || 'public'
  );
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [addDomainOpen, setAddDomainOpen] = useState(false);
  const [domainInput, setDomainInput] = useState(site.customDomain || '');
  const [cloudflareProxied, setCloudflareProxied] = useState<boolean>(site.cloudflareProxied ?? true);
  const [verifyingDns, setVerifyingDns] = useState(false);
  const [dnsResult, setDnsResult] = useState<DnsCheckResult | null>(null);
  const [dnsRecordMode, setDnsRecordMode] = useState<'cname' | 'a' | 'txt'>('cname');
  const [edgeCname, setEdgeCname] = useState<string>(EDGE_CNAME_TARGET);
  const [edgeARecords, setEdgeARecords] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch('/api/domains/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg: { expectedCname?: string; expectedARecords?: string[] } | null) => {
        if (!cfg) return;
        if (cfg.expectedCname) setEdgeCname(cfg.expectedCname);
        if (Array.isArray(cfg.expectedARecords)) setEdgeARecords(cfg.expectedARecords);
      })
      .catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (open) {
      setSlugInput(site.slug);
      setVisibility(site.visibility || 'public');
      setDomainInput(site.customDomain || '');
      setCloudflareProxied(site.cloudflareProxied ?? true);
      setEditingSlug(false);
      setVisibilityOpen(false);
      setSecurityOpen(false);
      setMenuOpen(false);
      setConfirmDelete(false);
      setAddDomainOpen(Boolean(site.customDomain));
      setDnsResult(null);
      setError(null);
    }
  }, [open, site.id, site.slug, site.visibility, site.customDomain, site.cloudflareProxied]);

  const audit = useMemo(() => runSiteSecurityAudit(site), [site]);

  if (!open) return null;

  const isPublished = site.status === 'published';
  const cleanedSlug = slugify(slugInput || site.slug);
  const fullSubdomain = `https://${cleanedSlug}.${BASE_HOST_DOMAIN}`;
  const normalizedDomain = normalizeDomain(domainInput);
  const verifyToken = generateVerificationToken(site.id, cleanedSlug);

  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Clipboard may be blocked
    }
  }

  async function handleConfirmPublish() {
    setError(null);
    if (!isValidSlug(cleanedSlug)) {
      setError('Subdomain must be 3–48 lowercase letters, numbers, or hyphens.');
      return;
    }
    if (domainInput.trim() && !isValidDomain(normalizedDomain)) {
      setError('Enter a valid domain (for example, mysite.com) or clear it.');
      return;
    }
    setEditingSlug(false);
    await onPublish({
      slug: cleanedSlug,
      visibility,
      customDomain: domainInput.trim() ? normalizedDomain : '',
    });
  }

  async function handleVerifyCustomDomain() {
    setError(null);
    if (!isValidDomain(normalizedDomain)) {
      setError('Enter a valid public domain name first.');
      return;
    }
    setVerifyingDns(true);
    try {
      const res = await fetch('/api/domains/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: normalizedDomain,
          siteId: site.id,
          slug: cleanedSlug,
        }),
      });
      const data = (await res.json()) as DnsCheckResult & { error?: string };
      if (!res.ok) {
        setError(data.error || 'DNS verification failed.');
        return;
      }
      setDnsResult(data);
      if (data.verified) {
        await onSaveDomain({
          slug: cleanedSlug,
          customDomain: normalizedDomain,
          domainVerified: true,
          cloudflareProxied: data.provider?.id === 'cloudflare' ? cloudflareProxied : false,
        });
      }
    } catch {
      setError('Unable to reach DNS check endpoint.');
    } finally {
      setVerifyingDns(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      ariaLabel={isPublished ? 'Published site settings' : 'Publish site'}
      maxWidthClass="sm:max-w-[460px]"
    >
      <div className="overflow-y-auto flex-1">
        {/* Header: status dot + Published / Not published + overflow menu */}
        <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-2.5 h-2.5 rounded-[10px] shrink-0 ${
                isPublished
                  ? 'bg-black dark:bg-white'
                  : 'bg-neutral-300 dark:bg-neutral-600'
              }`}
              aria-hidden="true"
            />
            <h2
              id="publish-sheet-title"
              className="font-display text-lg font-bold tracking-tight"
            >
              {isPublished ? 'Published' : 'Not published'}
            </h2>
          </div>

          <div className="flex items-center gap-1 relative">
            <button
              type="button"
              aria-label="More publish options"
              onClick={() => setMenuOpen((prev) => !prev)}
              className="w-9 h-9 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center justify-center cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Close publish sheet"
              onClick={onClose}
              className="w-9 h-9 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} aria-hidden="true" />
                <div className="absolute right-0 top-10 z-20 w-52 rounded-[10px] bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 composer-shadow p-1.5 text-sm">
                  {isPublished && (
                    <a
                      href={`/s/${site.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setMenuOpen(false)}
                      className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5"
                    >
                      <ArrowUpRight className="w-4 h-4 text-neutral-500" />
                      <span>Open live site</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void downloadSiteZip(site);
                    }}
                    className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-neutral-500" />
                    <span>Export source ZIP</span>
                  </button>
                  {isPublished && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void onUnpublish();
                      }}
                      className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                    >
                      <Link2Off className="w-4 h-4 text-neutral-500" />
                      <span>Unpublish</span>
                    </button>
                  )}
                  <div className="my-1 h-px bg-neutral-200 dark:bg-neutral-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmDelete(true);
                    }}
                    className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete site</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="px-5 pb-5 space-y-4">
          {error && (
            <div className="rounded-[10px] border border-black/20 dark:border-white/25 bg-neutral-100 dark:bg-neutral-900 px-3.5 py-2.5 text-xs">
              {error}
            </div>
          )}

          {/* Delete confirmation */}
          {confirmDelete && (
            <div className="rounded-[10px] border border-black dark:border-white bg-neutral-50 dark:bg-neutral-900 p-4 space-y-3">
              <div className="text-sm font-semibold">Delete “{site.name}”?</div>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                This removes the site and frees its subdomain permanently.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="h-9 px-3.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteSite()}
                  className="primary-btn h-9 px-3.5 text-xs font-semibold cursor-pointer"
                >
                  Delete permanently
                </button>
              </div>
            </div>
          )}

          {/* Website URL Label + Add domain action (matches IMG_8898) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Website URL</span>
              <button
                type="button"
                onClick={() => setAddDomainOpen((prev) => !prev)}
                className="text-xs font-semibold underline underline-offset-4 hover:opacity-70 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{site.customDomain ? 'Manage domain' : 'Add domain'}</span>
              </button>
            </div>

            {/* Unified Subdomain + Visibility Box */}
            <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden bg-white dark:bg-[#0D0D0D]">
              {/* Subdomain Row */}
              <div className="p-3.5 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <BrandMark className="w-6 h-6 shrink-0" />
                  {editingSlug ? (
                    <div className="flex items-center min-w-0 flex-1">
                      <input
                        type="text"
                        autoFocus
                        value={slugInput}
                        onChange={(e) =>
                          setSlugInput(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            setEditingSlug(false);
                          }
                        }}
                        className="w-full min-w-0 bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-[10px] px-2.5 py-1 text-sm font-mono focus:outline-none"
                        placeholder="my-site"
                      />
                      <span className="text-xs font-mono text-neutral-500 pl-1.5 shrink-0">
                        .{BASE_HOST_DOMAIN}
                      </span>
                    </div>
                  ) : (
                    <div className="text-sm font-medium truncate font-mono">
                      <span className="text-black dark:text-white font-semibold">{cleanedSlug}</span>
                      <span className="text-neutral-500">.{BASE_HOST_DOMAIN}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={editingSlug ? 'Save subdomain' : 'Edit subdomain'}
                    onClick={() => setEditingSlug((prev) => !prev)}
                    className="w-8 h-8 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-300 cursor-pointer"
                  >
                    {editingSlug ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    aria-label="Copy subdomain URL"
                    onClick={() => void copy('url', fullSubdomain)}
                    className="w-8 h-8 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-300 cursor-pointer"
                  >
                    {copiedKey === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Visibility Row */}
              <button
                type="button"
                onClick={() => setVisibilityOpen((prev) => !prev)}
                className="w-full p-3.5 flex items-center justify-between gap-3 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900/60 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 text-sm">
                  {visibility === 'public' ? (
                    <Globe className="w-4 h-4 text-neutral-500 shrink-0" />
                  ) : (
                    <Lock className="w-4 h-4 text-neutral-500 shrink-0" />
                  )}
                  <span>
                    {visibility === 'public'
                      ? 'Visible to anyone with the link'
                      : 'Unlisted — link access only'}
                  </span>
                </div>
                <ChevronRight
                  className={`w-4 h-4 text-neutral-400 transition-transform ${
                    visibilityOpen ? 'rotate-90' : ''
                  }`}
                />
              </button>

              {visibilityOpen && (
                <div className="p-2.5 bg-neutral-50 dark:bg-neutral-950 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVisibility('public');
                      setVisibilityOpen(false);
                    }}
                    className={`h-9 rounded-[10px] text-xs font-semibold border cursor-pointer ${
                      visibility === 'public'
                        ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                        : 'border-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    Public
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVisibility('unlisted');
                      setVisibilityOpen(false);
                    }}
                    className={`h-9 rounded-[10px] text-xs font-semibold border cursor-pointer ${
                      visibility === 'unlisted'
                        ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                        : 'border-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    Unlisted
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Inline Add-Domain Schema */}
          {addDomainOpen && (
            <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#111111] p-3.5 space-y-3">
              {!allowCustomDomains ? (
                <div className="space-y-2.5 text-xs">
                  <div className="font-semibold text-black dark:text-white">
                    Custom domains require Professional or Enterprise
                  </div>
                  <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    Free plans include unlimited publishing on your free {BASE_HOST_DOMAIN} subdomain. Upgrade to attach custom domains with automatic DNS provider detection.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenPlans();
                    }}
                    className="primary-btn h-9 px-4 text-xs font-semibold cursor-pointer"
                  >
                    View plans
                  </button>
                </div>
              ) : (
                <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">Custom domain</span>
                {site.domainVerified && site.customDomain === normalizedDomain && normalizedDomain ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold">
                    <Check className="w-3 h-3" /> Verified
                  </span>
                ) : (
                  <span className="text-[11px] text-neutral-500">Auto-detects DNS provider</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={domainInput}
                  onChange={(e) => {
                    setDomainInput(e.target.value);
                    setDnsResult(null);
                  }}
                  placeholder="www.yourdomain.com"
                  className="flex-1 min-w-0 h-9 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black px-3 text-xs font-mono focus:outline-none focus:border-black dark:focus:border-white"
                />
                <button
                  type="button"
                  onClick={() => void handleVerifyCustomDomain()}
                  disabled={verifyingDns || !domainInput.trim()}
                  className="h-9 px-3 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${verifyingDns ? 'animate-spin' : ''}`} />
                  <span>Verify</span>
                </button>
              </div>

              <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                {dnsResult?.provider?.recordHint ||
                  'Point either a CNAME record (for subdomains/www) or an A record (for root domains) to web2js DNS, or verify ownership with the TXT record below.'}
              </p>

              {/* Segmented Record Type Selector: CNAME / A Record / TXT */}
              <div className="p-1 rounded-[10px] bg-neutral-200/70 dark:bg-neutral-900 grid grid-cols-3 gap-1 text-[11px] font-semibold">
                {(
                  [
                    { id: 'cname', label: 'CNAME' },
                    { id: 'a', label: 'A record' },
                    { id: 'txt', label: 'TXT verify' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDnsRecordMode(mode.id)}
                    className={`h-7 rounded-[8px] cursor-pointer transition-colors ${
                      dnsRecordMode === mode.id
                        ? 'bg-white dark:bg-black text-black dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black divide-y divide-neutral-200 dark:divide-neutral-800 text-[11px] font-mono">
                {dnsRecordMode === 'cname' && (
                  <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-sans font-semibold text-neutral-500">
                        CNAME · Host: {normalizedDomain.startsWith('www.') ? 'www' : normalizedDomain || 'www'}
                      </div>
                      <div className="truncate">{edgeCname}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copy('cname', edgeCname)}
                      className="font-sans font-semibold underline cursor-pointer shrink-0"
                    >
                      {copiedKey === 'cname' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}

                {dnsRecordMode === 'a' && (
                  <div className="px-3 py-2.5 space-y-2">
                    {edgeARecords.length > 0 ? (
                      edgeARecords.map((ip, idx) => (
                        <div key={ip} className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[10px] font-sans font-semibold text-neutral-500">
                              A · Host: @ (root domain)
                            </div>
                            <div className="truncate">{ip}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void copy(`a-${idx}`, ip)}
                            className="font-sans font-semibold underline cursor-pointer shrink-0"
                          >
                            {copiedKey === `a-${idx}` ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      ))
                    ) : (
                      <p className="font-sans text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                        Apex A-record IPs are not set yet on this host. Add <span className="font-mono text-black dark:text-white">EDGE_A_RECORDS</span> in your server or Cloudflare Worker environment (comma-separated IPv4s), or use the <span className="font-semibold text-black dark:text-white">CNAME</span> record (recommended for Cloudflare DNS flattening).
                      </p>
                    )}
                  </div>
                )}

                {dnsRecordMode === 'txt' && (
                  <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-sans font-semibold text-neutral-500 truncate">
                        TXT · _web2js.{normalizedDomain || 'yourdomain.com'}
                      </div>
                      <div className="truncate">{verifyToken}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copy('txt', verifyToken)}
                      className="font-sans font-semibold underline cursor-pointer shrink-0"
                    >
                      {copiedKey === 'txt' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}
              </div>

              {(!dnsResult?.provider || dnsResult.provider.id === 'cloudflare') && (
                <label className="flex items-center gap-2 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cloudflareProxied}
                    onChange={(e) => setCloudflareProxied(e.target.checked)}
                    className="w-3.5 h-3.5 accent-black dark:accent-white"
                  />
                  <span>Cloudflare Proxy (orange cloud, recommended)</span>
                </label>
              )}

              {dnsResult && (
                <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black px-3 py-2.5 text-[11px] text-neutral-700 dark:text-neutral-300 space-y-1.5">
                  {dnsResult.provider && (
                    <div className="font-semibold text-black dark:text-white">
                      Detected provider: {dnsResult.provider.name}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-3 text-[10px] font-semibold">
                    <span className={dnsResult.cnameMatched ? 'text-black dark:text-white' : 'text-neutral-400'}>
                      {dnsResult.cnameMatched ? '✓' : '○'} CNAME
                    </span>
                    <span className={dnsResult.aMatched ? 'text-black dark:text-white' : 'text-neutral-400'}>
                      {dnsResult.aMatched ? '✓' : '○'} A record
                    </span>
                    <span className={dnsResult.txtMatched ? 'text-black dark:text-white' : 'text-neutral-400'}>
                      {dnsResult.txtMatched ? '✓' : '○'} TXT
                    </span>
                  </div>
                  <p>{dnsResult.message}</p>
                </div>
              )}
                </>
              )}
            </div>
          )}

          {/* Security check row (matches IMG_8898) */}
          <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setSecurityOpen((prev) => !prev)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900/60 cursor-pointer"
            >
              <div className="flex items-center gap-2.5 text-sm font-medium">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {audit.passed
                    ? 'No security findings'
                    : `${audit.warnings} security ${audit.warnings === 1 ? 'note' : 'notes'}`}
                </span>
              </div>
              <ArrowUpRight
                className={`w-4 h-4 text-neutral-400 transition-transform ${
                  securityOpen ? 'rotate-90' : ''
                }`}
              />
            </button>

            {securityOpen && (
              <div className="px-3.5 pb-3.5 pt-1 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5 bg-neutral-50 dark:bg-[#0F0F0F]">
                {audit.findings.map((f) => (
                  <div key={f.id} className="text-xs space-y-0.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <span>{f.status === 'pass' ? '✓' : '!'}</span>
                      <span>{f.label}</span>
                    </div>
                    <p className="text-neutral-500 dark:text-neutral-400 pl-3.5">
                      {f.detail}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Footer Action Bar */}
          <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
            {isPublished ? (
              <a
                href={`/s/${site.slug}`}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-semibold underline underline-offset-4 inline-flex items-center gap-1 hover:opacity-70"
              >
                <span>Open live</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
            ) : (
              <span className="text-xs text-neutral-500">
                Ready to publish
              </span>
            )}

            <button
              type="button"
              onClick={() => void handleConfirmPublish()}
              disabled={publishing}
              className="primary-btn h-10 px-6 text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {publishing
                ? 'Publishing...'
                : isPublished
                ? 'Update live site'
                : 'Publish'}
            </button>
          </div>
        </div>
      </div>
    </BottomSheet>
  );
}
