from app.config import Settings
from app.graph.nodes.question_ranker import rank_open_checklist_items
from app.graph.nodes.understand_plan import _convert_plan_to_checklist
from app.graph.state import AnalyzeGraphState
from app.schemas import ConversationSignals
from app.services.groq_client import fill_and_write_with_groq, plan_with_groq
from app.services.mock_extractor import (
    detect_signals,
    fill_and_write_mock,
    understand_and_plan_mock,
)


def make_fill_node(settings: Settings, extractor=None):
    def fill_node(state: AnalyzeGraphState) -> dict:
        prompt_msgs = state.get("prompt_messages") or state.get("messages", [])
        all_msgs = state.get("messages", [])
        checklist = list(state.get("planned_checklist", []))
        understanding = state.get("understanding")
        asked_questions = list(state.get("asked_questions") or [])
        previous_questions = list(state.get("previous_questions") or [])
        regenerate_target = state.get("regenerate_target")
        has_existing_plan = bool(state.get("has_existing_plan"))
        llm_mode = state.get("llm_mode", "mock")

        ranked_open, allow_colours = rank_open_checklist_items(
            checklist, understanding=understanding, regenerate_target=regenerate_target
        )
        priority_targets = [item.itemKey or item.id for _, item in ranked_open[:6]]

        if extractor is not None:
            result = extractor(prompt_msgs, state.get("current_requirements", []), settings)
            raw_updates = [
                u.model_dump() if hasattr(u, "model_dump") else dict(u)
                for u in (getattr(result, "updates", None) or getattr(result, "items", None) or [])
            ]
            raw_new_items = [
                n.model_dump() if hasattr(n, "model_dump") else dict(n)
                for n in (getattr(result, "newItems", None) or [])
            ]
            cand_questions = [
                q.model_dump() if hasattr(q, "model_dump") else dict(q)
                for q in (getattr(result, "candidateQuestions", None) or [])
            ]
            return {
                "raw_updates": raw_updates,
                "raw_new_items": raw_new_items,
                "candidate_questions": cand_questions,
                "signals": getattr(result, "signals", None) or ConversationSignals(),
            }

        if llm_mode == "live":
            result = fill_and_write_with_groq(
                messages=prompt_msgs,
                checklist=checklist,
                understanding=understanding,
                asked_questions=asked_questions,
                priority_targets=priority_targets,
                allow_colours=allow_colours,
                previous_questions=previous_questions,
                regenerate_target=regenerate_target,
                settings=settings,
            )

            # Re-plan ONCE only if scope changed on a subsequent reply
            if result.scopeChanged and has_existing_plan:
                new_plan = plan_with_groq(prompt_msgs, settings)
                client_texts = {m.id: m.text for m in all_msgs if m.sender == "client"}
                new_understanding, new_checklist = _convert_plan_to_checklist(
                    new_plan, client_texts
                )
                old_by_id = {(r.itemKey or r.id): r for r in checklist}
                merged = []
                for item in new_checklist:
                    prev = old_by_id.get(item.itemKey)
                    if prev and prev.status in ("confirmed", "delegated", "not_relevant"):
                        merged.append(prev)
                    else:
                        merged.append(item)
                checklist = merged
                understanding = new_understanding
                ranked_open, allow_colours = rank_open_checklist_items(
                    checklist, understanding=understanding, regenerate_target=regenerate_target
                )
                priority_targets = [item.itemKey or item.id for _, item in ranked_open[:6]]

            raw_updates = [u.model_dump() for u in result.updates]
            raw_new_items = [n.model_dump() for n in getattr(result, "newItems", []) or []]
            return {
                "planned_checklist": checklist,
                "understanding": understanding,
                "scope_changed": result.scopeChanged,
                "raw_updates": raw_updates,
                "raw_new_items": raw_new_items,
                "candidate_questions": [q.model_dump() for q in result.candidateQuestions],
                "signals": result.signals or detect_signals(all_msgs),
            }

        # Deterministic Mock mode
        mock_out = fill_and_write_mock(
            messages=all_msgs,
            checklist=checklist,
            understanding=understanding,
            asked_questions=asked_questions,
            priority_targets=priority_targets,
            allow_colours=allow_colours,
        )
        return {
            "scope_changed": mock_out.scopeChanged,
            "raw_updates": [u.model_dump() for u in mock_out.updates],
            "raw_new_items": [n.model_dump() for n in getattr(mock_out, "newItems", []) or []],
            "candidate_questions": [q.model_dump() for q in mock_out.candidateQuestions],
            "signals": mock_out.signals,
        }

    return fill_node
