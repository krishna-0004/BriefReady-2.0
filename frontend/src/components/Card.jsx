export function Card({
  children,
  className = '',
  padding = 'p-5',
  interactive = false,
  ...props
}) {
  return (
    <div
      className={`rounded-xl border border-border bg-surface shadow-[var(--shadow-desk-sm)] ${
        interactive
          ? 'transition-all duration-150 hover:border-border-strong hover:shadow-[var(--shadow-desk-md)]'
          : ''
      } ${padding} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
