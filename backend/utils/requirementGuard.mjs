const BARE_YES_RE = /^(?:yes|yeah|yep|yup|true|ok|okay|sure|y)\.?$/i;
const BARE_NO_RE = /^(?:no|nope|nah|false|n)\.?$/i;
const YES_PREFIX_RE = /^(?:yes|yeah|yep|sure)[,:\-\s]+(.+)$/i;
const NO_PREFIX_RE = /^(?:no|nope)\s*[,:\-]\s*(.+)$/i;
const GENERIC_INTRO_RE =
  /^(?:i|we)\s+(?:run|own|have|manage|operate)\s+(?:a|an|the)?\s*(?:small|local|new|family)?\s*[a-z\s]{2,40}$/i;
const STYLE_ONLY_RE =
  /^(?:clean|trustworthy|modern|simple|minimal|warm|friendly|bold|classic|sleek|fresh|professional|nice|and|\s|,)+$/i;

const TOPIC_EVIDENCE_PATTERNS = {
  pages_or_screens:
    /\b(?:page|pages|screen|screens|tab|tabs|view|views|home|menu|contact|about|location|cart|checkout|dashboard|profile|login|sign\s*in|booking|admin|search|track|catalog|services)\b|पृष्ठ|पेज|स्क्रीन/i,
  mobile_platform:
    /\b(?:mobile|phone|phones|smartphone|tablet|ios|android|iphone|ipad|responsive|on\s+phones|offline|app\s*store|play\s*store|mobile\s+app|native\s+app)\b|मोबाइल|फोन/i,
  brand_colours:
    /\b(?:colou?r|colou?rs|palette|shade|shades|theme|blue|teal|green|red|yellow|orange|purple|pink|black|white|gr[ae]y|navy|cream|gold|silver|brown|coral|emerald|sage|slate|indigo|maroon|cyan|beige|turquoise|sky)\b|#[0-9a-f]{6}\b|रंग/i,
  design_style:
    /\b(?:clean|trustworthy|modern|warm|friendly|bold|simple|minimal|classic|sleek|fresh|editorial|professional|calm|playful|luxurious|dark|light|style|look|feel|tone|design)\b/i,
  budget:
    /[$€£₹]|\d|\b(?:rs\.?|inr|usd|eur|gbp|rupees?|dollars?|lakh|crore|budget|cost|price|free)\b|बजट|रुपये/i,
  deadline:
    /\d|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|week|weeks|month|months|day|days|year|launch|go\s*live|deliver|delivery|deadline|timeline|asap|soon|quickly|right\s+away)\b|तारीख|महीने/i,
  acceptance:
    /\b(?:accept|accepted|acceptance|approve|approval|sign[\s-]*off|pilot|trial|uat|test|verify|verified|check|confirm|confirmation|staging|ready\s+when|done\s+when|works\s+when|right\s+away|at\s+once|cannot\s+be\s+booked|no\s+two)\b|स्वीकार|मंजूरी/i,
  support_and_maintenance:
    /\b(?:support|maintain|maintenance|hosting|host|domain|update|updates|fix|fixes|bug|bugs|amc|care|backup|post[\s-]*launch|after\s+launch)\b|सपोर्ट|देखभाल/i,
  content_and_data:
    /\b(?:text|copy|photo|photos|image|images|logo|video|videos|content|data|menu|docs|faq|faqs|pdf|send|provide|write|upload|assets?|language|hindi|marathi|bilingual)\b|फोटो|कंटेंट|माहिती|मजकूर|परिचय|मराठी|हिंदी/i,
  integrations:
    /\b(?:whatsapp|sms|email|gmail|telegram|stripe|upi|razorpay|pay|payment|payments|map|maps|calendar|slack|crm|webhook|api|alert|alerts|reminder|reminders|notification|notifications|clinic|cash)\b/i,
};

/**
 * Ensure requirement values are clear descriptive sentences/phrases, never bare Yes or No.
 */
export function ensureDescriptiveValue(
  value,
  label,
  status,
  quote = '',
  answeredQuestion = ''
) {
  const val = String(value || '').trim();
  const cleanLabel = String(label || 'This item').trim();
  const cleanQuote = String(quote || '').trim();

  if (status === 'missing') return '';
  if (status === 'delegated') {
    if (
      !val ||
      BARE_YES_RE.test(val) ||
      BARE_NO_RE.test(val) ||
      /^(?:you decide|your call|up to you)$/i.test(val)
    ) {
      return `Developer to recommend and confirm ${cleanLabel.toLowerCase()} with the client.`;
    }
    return val;
  }
  if (status === 'not_relevant') {
    if (
      !val ||
      BARE_YES_RE.test(val) ||
      BARE_NO_RE.test(val) ||
      /^(?:not needed|no need|n\/a)$/i.test(val)
    ) {
      if (cleanQuote && !/^(?:not needed|no need|no|n\/a)$/i.test(cleanQuote)) {
        return `${cleanLabel} is not needed (${cleanQuote}).`;
      }
      return `${cleanLabel} is not needed for this project.`;
    }
    const m = val.match(NO_PREFIX_RE);
    if (m) {
      const tail = m[1].trim().replace(/\.$/, '');
      return `${cleanLabel} is not needed.${
        tail ? ` ${tail[0].toUpperCase()}${tail.slice(1)}.` : ''
      }`.trim();
    }
    return val;
  }

  if (!val) return val;
  if (BARE_YES_RE.test(val) || /^yes\s*\([^)]+\)$/i.test(val)) {
    return answeredQuestion
      ? `Confirmed: ${cleanLabel} is included as discussed.`
      : `${cleanLabel} is included in the scope.`;
  }
  if (BARE_NO_RE.test(val)) {
    return cleanQuote && !BARE_NO_RE.test(cleanQuote)
      ? `${cleanLabel} is not included (${cleanQuote}).`
      : `${cleanLabel} is not included.`;
  }
  const yesMatch = val.match(YES_PREFIX_RE);
  if (yesMatch && yesMatch[1].trim()) {
    const t = yesMatch[1].trim();
    return `${t[0].toUpperCase()}${t.slice(1)}`;
  }
  const noMatch = val.match(NO_PREFIX_RE);
  if (noMatch && noMatch[1].trim()) {
    const t = noMatch[1].trim();
    return `Not included: ${t[0].toUpperCase()}${t.slice(1)}`;
  }
  return val;
}

/**
 * Verify that a client quote actually supports the specific requirement item, not just exists.
 */
export function quoteSupportsItem({
  group,
  itemKey,
  label,
  value,
  quote,
  hasAnsweredQuestion = false,
}) {
  const q = String(quote || '').trim();
  if (!q) return false;
  if (
    hasAnsweredQuestion &&
    (BARE_YES_RE.test(q) ||
      BARE_NO_RE.test(q) ||
      /\b(?:option\s+[a-d1-4]|(?:first|second|third|fourth)\s+one|you\s+decide|not\s+needed|no\s+need|skip|1st|2nd|3rd)\b/i.test(
        q
      ))
  ) {
    return true;
  }

  const keyLbl = `${itemKey || ''} ${label || ''} ${value || ''}`.toLowerCase();
  if (/\b(?:contact page|location page|pages|screens|screen list)\b/.test(keyLbl)) {
    if (!TOPIC_EVIDENCE_PATTERNS.pages_or_screens.test(q)) return false;
  }
  if (/\b(?:mobile|phone|responsive|ios|android|offline|store publish)\b/.test(keyLbl)) {
    if (STYLE_ONLY_RE.test(q) || GENERIC_INTRO_RE.test(q)) return false;
    if (!TOPIC_EVIDENCE_PATTERNS.mobile_platform.test(q)) return false;
  }
  if (/\b(?:colour|color|palette)\b/.test(keyLbl)) {
    if (!TOPIC_EVIDENCE_PATTERNS.brand_colours.test(q)) return false;
  }

  if (group === 'pages_or_screens') {
    if (GENERIC_INTRO_RE.test(q)) return false;
    return (
      TOPIC_EVIDENCE_PATTERNS.pages_or_screens.test(q) ||
      /,\s*[A-Z][a-z]+|\band\b\s+[A-Z][a-z]+/.test(q) ||
      /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(q)
    );
  }
  if (group === 'technical_and_platform') {
    if (STYLE_ONLY_RE.test(q) || GENERIC_INTRO_RE.test(q)) return false;
    if (/\b(?:mobile|phone|responsive|ios|android|offline|store)\b/.test(keyLbl)) {
      return TOPIC_EVIDENCE_PATTERNS.mobile_platform.test(q);
    }
    return q.split(/\s+/).length >= 2;
  }
  if (group === 'design') {
    if (/\b(?:colour|color|palette)\b/.test(keyLbl)) {
      return TOPIC_EVIDENCE_PATTERNS.brand_colours.test(q);
    }
    return TOPIC_EVIDENCE_PATTERNS.design_style.test(q);
  }
  if (group === 'budget') return TOPIC_EVIDENCE_PATTERNS.budget.test(q);
  if (group === 'deadline') return TOPIC_EVIDENCE_PATTERNS.deadline.test(q);
  if (group === 'acceptance') return TOPIC_EVIDENCE_PATTERNS.acceptance.test(q);
  if (group === 'support_and_maintenance') {
    return TOPIC_EVIDENCE_PATTERNS.support_and_maintenance.test(q);
  }
  if (group === 'content_and_data') {
    return TOPIC_EVIDENCE_PATTERNS.content_and_data.test(q);
  }
  if (group === 'integrations') {
    return TOPIC_EVIDENCE_PATTERNS.integrations.test(q);
  }
  if (group === 'features' && GENERIC_INTRO_RE.test(q)) return false;
  return true;
}
