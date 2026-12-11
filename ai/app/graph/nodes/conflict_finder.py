from app.graph.normalizers import (
    normalize_count,
    normalize_date,
    normalize_money,
    normalize_text,
    values_conflict,
)
from app.graph.state import AnalyzeGraphState
from app.schemas import (
    GROUP_TO_LEGACY_SLOT,
    ConflictItem,
    ConflictValue,
    RequirementItem,
    SourceQuote,
)


def _dedup_sources(sources: list[SourceQuote]) -> list[SourceQuote]:
    seen_quotes: set[str] = set()
    result: list[SourceQuote] = []
    for src in sources:
        q_key = (src.quote or "").strip()
        if not q_key or q_key in seen_quotes:
            continue
        seen_quotes.add(q_key)
        result.append(src)
    return result


def _is_concrete_value(item: RequirementItem) -> bool:
    if not item.value.strip() or item.status in ("missing", "unclear", "not_relevant", "suggested"):
        return False
    if item.status == "confirmed":
        return True
    if item.group == "deadline" or item.answerType == "date":
        return normalize_date(item.value) is not None
    if item.group == "budget" or item.answerType == "money":
        return normalize_money(item.value) is not None
    if item.group == "pages_or_screens" or item.answerType == "number":
        return normalize_count(item.value) is not None
    return False


def conflict_finder_node(state: AnalyzeGraphState) -> dict:
    """Apply guarded updates reliably onto planned checklist items and detect real conflicts.

    Fixes the reply-filling bug:
    - Open items ('missing' OR 'unclear') accept verified replies cleanly even when the new
      value also needs review or remains unclear.
    - 'delegated' ('You decide') and 'not_relevant' ('Not needed') are preserved cleanly.
    - Real conflicts flag both actual values without silently discarding either source.
    """
    checklist: list[RequirementItem] = list(state.get("planned_checklist", []))
    current_reqs_input = {
        (r.itemKey or r.id): r for r in state.get("current_requirements", [])
    }
    updates_by_id: dict[str, list[dict]] = {}
    for upd in state.get("guarded_updates", []):
        updates_by_id.setdefault(upd["itemId"], []).append(upd)

    merged_items: list[RequirementItem] = []
    conflicts: list[ConflictItem] = []

    for cur in checklist:
        item_key = cur.itemKey or cur.id
        input_rec = current_reqs_input.get(item_key)
        edited_by_dev = BooleanFlag(input_rec.editedByDeveloper) if input_rec else False

        item_updates = updates_by_id.get(item_key, [])
        if not item_updates and cur.id != item_key:
            item_updates = updates_by_id.get(cur.id, [])

        value = cur.value or ""
        status = cur.status
        sources = _dedup_sources(list(cur.sources))
        answered_q = cur.answeredQuestion
        needs_review = cur.needsReview
        conflict = cur.conflict
        deferred = cur.deferred
        slot_conflict_values: list[ConflictValue] = []

        for upd in item_updates:
            new_val = (upd["value"] or "").strip()
            new_status = upd["status"]
            new_sources: list[SourceQuote] = _dedup_sources(upd["sources"])
            new_needs_review = bool(upd["needsReview"])
            new_answered_q = upd.get("answeredQuestion")
            is_corr = bool(upd.get("isCorrection"))

            if new_status == "missing" and not new_val:
                continue

            # Unsupported recommendation -> keep as suggested without misattributed quotes
            if new_status == "suggested":
                if status in ("missing", "suggested") and not edited_by_dev:
                    if new_val:
                        value = new_val
                    status = "suggested"
                    sources = []
                    needs_review = new_needs_review
                continue

            # Explicit skip or delegation
            if new_status in ("not_relevant", "delegated"):
                if edited_by_dev and status == "confirmed":
                    # Conflict with developer-confirmed decision
                    slot_conflict_values.extend(
                        [
                            ConflictValue(
                                value=value,
                                messageId=sources[0].messageId if sources else "developer",
                                quote=sources[0].quote if sources else value,
                            ),
                            ConflictValue(
                                value=new_val,
                                messageId=new_sources[0].messageId if new_sources else "unknown",
                                quote=new_sources[0].quote if new_sources else new_val,
                            ),
                        ]
                    )
                    conflict = True
                    needs_review = True
                    status = "unclear"
                    value = f"{value} | {new_val}" if value else new_val
                    sources = _dedup_sources(sources + new_sources)
                else:
                    value = new_val
                    status = new_status
                    sources = _dedup_sources(sources + new_sources)
                    if new_answered_q:
                        answered_q = new_answered_q
                    needs_review = new_needs_review
                    conflict = False
                continue

            # Reject empty evidence unless already missing
            if len(new_sources) == 0 and new_needs_review and status == "confirmed":
                needs_review = True
                continue

            # Case 1: Empty / missing / unclear / suggested item (not developer-edited, no prior concrete decision)
            prior_concrete = _is_concrete_value(
                cur.model_copy(update={"value": value, "status": status})
            )
            if status in ("missing", "unclear", "suggested") and not prior_concrete and not edited_by_dev and not is_corr:
                if new_val:
                    value = new_val
                status = new_status
                sources = _dedup_sources(sources + new_sources)
                if new_answered_q:
                    answered_q = new_answered_q
                needs_review = new_needs_review
                continue

            # Case 2: Concrete existing value (or developer edit) -> check for real conflict
            temp_item = cur.model_copy(update={"value": value, "status": status})
            differs = values_conflict(cur.group, value, new_val, cur.answerType)
            if is_corr or differs:
                if not slot_conflict_values:
                    first_src = (
                        sources[0]
                        if sources
                        else SourceQuote(
                            messageId="developer" if edited_by_dev else "previous",
                            quote=value,
                        )
                    )
                    slot_conflict_values.append(
                        ConflictValue(
                            value=value,
                            messageId=first_src.messageId,
                            quote=first_src.quote,
                        )
                    )
                new_src = (
                    new_sources[0]
                    if new_sources
                    else SourceQuote(messageId="unknown", quote=new_val)
                )
                slot_conflict_values.append(
                    ConflictValue(
                        value=new_val,
                        messageId=new_src.messageId,
                        quote=new_src.quote,
                    )
                )
                conflict = True
                needs_review = True
                status = "unclear"
                sources = _dedup_sources(sources + new_sources)
                if new_val and new_val not in value:
                    value = f"{value} | {new_val}" if value else new_val
            else:
                # Non-conflicting confirmation/restatement
                if new_val and not value:
                    value = new_val
                if not edited_by_dev and new_status == "confirmed":
                    status = "confirmed"
                sources = _dedup_sources(sources + new_sources)
                if new_answered_q:
                    answered_q = new_answered_q
                needs_review = needs_review or new_needs_review

        if slot_conflict_values:
            conflicts.append(
                ConflictItem(
                    itemId=item_key,
                    slot=cur.slot or GROUP_TO_LEGACY_SLOT.get(cur.group, "features"),
                    group=cur.group,
                    values=slot_conflict_values,
                )
            )

        merged_items.append(
            cur.model_copy(
                update={
                    "value": value,
                    "status": status,
                    "sources": _dedup_sources(sources),
                    "answeredQuestion": answered_q,
                    "needsReview": needs_review,
                    "conflict": conflict,
                    "deferred": deferred,
                }
            )
        )

    existing_keys = {r.itemKey or r.id for r in merged_items}
    existing_labels = {normalize_text(r.label) for r in merged_items if r.label}
    for new_item in state.get("guarded_new_items", []) or []:
        nk = new_item.itemKey or new_item.id
        if nk in existing_keys:
            continue
        if normalize_text(new_item.label) in existing_labels:
            continue
        existing_keys.add(nk)
        existing_labels.add(normalize_text(new_item.label))
        merged_items.append(new_item)

    return {
        "requirements": merged_items,
        "conflicts": conflicts,
    }


def BooleanFlag(val: object) -> bool:
    return bool(val)
