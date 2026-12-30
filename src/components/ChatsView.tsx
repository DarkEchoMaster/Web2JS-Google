import { useMemo, useState } from 'react';
import { MessageSquare, Plus, Search, SlidersHorizontal, X } from 'lucide-react';

export interface ChatThreadSummary {
  id: string;
  siteId: string;
  title: string;
  lastPrompt: string;
  updatedAt: string;
}

interface ChatsViewProps {
  threads: ChatThreadSummary[];
  onNewChat: () => void;
  onOpenThread: (thread: ChatThreadSummary) => void;
}

export function ChatsView({ threads, onNewChat, onOpenThread }: ChatsViewProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) || t.lastPrompt.toLowerCase().includes(q)
    );
  }, [threads, search]);

  return (
    <div className="min-h-screen bg-white dark:bg-black px-5 pt-7 pb-40 flex flex-col">
      <div className="max-w-[780px] w-full mx-auto flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-4 mb-6">
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
            Chats
          </h1>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Search chats"
              onClick={() => setSearchOpen((prev) => !prev)}
              className="w-10 h-10 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="Reset filter"
              onClick={() => {
                setSearch('');
                setSearchOpen(false);
              }}
              className="w-10 h-10 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {searchOpen && (
          <div className="mb-5 flex items-center gap-2">
            <div className="flex-1 h-11 rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 px-3.5 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-neutral-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search chats"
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

        {filtered.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-24">
            <MessageSquare className="w-10 h-10 text-neutral-400 mb-4" strokeWidth={1.6} />
            <h2 className="font-display text-lg font-bold">No chats yet</h2>
            <p className="mt-1 text-sm text-neutral-500">
              Describe a website to start your first conversation.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((thread) => (
              <button
                key={thread.id}
                type="button"
                onClick={() => onOpenThread(thread)}
                className="w-full p-4 rounded-[10px] border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white bg-white dark:bg-[#0A0A0A] flex items-start justify-between gap-4 text-left transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-display font-semibold text-base truncate">
                    {thread.title}
                  </div>
                  <p className="mt-0.5 text-sm text-neutral-500 truncate">
                    {thread.lastPrompt}
                  </p>
                </div>
                <span className="text-xs text-neutral-500 whitespace-nowrap shrink-0 pt-1">
                  {thread.updatedAt}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Floating "+ New chat" button */}
      <button
        type="button"
        onClick={onNewChat}
        className="primary-btn fixed bottom-22 left-1/2 -translate-x-1/2 z-30 h-10 px-5 text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        <span>New chat</span>
      </button>
    </div>
  );
}
