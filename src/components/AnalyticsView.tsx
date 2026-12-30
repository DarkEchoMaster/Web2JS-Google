import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ExternalLink, RefreshCw } from 'lucide-react';
import {
  BASE_HOST_DOMAIN,
  type AnalyticsDay,
  type WebsiteDocument,
} from '../types.ts';
import { fetchSiteAnalytics, syncLiveStatsToFirestore } from '../lib/firestoreService.ts';

interface AnalyticsViewProps {
  signedIn: boolean;
  userId?: string;
  emailVerified?: boolean;
  sites: WebsiteDocument[];
  onSignIn: () => void;
  onRefreshSites: () => Promise<void>;
}

interface LiveStatsResponse {
  published: boolean;
  views: number;
  visitors: number;
  desktopViews?: number;
  mobileViews?: number;
  tabletViews?: number;
  directHits?: number;
  organicHits?: number;
  socialHits?: number;
  referralHits?: number;
}

export function AnalyticsView({
  signedIn,
  userId,
  emailVerified,
  sites,
  onSignIn,
  onRefreshSites,
}: AnalyticsViewProps) {
  const [selectedSiteId, setSelectedSiteId] = useState<string>('all');
  const [rangeDays, setRangeDays] = useState<7 | 30 | 90>(30);
  const [rows, setRows] = useState<AnalyticsDay[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn || !userId || sites.length === 0) {
      setRows([]);
      return;
    }
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const targetSites =
          selectedSiteId === 'all'
            ? sites
            : sites.filter((s) => s.id === selectedSiteId);
        const results = await Promise.all(
          targetSites.map((s) => fetchSiteAnalytics(s.id, userId!))
        );
        if (!cancelled) {
          setRows(results.flat());
        }
      } catch (err) {
        console.error('Failed to load analytics:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [signedIn, userId, sites, selectedSiteId]);

  const cutoff = useMemo(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - rangeDays + 1);
    return d.toISOString().slice(0, 10);
  }, [rangeDays]);

  const filteredRows = useMemo(
    () => rows.filter((r) => r.dayKey >= cutoff),
    [rows, cutoff]
  );

  const dailySeries = useMemo(() => {
    const map = new Map<string, { day: string; views: number; visitors: number }>();
    for (const r of filteredRows) {
      const prev = map.get(r.dayKey) ?? { day: r.dayKey.slice(5), views: 0, visitors: 0 };
      prev.views += r.views;
      prev.visitors += r.visitors;
      map.set(r.dayKey, prev);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, val]) => val);
  }, [filteredRows]);

  const totals = useMemo(() => {
    const acc = {
      views: 0,
      visitors: 0,
      desktop: 0,
      mobile: 0,
      tablet: 0,
      direct: 0,
      organic: 0,
      social: 0,
      referral: 0,
    };
    for (const r of filteredRows) {
      acc.views += r.views;
      acc.visitors += r.visitors;
      acc.desktop += r.desktopViews;
      acc.mobile += r.mobileViews;
      acc.tablet += r.tabletViews;
      acc.direct += r.directHits;
      acc.organic += r.organicHits;
      acc.social += r.socialHits;
      acc.referral += r.referralHits;
    }
    return acc;
  }, [filteredRows]);

  const sourceChartData = [
    { name: 'Direct', hits: totals.direct },
    { name: 'Organic', hits: totals.organic },
    { name: 'Social', hits: totals.social },
    { name: 'Referral', hits: totals.referral },
  ];

  const publishedCount = sites.filter((s) => s.status === 'published').length;
  const verifiedDomainsCount = sites.filter((s) => s.domainVerified).length;

  async function handleSyncLiveHits() {
    if (!signedIn || !userId || !emailVerified) return;
    setSyncing(true);
    setSyncNotice(null);
    let synced = 0;
    try {
      for (const site of sites) {
        if (site.status !== 'published') continue;
        const res = await fetch(`/api/sites/${encodeURIComponent(site.slug)}/stats`);
        if (!res.ok) continue;
        const stats = (await res.json()) as LiveStatsResponse;
        if (stats.published && stats.views > 0) {
          await syncLiveStatsToFirestore(site.id, userId, {
            views: stats.views,
            visitors: stats.visitors,
            desktopViews: stats.desktopViews ?? 0,
            mobileViews: stats.mobileViews ?? 0,
            tabletViews: stats.tabletViews ?? 0,
            directHits: stats.directHits ?? 0,
            organicHits: stats.organicHits ?? 0,
            socialHits: stats.socialHits ?? 0,
            referralHits: stats.referralHits ?? 0,
          });
          synced += 1;
        }
      }
      await onRefreshSites();
      const targetSites =
        selectedSiteId === 'all' ? sites : sites.filter((s) => s.id === selectedSiteId);
      const nextRows = await Promise.all(
        targetSites.map((s) => fetchSiteAnalytics(s.id, userId))
      );
      setRows(nextRows.flat());
      setSyncNotice(
        synced > 0
          ? `Synced live visit counts for ${synced} published ${synced === 1 ? 'site' : 'sites'}.`
          : 'No new live visits recorded yet.'
      );
    } catch {
      setSyncNotice('Could not sync live traffic right now.');
    } finally {
      setSyncing(false);
    }
  }

  if (!signedIn) {
    return (
      <div className="max-w-[1160px] mx-auto px-4 sm:px-5 py-20 text-center">
        <div className="max-w-md mx-auto space-y-4">
          <h1 className="font-display text-2xl sm:text-3xl font-bold">Site Traffic &amp; Analytics</h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Sign in to monitor real page views, device splits, and referrer sources across your web2js sites.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="primary-btn text-sm font-semibold px-6 py-2.5 cursor-pointer"
          >
            Log in to view analytics
          </button>
        </div>
      </div>
    );
  }

  const totalDeviceViews = totals.desktop + totals.mobile + totals.tablet;

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-5 py-6 sm:py-10 space-y-5 sm:space-y-6 overflow-x-hidden">
      {/* Header + Mobile-first Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
            Analytics
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-neutral-600 dark:text-neutral-400">
            Real visits recorded from published web2js sites.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto">
          <select
            value={selectedSiteId}
            onChange={(e) => setSelectedSiteId(e.target.value)}
            aria-label="Filter analytics by site"
            className="w-full sm:w-auto h-10 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] px-3 text-xs font-medium focus:outline-none"
          >
            <option value="all">All Sites ({sites.length})</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="flex-1 sm:flex-none grid grid-cols-3 p-1 rounded-[10px] bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              {([7, 30, 90] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRangeDays(days)}
                  className={`h-8 px-3 rounded-[10px] text-xs font-semibold tabular-nums cursor-pointer ${
                    rangeDays === days
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  {days}D
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleSyncLiveHits}
              disabled={syncing || sites.length === 0}
              className="h-10 px-3.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-900 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Syncing' : 'Sync'}</span>
            </button>
          </div>
        </div>
      </div>

      {syncNotice && (
        <div className="rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0D0D0D] px-4 py-3 text-xs">
          {syncNotice}
        </div>
      )}

      {/* Responsive 2x2 / 4x1 KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-4 sm:p-5">
          <div className="text-[11px] sm:text-xs text-neutral-500">Views ({rangeDays}D)</div>
          <div className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tabular-nums">
            {totals.views.toLocaleString()}
          </div>
        </div>
        <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-4 sm:p-5">
          <div className="text-[11px] sm:text-xs text-neutral-500">Visitors ({rangeDays}D)</div>
          <div className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tabular-nums">
            {totals.visitors.toLocaleString()}
          </div>
        </div>
        <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-4 sm:p-5">
          <div className="text-[11px] sm:text-xs text-neutral-500">Published</div>
          <div className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tabular-nums">
            {publishedCount}
          </div>
        </div>
        <div className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-4 sm:p-5">
          <div className="text-[11px] sm:text-xs text-neutral-500">Custom Domains</div>
          <div className="mt-1.5 font-display text-2xl sm:text-3xl font-bold tabular-nums">
            {verifiedDomainsCount}
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        <section className="lg:col-span-2 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-4 sm:p-6">
          <h2 className="font-display text-sm sm:text-base font-bold mb-3 sm:mb-4">
            Traffic Over Time
          </h2>
          {loading ? (
            <div className="h-[220px] sm:h-[260px] rounded-[10px] bg-neutral-100 dark:bg-neutral-900 animate-pulse" />
          ) : dailySeries.length === 0 ? (
            <div className="h-[200px] sm:h-[260px] flex flex-col items-center justify-center text-center px-4 text-sm text-neutral-500 space-y-1.5">
              <p className="font-semibold text-black dark:text-white">No traffic recorded yet</p>
              <p className="max-w-xs text-xs">
                Publish a site, open its live link to record visits, then tap Sync.
              </p>
            </div>
          ) : (
            <div className="h-[220px] sm:h-[260px] -ml-2 sm:ml-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailySeries} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="monoViews" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#737373" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#737373" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.2)" />
                  <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#737373' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#737373' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0A0A0A',
                      border: '1px solid #262626',
                      borderRadius: '10px',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="views"
                    name="Views"
                    stroke="#737373"
                    strokeWidth={2}
                    fill="url(#monoViews)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-4 sm:p-6 space-y-5">
          <div>
            <h2 className="font-display text-sm sm:text-base font-bold mb-3 sm:mb-4">
              Traffic Sources
            </h2>
            <div className="h-[180px] -ml-2 sm:ml-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sourceChartData} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.2)" />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#737373' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#737373' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0A0A0A',
                      border: '1px solid #262626',
                      borderRadius: '10px',
                      color: '#FFFFFF',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="hits" name="Visits" fill="#525252" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5 text-xs">
            <div className="font-semibold">Device Split</div>
            {[
              { label: 'Desktop', count: totals.desktop },
              { label: 'Mobile', count: totals.mobile },
              { label: 'Tablet', count: totals.tablet },
            ].map((item) => {
              const pct = totalDeviceViews > 0 ? Math.round((item.count / totalDeviceViews) * 100) : 0;
              return (
                <div key={item.label} className="space-y-1">
                  <div className="flex justify-between tabular-nums">
                    <span className="text-neutral-500">{item.label}</span>
                    <span>
                      {item.count.toLocaleString()} {totalDeviceViews > 0 ? `(${pct}%)` : ''}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-neutral-900 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-black dark:bg-white transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Site Breakdown: Stacked cards on mobile, table on desktop */}
      <section className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] p-4 sm:p-6 space-y-4">
        <h2 className="font-display text-sm sm:text-base font-bold">Site Breakdown</h2>
        {sites.length === 0 ? (
          <p className="text-sm text-neutral-500">Save and publish a website to track traffic here.</p>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-2.5 sm:hidden">
              {sites.map((site) => (
                <div
                  key={site.id}
                  className="rounded-[10px] border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{site.name}</div>
                      <div className="text-[11px] font-mono text-neutral-500 truncate mt-0.5">
                        {site.customDomain || `${site.slug}.${BASE_HOST_DOMAIN}`}
                      </div>
                    </div>
                    <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 shrink-0">
                      {site.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-900 text-xs">
                    <span className="text-neutral-500 tabular-nums">
                      <strong className="text-black dark:text-white">
                        {site.viewsCount.toLocaleString()}
                      </strong>{' '}
                      views
                    </span>
                    {site.status === 'published' ? (
                      <a
                        href={`/s/${site.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold underline underline-offset-4"
                      >
                        Open <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-neutral-400">Draft</span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
                    <th className="py-2.5 pr-4">Site</th>
                    <th className="py-2.5 pr-4">URL</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4 text-right">Total Views</th>
                    <th className="py-2.5 text-right">Preview</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-900">
                  {sites.map((site) => (
                    <tr key={site.id}>
                      <td className="py-3 pr-4 font-semibold">{site.name}</td>
                      <td className="py-3 pr-4 font-mono text-xs text-neutral-600 dark:text-neutral-300">
                        {site.customDomain || `${site.slug}.${BASE_HOST_DOMAIN}`}
                      </td>
                      <td className="py-3 pr-4 text-xs capitalize text-neutral-500">{site.status}</td>
                      <td className="py-3 pr-4 text-right tabular-nums">
                        {site.viewsCount.toLocaleString()}
                      </td>
                      <td className="py-3 text-right">
                        {site.status === 'published' ? (
                          <a
                            href={`/s/${site.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold underline underline-offset-4 hover:opacity-70"
                          >
                            Open <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-xs text-neutral-400">Draft</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
