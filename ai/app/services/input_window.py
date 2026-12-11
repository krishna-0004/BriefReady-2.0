import json
from app.errors import AIServiceError
from app.schemas import CurrentRequirementInput, MessageInput


def _estimate_messages_chars(messages: list[MessageInput]) -> int:
    return sum(len(m.id) + len(m.sender) + len(m.text) + 40 for m in messages)


def _estimate_requirements_chars(reqs: list[CurrentRequirementInput]) -> int:
    if not reqs:
        return 0
    compact = [
        {
            "id": r.itemKey or r.id,
            "group": r.group,
            "label": r.label,
            "value": r.value,
            "status": r.status,
            "importance": r.importance,
        }
        for r in reqs
    ]
    return len(json.dumps(compact, ensure_ascii=False))


def prepare_prompt_messages(
    messages: list[MessageInput],
    current_requirements: list[CurrentRequirementInput],
    max_input_chars: int,
    prompt_char_budget: int,
) -> list[MessageInput]:
    """Select messages for the LLM prompt while staying under the token/char cap.

    When input fits within prompt_char_budget, return all messages cleanly.
    When large and prior items exist, send recent unreferenced messages within budget.
    """
    total_chars = _estimate_messages_chars(messages) + _estimate_requirements_chars(
        current_requirements
    )
    if total_chars > max_input_chars * 2:
        raise AIServiceError(
            413,
            "INPUT_TOO_LARGE",
            "Request payload exceeds maximum allowed size.",
        )

    req_chars = _estimate_requirements_chars(current_requirements)
    available_msg_budget = max(prompt_char_budget - req_chars, 500)
    if req_chars > prompt_char_budget:
        raise AIServiceError(
            413,
            "INPUT_TOO_LARGE",
            "Current requirements exceed prompt token budget.",
        )

    if _estimate_messages_chars(messages) <= available_msg_budget:
        return messages

    referenced_ids = {
        src.messageId
        for req in current_requirements
        for src in req.sources
    }
    has_prior_state = bool(current_requirements) and (
        bool(referenced_ids)
        or any(
            req.status != "missing" or req.editedByDeveloper
            for req in current_requirements
        )
    )

    if has_prior_state:
        last_ref_idx = -1
        for idx, msg in enumerate(messages):
            if msg.id in referenced_ids:
                last_ref_idx = idx
        new_messages = (
            messages[last_ref_idx + 1 :]
            if last_ref_idx >= 0
            else [m for m in messages if m.id not in referenced_ids]
        )
        if not new_messages and messages:
            new_messages = [messages[-1]]
        if _estimate_messages_chars(new_messages) <= available_msg_budget:
            return new_messages

    raise AIServiceError(
        413,
        "INPUT_TOO_LARGE",
        "New message input is too large for safe model token limits.",
    )
