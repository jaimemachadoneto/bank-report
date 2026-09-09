import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type Tone = 'neutral' | 'success' | 'warn' | 'danger' | 'accent';

const DOT_TONE: Record<Tone, string> = {
  neutral: 'bg-fg-subtle',
  success: 'bg-success',
  warn: 'bg-warn',
  danger: 'bg-danger',
  accent: 'bg-focus',
};

const TEXT_TONE: Record<Tone, string> = {
  neutral: 'text-fg-muted',
  success: 'text-fg-muted',
  warn: 'text-warn',
  danger: 'text-danger',
  accent: 'text-fg',
};

/**
 * A status is a dot and a word, not a pill. Twenty pills on one screen is
 * twenty pieces of decoration competing with the data they describe.
 */
export function Status({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${TEXT_TONE[tone]}`}>
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${DOT_TONE[tone]}`} />
      {children}
    </span>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const variants = {
    primary:
      'bg-accent text-accent-fg hover:bg-accent-hover disabled:bg-line-strong disabled:text-fg-subtle',
    secondary:
      'border border-line-strong bg-surface text-fg hover:bg-raised disabled:text-fg-subtle',
    ghost: 'text-fg-muted hover:bg-raised hover:text-fg',
    danger: 'border border-line-strong bg-surface text-danger hover:bg-danger-soft',
  }[variant];

  const sizes = {
    sm: 'h-7 gap-1.5 px-2.5 text-xs',
    md: 'h-8 gap-2 px-3 text-sm',
  }[size];

  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex shrink-0 items-center justify-center rounded-md font-medium transition-colors duration-100 disabled:cursor-not-allowed ${variants} ${sizes} ${className}`}
    >
      {children}
    </button>
  );
}

/** A section heading that sits on the page, not inside a box. */
export function SectionHeading({
  children,
  trailing,
}: {
  children: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex h-7 items-center justify-between gap-4">
      <h2 className="text-2xs font-medium uppercase tracking-[0.07em] text-fg-subtle">
        {children}
      </h2>
      {trailing}
    </div>
  );
}

/** An inline notice. Blocking ones are tinted; the rest are quiet. */
export function Notice({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'warn' | 'danger';
  children: ReactNode;
}) {
  const styles = {
    neutral: 'border-line text-fg-muted',
    warn: 'border-warn/35 bg-warn-soft text-fg',
    danger: 'border-danger/35 bg-danger-soft text-fg',
  }[tone];

  return (
    <div className={`rounded-md border px-3 py-2 text-sm ${styles}`}>
      <div className="flex gap-2.5">
        {tone !== 'neutral' && (
          <span
            aria-hidden
            className={`mt-1.5 size-1.5 shrink-0 rounded-full ${
              tone === 'danger' ? 'bg-danger' : 'bg-warn'
            }`}
          />
        )}
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}

/** Key figures as type, not as four grey boxes. */
export function Metric({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: Tone;
}) {
  const color = {
    neutral: 'text-fg',
    success: 'text-fg',
    warn: 'text-warn',
    danger: 'text-danger',
    accent: 'text-fg',
  }[tone];

  return (
    <div>
      <div className={`tnum text-xl font-semibold tracking-tight ${color}`}>{value}</div>
      <div className="mt-0.5 text-xs text-fg-muted">{label}</div>
    </div>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block size-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent ${className}`}
    />
  );
}

/** Skeleton line for loading states. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-raised ${className}`} />;
}
