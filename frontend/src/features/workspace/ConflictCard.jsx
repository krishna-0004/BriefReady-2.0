import { AlertTriangle, Check, Quote } from 'lucide-react';
import { Button } from '../../components/Button';

export function ConflictCard({
  requirement,
  onJumpToQuote,
  onResolve,
  resolving = false,
}) {
  const values = requirement.conflictValues || [];
  if (!requirement.conflict || values.length === 0) {
    return null;
  }

  return (
    <div
      data-testid={`conflict-card-${requirement.slot}`}
      className="mt-3 rounded-lg border border-unclear/40 bg-unclear-soft/70 p-3"
    >
      <div className="flex items-center gap-1.5 text-xs font-semibold text-unclear">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Conflicting values — choose one to resolve</span>
      </div>

      <div className="mt-2.5 grid gap-2.5 grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
        {values.map((option, idx) => {
          const isClientQuote =
            option.messageId &&
            option.messageId !== 'developer' &&
            option.messageId !== 'previous' &&
            option.messageId !== 'unknown' &&
            Boolean(option.quote);

          return (
            <div
              key={`${option.messageId}-${idx}`}
              className="flex flex-col justify-between rounded-lg border border-border bg-surface p-2.5"
            >
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                  Option {idx + 1}
                </p>
                <p className="mt-0.5 break-words text-sm font-semibold text-ink">
                  {option.value}
                </p>
                {isClientQuote ? (
                  <button
                    type="button"
                    onClick={() =>
                      onJumpToQuote({
                        messageId: option.messageId,
                        quote: option.quote,
                      })
                    }
                    className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded bg-highlight/80 px-1.5 py-0.5 text-left text-[11px] font-medium text-ink hover:bg-highlight cursor-pointer"
                  >
                    <Quote className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">“{option.quote}”</span>
                  </button>
                ) : (
                  <p className="mt-1.5 text-[11px] text-ink-muted">
                    Source: {option.messageId === 'developer' ? 'Developer edit' : 'Earlier record'}
                  </p>
                )}
              </div>

              <Button
                variant="secondary"
                size="sm"
                className="mt-3 w-full"
                disabled={resolving}
                onClick={() => onResolve(option.value)}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Choose this
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
