import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export function Tooltip({
  content,
  side = 'right',
  disabled = false,
  children,
  className = '',
}) {
  const tipId = useId();
  const triggerRef = useRef(null);
  const [coords, setCoords] = useState(null);

  if (disabled || !content) {
    return children;
  }

  const show = () => {
    const el = triggerRef.current;
    if (!el || typeof el.getBoundingClientRect !== 'function') return;
    const rect = el.getBoundingClientRect();
    if (side === 'right') {
      setCoords({
        top: rect.top + rect.height / 2,
        left: rect.right + 10,
        transform: 'translateY(-50%)',
      });
    } else if (side === 'left') {
      setCoords({
        top: rect.top + rect.height / 2,
        left: rect.left - 10,
        transform: 'translate(-100%, -50%)',
      });
    } else if (side === 'bottom') {
      setCoords({
        top: rect.bottom + 8,
        left: rect.left + rect.width / 2,
        transform: 'translateX(-50%)',
      });
    } else {
      setCoords({
        top: rect.top - 8,
        left: rect.left + rect.width / 2,
        transform: 'translate(-50%, -100%)',
      });
    }
  };

  const hide = () => setCoords(null);

  return (
    <div
      ref={triggerRef}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-describedby={coords ? tipId : undefined}
      className={`inline-flex ${className}`}
    >
      {children}
      {coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            id={tipId}
            role="tooltip"
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              transform: coords.transform,
            }}
            className="pointer-events-none z-[70] whitespace-nowrap rounded-lg border border-ink/10 bg-ink px-2.5 py-1 text-[11px] font-medium text-white shadow-md"
          >
            {content}
          </span>,
          document.body
        )}
    </div>
  );
}
