export function ColorSwatches({ palettes = [] }) {
  if (!Array.isArray(palettes) || palettes.length === 0) return null;

  return (
    <div
      className="mt-2.5 grid gap-2 grid-cols-[repeat(auto-fit,minmax(128px,1fr))]"
      data-testid="colour-swatches"
    >
      {palettes.map((pal, idx) => (
        <div
          key={`${pal.name}-${idx}`}
          className="rounded-lg border border-border bg-surface p-2 text-[11px]"
        >
          <p className="font-semibold text-ink truncate">{pal.name}</p>
          <div className="mt-1.5 flex items-center gap-1">
            {(pal.hexCodes || []).map((hex, hIdx) => (
              <span
                key={`${hex}-${hIdx}`}
                title={`${(pal.colorNames && pal.colorNames[hIdx]) || ''} (${hex})`}
                className="h-4 w-5 rounded border border-border/80 shrink-0"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
          {pal.colorNames?.length > 0 && (
            <p className="mt-1 text-[10px] text-ink-muted leading-tight">
              {pal.colorNames.join(', ')}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
