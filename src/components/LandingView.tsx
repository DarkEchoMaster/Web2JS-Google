import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Plus } from 'lucide-react';
import type { NeonAccentId } from '../types.ts';

const PROMPT_IDEAS = [
  'A minimalist specialty coffee roastery with a tasting menu and subscription checkout...',
  'An indie trading card pack opener with holographic reveals and a saved binder...',
  'A modern architecture studio portfolio with full-screen project case studies...',
  'A neighborhood sourdough bakery with daily bake schedule and pre-order form...',
  'A boutique Pilates studio website with class schedule and Google Calendar booking...',
  'A personal finance tracker dashboard with budgets, goals, and clean charts...',
  'A retro browser arcade hub with playable mini-games and local high scores...',
  'A wedding photographer portfolio with filtered galleries and inquiry form...',
];

interface LandingViewProps {
  onGenerateFromPrompt: (prompt: string, accent: NeonAccentId) => void;
  onOpenStudio: () => void;
  onOpenPlans: () => void;
  generating: boolean;
}

export function LandingView({
  onGenerateFromPrompt,
  onOpenStudio,
  onOpenPlans,
  generating,
}: LandingViewProps) {
  const [prompt, setPrompt] = useState('');
  const [accent] = useState<NeonAccentId>('cyan');
  const [ideaIndex, setIdeaIndex] = useState(0);
  const [ideaVisible, setIdeaVisible] = useState(true);

  useEffect(() => {
    if (prompt.length > 0) return;
    let swapTimer: number | undefined;
    const cycleTimer = window.setInterval(() => {
      setIdeaVisible(false);
      swapTimer = window.setTimeout(() => {
        setIdeaIndex((prev) => (prev + 1) % PROMPT_IDEAS.length);
        setIdeaVisible(true);
      }, 420);
    }, 3600);
    return () => {
      window.clearInterval(cycleTimer);
      if (swapTimer !== undefined) window.clearTimeout(swapTimer);
    };
  }, [prompt.length]);

  function submitPrompt() {
    const cleaned = prompt.trim();
    if (cleaned.length < 4 || generating) return;
    onGenerateFromPrompt(cleaned, accent);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submitPrompt();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitPrompt();
    }
  }

  return (
    <section className="web2js-surface relative min-h-[calc(100vh-64px)] flex flex-col items-center justify-center px-5 py-20">
      <div className="w-full max-w-[660px] mx-auto text-center">
        <h1
          className="font-display font-bold tracking-tight leading-[1.06] text-black dark:text-white"
          style={{ fontSize: 'clamp(2.4rem, 6vw, 4.1rem)', textWrap: 'balance' }}
        >
          Build and publish on the edge.
        </h1>
        <p className="mt-4 text-base sm:text-lg text-neutral-600 dark:text-neutral-400 max-w-lg mx-auto leading-relaxed">
          Generate complete websites, web apps, and games in clean HTML, CSS, and JavaScript, edit live, and publish to web2js.com or your custom domain.
        </p>

        {/* Minimal B&W 10px Composer */}
        <form onSubmit={handleSubmit} className="mt-9 text-left">
          <div className="composer-shadow rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-black/15 dark:border-white/15 p-4 sm:p-5">
            <div className="relative">
              {prompt.length === 0 && (
                <span
                  aria-hidden="true"
                  className={`pointer-events-none select-none absolute inset-0 text-[15px] sm:text-base leading-relaxed text-neutral-400 dark:text-neutral-500 transition-opacity duration-500 ease-in-out motion-reduce:transition-none ${
                    ideaVisible ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  {PROMPT_IDEAS[ideaIndex]}
                </span>
              )}
              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label="Describe the website you want to build"
                className="relative z-10 w-full resize-none bg-transparent text-[15px] sm:text-base text-black dark:text-white focus:outline-none leading-relaxed"
              />
            </div>

            <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-900 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onOpenStudio}
                className="h-9 px-3 rounded-[10px] border border-neutral-200 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Blank studio</span>
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="submit"
                  disabled={generating || prompt.trim().length < 4}
                  aria-label="Build website"
                  className="primary-btn w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-35"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </form>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-neutral-500 dark:text-neutral-400">
          <span className="px-2.5 py-1 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A]">
            Subdomain hosting
          </span>
          <span className="px-2.5 py-1 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A]">
            Custom domains
          </span>
          <button
            type="button"
            onClick={onOpenPlans}
            className="px-2.5 py-1 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0A0A0A] hover:border-black dark:hover:border-white text-black dark:text-white font-medium transition-colors cursor-pointer"
          >
            Free, Professional &amp; Enterprise plans
          </button>
        </div>
      </div>
    </section>
  );
}
