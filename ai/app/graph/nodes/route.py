from app.graph.state import AnalyzeGraphState


def route_node(state: AnalyzeGraphState) -> dict:
    """Choose 'ask' when conflicts, candidate questions, or major open gaps remain; otherwise 'draft'."""
    requirements = state.get("requirements", [])
    questions = state.get("questions", [])
    conflicts = state.get("conflicts", [])

    has_unresolved_important_gap = any(
        (not req.deferred)
        and (
            req.conflict
            or (
                req.importance in ("must", "should")
                and req.status not in ("confirmed", "delegated", "not_relevant", "suggested")
            )
            or (req.status == "unclear")
        )
        for req in requirements
    )

    action = "ask" if (conflicts or questions or has_unresolved_important_gap) else "draft"
    return {"action": action}
