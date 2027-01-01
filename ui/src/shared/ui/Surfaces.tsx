import type { ComponentPropsWithRef, ReactNode } from 'react';
import { CircleAlert, TriangleAlert } from 'lucide-react';

export type PageHeaderProps = {
  as?: 'h1' | 'h2';
  title: ReactNode;
  meta?: ReactNode;
  className?: string;
  subtitle?: string;
  subtitleRole?: 'standing' | 'data' | 'detail' | 'diagnostic';
  subtitleKey?: string;
  actions?: ReactNode;
};

export function PageHeader({
  as: Heading = 'h2',
  title,
  meta,
  className = '',
  subtitle,
  subtitleRole,
  subtitleKey,
  actions,
}: PageHeaderProps) {
  return (
    <header className={`autra-page-header ${className}`.trim()}>
      <div>
        <div className="autra-page-title">
          <Heading>{title}</Heading>
          {meta}
        </div>
        {subtitle && (
          <p title={subtitle} data-copy-role={subtitleRole} data-copy-key={subtitleKey}>
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="autra-page-actions">{actions}</div>}
    </header>
  );
}

type SurfaceProps<T extends 'section' | 'div' | 'span'> = Omit<ComponentPropsWithRef<T>, 'style'>;
export function Section({ className = '', ...props }: SurfaceProps<'section'>) {
  return <section className={`autra-section ${className}`.trim()} {...props} />;
}

export function Card({ className = '', ...props }: SurfaceProps<'div'>) {
  return <div className={`autra-card ${className}`.trim()} {...props} />;
}

export function FilterBar({ className = '', ...props }: SurfaceProps<'div'>) {
  return <div className={`autra-filter-bar ${className}`.trim()} {...props} />;
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'teal' | 'rx' | 'tx';
export type BadgeEmphasis = 'solid' | 'inline';
export function Badge({
  tone = 'neutral',
  emphasis = 'solid',
  icon,
  className = '',
  children,
  ...props
}: SurfaceProps<'span'> & { tone?: Tone; emphasis?: BadgeEmphasis; icon?: ReactNode }) {
  const resolvedIcon =
    icon !== undefined ? (
      icon
    ) : emphasis === 'inline' && tone === 'error' ? (
      <CircleAlert size={12} />
    ) : emphasis === 'inline' && tone === 'warning' ? (
      <TriangleAlert size={12} />
    ) : null;
  return (
    <span
      className={`autra-badge ${className}`.trim()}
      data-tone={tone}
      data-emphasis={emphasis === 'inline' ? 'inline' : undefined}
      {...props}
    >
      {resolvedIcon && <span aria-hidden="true">{resolvedIcon}</span>}
      {children}
    </span>
  );
}

export function Banner({
  tone = 'info',
  className = '',
  ...props
}: SurfaceProps<'div'> & { tone?: Tone }) {
  return (
    <div
      className={`autra-banner ${className}`.trim()}
      data-tone={tone}
      role={tone === 'error' ? 'alert' : 'status'}
      {...props}
    />
  );
}
