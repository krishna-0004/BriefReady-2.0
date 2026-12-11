from app.config import Settings
from app.graph.normalizers import (
    ensure_descriptive_value,
    find_exact_quote_span,
    is_vague_value,
    quote_supports_item,
)
from app.graph.state import AnalyzeGraphState
from app.schemas import (
    GROUP_TO_LEGACY_SLOT,
    NeededDetailItem,
    PlanLLMOutput,
    ProjectUnderstanding,
    RequirementItem,
    SourceQuote,
)
from app.services.groq_client import plan_with_groq
from app.services.mock_extractor import understand_and_plan_mock


def _build_needed_details(checklist: list[RequirementItem]) -> list[NeededDetailItem]:
    details: list[NeededDetailItem] = []
    for item in checklist[:10]:
        if item.status == "suggested":
            continue
        st = (
            "confirmed"
            if item.status in ("confirmed", "delegated")
            else ("not_relevant" if item.status == "not_relevant" or item.deferred else item.status)
        )
        details.append(
            NeededDetailItem(
                key=item.itemKey or item.id,
                label=item.label,
                status=st,  # type: ignore[arg-type]
                note=item.value or "",
            )
        )
    return details


def _convert_plan_to_checklist(
    plan: PlanLLMOutput,
    client_texts: dict[str, str],
) -> tuple[ProjectUnderstanding, list[RequirementItem]]:
    checklist: list[RequirementItem] = []
    seen_ids: set[str] = set()

    for idx, raw in enumerate(plan.checklist):
        item_id = raw.id.strip() or f"chk_{idx + 1}"
        if item_id in seen_ids:
            item_id = f"{item_id}_{idx + 1}"
        seen_ids.add(item_id)

        status = raw.status
        value = (raw.value or "").strip()
        sources: list[SourceQuote] = []
        needs_review = False

        if status == "suggested":
            sources = []
            needs_review = False
            value = ensure_descriptive_value(value, raw.label, "suggested")
        elif status in ("confirmed", "unclear", "delegated", "not_relevant"):
            target_text = client_texts.get(raw.messageId) if raw.messageId else None
            matched_span = (
                find_exact_quote_span(raw.quote, target_text)
                if target_text and raw.quote
                else None
            )
            if not matched_span and raw.quote:
                # Try matching quote across any client message if ID drifted slightly
                for mid, txt in client_texts.items():
                    span = find_exact_quote_span(raw.quote, txt)
                    if span:
                        matched_span = span
                        sources.append(SourceQuote(messageId=mid, quote=span))
                        break
            elif matched_span:
                sources.append(SourceQuote(messageId=raw.messageId, quote=matched_span))

            if len(sources) == 0:
                needs_review = True
                if status == "confirmed":
                    status = "suggested" if raw.group in ("features", "pages_or_screens", "technical_and_platform", "integrations") else "unclear"
            elif not quote_supports_item(
                group=raw.group,
                item_key=item_id,
                label=raw.label,
                value=value,
                quote=sources[0].quote,
                has_answered_question=False,
            ):
                # Quote exists in client message but does NOT support this item!
                sources = []
                needs_review = True
                if status in ("confirmed", "unclear"):
                    status = "suggested"

            if status == "confirmed" and (
                is_vague_value(value)
                or (len(sources) == 1 and is_vague_value(sources[0].quote))
            ):
                status = "unclear"

            value = ensure_descriptive_value(
                value,
                raw.label,
                status,
                sources[0].quote if sources else "",
            )

        if status == "missing":
            value = ""
            sources = []

        checklist.append(
            RequirementItem(
                id=item_id,
                itemKey=item_id,
                slot=GROUP_TO_LEGACY_SLOT.get(raw.group, "features"),
                group=raw.group,
                label=raw.label,
                whyItMatters=raw.whyItMatters,
                importance=raw.importance,
                answerType=raw.answerType,
                value=value,
                status=status,
                sources=sources,
                needsReview=needs_review,
                conflict=False,
                deferred=False,
                order=idx,
            )
        )

    u = plan.understanding
    understanding = ProjectUnderstanding(
        projectType=u.projectType,
        projectTypeLabel=u.projectTypeLabel,
        industry=u.industry,
        goal=u.goal,
        users=u.users,
        targetUsers=u.users,
        clientLanguage=u.clientLanguage or "English",
        understoodSummary=u.understoodSummary,
        scopeChanged=False,
        neededDetails=_build_needed_details(checklist),
    )
    return understanding, checklist


def make_understand_plan_node(settings: Settings):
    def understand_plan_node(state: AnalyzeGraphState) -> dict:
        current_reqs = state.get("current_requirements", []) or []
        current_u = state.get("current_understanding")
        llm_mode = state.get("llm_mode", "mock")
        prompt_msgs = state.get("prompt_messages") or state.get("messages", [])
        all_msgs = state.get("messages", [])

        # Reuse existing planned checklist unless project has no dynamic plan yet
        has_dynamic_plan = len(current_reqs) > 0
        if has_dynamic_plan and not (current_u and current_u.scopeChanged):
            reused = [
                RequirementItem(
                    id=r.id,
                    itemKey=r.itemKey or r.id,
                    slot=r.slot or GROUP_TO_LEGACY_SLOT.get(r.group or "features", "features"),
                    group=r.group or "features",
                    label=r.label or r.slot or "Requirement",
                    whyItMatters=r.whyItMatters,
                    importance=r.importance,
                    answerType=r.answerType,
                    value=r.value,
                    status=r.status,
                    sources=list(r.sources),
                    answeredQuestion=r.answeredQuestion,
                    options=list(r.options),
                    palettes=list(r.palettes),
                    needsReview=r.needsReview,
                    conflict=r.conflict,
                    deferred=r.deferred,
                    order=r.order if r.order else idx,
                )
                for idx, r in enumerate(current_reqs)
            ]
            return {
                "has_existing_plan": True,
                "understanding": current_u,
                "planned_checklist": reused,
            }

        plan_output = (
            plan_with_groq(prompt_msgs, settings)
            if llm_mode == "live"
            else understand_and_plan_mock(prompt_msgs)
        )

        client_texts = {
            m.id: m.text for m in all_msgs if m.sender == "client"
        }
        understanding, checklist = _convert_plan_to_checklist(
            plan_output, client_texts
        )

        # Preserve any developer edits if re-planning after scope change
        if current_reqs:
            by_key = {(r.itemKey or r.id): r for r in current_reqs}
            merged: list[RequirementItem] = []
            for item in checklist:
                prev = by_key.get(item.itemKey)
                if prev and prev.editedByDeveloper:
                    merged.append(
                        item.model_copy(
                            update={
                                "id": prev.id,
                                "value": prev.value,
                                "status": prev.status,
                                "sources": list(prev.sources),
                                "deferred": prev.deferred,
                            }
                        )
                    )
                else:
                    merged.append(item)
            checklist = merged

        return {
            "has_existing_plan": False,
            "understanding": understanding,
            "planned_checklist": checklist,
            "signals": plan_output.signals,
        }

    return understand_plan_node
