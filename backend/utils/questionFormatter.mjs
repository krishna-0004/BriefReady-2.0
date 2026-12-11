/**
 * Format a question and its optional choices or colour palettes for email / chat text.
 * Never includes hex codes in email/chat output (shows plain colour names instead).
 */
export function formatQuestionForClientText(q, { index = null } = {}) {
  const prefix = index !== null ? `${index}. ` : '';
  const lines = [`${prefix}${q.text}`];

  if (Array.isArray(q.palettes) && q.palettes.length > 0) {
    const letters = ['Option A', 'Option B', 'Option C'];
    q.palettes.forEach((pal, pIdx) => {
      const tag = letters[pIdx] || `Option ${pIdx + 1}`;
      const colours = (pal.colorNames || []).filter(Boolean).join(', ');
      lines.push(`   - ${tag} (${pal.name}): ${colours}`);
    });
    return lines.join('\n');
  }

  if (Array.isArray(q.options) && q.options.length > 0) {
    const letters = ['Option A', 'Option B', 'Option C', 'Option D', 'Option E'];
    q.options.forEach((opt, oIdx) => {
      const tag = letters[oIdx] || `Option ${oIdx + 1}`;
      const desc = opt.description ? ` - ${opt.description}` : '';
      lines.push(`   - ${tag}: ${opt.label}${desc}`);
    });
  }

  return lines.join('\n');
}
