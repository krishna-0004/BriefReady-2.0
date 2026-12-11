import re
from app.graph.normalizers import normalize_text
from app.graph.state import AnalyzeGraphState
from app.schemas import (
    GROUP_TO_LEGACY_SLOT,
    ColorPalette,
    ConflictItem,
    ProjectUnderstanding,
    QuestionItem,
    QuestionOption,
    RequirementItem,
)

GROUP_PRIORITY = {
    "goal_and_users": 98,
    "features": 92,
    "user_flow": 86,
    "technical_and_platform": 80,
    "integrations": 78,
    "deadline": 72,
    "budget": 70,
    "content_and_data": 64,
    "design": 58,
    "acceptance": 52,
    "pages_or_screens": 46,
    "support_and_maintenance": 40,
}

IMPORTANCE_BONUS = {
    "must": 14,
    "should": 6,
    "optional": 0,
}

TECH_JARGON_TERMS = (
    "authentication",
    "authorization",
    "api",
    "oauth",
    "webhook",
    "webhooks",
    "schema",
    "endpoint",
    "endpoints",
    "smtp",
    "mime",
    "sdk",
    "jwt",
    "sql",
    "dns",
    "ssl",
    "database",
    "backend",
    "frontend",
    "framework",
    "architecture",
    "pipeline",
    "deployment",
    "ci/cd",
    "sla",
    "crud",
)

BANNED_TEMPLATE_PATTERNS = (
    "final decision",
    "earlier messages show",
    "previous messages show",
)

QUESTION_STOPWORDS = {
    "what", "which", "how", "when", "where", "who", "would", "could", "should",
    "will", "can", "do", "does", "did", "is", "are", "was", "were", "the", "a",
    "an", "for", "to", "in", "on", "of", "and", "or", "your", "you", "this",
    "that", "we", "be", "by", "need", "want", "like", "have", "project", "please",
}


def is_colour_item(item: RequirementItem) -> bool:
    key = (item.itemKey or item.id or "").lower()
    lbl = (item.label or "").lower()
    return any(tok in key or tok in lbl for tok in ("colour", "color", "palette"))


def is_style_item(item: RequirementItem) -> bool:
    key = (item.itemKey or item.id or "").lower()
    lbl = (item.label or "").lower()
    return item.group == "design" and not is_colour_item(item) and (
        "style" in key or "style" in lbl or "look" in lbl or "tone" in lbl
    )


def can_ask_colours(
    items: list[RequirementItem],
    understanding: ProjectUnderstanding | None,
) -> bool:
    """Allow asking about colours ONLY after project type and design style are understood."""
    if not understanding or not understanding.projectType:
        return False
    # Goal/project must be understood beyond blank other
    if understanding.projectType == "other" and not understanding.goal:
        return False

    style_items = [r for r in items if is_style_item(r)]
    if style_items:
        return any(
            r.deferred or r.status in ("confirmed", "delegated", "not_relevant")
            for r in style_items
        )

    other_design = [r for r in items if r.group == "design" and not is_colour_item(r)]
    if other_design:
        return all(
            r.deferred or r.status in ("confirmed", "delegated", "not_relevant")
            for r in other_design
        )
    return True


def _is_core_scope_settled(items: list[RequirementItem]) -> bool:
    """Defer pages_or_screens until goal, features, and user flow 'must' items are handled."""
    core = [
        r
        for r in items
        if r.group in ("goal_and_users", "features", "user_flow")
        and r.importance == "must"
        and not r.deferred
        and r.status not in ("not_relevant", "suggested")
    ]
    if not core:
        return True
    return all(
        (r.status in ("confirmed", "delegated") and not r.conflict)
        for r in core
    )


def rank_open_checklist_items(
    items: list[RequirementItem],
    understanding: ProjectUnderstanding | None = None,
    regenerate_target: str | None = None,
) -> tuple[list[tuple[int, RequirementItem]], bool]:
    """Return sorted [(priority_score, item), ...] and allow_colours flag."""
    allow_colours = can_ask_colours(items, understanding)
    core_settled = _is_core_scope_settled(items)

    scored: list[tuple[int, int, RequirementItem]] = []
    for idx, item in enumerate(items):
        if item.deferred or item.status in ("confirmed", "delegated", "not_relevant", "suggested"):
            continue
        if is_colour_item(item) and not allow_colours:
            continue
        if item.group == "pages_or_screens" and not core_settled and item.status == "missing":
            continue

        base = GROUP_PRIORITY.get(item.group, 50) + IMPORTANCE_BONUS.get(item.importance, 0)
        if item.conflict:
            base += 50
        elif item.status == "unclear":
            base += 6
        if regenerate_target and (item.itemKey == regenerate_target or item.id == regenerate_target):
            base -= 60
        scored.append((min(max(base, 1), 150), idx, item))

    scored.sort(key=lambda triple: (-triple[0], triple[1]))
    return [(score, item) for score, _, item in scored], allow_colours


def _uses_unmentioned_jargon(question_text: str, client_text_lower: str) -> bool:
    q_words = set(re.findall(r"[a-z0-9/]+", question_text.lower()))
    client_words = set(re.findall(r"[a-z0-9/]+", client_text_lower))
    for term in TECH_JARGON_TERMS:
        if term in q_words and term not in client_words:
            return True
    return False


def _question_tokens(text: str) -> set[str]:
    words = normalize_text(text).split()
    return {w for w in words if len(w) > 2 and w not in QUESTION_STOPWORDS}


def is_similar_to_previous(question_text: str, previous_questions: list[str]) -> bool:
    norm_q = normalize_text(question_text)
    if not norm_q:
        return True
    toks_a = _question_tokens(question_text)
    for prev in previous_questions:
        norm_p = normalize_text(prev)
        if not norm_p:
            continue
        if norm_q == norm_p or norm_q in norm_p or norm_p in norm_q:
            return True
        toks_b = _question_tokens(prev)
        if toks_a and toks_b:
            union = toks_a | toks_b
            if len(toks_a & toks_b) / len(union) >= 0.55:
                return True
    return False


def _mentions_banned_template(text: str) -> bool:
    low = (text or "").lower()
    return any(pat in low for pat in BANNED_TEMPLATE_PATTERNS)


def is_valid_question(
    text: str,
    client_text_lower: str,
    previous_questions: list[str],
) -> bool:
    cleaned = (text or "").strip()
    if not cleaned:
        return False
    # Under 25 words strictly
    if len(cleaned.split()) >= 25:
        return False
    # At most one question mark
    if cleaned.count("?") > 1:
        return False
    if _mentions_banned_template(cleaned):
        return False
    if _uses_unmentioned_jargon(cleaned, client_text_lower):
        return False
    if is_similar_to_previous(cleaned, previous_questions):
        return False
    return True


def _normalize_options(
    item: RequirementItem,
    raw_options: list[QuestionOption | dict],
) -> list[QuestionOption]:
    parsed = [
        o if isinstance(o, QuestionOption) else QuestionOption.model_validate(o)
        for o in (raw_options or [])
    ]
    cleaned = [o for o in parsed if o.label and o.label.strip()]
    if item.answerType in ("money", "date") and len(cleaned) == 0:
        return []

    non_other = [o for o in cleaned if not o.isOther and o.label.strip().lower() != "something else"]
    other = next(
        (o for o in cleaned if o.isOther or o.label.strip().lower() == "something else"),
        None,
    )

    non_other = non_other[:4]
    if not non_other:
        return []
    if other is None:
        other = QuestionOption(
            id="opt_other",
            label="Something else",
            description="Tell us your own preference",
            isOther=True,
        )
    else:
        other = other.model_copy(update={"isOther": True})
    return [*non_other, other]


def _normalize_palettes(raw_palettes: list[ColorPalette | dict]) -> list[ColorPalette]:
    valid: list[ColorPalette] = []
    for raw_p in raw_palettes or []:
        pal = (
            raw_p
            if isinstance(raw_p, ColorPalette)
            else ColorPalette.model_validate(raw_p)
        )
        if not pal.name or not pal.hexCodes:
            continue
        valid.append(
            ColorPalette(
                name=pal.name.strip(),
                colorNames=[c.strip() for c in pal.colorNames if c.strip()],
                hexCodes=[h.strip() for h in pal.hexCodes if re.match(r"^#[0-9A-Fa-f]{6}$", h.strip())],
            )
        )
    return valid[:3]


def _build_conflict_question(
    item: RequirementItem,
    conflict: ConflictItem,
) -> tuple[str, list[QuestionOption]]:
    vals = []
    seen = set()
    for cv in conflict.values:
        v = (cv.value or "").strip()
        if v and v.lower() not in seen:
            seen.add(v.lower())
            vals.append(v)

    val_a = vals[0][:35] if len(vals) >= 1 else "earlier value"
    val_b = vals[1][:35] if len(vals) >= 2 else "updated value"
    lbl = item.label.lower()
    text = f"Should we use {val_a} or {val_b} for {lbl}?"
    if len(text.split()) >= 25:
        text = f"Which {lbl} should we use: {val_a} or {val_b}?"
    if len(text.split()) >= 25:
        text = f"Which {lbl} option fits best?"

    options = [
        QuestionOption(id="opt_a", label=val_a, description="From client messages", isOther=False),
        QuestionOption(id="opt_b", label=val_b, description="From client messages", isOther=False),
        QuestionOption(id="opt_other", label="Something else", description="Share another value", isOther=True),
    ]
    return text, options


def question_ranker_node(state: AnalyzeGraphState) -> dict:
    """Step D & E: deterministically choose highest-priority open items and emit validated questions."""
    requirements: list[RequirementItem] = list(state.get("requirements", []))
    understanding = state.get("understanding")
    conflicts: list[ConflictItem] = list(state.get("conflicts", []))
    analyze_mode = state.get("analyze_mode", "manual")
    regenerate_target = (state.get("regenerate_target") or "").strip()
    asked_questions = list(state.get("asked_questions") or [])
    previous_questions = [
        q for q in (state.get("previous_questions") or []) if q and q.strip()
    ]
    client_text_lower = " ".join(
        (m.text or "").lower()
        for m in state.get("messages", [])
        if m.sender == "client"
    )

    max_q = 1 if analyze_mode == "auto_clarify" else 3
    ranked_open, allow_colours = rank_open_checklist_items(
        requirements, understanding=understanding, regenerate_target=regenerate_target
    )

    conflict_by_id = {c.itemId: c for c in conflicts if c.itemId}
    cand_by_target: dict[str, dict] = {}
    for cand in state.get("candidate_questions", []):
        tid = cand.get("targetItemId") or ""
        if tid and tid not in cand_by_target:
            cand_by_target[tid] = cand

    # Build deduplicated seen-questions list for no-repeat checks
    seen_texts: list[str] = list(previous_questions)
    unanswered_asked_targets: set[str] = set()
    for aq in asked_questions:
        if aq.text and aq.text not in seen_texts:
            seen_texts.append(aq.text)
        if not aq.answered and aq.targetItemId:
            unanswered_asked_targets.add(aq.targetItemId)

    selected: list[QuestionItem] = []
    options_by_item_id: dict[str, list[QuestionOption]] = {}
    palettes_by_item_id: dict[str, list[ColorPalette]] = {}

    for score, item in ranked_open:
        if len(selected) >= max_q:
            break
        item_id = item.itemKey or item.id

        # If this conflict item has differing concrete values, ask directly between those values
        conflict_obj = conflict_by_id.get(item_id)
        if conflict_obj and len(conflict_obj.values) >= 2:
            q_text, opts = _build_conflict_question(item, conflict_obj)
            if not is_similar_to_previous(q_text, seen_texts):
                seen_texts.append(q_text)
                selected.append(
                    QuestionItem(
                        id=f"q_{item_id}",
                        targetItemId=item_id,
                        targetItemLabel=item.label,
                        group=item.group,
                        slot=item.slot or GROUP_TO_LEGACY_SLOT.get(item.group, "features"),
                        text=q_text,
                        whyItMatters=f"Resolves conflicting details on {item.label.lower()}.",
                        reason=f"Resolves conflicting details on {item.label.lower()}.",
                        impact=min(score, 100),
                        answerType="choice",
                        options=opts,
                        palettes=[],
                        isConflictResolution=True,
                        targetDetailKey=item_id,
                    )
                )
                options_by_item_id[item_id] = opts
            continue

        cand = cand_by_target.get(item_id)
        if not cand:
            continue

        q_text = (cand.get("text") or "").strip()
        if not is_valid_question(q_text, client_text_lower, seen_texts):
            continue

        why = (cand.get("whyItMatters") or item.whyItMatters or "").strip()
        opts = _normalize_options(item, cand.get("options") or [])
        pals = _normalize_palettes(cand.get("palettes") or []) if (is_colour_item(item) and allow_colours) else []

        seen_texts.append(q_text)
        selected.append(
            QuestionItem(
                id=f"q_{item_id}",
                targetItemId=item_id,
                targetItemLabel=item.label,
                group=item.group,
                slot=item.slot or GROUP_TO_LEGACY_SLOT.get(item.group, "features"),
                text=q_text,
                whyItMatters=why,
                reason=why,
                impact=min(score, 100),
                answerType=item.answerType,
                options=opts,
                palettes=pals,
                isConflictResolution=False,
                targetDetailKey=item_id,
            )
        )
        if opts:
            options_by_item_id[item_id] = opts
        if pals:
            palettes_by_item_id[item_id] = pals

    # Attach latest suggested options / palettes onto corresponding open requirements
    updated_reqs: list[RequirementItem] = []
    for req in requirements:
        rk = req.itemKey or req.id
        patch = {}
        if rk in options_by_item_id:
            patch["options"] = options_by_item_id[rk]
        if rk in palettes_by_item_id:
            patch["palettes"] = palettes_by_item_id[rk]
        updated_reqs.append(req.model_copy(update=patch) if patch else req)

    return {
        "questions": selected,
        "requirements": updated_reqs,
    }


choose_and_write_node = question_ranker_node
