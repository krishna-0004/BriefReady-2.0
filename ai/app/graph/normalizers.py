from datetime import datetime
import re

MONTH_MAP = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}

NUMBER_WORDS = {
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
    "nineteen": 19,
    "twenty": 20,
}

VAGUE_TERMS = {
    "asap",
    "as soon as possible",
    "soon",
    "soonish",
    "quickly",
    "right away",
    "next month",
    "modern",
    "nice",
    "clean",
    "sleek",
    "fresh",
    "cool",
    "simple",
    "easy to use",
    "user friendly",
    "intuitive",
    "good looking",
    "minimal",
    "some pages",
    "a few pages",
    "several pages",
    "basic pages",
    "flexible",
    "flexible budget",
    "flexible timeline",
    "small budget",
    "not a big budget",
    "tight budget",
    "low budget",
    "limited budget",
    "low cost",
    "affordable",
    "tbd",
    "to be confirmed",
    "standard",
    "basic",
    "reasonable",
    "reasonable budget",
    "budget tbd",
    "whenever",
    "not sure",
    "later",
    "maybe",
}

VAGUE_PHRASE_PATTERNS = (
    re.compile(r"\b(?:maybe|perhaps|possibly|might|probably|not\s+sure)\b", re.I),
    re.compile(
        r"\b(?:asap|as\s+soon\s+as\s+possible|soon(?:ish)?|quickly|right\s+away|next\s+month|flexible\s+timeline)\b",
        re.I,
    ),
    re.compile(
        r"^(?:(?:very|really|super)\s+)?(?:modern|nice|sleek|clean|fresh|cool|simple|easy\s+to\s+use|user[- ]?friendly|intuitive|stylish|standard|basic)(?:\s+(?:look|design|ui|ux|style|interface|app|website))?$",
        re.I,
    ),
    re.compile(
        r"\b(?:small|not\s+(?:a\s+)?big|tight|low|limited|modest|flexible|reasonable)\s+budget\b|"
        r"\b(?:low\s+cost|affordable|budget\s+tbd)\b",
        re.I,
    ),
    re.compile(
        r"^(?:by|in|before|around|late|early|mid)?\s*"
        r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|"
        r"jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
        r"(?:\s+\d{4})?$",
        re.I,
    ),
)


def is_vague_value(text: str) -> bool:
    raw = (text or "").strip()
    if not raw:
        return True
    if normalize_date(raw) is None:
        for pat in VAGUE_PHRASE_PATTERNS:
            if pat.search(raw):
                return True
    elif re.search(r"\b(?:maybe|perhaps|possibly|might|around|approx)\b", raw, re.I):
        return True

    cleaned = re.sub(r"[^a-z0-9\s]", " ", raw.lower()).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        return True
    if cleaned in VAGUE_TERMS:
        return True
    # Short phrase made purely of vague markers
    tokens = cleaned.split()
    if len(tokens) <= 4 and all(t in VAGUE_TERMS for t in tokens):
        return True
    return False


def normalize_date(text: str) -> str | None:
    """Normalize common date strings to YYYY-MM-DD or --MM-DD when year is absent."""
    if not text:
        return None
    s = text.strip()

    # ISO YYYY-MM-DD
    m = re.search(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        try:
            return datetime(y, mo, d).strftime("%Y-%m-%d")
        except ValueError:
            return None

    # Day Month [Year], e.g. "20 December 2026", "25th Dec"
    m = re.search(
        r"\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:\s*,?\s*(\d{4}))?\b",
        s,
    )
    if m and m.group(2).lower() in MONTH_MAP:
        d = int(m.group(1))
        mo = MONTH_MAP[m.group(2).lower()]
        y = int(m.group(3)) if m.group(3) else None
        try:
            if y:
                return datetime(y, mo, d).strftime("%Y-%m-%d")
            datetime(2026, mo, d)
            return f"--{mo:02d}-{d:02d}"
        except ValueError:
            return None

    # Month Day [Year], e.g. "December 20, 2026", "Dec 25"
    m = re.search(
        r"\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?\b",
        s,
    )
    if m and m.group(1).lower() in MONTH_MAP:
        mo = MONTH_MAP[m.group(1).lower()]
        d = int(m.group(2))
        y = int(m.group(3)) if m.group(3) else None
        try:
            if y:
                return datetime(y, mo, d).strftime("%Y-%m-%d")
            datetime(2026, mo, d)
            return f"--{mo:02d}-{d:02d}"
        except ValueError:
            return None

    # Numeric DD/MM/YYYY or MM/DD/YYYY (prefer DD/MM when day > 12, else MM/DD fallback)
    m = re.search(r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b", s)
    if m:
        a, b, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if a > 12:
            mo, d = b, a
        elif b > 12:
            mo, d = a, b
        else:
            mo, d = a, b
        try:
            return datetime(y, mo, d).strftime("%Y-%m-%d")
        except ValueError:
            return None

    return None


def normalize_money(text: str) -> tuple[str, float] | None:
    """Extract normalized (currency, amount) from budget text."""
    if not text:
        return None
    s = text.strip()

    currency = "USD"
    if "€" in s or re.search(r"\beur\b", s, re.I):
        currency = "EUR"
    elif "£" in s or re.search(r"\bgbp\b", s, re.I):
        currency = "GBP"
    elif re.search(r"\b(inr|rs\.?|rupees?)\b|₹", s, re.I):
        currency = "INR"

    m = re.search(
        r"(?:[$€£₹]|USD|EUR|GBP|INR|Rs\.?)\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*([kKmM])?\b"
        r"|\b(\d+(?:,\d+)*(?:\.\d+)?)\s*([kKmM])?\s*(?:dollars?|usd|eur|euros?|gbp|pounds?|inr|rupees?|budget)\b",
        s,
        re.I,
    )
    if not m:
        # Fallback for bare "5k" or "$5000"
        m2 = re.search(r"\b(\d+(?:,\d+)*(?:\.\d+)?)\s*([kKmM])\b", s)
        if not m2:
            return None
        num_str, suffix = m2.group(1), m2.group(2)
    else:
        num_str = m.group(1) or m.group(3)
        suffix = m.group(2) or m.group(4)

    amount = float(num_str.replace(",", ""))
    if suffix:
        if suffix.lower() == "k":
            amount *= 1000
        elif suffix.lower() == "m":
            amount *= 1_000_000
    return (currency, round(amount, 2))


def normalize_count(text: str) -> int | None:
    """Normalize explicit counts or enumerated page/item lists into an integer."""
    if not text:
        return None
    s = text.lower().strip()

    # Explicit digit before unit/noun or standalone integer
    m = re.search(r"\b(\d+)\b", s)
    if m:
        return int(m.group(1))

    # Number word
    for word, val in NUMBER_WORDS.items():
        if re.search(rf"\b{word}\b", s):
            return val

    # Comma / "and" separated list (e.g. "Home, Menu and Contact")
    if "," in s or " and " in s:
        parts = [
            p.strip()
            for p in re.split(r",|\band\b", s)
            if p.strip() and len(p.strip()) <= 30
        ]
        if len(parts) >= 2:
            return len(parts)

    return None


def find_exact_quote_span(quote: str, source_text: str) -> str | None:
    """Locate quote in source_text exactly or after normalizing typography/whitespace.

    Always returns the verbatim slice from source_text or None.
    """
    if not quote or not source_text:
        return None
    if quote in source_text:
        return quote
    stripped = quote.strip()
    if stripped and stripped in source_text:
        return stripped

    # Map normalized characters back to original indices in source_text
    norm_chars: list[str] = []
    idx_map: list[int] = []
    prev_space = False
    for idx, ch in enumerate(source_text):
        mapped = ch
        if ch in ("’", "‘", "`"):
            mapped = "'"
        elif ch in ("“", "”"):
            mapped = '"'
        elif ch in ("–", "—"):
            mapped = "-"
        elif ch.isspace():
            mapped = " "

        if mapped == " ":
            if prev_space or not norm_chars:
                continue
            prev_space = True
        else:
            prev_space = False
        norm_chars.append(mapped.lower())
        idx_map.append(idx)

    norm_source = "".join(norm_chars).rstrip()
    norm_q_chars: list[str] = []
    prev_space_q = False
    for ch in stripped:
        mapped = ch
        if ch in ("’", "‘", "`"):
            mapped = "'"
        elif ch in ("“", "”"):
            mapped = '"'
        elif ch in ("–", "—"):
            mapped = "-"
        elif ch.isspace():
            mapped = " "
        if mapped == " ":
            if prev_space_q or not norm_q_chars:
                continue
            prev_space_q = True
        else:
            prev_space_q = False
        norm_q_chars.append(mapped.lower())
    norm_quote = "".join(norm_q_chars).rstrip()
    if not norm_quote:
        return None

    pos = norm_source.find(norm_quote)
    if pos == -1:
        return None

    start_idx = idx_map[pos]
    end_norm_idx = min(pos + len(norm_quote) - 1, len(idx_map) - 1)
    end_idx = idx_map[end_norm_idx] + 1
    exact = source_text[start_idx:end_idx]
    return exact if exact and exact in source_text else None


def normalize_text(text: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", text.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def _dates_equal(d1: str, d2: str) -> bool:
    if d1 == d2:
        return True
    # Compare month-day if one omits year (--MM-DD vs YYYY-MM-DD)
    if d1.startswith("--") and not d2.startswith("--"):
        return d1[2:] == d2[5:]
    if d2.startswith("--") and not d1.startswith("--"):
        return d2[2:] == d1[5:]
    return False


def values_conflict(
    field_key: str,
    old_value: str,
    new_value: str,
    answer_type: str = "text",
) -> bool:
    """Return True when two non-empty concrete values for the same item conflict."""
    if not old_value.strip() or not new_value.strip():
        return False

    if field_key in ("deadline",) or answer_type == "date":
        d1 = normalize_date(old_value)
        d2 = normalize_date(new_value)
        if d1 and d2:
            return not _dates_equal(d1, d2)
        return normalize_text(old_value) != normalize_text(new_value)

    if field_key in ("budget",) or answer_type == "money":
        m1 = normalize_money(old_value)
        m2 = normalize_money(new_value)
        if m1 and m2:
            return m1 != m2
        return normalize_text(old_value) != normalize_text(new_value)

    if field_key in ("pages", "pages_or_screens") or answer_type == "number":
        c1 = normalize_count(old_value)
        c2 = normalize_count(new_value)
        n1 = normalize_text(old_value)
        n2 = normalize_text(new_value)
        if c1 is not None and c2 is not None:
            if c1 != c2:
                return True
            if ("," in old_value or "and" in old_value.lower()) and (
                "," in new_value or "and" in new_value.lower()
            ):
                return n1 != n2
            return False
        return n1 != n2

    n1 = normalize_text(old_value)
    n2 = normalize_text(new_value)
    if n1 == n2 or n1 in n2 or n2 in n1:
        return False

    if field_key in ("features", "deliverables", "constraints", "integrations"):
        negation_markers = ("no ", "not ", "remove ", "drop ", "instead of", "without ")
        if any(m in new_value.lower() for m in negation_markers):
            return True
        return False

    return True


BARE_YES_RE = re.compile(r"^(?:yes|yeah|yep|yup|true|ok|okay|sure|y)\.?$", re.I)
BARE_NO_RE = re.compile(r"^(?:no|nope|nah|false|n)\.?$", re.I)
YES_PREFIX_RE = re.compile(r"^(?:yes|yeah|yep|sure)[,:\-\s]+(.+)$", re.I)
NO_PREFIX_RE = re.compile(r"^(?:no|nope)\s*[,:\-]\s*(.+)$", re.I)

GENERIC_INTRO_RE = re.compile(
    r"^(?:i|we)\s+(?:run|own|have|manage|operate)\s+(?:a|an|the)?\s*(?:small|local|new|family)?\s*[a-z\s]{2,40}$",
    re.I,
)
STYLE_ONLY_RE = re.compile(
    r"^(?:clean|trustworthy|modern|simple|minimal|warm|friendly|bold|classic|sleek|fresh|professional|nice|and|\s|,)+$",
    re.I,
)

TOPIC_EVIDENCE_PATTERNS = {
    "pages_or_screens": re.compile(
        r"\b(?:page|pages|screen|screens|tab|tabs|view|views|home|menu|contact|about|location|"
        r"cart|checkout|dashboard|profile|login|sign\s*in|booking|admin|search|track|catalog|services)\b"
        r"|पृष्ठ|पेज|स्क्रीन",
        re.I,
    ),
    "mobile_platform": re.compile(
        r"\b(?:mobile|phone|phones|smartphone|tablet|ios|android|iphone|ipad|responsive|"
        r"on\s+phones|offline|app\s*store|play\s*store|mobile\s+app|native\s+app)\b|मोबाइल|फोन",
        re.I,
    ),
    "brand_colours": re.compile(
        r"\b(?:colou?r|colou?rs|palette|shade|shades|theme|blue|teal|green|red|yellow|orange|"
        r"purple|pink|black|white|gr[ae]y|navy|cream|gold|silver|brown|coral|emerald|sage|"
        r"slate|indigo|maroon|cyan|beige|turquoise|sky)\b|#[0-9a-f]{6}\b|रंग",
        re.I,
    ),
    "design_style": re.compile(
        r"\b(?:clean|trustworthy|modern|warm|friendly|bold|simple|minimal|classic|sleek|fresh|"
        r"editorial|professional|calm|playful|luxurious|dark|light|style|look|feel|tone|design)\b",
        re.I,
    ),
    "budget": re.compile(
        r"[$€£₹]|\d|\b(?:rs\.?|inr|usd|eur|gbp|rupees?|dollars?|lakh|crore|budget|cost|price|free)\b|बजट|रुपये",
        re.I,
    ),
    "deadline": re.compile(
        r"\d|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|"
        r"aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|"
        r"week|weeks|month|months|day|days|year|launch|go\s*live|deliver|delivery|deadline|"
        r"timeline|asap|soon|quickly|right\s+away)\b|तारीख|महीने",
        re.I,
    ),
    "acceptance": re.compile(
        r"\b(?:accept|accepted|acceptance|approve|approval|sign[\s-]*off|pilot|trial|uat|test|verify|verified|"
        r"check|confirm|confirmation|staging|ready\s+when|done\s+when|works\s+when|"
        r"right\s+away|at\s+once|cannot\s+be\s+booked|no\s+two)\b|स्वीकार|मंजूरी",
        re.I,
    ),
    "support_and_maintenance": re.compile(
        r"\b(?:support|maintain|maintenance|hosting|host|domain|update|updates|fix|fixes|bug|"
        r"bugs|amc|care|backup|post[\s-]*launch|after\s+launch|months?\b.*\bsupport)\b|सपोर्ट|देखभाल",
        re.I,
    ),
    "content_and_data": re.compile(
        r"\b(?:text|copy|photo|photos|image|images|logo|video|videos|content|data|menu|"
        r"docs|faq|faqs|pdf|send|provide|write|upload|assets?|language|hindi|marathi|bilingual)\b"
        r"|फोटो|कंटेंट|माहिती|मजकूर|परिचय|मराठी|हिंदी",
        re.I,
    ),
    "integrations": re.compile(
        r"\b(?:whatsapp|sms|email|gmail|telegram|stripe|upi|razorpay|pay|payment|payments|"
        r"map|maps|calendar|slack|crm|webhook|api|alert|alerts|reminder|reminders|"
        r"notification|notifications|clinic|cash)\b",
        re.I,
    ),
}


def is_bare_yes_no(value: str) -> bool:
    v = (value or "").strip()
    return bool(BARE_YES_RE.match(v) or BARE_NO_RE.match(v))


def ensure_descriptive_value(
    value: str,
    label: str,
    status: str,
    quote: str = "",
    answered_question: str = "",
) -> str:
    """Ensure requirement values are descriptive sentences/phrases, never bare Yes or No."""
    val = (value or "").strip()
    clean_label = (label or "This feature").strip()
    clean_quote = (quote or "").strip()

    if status == "missing":
        return ""
    if status == "delegated":
        if not val or is_bare_yes_no(val) or val.lower() in ("you decide", "your call", "up to you"):
            return f"Developer to recommend and confirm {clean_label.lower()} with the client."
        return val
    if status == "not_relevant":
        if not val or is_bare_yes_no(val) or val.lower() in ("not needed", "no need", "n/a"):
            if clean_quote and clean_quote.lower() not in ("not needed", "no need", "no", "n/a"):
                return f"{clean_label} is not needed ({clean_quote})."
            return f"{clean_label} is not needed for this project."
        if m := NO_PREFIX_RE.match(val):
            tail = m.group(1).strip().rstrip(".")
            return f"{clean_label} is not needed. {tail[0].upper() + tail[1:] if tail else ''}".strip()
        return val

    if not val:
        return val

    if BARE_YES_RE.match(val) or re.match(r"^yes\s*\([^)]+\)$", val, re.I):
        if answered_question:
            return f"Confirmed: {clean_label} is included as discussed."
        return f"{clean_label} is included in the scope."

    if BARE_NO_RE.match(val):
        if clean_quote and not BARE_NO_RE.match(clean_quote):
            return f"{clean_label} is not included ({clean_quote})."
        return f"{clean_label} is not included."

    if m := YES_PREFIX_RE.match(val):
        tail = m.group(1).strip()
        if tail:
            return tail[0].upper() + tail[1:]

    if m := NO_PREFIX_RE.match(val):
        tail = m.group(1).strip()
        if tail:
            return f"Not included: {tail[0].upper() + tail[1:]}"

    return val


def quote_supports_item(
    *,
    group: str,
    item_key: str,
    label: str,
    value: str,
    quote: str,
    has_answered_question: bool = False,
) -> bool:
    """Verify that a client quote actually supports the specific item, not just exists."""
    q = (quote or "").strip()
    if not q:
        return False

    # Contextual answers to an explicit prior question targeting this item are valid support
    if has_answered_question and (
        is_bare_yes_no(q)
        or re.search(
            r"\b(?:option\s+[a-d1-4]|(?:first|second|third|fourth)\s+one|you\s+decide|"
            r"not\s+needed|no\s+need|skip|1st|2nd|3rd)\b",
            q,
            re.I,
        )
    ):
        return True

    key_lbl = f"{item_key} {label} {value}".lower()

    # Check specific item topic rules regardless of which group the LLM picked
    if any(w in key_lbl for w in ("contact page", "location page", "pages", "screens", "screen list")):
        if not TOPIC_EVIDENCE_PATTERNS["pages_or_screens"].search(q):
            return False

    if any(w in key_lbl for w in ("mobile", "phone", "responsive", "ios", "android", "offline", "store publish")):
        if STYLE_ONLY_RE.match(q) or GENERIC_INTRO_RE.match(q):
            return False
        if not TOPIC_EVIDENCE_PATTERNS["mobile_platform"].search(q):
            return False

    if any(w in key_lbl for w in ("colour", "color", "palette")):
        if not TOPIC_EVIDENCE_PATTERNS["brand_colours"].search(q):
            return False

    if group == "pages_or_screens":
        if GENERIC_INTRO_RE.match(q):
            return False
        return bool(
            TOPIC_EVIDENCE_PATTERNS["pages_or_screens"].search(q)
            or re.search(r",\s*[A-Z][a-z]+|\band\b\s+[A-Z][a-z]+", q)
            or normalize_count(q) is not None
        )

    if group == "technical_and_platform":
        if STYLE_ONLY_RE.match(q) or GENERIC_INTRO_RE.match(q):
            return False
        if any(w in key_lbl for w in ("mobile", "phone", "responsive", "ios", "android", "offline", "store")):
            return bool(TOPIC_EVIDENCE_PATTERNS["mobile_platform"].search(q))
        return len(q.split()) >= 2

    if group == "design":
        if any(w in key_lbl for w in ("colour", "color", "palette")):
            return bool(TOPIC_EVIDENCE_PATTERNS["brand_colours"].search(q))
        return bool(TOPIC_EVIDENCE_PATTERNS["design_style"].search(q))

    if group == "budget":
        return bool(TOPIC_EVIDENCE_PATTERNS["budget"].search(q))

    if group == "deadline":
        return bool(TOPIC_EVIDENCE_PATTERNS["deadline"].search(q))

    if group == "acceptance":
        return bool(TOPIC_EVIDENCE_PATTERNS["acceptance"].search(q))

    if group == "support_and_maintenance":
        return bool(TOPIC_EVIDENCE_PATTERNS["support_and_maintenance"].search(q))

    if group == "content_and_data":
        return bool(TOPIC_EVIDENCE_PATTERNS["content_and_data"].search(q))

    if group == "integrations":
        return bool(TOPIC_EVIDENCE_PATTERNS["integrations"].search(q))

    if group == "features" and GENERIC_INTRO_RE.match(q):
        return False

    return True
