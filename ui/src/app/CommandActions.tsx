import { useId } from 'react';
import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { useLocale } from '../i18n';
import type { Command } from './commands';
import { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from '../shared/ui/Button';
import { iconSize } from '../shared/ui/icons';

type CommandButtonProps = Omit<ButtonProps, 'onClick' | 'disabled'> & {
  command: Command;
  /** Runs instead of `command.run`, e.g. with a value from the page's own field. */
  run?: () => unknown;
  /** Id of the visible element that states `command.reason`. */
  reasonId?: string;
};

function inferButtonVariant(className: string | undefined): ButtonVariant {
  if (!className) return 'secondary';
  const tokens = className.split(/\s+/);
  if (tokens.includes('primary-button')) return 'primary';
  if (tokens.includes('danger-button')) return 'danger';
  if (tokens.includes('ghost-button')) return 'ghost';
  return 'secondary';
}

/**
 * An unavailable command stays focusable (`aria-disabled`) so keyboard and screen-reader
 * users reach the reason it is described by; a click does nothing. Without children the
 * button shows `command.label`, so every entry names the action the same way.
 */
export function CommandButton({
  command,
  run = command.run,
  reasonId,
  variant,
  size = 'md',
  className,
  children,
  ...props
}: CommandButtonProps) {
  const { text } = useLocale();
  const unavailable = Boolean(command.reason);
  const resolvedVariant = variant ?? inferButtonVariant(className);
  const resolvedClassName = [className, unavailable ? 'is-command-unavailable' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <Button
      variant={resolvedVariant}
      size={size}
      {...props}
      className={resolvedClassName || undefined}
      aria-disabled={unavailable || undefined}
      aria-describedby={unavailable ? reasonId : undefined}
      onClick={() => {
        if (!unavailable) void run();
      }}
    >
      {children === undefined ? text(command.label) : children}
    </Button>
  );
}

/** States each distinct reason of a group once, with the command that resolves it. */
export function CommandReasons({
  commands,
  id,
  className,
}: {
  commands: Command[];
  id: string;
  className?: string;
}) {
  const { text } = useLocale();
  const reasons = distinctReasons(commands, text);
  if (!reasons.length) return null;
  const classes = className
    ? className.split(/\s+/).includes('command-reasons')
      ? className
      : `command-reasons ${className}`
    : 'command-reasons';
  return (
    <ul className={classes}>
      {reasons.map(({ reason, remedy }, index) => (
        <li key={reason}>
          <Info size={iconSize.inline} aria-hidden="true" />
          <span id={`${id}-${index}`}>{reason}</span>
          {remedy && !remedy.reason ? (
            <Button
              variant="ghost"
              size="sm"
              className="command-reason-remedy"
              onClick={() => void remedy.run()}
            >
              {text(remedy.label)}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function reasonIdFor(
  commands: Command[],
  id: string,
  text: (value: Command['reason']) => string,
) {
  const reasons = distinctReasons(commands, text).map((entry) => entry.reason);
  return (command: Command) => `${id}-${reasons.indexOf(text(command.reason))}`;
}

function distinctReasons(commands: Command[], text: (value: Command['reason']) => string) {
  const reasons: { reason: string; remedy?: Command }[] = [];
  for (const command of commands) {
    const reason = text(command.reason);
    if (reason && !reasons.some((entry) => entry.reason === reason))
      reasons.push({ reason, remedy: command.remedy });
  }
  return reasons;
}

/** One action group: its buttons, then the reasons its unavailable buttons are described by. */
export function CommandActions({
  actions,
  className = 'section-actions',
}: {
  actions: {
    command: Command;
    run?: () => unknown;
    className?: string;
    variant?: ButtonVariant;
    size?: ButtonSize;
    icon?: ReactNode;
  }[];
  className?: string;
}) {
  const { text } = useLocale();
  const id = useId();
  const commands = actions.map((action) => action.command);
  const reasonId = reasonIdFor(commands, id, text);
  return (
    <>
      <div className={className}>
        {actions.map(({ command, run, className: buttonClass, variant, size, icon }) => (
          <CommandButton
            key={command.id}
            command={command}
            run={run}
            className={buttonClass}
            variant={variant}
            size={size}
            icon={icon}
            reasonId={reasonId(command)}
          />
        ))}
      </div>
      <CommandReasons commands={commands} id={id} />
    </>
  );
}
