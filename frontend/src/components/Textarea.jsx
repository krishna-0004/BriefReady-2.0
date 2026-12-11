import { useId } from 'react';

export function Textarea({
  label,
  error,
  helperText,
  id: providedId,
  rows = 4,
  className = '',
  ...props
}) {
  const generatedId = useId();
  const id = providedId || generatedId;
  const errorId = `${id}-error`;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
      )}
      <textarea
        id={id}
        rows={rows}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? errorId : undefined}
        className={`w-full rounded-lg border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/65 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent ${
          error
            ? 'border-missing focus-visible:outline-missing'
            : 'border-border hover:border-border-strong'
        } ${className}`}
        {...props}
      />
      {error && (
        <p id={errorId} className="text-xs font-medium text-missing" role="alert">
          {error}
        </p>
      )}
      {!error && helperText && (
        <p className="text-xs text-ink-muted">{helperText}</p>
      )}
    </div>
  );
}
