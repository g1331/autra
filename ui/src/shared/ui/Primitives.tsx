import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { CopyText } from './Dialog';
import { iconSize } from './icons';
import type { Text } from '../../i18n';

export function KeyValueList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={['kv-list', className].filter(Boolean).join(' ')}>{children}</dl>;
}

export function KeyValueRow({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={['kv-row', className].filter(Boolean).join(' ')}>
      <dt className="kv-key">
        <span>{label}</span>
        {hint ? <span className="kv-sub">{hint}</span> : null}
      </dt>
      <dd className="kv-val">{children}</dd>
    </div>
  );
}

export function CopyInline({
  value,
  display,
  label,
  title,
}: {
  value: string;
  display?: string;
  label?: Text;
  title?: string;
}) {
  const shown = display ?? (value.length > 24 ? `${value.slice(0, 10)}…${value.slice(-8)}` : value);
  return (
    <span className="copy-inline mono" title={title ?? value}>
      <span className="copy-inline-text">{shown}</span>
      <CopyText text={value} label={label} />
    </span>
  );
}

export function Disclosure({
  label,
  meta,
  defaultOpen = false,
  children,
}: {
  label: ReactNode;
  meta?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  return (
    <div className="disclosure">
      <button
        type="button"
        className="disclosure-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="disclosure-label">
          {open ? (
            <ChevronDown size={iconSize.inline} aria-hidden="true" />
          ) : (
            <ChevronRight size={iconSize.inline} aria-hidden="true" />
          )}
          <span>{label}</span>
        </span>
        {meta ? <span className="disclosure-meta">{meta}</span> : null}
      </button>
      <div id={panelId} className="disclosure-panel" hidden={!open}>
        {children}
      </div>
    </div>
  );
}

export function FileQueue({
  files,
  formatPath,
  removeLabel,
  onRemove,
  emptyText,
}: {
  files: readonly string[];
  formatPath: (path: string) => string;
  removeLabel: (path: string) => string;
  onRemove: (index: number) => void;
  emptyText?: string;
}) {
  if (!files.length) return emptyText ? <p className="file-queue-empty">{emptyText}</p> : null;
  return (
    <ul className="file-queue">
      {files.map((path, index) => {
        const shown = formatPath(path);
        const parts = shown.split(/[\\/]/);
        const name = parts.at(-1) || shown;
        return (
          <li key={`${path}-${index}`} className="file-queue-row">
            <span className="file-queue-name mono" title={shown}>
              {name}
            </span>
            <span className="file-queue-path mono" title={shown}>
              {shown}
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label={removeLabel(name)}
              onClick={() => onRemove(index)}
            >
              <X size={iconSize.inline} aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
