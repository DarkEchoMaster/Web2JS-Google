import { Calendar, Clock, Loader2, Mail, Trash2, X } from 'lucide-react';

export interface PendingCalendarEventAction {
  mode: 'create' | 'delete';
  eventId?: string;
  summary: string;
  description?: string;
  startDateTime?: string;
  endDateTime?: string;
  attendeeEmail?: string;
}

interface CalendarEventConfirmModalProps {
  action: PendingCalendarEventAction | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function formatReadableDateTime(raw?: string): string {
  if (!raw) return 'Not specified';
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function CalendarEventConfirmModal({
  action,
  busy,
  onCancel,
  onConfirm,
}: CalendarEventConfirmModalProps) {
  if (!action) return null;

  const isDelete = action.mode === 'delete';

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cal-confirm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-[420px] rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900 flex items-center justify-center shrink-0">
              {isDelete ? (
                <Trash2 className="w-4 h-4 text-black dark:text-white" />
              ) : (
                <Calendar className="w-4 h-4 text-black dark:text-white" />
              )}
            </div>
            <div>
              <h3
                id="cal-confirm-title"
                className="font-display text-base font-bold text-black dark:text-white"
              >
                {isDelete ? 'Delete calendar event?' : 'Add event to Google Calendar?'}
              </h3>
              <p className="text-xs text-neutral-500">
                {isDelete
                  ? 'This will remove the event from your primary calendar.'
                  : 'Confirm before updating your Google Calendar.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close confirmation"
            className="w-8 h-8 rounded-[10px] border border-neutral-200 dark:border-neutral-800 flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 space-y-2">
            <p className="text-sm font-semibold text-black dark:text-white break-words">
              {action.summary || 'Untitled event'}
            </p>
            {action.startDateTime && (
              <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {formatReadableDateTime(action.startDateTime)}
                  {action.endDateTime ? ` → ${formatReadableDateTime(action.endDateTime)}` : ''}
                </span>
              </div>
            )}
            {action.attendeeEmail && (
              <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{action.attendeeEmail}</span>
              </div>
            )}
            {action.description && (
              <p className="text-xs text-neutral-500 leading-relaxed pt-1 border-t border-neutral-200 dark:border-neutral-800">
                {action.description}
              </p>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="h-10 px-4 rounded-[10px] border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-black dark:text-white cursor-pointer disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="primary-btn h-10 px-4 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{isDelete ? 'Delete event' : 'Add to Google Calendar'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
