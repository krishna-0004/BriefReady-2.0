export function Tabs({
  tabs = [],
  activeId,
  onChange,
  ariaLabel = 'Tabs',
  className = '',
  variant = 'pill',
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`grid gap-1 rounded-xl border border-border bg-paper p-1 ${className}`}
      style={{
        gridTemplateColumns: `repeat(${Math.max(tabs.length, 1)}, minmax(0, 1fr))`,
      }}
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center justify-center gap-1 rounded-lg px-1.5 sm:px-2 py-2 text-[11px] sm:text-xs font-semibold transition-all duration-150 focus-visible:outline-2 focus-visible:outline-accent cursor-pointer ${
              active
                ? variant === 'accent'
                  ? 'bg-accent text-white shadow-xs'
                  : 'bg-surface text-ink shadow-xs border border-border/70'
                : 'border border-transparent text-ink-muted hover:bg-surface-muted/60 hover:text-ink'
            }`}
          >
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            <span className="truncate">{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                  active
                    ? variant === 'accent'
                      ? 'bg-white/20 text-white'
                      : 'bg-surface-muted text-ink'
                    : 'bg-surface-muted/80 text-ink-muted'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
