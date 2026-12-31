import { useMemo, useRef, useState } from 'react';
import { Command as Palette } from 'cmdk';
import {
  Activity,
  AlertTriangle,
  Box,
  CalendarClock,
  Cpu,
  Database,
  FileCode2,
  HardDrive,
  Layers,
  Network,
  Search,
  Shield,
  Wrench,
} from 'lucide-react';
import { Dialog, VisuallyHidden } from 'radix-ui';
import { useLocale } from '../i18n';
import type { Command } from './commands';
import { filterCommands, filterQuickOpenItems } from './quickOpen';
import type { QuickOpenItem } from './quickOpen';
import { useAnimatedDismiss, useFocusReturn } from '../shared/ui/Dialog';
import { Button } from '../shared/ui/Button';
import { iconSize } from '../shared/ui/icons';

export type PaletteMode = 'commands' | 'quick-open';

/**
 * Unified Ctrl+K (commands) & Ctrl+P (Quick Open: ECUC objects, CAN frames/signals, source files,
 * and `>` command filter). cmdk owns ↑↓/Enter/aria-activedescendant and skipping disabled rows.
 */
export function CommandPalette({
  mode = 'commands',
  onModeChange,
  commands,
  quickOpenItems,
  onRun,
  onSelectItem,
  onClose,
}: {
  mode?: PaletteMode;
  onModeChange?: (mode: PaletteMode) => void;
  commands: Command[];
  quickOpenItems?: readonly QuickOpenItem[];
  onRun: (id: string) => void;
  onSelectItem?: (item: QuickOpenItem) => void;
  onClose: () => void;
}) {
  const { t, text } = useLocale();
  const returnFocus = useFocusReturn();
  const contentRef = useRef<HTMLDivElement>(null);
  const { closing, requestClose } = useAnimatedDismiss(onClose, contentRef);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');

  const commandPrefix = query.trimStart().startsWith('>');
  const effectiveMode: PaletteMode =
    mode === 'commands' || commandPrefix ? 'commands' : 'quick-open';
  const strippedQuery = commandPrefix ? query.trimStart().slice(1).trim() : query.trim();

  const matchedCommands = useMemo(
    () => filterCommands(commands, strippedQuery, text),
    [commands, strippedQuery, text],
  );
  const groupedItems = useMemo(
    () =>
      effectiveMode === 'quick-open'
        ? filterQuickOpenItems(quickOpenItems ?? [], strippedQuery)
        : { modules: [], lin: [], can: [], diagnostics: [], objects: [], sources: [] },
    [effectiveMode, quickOpenItems, strippedQuery],
  );
  const quickOpenCommands = useMemo(
    () => (effectiveMode === 'quick-open' ? matchedCommands.slice(0, strippedQuery ? 8 : 5) : []),
    [effectiveMode, matchedCommands, strippedQuery],
  );

  const showModeBar = Boolean(onModeChange && onSelectItem);
  const inputLabel = mode === 'commands' ? t('shell.app.searchPlaceholder') : t('action.quickOpen');
  const inputPlaceholder =
    mode === 'commands'
      ? t('shell.app.searchPlaceholder')
      : t('shell.palette.quickOpenPlaceholder');

  const switchMode = (next: PaletteMode) => {
    if (next === 'quick-open' && commandPrefix) {
      setQuery(strippedQuery);
    }
    onModeChange?.(next);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <Dialog.Root
      open={!closing}
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="modal-backdrop palette-backdrop">
          <Dialog.Content
            ref={contentRef}
            className="workbench-dialog command-palette"
            data-testid="command-palette"
            data-palette-mode={effectiveMode}
            inert={closing || undefined}
            aria-describedby={undefined}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              inputRef.current?.focus();
            }}
            onCloseAutoFocus={returnFocus}
          >
            <VisuallyHidden.Root asChild>
              <Dialog.Title>
                {mode === 'commands' ? t('shell.app.commandSearch') : t('action.quickOpen')}
              </Dialog.Title>
            </VisuallyHidden.Root>
            <Palette label={inputLabel} loop vimBindings={false} shouldFilter={false}>
              {showModeBar ? (
                <div className="palette-mode-bar">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="palette-mode-btn"
                    aria-pressed={effectiveMode === 'quick-open'}
                    onClick={() => switchMode('quick-open')}
                  >
                    <span>{t('shell.palette.modeQuickOpen')}</span>
                    <kbd aria-hidden="true">Ctrl+P</kbd>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="palette-mode-btn"
                    aria-pressed={effectiveMode === 'commands'}
                    onClick={() => switchMode('commands')}
                  >
                    <span>{t('shell.palette.modeCommands')}</span>
                    <kbd aria-hidden="true">Ctrl+K</kbd>
                  </Button>
                </div>
              ) : null}
              <label className="search-field">
                <Search size={iconSize.control} aria-hidden="true" />
                <Palette.Input
                  ref={inputRef}
                  value={query}
                  onValueChange={setQuery}
                  aria-label={inputLabel}
                  placeholder={inputPlaceholder}
                />
              </label>
              <Palette.List
                className="command-results"
                label={mode === 'commands' ? t('shell.app.commandSearch') : t('action.quickOpen')}
              >
                <Palette.Empty className="empty-state">
                  {effectiveMode === 'commands'
                    ? t('shell.app.noCommands')
                    : t('shell.palette.noMatches')}
                </Palette.Empty>
                {effectiveMode === 'commands' ? (
                  matchedCommands.map((command) => (
                    <Palette.Item
                      key={command.id}
                      value={`cmd:${command.id}`}
                      disabled={Boolean(command.reason)}
                      onSelect={() => {
                        if (!closing) onRun(command.id);
                      }}
                    >
                      <span>{text(command.label)}</span>
                      {command.reason ? <small>{text(command.reason)}</small> : null}
                      {command.shortcut ? <kbd aria-hidden="true">{command.shortcut}</kbd> : null}
                    </Palette.Item>
                  ))
                ) : (
                  <>
                    {groupedItems.modules.length > 0 ? (
                      <Palette.Group heading={t('shell.palette.groupModules')}>
                        {groupedItems.modules.map((item) => {
                          const stateLabel =
                            item.configState === 'configured'
                              ? t('shell.palette.moduleConfigured')
                              : item.configState === 'inferred'
                                ? t('shell.palette.moduleInferred')
                                : item.configState === 'loading'
                                  ? t('shell.palette.moduleLoading')
                                  : item.configState === 'error'
                                    ? t('shell.palette.moduleError')
                                    : t('shell.palette.moduleUnconfigured');
                          return (
                            <Palette.Item
                              key={item.id}
                              value={item.id}
                              className="palette-quick-item"
                              onSelect={() => {
                                if (!closing) onSelectItem?.(item);
                              }}
                            >
                              <span className="palette-item-main">
                                <Cpu
                                  size={iconSize.inline}
                                  className={item.roleClass || undefined}
                                  aria-hidden="true"
                                />
                                <span className="palette-item-title">{item.title}</span>
                              </span>
                              <small className="palette-item-sub">
                                {t(item.subtitleKey)} · {stateLabel}
                              </small>
                              <span className="palette-item-meta">
                                <span className="role-tag">{t('shell.palette.kindModule')}</span>
                              </span>
                            </Palette.Item>
                          );
                        })}
                      </Palette.Group>
                    ) : null}
                    {groupedItems.lin.length > 0 ? (
                      <Palette.Group heading={t('shell.palette.groupLin')}>
                        {groupedItems.lin.map((item) => (
                          <Palette.Item
                            key={item.id}
                            value={item.id}
                            className="palette-quick-item"
                            onSelect={() => {
                              if (!closing) onSelectItem?.(item);
                            }}
                          >
                            <span className="palette-item-main">
                              {item.kind === 'lin-channel' ? (
                                <Network
                                  size={iconSize.inline}
                                  className="role-blue"
                                  aria-hidden="true"
                                />
                              ) : item.kind === 'lin-frame' ? (
                                <Layers
                                  size={iconSize.inline}
                                  className="role-teal"
                                  aria-hidden="true"
                                />
                              ) : (
                                <CalendarClock
                                  size={iconSize.inline}
                                  className="role-blue"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="palette-item-title">{item.title}</span>
                            </span>
                            <small
                              className={
                                item.kind === 'lin-frame'
                                  ? 'palette-item-sub'
                                  : 'palette-item-sub mono'
                              }
                            >
                              {item.subtitle}
                            </small>
                            <span className="palette-item-meta">
                              <span
                                className={`role-tag ${item.kind === 'lin-frame' ? 'role-teal' : 'role-blue'} mono`}
                              >
                                {item.badge}
                              </span>
                              <span className="role-tag">
                                {item.kind === 'lin-channel'
                                  ? t('shell.palette.kindLinChannel')
                                  : item.kind === 'lin-frame'
                                    ? t('shell.palette.kindLinFrame')
                                    : t('shell.palette.kindLinSchedule')}
                              </span>
                            </span>
                          </Palette.Item>
                        ))}
                      </Palette.Group>
                    ) : null}
                    {groupedItems.can.length > 0 ? (
                      <Palette.Group heading={t('shell.palette.groupCan')}>
                        {groupedItems.can.map((item) => (
                          <Palette.Item
                            key={item.id}
                            value={item.id}
                            className="palette-quick-item"
                            onSelect={() => {
                              if (!closing) onSelectItem?.(item);
                            }}
                          >
                            <span className="palette-item-main">
                              {item.kind === 'can-frame' ? (
                                <Network
                                  size={iconSize.inline}
                                  className="role-blue"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Activity
                                  size={iconSize.inline}
                                  className="role-blue"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="palette-item-title">{item.title}</span>
                            </span>
                            <small className="palette-item-sub">{item.subtitle}</small>
                            <span className="palette-item-meta">
                              <span className="role-tag mono">{item.badge}</span>
                              <span className="role-tag">
                                {item.kind === 'can-frame'
                                  ? t('shell.palette.kindFrame')
                                  : t('shell.palette.kindSignal')}
                              </span>
                            </span>
                          </Palette.Item>
                        ))}
                      </Palette.Group>
                    ) : null}
                    {groupedItems.diagnostics.length > 0 ? (
                      <Palette.Group heading={t('shell.palette.groupDiagnostics')}>
                        {groupedItems.diagnostics.map((item) => {
                          const kindLabel =
                            item.kind === 'diag-did'
                              ? t('shell.palette.kindDid')
                              : item.kind === 'diag-dtc'
                                ? t('shell.palette.kindDtc')
                                : item.kind === 'diag-routine'
                                  ? t('shell.palette.kindRoutine')
                                  : item.kind === 'diag-nvm'
                                    ? t('shell.palette.kindNvm')
                                    : t('shell.palette.kindSecurity');
                          const badgeRoleClass =
                            item.kind === 'diag-nvm' ? 'role-teal' : 'role-gold';
                          return (
                            <Palette.Item
                              key={item.id}
                              value={item.id}
                              className="palette-quick-item"
                              onSelect={() => {
                                if (!closing) onSelectItem?.(item);
                              }}
                            >
                              <span className="palette-item-main">
                                {item.kind === 'diag-did' ? (
                                  <Database
                                    size={iconSize.inline}
                                    className="role-gold"
                                    aria-hidden="true"
                                  />
                                ) : item.kind === 'diag-dtc' ? (
                                  <AlertTriangle
                                    size={iconSize.inline}
                                    className="role-gold"
                                    aria-hidden="true"
                                  />
                                ) : item.kind === 'diag-routine' ? (
                                  <Wrench
                                    size={iconSize.inline}
                                    className="role-gold"
                                    aria-hidden="true"
                                  />
                                ) : item.kind === 'diag-nvm' ? (
                                  <HardDrive
                                    size={iconSize.inline}
                                    className="role-teal"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Shield
                                    size={iconSize.inline}
                                    className="role-gold"
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="palette-item-title">{item.title}</span>
                              </span>
                              <small className="palette-item-sub">{item.subtitle}</small>
                              <span className="palette-item-meta">
                                <span className={`role-tag ${badgeRoleClass} mono`}>
                                  {item.badge}
                                </span>
                                <span className="role-tag">{kindLabel}</span>
                              </span>
                            </Palette.Item>
                          );
                        })}
                      </Palette.Group>
                    ) : null}
                    {groupedItems.objects.length > 0 ? (
                      <Palette.Group heading={t('shell.palette.groupObjects')}>
                        {groupedItems.objects.map((item) => (
                          <Palette.Item
                            key={item.id}
                            value={item.id}
                            className="palette-quick-item"
                            onSelect={() => {
                              if (!closing) onSelectItem?.(item);
                            }}
                          >
                            <span className="palette-item-main">
                              <Box
                                size={iconSize.inline}
                                className={item.roleClass || undefined}
                                aria-hidden="true"
                              />
                              <span className="palette-item-title">{item.title}</span>
                            </span>
                            <small className="palette-item-sub mono">{item.subtitle}</small>
                            <span className="palette-item-meta">
                              <span className="role-tag">{item.badge}</span>
                            </span>
                          </Palette.Item>
                        ))}
                      </Palette.Group>
                    ) : null}
                    {groupedItems.sources.length > 0 ? (
                      <Palette.Group heading={t('shell.palette.groupSources')}>
                        {groupedItems.sources.map((item) => (
                          <Palette.Item
                            key={item.id}
                            value={item.id}
                            className="palette-quick-item"
                            onSelect={() => {
                              if (!closing) onSelectItem?.(item);
                            }}
                          >
                            <span className="palette-item-main">
                              <FileCode2 size={iconSize.inline} aria-hidden="true" />
                              <span className="palette-item-title">{item.title}</span>
                            </span>
                            <small className="palette-item-sub mono">{item.subtitle}</small>
                            {item.readonly ? (
                              <span className="palette-item-meta">
                                <span className="role-tag">{t('editor.common.readonly')}</span>
                              </span>
                            ) : null}
                          </Palette.Item>
                        ))}
                      </Palette.Group>
                    ) : null}
                    {quickOpenCommands.length > 0 ? (
                      <Palette.Group heading={t('shell.palette.groupCommands')}>
                        {quickOpenCommands.map((command) => (
                          <Palette.Item
                            key={command.id}
                            value={`cmd:${command.id}`}
                            disabled={Boolean(command.reason)}
                            onSelect={() => {
                              if (!closing) onRun(command.id);
                            }}
                          >
                            <span>{text(command.label)}</span>
                            {command.reason ? <small>{text(command.reason)}</small> : null}
                            {command.shortcut ? (
                              <kbd aria-hidden="true">{command.shortcut}</kbd>
                            ) : null}
                          </Palette.Item>
                        ))}
                      </Palette.Group>
                    ) : null}
                  </>
                )}
              </Palette.List>
              {showModeBar && effectiveMode === 'quick-open' ? (
                <footer className="palette-footer">{t('shell.palette.hintPrefix')}</footer>
              ) : null}
            </Palette>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
