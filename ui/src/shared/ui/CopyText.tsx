import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { isMessage, message, useLocale } from '../../i18n';
import type { Text } from '../../i18n';
import { Button } from './Button';
import { iconSize } from './icons';

export function CopyText({
  text,
  label = message('action.copy'),
}: {
  text: string | (() => string);
  label?: Text;
}) {
  const { text: renderText } = useLocale();
  const [result, setResult] = useState<Text>('');
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(''), 2000);
    return () => window.clearTimeout(timer);
  }, [result]);
  const copied = isMessage(result) && result.key === 'editor.dialog.copied';
  return (
    <>
      <Button
        variant="secondary"
        size="md"
        icon={copied ? <Check size={iconSize.inline} aria-hidden="true" /> : undefined}
        onClick={() => {
          void navigator.clipboard
            .writeText(typeof text === 'function' ? text() : text)
            .then(() => setResult(message('editor.dialog.copied')))
            .catch(() => setResult(message('editor.dialog.copyFailed')));
        }}
      >
        {renderText(copied ? result : label)}
      </Button>
      <span role="status" className={result && !copied ? 'error-text' : 'visually-hidden'}>
        {renderText(result)}
      </span>
    </>
  );
}
