import type { ComponentPropsWithRef, ReactNode } from 'react';

export type PageHeaderProps = {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
};

export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <header className="autra-page-header">
      <div>
        <h2>{title}</h2>
        {subtitle && <p title={subtitle}>{subtitle}</p>}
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

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'teal';
export function Badge({
  tone = 'neutral',
  icon,
  className = '',
  children,
  ...props
}: SurfaceProps<'span'> & { tone?: Tone; icon?: ReactNode }) {
  return (
    <span className={`autra-badge ${className}`.trim()} data-tone={tone} {...props}>
      {icon && <span aria-hidden="true">{icon}</span>}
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
