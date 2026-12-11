import { Loader2 } from 'lucide-react';

const VARIANTS = {
  primary:
    'bg-accent text-white hover:bg-accent-hover active:translate-y-[0.5px] border-transparent shadow-xs',
  secondary:
    'bg-surface text-ink border-border hover:border-border-strong hover:bg-surface-muted/70 shadow-xs',
  ghost:
    'bg-transparent text-ink-muted hover:text-ink hover:bg-surface-muted border-transparent',
  danger:
    'bg-missing text-white hover:bg-red-800 active:translate-y-[0.5px] border-transparent shadow-xs',
};

const SIZES = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-11 px-5 text-sm gap-2',
};

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  type = 'button',
  className = '',
  ...props
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center rounded-lg border font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer ${VARIANTS[variant] || VARIANTS.primary} ${SIZES[size] || SIZES.md} ${className}`}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
