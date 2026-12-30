import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Moon,
  Paperclip,
  Plug2,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { NeonAccentId } from '../types.ts';
import {
  formatCreditsLabel,
  getPlanConfig,
  type WorkspacePlanTier,
} from '../lib/planLimits.ts';

export interface WorkspaceOption {
  id: string;
  name: string;
}

interface LoggedInHomeProps {
  firstName: string;
  userInitial: string;
  photoURL?: string;
  darkMode: boolean;
  currentPlan: WorkspacePlanTier;
  creditsUsedToday: number;
  generating: boolean;
  sitesCount: number;
  publishedCount: number;
  workspaces: WorkspaceOption[];
  activeWorkspaceId: string;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (name: string) => void;
  onToggleDarkMode: () => void;
  onGenerate: (prompt: string, accent: NeonAccentId) => void;
  onOpenPlans: () => void;
  onOpenAccountSheet: () => void;
  onOpenConnectors: (tab?: 'all' | 'analytics' | 'seo') => void;
  onOpenBlankStudio: () => void;
  onOverlayChange?: (open: boolean) => void;
}

export function LoggedInHome({
  firstName,
  userInitial,
  photoURL,
  darkMode,
  currentPlan,
  creditsUsedToday,
  generating,
  sitesCount,
  publishedCount,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onCreateWorkspace,
  onToggleDarkMode,
  onGenerate,
  onOpenPlans,
  onOpenAccountSheet,
  onOpenConnectors,
  onOpenBlankStudio,
  onOverlayChange,
}: LoggedInHomeProps) {
  const [prompt, setPrompt] = useState('');
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');

  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [plusSearch, setPlusSearch] = useState('');
  const [attachedFileName, setAttachedFileName] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    onOverlayChange?.(plusMenuOpen);
    return () => {
      if (plusMenuOpen) onOverlayChange?.(false);
    };
  }, [plusMenuOpen, onOverlayChange]);

  useEffect(() => {
    if (!plusMenuOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlusMenuOpen(false);
        setPlusSearch('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [plusMenuOpen]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0],
    [activeWorkspaceId, workspaces]
  );

  function submit() {
    const cleaned = prompt.trim();
    if (cleaned.length < 4 || generating) return;
    onGenerate(cleaned, 'cyan');
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submit();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  function handleCreateWorkspaceSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = newWorkspaceName.trim();
    if (!cleaned) return;
    onCreateWorkspace(cleaned);
    setNewWorkspaceName('');
    setCreatingWorkspace(false);
    setWorkspaceMenuOpen(false);
  }

  async function handleFileAttached(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const snippet = content.slice(0, 800).trim();
      setAttachedFileName(file.name);
      setPrompt((prev) =>
        `${prev ? `${prev.trim()}\n\n` : ''}Reference (${file.name}):\n${snippet}`.slice(0, 1180)
      );
      setPlusMenuOpen(false);
      textareaRef.current?.focus();
    } catch {
      setAttachedFileName(null);
    } finally {
      e.target.value = '';
    }
  }

  const plusActions = [
    {
      id: 'attach',
      label: 'Attach',
      icon: Paperclip,
      action: () => fileInputRef.current?.click(),
    },
    {
      id: 'media',
      label: 'Create showcase & visuals',
      icon: ImageIcon,
      action: () => {
        setPrompt((prev) =>
          `${prev ? `${prev.trim()} ` : ''}Include a bold hero banner and structured visual showcase gallery.`
        );
        setPlusMenuOpen(false);
        textareaRef.current?.focus();
      },
    },
    {
      id: 'import',
      label: 'Import project to web2js',
      icon: FolderPlus,
      action: () => {
        setPlusMenuOpen(false);
        onOpenBlankStudio();
      },
    },
    {
      id: 'context',
      label: 'Add context',
      icon: AtSign,
      suffix: '@',
      chevron: true,
      action: () => {
        setPrompt((prev) =>
          `${prev ? `${prev.trim()} ` : ''}@${activeWorkspace?.name || 'web2js'} `
        );
        setPlusMenuOpen(false);
        textareaRef.current?.focus();
      },
    },
    {
      id: 'connectors',
      label: 'Site connectors',
      icon: Plug2,
      chevron: true,
      action: () => {
        setPlusMenuOpen(false);
        onOpenConnectors('all');
      },
    },
  ];

  const filteredPlusActions = useMemo(() => {
    const q = plusSearch.trim().toLowerCase();
    if (!q) return plusActions;
    return plusActions.filter((item) => item.label.toLowerCase().includes(q));
  }, [plusSearch, activeWorkspace]);

  const workspaceInitial = (activeWorkspace?.name || firstName || 'W')
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <div className="web2js-surface min-h-screen flex flex-col px-5 pt-5 pb-32 relative">
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,.html,.css,.js,.json"
        className="hidden"
        onChange={handleFileAttached}
      />

      {/* Top Workspace Bar */}
      <header className="w-full max-w-[1200px] mx-auto flex items-center justify-between gap-4 relative z-30">
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setWorkspaceMenuOpen((prev) => !prev);
              setCreatingWorkspace(false);
            }}
            aria-expanded={workspaceMenuOpen}
            className="h-10 pl-2 pr-3.5 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 composer-shadow flex items-center gap-2.5 cursor-pointer max-w-[260px]"
          >
            <span className="w-6 h-6 rounded-[10px] bg-black text-white dark:bg-white dark:text-black text-xs font-bold flex items-center justify-center shrink-0">
              {workspaceInitial}
            </span>
            <span className="text-sm font-semibold truncate">
              {activeWorkspace?.name || `${firstName}'s web2js`}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
          </button>

          {/* Workspace Switcher Dropdown (IMG_8901 style, monochrome 10px) */}
          {workspaceMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-10"
                onClick={() => {
                  setWorkspaceMenuOpen(false);
                  setCreatingWorkspace(false);
                }}
                aria-hidden="true"
              />
              <div className="absolute left-0 top-12 z-20 w-[280px] rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 composer-shadow overflow-hidden text-sm">
                <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                    <span className="inline-flex items-center gap-2">
                      <Layers className="w-4 h-4 text-neutral-500 shrink-0" />
                      <span>
                        {sitesCount} saved · {publishedCount} live
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setWorkspaceMenuOpen(false);
                        onOpenPlans();
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[10px] border border-neutral-300 dark:border-neutral-700 font-semibold text-black dark:text-white cursor-pointer"
                    >
                      <CreditCard className="w-3 h-3" />
                      <span>{currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)}</span>
                    </button>
                  </div>
                </div>

                <div className="p-2">
                  <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold text-neutral-500">
                    Workspaces
                  </div>
                  <div className="space-y-0.5 max-h-48 overflow-y-auto">
                    {workspaces.map((ws) => {
                      const active = ws.id === activeWorkspace?.id;
                      const initial = ws.name.trim().charAt(0).toUpperCase() || 'W';
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          onClick={() => {
                            onSelectWorkspace(ws.id);
                            setWorkspaceMenuOpen(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-[10px] flex items-center gap-2.5 text-left cursor-pointer ${
                            active
                              ? 'bg-neutral-100 dark:bg-neutral-900'
                              : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/60'
                          }`}
                        >
                          <span className="w-6 h-6 rounded-[10px] bg-black text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0">
                            {initial}
                          </span>
                          <span className="flex-1 text-sm font-medium text-black dark:text-white truncate">
                            {ws.name}
                          </span>
                          {active && <Check className="w-4 h-4 text-black dark:text-white shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-2 pt-1 border-t border-neutral-200 dark:border-neutral-800 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceMenuOpen(false);
                      onOpenAccountSheet();
                    }}
                    className="w-full px-2.5 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left text-black dark:text-white cursor-pointer"
                  >
                    <Settings className="w-4 h-4 text-neutral-500 shrink-0" />
                    <span className="text-sm font-medium">Workspace settings</span>
                  </button>

                  {!creatingWorkspace ? (
                    <button
                      type="button"
                      onClick={() => setCreatingWorkspace(true)}
                      className="w-full px-2.5 py-2 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-2.5 text-left text-black dark:text-white cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-neutral-500 shrink-0" />
                      <span className="text-sm font-medium">New workspace</span>
                    </button>
                  ) : (
                    <form onSubmit={handleCreateWorkspaceSubmit} className="p-1.5 space-y-2">
                      <input
                        type="text"
                        value={newWorkspaceName}
                        onChange={(e) => setNewWorkspaceName(e.target.value)}
                        placeholder="Workspace name"
                        autoFocus
                        maxLength={40}
                        className="w-full h-9 px-2.5 rounded-[10px] bg-neutral-50 dark:bg-neutral-950 border border-neutral-300 dark:border-neutral-700 text-xs focus:outline-none focus:border-black dark:focus:border-white"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCreatingWorkspace(false)}
                          className="h-7 px-2.5 rounded-[10px] text-xs font-medium text-neutral-600 dark:text-neutral-400 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={!newWorkspaceName.trim()}
                          className="primary-btn h-7 px-3 text-xs font-semibold cursor-pointer disabled:opacity-40"
                        >
                          Create
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="w-10 h-10 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center text-neutral-700 dark:text-neutral-200 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenAccountSheet}
            aria-label="Open account menu"
            className="w-10 h-10 rounded-[10px] bg-black text-white dark:bg-white dark:text-black font-bold text-sm flex items-center justify-center overflow-hidden border border-black/15 dark:border-white/20 cursor-pointer"
          >
            {photoURL ? (
              <img
                src={photoURL}
                alt={firstName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              userInitial
            )}
          </button>
        </div>
      </header>

      {/* Center Greeting & Composer */}
      <main className="flex-1 flex flex-col items-center justify-center max-w-[640px] w-full mx-auto text-center py-10">
        <h1
          className="font-display font-bold tracking-tight text-black dark:text-white leading-tight"
          style={{ fontSize: 'clamp(1.9rem, 5vw, 2.8rem)', textWrap: 'balance' }}
        >
          Let&apos;s build something, {firstName}
        </h1>

        <form onSubmit={handleSubmit} className="w-full mt-7 text-left relative">
          <div className="composer-shadow rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-black/15 dark:border-white/15 p-4 sm:p-5 relative z-10">
            {attachedFileName && (
              <div className="mb-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-black dark:text-white">
                <Paperclip className="w-3 h-3 text-neutral-500" />
                <span className="max-w-[200px] truncate">{attachedFileName}</span>
                <button
                  type="button"
                  onClick={() => setAttachedFileName(null)}
                  aria-label="Clear attachment badge"
                  className="text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            <textarea
              ref={textareaRef}
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Build a website for..."
              aria-label="Website prompt"
              className="w-full resize-none bg-transparent text-base text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none leading-relaxed"
            />

            <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 relative">
                {plusMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        setPlusSearch('');
                      }}
                      aria-hidden="true"
                    />
                    <div className="absolute left-0 bottom-[calc(100%+12px)] z-30 w-[280px] sm:w-[290px] max-w-[calc(100vw-40px)] rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 composer-shadow overflow-hidden">
                      <div className="p-2.5 border-b border-neutral-200 dark:border-neutral-800 relative">
                        <Search className="w-4 h-4 text-neutral-400 absolute left-5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={plusSearch}
                          onChange={(e) => setPlusSearch(e.target.value)}
                          placeholder="Search actions..."
                          className="w-full h-9 pl-8 pr-2.5 rounded-[10px] bg-neutral-50 dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 text-sm text-black dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-black dark:focus:border-white"
                        />
                      </div>
                      <div className="p-1.5 space-y-0.5">
                        {filteredPlusActions.length === 0 ? (
                          <div className="px-3 py-4 text-xs text-neutral-500 text-center">
                            No matching actions
                          </div>
                        ) : (
                          filteredPlusActions.map((item) => {
                            const Icon = item.icon;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={item.action}
                                className="w-full px-3 py-2.5 rounded-[10px] hover:bg-neutral-100 dark:hover:bg-neutral-900 flex items-center gap-3 text-sm font-medium text-black dark:text-white text-left cursor-pointer"
                              >
                                <Icon className="w-4 h-4 text-neutral-600 dark:text-neutral-400 shrink-0" />
                                <span className="flex-1 truncate">{item.label}</span>
                                {item.suffix && (
                                  <span className="text-xs text-neutral-400">{item.suffix}</span>
                                )}
                                {item.chevron && (
                                  <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    textareaRef.current?.blur();
                    setPlusMenuOpen((prev) => !prev);
                    setPlusSearch('');
                  }}
                  aria-label={plusMenuOpen ? 'Close composer actions' : 'Open composer actions'}
                  aria-expanded={plusMenuOpen}
                  className={`relative z-30 w-9 h-9 rounded-[10px] border flex items-center justify-center transition-colors cursor-pointer ${
                    plusMenuOpen
                      ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                  }`}
                >
                  {plusMenuOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="submit"
                  disabled={generating || prompt.trim().length < 4}
                  aria-label="Generate website"
                  className="primary-btn w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </form>

        {/* Minimal B&W quick action chips */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenConnectors('all')}
            className="h-9 px-3.5 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plug2 className="w-3.5 h-3.5" />
            <span>Connectors</span>
          </button>
          <button
            type="button"
            onClick={onOpenPlans}
            className="h-9 px-3.5 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-black dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>{getPlanConfig(currentPlan).name} · {formatCreditsLabel(currentPlan, creditsUsedToday)}</span>
          </button>
        </div>
      </main>
    </div>
  );
}
