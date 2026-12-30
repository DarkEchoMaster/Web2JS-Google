import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  maxWidthClass?: string;
  maxHeightClass?: string;
  desktopAlignClass?: string;
  children: ReactNode;
}

function findScrollableAncestor(el: EventTarget | null, boundary: HTMLElement | null): HTMLElement | null {
  let node = el instanceof HTMLElement ? el : null;
  while (node && node !== boundary) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 2) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export function BottomSheet({
  open,
  onClose,
  ariaLabel,
  maxWidthClass = 'sm:max-w-[480px]',
  maxHeightClass = 'max-h-[90vh]',
  desktopAlignClass = 'sm:items-center sm:justify-center sm:p-4',
  children,
}: BottomSheetProps) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<HTMLDivElement | null>(null);
  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const dragActiveRef = useRef<boolean>(false);
  const currentDeltaRef = useRef<number>(0);
  const startedOnHandleRef = useRef<boolean>(false);
  const pointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setDragging(false);
      startYRef.current = null;
      dragActiveRef.current = false;
      currentDeltaRef.current = 0;
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Native non-passive touch handling so iOS Safari swipe-down works reliably
  // from both the top handle AND when pulling down at the top of a scrollable sheet.
  useEffect(() => {
    if (!open) return;
    const sheetEl = sheetRef.current;
    if (!sheetEl) return;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [data-no-sheet-drag]')
      ) {
        startYRef.current = null;
        return;
      }
      const onHandle = Boolean(handleRef.current && target instanceof Node && handleRef.current.contains(target));
      const scroller = onHandle ? null : findScrollableAncestor(target, sheetEl);
      if (scroller && scroller.scrollTop > 2) {
        startYRef.current = null;
        return;
      }
      startYRef.current = e.touches[0].clientY;
      startTimeRef.current = performance.now();
      startedOnHandleRef.current = onHandle;
      dragActiveRef.current = onHandle;
      currentDeltaRef.current = 0;
      if (onHandle) setDragging(true);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (startYRef.current === null || e.touches.length !== 1) return;
      const delta = e.touches[0].clientY - startYRef.current;

      if (!dragActiveRef.current) {
        // Only hijack vertical scroll once user pulls noticeably DOWN at scrollTop === 0
        if (delta > 8) {
          const scroller = findScrollableAncestor(e.target, sheetEl);
          if (scroller && scroller.scrollTop > 2) {
            startYRef.current = null;
            return;
          }
          dragActiveRef.current = true;
          setDragging(true);
        } else if (delta < -6) {
          // User is scrolling UP into content; release drag tracking
          startYRef.current = null;
          return;
        } else {
          return;
        }
      }

      if (e.cancelable) e.preventDefault();
      const clamped = Math.max(0, delta);
      currentDeltaRef.current = clamped;
      setDragY(clamped);
    };

    const onTouchEnd = () => {
      if (startYRef.current === null) return;
      const wasDragging = dragActiveRef.current;
      const delta = currentDeltaRef.current;
      const elapsed = Math.max(1, performance.now() - startTimeRef.current);
      const velocity = delta / elapsed;

      startYRef.current = null;
      dragActiveRef.current = false;
      startedOnHandleRef.current = false;
      currentDeltaRef.current = 0;
      setDragging(false);

      if (wasDragging && (delta > 72 || velocity > 0.42)) {
        setDragY(0);
        onCloseRef.current();
      } else {
        setDragY(0);
      }
    };

    sheetEl.addEventListener('touchstart', onTouchStart, { passive: true });
    sheetEl.addEventListener('touchmove', onTouchMove, { passive: false });
    sheetEl.addEventListener('touchend', onTouchEnd, { passive: true });
    sheetEl.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      sheetEl.removeEventListener('touchstart', onTouchStart);
      sheetEl.removeEventListener('touchmove', onTouchMove);
      sheetEl.removeEventListener('touchend', onTouchEnd);
      sheetEl.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [open]);

  if (!open) return null;

  // Desktop mouse drag on the grab handle
  function beginMouseDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    startYRef.current = e.clientY;
    startTimeRef.current = performance.now();
    pointerIdRef.current = e.pointerId;
    dragActiveRef.current = true;
    currentDeltaRef.current = 0;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  }

  function moveMouseDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || !dragActiveRef.current || startYRef.current === null || pointerIdRef.current !== e.pointerId) return;
    const clamped = Math.max(0, e.clientY - startYRef.current);
    currentDeltaRef.current = clamped;
    setDragY(clamped);
  }

  function endMouseDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType !== 'mouse' || !dragActiveRef.current || startYRef.current === null || pointerIdRef.current !== e.pointerId) return;
    const delta = currentDeltaRef.current;
    const elapsed = Math.max(1, performance.now() - startTimeRef.current);
    const velocity = delta / elapsed;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    startYRef.current = null;
    pointerIdRef.current = null;
    dragActiveRef.current = false;
    currentDeltaRef.current = 0;
    setDragging(false);

    if (delta > 72 || velocity > 0.42) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  }

  const backdropOpacity = Math.max(0, 1 - dragY / 340);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end justify-center p-0 ${desktopAlignClass}`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[2px] transition-opacity duration-150"
        style={{ opacity: backdropOpacity }}
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={sheetRef}
        style={{
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          overscrollBehaviorY: 'contain',
        }}
        className={`relative z-10 w-full ${maxWidthClass} ${maxHeightClass} flex flex-col bg-white dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 rounded-t-[10px] sm:rounded-[10px] composer-shadow overflow-hidden text-black dark:text-white`}
      >
        {/* Dedicated touch/pointer slide-down grab handle */}
        <div
          ref={handleRef}
          onPointerDown={beginMouseDrag}
          onPointerMove={moveMouseDrag}
          onPointerUp={endMouseDrag}
          onPointerCancel={endMouseDrag}
          style={{ touchAction: 'none' }}
          role="button"
          aria-label="Drag down to close"
          tabIndex={-1}
          className="pt-3.5 pb-2.5 flex justify-center shrink-0 cursor-grab active:cursor-grabbing select-none sm:hidden"
        >
          <div className="w-12 h-1.5 rounded-full bg-neutral-300 dark:bg-neutral-700" />
        </div>

        {children}
      </div>
    </div>
  );
}
