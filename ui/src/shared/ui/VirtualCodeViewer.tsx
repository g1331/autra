import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Info, Search, X } from 'lucide-react';
import { message, useLocale } from '../../i18n';
import type { Text } from '../../i18n';
import { Button } from './Button';
import { CollapsiblePanel } from './Collapsible';
import { CopyText } from './CopyText';
import { Tooltip } from './Tooltip';
import { iconSize } from './icons';
import { detectCodeLanguage, tokenizeCodeLine, type CodeLanguage } from './codeHighlight';

/** Fixed single-line row height in pixels for O(1) virtual scroll geometry. */
export const CODE_LINE_HEIGHT = 20;
export const CODE_OVERSCAN = 15;
export const DEFAULT_VIEWPORT_HEIGHT = 480;

/** Files larger than 5 MiB default to a safe line-aligned preview slice to protect the main thread. */
export const LARGE_FILE_CHAR_LIMIT = 5 * 1024 * 1024;
export const LARGE_FILE_PREVIEW_CHARS = 512 * 1024;
export const MAX_SEARCH_MATCHES = 20_000;

type SearchMatch = {
  lineIndex: number;
  start: number;
  end: number;
};

type LineMatchSpan = {
  start: number;
  end: number;
  matchIndex: number;
};

function formatByteSize(charCount: number): string {
  const mb = charCount / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function sliceOnLineBoundary(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const lastNewline = text.lastIndexOf('\n', limit);
  if (lastNewline > 0) return text.slice(0, lastNewline);
  return text.slice(0, limit);
}

function splitSourceLines(text: string): string[] {
  if (!text) return [''];
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function renderLineWithHighlights(
  line: string,
  language: CodeLanguage,
  matches: readonly LineMatchSpan[] | undefined,
  activeMatchIndex: number,
  disableSyntax: boolean,
): ReactNode {
  const tokens = disableSyntax
    ? [{ kind: 'plain' as const, text: line }]
    : tokenizeCodeLine(line, language);

  if (!matches || matches.length === 0) {
    if (tokens.length === 1 && tokens[0].kind === 'plain') {
      return tokens[0].text || '\u00a0';
    }
    return tokens.map((token, idx) =>
      token.kind === 'plain' ? (
        <span key={idx}>{token.text}</span>
      ) : (
        <span key={idx} className={`vcv-tok-${token.kind}`}>
          {token.text}
        </span>
      ),
    );
  }

  // Merge syntax token spans with search match highlight spans cleanly in O(tokens + matches).
  const nodes: ReactNode[] = [];
  let tokenOffset = 0;
  let mIdx = 0;
  let keyCounter = 0;

  for (const token of tokens) {
    const tokenStart = tokenOffset;
    const tokenEnd = tokenStart + token.text.length;
    let cursor = tokenStart;
    const tokenClass = token.kind === 'plain' ? undefined : `vcv-tok-${token.kind}`;

    while (mIdx < matches.length && matches[mIdx].end <= tokenStart) {
      mIdx++;
    }

    let scan = mIdx;
    while (scan < matches.length && matches[scan].start < tokenEnd) {
      const m = matches[scan];
      const segStart = Math.max(cursor, m.start);
      const segEnd = Math.min(tokenEnd, m.end);

      if (segStart > cursor) {
        const plainPart = line.slice(cursor, segStart);
        nodes.push(
          tokenClass ? (
            <span key={keyCounter++} className={tokenClass}>
              {plainPart}
            </span>
          ) : (
            <span key={keyCounter++}>{plainPart}</span>
          ),
        );
      }

      if (segEnd > segStart) {
        const matchPart = line.slice(segStart, segEnd);
        const isActive = m.matchIndex === activeMatchIndex;
        nodes.push(
          <mark
            key={keyCounter++}
            className={isActive ? 'vcv-match is-active' : 'vcv-match'}
            data-match-index={m.matchIndex}
          >
            {matchPart}
          </mark>,
        );
        cursor = segEnd;
      }

      if (m.end <= tokenEnd) {
        scan++;
      } else {
        break;
      }
    }

    if (cursor < tokenEnd) {
      const tailPart = line.slice(cursor, tokenEnd);
      nodes.push(
        tokenClass ? (
          <span key={keyCounter++} className={tokenClass}>
            {tailPart}
          </span>
        ) : (
          <span key={keyCounter++}>{tailPart}</span>
        ),
      );
    }

    tokenOffset = tokenEnd;
  }

  return nodes.length > 0 ? nodes : '\u00a0';
}

export type VirtualCodeViewerProps = {
  text: string;
  label: Text;
  title?: ReactNode;
  titleText?: string;
  filePath?: string;
  language?: CodeLanguage;
  className?: string;
  copyLabel?: Text;
  headerExtra?: ReactNode;
  onOpenExternal?: () => void;
  /** Override threshold for testing large-file graceful degradation. */
  largeFileThreshold?: number;
  largeFilePreviewChars?: number;
};

export function VirtualCodeViewer({
  text,
  label,
  title,
  titleText,
  filePath,
  language: explicitLanguage,
  className,
  copyLabel = message('editor.codeViewer.copyFull'),
  headerExtra,
  onOpenExternal,
  largeFileThreshold = LARGE_FILE_CHAR_LIMIT,
  largeFilePreviewChars = LARGE_FILE_PREVIEW_CHARS,
}: VirtualCodeViewerProps) {
  const { t, text: renderText } = useLocale();
  const viewportRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [loadAllLarge, setLoadAllLarge] = useState(false);

  const isLargeFile = text.length > largeFileThreshold;
  const isSlicedPreview = isLargeFile && !loadAllLarge;

  const { lines, totalEstimatedLines } = useMemo(() => {
    if (!isSlicedPreview) {
      const allLines = splitSourceLines(text);
      return { lines: allLines, totalEstimatedLines: allLines.length };
    }
    const previewSlice = sliceOnLineBoundary(text, largeFilePreviewChars);
    const previewLines = splitSourceLines(previewSlice);
    let totalNewlines = 0;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) totalNewlines++;
    }
    return {
      lines: previewLines,
      totalEstimatedLines: Math.max(previewLines.length, totalNewlines + 1),
    };
  }, [text, isSlicedPreview, largeFilePreviewChars]);

  const resolvedTitleText = titleText ?? (typeof title === 'string' ? title : undefined);
  const detectedLanguage = useMemo(
    () => explicitLanguage ?? detectCodeLanguage(filePath ?? resolvedTitleText, text.slice(0, 512)),
    [explicitLanguage, filePath, resolvedTitleText, text],
  );

  // Measure viewport height via ResizeObserver (with jsdom-safe fallback).
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const measure = () => {
      if (node.clientHeight > 0) {
        setViewportHeight(node.clientHeight);
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Compute in-page search matches across all currently loaded lines.
  const searchResult = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    if (!normalizedQuery) {
      return {
        matches: [] as SearchMatch[],
        byLine: new Map<number, LineMatchSpan[]>(),
        truncated: false,
      };
    }
    const matches: SearchMatch[] = [];
    const byLine = new Map<number, LineMatchSpan[]>();
    const qLen = normalizedQuery.length;
    let truncated = false;

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const lower = lines[lineIndex].toLowerCase();
      let from = 0;
      while (from <= lower.length - qLen) {
        const idx = lower.indexOf(normalizedQuery, from);
        if (idx === -1) break;
        if (matches.length >= MAX_SEARCH_MATCHES) {
          truncated = true;
          break;
        }
        const matchIndex = matches.length;
        matches.push({ lineIndex, start: idx, end: idx + qLen });
        const spans = byLine.get(lineIndex);
        if (spans) {
          spans.push({ start: idx, end: idx + qLen, matchIndex });
        } else {
          byLine.set(lineIndex, [{ start: idx, end: idx + qLen, matchIndex }]);
        }
        from = idx + qLen;
      }
      if (truncated) break;
    }

    return { matches, byLine, truncated };
  }, [lines, searchQuery]);

  const safeActiveMatch =
    searchResult.matches.length === 0
      ? 0
      : Math.min(activeMatchIndex, searchResult.matches.length - 1);

  const scrollToLine = useCallback(
    (lineIndex: number) => {
      const targetTop = Math.max(
        0,
        lineIndex * CODE_LINE_HEIGHT - Math.floor(viewportHeight / 2) + CODE_LINE_HEIGHT / 2,
      );
      if (viewportRef.current) {
        viewportRef.current.scrollTop = targetTop;
      }
      setScrollTop(targetTop);
    },
    [viewportHeight],
  );

  const jumpToMatch = useCallback(
    (nextIndex: number) => {
      const total = searchResult.matches.length;
      if (total === 0) return;
      const wrapped = ((nextIndex % total) + total) % total;
      setActiveMatchIndex(wrapped);
      scrollToLine(searchResult.matches[wrapped].lineIndex);
    },
    [searchResult.matches, scrollToLine],
  );

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    viewportRef.current?.focus();
  }, []);

  const handleRootKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        openSearch();
      }
    },
    [openSearch],
  );

  const handleSearchInputKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) {
          jumpToMatch(safeActiveMatch - 1);
        } else {
          jumpToMatch(safeActiveMatch + 1);
        }
      }
    },
    [closeSearch, jumpToMatch, safeActiveMatch],
  );

  // Virtual window slice calculations
  const totalLines = lines.length;
  const totalHeight = totalLines * CODE_LINE_HEIGHT;
  const visibleCount = Math.ceil(viewportHeight / CODE_LINE_HEIGHT);
  const startIndex = Math.max(0, Math.floor(scrollTop / CODE_LINE_HEIGHT) - CODE_OVERSCAN);
  const endIndex = Math.min(totalLines, startIndex + visibleCount + CODE_OVERSCAN * 2);
  const gutterDigits = Math.max(3, String(totalLines).length);

  const hasQuery = searchQuery.trim().length > 0;
  const matchCount = searchResult.matches.length;
  const activeMatchLine =
    hasQuery && matchCount > 0 ? searchResult.matches[safeActiveMatch]?.lineIndex : -1;
  const prevMatchLabel = `${t('editor.codeViewer.prevMatch')} (Shift+Enter)`;
  const nextMatchLabel = `${t('editor.codeViewer.nextMatch')} (Enter)`;
  const prevMatchButton = (
    <Button
      variant="ghost"
      size="sm"
      className="vcv-icon-btn"
      aria-label={t('editor.codeViewer.prevMatch')}
      disabled={matchCount === 0}
      disabledReason={matchCount === 0 ? prevMatchLabel : undefined}
      data-testid="vcv-search-prev"
      icon={<ChevronUp size={iconSize.inline} aria-hidden="true" />}
      onClick={() => jumpToMatch(safeActiveMatch - 1)}
    />
  );
  const nextMatchButton = (
    <Button
      variant="ghost"
      size="sm"
      className="vcv-icon-btn"
      aria-label={t('editor.codeViewer.nextMatch')}
      disabled={matchCount === 0}
      disabledReason={matchCount === 0 ? nextMatchLabel : undefined}
      data-testid="vcv-search-next"
      icon={<ChevronDown size={iconSize.inline} aria-hidden="true" />}
      onClick={() => jumpToMatch(safeActiveMatch + 1)}
    />
  );

  return (
    <section
      className={['vcv-root', 'text-snapshot', className].filter(Boolean).join(' ')}
      data-testid="virtual-code-viewer"
      data-language={detectedLanguage}
      onKeyDown={handleRootKeyDown}
    >
      <div className="vcv-header snapshot-header">
        <div className="vcv-header-main">
          {title ? (
            <span className="vcv-title snapshot-title mono" title={resolvedTitleText}>
              {title}
            </span>
          ) : null}
          <span className="vcv-meta mono">
            {t('editor.codeViewer.lineCount', { count: totalLines })}
          </span>
        </div>
        <div className="vcv-actions snapshot-actions">
          {headerExtra}
          <Tooltip label={`${t('editor.codeViewer.searchToggle')} (Ctrl+F)`}>
            <Button
              variant="ghost"
              size="sm"
              className="vcv-search-toggle"
              aria-pressed={searchOpen}
              aria-label={t('editor.codeViewer.searchToggle')}
              data-testid="vcv-search-toggle"
              icon={<Search size={iconSize.inline} aria-hidden="true" />}
              onClick={() => (searchOpen ? closeSearch() : openSearch())}
            >
              {t('editor.codeViewer.searchToggle')}
            </Button>
          </Tooltip>
          {onOpenExternal ? (
            <Tooltip label={t('action.openInFileManager')}>
              <Button
                variant="ghost"
                size="sm"
                className="vcv-icon-btn"
                aria-label={t('action.openInFileManager')}
                icon={<ExternalLink size={iconSize.inline} aria-hidden="true" />}
                onClick={onOpenExternal}
              />
            </Tooltip>
          ) : null}
          <CopyText text={text} label={copyLabel} />
        </div>
      </div>

      <CollapsiblePanel open={searchOpen} className="vcv-search-panel">
        <div className="vcv-search-bar" data-testid="vcv-search-bar">
          <Search size={iconSize.inline} className="vcv-search-icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="text"
            className="vcv-search-input"
            value={searchQuery}
            placeholder={t('editor.codeViewer.searchPlaceholder')}
            aria-label={t('editor.codeViewer.searchPlaceholder')}
            data-testid="vcv-search-input"
            onChange={(event) => {
              const nextVal = event.target.value;
              setSearchQuery(nextVal);
              setActiveMatchIndex(0);
              const q = nextVal.trim().toLowerCase();
              if (q) {
                const firstLine = lines.findIndex((line) => line.toLowerCase().includes(q));
                if (firstLine >= 0) {
                  scrollToLine(firstLine);
                }
              }
            }}
            onKeyDown={handleSearchInputKeyDown}
          />
          <span
            className={['vcv-search-count', 'mono', hasQuery && matchCount === 0 ? 'is-empty' : '']
              .filter(Boolean)
              .join(' ')}
            role="status"
            data-testid="vcv-search-count"
          >
            {!hasQuery
              ? ''
              : matchCount === 0
                ? t('editor.codeViewer.noMatches')
                : searchResult.truncated
                  ? t('editor.codeViewer.matchPositionTruncated', {
                      current: safeActiveMatch + 1,
                      total: matchCount,
                    })
                  : t('editor.codeViewer.matchPosition', {
                      current: safeActiveMatch + 1,
                      total: matchCount,
                    })}
          </span>
          <div className="vcv-search-nav">
            {matchCount === 0 ? (
              prevMatchButton
            ) : (
              <Tooltip label={prevMatchLabel}>{prevMatchButton}</Tooltip>
            )}
            {matchCount === 0 ? (
              nextMatchButton
            ) : (
              <Tooltip label={nextMatchLabel}>{nextMatchButton}</Tooltip>
            )}
            <Tooltip label={`${t('editor.codeViewer.closeSearch')} (Esc)`}>
              <Button
                variant="ghost"
                size="sm"
                className="vcv-icon-btn"
                aria-label={t('editor.codeViewer.closeSearch')}
                data-testid="vcv-search-close"
                icon={<X size={iconSize.inline} aria-hidden="true" />}
                onClick={closeSearch}
              />
            </Tooltip>
          </div>
        </div>
      </CollapsiblePanel>

      {isSlicedPreview ? (
        <div className="vcv-large-banner" role="status" data-testid="vcv-large-file-banner">
          <Info size={iconSize.inline} aria-hidden="true" />
          <span className="vcv-large-banner-text">
            {t('editor.codeViewer.largeFileNotice', {
              size: formatByteSize(text.length),
              lines: lines.length,
            })}
          </span>
          <div className="vcv-large-banner-actions">
            {onOpenExternal ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<ExternalLink size={iconSize.inline} aria-hidden="true" />}
                onClick={onOpenExternal}
              >
                {t('action.openInFileManager')}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              data-testid="vcv-load-all"
              onClick={() => setLoadAllLarge(true)}
            >
              {t('editor.codeViewer.loadAllLines', { total: totalEstimatedLines })}
            </Button>
          </div>
        </div>
      ) : null}

      <div
        ref={viewportRef}
        className="vcv-viewport"
        role="region"
        aria-label={renderText(label)}
        tabIndex={0}
        data-testid="vcv-viewport"
        data-allow-hscroll="true"
        style={{ '--vcv-gutter-ch': `${gutterDigits}ch` } as React.CSSProperties}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
      >
        <div
          className="vcv-spacer"
          style={{ '--vcv-spacer-height': `${totalHeight}px` } as React.CSSProperties}
        >
          <div
            className="vcv-window"
            style={
              {
                '--vcv-window-offset-y': `${startIndex * CODE_LINE_HEIGHT}px`,
              } as React.CSSProperties
            }
          >
            {lines.slice(startIndex, endIndex).map((line, offset) => {
              const lineIndex = startIndex + offset;
              const lineMatches = searchResult.byLine.get(lineIndex);
              const isActiveRow = lineIndex === activeMatchLine;
              return (
                <div
                  key={lineIndex}
                  className={isActiveRow ? 'vcv-row is-active-match' : 'vcv-row'}
                  data-line={lineIndex + 1}
                >
                  <span className="vcv-ln mono" data-ln={lineIndex + 1} aria-hidden="true" />
                  <span className="vcv-code mono">
                    {renderLineWithHighlights(
                      line,
                      detectedLanguage,
                      lineMatches,
                      safeActiveMatch,
                      isLargeFile,
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
