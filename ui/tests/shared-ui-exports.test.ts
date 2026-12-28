import { createElement } from 'react';
import { describe, expect, test } from 'vitest';
import indexMd from '../src/shared/ui/INDEX.md?raw';
import * as sharedUi from '../src/shared/ui';
import {
  Button,
  CollapsiblePanel,
  CopyInline,
  CopyText,
  Dialog,
  DisabledTooltip,
  Disclosure,
  EmptyState,
  FileQueue,
  HelpHint,
  KeyValueList,
  KeyValueRow,
  NoticeBanner,
  PanelResizeHandle,
  SelectField,
  Tooltip,
  TooltipProvider,
  VirtualCodeViewer,
  iconSize,
} from '../src/shared/ui';
import type { ButtonProps, DialogSize, SelectFieldProps } from '../src/shared/ui';

describe('shared/ui INDEX.md and TypeScript export contract', () => {
  test('INDEX.md stays strictly under 60 lines and every documented component is exported', () => {
    const lines = indexMd.trimEnd().split('\n');
    expect(lines.length).toBeLessThan(60);

    const documented = [
      'Button',
      'PageHeader',
      'Section',
      'Card',
      'Badge',
      'Banner',
      'SelectField',
      'Dialog',
      'NoticeBanner',
      'Disclosure',
      'CollapsiblePanel',
      'Tooltip',
      'TooltipProvider',
      'DisabledTooltip',
      'HelpHint',
      'KeyValueList',
      'KeyValueRow',
      'CopyInline',
      'FileQueue',
      'EmptyState',
      'VirtualCodeViewer',
      'CopyText',
      'PanelResizeHandle',
    ] as const;

    for (const name of documented) {
      expect(indexMd).toContain(`\`${name}\``);
      expect(sharedUi[name]).toBeDefined();
    }
  });

  test('real TypeScript consumer bindings type-check cleanly under tsc', () => {
    const buttonProps: ButtonProps = {
      variant: 'primary',
      size: 'md',
      busy: false,
      disabledReason: 'Ready',
    };
    const selectProps: SelectFieldProps = {
      value: 'a',
      options: [{ value: 'a', label: 'Alpha' }],
      onValueChange: () => {},
      ariaLabel: 'Choice',
    };
    const dialogSize: DialogSize = 'confirm';

    const buttonEl = createElement(Button, buttonProps, 'Run');
    const selectEl = createElement(SelectField, selectProps);
    expect(buttonEl.type).toBe(Button);
    expect(selectEl.type).toBe(SelectField);
    expect(dialogSize).toBe('confirm');
    expect(iconSize.control).toBe(16);
    expect(
      [
        Dialog,
        NoticeBanner,
        Disclosure,
        CollapsiblePanel,
        Tooltip,
        TooltipProvider,
        DisabledTooltip,
        HelpHint,
        KeyValueList,
        KeyValueRow,
        CopyInline,
        FileQueue,
        EmptyState,
        VirtualCodeViewer,
        CopyText,
        PanelResizeHandle,
      ].every((item) => typeof item === 'function'),
    ).toBe(true);
  });
});
