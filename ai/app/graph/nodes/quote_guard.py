from app.graph.normalizers import find_exact_quote_span, is_vague_value
from app.graph.state import AnalyzeGraphState
from app.schemas import AnsweredQuestionRef, SourceQuote


def quote_guard_node(state: AnalyzeGraphState) -> dict:
    """Verify every updated item's quote against stored client messages.

    - Developer messages are NEVER accepted as evidence.
    - Short answers ('yes', 'option B', 'the second one', 'you decide', 'not needed')
      keep both exact client quote and answeredQuestion metadata.
    - Failed quote checks set needsReview=True and prevent auto-confirming.
    """
    messages = state.get("messages", [])
    client_texts = {
        msg.id: msg.text for msg in messages if msg.sender == "client"
    }
    asked_by_id = {
        q.questionId: q for q in (state.get("asked_questions") or [])
    }

    guarded = []
    for raw in state.get("raw_updates", []):
        item_id = raw.get("itemId", "")
        if not item_id:
            continue
        status = raw.get("status", "missing")
        value = (raw.get("value") or "").strip()
        quote = raw.get("quote") or ""
        msg_id = raw.get("messageId") or ""
        answered_qid = (raw.get("answeredQuestionId") or "").strip()
        chosen_option = (raw.get("chosenOptionLabel") or "").strip()
        is_corr = bool(raw.get("isCorrection"))

        valid_sources: list[SourceQuote] = []
        had_invalid_source = False

        if status != "missing" and quote:
            target_text = client_texts.get(msg_id)
            matched = (
                find_exact_quote_span(quote, target_text)
                if target_text is not None
                else None
            )
            if matched is None:
                # Check all client messages in case model mis-cited an ID
                for mid, txt in client_texts.items():
                    span = find_exact_quote_span(quote, txt)
                    if span:
                        matched = span
                        msg_id = mid
                        break

            if matched:
                valid_sources.append(SourceQuote(messageId=msg_id, quote=matched))
            else:
                had_invalid_source = True

        needs_review = False
        if status in ("confirmed", "unclear", "delegated", "not_relevant") and len(valid_sources) == 0:
            needs_review = True
            if status == "confirmed":
                status = "unclear"
        elif had_invalid_source:
            needs_review = True

        answered_ref: AnsweredQuestionRef | None = None
        if answered_qid and answered_qid in asked_by_id:
            asked = asked_by_id[answered_qid]
            answered_ref = AnsweredQuestionRef(
                questionId=answered_qid,
                questionText=asked.text,
                chosenOption=chosen_option or value,
            )

        # Enforce vague safety only on un-optioned claims (or budget/date hedging)
        if status == "confirmed":
            has_explicit_option_choice = bool(answered_ref and chosen_option)
            if is_vague_value(value) and not has_explicit_option_choice:
                status = "unclear"
            elif len(valid_sources) == 1 and not has_explicit_option_choice and is_vague_value(valid_sources[0].quote):
                status = "unclear"
            # Even if selected from options, vague money/date phrasing stays unclear
            elif re_is_vague_budget_or_date(value):
                status = "unclear"

        guarded.append(
            {
                "itemId": item_id,
                "status": status,
                "value": value if status != "missing" else "",
                "sources": valid_sources if status != "missing" else [],
                "answeredQuestion": answered_ref,
                "needsReview": needs_review,
                "isCorrection": is_corr,
            }
        )

    return {"guarded_updates": guarded}


def re_is_vague_budget_or_date(value: str) -> bool:
    low = (value or "").strip().lower()
    if low in ("asap", "soon", "small budget", "not a big budget", "tbd", "flexible"):
        return True
    return False
