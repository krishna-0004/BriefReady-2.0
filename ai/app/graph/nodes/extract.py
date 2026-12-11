from typing import Callable
from app.config import Settings
from app.graph.state import AnalyzeGraphState
from app.schemas import (
    ConversationSignals,
    CurrentRequirementInput,
    LLMExtractionOutput,
    MessageInput,
)
from app.services.groq_client import extract_with_groq
from app.services.mock_extractor import extract_mock

ExtractorFn = Callable[
    [list[MessageInput], list[CurrentRequirementInput], Settings],
    LLMExtractionOutput,
]


def default_extractor(
    messages: list[MessageInput],
    current_requirements: list[CurrentRequirementInput],
    settings: Settings,
    previous_questions: list[str] | None = None,
    regenerate_target: str | None = None,
) -> LLMExtractionOutput:
    if settings.llm_mode == "live":
        return extract_with_groq(
            messages,
            current_requirements,
            settings,
            previous_questions=previous_questions,
            regenerate_target=regenerate_target,
        )
    return extract_mock(
        messages,
        current_requirements,
        previous_questions=previous_questions,
        regenerate_target=regenerate_target,
    )


def make_extract_node(settings: Settings, extractor: ExtractorFn | None = None):
    fn = extractor or default_extractor

    def extract_node(state: AnalyzeGraphState) -> dict:
        prompt_msgs = state.get("prompt_messages") or state.get("messages", [])
        current_reqs = state.get("current_requirements", [])
        prev_qs = state.get("previous_questions", [])
        regen_target = state.get("regenerate_target")

        if extractor is not None:
            # Preserve 3-arg signature for injected test extractors
            result = fn(prompt_msgs, current_reqs, settings)
        else:
            result = default_extractor(
                prompt_msgs,
                current_reqs,
                settings,
                previous_questions=prev_qs,
                regenerate_target=regen_target,
            )

        return {
            "extracted_items": result.items,
            "candidate_questions": result.candidateQuestions,
            "understanding": result.projectUnderstanding,
            "signals": result.signals or ConversationSignals(),
        }

    return extract_node
