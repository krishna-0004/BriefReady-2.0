import json
import re
from groq import (
    APIConnectionError,
    APITimeoutError,
    AuthenticationError,
    BadRequestError,
    Groq,
    RateLimitError,
)
from pydantic import ValidationError
from app.config import Settings
from app.errors import AIServiceError
from app.prompts import get_fill_write_system_prompt, get_plan_system_prompt
from app.schemas import (
    AskedQuestionInput,
    CurrentRequirementInput,
    MessageInput,
    PlanLLMOutput,
    ProjectUnderstanding,
    ReplyTurnLLMOutput,
    RequirementItem,
    build_plan_json_schema,
    build_reply_turn_json_schema,
)


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", cleaned, re.DOTALL)
    return match.group(1) if match else cleaned


def _format_messages_xml(messages: list[MessageInput]) -> str:
    parts = ["<messages>"]
    for msg in messages:
        parts.append(
            f'<message id="{msg.id}" sender="{msg.sender}" sentAt="{msg.sentAt}">'
        )
        parts.append(msg.text)
        parts.append("</message>")
    parts.append("</messages>")
    return "\n".join(parts)


def _call_groq_structured(
    *,
    system_prompt: str,
    user_prompt: str,
    json_schema: dict,
    response_model,
    settings: Settings,
    client_factory=None,
):
    if not settings.groq_api_key or not settings.groq_api_key.strip():
        raise AIServiceError(
            503,
            "AI_NOT_CONFIGURED",
            "GROQ_API_KEY is not configured for live mode.",
        )

    client = (
        client_factory(settings)
        if client_factory is not None
        else Groq(
            api_key=settings.groq_api_key,
            timeout=settings.groq_timeout_seconds,
            max_retries=0,
        )
    )

    conversation = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]

    last_error = None
    for attempt in range(2):
        try:
            completion = client.chat.completions.create(
                model=settings.groq_model,
                messages=conversation,
                temperature=0.0,
                reasoning_effort="low",
                max_completion_tokens=settings.max_output_tokens,
                response_format={
                    "type": "json_schema",
                    "json_schema": json_schema,
                },
            )
            content = completion.choices[0].message.content or ""
            parsed = json.loads(_strip_json_fences(content))
            return response_model.model_validate(parsed)

        except RateLimitError as exc:
            raise AIServiceError(
                429,
                "AI_RATE_LIMIT",
                "Groq rate limit exceeded. Please retry later.",
            ) from exc

        except APITimeoutError as exc:
            raise AIServiceError(
                504,
                "AI_TIMEOUT",
                "AI service timed out waiting for the model.",
            ) from exc

        except AuthenticationError as exc:
            raise AIServiceError(
                503,
                "AI_NOT_CONFIGURED",
                "Invalid Groq API credentials.",
            ) from exc

        except (json.JSONDecodeError, ValidationError, IndexError, AttributeError) as exc:
            last_error = exc
            if attempt == 0:
                conversation.append(
                    {
                        "role": "user",
                        "content": (
                            "Your previous JSON did not match the schema or length limits. "
                            "Return ONLY a valid compact JSON object matching every field in the schema."
                        ),
                    }
                )
                continue
            break

        except BadRequestError as exc:
            last_error = exc
            if attempt == 0 and "json" in str(exc).lower():
                continue
            break

        except APIConnectionError as exc:
            raise AIServiceError(
                504,
                "AI_TIMEOUT",
                "Unable to connect to Groq API.",
            ) from exc

    raise AIServiceError(
        502,
        "AI_BAD_OUTPUT",
        f"Model returned invalid structured output: {last_error}",
    )


def plan_with_groq(
    messages: list[MessageInput],
    settings: Settings,
    client_factory=None,
) -> PlanLLMOutput:
    """Call Groq once to understand the project and plan a tailored 12-25 item checklist."""
    system_prompt = get_plan_system_prompt()
    user_prompt = _format_messages_xml(messages)
    return _call_groq_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        json_schema=build_plan_json_schema(),
        response_model=PlanLLMOutput,
        settings=settings,
        client_factory=client_factory,
    )


def fill_and_write_with_groq(
    *,
    messages: list[MessageInput],
    checklist: list[RequirementItem] | list[CurrentRequirementInput],
    understanding: ProjectUnderstanding | None,
    asked_questions: list[AskedQuestionInput],
    priority_targets: list[str],
    allow_colours: bool,
    previous_questions: list[str] | None,
    regenerate_target: str | None,
    settings: Settings,
    client_factory=None,
) -> ReplyTurnLLMOutput:
    """Single reply call to fill open/answered items and generate candidate questions."""
    compact_checklist = [
        {
            "id": getattr(item, "itemKey", None) or item.id,
            "group": item.group,
            "label": item.label,
            "importance": item.importance,
            "answerType": item.answerType,
            "status": item.status,
            "value": item.value,
            "editedByDeveloper": getattr(item, "editedByDeveloper", False),
        }
        for item in checklist
    ]

    compact_asked = []
    for q in asked_questions:
        entry = {
            "questionId": q.questionId,
            "targetItemId": q.targetItemId,
            "text": q.text,
            "answered": q.answered,
        }
        if q.options:
            entry["options"] = [{"id": o.id, "label": o.label} for o in q.options]
        if q.palettes:
            entry["palettes"] = [
                {"name": p.name, "colors": p.colorNames} for p in q.palettes
            ]
        compact_asked.append(entry)

    # Also include any flat previous question strings not already represented
    seen_q_texts = {q["text"].strip().lower() for q in compact_asked}
    for flat_q in previous_questions or []:
        t = (flat_q or "").strip()
        if t and t.lower() not in seen_q_texts:
            seen_q_texts.add(t.lower())
            compact_asked.append({"questionId": "prev", "targetItemId": "", "text": t, "answered": False})

    understanding_summary = {
        "projectType": understanding.projectType if understanding else "other",
        "projectTypeLabel": understanding.projectTypeLabel if understanding else "",
        "industry": understanding.industry if understanding else "",
        "goal": understanding.goal if understanding else "",
        "users": understanding.users if understanding else "",
        "clientLanguage": understanding.clientLanguage if understanding else "English",
    }

    parts = [
        "<understanding>",
        json.dumps(understanding_summary, ensure_ascii=False),
        "</understanding>",
        "",
        "<checklist>",
        json.dumps(compact_checklist, ensure_ascii=False),
        "</checklist>",
        "",
        "<asked_questions>",
        json.dumps(compact_asked, ensure_ascii=False),
        "</asked_questions>",
        "",
        f"<priority_open_targets>{json.dumps(priority_targets, ensure_ascii=False)}</priority_open_targets>",
        f"<allow_colours_question>{'true' if allow_colours else 'false'}</allow_colours_question>",
    ]
    if regenerate_target:
        parts.append(
            f"<regenerate_hint>Avoid item {regenerate_target}; pick another open priority target and write one fresh question under 25 words.</regenerate_hint>"
        )
    parts.extend(["", _format_messages_xml(messages)])

    return _call_groq_structured(
        system_prompt=get_fill_write_system_prompt(),
        user_prompt="\n".join(parts),
        json_schema=build_reply_turn_json_schema(),
        response_model=ReplyTurnLLMOutput,
        settings=settings,
        client_factory=client_factory,
    )
