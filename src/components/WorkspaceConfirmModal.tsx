import { FileText, FolderOpen, Loader2, Mail, Presentation, Table2, Trash2, X } from 'lucide-react';

export type PendingWorkspaceAction =
  | {
      kind: 'gmail-send';
      to: string;
      subject: string;
      body: string;
      replyTo?: string;
    }
  | {
      kind: 'sheets-create';
      title: string;
      headers?: string[];
    }
  | {
      kind: 'sheets-append';
      spreadsheetId: string;
      spreadsheetName: string;
      values: Array<string | number | boolean>;
    }
  | {
      kind: 'drive-create';
      name: string;
      content: string;
      mimeType?: string;
    }
  | {
      kind: 'drive-delete';
      fileId: string;
      name: string;
    }
  | {
      kind: 'docs-create';
      title: string;
      initialText?: string;
    }
  | {
      kind: 'docs-append';
      documentId: string;
      documentTitle: string;
      text: string;
    }
  | {
      kind: 'slides-create';
      title: string;
    }
  | {
      kind: 'slides-add-slide';
      presentationId: string;
      presentationTitle: string;
      slideTitle: string;
      slideBody?: string;
    };

interface WorkspaceConfirmModalProps {
  action: PendingWorkspaceAction | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function WorkspaceConfirmModal({
  action,
  busy,
  onCancel,
  onConfirm,
}: WorkspaceConfirmModalProps) {
  if (!action) return null;

  let title = 'Confirm action?';
  let subtitle = 'Confirm before making this change in your Google account.';
  let confirmLabel = 'Confirm';
  let Icon = Mail;

  switch (action.kind) {
    case 'gmail-send':
      title = 'Send email via Gmail?';
      subtitle = 'This will send an email from your connected Google account.';
      confirmLabel = 'Send email';
      Icon = Mail;
      break;
    case 'sheets-create':
      title = 'Create Google Sheet?';
      subtitle = 'This will create a new spreadsheet in your Google Drive.';
      confirmLabel = 'Create spreadsheet';
      Icon = Table2;
      break;
    case 'sheets-append':
      title = 'Add row to Google Sheets?';
      subtitle = 'This will append a new row to your spreadsheet.';
      confirmLabel = 'Add row';
      Icon = Table2;
      break;
    case 'drive-create':
      title = 'Save file to Google Drive?';
      subtitle = 'This will upload a new file to your Google Drive.';
      confirmLabel = 'Save file';
      Icon = FolderOpen;
      break;
    case 'drive-delete':
      title = 'Delete file from Google Drive?';
      subtitle = 'This will remove the file created with web2js from Drive.';
      confirmLabel = 'Delete file';
      Icon = Trash2;
      break;
    case 'docs-create':
      title = 'Create Google Doc?';
      subtitle = 'This will create a new document in your Google Docs.';
      confirmLabel = 'Create doc';
      Icon = FileText;
      break;
    case 'docs-append':
      title = 'Append to Google Doc?';
      subtitle = 'This will add text to your selected Google Doc.';
      confirmLabel = 'Add text';
      Icon = FileText;
      break;
    case 'slides-create':
      title = 'Create Google Slides deck?';
      subtitle = 'This will create a new presentation in Google Slides.';
      confirmLabel = 'Create deck';
      Icon = Presentation;
      break;
    case 'slides-add-slide':
      title = 'Add slide to Google Slides?';
      subtitle = 'This will insert a new slide into your presentation.';
      confirmLabel = 'Add slide';
      Icon = Presentation;
      break;
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ws-confirm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-[430px] rounded-[10px] bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-[10px] border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4 text-black dark:text-white" />
            </div>
            <div>
              <h3
                id="ws-confirm-title"
                className="font-display text-base font-bold text-black dark:text-white"
              >
                {title}
              </h3>
              <p className="text-xs text-neutral-500">{subtitle}</p>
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

        <div className="p-5">
          <div className="p-3.5 rounded-[10px] border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 space-y-2 text-xs">
            {action.kind === 'gmail-send' && (
              <>
                <p className="text-neutral-600 dark:text-neutral-400">
                  <span className="font-semibold text-black dark:text-white">To:</span>{' '}
                  {action.to}
                </p>
                <p className="text-neutral-600 dark:text-neutral-400">
                  <span className="font-semibold text-black dark:text-white">Subject:</span>{' '}
                  {action.subject}
                </p>
                <p className="text-neutral-500 whitespace-pre-wrap break-words pt-2 border-t border-neutral-200 dark:border-neutral-800 max-h-[140px] overflow-y-auto">
                  {action.body}
                </p>
              </>
            )}

            {action.kind === 'sheets-create' && (
              <>
                <p className="text-sm font-semibold text-black dark:text-white break-words">
                  {action.title}
                </p>
                {action.headers && action.headers.length > 0 && (
                  <p className="text-neutral-500">
                    Columns: {action.headers.join(', ')}
                  </p>
                )}
              </>
            )}

            {action.kind === 'sheets-append' && (
              <>
                <p className="font-semibold text-black dark:text-white break-words">
                  {action.spreadsheetName}
                </p>
                <p className="text-neutral-500 break-words pt-1 border-t border-neutral-200 dark:border-neutral-800">
                  {action.values.map((v) => String(v)).join(' | ')}
                </p>
              </>
            )}

            {action.kind === 'drive-create' && (
              <>
                <p className="text-sm font-semibold text-black dark:text-white break-words">
                  {action.name}
                </p>
                <p className="text-neutral-500 whitespace-pre-wrap break-words pt-1 border-t border-neutral-200 dark:border-neutral-800 max-h-[120px] overflow-y-auto">
                  {action.content}
                </p>
              </>
            )}

            {action.kind === 'drive-delete' && (
              <p className="text-sm font-semibold text-black dark:text-white break-words">
                {action.name}
              </p>
            )}

            {action.kind === 'docs-create' && (
              <>
                <p className="text-sm font-semibold text-black dark:text-white break-words">
                  {action.title}
                </p>
                {action.initialText && (
                  <p className="text-neutral-500 whitespace-pre-wrap break-words pt-1 border-t border-neutral-200 dark:border-neutral-800 max-h-[120px] overflow-y-auto">
                    {action.initialText}
                  </p>
                )}
              </>
            )}

            {action.kind === 'docs-append' && (
              <>
                <p className="font-semibold text-black dark:text-white break-words">
                  {action.documentTitle}
                </p>
                <p className="text-neutral-500 whitespace-pre-wrap break-words pt-1 border-t border-neutral-200 dark:border-neutral-800 max-h-[120px] overflow-y-auto">
                  {action.text}
                </p>
              </>
            )}

            {action.kind === 'slides-create' && (
              <p className="text-sm font-semibold text-black dark:text-white break-words">
                {action.title}
              </p>
            )}

            {action.kind === 'slides-add-slide' && (
              <>
                <p className="font-semibold text-black dark:text-white break-words">
                  {action.presentationTitle}
                </p>
                <p className="text-neutral-600 dark:text-neutral-400 pt-1 border-t border-neutral-200 dark:border-neutral-800">
                  <span className="font-semibold text-black dark:text-white">Slide title:</span>{' '}
                  {action.slideTitle}
                </p>
                {action.slideBody && (
                  <p className="text-neutral-500 whitespace-pre-wrap break-words">
                    {action.slideBody}
                  </p>
                )}
              </>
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
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
