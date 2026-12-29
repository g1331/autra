import { Component, Fragment } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Check, Copy, RefreshCw, RotateCcw, TriangleAlert } from 'lucide-react';
import { i18n, translate, type I18nKey } from '../i18n';
import { Badge, Button, Disclosure, iconSize } from '../shared/ui';

export interface AppErrorBoundaryProps {
  children: ReactNode;
  /** Fullscreen application root fallback vs embedded document stage fallback. */
  variant?: 'fullscreen' | 'panel';
  /** Automatically clears an active error when this key changes (e.g. tab switch). */
  resetKey?: string | number | null;
  /** Invoked before clearing the error boundary on "Return to workbench". */
  onReset?: () => void;
  /** Optional reload handler (defaults to `window.location.reload()`). */
  onReload?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  error: unknown;
  componentStack: string;
  detailsOpen: boolean;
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

function formatErrorHeadline(error: unknown, fallbackUnknown: string): string {
  if (error instanceof Error) {
    const name = error.name?.trim() || 'Error';
    const msg = error.message?.trim();
    return msg ? `${name}: ${msg}` : name;
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  if (error != null) {
    try {
      const serialized = JSON.stringify(error);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // Ignore non-serializable values.
    }
    const text = String(error).trim();
    if (text) return text;
  }
  return fallbackUnknown;
}

function formatDiagnosticsReport(state: AppErrorBoundaryState, unknownFallback: string): string {
  const headline = formatErrorHeadline(state.error, unknownFallback);
  const stack =
    state.error instanceof Error && typeof state.error.stack === 'string'
      ? state.error.stack.trim()
      : '';
  const hierarchy = state.componentStack.trim();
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
      error: null,
      componentStack: '',
      detailsOpen: false,
      copyState: 'idle',
      resetNonce: 0,
      capturedAt: '',
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      error,
      detailsOpen: false,
      copyState: 'idle',
      capturedAt: new Date().toISOString(),
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const componentStack = (errorInfo.componentStack ?? '').trim();
    this.setState({ componentStack });
    console.error('[AppErrorBoundary]', error, errorInfo);
  }

  componentDidMount(): void {
    i18n.on('languageChanged', this.handleLanguageChanged);
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.clearCopyTimer();
      this.setState({
        hasError: false,
        error: null,
        componentStack: '',
        detailsOpen: false,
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

  private handleReturnToWorkbench = (): void => {
    this.clearCopyTimer();
    try {
      this.props.onReset?.();
    } catch {
      // Never block recovery if caller reset hook throws.
    }
    this.setState((prev) => ({
      hasError: false,
      error: null,
      componentStack: '',
      detailsOpen: false,
      copyState: 'idle',
      capturedAt: '',
      resetNonce: prev.resetNonce + 1,
    }));
  };

  private handleReloadInterface = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  private handleCopyDiagnostics = (): void => {
    const unknownFallback = safeTranslate(
      'shell.errorBoundary.unknownError',
      '发生未预期界面错误',
      'An unexpected interface error occurred',
    );
    const report = formatDiagnosticsReport(this.state, unknownFallback);
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      this.setState({ copyState: 'failed' });
      return;
    }
    void clipboard
      .writeText(report)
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
        this.clearCopyTimer();
        this.setState({ copyState: 'failed' });
      });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return <Fragment key={this.state.resetNonce}>{this.props.children}</Fragment>;
    }

    const variant = this.props.variant ?? 'fullscreen';
    const badgeLabel = safeTranslate('shell.errorBoundary.badge', '界面异常', 'Display error');
    const title = safeTranslate(
      'shell.errorBoundary.title',
      '当前视图未能正常显示',
      'This view could not be displayed',
    );
    const summary = safeTranslate(
      'shell.errorBoundary.summary',
      '工作台已安全拦截此次异常，可返回工作台继续操作或重新加载界面。',
      'The workbench intercepted this error; return to the workbench or reload the interface to continue.',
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
    const returnLabel = safeTranslate(
      'shell.errorBoundary.returnToWorkbench',
      '返回工作台',
      'Return to workbench',
    );
    const reloadLabel = safeTranslate(
      'shell.errorBoundary.reloadInterface',
      '重新加载界面',
      'Reload interface',
    );
    const copyLabel =
      this.state.copyState === 'copied'
        ? safeTranslate('shell.errorBoundary.copied', '已复制诊断信息', 'Diagnostics copied')
        : safeTranslate('shell.errorBoundary.copyDiagnostics', '复制诊断信息', 'Copy diagnostics');
    const copyFailedText = safeTranslate(
      'shell.errorBoundary.copyFailed',
      '复制失败，请展开上方摘要手动复制',
      'Copy failed. Expand the summary above to copy manually.',
    );

    const errorHeadline = formatErrorHeadline(this.state.error, unknownFallback);
    const errorStack =
      this.state.error instanceof Error && typeof this.state.error.stack === 'string'
        ? this.state.error.stack.trim()
        : '';
    const componentStack = this.state.componentStack.trim();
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
              variant="primary"
              size="md"
              icon={<RotateCcw size={iconSize.inline} />}
              data-testid="error-boundary-return-btn"
              onClick={this.handleReturnToWorkbench}
            >
              {returnLabel}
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
              data-testid="error-boundary-reload-btn"
              onClick={this.handleReloadInterface}
            >
              {reloadLabel}
            </Button>
          </div>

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
