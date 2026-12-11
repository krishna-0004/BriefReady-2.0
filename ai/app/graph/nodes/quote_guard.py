from app.graph.normalizers import (
    ensure_descriptive_value,
    find_exact_quote_span,
    is_vague_value,
    quote_supports_item,
)
from app.graph.state import AnalyzeGraphState
from app.schemas import (
    GROUP_TO_LEGACY_SLOT,
    AnsweredQuestionRef,
    RequirementItem,
    SourceQuote,
)


def _verify_client_quote(
    quote: str,
    msg_id: str,
    client_texts: dict[str, str],
) -> tuple[list[SourceQuote], bool]:
    if not quote:
        return [], False
    target_text = client_texts.get(msg_id)
    matched = (
        find_exact_quote_span(quote, target_text)
        if target_text is not None
        else None
    )
    if matched is None:
        for mid, txt in client_texts.items():
            span = find_exact_quote_span(quote, txt)
            if span:
                matched = span
                msg_id = mid
                break
    if matched:
        return [SourceQuote(messageId=msg_id, quote=matched)], False
    return [], True


def quote_guard_node(state: AnalyzeGraphState) -> dict:
    """Verify every updated/new item's quote against stored client messages and item topic.

    - Developer messages are NEVER accepted as evidence.
    - Quotes must SUPPORT their target item, not merely exist as unrelated substrings.
    - Short answers ('yes', 'option B', 'the second one', 'you decide', 'not needed')
      keep both exact client quote and answeredQuestion metadata, expanded to descriptive values.
    - Failed quote checks set needsReview=True and downgrade to unclear or suggested.
    """
    messages = state.get("messages", [])
    client_texts = {
        msg.id: msg.text for msg in messages if msg.sender == "client"
    }
    asked_by_id = {
        q.questionId: q for q in (state.get("asked_questions") or [])
    }
    checklist_by_id = {
        (item.itemKey or item.id): item
        for item in (state.get("planned_checklist") or [])
    }

    guarded = []
    for raw in state.get("raw_updates", []):
        item_id = raw.get("itemId", "")
        if not item_id:
            continue
        item_meta = checklist_by_id.get(item_id)
        item_group = item_meta.group if item_meta else "features"
        item_label = item_meta.label if item_meta else item_id

        status = raw.get("status", "missing")
        value = (raw.get("value") or "").strip()
        quote = raw.get("quote") or ""
        msg_id = raw.get("messageId") or ""
        answered_qid = (raw.get("answeredQuestionId") or "").strip()
        chosen_option = (raw.get("chosenOptionLabel") or "").strip()
        is_corr = bool(raw.get("isCorrection"))

        if status == "suggested":
            guarded.append(
                {
                    "itemId": item_id,
                    "status": "suggested",
                    "value": ensure_descriptive_value(value, item_label, "suggested"),
                    "sources": [],
                    "answeredQuestion": None,
                    "needsReview": False,
                    "isCorrection": False,
                }
            )
            continue

        valid_sources, had_invalid_source = (
            _verify_client_quote(quote, msg_id, client_texts)
            if status != "missing"
            else ([], False)
        )

        answered_ref: AnsweredQuestionRef | None = None
        if answered_qid and answered_qid in asked_by_id:
            asked = asked_by_id[answered_qid]
            answered_ref = AnsweredQuestionRef(
                questionId=answered_qid,
                questionText=asked.text,
                chosenOption=chosen_option or value,
            )

        needs_review = False
        if status in ("confirmed", "unclear", "delegated", "not_relevant") and len(valid_sources) == 0:
            needs_review = True
            if status == "confirmed":
                status = "unclear"
        elif had_invalid_source:
            needs_review = True

        # Topic/support check when quote exists in a client message
        if status in ("confirmed", "unclear") and len(valid_sources) > 0:
            supported = quote_supports_item(
                group=item_group,
                item_key=item_id,
                label=item_label,
                value=value,
                quote=valid_sources[0].quote,
                has_answered_question=bool(answered_ref),
            )
            if not supported:
                valid_sources = []
                needs_review = True
                status = "suggested"

        # Enforce vague safety only on un-optioned claims (or budget/date hedging)
        if status == "confirmed":
            has_explicit_option_choice = bool(answered_ref and chosen_option)
            if is_vague_value(value) and not has_explicit_option_choice:
                status = "unclear"
            elif len(valid_sources) == 1 and not has_explicit_option_choice and is_vague_value(valid_sources[0].quote):
                status = "unclear"
            elif re_is_vague_budget_or_date(value):
                status = "unclear"

        clean_value = ensure_descriptive_value(
            value,
            item_label,
            status,
            valid_sources[0].quote if valid_sources else "",
            answered_ref.questionText if answered_ref else "",
        )

        guarded.append(
            {
                "itemId": item_id,
                "status": status,
                "value": clean_value if status != "missing" else "",
                "sources": valid_sources if status not in ("missing", "suggested") else [],
                "answeredQuestion": answered_ref,
                "needsReview": needs_review,
                "isCorrection": is_corr,
            }
        )

    # Guard newly extracted rules/features/exclusions from replies
    guarded_new_items: list[RequirementItem] = []
    base_order = len(state.get("planned_checklist") or [])
    for idx, raw_new in enumerate(state.get("raw_new_items", []) or []):
        new_id = (raw_new.get("id") or f"chk_rule_{idx + 1}").strip()
        group = raw_new.get("group") or "features"
        label = (raw_new.get("label") or "").strip() or new_id
        why = (raw_new.get("whyItMatters") or "").strip()
        importance = raw_new.get("importance") or "should"
        answer_type = raw_new.get("answerType") or "text"
        status = raw_new.get("status") or "confirmed"
        value = (raw_new.get("value") or "").strip()
        quote = raw_new.get("quote") or ""
        msg_id = raw_new.get("messageId") or ""

        if status == "suggested":
            guarded_new_items.append(
                RequirementItem(
                    id=new_id,
                    itemKey=new_id,
                    slot=GROUP_TO_LEGACY_SLOT.get(group, "features"),
                    group=group,
                    label=label,
                    whyItMatters=why,
                    importance=importance,
                    answerType=answer_type,
                    value=ensure_descriptive_value(value, label, "suggested"),
                    status="suggested",
                    sources=[],
                    needsReview=False,
                    conflict=False,
                    deferred=False,
                    order=base_order + idx,
                )
            )
            continue

        valid_sources, had_invalid = _verify_client_quote(quote, msg_id, client_texts)
        needs_review = had_invalid or (len(valid_sources) == 0)
        if len(valid_sources) == 0 and status == "confirmed":
            status = "suggested"
        elif len(valid_sources) > 0 and not quote_supports_item(
            group=group,
            item_key=new_id,
            label=label,
            value=value,
            quote=valid_sources[0].quote,
            has_answered_question=False,
        ):
            valid_sources = []
            needs_review = True
            status = "suggested"

        if status == "confirmed" and (
            is_vague_value(value)
            or (len(valid_sources) == 1 and is_vague_value(valid_sources[0].quote))
        ):
            status = "unclear"

        clean_val = ensure_descriptive_value(
            value,
            label,
            status,
            valid_sources[0].quote if valid_sources else "",
        )
        guarded_new_items.append(
            RequirementItem(
                id=new_id,
                itemKey=new_id,
                slot=GROUP_TO_LEGACY_SLOT.get(group, "features"),
                group=group,
                label=label,
                whyItMatters=why,
                importance=importance,
                answerType=answer_type,
                value=clean_val if status != "missing" else "",
                status=status,
                sources=valid_sources if status not in ("missing", "suggested") else [],
                needsReview=needs_review,
                conflict=False,
                deferred=False,
                order=base_order + idx,
            )
        )

    return {"guarded_updates": guarded, "guarded_new_items": guarded_new_items}


def re_is_vague_budget_or_date(value: str) -> bool:
    low = (value or "").strip().lower()
    if low in ("asap", "soon", "small budget", "not a big budget", "tbd", "flexible"):
        return True
    return False
