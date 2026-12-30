import { useEffect, useState } from 'react';
import { Home, LayoutGrid, MessageSquare } from 'lucide-react';

export type DockTab = 'home' | 'projects' | 'chats';

interface FloatingDockProps {
  active: DockTab;
  hidden?: boolean;
  onChange: (tab: DockTab) => void;
}

export function FloatingDock({ active, hidden = false, onChange }: FloatingDockProps) {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const checkViewport = () => {
      if (typeof window === 'undefined') return;
      const isMobile = window.innerWidth < 768;
      const vv = window.visualViewport;
      if (isMobile && vv) {
        // Hide dock when virtual keyboard shrinks viewport height significantly
        setKeyboardOpen(vv.height < window.innerHeight * 0.78);
      } else {
        setKeyboardOpen(false);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      if (window.innerWidth >= 768) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
        setKeyboardOpen(true);
      }
    };

    const onFocusOut = () => {
      window.setTimeout(checkViewport, 80);
    };

    checkViewport();
    window.visualViewport?.addEventListener('resize', checkViewport);
    window.addEventListener('resize', checkViewport);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      window.visualViewport?.removeEventListener('resize', checkViewport);
      window.removeEventListener('resize', checkViewport);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  if (hidden || keyboardOpen) return null;

  const items: Array<{ id: DockTab; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'projects', label: 'Projects', icon: LayoutGrid },
    { id: 'chats', label: 'Chats', icon: MessageSquare },
  ];

  return (
    <nav
      aria-label="Workspace navigation"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 rounded-[10px] p-1.5 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur-md border border-neutral-200 dark:border-neutral-800 composer-shadow flex items-center gap-1"
    >
      {items.map(({ id, label, icon: Icon }) => {
        const isActive = active === id;
        return (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onChange(id)}
            className={`w-[74px] sm:w-[88px] h-10 rounded-[10px] flex items-center justify-center transition-colors cursor-pointer ${
              isActive
                ? 'bg-black text-white dark:bg-white dark:text-black'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
            }`}
          >
            <Icon className="w-4 h-4" strokeWidth={isActive ? 2.2 : 1.8} />
          </button>
        );
      })}
    </nav>
  );
}
