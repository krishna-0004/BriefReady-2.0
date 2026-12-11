export function HighlightedText({ text, highlightQuote = '', sweepKey = 0 }) {
  if (!highlightQuote || !text) {
    return <span>{text}</span>;
  }

  const idx = text.indexOf(highlightQuote);
  if (idx === -1) {
    return <span>{text}</span>;
  }

  const before = text.slice(0, idx);
  const matched = text.slice(idx, idx + highlightQuote.length);
  const after = text.slice(idx + highlightQuote.length);

  return (
    <span>
      {before}
      <mark
        key={`${highlightQuote}-${sweepKey}`}
        data-testid="highlighted-quote"
        className="evidence-quote evidence-sweep font-medium"
      >
        {matched}
      </mark>
      {after}
    </span>
  );
}
