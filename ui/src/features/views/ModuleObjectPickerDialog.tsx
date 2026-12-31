import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useLocale } from '../../i18n';
import type { ObjectProjection } from '../../ipc/types';
import { Badge, Button, Dialog, EmptyState } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';

export function ModuleObjectPickerDialog({
  moduleId,
  candidates,
  sourceNameById,
  onSelect,
  onClose,
}: {
  moduleId: string;
  candidates: readonly ObjectProjection[];
  sourceNameById?: ReadonlyMap<string, string>;
  onSelect: (candidate: ObjectProjection) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return candidates;
    return candidates.filter((candidate) => {
      const sourceLabel = sourceNameById?.get(candidate.sourceId) ?? '';
      const hay = [candidate.shortName, candidate.path, sourceLabel].join(' ').toLocaleLowerCase();
      return hay.includes(q);
    });
  }, [candidates, query, sourceNameById]);

  return (
    <Dialog
      title={t('editor.arch.pickModuleObjectTitle', { name: moduleId })}
      size="confirm"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('action.cancel')}
        </Button>
      }
    >
      <p
        className="field-help"
        data-copy-role="standing"
        data-copy-key="editor.arch.pickModuleObjectHint"
      >
        {t('editor.arch.pickModuleObjectHint', { name: moduleId })}
      </p>
      <label className="search-field arch-picker-search">
        <Search size={iconSize.inline} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('editor.arch.pickModuleObjectSearchPlaceholder')}
          aria-label={t('editor.arch.pickModuleObjectSearchPlaceholder')}
          data-testid="module-object-picker-search"
        />
      </label>
      <div className="arch-instance-picker-list" data-testid="module-object-picker-list">
        {filtered.length > 0 ? (
          filtered.map((candidate) => {
            const sourceLabel = sourceNameById?.get(candidate.sourceId);
            return (
              <Button
                key={candidate.objectId}
                variant="ghost"
                className="arch-instance-picker-item"
                data-module-object-id={candidate.objectId}
                onClick={() => onSelect(candidate)}
              >
                <span className="arch-picker-item-head">
                  <span className="mono arch-instance-picker-name" title={candidate.shortName}>
                    {candidate.shortName}
                  </span>
                  {sourceLabel ? (
                    <Badge
                      tone="neutral"
                      className="mono arch-picker-source-badge"
                      title={sourceLabel}
                    >
                      <span className="arch-picker-source-text">{sourceLabel}</span>
                    </Badge>
                  ) : null}
                </span>
                <span className="mono arch-instance-picker-path" title={candidate.path}>
                  {candidate.path}
                </span>
              </Button>
            );
          })
        ) : (
          <EmptyState
            compact
            testId="module-object-picker-empty"
            title={t('editor.arch.pickModuleObjectEmpty')}
            action={
              query
                ? {
                    label: t('editor.problems.resetFilters'),
                    variant: 'ghost',
                    onClick: () => setQuery(''),
                  }
                : undefined
            }
          />
        )}
      </div>
    </Dialog>
  );
}
