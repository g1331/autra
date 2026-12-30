import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Popover } from 'radix-ui';
import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Info,
  ScrollText,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useLocale } from '../i18n';
import { Button } from '../shared/ui/Button';
import { CopyText } from '../shared/ui/Dialog';
import { Disclosure } from '../shared/ui/Primitives';
import { Tooltip } from '../shared/ui/Tooltip';
import { iconSize } from '../shared/ui/icons';
import {
  formatNoticeContent,
  isAlertTone,
  resolveNotificationText,
  type NotificationItem,
} from './notifications';

const itemIcons = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  success: CircleCheck,
};

const itemToneTitleKeys = {
  error: 'shell.toast.titleError',
  warning: 'shell.toast.titleWarning',
  info: 'shell.toast.titleInfo',
  success: 'shell.toast.titleSuccess',
} as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatFullTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function formatRelativeTimestamp(
  timestamp: number,
  now: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const diffMs = Math.max(0, now - timestamp);
  if (diffMs < 60_000) return t('shell.notifications.justNow');
  if (diffMs < 3_600_000) {
    return t('shell.notifications.minutesAgo', { minutes: Math.floor(diffMs / 60_000) });
  }
  const date = new Date(timestamp);
  const current = new Date(now);
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate()
  ) {
    return hhmm;
  }
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${hhmm}`;
}

export function NotificationCenter({
  items,
  open,
  muted,
  hasWorkspace,
  hasProblems,
  activeRejectionId,
  onOpenChange,
  onToggleMuted,
  onMarkRead,
  onMarkAllRead,
  onRemove,
  onClearAll,
  onOpenProblems,
  onOpenLog,
  onFocusExternalSdkInput,
  onOpenRejectionDetails,
}: {
  items: readonly NotificationItem[];
  open: boolean;
  muted: boolean;
  hasWorkspace: boolean;
  hasProblems: boolean;
  activeRejectionId: string | null;
  onOpenChange: (open: boolean) => void;
  onToggleMuted: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onOpenProblems: () => void;
  onOpenLog: () => void;
  onFocusExternalSdkInput?: () => void;
  onOpenRejectionDetails: () => void;
}) {
  const { t } = useLocale();
  const [filter, setFilter] = useState<'all' | 'alerts'>('all');
  const [now, setNow] = useState(() => Date.now());
  const [prevOpen, setPrevOpen] = useState(open);
  const [unreadSnapshotIds, setUnreadSnapshotIds] = useState<ReadonlySet<string>>(() => new Set());
  const prevOpenRef = useRef(open);
  const skipCloseAutoFocusRef = useRef(false);
  const onMarkAllReadRef = useRef(onMarkAllRead);
  useLayoutEffect(() => {
    onMarkAllReadRef.current = onMarkAllRead;
  }, [onMarkAllRead]);

  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setUnreadSnapshotIds(new Set(items.filter((item) => !item.read).map((item) => item.id)));
    } else {
      setUnreadSnapshotIds(new Set());
    }
  }

  const unreadErrorCount = useMemo(
    () => items.reduce((count, item) => count + (!item.read && item.tone === 'error' ? 1 : 0), 0),
    [items],
  );
  const unreadWarningCount = useMemo(
    () => items.reduce((count, item) => count + (!item.read && item.tone === 'warning' ? 1 : 0), 0),
    [items],
  );
  const unreadCount = useMemo(
    () => items.reduce((count, item) => count + (!item.read ? 1 : 0), 0),
    [items],
  );
  const unreadSeverity: 'error' | 'warning' | 'none' =
    unreadErrorCount > 0 ? 'error' : unreadWarningCount > 0 ? 'warning' : 'none';

  // Auto-mark viewed notifications as read whenever the popover closes (Esc, outside click, button, or Ctrl+K).
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (wasOpen && !open && items.some((item) => !item.read)) {
      onMarkAllReadRef.current();
    }
  }, [open, items]);

  useEffect(() => {
    if (!open) return;
    const tick = () => setNow(Date.now());
    const immediate = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(timer);
    };
  }, [open]);

  const alertItems = useMemo(() => items.filter((item) => isAlertTone(item.tone)), [items]);
  const hasAlertItems = alertItems.length > 0;
  const hasInfoItems = items.length > alertItems.length;
  const showFilterBar = items.length > 0 && hasAlertItems && hasInfoItems;
  const effectiveFilter = showFilterBar ? filter : 'all';
  const visibleItems = effectiveFilter === 'alerts' ? alertItems : items;

  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
  const bellTooltip = muted
    ? unreadCount > 0
      ? t('shell.notifications.triggerTooltipMutedUnread', { count: unreadCount })
      : t('shell.notifications.triggerTooltipMuted')
    : unreadCount > 0
      ? t('shell.notifications.triggerTooltipUnread', { count: unreadCount })
      : t('shell.notifications.triggerTooltip');

  const headerMeta =
    items.length === 0
      ? ''
      : unreadCount > 0
        ? t('shell.notifications.metaUnread', { unread: unreadCount, total: items.length })
        : t('shell.notifications.metaTotal', { total: items.length });

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setNow(Date.now());
    onOpenChange(nextOpen);
  };

  const handleMarkItemRead = (id: string) => {
    onMarkRead(id);
    setUnreadSnapshotIds((previous) => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  };

  const handleMarkAllRead = () => {
    onMarkAllRead();
    setUnreadSnapshotIds(new Set());
  };

  const handleClose = () => {
    handleOpenChange(false);
  };

  const markAllReadLabel = t('shell.notifications.markAllRead');
  const clearAllLabel = t('shell.notifications.clearAll');
  const markAllReadBtn = (
    <Button
      variant="ghost"
      size="sm"
      className="notification-center-action"
      data-testid="notifications-mark-read"
      aria-label={markAllReadLabel}
      disabled={unreadCount === 0}
      disabledReason={unreadCount === 0 ? markAllReadLabel : undefined}
      icon={<CheckCheck size={iconSize.inline} aria-hidden="true" />}
      onClick={handleMarkAllRead}
    />
  );
  const clearAllBtn = (
    <Button
      variant="ghost"
      size="sm"
      className="notification-center-action"
      data-testid="notifications-clear-all"
      aria-label={clearAllLabel}
      disabled={items.length === 0}
      disabledReason={items.length === 0 ? clearAllLabel : undefined}
      icon={<Trash2 size={iconSize.inline} aria-hidden="true" />}
      onClick={onClearAll}
    />
  );

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Tooltip side="top" label={bellTooltip}>
        <Popover.Trigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className={[
              'statusbar-status-btn',
              'statusbar-notif-trigger',
              unreadSeverity === 'error' ? 'is-error' : '',
              unreadSeverity === 'warning' ? 'is-warning' : '',
              muted ? 'is-muted' : '',
              open ? 'is-open' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-testid="statusbar-notifications-trigger"
            data-unread-count={unreadCount}
            data-unread-severity={unreadSeverity}
            data-muted={String(muted)}
            aria-label={bellTooltip}
            aria-haspopup="dialog"
            aria-expanded={open}
            icon={
              muted ? (
                <BellOff size={13} className="statusbar-notif-icon" aria-hidden="true" />
              ) : (
                <Bell size={13} className="statusbar-notif-icon" aria-hidden="true" />
              )
            }
          >
            {unreadCount > 0 ? (
              <span
                className="statusbar-notif-badge mono"
                data-testid="statusbar-notifications-badge"
                aria-hidden="true"
              >
                {badgeText}
              </span>
            ) : null}
          </Button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          className="notification-center-popover"
          data-testid="notification-center-popover"
          role="dialog"
          aria-label={t('shell.notifications.title')}
          tabIndex={-1}
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            if (skipCloseAutoFocusRef.current) {
              skipCloseAutoFocusRef.current = false;
              event.preventDefault();
            }
          }}
        >
          <header className="notification-center-head">
            <div className="notification-center-heading">
              <strong className="notification-center-title">
                {t('shell.notifications.title')}
              </strong>
              {headerMeta ? <span className="notification-center-meta">{headerMeta}</span> : null}
            </div>
            <div className="notification-center-controls">
              <Tooltip
                side="top"
                label={t(
                  muted ? 'action.disableNotificationsDnd' : 'action.enableNotificationsDnd',
                )}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="notification-center-action"
                  data-testid="notifications-dnd-toggle"
                  aria-label={t(
                    muted ? 'action.disableNotificationsDnd' : 'action.enableNotificationsDnd',
                  )}
                  aria-pressed={muted}
                  icon={
                    muted ? (
                      <BellOff size={iconSize.inline} aria-hidden="true" />
                    ) : (
                      <Bell size={iconSize.inline} aria-hidden="true" />
                    )
                  }
                  onClick={onToggleMuted}
                />
              </Tooltip>
              {unreadCount === 0 ? (
                markAllReadBtn
              ) : (
                <Tooltip side="top" label={markAllReadLabel}>
                  {markAllReadBtn}
                </Tooltip>
              )}
              {items.length === 0 ? (
                clearAllBtn
              ) : (
                <Tooltip side="top" label={clearAllLabel}>
                  {clearAllBtn}
                </Tooltip>
              )}
              <Tooltip side="top" label={t('shell.notifications.closeCenter')}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="notification-center-action"
                  data-testid="notifications-close"
                  aria-label={t('shell.notifications.closeCenter')}
                  icon={<ChevronDown size={iconSize.inline} aria-hidden="true" />}
                  onClick={handleClose}
                />
              </Tooltip>
            </div>
          </header>
          {showFilterBar ? (
            <div
              className="notification-center-filters"
              role="group"
              aria-label={t('shell.notifications.filterLabel')}
              data-testid="notifications-filter-bar"
            >
              <Button
                variant="ghost"
                size="sm"
                className="notification-filter-btn"
                data-testid="notifications-filter-all"
                aria-pressed={effectiveFilter === 'all'}
                onClick={() => setFilter('all')}
              >
                {t('shell.notifications.filterAll', { count: items.length })}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="notification-filter-btn"
                data-testid="notifications-filter-alerts"
                aria-pressed={effectiveFilter === 'alerts'}
                onClick={() => setFilter('alerts')}
              >
                {t('shell.notifications.filterAlerts', { count: alertItems.length })}
              </Button>
            </div>
          ) : null}
          {visibleItems.length === 0 ? (
            <div className="notification-center-empty" data-testid="notifications-empty">
              {muted ? (
                <BellOff size={20} className="notification-empty-icon" aria-hidden="true" />
              ) : (
                <Bell size={20} className="notification-empty-icon" aria-hidden="true" />
              )}
              <p>{t(muted ? 'shell.notifications.emptyMuted' : 'shell.notifications.empty')}</p>
            </div>
          ) : (
            <ul className="notification-center-list" data-testid="notifications-list">
              {visibleItems.map((item) => {
                const Icon = itemIcons[item.tone];
                const resolvedText = resolveNotificationText(item.textSource, item.fallbackText);
                const resolvedDetail =
                  item.detailSource !== undefined || item.fallbackDetail !== undefined
                    ? resolveNotificationText(item.detailSource, item.fallbackDetail ?? '')
                    : undefined;
                const {
                  full,
                  headline,
                  detail,
                  hasSeparateDetail,
                  isLongHeadline,
                  isProcessOutput,
                  copyPayload,
                  copyPath,
                } = formatNoticeContent(resolvedText, resolvedDetail, {
                  copyPath: item.copyPath,
                  operation: item.operation,
                  errorKey: item.errorKey,
                  persistent: item.persistent,
                });
                const isUnreadVisual = !item.read || unreadSnapshotIds.has(item.id);
                const alertItem = isAlertTone(item.tone);
                const countLabel = item.count > 99 ? '×99+' : `×${item.count}`;
                const showRejectionAction = Boolean(
                  item.rejected && activeRejectionId && item.id === activeRejectionId,
                );
                const statusAnnouncement = isUnreadVisual
                  ? `${t(itemToneTitleKeys[item.tone])} · ${t('shell.notifications.unreadStatus')}`
                  : t(itemToneTitleKeys[item.tone]);
                return (
                  <li
                    key={item.id}
                    className={`notification-item tone-${item.tone}`}
                    data-testid="notification-item"
                    data-tone={item.tone}
                    data-unread={isUnreadVisual ? 'true' : 'false'}
                  >
                    <div className="notification-item-head">
                      <span className="notification-item-lead">
                        <Icon
                          size={iconSize.inline}
                          className="notification-item-icon"
                          aria-hidden="true"
                        />
                        {isUnreadVisual ? (
                          <span
                            className="notification-unread-dot"
                            data-testid="notification-unread-dot"
                            aria-hidden="true"
                          />
                        ) : null}
                        <span className="visually-hidden">{statusAnnouncement}</span>
                      </span>
                      <p className="notification-item-message" title={headline}>
                        {headline}
                      </p>
                      <div className="notification-item-meta">
                        {item.count > 1 ? (
                          <span
                            className="notice-count-badge mono"
                            data-testid="notification-item-count"
                          >
                            {countLabel}
                          </span>
                        ) : null}
                        <time
                          className="notification-item-time mono"
                          dateTime={new Date(item.updatedAt).toISOString()}
                          title={formatFullTimestamp(item.updatedAt)}
                        >
                          {formatRelativeTimestamp(item.updatedAt, now, t)}
                        </time>
                        <Tooltip side="top" label={t('shell.notifications.removeItem')}>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="notification-item-remove"
                            data-testid="notification-item-remove"
                            aria-label={t('shell.notifications.removeItem')}
                            icon={<X size={12} aria-hidden="true" />}
                            onClick={() => onRemove(item.id)}
                          />
                        </Tooltip>
                      </div>
                    </div>
                    {hasSeparateDetail || isLongHeadline ? (
                      <Disclosure
                        variant="inline"
                        className="notification-item-details"
                        label={t('editor.dialog.details')}
                      >
                        {item.persistedTruncated || isProcessOutput ? (
                          <p
                            className="notice-detail-scope-note"
                            data-testid="notice-detail-scope-note"
                          >
                            {t(
                              item.persistedTruncated
                                ? 'shell.notifications.detailTruncatedPersisted'
                                : 'shell.notifications.detailFullReturned',
                            )}
                          </p>
                        ) : null}
                        <pre>{hasSeparateDetail ? detail : full}</pre>
                      </Disclosure>
                    ) : null}
                    <div
                      className="notification-item-actions"
                      onClick={() => handleMarkItemRead(item.id)}
                    >
                      {copyPath ? <CopyText text={copyPath} label={t('action.copyPath')} /> : null}
                      <CopyText text={copyPayload} label={t('action.copy')} />
                      {showRejectionAction ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            handleMarkItemRead(item.id);
                            handleClose();
                            onOpenRejectionDetails();
                          }}
                        >
                          {t('action.viewDetails')}
                        </Button>
                      ) : item.focusAction === 'external-sdk-input' &&
                        hasWorkspace &&
                        onFocusExternalSdkInput ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="notification-item-focus-sdk"
                          onClick={() => {
                            skipCloseAutoFocusRef.current = true;
                            handleMarkItemRead(item.id);
                            handleClose();
                            onFocusExternalSdkInput();
                          }}
                        >
                          {t('action.focusExternalSdkInput')}
                        </Button>
                      ) : alertItem && hasWorkspace && hasProblems ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            handleMarkItemRead(item.id);
                            handleClose();
                            onOpenProblems();
                          }}
                        >
                          {t('shell.toast.openProblems')}
                        </Button>
                      ) : null}
                      {alertItem && hasWorkspace ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<ScrollText size={iconSize.inline - 1} aria-hidden="true" />}
                          onClick={() => {
                            handleMarkItemRead(item.id);
                            handleClose();
                            onOpenLog();
                          }}
                        >
                          {t('shell.toast.openLog')}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
