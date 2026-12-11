from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

GROUPS: tuple[str, ...] = (
    "goal_and_users",
    "features",
    "user_flow",
    "pages_or_screens",
    "design",
    "content_and_data",
    "integrations",
    "technical_and_platform",
    "budget",
    "deadline",
    "acceptance",
    "support_and_maintenance",
)

GROUP_LABELS: dict[str, str] = {
    "goal_and_users": "Goal and users",
    "features": "Features",
    "user_flow": "User flow",
    "pages_or_screens": "Pages or screens",
    "design": "Design",
    "content_and_data": "Content and data",
    "integrations": "Integrations",
    "technical_and_platform": "Technical and platform",
    "budget": "Budget",
    "deadline": "Deadline",
    "acceptance": "Acceptance",
    "support_and_maintenance": "Support and maintenance",
}

SLOTS: tuple[str, ...] = (
    "features",
    "core_flow",
    "deliverables",
    "pages",
    "design",
    "content_ownership",
    "budget",
    "deadline",
    "constraints",
    "responsibilities",
    "acceptance",
)

LEGACY_SLOT_TO_GROUP: dict[str, str] = {
    "features": "features",
    "core_flow": "user_flow",
    "booking_or_core_flow": "user_flow",
    "deliverables": "goal_and_users",
    "pages": "pages_or_screens",
    "design": "design",
    "content_ownership": "content_and_data",
    "budget": "budget",
    "deadline": "deadline",
    "constraints": "technical_and_platform",
    "responsibilities": "support_and_maintenance",
    "acceptance": "acceptance",
}

GROUP_TO_LEGACY_SLOT: dict[str, str] = {
    "goal_and_users": "deliverables",
    "features": "features",
    "user_flow": "core_flow",
    "pages_or_screens": "pages",
    "design": "design",
    "content_and_data": "content_ownership",
    "integrations": "constraints",
    "technical_and_platform": "constraints",
    "budget": "budget",
    "deadline": "deadline",
    "acceptance": "acceptance",
    "support_and_maintenance": "responsibilities",
}

SLOT_LABELS: dict[str, str] = {
    "features": "Features",
    "core_flow": "User flow",
    "deliverables": "Goal & deliverables",
    "pages": "Pages or screens",
    "design": "Design",
    "content_ownership": "Content & data",
    "budget": "Budget",
    "deadline": "Deadline",
    "constraints": "Technical & platform",
    "responsibilities": "Support & maintenance",
    "acceptance": "Acceptance",
}

GroupName = Literal[
    "goal_and_users",
    "features",
    "user_flow",
    "pages_or_screens",
    "design",
    "content_and_data",
    "integrations",
    "technical_and_platform",
    "budget",
    "deadline",
    "acceptance",
    "support_and_maintenance",
]

ImportanceLevel = Literal["must", "should", "optional"]
AnswerType = Literal["text", "choice", "multi-choice", "date", "money", "number"]
ChecklistStatus = Literal[
    "missing",
    "unclear",
    "confirmed",
    "delegated",
    "not_relevant",
    "suggested",
]
ProjectType = Literal[
    "website",
    "mobile_app",
    "web_app",
    "ai_agent",
    "ecommerce",
    "api",
    "other",
    "mixed",
]
DetailStatus = Literal["confirmed", "unclear", "missing", "not_relevant"]


class SourceQuote(BaseModel):
    model_config = ConfigDict(extra="ignore")

    messageId: str = Field(min_length=1)
    quote: str = Field(min_length=1)


class QuestionOption(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1)
    label: str = Field(min_length=1)
    description: str = ""
    isOther: bool = False


class ColorPalette(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(min_length=1)
    colorNames: list[str] = Field(default_factory=list)
    hexCodes: list[str] = Field(default_factory=list)


class AnsweredQuestionRef(BaseModel):
    model_config = ConfigDict(extra="ignore")

    questionId: str = ""
    questionText: str = ""
    chosenOption: str = ""


class NeededDetailItem(BaseModel):
    model_config = ConfigDict(extra="ignore")

    key: str = Field(min_length=1)
    label: str = Field(min_length=1)
    status: DetailStatus = "missing"
    note: str = ""


class ProjectUnderstanding(BaseModel):
    model_config = ConfigDict(extra="ignore")

    projectType: ProjectType = "other"
    projectTypeLabel: str = ""
    industry: str = ""
    goal: str = ""
    users: str = ""
    targetUsers: str = ""
    clientLanguage: str = "English"
    understoodSummary: str = ""
    scopeChanged: bool = False
    neededDetails: list[NeededDetailItem] = Field(default_factory=list)

    @field_validator("projectType", mode="before")
    @classmethod
    def _coerce_project_type(cls, val: object) -> str:
        s = str(val or "").strip().lower().replace("-", "_").replace(" ", "_")
        allowed = {
            "website",
            "mobile_app",
            "web_app",
            "ai_agent",
            "ecommerce",
            "api",
            "other",
            "mixed",
        }
        if s in allowed:
            return s
        if "shop" in s or "store" in s or "ecom" in s:
            return "ecommerce"
        if "mobile" in s or "ios" in s or "android" in s:
            return "mobile_app"
        if "agent" in s or "bot" in s or "assistant" in s:
            return "ai_agent"
        if "web_app" in s or "saas" in s or "dashboard" in s or "portal" in s:
            return "web_app"
        if "site" in s or "landing" in s:
            return "website"
        return "other"


class ConversationSignals(BaseModel):
    model_config = ConfigDict(extra="ignore")

    hasClientQuestionToUs: bool = False
    hasPriceOrLegalNegotiation: bool = False
    hasStopRequest: bool = False


class RequirementItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    itemKey: str = ""
    slot: str = "features"
    group: GroupName = "features"
    label: str = Field(min_length=1)
    whyItMatters: str = ""
    importance: ImportanceLevel = "should"
    answerType: AnswerType = "text"
    value: str = ""
    status: ChecklistStatus = "missing"
    sources: list[SourceQuote] = Field(default_factory=list)
    answeredQuestion: AnsweredQuestionRef | None = None
    options: list[QuestionOption] = Field(default_factory=list)
    palettes: list[ColorPalette] = Field(default_factory=list)
    needsReview: bool = False
    conflict: bool = False
    deferred: bool = False
    order: int = 0

    @model_validator(mode="after")
    def _fill_defaults(self):
        if not self.itemKey:
            self.itemKey = self.id
        if not self.slot:
            self.slot = GROUP_TO_LEGACY_SLOT.get(self.group, "features")
        return self


class CurrentRequirementInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1)
    itemKey: str = ""
    slot: str = ""
    group: GroupName | None = None
    label: str = ""
    whyItMatters: str = ""
    importance: ImportanceLevel = "should"
    answerType: AnswerType = "text"
    value: str = ""
    status: ChecklistStatus = "missing"
    sources: list[SourceQuote] = Field(default_factory=list)
    answeredQuestion: AnsweredQuestionRef | None = None
    options: list[QuestionOption] = Field(default_factory=list)
    palettes: list[ColorPalette] = Field(default_factory=list)
    needsReview: bool = False
    conflict: bool = False
    deferred: bool = False
    editedByDeveloper: bool = False
    order: int = 0

    @field_validator("slot", mode="before")
    @classmethod
    def _migrate_legacy_slot(cls, val: object) -> object:
        if val == "booking_or_core_flow":
            return "core_flow"
        return val or ""

    @field_validator("answerType", mode="before")
    @classmethod
    def _normalize_answer_type(cls, val: object) -> str:
        s = str(val or "text").strip().lower().replace("_", "-")
        if s in ("text", "choice", "multi-choice", "date", "money", "number"):
            return s
        return "text"

    @model_validator(mode="after")
    def _ensure_group_and_key(self):
        if self.group is None:
            mapped = LEGACY_SLOT_TO_GROUP.get(self.slot, "features")
            self.group = mapped  # type: ignore[assignment]
        if not self.itemKey:
            self.itemKey = self.id
        if not self.slot:
            self.slot = GROUP_TO_LEGACY_SLOT.get(self.group, "features")
        if self.label.strip().lower() == "booking or core flow":
            self.label = "User flow"
        return self


class AskedQuestionInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    questionId: str = Field(min_length=1)
    targetItemId: str = ""
    targetLabel: str = ""
    text: str = Field(min_length=1)
    options: list[QuestionOption] = Field(default_factory=list)
    palettes: list[ColorPalette] = Field(default_factory=list)
    answered: bool = False


class MessageInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1)
    sender: Literal["client", "developer"]
    text: str
    sentAt: str | datetime = ""


class AnalyzeRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    projectId: str = Field(min_length=1)
    mode: Literal["manual", "auto_clarify"] = "manual"
    messages: list[MessageInput] = Field(default_factory=list)
    currentRequirements: list[CurrentRequirementInput] = Field(default_factory=list)
    currentUnderstanding: ProjectUnderstanding | None = None
    askedQuestions: list[AskedQuestionInput] = Field(default_factory=list)
    previousQuestions: list[str] = Field(default_factory=list)
    regenerateTarget: str | None = None


class ConflictValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: str
    messageId: str
    quote: str


class ConflictItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    itemId: str = ""
    slot: str = "features"
    group: GroupName = "features"
    values: list[ConflictValue]


class QuestionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    targetItemId: str = ""
    targetItemLabel: str = ""
    group: GroupName = "features"
    slot: str = "features"
    text: str
    whyItMatters: str = ""
    reason: str = ""
    impact: int
    answerType: AnswerType = "choice"
    options: list[QuestionOption] = Field(default_factory=list)
    palettes: list[ColorPalette] = Field(default_factory=list)
    isConflictResolution: bool = False
    targetDetailKey: str = ""


class AnalyzeMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["mock", "live"]
    cached: bool
    durationMs: int


class AnalyzeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requirements: list[RequirementItem]
    conflicts: list[ConflictItem]
    questions: list[QuestionItem]
    action: Literal["ask", "draft"]
    understanding: ProjectUnderstanding | None = None
    signals: ConversationSignals = Field(default_factory=ConversationSignals)
    meta: AnalyzeMeta


# ---------------------------------------------------------------------------
# Strict LLM Call Schemas (1: Understand & Plan, 2: Fill & Write Questions)
# ---------------------------------------------------------------------------


class PlannedUnderstandingLLM(BaseModel):
    model_config = ConfigDict(extra="forbid")

    projectType: ProjectType
    projectTypeLabel: str
    industry: str
    goal: str
    users: str
    clientLanguage: str
    understoodSummary: str


class PlannedChecklistItemLLM(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    group: GroupName
    label: str = Field(min_length=1)
    whyItMatters: str
    importance: ImportanceLevel
    answerType: AnswerType
    status: ChecklistStatus
    value: str
    quote: str
    messageId: str


class PlanLLMOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    understanding: PlannedUnderstandingLLM
    checklist: list[PlannedChecklistItemLLM] = Field(min_length=12, max_length=25)
    signals: ConversationSignals


class ReplyUpdateLLM(BaseModel):
    model_config = ConfigDict(extra="forbid")

    itemId: str = Field(min_length=1)
    status: ChecklistStatus
    value: str
    quote: str
    messageId: str
    answeredQuestionId: str
    chosenOptionLabel: str
    isCorrection: bool


class CandidateQuestionLLM(BaseModel):
    model_config = ConfigDict(extra="forbid")

    targetItemId: str = Field(min_length=1)
    text: str = Field(min_length=1)
    whyItMatters: str
    options: list[QuestionOption]
    palettes: list[ColorPalette]


class ReplyTurnLLMOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    updates: list[ReplyUpdateLLM]
    newItems: list[PlannedChecklistItemLLM] = Field(default_factory=list)
    scopeChanged: bool
    signals: ConversationSignals
    candidateQuestions: list[CandidateQuestionLLM]


# Compatibility aliases for test helpers
LLMExtractedItem = ReplyUpdateLLM
LLMCandidateQuestion = CandidateQuestionLLM
LLMExtractionOutput = ReplyTurnLLMOutput


def build_plan_json_schema() -> dict:
    return {
        "name": "project_checklist_plan",
        "strict": True,
        "schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["understanding", "checklist", "signals"],
            "properties": {
                "understanding": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": [
                        "projectType",
                        "projectTypeLabel",
                        "industry",
                        "goal",
                        "users",
                        "clientLanguage",
                        "understoodSummary",
                    ],
                    "properties": {
                        "projectType": {
                            "type": "string",
                            "enum": [
                                "website",
                                "mobile_app",
                                "web_app",
                                "ai_agent",
                                "ecommerce",
                                "api",
                                "other",
                                "mixed",
                            ],
                        },
                        "projectTypeLabel": {"type": "string"},
                        "industry": {"type": "string"},
                        "goal": {"type": "string"},
                        "users": {"type": "string"},
                        "clientLanguage": {"type": "string"},
                        "understoodSummary": {"type": "string"},
                    },
                },
                "checklist": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "id",
                            "group",
                            "label",
                            "whyItMatters",
                            "importance",
                            "answerType",
                            "status",
                            "value",
                            "quote",
                            "messageId",
                        ],
                        "properties": {
                            "id": {"type": "string"},
                            "group": {"type": "string", "enum": list(GROUPS)},
                            "label": {"type": "string"},
                            "whyItMatters": {"type": "string"},
                            "importance": {
                                "type": "string",
                                "enum": ["must", "should", "optional"],
                            },
                            "answerType": {
                                "type": "string",
                                "enum": [
                                    "text",
                                    "choice",
                                    "multi-choice",
                                    "date",
                                    "money",
                                    "number",
                                ],
                            },
                            "status": {
                                "type": "string",
                                "enum": [
                                    "missing",
                                    "unclear",
                                    "confirmed",
                                    "delegated",
                                    "not_relevant",
                                    "suggested",
                                ],
                            },
                            "value": {"type": "string"},
                            "quote": {"type": "string"},
                            "messageId": {"type": "string"},
                        },
                    },
                },
                "signals": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": [
                        "hasClientQuestionToUs",
                        "hasPriceOrLegalNegotiation",
                        "hasStopRequest",
                    ],
                    "properties": {
                        "hasClientQuestionToUs": {"type": "boolean"},
                        "hasPriceOrLegalNegotiation": {"type": "boolean"},
                        "hasStopRequest": {"type": "boolean"},
                    },
                },
            },
        },
    }


def build_reply_turn_json_schema() -> dict:
    return {
        "name": "requirement_fill_and_questions",
        "strict": True,
        "schema": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "updates",
                "newItems",
                "scopeChanged",
                "signals",
                "candidateQuestions",
            ],
            "properties": {
                "updates": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "itemId",
                            "status",
                            "value",
                            "quote",
                            "messageId",
                            "answeredQuestionId",
                            "chosenOptionLabel",
                            "isCorrection",
                        ],
                        "properties": {
                            "itemId": {"type": "string"},
                            "status": {
                                "type": "string",
                                "enum": [
                                    "missing",
                                    "unclear",
                                    "confirmed",
                                    "delegated",
                                    "not_relevant",
                                    "suggested",
                                ],
                            },
                            "value": {"type": "string"},
                            "quote": {"type": "string"},
                            "messageId": {"type": "string"},
                            "answeredQuestionId": {"type": "string"},
                            "chosenOptionLabel": {"type": "string"},
                            "isCorrection": {"type": "boolean"},
                        },
                    },
                },
                "newItems": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "id",
                            "group",
                            "label",
                            "whyItMatters",
                            "importance",
                            "answerType",
                            "status",
                            "value",
                            "quote",
                            "messageId",
                        ],
                        "properties": {
                            "id": {"type": "string"},
                            "group": {"type": "string", "enum": list(GROUPS)},
                            "label": {"type": "string"},
                            "whyItMatters": {"type": "string"},
                            "importance": {
                                "type": "string",
                                "enum": ["must", "should", "optional"],
                            },
                            "answerType": {
                                "type": "string",
                                "enum": [
                                    "text",
                                    "choice",
                                    "multi-choice",
                                    "date",
                                    "money",
                                    "number",
                                ],
                            },
                            "status": {
                                "type": "string",
                                "enum": [
                                    "missing",
                                    "unclear",
                                    "confirmed",
                                    "delegated",
                                    "not_relevant",
                                    "suggested",
                                ],
                            },
                            "value": {"type": "string"},
                            "quote": {"type": "string"},
                            "messageId": {"type": "string"},
                        },
                    },
                },
                "scopeChanged": {"type": "boolean"},
                "signals": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": [
                        "hasClientQuestionToUs",
                        "hasPriceOrLegalNegotiation",
                        "hasStopRequest",
                    ],
                    "properties": {
                        "hasClientQuestionToUs": {"type": "boolean"},
                        "hasPriceOrLegalNegotiation": {"type": "boolean"},
                        "hasStopRequest": {"type": "boolean"},
                    },
                },
                "candidateQuestions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "targetItemId",
                            "text",
                            "whyItMatters",
                            "options",
                            "palettes",
                        ],
                        "properties": {
                            "targetItemId": {"type": "string"},
                            "text": {"type": "string"},
                            "whyItMatters": {"type": "string"},
                            "options": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "additionalProperties": False,
                                    "required": [
                                        "id",
                                        "label",
                                        "description",
                                        "isOther",
                                    ],
                                    "properties": {
                                        "id": {"type": "string"},
                                        "label": {"type": "string"},
                                        "description": {"type": "string"},
                                        "isOther": {"type": "boolean"},
                                    },
                                },
                            },
                            "palettes": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "additionalProperties": False,
                                    "required": ["name", "colorNames", "hexCodes"],
                                    "properties": {
                                        "name": {"type": "string"},
                                        "colorNames": {
                                            "type": "array",
                                            "items": {"type": "string"},
                                        },
                                        "hexCodes": {
                                            "type": "array",
                                            "items": {"type": "string"},
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
    }


DeveloperPackBatch = Literal[
    "product_and_flows",
    "architecture_and_design",
    "delivery_and_traceability",
]


class DevPackRequirementInput(BaseModel):
    key: str
    label: str
    group: str = "other"
    status: ChecklistStatus = "confirmed"
    value: str = ""
    quote: str = ""
    sourceMessageId: str | None = None


class DevPackQuestionInput(BaseModel):
    question: str
    why: str = ""
    impact: Literal["high", "medium", "low"] = "medium"


class DevPackConstraintsInput(BaseModel):
    budget: str = ""
    timeline: str = ""
    deadlineText: str = ""
    support: str = ""
    acceptance: str = ""
    platforms: list[str] = Field(default_factory=list)
    feasibilityWarning: str = ""


class DevPackAcceptanceCriterion(BaseModel):
    given: str
    when: str
    then: str


class DevPackUserStory(BaseModel):
    id: str
    story: str
    priority: Literal["must", "should", "optional"] = "must"
    requirementKey: str = ""
    clientQuote: str = ""
    acceptanceCriteria: list[DevPackAcceptanceCriterion] = Field(default_factory=list)


class DevPackPriorities(BaseModel):
    must: list[str] = Field(default_factory=list)
    should: list[str] = Field(default_factory=list)
    optional: list[str] = Field(default_factory=list)


class DevPackUserFlow(BaseModel):
    name: str
    trigger: str
    steps: list[str] = Field(default_factory=list)
    errorsAndEdgeCases: list[str] = Field(default_factory=list)


class DevPackScreen(BaseModel):
    name: str
    purpose: str
    content: list[str] = Field(default_factory=list)
    actions: list[str] = Field(default_factory=list)
    emptyState: str = ""
    errorState: str = ""


class DevPackBusinessRule(BaseModel):
    rule: str
    validation: str
    requirementKey: str = ""
    clientQuote: str = ""


class ProductAndFlowsLLMOutput(BaseModel):
    includedSections: list[str] = Field(default_factory=list)
    userStories: list[DevPackUserStory] = Field(default_factory=list)
    priorities: DevPackPriorities = Field(default_factory=DevPackPriorities)
    userFlows: list[DevPackUserFlow] = Field(default_factory=list)
    screens: list[DevPackScreen] = Field(default_factory=list)
    businessRules: list[DevPackBusinessRule] = Field(default_factory=list)


class DevPackEntity(BaseModel):
    entity: str
    purpose: str
    fields: list[str] = Field(default_factory=list)
    relationships: list[str] = Field(default_factory=list)


class DevPackEndpoint(BaseModel):
    method: str
    path: str
    purpose: str
    auth: str = ""
    requestSummary: str = ""
    responseSummary: str = ""


class DevPackTechChoice(BaseModel):
    layer: str
    choice: str
    reason: str


class DevPackNonFunctional(BaseModel):
    security: list[str] = Field(default_factory=list)
    privacy: list[str] = Field(default_factory=list)
    performance: list[str] = Field(default_factory=list)
    accessibility: list[str] = Field(default_factory=list)
    devices: list[str] = Field(default_factory=list)


class DevPackDesignColor(BaseModel):
    role: str
    name: str
    hex: str


class DevPackDesignGuide(BaseModel):
    mood: str = ""
    fonts: list[str] = Field(default_factory=list)
    colors: list[DevPackDesignColor] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class ArchitectureAndDesignLLMOutput(BaseModel):
    dataModel: list[DevPackEntity] = Field(default_factory=list)
    apiEndpoints: list[DevPackEndpoint] = Field(default_factory=list)
    techStack: list[DevPackTechChoice] = Field(default_factory=list)
    nonFunctional: DevPackNonFunctional = Field(default_factory=DevPackNonFunctional)
    designGuide: DevPackDesignGuide = Field(default_factory=DevPackDesignGuide)


class DevPackPhase(BaseModel):
    phase: str
    goal: str
    effortDays: str
    targetWindow: str
    tasks: list[str] = Field(default_factory=list)


class DevPackBuildPlan(BaseModel):
    totalEffortWeeks: str = ""
    deadlineNote: str = ""
    feasibilityWarning: str = ""
    phases: list[DevPackPhase] = Field(default_factory=list)


class DevPackTestCheck(BaseModel):
    area: str
    scenario: str
    expected: str


class DevPackRisksAndOpen(BaseModel):
    risks: list[str] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    dependencies: list[str] = Field(default_factory=list)
    openQuestions: list[str] = Field(default_factory=list)


class DevPackTraceabilityRow(BaseModel):
    requirementKey: str
    requirementLabel: str
    status: str
    clientQuote: str = ""
    storyId: str = ""
    testSummary: str = ""


class DeliveryAndTraceabilityLLMOutput(BaseModel):
    buildPlan: DevPackBuildPlan = Field(default_factory=DevPackBuildPlan)
    testChecklist: list[DevPackTestCheck] = Field(default_factory=list)
    risksAndOpen: DevPackRisksAndOpen = Field(default_factory=DevPackRisksAndOpen)
    traceability: list[DevPackTraceabilityRow] = Field(default_factory=list)


class DevPackStoryRefInput(BaseModel):
    id: str
    story: str
    requirementKey: str = ""


class DeveloperPackRequest(BaseModel):
    projectId: str
    projectName: str = "Untitled project"
    clientName: str = ""
    projectType: str = "other"
    summary: str = ""
    briefVersion: int = 1
    batch: DeveloperPackBatch
    confirmedRequirements: list[DevPackRequirementInput] = Field(default_factory=list)
    suggestedRequirements: list[DevPackRequirementInput] = Field(default_factory=list)
    exclusions: list[DevPackRequirementInput] = Field(default_factory=list)
    openQuestions: list[DevPackQuestionInput] = Field(default_factory=list)
    palettes: list[ColorPalette] = Field(default_factory=list)
    constraints: DevPackConstraintsInput = Field(default_factory=DevPackConstraintsInput)
    storyRefs: list[DevPackStoryRefInput] = Field(default_factory=list)


class DeveloperPackResponse(BaseModel):
    batch: DeveloperPackBatch
    productAndFlows: ProductAndFlowsLLMOutput | None = None
    architectureAndDesign: ArchitectureAndDesignLLMOutput | None = None
    deliveryAndTraceability: DeliveryAndTraceabilityLLMOutput | None = None
    meta: AnalyzeMeta


def build_dev_pack_batch1_json_schema() -> dict:
    return {
        "name": "developer_pack_batch1",
        "strict": True,
        "schema": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "includedSections",
                "userStories",
                "priorities",
                "userFlows",
                "screens",
                "businessRules",
            ],
            "properties": {
                "includedSections": {"type": "array", "items": {"type": "string"}},
                "userStories": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "id",
                            "story",
                            "priority",
                            "requirementKey",
                            "clientQuote",
                            "acceptanceCriteria",
                        ],
                        "properties": {
                            "id": {"type": "string"},
                            "story": {"type": "string"},
                            "priority": {
                                "type": "string",
                                "enum": ["must", "should", "optional"],
                            },
                            "requirementKey": {"type": "string"},
                            "clientQuote": {"type": "string"},
                            "acceptanceCriteria": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "additionalProperties": False,
                                    "required": ["given", "when", "then"],
                                    "properties": {
                                        "given": {"type": "string"},
                                        "when": {"type": "string"},
                                        "then": {"type": "string"},
                                    },
                                },
                            },
                        },
                    },
                },
                "priorities": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["must", "should", "optional"],
                    "properties": {
                        "must": {"type": "array", "items": {"type": "string"}},
                        "should": {"type": "array", "items": {"type": "string"}},
                        "optional": {"type": "array", "items": {"type": "string"}},
                    },
                },
                "userFlows": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["name", "trigger", "steps", "errorsAndEdgeCases"],
                        "properties": {
                            "name": {"type": "string"},
                            "trigger": {"type": "string"},
                            "steps": {"type": "array", "items": {"type": "string"}},
                            "errorsAndEdgeCases": {
                                "type": "array",
                                "items": {"type": "string"},
                            },
                        },
                    },
                },
                "screens": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "name",
                            "purpose",
                            "content",
                            "actions",
                            "emptyState",
                            "errorState",
                        ],
                        "properties": {
                            "name": {"type": "string"},
                            "purpose": {"type": "string"},
                            "content": {"type": "array", "items": {"type": "string"}},
                            "actions": {"type": "array", "items": {"type": "string"}},
                            "emptyState": {"type": "string"},
                            "errorState": {"type": "string"},
                        },
                    },
                },
                "businessRules": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "rule",
                            "validation",
                            "requirementKey",
                            "clientQuote",
                        ],
                        "properties": {
                            "rule": {"type": "string"},
                            "validation": {"type": "string"},
                            "requirementKey": {"type": "string"},
                            "clientQuote": {"type": "string"},
                        },
                    },
                },
            },
        },
    }


def build_dev_pack_batch2_json_schema() -> dict:
    return {
        "name": "developer_pack_batch2",
        "strict": True,
        "schema": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "dataModel",
                "apiEndpoints",
                "techStack",
                "nonFunctional",
                "designGuide",
            ],
            "properties": {
                "dataModel": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["entity", "purpose", "fields", "relationships"],
                        "properties": {
                            "entity": {"type": "string"},
                            "purpose": {"type": "string"},
                            "fields": {"type": "array", "items": {"type": "string"}},
                            "relationships": {
                                "type": "array",
                                "items": {"type": "string"},
                            },
                        },
                    },
                },
                "apiEndpoints": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "method",
                            "path",
                            "purpose",
                            "auth",
                            "requestSummary",
                            "responseSummary",
                        ],
                        "properties": {
                            "method": {"type": "string"},
                            "path": {"type": "string"},
                            "purpose": {"type": "string"},
                            "auth": {"type": "string"},
                            "requestSummary": {"type": "string"},
                            "responseSummary": {"type": "string"},
                        },
                    },
                },
                "techStack": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["layer", "choice", "reason"],
                        "properties": {
                            "layer": {"type": "string"},
                            "choice": {"type": "string"},
                            "reason": {"type": "string"},
                        },
                    },
                },
                "nonFunctional": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": [
                        "security",
                        "privacy",
                        "performance",
                        "accessibility",
                        "devices",
                    ],
                    "properties": {
                        "security": {"type": "array", "items": {"type": "string"}},
                        "privacy": {"type": "array", "items": {"type": "string"}},
                        "performance": {"type": "array", "items": {"type": "string"}},
                        "accessibility": {"type": "array", "items": {"type": "string"}},
                        "devices": {"type": "array", "items": {"type": "string"}},
                    },
                },
                "designGuide": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["mood", "fonts", "colors", "notes"],
                    "properties": {
                        "mood": {"type": "string"},
                        "fonts": {"type": "array", "items": {"type": "string"}},
                        "colors": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "additionalProperties": False,
                                "required": ["role", "name", "hex"],
                                "properties": {
                                    "role": {"type": "string"},
                                    "name": {"type": "string"},
                                    "hex": {"type": "string"},
                                },
                            },
                        },
                        "notes": {"type": "array", "items": {"type": "string"}},
                    },
                },
            },
        },
    }


def build_dev_pack_batch3_json_schema() -> dict:
    return {
        "name": "developer_pack_batch3",
        "strict": True,
        "schema": {
            "type": "object",
            "additionalProperties": False,
            "required": [
                "buildPlan",
                "testChecklist",
                "risksAndOpen",
                "traceability",
            ],
            "properties": {
                "buildPlan": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": [
                        "totalEffortWeeks",
                        "deadlineNote",
                        "feasibilityWarning",
                        "phases",
                    ],
                    "properties": {
                        "totalEffortWeeks": {"type": "string"},
                        "deadlineNote": {"type": "string"},
                        "feasibilityWarning": {"type": "string"},
                        "phases": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "additionalProperties": False,
                                "required": [
                                    "phase",
                                    "goal",
                                    "effortDays",
                                    "targetWindow",
                                    "tasks",
                                ],
                                "properties": {
                                    "phase": {"type": "string"},
                                    "goal": {"type": "string"},
                                    "effortDays": {"type": "string"},
                                    "targetWindow": {"type": "string"},
                                    "tasks": {
                                        "type": "array",
                                        "items": {"type": "string"},
                                    },
                                },
                            },
                        },
                    },
                },
                "testChecklist": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["area", "scenario", "expected"],
                        "properties": {
                            "area": {"type": "string"},
                            "scenario": {"type": "string"},
                            "expected": {"type": "string"},
                        },
                    },
                },
                "risksAndOpen": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": [
                        "risks",
                        "assumptions",
                        "dependencies",
                        "openQuestions",
                    ],
                    "properties": {
                        "risks": {"type": "array", "items": {"type": "string"}},
                        "assumptions": {"type": "array", "items": {"type": "string"}},
                        "dependencies": {"type": "array", "items": {"type": "string"}},
                        "openQuestions": {"type": "array", "items": {"type": "string"}},
                    },
                },
                "traceability": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": [
                            "requirementKey",
                            "requirementLabel",
                            "status",
                            "clientQuote",
                            "storyId",
                            "testSummary",
                        ],
                        "properties": {
                            "requirementKey": {"type": "string"},
                            "requirementLabel": {"type": "string"},
                            "status": {"type": "string"},
                            "clientQuote": {"type": "string"},
                            "storyId": {"type": "string"},
                            "testSummary": {"type": "string"},
                        },
                    },
                },
            },
        },
    }
