import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/utils.js';
import { buttonVariants } from './ui/button.js';

export type Tone = 'neutral' | 'success' | 'warn' | 'danger' | 'accent';

const DOT_TONE: Record<Tone, string> = {
  neutral: 'bg-muted-foreground',
  success: 'bg-success',
  warn: 'bg-warning',
  danger: 'bg-destructive',
  accent: 'bg-primary',
};

const TEXT_TONE: Record<Tone, string> = {
  neutral: 'text-muted-foreground',
  success: 'text-muted-foreground',
  warn: 'text-foreground',
  danger: 'text-foreground',
  accent: 'text-foreground',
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

/**
 * The app's button: the shadcn/ui button of the shared design, with the
 * variant names this app already uses. Keep one `primary` per view.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const shadcn = {
    primary: 'default',
    secondary: 'outline',
    ghost: 'ghost',
    danger: 'outline',
  } as const;
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        buttonVariants({ variant: shadcn[variant], size: 'sm' }),
        size === 'sm' ? 'h-7 gap-1.5 px-2.5 text-xs' : 'h-8 px-3 text-sm',
        variant === 'ghost' && 'text-muted-foreground hover:text-foreground',
        variant === 'danger' && 'text-destructive hover:bg-destructive/10 hover:text-destructive',
        'shrink-0 disabled:cursor-not-allowed',
        className,
      )}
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
      <h2 className="text-2xs font-medium uppercase tracking-[0.07em] text-muted-foreground">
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
    neutral: 'border-border text-muted-foreground',
    warn: 'border-warning/35 bg-warning/10 text-foreground',
    danger: 'border-destructive/35 bg-destructive/10 text-foreground',
  }[tone];

  return (
    <div className={`rounded-md border px-3 py-2 text-sm ${styles}`}>
      <div className="flex gap-2.5">
        {tone !== 'neutral' && (
          <span
            aria-hidden
            className={`mt-1.5 size-1.5 shrink-0 rounded-full ${
              tone === 'danger' ? 'bg-destructive' : 'bg-warning'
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
    neutral: 'text-foreground',
    success: 'text-foreground',
    warn: 'text-foreground',
    danger: 'text-destructive',
    accent: 'text-foreground',
  }[tone];

  return (
    <div>
      <div className={`tnum text-xl font-semibold tracking-tight ${color}`}>{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{label}</div>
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
  return <div className={`animate-pulse rounded bg-muted ${className}`} />;
}
