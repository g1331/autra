import { CircleAlert, CircleCheck, Info, ScrollText, TriangleAlert, X } from 'lucide-react';
import { useLocale } from '../i18n';
import type { Notice } from '../shared/ui/forms';
import { CopyText } from '../shared/ui/Dialog';
import { Disclosure } from '../shared/ui/Primitives';
import { iconSize } from '../shared/ui/icons';

const toastIcons = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  success: CircleCheck,
};

const toastTitleKeys = {
  error: 'shell.toast.titleError',
  warning: 'shell.toast.titleWarning',
  info: 'shell.toast.titleInfo',
  success: 'shell.toast.titleSuccess',
} as const;

/**
 * IDE-style bottom-right floating notification card anchored above the statusbar.
 * Never compresses the main stage; long build/tool errors scroll comfortably and
 * expose one-click copy plus quick links to Problems and Operation Log.
 */
export function WorkspaceNoticeToast({
  notice,
  onDismiss,
  onDetails,
  onOpenProblems,
  onOpenLog,
  hasProblems = false,
}: {
  notice: NonNullable<Notice>;
  onDismiss: () => void;
  onDetails?: () => void;
  onOpenProblems?: () => void;
  onOpenLog?: () => void;
  hasProblems?: boolean;
}) {
  const { t, text } = useLocale();
  const Icon = toastIcons[notice.tone];
  const full = text(notice.text);
  const headline = full.replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+[:：]\s*/g, '');
  const detail =
    notice.detail === undefined ? (headline === full ? '' : full) : text(notice.detail);
  const hasSeparateDetail = Boolean(detail && detail !== headline);
  const isLongHeadline = headline.length > 220;
  const copyPayload = detail || full;
  const isErrorOrWarning = notice.tone === 'error' || notice.tone === 'warning';

  return (
    <aside
      className={`notice-toast toast-${notice.tone}`}
      data-testid="workspace-notice-toast"
      data-tone={notice.tone}
      role={notice.tone === 'error' ? 'alert' : 'status'}
      aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
    >
      <div className="notice-toast-head">
        <span className="notice-toast-title">
          <Icon size={iconSize.control} className="notice-toast-icon" aria-hidden="true" />
          <strong>{t(toastTitleKeys[notice.tone])}</strong>
        </span>
        <button
          type="button"
          className="icon-button notice-toast-close"
          aria-label={t('editor.dialog.dismiss')}
          title={t('editor.dialog.dismiss')}
          onClick={onDismiss}
        >
          <X size={iconSize.inline} aria-hidden="true" />
        </button>
      </div>
      <div className="notice-toast-body">
        <p className="notice-toast-message" title={headline.slice(0, 3000)}>
          {headline.slice(0, 3000)}
        </p>
        {hasSeparateDetail || isLongHeadline ? (
          <Disclosure
            variant="inline"
            className="notice-toast-details"
            label={t('editor.dialog.details')}
          >
            <pre>{(hasSeparateDetail ? detail : full).slice(0, 12000)}</pre>
          </Disclosure>
        ) : null}
      </div>
      <div className="notice-toast-actions">
        <CopyText text={copyPayload} label={t('action.copy')} />
        {notice.rejected && onDetails ? (
          <button type="button" onClick={onDetails}>
            {t('action.viewDetails')}
          </button>
        ) : isErrorOrWarning && hasProblems && onOpenProblems ? (
          <button type="button" onClick={onOpenProblems}>
            {t('shell.toast.openProblems')}
          </button>
        ) : null}
        {isErrorOrWarning && onOpenLog ? (
          <button type="button" onClick={onOpenLog}>
            <ScrollText size={iconSize.inline - 1} aria-hidden="true" />
            <span>{t('shell.toast.openLog')}</span>
          </button>
        ) : null}
      </div>
    </aside>
  );
}
