import { useLocale } from '../../i18n';
import type { Text } from '../../i18n';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AlertDialog, Dialog as RadixDialog } from 'radix-ui';
import type { ReactNode, RefObject } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { Button } from './Button';
import { Disclosure } from './Collapsible';
import { CopyText } from './CopyText';
import { focusWithoutTooltip } from './Tooltip';
import { iconSize } from './icons';
import type { Notice } from './forms';
import { VirtualCodeViewer } from './VirtualCodeViewer';

export { CopyText };

const noticeIcons = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  success: CircleCheck,
};

/** One presentation for operation results: sentence, optional copyable detail. */
export function NoticeBanner({
  notice,
  onDismiss,
  onDetails,
}: {
  notice: NonNullable<Notice>;
  onDismiss?: () => void;
  /** For a rejected change: one summary line, with the split diagnostic shown elsewhere. */
  onDetails?: () => void;
}) {
  const { t, text } = useLocale();
  const Icon = noticeIcons[notice.tone];
  const full = text(notice.text);
  // Error codes such as STALE_DELIVERY stay in the copyable detail, not in the sentence.
  const headline = full.replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+[:：]\s*/g, '');
  const detail =
    notice.detail === undefined ? (headline === full ? '' : full) : text(notice.detail);
  if (notice.rejected && onDetails)
    return (
      <div className={`notice ${notice.tone} summary`} role="alert">
        <Icon size={iconSize.control} aria-hidden="true" />
        <div className="notice-body">
          <span title={headline.slice(0, 3000)}>{headline.slice(0, 3000)}</span>
        </div>
        <Button variant="secondary" size="sm" onClick={onDetails}>
          {t('action.viewDetails')}
        </Button>
        {onDismiss ? (
          <Button
            variant="ghost"
            size="sm"
            className="notice-dismiss-btn"
            aria-label={t('editor.dialog.dismiss')}
            title={t('editor.dialog.dismiss')}
            onClick={onDismiss}
            icon={<X size={iconSize.inline} aria-hidden="true" />}
          />
        ) : null}
      </div>
    );
  return (
    <div className={`notice ${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
      <Icon size={iconSize.control} aria-hidden="true" />
      <div className="notice-body">
        <span>{headline.slice(0, 3000)}</span>
        {detail && detail !== headline ? (
          <Disclosure
            variant="inline"
            className="notice-details"
            label={t('editor.dialog.details')}
          >
            <pre>{detail.slice(0, 12000)}</pre>
          </Disclosure>
        ) : null}
      </div>
      {detail || full.length > 3000 ? (
        <CopyText text={detail || full} label={t('action.copyDetails')} />
      ) : null}
      {onDismiss ? (
        <Button
          variant="ghost"
          size="sm"
          className="notice-dismiss-btn"
          aria-label={t('editor.dialog.dismiss')}
          title={t('editor.dialog.dismiss')}
          onClick={onDismiss}
          icon={<X size={iconSize.inline} aria-hidden="true" />}
        />
      ) : null}
    </div>
  );
}

function stableOpener(active: HTMLElement) {
  // A portalled menu item disappears when its command opens a dialog.
  const menu = active.closest('[role="menu"]');
  if (menu) {
    const trigger = menu.getAttribute('aria-labelledby');
    return (
      (trigger && document.getElementById(trigger)) ||
      document.querySelector<HTMLElement>('[data-dialog-opener]') ||
      active
    );
  }
  return active;
}

export function rememberDialogOpener(explicitOpener?: HTMLElement | null) {
  const active = explicitOpener ?? document.activeElement;
  if (
    !(active instanceof HTMLElement) ||
    active === document.body ||
    active.closest('[role="dialog"], [role="alertdialog"]')
  )
    return;
  const opener = explicitOpener ? active : stableOpener(active);
  document
    .querySelectorAll('[data-dialog-opener]')
    .forEach((element) => element.removeAttribute('data-dialog-opener'));
  opener.setAttribute('data-dialog-opener', 'true');
}

/** Where focus returns on close; a menu item that opened the dialog is gone by then. */
function dialogOpener() {
  const active = document.activeElement;
  return active instanceof HTMLElement &&
    active !== document.body &&
    !active.closest('[role="dialog"], [role="alertdialog"]')
    ? stableOpener(active)
    : (document.querySelector<HTMLElement>('[data-dialog-opener]') ??
        document.querySelector<HTMLElement>('.menubar button'));
}

let focusTransferSeq = 0;

/**
 * Signals that an accepted overlay action intentionally transferred focus to another
 * workbench target (such as a newly staged SHORT-NAME or rename input), so closing
 * dialogs mounted before this transfer yield their unmount auto-focus restoration.
 */
export function yieldDialogFocusReturn() {
  focusTransferSeq += 1;
}

/** Radix `onCloseAutoFocus`: back to the opener, unless focus was transferred or another dialog is open. */
export function useFocusReturn() {
  const [{ opener, transferSeq }] = useState(() => ({
    opener: dialogOpener(),
    transferSeq: focusTransferSeq,
  }));
  return (event: Event) => {
    event.preventDefault();
    if (focusTransferSeq !== transferSeq) return;
    if (
      document.querySelector(
        '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])',
      )
    )
      return;
    if (opener?.isConnected) focusWithoutTooltip(opener);
  };
}

/**
 * Self-hosted controlled exit for conditionally-mounted Radix dialogs.
 * Calls `onClose()` synchronously (0ms) under reduced-motion or jsdom (no computed CSS animation),
 * and plays the 95ms `data-state="closed"` exit animation in real browsers before unmounting.
 */
export function useAnimatedDismiss(onClose: () => void, contentRef: RefObject<HTMLElement | null>) {
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const mountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!closing) return;
    const node = contentRef.current;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      onCloseRef.current();
      // If `onClose()` vetoed closing and left the dialog mounted, restore visible interactive state.
      if (mountedRef.current) {
        closingRef.current = false;
        setClosing(false);
      }
    };
    const onAnimationEnd = (event: AnimationEvent) => {
      if (event.target !== node) return;
      if (!event.animationName || event.animationName === 'autra-dialog-out') {
        finish();
      }
    };
    node?.addEventListener('animationend', onAnimationEnd);
    const timer = window.setTimeout(finish, 120);
    return () => {
      node?.removeEventListener('animationend', onAnimationEnd);
      window.clearTimeout(timer);
    };
  }, [closing, contentRef]);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    const reduced =
      document.documentElement.dataset.reducedMotion === 'true' ||
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const el = contentRef.current;
    const hasAnimation =
      !reduced &&
      Boolean(
        el &&
        (() => {
          const style = window.getComputedStyle(el);
          const name = style.animationName;
          const duration = Number.parseFloat(style.animationDuration);
          return Boolean(name && name !== 'none' && Number.isFinite(duration) && duration > 0);
        })(),
      );
    if (!hasAnimation) {
      onCloseRef.current();
      return;
    }
    if (
      el &&
      document.activeElement instanceof HTMLElement &&
      el.contains(document.activeElement)
    ) {
      document.activeElement.blur();
    }
    closingRef.current = true;
    setClosing(true);
  }, [contentRef]);

  return { closing, requestClose };
}

/** DESIGN.md Layout: confirmation 480, form 720, preview 1100. */
export type DialogSize = 'confirm' | 'form' | 'preview';

export function Dialog({
  title,
  children,
  onClose,
  onEscapeKeyDown,
  footer,
  notice,
  size = 'form',
  alert = false,
  busy,
  onCancelBusy,
  className,
}: {
  title: Text;
  children: ReactNode;
  onClose: () => void;
  /** Runs inside Radix DismissableLayer before Escape closes the dialog; call `event.preventDefault()` to consume Escape for an inner overlay. */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  footer?: ReactNode;
  /** Results of actions taken inside the dialog; the page notice is behind the backdrop. */
  notice?: Notice;
  size?: DialogSize;
  /** A decision that interrupts the task (draft guards): Radix AlertDialog semantics. */
  alert?: boolean;
  /** The running operation; closing waits for it, and the dialog says so. */
  busy?: Text | null;
  onCancelBusy?: () => void;
  className?: string;
}) {
  const { t, text } = useLocale();
  const returnFocus = useFocusReturn();
  const contentRef = useRef<HTMLDivElement>(null);
  const { closing, requestClose } = useAnimatedDismiss(onClose, contentRef);
  const busyId = useId();
  const Primitive = alert ? AlertDialog : RadixDialog;
  const blocked = Boolean(busy);
  const body = <div className="dialog-body">{children}</div>;
  return (
    <Primitive.Root
      open={!closing}
      onOpenChange={(open) => {
        if (!open && !blocked) requestClose();
      }}
    >
      <Primitive.Portal>
        <Primitive.Overlay className="modal-backdrop">
          <Primitive.Content
            ref={contentRef}
            className={['workbench-dialog', size, className].filter(Boolean).join(' ')}
            inert={closing || undefined}
            onOpenAutoFocus={(event) => {
              const initial = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
                '[data-initial-focus]',
              );
              if (!initial) return;
              event.preventDefault();
              initial.focus();
            }}
            onEscapeKeyDown={onEscapeKeyDown}
            onCloseAutoFocus={returnFocus}
            {...(alert
              ? {}
              : {
                  // Only alert dialogs carry a description element.
                  'aria-describedby': undefined,
                  // Drafts and previews must not vanish on a stray click outside.
                  onInteractOutside: (event: Event) => event.preventDefault(),
                })}
          >
            <header>
              <Primitive.Title>{text(title)}</Primitive.Title>
              <Button
                variant="ghost"
                size="md"
                className="dialog-close-btn"
                disabled={blocked}
                aria-describedby={blocked ? busyId : undefined}
                aria-label={t('editor.dialog.closeLabel', { title: text(title) })}
                title={t('editor.dialog.closeLabel', { title: text(title) })}
                onClick={requestClose}
                icon={<X size={iconSize.control} aria-hidden="true" />}
              />
            </header>
            {alert ? <AlertDialog.Description asChild>{body}</AlertDialog.Description> : body}
            {notice ? <NoticeBanner notice={notice} /> : null}
            {blocked ? (
              <p className="dialog-busy" id={busyId} role="status">
                <span className="busy-indicator" aria-hidden="true" />
                <span>{t('editor.dialog.closeBlocked', { operation: text(busy ?? '') })}</span>
                {onCancelBusy ? (
                  <Button variant="secondary" size="sm" onClick={onCancelBusy}>
                    {t('action.cancelOperation')}
                  </Button>
                ) : null}
              </p>
            ) : null}
            {footer ? <footer>{footer}</footer> : null}
          </Primitive.Content>
        </Primitive.Overlay>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export function OwnedLog({ text, label }: { text: Text; label: Text }) {
  const { t, text: renderText } = useLocale();
  const content = renderText(text);
  return (
    <section className="owned-log">
      <div className="log-header">
        <strong>{renderText(label)}</strong>
        <CopyText text={content} label={t('action.copyLog')} />
      </div>
      {content.length > 12000 ? (
        <p className="field-help" data-copy-role="detail">
          {t('editor.dialog.logTail')}
        </p>
      ) : null}
      <pre aria-label={renderText(label)}>{content.slice(-12000)}</pre>
    </section>
  );
}

export function TextSnapshot({
  text,
  label,
  title,
  titleText,
  filePath,
  className,
}: {
  text: string;
  label: Text;
  title?: ReactNode;
  titleText?: string;
  filePath?: string;
  className?: string;
}) {
  return (
    <VirtualCodeViewer
      text={text}
      label={label}
      title={title}
      titleText={titleText}
      filePath={filePath}
      className={className}
    />
  );
}
