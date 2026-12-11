import { useId } from 'react';

export function Input({
  label,
  error,
  helperText,
  leftIcon: LeftIcon,
  rightElement = null,
  id: providedId,
  className = '',
  wrapperClassName = '',
  ...props
}) {
  const generatedId = useId();
  const id = providedId || generatedId;
  const errorId = `${id}-error`;

  return (
    <div className={`flex flex-col gap-1.5 ${wrapperClassName}`}>
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        {LeftIcon && (
          <LeftIcon
            className="pointer-events-none absolute left-3 h-4 w-4 text-ink-muted"
            aria-hidden="true"
          />
        )}
        <input
          id={id}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`h-10 w-full rounded-lg border bg-surface text-sm text-ink placeholder:text-ink-muted/65 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent ${
            LeftIcon ? 'pl-9' : 'px-3'
          } ${rightElement ? 'pr-9' : LeftIcon ? 'pr-3' : ''} ${
            error
              ? 'border-missing focus-visible:outline-missing'
              : 'border-border hover:border-border-strong'
          } ${className}`}
          {...props}
        />
        {rightElement && (
          <div className="absolute right-2 flex items-center">{rightElement}</div>
        )}
      </div>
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
