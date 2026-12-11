/**
 * Strip quoted email reply history and signatures safely while falling back
 * to the original text if stripping leaves nothing meaningful.
 */
export function stripEmailReply(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { cleanedText: '', originalText: '' };
  }

  const normalized = rawText.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const kept = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    // Standard "On ... wrote:" reply header (may wrap across 2 lines)
    if (
      /^On\s+.+wrote:\s*$/i.test(trimmed) ||
      (/^On\s+.+<[^>]+>/i.test(trimmed) &&
        i + 1 < lines.length &&
        /wrote:\s*$/i.test(lines[i + 1].trim()))
    ) {
      break;
    }

    // Outlook / Apple Mail separator
    if (
      /^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed) ||
      /^From:\s+.+@.+$/i.test(trimmed)
    ) {
      break;
    }

    // Standard RFC 3676 signature delimiter "-- " or "--" followed by short signoff
    if (line === '-- ' || trimmed === '--') {
      break;
    }

    // Quoted reply line
    if (trimmed.startsWith('>')) {
      continue;
    }

    kept.push(line);
  }

  // Also trim trailing common mobile signatures ("Sent from my iPhone", etc.) if safe
  while (kept.length > 0) {
    const tail = kept[kept.length - 1].trim();
    if (
      tail === '' ||
      /^Sent from my (?:iPhone|iPad|Galaxy|Android|Pixel)/i.test(tail)
    ) {
      kept.pop();
    } else {
      break;
    }
  }

  const candidate = kept.join('\n').trim();
  const fallback = normalized.trim();
  return {
    cleanedText: candidate.length > 0 ? candidate : fallback,
    originalText: rawText,
  };
}
