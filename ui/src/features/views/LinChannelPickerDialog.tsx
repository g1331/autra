import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useLocale } from '../../i18n';
import { Badge, Button, Dialog, EmptyState } from '../../shared/ui';
import { iconSize } from '../../shared/ui/icons';
import type { LinChannelChoice } from './model';

export function LinChannelPickerDialog({
  moduleId,
  channels,
  onSelect,
  onClose,
}: {
  moduleId: string;
  channels: readonly LinChannelChoice[];
  onSelect: (choice: LinChannelChoice) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return channels;
    return channels.filter(({ channel, matchedPath }) => {
      const hay = [
        channel.shortName,
        channel.linChannelId !== null ? String(channel.linChannelId) : '',
        channel.linChannelId !== null ? `#${channel.linChannelId}` : '',
        matchedPath,
        channel.linIfChannelPath,
      ]
        .join(' ')
        .toLocaleLowerCase();
      return hay.includes(q);
    });
  }, [channels, query]);

  return (
    <Dialog
      title={t('editor.arch.pickLinChannelTitle', { name: moduleId })}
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
        data-copy-key="editor.arch.pickLinChannelHint"
      >
        {t('editor.arch.pickLinChannelHint', { name: moduleId })}
      </p>
      <label className="search-field arch-picker-search">
        <Search size={iconSize.inline} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('editor.arch.pickLinChannelSearchPlaceholder')}
          aria-label={t('editor.arch.pickLinChannelSearchPlaceholder')}
          data-testid="lin-channel-picker-search"
        />
      </label>
      <div className="arch-instance-picker-list" data-testid="lin-channel-picker-list">
        {filtered.length > 0 ? (
          filtered.map((choice) => {
            const { channel, matchedPath } = choice;
            return (
              <Button
                key={`${channel.linIfChannelPath}:${matchedPath}`}
                variant="ghost"
                className="arch-instance-picker-item lin-picker-item"
                data-lin-channel-path={channel.linIfChannelPath}
                onClick={() => onSelect(choice)}
              >
                <span className="arch-picker-item-head">
                  <span className="mono arch-instance-picker-name" title={channel.shortName}>
                    {channel.shortName}
                  </span>
                  {channel.linChannelId !== null ? (
                    <Badge tone="info" className="mono">
                      Ch #{channel.linChannelId}
                    </Badge>
                  ) : null}
                </span>
                <span className="mono arch-instance-picker-path" title={matchedPath}>
                  {matchedPath}
                </span>
              </Button>
            );
          })
        ) : (
          <EmptyState
            compact
            testId="lin-channel-picker-empty"
            title={t('editor.arch.pickLinChannelEmpty')}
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
