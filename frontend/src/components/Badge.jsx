const TONES = {
  neutral: 'bg-surface-muted text-ink-muted border-border',
  accent: 'bg-accent-soft text-accent border-accent/20',
  confirmed: 'bg-confirmed-soft text-confirmed border-confirmed/20',
  unclear: 'bg-unclear-soft text-unclear border-unclear/20',
  missing: 'bg-missing-soft text-missing border-missing/20',
};

export function Badge({
  icon: Icon,
  label,
  tone = 'neutral',
  className = '',
  title,
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-tight ${TONES[tone] || TONES.neutral} ${className}`}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}
