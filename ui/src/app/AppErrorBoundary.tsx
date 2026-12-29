import { Component, Fragment } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Check, Copy, RefreshCw, RotateCcw, TriangleAlert } from 'lucide-react';
import { i18n, translate, type I18nKey } from '../i18n';
import { Badge, Banner, Button, Disclosure, iconSize } from '../shared/ui';

export interface AppErrorBoundaryProps {
  children: ReactNode;
  /** Fullscreen application root fallback vs embedded document stage fallback. */
  variant?: 'fullscreen' | 'panel';
  /** Automatically clears an active error when this key changes (e.g. tab switch). */
  resetKey?: string | number | null;
  /**
   * Whether the active workspace has unsaved edits or unapplied drafts.
   * When `true` or `undefined` (unknown, e.g. at the application root), clicking Reload
   * asks for inline confirmation before invoking reload.
   */
  hasUnsavedChanges?: boolean;
  /** Invoked before clearing the error boundary on primary recovery (e.g. back to architecture). */
  onReset?: () => void;
  /** Optional reload handler (defaults to `window.location.reload()`). */
  onReload?: () => void;
}

export interface SafeErrorSnapshot {
  /** Pre-formatted headline string, or `null` when unavailable so render falls back to unknown copy. */
  summary: string | null;
  /** Pre-formatted stack trace string (empty when unavailable). */
  stack: string;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorSummary: string | null;
  errorStack: string;
  componentStack: string;
  detailsOpen: boolean;
  reloadConfirmOpen: boolean;
  copyState: 'idle' | 'copied' | 'failed';
  resetNonce: number;
  capturedAt: string;
}

function isZhLanguage(): boolean {
  try {
    return typeof i18n.language === 'string' && i18n.language.toLowerCase().startsWith('zh');
  } catch {
    return false;
  }
}

/**
 * Safe localization lookup for the error boundary itself: reads the active catalog when
 * available and falls back to static bilingual text so rendering the recovery panel can
 * never trigger a secondary localization exception.
 */
function safeTranslate(key: I18nKey, fallbackZh: string, fallbackEn: string): string {
  try {
    const lookupKey: string = key;
    const lng = i18n.language;
    if (typeof lng === 'string' && i18n.exists(lookupKey, { lng })) {
      return translate(lookupKey);
    }
  } catch {
    // Ignore localization failures while rendering the error boundary.
  }
  return isZhLanguage() ? fallbackZh : fallbackEn;
}

function safeIsError(value: unknown): boolean {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

function safeReadScalarProp(obj: unknown, key: string): string {
  try {
    if (obj === null || (typeof obj !== 'object' && typeof obj !== 'function')) return '';
    const value = (obj as Record<string, unknown>)[key];
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
      return String(value);
    }
  } catch {
    // Hostile getter or Proxy trap — ignore safely.
  }
  return '';
}

function safeReadStringProp(obj: unknown, key: string): string {
  try {
    if (obj === null || (typeof obj !== 'object' && typeof obj !== 'function')) return '';
    const value = (obj as Record<string, unknown>)[key];
    if (typeof value === 'string') return value.trim();
  } catch {
    // Hostile getter or Proxy trap — ignore safely.
  }
  return '';
}

/**
 * Safely extracts an immutable `{ summary, stack }` snapshot from any thrown value —
 * including `Object.create(null)`, non-string `Error.message`, throwing getters, Symbols,
 * and circular structures — so rendering and diagnostics copy can never throw a second time.
 */
export function extractSafeErrorSnapshot(error: unknown): SafeErrorSnapshot {
  try {
    if (typeof error === 'string') {
      const trimmed = error.trim();
      return { summary: trimmed || null, stack: '' };
    }
    if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
      return { summary: String(error), stack: '' };
    }
    if (typeof error === 'symbol') {
      try {
        return { summary: String(error), stack: '' };
      } catch {
        return { summary: null, stack: '' };
      }
    }
    if (error === null || error === undefined) {
      return { summary: null, stack: '' };
    }

    const stack = safeReadStringProp(error, 'stack');
    const name = safeReadScalarProp(error, 'name');
    const msg = safeReadScalarProp(error, 'message');
    if (safeIsError(error) || name || msg) {
      const effectiveName = name || 'Error';
      const summary = msg ? `${effectiveName}: ${msg}` : effectiveName;
      return { summary, stack };
    }

    try {
      const serialized = JSON.stringify(error);
      if (serialized && serialized !== '{}' && serialized !== '[]') {
        return { summary: serialized, stack };
      }
    } catch {
      // Ignore circular or throwing JSON serialization.
    }

    try {
      const text = String(error).trim();
      if (text && text !== '[object Object]') {
        return { summary: text, stack };
      }
    } catch {
      // Ignore objects without a usable toPrimitive / toString (e.g. Object.create(null)).
    }

    return { summary: null, stack };
  } catch {
    return { summary: null, stack: '' };
  }
}

function formatDiagnosticsReport(state: AppErrorBoundaryState, unknownFallback: string): string {
  const headline = state.errorSummary ?? unknownFallback;
  const stack = state.errorStack;
  const hierarchy = state.componentStack;
  const language = (() => {
    try {
      return i18n.language || 'unknown';
    } catch {
      return 'unknown';
    }
  })();

  const sections: string[] = [
    'Autra Interface Error Diagnostics',
    `Time: ${state.capturedAt || new Date().toISOString()}`,
    `Language: ${language}`,
    `Error: ${headline}`,
  ];
  if (stack) {
    sections.push('', 'Stack:', stack);
  }
  if (hierarchy) {
    sections.push('', 'Hierarchy:', hierarchy);
  }
  return sections.join('\n');
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  private copyResetTimer: number | null = null;

  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorSummary: null,
      errorStack: '',
      componentStack: '',
      detailsOpen: false,
      reloadConfirmOpen: false,
      copyState: 'idle',
      resetNonce: 0,
      capturedAt: '',
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<AppErrorBoundaryState> {
    const snapshot = extractSafeErrorSnapshot(error);
    let capturedAt = '';
    try {
      capturedAt = new Date().toISOString();
    } catch {
      capturedAt = '';
    }
    return {
      hasError: true,
      errorSummary: snapshot.summary,
      errorStack: snapshot.stack,
      componentStack: '',
      detailsOpen: false,
      reloadConfirmOpen: false,
      copyState: 'idle',
      capturedAt,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    let componentStack = '';
    try {
      if (typeof errorInfo?.componentStack === 'string') {
        componentStack = errorInfo.componentStack.trim();
      }
    } catch {
      componentStack = '';
    }
    if (componentStack) {
      this.setState({ componentStack });
    }
    try {
      console.error('[AppErrorBoundary]', error, errorInfo);
    } catch {
      // Never let console formatting crash error handling.
    }
  }

  componentDidMount(): void {
    i18n.on('languageChanged', this.handleLanguageChanged);
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.clearCopyTimer();
      this.setState({
        hasError: false,
        errorSummary: null,
        errorStack: '',
        componentStack: '',
        detailsOpen: false,
        reloadConfirmOpen: false,
        copyState: 'idle',
        capturedAt: '',
      });
    }
  }

  componentWillUnmount(): void {
    i18n.off('languageChanged', this.handleLanguageChanged);
    this.clearCopyTimer();
  }

  private clearCopyTimer(): void {
    if (this.copyResetTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
  }

  private handleLanguageChanged = (): void => {
    if (this.state.hasError) {
      this.forceUpdate();
    }
  };

  private handlePrimaryRecovery = (): void => {
    this.clearCopyTimer();
    try {
      this.props.onReset?.();
    } catch {
      // Never block recovery if caller reset hook throws.
    }
    this.setState((prev) => ({
      hasError: false,
      errorSummary: null,
      errorStack: '',
      componentStack: '',
      detailsOpen: false,
      reloadConfirmOpen: false,
      copyState: 'idle',
      capturedAt: '',
      resetNonce: prev.resetNonce + 1,
    }));
  };

  private executeReload = (): void => {
    this.clearCopyTimer();
    this.setState({ reloadConfirmOpen: false });
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  private handleReloadClick = (): void => {
    // Only skip confirmation when caller explicitly guarantees zero unsaved changes.
    if (this.props.hasUnsavedChanges === false) {
      this.executeReload();
      return;
    }
    this.setState({ reloadConfirmOpen: true });
  };

  private handleCancelReload = (): void => {
    this.setState({ reloadConfirmOpen: false });
  };

  private markCopyFailed = (): void => {
    this.clearCopyTimer();
    this.setState({ copyState: 'failed', detailsOpen: true });
  };

  private handleCopyDiagnostics = (): void => {
    const unknownFallback = safeTranslate(
      'shell.errorBoundary.unknownError',
      '发生未预期界面错误',
      'An unexpected interface error occurred',
    );
    const report = formatDiagnosticsReport(this.state, unknownFallback);
    try {
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        this.markCopyFailed();
        return;
      }
      const writeResult = clipboard.writeText(report);
      void Promise.resolve(writeResult)
        .then(() => {
          this.clearCopyTimer();
          this.setState({ copyState: 'copied' });
          if (typeof window !== 'undefined') {
            this.copyResetTimer = window.setTimeout(() => {
              this.copyResetTimer = null;
              this.setState({ copyState: 'idle' });
            }, 2000);
          }
        })
        .catch(() => {
          this.markCopyFailed();
        });
    } catch {
      this.markCopyFailed();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return <Fragment key={this.state.resetNonce}>{this.props.children}</Fragment>;
    }

    const variant = this.props.variant ?? 'fullscreen';
    const hasReturnTarget = Boolean(this.props.onReset);
    const badgeLabel = safeTranslate('shell.errorBoundary.badge', '界面异常', 'Display error');
    const title = safeTranslate(
      'shell.errorBoundary.title',
      '当前视图未能正常显示',
      'This view could not be displayed',
    );
    const summary = hasReturnTarget
      ? safeTranslate(
          'shell.errorBoundary.panelSummary',
          '当前视图渲染中断。可返回架构全景、复制诊断信息或重新加载界面。',
          'This view failed to render. Return to architecture, copy diagnostics, or reload the interface.',
        )
      : safeTranslate(
          'shell.errorBoundary.summary',
          '当前视图渲染中断。可重试当前界面、复制诊断信息或重新加载。',
          'This view failed to render. You can retry, copy diagnostics, or reload the interface.',
        );
    const detailsTitle = safeTranslate(
      'shell.errorBoundary.detailsTitle',
      '技术报错摘要',
      'Technical error summary',
    );
    const errorMessageLabel = safeTranslate(
      'shell.errorBoundary.errorMessageLabel',
      '错误消息',
      'Error message',
    );
    const stackLabel = safeTranslate('shell.errorBoundary.stackLabel', '调用栈', 'Stack trace');
    const componentStackLabel = safeTranslate(
      'shell.errorBoundary.componentStackLabel',
      '界面层级',
      'View hierarchy',
    );
    const unknownFallback = safeTranslate(
      'shell.errorBoundary.unknownError',
      '发生未预期界面错误',
      'An unexpected interface error occurred',
    );
    const primaryLabel = hasReturnTarget
      ? safeTranslate(
          'shell.errorBoundary.backToArchitecture',
          '返回架构全景',
          'Back to architecture',
        )
      : safeTranslate('shell.errorBoundary.retry', '重试', 'Retry');
    const reloadLabel = safeTranslate(
      'shell.errorBoundary.reloadInterface',
      '重新加载界面',
      'Reload interface',
    );
    const reloadWarning = safeTranslate(
      'shell.errorBoundary.reloadWarning',
      '重新加载可能丢失未保存的更改。',
      'Reloading may discard unsaved changes.',
    );
    const cancelLabel = safeTranslate('action.cancel', '取消', 'Cancel');
    const confirmReloadLabel = safeTranslate(
      'shell.errorBoundary.confirmReload',
      '确认重新加载',
      'Confirm reload',
    );
    const copyLabel =
      this.state.copyState === 'copied'
        ? safeTranslate('shell.errorBoundary.copied', '已复制诊断信息', 'Diagnostics copied')
        : safeTranslate('shell.errorBoundary.copyDiagnostics', '复制诊断信息', 'Copy diagnostics');
    const copyFailedText = safeTranslate(
      'shell.errorBoundary.copyFailed',
      '复制失败，请手动复制诊断信息。',
      'Copy failed. Please copy the diagnostic details manually.',
    );

    const errorHeadline = this.state.errorSummary ?? unknownFallback;
    const errorStack = this.state.errorStack;
    const componentStack = this.state.componentStack;
    const HeadingTag = variant === 'panel' ? 'h2' : 'h1';

    return (
      <div
        className={`app-error-boundary is-${variant}`}
        role="alert"
        aria-live="assertive"
        data-testid="app-error-boundary"
        data-variant={variant}
      >
        <section className="app-error-card" data-testid="app-error-card">
          <div className="app-error-head">
            <Badge
              tone="error"
              icon={<TriangleAlert size={12} aria-hidden="true" />}
              data-testid="app-error-badge"
            >
              {badgeLabel}
            </Badge>
            <HeadingTag className="app-error-title">{title}</HeadingTag>
            <p className="app-error-summary" data-copy-role="diagnostic">
              {summary}
            </p>
          </div>

          <div className="app-error-actions">
            <Button
              variant={this.state.reloadConfirmOpen ? 'secondary' : 'primary'}
              size="md"
              icon={<RotateCcw size={iconSize.inline} />}
              data-testid="error-boundary-return-btn"
              onClick={this.handlePrimaryRecovery}
            >
              {primaryLabel}
            </Button>
            <Button
              variant="secondary"
              size="md"
              icon={
                this.state.copyState === 'copied' ? (
                  <Check size={iconSize.inline} />
                ) : (
                  <Copy size={iconSize.inline} />
                )
              }
              data-testid="error-boundary-copy-btn"
              onClick={this.handleCopyDiagnostics}
            >
              {copyLabel}
            </Button>
            <Button
              variant="secondary"
              size="md"
              icon={<RefreshCw size={iconSize.inline} />}
              aria-expanded={this.state.reloadConfirmOpen || undefined}
              data-testid="error-boundary-reload-btn"
              onClick={this.handleReloadClick}
            >
              {reloadLabel}
            </Button>
          </div>

          {this.state.reloadConfirmOpen ? (
            <Banner
              tone="warning"
              className="app-error-reload-confirm"
              data-testid="error-boundary-reload-confirm"
            >
              <span className="app-error-reload-warning" data-copy-role="risk-confirmation">
                {reloadWarning}
              </span>
              <div className="app-error-reload-confirm-actions">
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="error-boundary-reload-cancel-btn"
                  onClick={this.handleCancelReload}
                >
                  {cancelLabel}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  data-testid="error-boundary-reload-confirm-btn"
                  onClick={this.executeReload}
                >
                  {confirmReloadLabel}
                </Button>
              </div>
            </Banner>
          ) : null}

          <p
            role="status"
            data-testid="error-boundary-copy-status"
            className={
              this.state.copyState === 'failed'
                ? 'app-error-copy-status is-error'
                : 'visually-hidden'
            }
          >
            {this.state.copyState === 'copied'
              ? copyLabel
              : this.state.copyState === 'failed'
                ? copyFailedText
                : ''}
          </p>

          <div className="app-error-details">
            <Disclosure
              label={detailsTitle}
              open={this.state.detailsOpen}
              onOpenChange={(open) => this.setState({ detailsOpen: open })}
              testId="error-boundary-details"
              className="app-error-disclosure"
            >
              <div className="app-error-detail-stack">
                <div className="app-error-detail-block">
                  <span className="app-error-detail-label">{errorMessageLabel}</span>
                  <pre className="app-error-code mono" data-testid="error-boundary-message">
                    {errorHeadline}
                  </pre>
                </div>
                {errorStack ? (
                  <div className="app-error-detail-block">
                    <span className="app-error-detail-label">{stackLabel}</span>
                    <pre
                      className="app-error-code app-error-stack mono"
                      data-testid="error-boundary-stack"
                    >
                      {errorStack}
                    </pre>
                  </div>
                ) : null}
                {componentStack ? (
                  <div className="app-error-detail-block">
                    <span className="app-error-detail-label">{componentStackLabel}</span>
                    <pre
                      className="app-error-code app-error-stack mono"
                      data-testid="error-boundary-component-stack"
                    >
                      {componentStack}
                    </pre>
                  </div>
                ) : null}
              </div>
            </Disclosure>
          </div>
        </section>
      </div>
    );
  }
}
