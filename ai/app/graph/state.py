from typing import Any, Literal, TypedDict
from app.schemas import (
    AskedQuestionInput,
    ConflictItem,
    ConversationSignals,
    CurrentRequirementInput,
    MessageInput,
    ProjectUnderstanding,
    QuestionItem,
    RequirementItem,
)


class AnalyzeGraphState(TypedDict, total=False):
    project_id: str
    analyze_mode: Literal["manual", "auto_clarify"]
    llm_mode: Literal["mock", "live"]
    messages: list[MessageInput]
    prompt_messages: list[MessageInput]
    current_requirements: list[CurrentRequirementInput]
    current_understanding: ProjectUnderstanding | None
    asked_questions: list[AskedQuestionInput]
    previous_questions: list[str]
    regenerate_target: str | None
    has_existing_plan: bool
    scope_changed: bool
    understanding: ProjectUnderstanding | None
    planned_checklist: list[RequirementItem]
    raw_updates: list[dict[str, Any]]
    raw_new_items: list[dict[str, Any]]
    candidate_questions: list[dict[str, Any]]
    signals: ConversationSignals
    guarded_updates: list[dict[str, Any]]
    guarded_new_items: list[RequirementItem]
    requirements: list[RequirementItem]
    conflicts: list[ConflictItem]
    questions: list[QuestionItem]
    action: Literal["ask", "draft"]
