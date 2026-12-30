import { useMemo, useState } from 'react';
import {
  BarChart3,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Folder,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BASE_HOST_DOMAIN, type WebsiteDocument } from '../types.ts';
import { downloadSiteZip } from '../lib/exportZip.ts';

interface ProjectsViewProps {
  ownerName: string;
  sites: WebsiteDocument[];
  loading: boolean;
  onNewProject: () => void;
  onOpenProject: (site: WebsiteDocument) => void;
  onPublishProject: (site: WebsiteDocument) => void;
  onDuplicateProject: (site: WebsiteDocument) => Promise<void>;
  onOrganizeProject: (
    site: WebsiteDocument,
    payload: { name?: string; folder?: string }
  ) => Promise<void>;
  onOpenAnalytics: (site: WebsiteDocument) => void;
  onDeleteProject: (site: WebsiteDocument) => Promise<void>;
}

type SortKey = 'recent' | 'name' | 'published' | 'views';

export function ProjectsView({
  ownerName,
  sites,
  loading,
  onNewProject,
  onOpenProject,
  onPublishProject,
  onDuplicateProject,
  onOrganizeProject,
  onOpenAnalytics,
  onDeleteProject,
}: ProjectsViewProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [customFolders, setCustomFolders] = useState<string[]>([]);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const [menuSiteId, setMenuSiteId] = useState<string | null>(null);
  const [moveSite, setMoveSite] = useState<WebsiteDocument | null>(null);
  const [renameSite, setRenameSite] = useState<WebsiteDocument | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<WebsiteDocument | null>(null);
  const [deleting, setDeleting] = useState(false);

  const folders = useMemo(() => {
    const set = new Set<string>(customFolders);
    sites.forEach((s) => {
      if (s.folder?.trim()) set.add(s.folder.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sites, customFolders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = sites.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (selectedFolder === 'unfiled' && s.folder?.trim()) return false;
      if (
        selectedFolder !== 'all' &&
        selectedFolder !== 'unfiled' &&
        (s.folder?.trim() || '') !== selectedFolder
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        s.customDomain.toLowerCase().includes(q) ||
        (s.folder || '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'published') {
        if (a.status !== b.status) return a.status === 'published' ? -1 : 1;
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'views') return (b.viewsCount || 0) - (a.viewsCount || 0);
      return 0;
    });
  }, [sites, search, statusFilter, selectedFolder, sortBy]);

  function handleAddFolder() {
    const cleaned = newFolderName.trim().slice(0, 40);
    if (!cleaned) return;
    if (!customFolders.includes(cleaned)) {
      setCustomFolders((prev) => [...prev, cleaned]);
    }
    setSelectedFolder(cleaned);
    setNewFolderName('');
    setAddingFolder(false);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteProject(deleteTarget);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-h-screen bg-white dark:bg-black px-5 pt-7 pb-40">
      <div className="max-w-[820px] mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 mb-5">
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
            Projects
          </h1>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="New folder"
              onClick={() => setAddingFolder((prev) => !prev)}
              className="w-10 h-10 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Search projects"
              onClick={() => {
                setSearchOpen((prev) => !prev);
                setFilterOpen(false);
              }}
              className="w-10 h-10 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>
            <div className="relative">
              <button
                type="button"
                aria-label="Filter and sort projects"
                onClick={() => {
                  setFilterOpen((prev) => !prev);
                  setSearchOpen(false);
                }}
                className="w-10 h-10 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>

              {filterOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setFilterOpen(false)} aria-hidden="true" />
                  <div className="absolute right-0 top-12 z-20 w-52 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 composer-shadow p-2 text-xs space-y-2">
                    <div>
                      <div className="px-2 pb-1 text-[11px] font-semibold text-neutral-500">
                        Status
                      </div>
                      {(['all', 'published', 'draft'] as const).map((status) => (
                        <button
                          key={status}
                          type="button"
                          onClick={() => setStatusFilter(status)}
                          className={`w-full px-2.5 py-1.5 rounded-[10px] text-left capitalize cursor-pointer ${
                            statusFilter === status
                              ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                              : 'hover:bg-neutral-100 dark:hover:bg-neutral-900'
                          }`}
                        >
                          {status === 'all' ? 'All projects' : status}
                        </button>
                      ))}
                    </div>
                    <div className="border-t border-neutral-200 dark:border-neutral-800 pt-2">
                      <div className="px-2 pb-1 text-[11px] font-semibold text-neutral-500">
                        Sort by
                      </div>
                      {(
                        [
                          { id: 'recent', label: 'Recent' },
                          { id: 'name', label: 'Name (A–Z)' },
                          { id: 'published', label: 'Published first' },
                          { id: 'views', label: 'Most views' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSortBy(opt.id);
                            setFilterOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-[10px] text-left cursor-pointer ${
                            sortBy === opt.id
                              ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                              : 'hover:bg-neutral-100 dark:hover:bg-neutral-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Folder Organization Strip */}
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedFolder('all')}
            className={`h-8 px-3 rounded-[10px] text-xs font-semibold border cursor-pointer ${
              selectedFolder === 'all'
                ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            All ({sites.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedFolder('unfiled')}
            className={`h-8 px-3 rounded-[10px] text-xs font-semibold border cursor-pointer ${
              selectedFolder === 'unfiled'
                ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            Unfiled
          </button>
          {folders.map((folder) => (
            <button
              key={folder}
              type="button"
              onClick={() => setSelectedFolder(folder)}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer ${
                selectedFolder === folder
                  ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                  : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900'
              }`}
            >
              <Folder className="w-3 h-3" />
              <span>{folder}</span>
            </button>
          ))}
        </div>

        {/* New Folder Inline Creator */}
        {addingFolder && (
          <div className="mb-5 flex items-center gap-2">
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddFolder();
              }}
              placeholder="Folder name (e.g. Clients, Stores)"
              className="flex-1 h-10 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0A0A0A] px-3.5 text-sm focus:outline-none focus:border-black dark:focus:border-white"
            />
            <button
              type="button"
              onClick={handleAddFolder}
              className="primary-btn h-10 px-4 text-xs font-semibold cursor-pointer"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => {
                setAddingFolder(false);
                setNewFolderName('');
              }}
              className="w-10 h-10 rounded-[10px] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Expandable Search */}
        {searchOpen && (
          <div className="mb-5 flex items-center gap-2">
            <div className="flex-1 h-11 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 px-3.5 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-neutral-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, subdomain, domain, or folder"
                className="flex-1 min-w-0 bg-transparent text-sm focus:outline-none"
              />
            </div>
            <button
              type="button"
              aria-label="Close search"
              onClick={() => {
                setSearch('');
                setSearchOpen(false);
              }}
              className="w-11 h-11 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* List */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="p-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center gap-4 animate-pulse"
              >
                <div className="w-14 h-14 rounded-[10px] bg-neutral-200 dark:bg-neutral-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-44 rounded-[10px] bg-neutral-200 dark:bg-neutral-800" />
                  <div className="h-3 w-32 rounded-[10px] bg-neutral-100 dark:bg-neutral-900" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-20 text-center rounded-[10px] border border-dashed border-neutral-300 dark:border-neutral-700 space-y-2">
            <h2 className="font-display text-lg font-bold">
              {sites.length === 0 ? 'No projects yet' : 'No matching projects'}
            </h2>
            <p className="text-sm text-neutral-500">
              {sites.length === 0
                ? 'Generate your first website to save, organize, and publish it here.'
                : 'Try clearing your search, folder, or status filter.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((site) => {
              const isMenuOpen = menuSiteId === site.id;

              return (
                <div
                  key={site.id}
                  className="relative flex items-center gap-3 p-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] hover:border-black dark:hover:border-white transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenProject(site)}
                    className="flex items-center gap-3.5 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="w-14 h-14 rounded-[10px] shrink-0 bg-black text-white dark:bg-white dark:text-black flex items-center justify-center font-display font-bold text-lg border border-black/10 dark:border-white/15">
                      {site.name.slice(0, 1).toUpperCase()}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-display font-semibold text-base truncate">
                          {site.name}
                        </span>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-[10px] border shrink-0 ${
                            site.status === 'published'
                              ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                              : 'text-neutral-500 border-neutral-300 dark:border-neutral-700'
                          }`}
                        >
                          {site.status === 'published' ? 'Published' : 'Draft'}
                        </span>
                        {site.folder && (
                          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 text-neutral-500 shrink-0">
                            <Folder className="w-2.5 h-2.5" />
                            {site.folder}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-neutral-500 truncate font-mono">
                        {site.customDomain || `${site.slug}.${BASE_HOST_DOMAIN}`}
                      </div>
                      <div className="mt-0.5 text-[11px] text-neutral-400">
                        {ownerName} · {site.viewsCount || 0} views
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-label={`Publish ${site.name}`}
                    onClick={() => onPublishProject(site)}
                    className="hidden sm:inline-flex h-9 px-3.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-900 items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{site.status === 'published' ? 'Published' : 'Publish'}</span>
                  </button>

                  <button
                    type="button"
                    aria-label={`Actions for ${site.name}`}
                    onClick={() => setMenuSiteId(isMenuOpen ? null : site.id)}
                    className="w-9 h-9 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <MoreHorizontal className="w-5 h-5" />
                  </button>

                  {isMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-20"
                        onClick={() => setMenuSiteId(null)}
                        aria-hidden="true"
                      />
                      <div className="absolute right-2 top-16 z-30 w-56 rounded-[10px] bg-white dark:bg-[#0D0D0D] border border-neutral-200 dark:border-neutral-800 composer-shadow p-1.5 text-sm">
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            onOpenProject(site);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4 text-neutral-500" />
                          <span>Open in studio</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            onPublishProject(site);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <Upload className="w-4 h-4 text-neutral-500" />
                          <span>Publish &amp; URL</span>
                        </button>
                        {site.status === 'published' && (
                          <a
                            href={`/s/${site.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => setMenuSiteId(null)}
                            className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left"
                          >
                            <ExternalLink className="w-4 h-4 text-neutral-500" />
                            <span>Open live site</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            setRenameSite(site);
                            setRenameInput(site.name);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <Pencil className="w-4 h-4 text-neutral-500" />
                          <span>Rename</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            setMoveSite(site);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <Folder className="w-4 h-4 text-neutral-500" />
                          <span>Move to folder</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            void onDuplicateProject(site);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <Copy className="w-4 h-4 text-neutral-500" />
                          <span>Duplicate</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            onOpenAnalytics(site);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <BarChart3 className="w-4 h-4 text-neutral-500" />
                          <span>Analytics</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            void downloadSiteZip(site);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <Download className="w-4 h-4 text-neutral-500" />
                          <span>Export ZIP</span>
                        </button>
                        <div className="my-1 h-px bg-neutral-200 dark:bg-neutral-800" />
                        <button
                          type="button"
                          onClick={() => {
                            setMenuSiteId(null);
                            setDeleteTarget(site);
                          }}
                          className="w-full px-3 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left cursor-pointer font-medium"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Move to Folder Dialog */}
      {moveSite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0" onClick={() => setMoveSite(null)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-[360px] rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-base">Move “{moveSite.name}”</h2>
              <button
                type="button"
                onClick={() => setMoveSite(null)}
                className="p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  void onOrganizeProject(moveSite, { folder: '' });
                  setMoveSite(null);
                }}
                className="w-full px-3 py-2 rounded-[10px] border border-neutral-200 dark:border-neutral-800 text-sm text-left hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
              >
                Unfiled
              </button>
              {folders.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  onClick={() => {
                    void onOrganizeProject(moveSite, { folder });
                    setMoveSite(null);
                  }}
                  className="w-full px-3 py-2 rounded-[10px] border border-neutral-200 dark:border-neutral-800 text-sm text-left hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2 cursor-pointer"
                >
                  <Folder className="w-4 h-4" />
                  <span>{folder}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="New folder name..."
                className="flex-1 h-9 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  const cleaned = newFolderName.trim().slice(0, 40);
                  if (!cleaned) return;
                  if (!customFolders.includes(cleaned)) setCustomFolders((p) => [...p, cleaned]);
                  void onOrganizeProject(moveSite, { folder: cleaned });
                  setNewFolderName('');
                  setMoveSite(null);
                }}
                className="primary-btn h-9 px-3 text-xs font-semibold cursor-pointer"
              >
                Move
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Dialog */}
      {renameSite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0" onClick={() => setRenameSite(null)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-[360px] rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 p-5 space-y-4">
            <h2 className="font-display font-bold text-base">Rename project</h2>
            <input
              type="text"
              autoFocus
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="w-full h-10 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 text-sm focus:outline-none focus:border-black dark:focus:border-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameSite(null)}
                className="h-9 px-4 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextName = renameInput.trim();
                  if (!nextName) return;
                  void onOrganizeProject(renameSite, { name: nextName });
                  setRenameSite(null);
                }}
                className="primary-btn h-9 px-4 text-xs font-semibold cursor-pointer"
              >
                Save name
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="fixed inset-0" onClick={() => setDeleteTarget(null)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-[380px] rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-black dark:border-white p-5 space-y-3">
            <h2 className="font-display font-bold text-base">Delete “{deleteTarget.name}”?</h2>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              This permanently removes the website and releases{' '}
              <span className="font-mono">{deleteTarget.slug}.{BASE_HOST_DOMAIN}</span>.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 px-4 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDelete()}
                className="primary-btn h-9 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete site'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating "+ New project" Button */}
      <button
        type="button"
        onClick={onNewProject}
        className="primary-btn fixed bottom-22 left-1/2 -translate-x-1/2 z-30 h-10 px-5 text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        <span>New project</span>
      </button>
    </div>
  );
}
