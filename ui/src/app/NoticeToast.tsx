import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Info,
  ScrollText,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useLocale } from '../i18n';
import type { Notice } from '../shared/ui/forms';
import { Button } from '../shared/ui/Button';
import { CopyText } from '../shared/ui/Dialog';
import { Disclosure } from '../shared/ui/Primitives';
import { Tooltip } from '../shared/ui/Tooltip';
import { iconSize } from '../shared/ui/icons';
import {
  AUTO_COLLAPSE_RESUME_GRACE_MS,
  formatNoticeContent,
  NOTICE_AUTO_COLLAPSE_MS,
} from './notifications';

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

type ExitAction = 'collapse' | 'dismiss';

function prefersReducedMotion(): boolean {
  return (
    document.documentElement.dataset.reducedMotion === 'true' ||
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function hasComputedAnimation(node: HTMLElement | null): boolean {
  if (!node || prefersReducedMotion()) return false;
  const style = window.getComputedStyle(node);
  const duration = Number.parseFloat(style.animationDuration);
  return Boolean(
    style.animationName &&
    style.animationName !== 'none' &&
    Number.isFinite(duration) &&
    duration > 0,
  );
}

/**
 * Pausable remaining-time auto-collapse state machine backed strictly by standard
 * `window.setTimeout` / `window.clearTimeout` for deterministic fake-timer testing.
 */
function useAutoCollapseTimer({
  durationMs,
  resetKey,
  paused,
  onExpire,
}: {
  durationMs: number;
  resetKey: string;
  paused: boolean;
  onExpire: () => void;
}) {
  const onExpireRef = useRef(onExpire);
  useLayoutEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  const remainingRef = useRef(durationMs);
  const startedAtRef = useRef<number | null>(null);
  const hasPausedRef = useRef(false);
  const lastResetKeyRef = useRef(resetKey);
  const lastDurationRef = useRef(durationMs);

  useEffect(() => {
    if (lastResetKeyRef.current !== resetKey || lastDurationRef.current !== durationMs) {
      lastResetKeyRef.current = resetKey;
      lastDurationRef.current = durationMs;
      remainingRef.current = durationMs;
      startedAtRef.current = null;
      hasPausedRef.current = false;
    }
    if (durationMs <= 0 || paused) return;
    const delay = hasPausedRef.current
      ? Math.max(remainingRef.current, AUTO_COLLAPSE_RESUME_GRACE_MS)
      : remainingRef.current;
    remainingRef.current = delay;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      startedAtRef.current = null;
      remainingRef.current = 0;
      onExpireRef.current();
    }, delay);
    return () => {
      window.clearTimeout(timer);
      if (startedAtRef.current !== null) {
        const elapsed = Math.max(0, Date.now() - startedAtRef.current);
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = null;
        hasPausedRef.current = true;
      }
    };
  }, [durationMs, resetKey, paused]);
}

/**
 * IDE-style bottom-right floating notification card anchored above the statusbar.
 * Supports tiered auto-collapse, anti-hijack pause on hover/focus/details-expand,
 * consecutive repeat count badge, and animated exit toward the statusbar bell.
 */
export function WorkspaceNoticeToast({
  notice,
  noticeId,
  noticeSeq = 0,
  count = 1,
  autoHideMs,
  onCollapse,
  onDismiss,
  onDetails,
  onOpenProblems,
  onOpenLog,
  onFocusExternalSdkInput,
  onRetrySave,
  retrySaveDisabledReason,
  hasProblems = false,
}: {
  notice: NonNullable<Notice>;
  noticeId?: string | null;
  noticeSeq?: number;
  count?: number;
  /** Override tiered auto-collapse duration in ms; pass 0 to disable auto-collapse. */
  autoHideMs?: number;
  onCollapse?: () => void;
  onDismiss: () => void;
  onDetails?: () => void;
  onOpenProblems?: () => void;
  onOpenLog?: () => void;
  onFocusExternalSdkInput?: () => void;
  onRetrySave?: () => void;
  retrySaveDisabledReason?: string;
  hasProblems?: boolean;
}) {
  const { t, text } = useLocale();
  const asideRef = useRef<HTMLElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const detailsKey = noticeId ?? notice.tone;
  const [detailsOpenKey, setDetailsOpenKey] = useState<string | null>(null);
  const detailsOpen = detailsOpenKey === detailsKey;
  const resetKey = `${noticeId ?? ''}:${noticeSeq}:${notice.tone}`;
  const [closingKey, setClosingKey] = useState<string | null>(null);
  const closing = closingKey === resetKey;
  const closingKeyRef = useRef<string | null>(null);
  const pendingActionRef = useRef<ExitAction | null>(null);
  const mountedRef = useRef(true);

  const onCollapseRef = useRef(onCollapse);
  const onDismissRef = useRef(onDismiss);
  useLayoutEffect(() => {
    onCollapseRef.current = onCollapse;
    onDismissRef.current = onDismiss;
    closingKeyRef.current = closing ? resetKey : null;
  }, [onCollapse, onDismiss, closing, resetKey]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveAutoHideMs = notice.persistent
    ? 0
    : autoHideMs !== undefined
      ? autoHideMs
      : onCollapse
        ? NOTICE_AUTO_COLLAPSE_MS[notice.tone]
        : 0;

  const commitExit = useCallback((action: ExitAction) => {
    if (action === 'collapse' && onCollapseRef.current) {
      onCollapseRef.current();
    } else {
      onDismissRef.current();
    }
  }, []);

  const requestExit = useCallback(
    (action: ExitAction) => {
      if (closingKeyRef.current === resetKey) return;
      const node = asideRef.current;
      if (!hasComputedAnimation(node)) {
        commitExit(action);
        return;
      }
      closingKeyRef.current = resetKey;
      pendingActionRef.current = action;
      setClosingKey(resetKey);
    },
    [commitExit, resetKey],
  );

  useEffect(() => {
    if (!closing) return;
    const node = asideRef.current;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const action = pendingActionRef.current ?? 'dismiss';
      pendingActionRef.current = null;
      commitExit(action);
      if (mountedRef.current) {
        closingKeyRef.current = null;
        setClosingKey(null);
      }
    };
    const onAnimationEnd = (event: AnimationEvent) => {
      if (event.target !== node) return;
      if (!event.animationName || event.animationName === 'autra-toast-out') {
        finish();
      }
    };
    node?.addEventListener('animationend', onAnimationEnd);
    const timer = window.setTimeout(finish, 125);
    return () => {
      node?.removeEventListener('animationend', onAnimationEnd);
      window.clearTimeout(timer);
    };
  }, [closing, commitExit]);

  const paused = hovered || focused || detailsOpen || closing;
  useAutoCollapseTimer({
    durationMs: effectiveAutoHideMs,
    resetKey,
    paused,
    onExpire: () => requestExit('collapse'),
  });

  const Icon = toastIcons[notice.tone];
  const fullText = text(notice.text);
  const rawDetail = notice.detail === undefined ? undefined : text(notice.detail);
  const {
    full,
    headline,
    detail,
    hasSeparateDetail,
    isLongHeadline,
    isProcessOutput,
    copyPayload,
    copyPath,
    kind,
  } = formatNoticeContent(fullText, rawDetail, {
    copyPath: notice.copyPath,
    operation: notice.operation,
    errorKey: notice.errorKey,
    persistent: notice.persistent,
  });
  const isErrorOrWarning = notice.tone === 'error' || notice.tone === 'warning';
  const countLabel = count > 99 ? '×99+' : `×${count}`;

  return (
    <aside
      ref={asideRef}
      className={`notice-toast toast-${notice.tone}`}
      data-testid="workspace-notice-toast"
      data-tone={notice.tone}
      data-persistent={notice.persistent ? 'true' : undefined}
      data-details-open={detailsOpen ? 'true' : 'false'}
      data-summary-kind={kind}
      data-state={closing ? 'closed' : 'open'}
      data-paused={paused ? 'true' : 'false'}
      role={notice.tone === 'error' ? 'alert' : 'status'}
      aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
    >
      <div className="notice-toast-main">
        <div className="notice-toast-lead">
          <span className="notice-toast-title">
            <Icon size={iconSize.control} className="notice-toast-icon" aria-hidden="true" />
            <strong>{t(toastTitleKeys[notice.tone])}</strong>
            {count > 1 ? (
              <span className="notice-count-badge mono" data-testid="notice-toast-count">
                {countLabel}
              </span>
            ) : null}
          </span>
          <div className="notice-toast-body">
            <p className="notice-toast-message" title={headline}>
              {headline}
            </p>
          </div>
        </div>
        <div className="notice-toast-controls">
          <div className="notice-toast-actions">
            {onRetrySave ? (
              <Button
                variant="secondary"
                size="sm"
                data-testid="notice-toast-retry-save"
                disabled={Boolean(retrySaveDisabledReason)}
                disabledReason={retrySaveDisabledReason}
                onClick={onRetrySave}
              >
                {t('shell.toast.retrySave')}
              </Button>
            ) : null}
            {copyPath ? <CopyText text={copyPath} label={t('action.copyPath')} /> : null}
            <CopyText text={copyPayload} label={t('action.copy')} />
            {notice.rejected && onDetails ? (
              <Button variant="secondary" size="sm" onClick={onDetails}>
                {t('action.viewDetails')}
              </Button>
            ) : notice.focusAction === 'external-sdk-input' && onFocusExternalSdkInput ? (
              <Button
                variant="secondary"
                size="sm"
                data-testid="notice-toast-focus-sdk"
                onClick={onFocusExternalSdkInput}
              >
                {t('action.focusExternalSdkInput')}
              </Button>
            ) : isErrorOrWarning && hasProblems && onOpenProblems ? (
              <Button variant="secondary" size="sm" onClick={onOpenProblems}>
                {t('shell.toast.openProblems')}
              </Button>
            ) : null}
            {isErrorOrWarning && onOpenLog ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<ScrollText size={iconSize.inline - 1} aria-hidden="true" />}
                onClick={onOpenLog}
              >
                {t('shell.toast.openLog')}
              </Button>
            ) : null}
          </div>
          <span className="notice-toast-head-actions">
            {onCollapse ? (
              <Tooltip side="top" label={t('shell.notifications.collapse')}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="notice-toast-collapse"
                  data-testid="notice-toast-collapse"
                  aria-label={t('shell.notifications.collapse')}
                  icon={<ChevronDown size={iconSize.inline} aria-hidden="true" />}
                  onClick={() => requestExit('collapse')}
                />
              </Tooltip>
            ) : null}
            <Tooltip side="top" label={t('editor.dialog.dismiss')}>
              <Button
                variant="ghost"
                size="sm"
                className="notice-toast-close"
                aria-label={t('editor.dialog.dismiss')}
                icon={<X size={iconSize.inline} aria-hidden="true" />}
                onClick={() => requestExit('dismiss')}
              />
            </Tooltip>
          </span>
        </div>
      </div>
      {hasSeparateDetail || isLongHeadline ? (
        <Disclosure
          key={detailsKey}
          variant="inline"
          className="notice-toast-details"
          label={t('editor.dialog.details')}
          onOpenChange={(nextOpen) => setDetailsOpenKey(nextOpen ? detailsKey : null)}
        >
          {isProcessOutput ? (
            <p className="notice-detail-scope-note" data-testid="notice-detail-scope-note">
              {t('shell.notifications.detailFullReturned')}
            </p>
          ) : null}
          <pre>{hasSeparateDetail ? detail : full}</pre>
        </Disclosure>
      ) : null}
      {effectiveAutoHideMs > 0 ? (
        <span
          key={resetKey}
          className="notice-toast-progress"
          data-testid="notice-toast-progress"
          data-paused={paused ? 'true' : 'false'}
          style={{ '--toast-duration': `${effectiveAutoHideMs}ms` } as CSSProperties}
          aria-hidden="true"
        />
      ) : null}
    </aside>
  );
}
