import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createElementTextMeasurer, fitMiddleEllipsis } from './middleEllipsis';

export function MiddleEllipsisText({
  text,
  className,
  remeasureKey,
  onTruncatedChange,
}: {
  text: string;
  className?: string;
  remeasureKey?: string | number;
  onTruncatedChange?: (truncated: boolean) => void;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const onTruncatedChangeRef = useRef(onTruncatedChange);
  const [state, setState] = useState<{ source: string; display: string; truncated: boolean }>({
    source: text,
    display: text,
    truncated: false,
  });

  useLayoutEffect(() => {
    onTruncatedChangeRef.current = onTruncatedChange;
  }, [onTruncatedChange]);

  const recompute = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const availableWidth = el.clientWidth;
    if (availableWidth <= 0) {
      const rect = el.getBoundingClientRect();
      if (el.scrollWidth <= 0 && rect.height <= 0) {
        setState((prev) =>
          prev.source === text && prev.display === text && !prev.truncated
            ? prev
            : { source: text, display: text, truncated: false },
        );
        onTruncatedChangeRef.current?.(false);
        return;
      }
    }
    const measure = createElementTextMeasurer(el, text);
    const next = fitMiddleEllipsis(text, availableWidth, measure);
    setState((prev) =>
      prev.source === text && prev.display === next.text && prev.truncated === next.truncated
        ? prev
        : { source: text, display: next.text, truncated: next.truncated },
    );
    onTruncatedChangeRef.current?.(next.truncated);
  }, [text]);

  useLayoutEffect(() => {
    recompute();
    const el = ref.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => recompute()) : null;
    ro?.observe(el);
    window.addEventListener('resize', recompute);
    let cancelled = false;
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    const handleFontLoaded = () => {
      if (!cancelled) recompute();
    };
    fonts?.ready?.then(handleFontLoaded).catch(() => {});
    fonts?.addEventListener?.('loadingdone', handleFontLoaded);
    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener('resize', recompute);
      fonts?.removeEventListener?.('loadingdone', handleFontLoaded);
    };
  }, [recompute, remeasureKey]);

  const active = state.source === text ? state : { source: text, display: text, truncated: false };

  return (
    <span
      ref={ref}
      className={className}
      data-full-text={text}
      data-truncated={active.truncated ? 'true' : undefined}
    >
      {active.display}
    </span>
  );
}
