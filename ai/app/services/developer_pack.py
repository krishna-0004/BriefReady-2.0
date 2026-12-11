import json
import re
from app.config import Settings
from app.graph.normalizers import ensure_descriptive_value, is_bare_yes_no
from app.prompts import get_developer_pack_system_prompt
from app.schemas import (
    ArchitectureAndDesignLLMOutput,
    DeliveryAndTraceabilityLLMOutput,
    DevPackAcceptanceCriterion,
    DevPackBuildPlan,
    DevPackBusinessRule,
    DevPackDesignColor,
    DevPackDesignGuide,
    DevPackEndpoint,
    DevPackEntity,
    DeveloperPackRequest,
    DevPackNonFunctional,
    DevPackPhase,
    DevPackPriorities,
    DevPackRisksAndOpen,
    DevPackScreen,
    DevPackTechChoice,
    DevPackTestCheck,
    DevPackTraceabilityRow,
    DevPackUserFlow,
    DevPackUserStory,
    ProductAndFlowsLLMOutput,
    build_dev_pack_batch1_json_schema,
    build_dev_pack_batch2_json_schema,
    build_dev_pack_batch3_json_schema,
)
from app.services.groq_client import _call_groq_structured

ALL_SECTION_IDS: tuple[str, ...] = (
    "user_stories",
    "priorities",
    "user_flows",
    "screens",
    "business_rules",
    "data_model",
    "api_endpoints",
    "tech_stack",
    "non_functional",
    "design_guide",
    "build_plan",
    "test_checklist",
    "risks_and_open",
    "traceability",
)


def _norm(value: str) -> str:
    return " ".join(str(value or "").strip().split())


def _is_dynamic_or_data_backed(payload: DeveloperPackRequest) -> bool:
    if payload.projectType in ("mobile_app", "web_app", "ai_agent", "ecommerce", "api"):
        return True
    haystack = " ".join(
        f"{r.key} {r.label} {r.value} {r.group}" for r in payload.confirmedRequirements
    ).lower()
    return any(
        tok in haystack
        for tok in (
            "booking",
            "appointment",
            "form",
            "order",
            "cart",
            "checkout",
            "account",
            "login",
            "auth",
            "database",
            "api",
            "webhook",
            "whatsapp",
            "email",
            "sms",
            "payment",
            "slot",
            "track",
            "admin",
            "dashboard",
            "search",
            "filter",
            "menu",
            "catalog",
            "agent",
        )
    )


def select_relevant_sections(payload: DeveloperPackRequest) -> list[str]:
    has_ui = not (
        payload.projectType == "api"
        and not any(
            r.group in ("pages_or_screens", "design")
            for r in payload.confirmedRequirements
        )
    )
    dynamic = _is_dynamic_or_data_backed(payload)
    has_rules = bool(payload.exclusions) or any(
        r.group in ("user_flow", "features", "budget", "deadline", "acceptance")
        or "rule" in r.key
        or "slot" in r.value.lower()
        or "only" in r.value.lower()
        or "no " in r.value.lower()
        for r in payload.confirmedRequirements
    )

    sections = ["user_stories", "priorities"]
    if dynamic or any(
        r.group in ("user_flow", "features") for r in payload.confirmedRequirements
    ):
        sections.append("user_flows")
    if has_ui:
        sections.append("screens")
    if has_rules:
        sections.append("business_rules")
    if dynamic:
        sections.extend(["data_model", "api_endpoints"])
    sections.extend(["tech_stack", "non_functional"])
    if has_ui or payload.palettes or any(
        r.group == "design" for r in payload.confirmedRequirements
    ):
        sections.append("design_guide")
    sections.extend(["build_plan", "test_checklist", "risks_and_open", "traceability"])
    return sections


def _build_quote_lookup(payload: DeveloperPackRequest) -> tuple[dict[str, str], set[str]]:
    by_key: dict[str, str] = {}
    valid_quotes: set[str] = set()
    for item in [*payload.confirmedRequirements, *payload.exclusions]:
        quote = _norm(item.quote)
        if quote:
            by_key[item.key] = quote
            valid_quotes.add(quote)
    return by_key, valid_quotes


def _verified_quote(
    candidate: str,
    req_key: str,
    by_key: dict[str, str],
    valid_quotes: set[str],
) -> str:
    cleaned = _norm(candidate)
    if req_key and req_key in by_key:
        if cleaned and cleaned in valid_quotes and cleaned == by_key[req_key]:
            return cleaned
        return by_key[req_key]
    if cleaned and cleaned in valid_quotes:
        return cleaned
    return ""


def _safe_text(value: str, fallback: str) -> str:
    cleaned = _norm(value)
    if not cleaned or is_bare_yes_no(cleaned):
        return fallback
    return ensure_descriptive_value(value=cleaned, label=fallback, status="confirmed")


def _strip_fabricated_dates(window: str, has_confirmed_deadline: bool) -> str:
    cleaned = _norm(window)
    if has_confirmed_deadline or not cleaned:
        return cleaned or "Sequence TBD"
    if re.search(
        r"\b(20\d{2}-\d{2}-\d{2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b",
        cleaned,
        re.IGNORECASE,
    ):
        return "Relative phase (calendar date unconfirmed)"
    return cleaned


def _format_batch_prompt(payload: DeveloperPackRequest) -> str:
    confirmed = [
        {
            "key": r.key,
            "label": r.label,
            "group": r.group,
            "value": r.value,
            "quote": r.quote,
        }
        for r in payload.confirmedRequirements
    ]
    suggested = [
        {
            "key": r.key,
            "label": r.label,
            "group": r.group,
            "value": r.value,
        }
        for r in payload.suggestedRequirements
    ]
    exclusions = [
        {
            "key": r.key,
            "label": r.label,
            "value": r.value,
            "quote": r.quote,
        }
        for r in payload.exclusions
    ]
    open_q = [
        {"question": q.question, "why": q.why, "impact": q.impact}
        for q in payload.openQuestions
    ]
    palettes = [p.model_dump(mode="json") for p in payload.palettes]
    compact = {
        "batch": payload.batch,
        "project": {
            "id": payload.projectId,
            "name": payload.projectName,
            "clientName": payload.clientName or "Unconfirmed",
            "projectType": payload.projectType,
            "summary": payload.summary,
            "briefVersion": payload.briefVersion,
        },
        "recommendedSections": select_relevant_sections(payload),
        "confirmedRequirements": confirmed,
        "suggestedRequirements": suggested,
        "exclusions": exclusions,
        "openQuestions": open_q,
        "palettes": palettes,
        "constraints": payload.constraints.model_dump(mode="json"),
        "storyRefs": [s.model_dump(mode="json") for s in payload.storyRefs],
    }
    return json.dumps(compact, ensure_ascii=False)


def _split_items(text: str) -> list[str]:
    raw = re.split(r"[,;/\n]+|\band\b", str(text or ""), flags=re.IGNORECASE)
    out = []
    seen = set()
    for part in raw:
        cleaned = _norm(part).strip(" .:-")
        if len(cleaned) >= 2 and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            out.append(cleaned)
    return out


def _build_mock_batch1(payload: DeveloperPackRequest) -> ProductAndFlowsLLMOutput:
    sections = select_relevant_sections(payload)
    confirmed = payload.confirmedRequirements
    stories: list[DevPackUserStory] = []

    for idx, req in enumerate(confirmed[:14], start=1):
        priority = (
            "must"
            if req.group in ("features", "user_flow", "pages_or_screens", "goal_and_users")
            else "should"
        )
        actor = (
            "an end user"
            if req.group not in ("support_and_maintenance", "acceptance")
            else "the project stakeholder"
        )
        stories.append(
            DevPackUserStory(
                id=f"US-{idx}",
                story=f"As {actor}, I want {req.label.lower()} ({req.value}) so the agreed requirement is met.",
                priority=priority,
                requirementKey=req.key,
                clientQuote=_norm(req.quote),
                acceptanceCriteria=[
                    DevPackAcceptanceCriterion(
                        given=f"the user accesses the workflow for {req.label.lower()}",
                        when=f"they exercise or verify '{req.value}'",
                        then=f"the system fulfills '{req.value}' reliably and confirms success",
                    ),
                    DevPackAcceptanceCriterion(
                        given=f"invalid or conflicting input is supplied to {req.label.lower()}",
                        when="validation checks run before saving or completing the action",
                        then="the action is rejected clearly without partial or corrupted state",
                    ),
                ],
            )
        )

    if not stories:
        stories.append(
            DevPackUserStory(
                id="US-1",
                story=f"As a user of {payload.projectName}, I want core confirmed scope delivered cleanly once confirmed.",
                priority="must",
                requirementKey="scope_pending",
                clientQuote="",
                acceptanceCriteria=[
                    DevPackAcceptanceCriterion(
                        given="confirmed scope items are recorded",
                        when="the user opens the primary entry screen or endpoint",
                        then="confirmed content and actions render without errors",
                    )
                ],
            )
        )

    must = [f"{r.label}: {r.value} [{r.key}]" for r in confirmed if r.group not in ("design", "support_and_maintenance")][:10]
    if not must:
        must = [f"{r.label}: {r.value} [{r.key}]" for r in confirmed[:6]]
    should = [f"{r.label}: {r.value} [{r.key}]" for r in confirmed if r.group in ("design", "support_and_maintenance")][:6]
    optional = [f"[Suggested - unconfirmed] {s.label}: {s.value}" for s in payload.suggestedRequirements[:6]]

    flows: list[DevPackUserFlow] = []
    if "user_flows" in sections:
        flow_reqs = [r for r in confirmed if r.group in ("user_flow", "features", "integrations")]
        if flow_reqs:
            steps = [f"{r.label}: {r.value}" for r in flow_reqs[:5]]
            flows.append(
                DevPackUserFlow(
                    name=f"Primary {payload.projectName} flow",
                    trigger="User starts the primary action from the landing view or home screen",
                    steps=steps,
                    errorsAndEdgeCases=[
                        "Validation error: missing required input shows inline field feedback and preserves entered data.",
                        "Duplicate/conflict protection: concurrent or invalid submissions are blocked cleanly.",
                        "Network or integration timeout: show recoverable retry state and log server error without crashing.",
                    ],
                )
            )
        if any(r.group == "integrations" or "notification" in r.key or "whatsapp" in r.value.lower() or "email" in r.value.lower() for r in confirmed):
            flows.append(
                DevPackUserFlow(
                    name="Confirmation & alert dispatch flow",
                    trigger="Primary submission completes and commits cleanly",
                    steps=[
                        "Persist submission with timestamp and status.",
                        "Trigger configured client/staff notification channel.",
                        "Display confirmation reference in UI.",
                    ],
                    errorsAndEdgeCases=[
                        "Notification provider failure: do not roll back saved record; queue retry and surface fallback contact info.",
                    ],
                )
            )

    screens: list[DevPackScreen] = []
    if "screens" in sections:
        page_reqs = [r for r in confirmed if r.group == "pages_or_screens"]
        screen_names: list[str] = []
        for req in page_reqs:
            for item in _split_items(req.value):
                if len(item) <= 42 and item not in screen_names:
                    screen_names.append(item.title() if item.islower() else item)
        if not screen_names:
            if payload.projectType == "mobile_app":
                screen_names = ["Home / Browse", "Item Detail", "Primary Action / Checkout", "Status / Profile"]
            elif payload.projectType == "ai_agent":
                screen_names = ["Agent Workspace / Chat", "History & Run Details", "Settings"]
            else:
                screen_names = ["Home Overview", "Primary Workflow / Details", "Contact / Support"]

        for name in screen_names[:8]:
            screens.append(
                DevPackScreen(
                    name=name,
                    purpose=f"Serve the '{name}' section of {payload.projectName}.",
                    content=[
                        "Confirmed headings, copy, and primary status feedback.",
                        "Relevant actions linked to confirmed requirements.",
                    ],
                    actions=["Primary CTA for confirmed workflow", "Navigation to adjacent screens"],
                    emptyState="Show a clear onboarding prompt or informational message when no records are present yet.",
                    errorState="Display non-technical retry prompt while preserving user form inputs.",
                )
            )

    business_rules: list[DevPackBusinessRule] = []
    for req in confirmed:
        low = f"{req.key} {req.label} {req.value}".lower()
        if (
            "rule" in req.key
            or "no two" in low
            or "double" in low
            or "only " in low
            or "must " in low
            or "limit" in low
            or "slot" in low
            or "validation" in low
            or req.group in ("budget", "deadline", "acceptance")
        ):
            business_rules.append(
                DevPackBusinessRule(
                    rule=f"{req.label}: {req.value}",
                    validation=f"Enforce rule '{req.value}' programmatically and verify before saving or sign-off.",
                    requirementKey=req.key,
                    clientQuote=_norm(req.quote),
                )
            )
    for exc in payload.exclusions:
        business_rules.append(
            DevPackBusinessRule(
                rule=f"Out of scope: {exc.label} ({exc.value})",
                validation=f"Do not implement or expose '{exc.label}' functionality in deliverables.",
                requirementKey=exc.key,
                clientQuote=_norm(exc.quote),
            )
        )

    return ProductAndFlowsLLMOutput(
        includedSections=sections,
        userStories=stories,
        priorities=DevPackPriorities(must=must, should=should, optional=optional),
        userFlows=flows,
        screens=screens,
        businessRules=business_rules,
    )


def _build_mock_batch2(payload: DeveloperPackRequest) -> ArchitectureAndDesignLLMOutput:
    sections = select_relevant_sections(payload)
    dynamic = "data_model" in sections
    confirmed = payload.confirmedRequirements
    ptype = payload.projectType

    data_model: list[DevPackEntity] = []
    api_endpoints: list[DevPackEndpoint] = []

    if dynamic:
        if ptype == "mobile_app":
            data_model.extend(
                [
                    DevPackEntity(
                        entity="UserProfile",
                        purpose="Store end-user identity, delivery/contact info, and preferences.",
                        fields=["id", "name", "phone_or_email", "created_at"],
                        relationships=["1-to-many with PrimaryOrderOrRecord"],
                    ),
                    DevPackEntity(
                        entity="CatalogItem",
                        purpose="Represent browsable offerings, pricing, and availability.",
                        fields=["id", "title", "category", "price_minor_units", "is_available"],
                        relationships=["Referenced by OrderLineItem"],
                    ),
                    DevPackEntity(
                        entity="PrimaryRecord",
                        purpose="Track active user transactions, statuses, and timestamps.",
                        fields=["id", "user_id", "status", "total_minor_units", "scheduled_or_eta", "created_at"],
                        relationships=["Belongs to UserProfile"],
                    ),
                ]
            )
            api_endpoints.extend(
                [
                    DevPackEndpoint(
                        method="GET",
                        path="/api/catalog",
                        purpose="List available items and categories with filters.",
                        auth="Public / Authenticated token",
                        requestSummary="Query params for category, search, pagination",
                        responseSummary="200 JSON list of available items and prices",
                    ),
                    DevPackEndpoint(
                        method="POST",
                        path="/api/orders",
                        purpose="Create and validate a confirmed user submission or order.",
                        auth="Authenticated user",
                        requestSummary="Selected items, validated quantities, user contact/address",
                        responseSummary="201 Created record reference and status",
                    ),
                    DevPackEndpoint(
                        method="GET",
                        path="/api/orders/:id",
                        purpose="Fetch live status and timeline details for a submitted record.",
                        auth="Record owner or staff",
                        requestSummary="Record ID path parameter",
                        responseSummary="200 Status, items, and update timestamps",
                    ),
                ]
            )
        else:
            data_model.extend(
                [
                    DevPackEntity(
                        entity="SubmissionRecord",
                        purpose="Persist confirmed requests, bookings, or inquiries with validation locks.",
                        fields=["id", "requester_name", "contact_info", "requested_slot_or_topic", "status", "created_at"],
                        relationships=["Optional reference to ServiceOrOffering"],
                    ),
                    DevPackEntity(
                        entity="ContentOrCatalogItem",
                        purpose="Manage structured page offerings or service metadata.",
                        fields=["id", "slug", "title", "summary", "sort_order"],
                        relationships=["Displayed in UI views"],
                    ),
                ]
            )
            api_endpoints.extend(
                [
                    DevPackEndpoint(
                        method="GET",
                        path="/api/items",
                        purpose="Retrieve published catalog or availability items.",
                        auth="Public",
                        requestSummary="Optional filter query parameters",
                        responseSummary="200 JSON array of items",
                    ),
                    DevPackEndpoint(
                        method="POST",
                        path="/api/submissions",
                        purpose="Validate rules and persist a new request or booking.",
                        auth="Rate-limited public or authenticated",
                        requestSummary="Validated contact fields and chosen slot/options",
                        responseSummary="201 Confirmation ID, or 409 on rule conflict",
                    ),
                ]
            )

    if ptype == "mobile_app":
        tech_stack = [
            DevPackTechChoice(layer="Mobile Client", choice="[Suggested] React Native (Expo)", reason="Single codebase targeting iOS/Android mobile screens with fast iteration."),
            DevPackTechChoice(layer="Backend API", choice="[Suggested] Node.js + REST/JSON", reason="Simple request validation, transactional order/booking rules, and integration hooks."),
            DevPackTechChoice(layer="Database", choice="[Suggested] PostgreSQL", reason="ACID transactions for uniqueness, pricing, and status tracking."),
        ]
    elif ptype == "ai_agent":
        tech_stack = [
            DevPackTechChoice(layer="Agent Runtime", choice="[Suggested] Python + FastAPI + Pydantic", reason="Strict JSON schema validation and predictable tool orchestration."),
            DevPackTechChoice(layer="State & Store", choice="[Suggested] PostgreSQL", reason="Structured audit trail for agent runs and user state."),
            DevPackTechChoice(layer="UI", choice="[Suggested] React web workspace", reason="Responsive status stream and review controls."),
        ]
    else:
        tech_stack = [
            DevPackTechChoice(layer="Frontend", choice="[Suggested] React + Tailwind CSS (responsive web)", reason="Accessible responsive pages and reusable component layout."),
            DevPackTechChoice(layer="Backend & Validation", choice="[Suggested] Node.js + Express / REST API" if dynamic else "[Suggested] Static hosting / lightweight form handler", reason="Clean validation of submissions and integrations." if dynamic else "Minimal operational overhead matching simple site scope."),
            DevPackTechChoice(layer="Database", choice="[Suggested] PostgreSQL or MongoDB" if dynamic else "[Suggested] None required for static content", reason="Atomic checks for rule enforcement." if dynamic else "Avoid unnecessary database complexity."),
        ]

    device_list = [r.value for r in confirmed if "device" in r.key or "platform" in r.key or "mobile" in r.value.lower()]
    if not device_list:
        device_list = (
            ["iOS and Android responsive mobile layouts [Suggested baseline]."]
            if ptype == "mobile_app"
            else ["Desktop and mobile responsive viewports [Suggested baseline]."]
        )

    colors: list[DevPackDesignColor] = []
    roles = ["Primary", "Secondary / Surface", "Accent", "Neutral Text"]
    for pal in payload.palettes:
        for i, hex_code in enumerate(pal.hexCodes[:4]):
            name = pal.colorNames[i] if i < len(pal.colorNames) else hex_code
            role = roles[i] if i < len(roles) else f"Color {i + 1}"
            colors.append(DevPackDesignColor(role=role, name=name, hex=hex_code))

    if not colors:
        design_vals = [r.value for r in confirmed if r.group == "design"]
        if design_vals:
            colors.append(
                DevPackDesignColor(
                    role="Client direction",
                    name="; ".join(design_vals[:2]),
                    hex="TBD — confirm exact hex codes",
                )
            )

    mood_vals = [r.value for r in confirmed if "feel" in r.key or "mood" in r.key or "design" in r.key]
    design_guide = DevPackDesignGuide(
        mood="; ".join(mood_vals) if mood_vals else "Clean, readable layout matching confirmed brand tone.",
        fonts=["[Suggested] System UI sans-serif / Noto Sans for multi-script INR & Devanagari legibility"],
        colors=colors,
        notes=[
            "Only client-confirmed palettes are locked; mark any unfilled swatch hexes as To be confirmed before visual QA.",
        ],
    )

    non_functional = DevPackNonFunctional(
        security=[
            "Validate and sanitize all user inputs server-side; enforce HTTPS in production.",
            "Protect admin/staff actions with authenticated sessions and least-privilege checks." if dynamic else "Use secure HTTP headers and CSP on hosted assets.",
        ],
        privacy=[
            "Collect only user data strictly required for confirmed workflows.",
            "Keep personal contact details out of public responses and application logs.",
        ],
        performance=[
            "Target fast first contentful paint on mobile connections and compressed static media.",
            "Return API/action validation feedback promptly without blocking UI state." if dynamic else "Serve optimized static assets via CDN caching.",
        ],
        accessibility=[
            "WCAG AA color contrast on buttons, links, and status indicators.",
            "Full keyboard focus states, semantic headings, and readable form labels.",
        ],
        devices=device_list,
    )

    return ArchitectureAndDesignLLMOutput(
        dataModel=data_model,
        apiEndpoints=api_endpoints,
        techStack=tech_stack,
        nonFunctional=non_functional,
        designGuide=design_guide,
    )


def _build_mock_batch3(payload: DeveloperPackRequest) -> DeliveryAndTraceabilityLLMOutput:
    has_deadline = bool(_norm(payload.constraints.deadlineText))
    n_reqs = max(len(payload.confirmedRequirements), 1)
    est_weeks = max(2, min(12, 1 + (n_reqs + 2) // 3))

    phases = [
        DevPackPhase(
            phase="Phase 1: Foundation & Setup",
            goal="Project setup, data/content structure, and base design tokens.",
            effortDays="2-3 days",
            targetWindow="Before target week 1 end" if not has_deadline else f"Early milestone toward {payload.constraints.deadlineText}",
            tasks=[
                "Initialize repository structure and typography/color tokens.",
                "Define schema/validation rules and error/empty UI states.",
            ],
        ),
        DevPackPhase(
            phase="Phase 2: Core Confirmed Scope",
            goal="Implement primary user flows, screens, and business rules.",
            effortDays=f"{max(3, n_reqs)} days",
            targetWindow="Week 2" if not has_deadline else f"Mid-point before {payload.constraints.deadlineText}",
            tasks=[
                f"Build confirmed requirements ({len(payload.confirmedRequirements)} items).",
                "Enforce confirmed business rules and exclusions cleanly.",
            ],
        ),
        DevPackPhase(
            phase="Phase 3: QA, Acceptance & Handover",
            goal="Run test checklist, stakeholder review, and launch handover.",
            effortDays="2-3 days",
            targetWindow=f"By {payload.constraints.deadlineText}" if has_deadline else f"Week {est_weeks}",
            tasks=[
                payload.constraints.acceptance or "Run client walkthrough and verify confirmed acceptance checks.",
                payload.constraints.support or "Confirm post-launch handover and support terms.",
            ],
        ),
    ]

    test_checklist: list[DevPackTestCheck] = []
    for req in payload.confirmedRequirements[:10]:
        test_checklist.append(
            DevPackTestCheck(
                area=req.label,
                scenario=f"Verify '{req.value}' under valid and edge-case inputs.",
                expected=f"Matches confirmed requirement ({req.value}) with clear feedback and no silent errors.",
            )
        )
    if not test_checklist:
        test_checklist.append(
            DevPackTestCheck(
                area="Core Smoke Test",
                scenario="Load primary entry view across mobile and desktop viewports.",
                expected="Clean layout, readable copy, zero console or server errors.",
            )
        )
    for exc in payload.exclusions:
        test_checklist.append(
            DevPackTestCheck(
                area=f"Exclusion check: {exc.label}",
                scenario=f"Inspect navigation, screens, and API surface for excluded capability ({exc.value}).",
                expected="Feature is absent and not reachable.",
            )
        )

    story_by_key = {s.requirementKey: s.id for s in payload.storyRefs if s.requirementKey}
    fallback_story_id = payload.storyRefs[0].id if payload.storyRefs else "US-1"

    traceability: list[DevPackTraceabilityRow] = []
    for req in payload.confirmedRequirements:
        sid = story_by_key.get(req.key, fallback_story_id)
        traceability.append(
            DevPackTraceabilityRow(
                requirementKey=req.key,
                requirementLabel=req.label,
                status="Client confirmed",
                clientQuote=_norm(req.quote),
                storyId=sid,
                testSummary=f"Verify {req.label.lower()} ({req.value}) meets Given/When/Then criteria.",
            )
        )
    for exc in payload.exclusions:
        traceability.append(
            DevPackTraceabilityRow(
                requirementKey=exc.key,
                requirementLabel=exc.label,
                status="Not included",
                clientQuote=_norm(exc.quote),
                storyId="Excluded",
                testSummary=f"Confirm '{exc.label}' is omitted from build deliverables.",
            )
        )

    risks: list[str] = []
    if payload.constraints.feasibilityWarning:
        risks.append(payload.constraints.feasibilityWarning)
    if not _norm(payload.constraints.budget):
        risks.append("Budget is not confirmed; scope trade-offs cannot be costed accurately yet.")
    if not has_deadline:
        risks.append("Go-live deadline is not confirmed; calendar target dates remain unscheduled.")
    if payload.openQuestions:
        risks.append(f"{len(payload.openQuestions)} open client question(s) may affect edge cases or design sign-off.")
    if not risks:
        risks.append("Verify final copy, credentials, and environment access prior to QA sign-off.")

    assumptions = [
        "All client-provided content, branding assets, and third-party credentials will be shared before launch QA.",
        "Technical choices marked [Suggested] require team/stakeholder confirmation before provisioning.",
    ]
    dependencies = [
        r.value for r in payload.confirmedRequirements if r.group == "integrations"
    ] or ["No third-party integrations confirmed yet."]
    open_q_lines = [
        f"{q.question}" + (f" (Why: {q.why})" if q.why else "")
        for q in payload.openQuestions
    ]

    return DeliveryAndTraceabilityLLMOutput(
        buildPlan=DevPackBuildPlan(
            totalEffortWeeks=f"~{est_weeks} weeks (indicative)",
            deadlineNote=(
                f"Targeted against confirmed deadline: {payload.constraints.deadlineText}."
                if has_deadline
                else "No calendar deadline confirmed; phases use relative week estimates."
            ),
            feasibilityWarning=_norm(payload.constraints.feasibilityWarning),
            phases=phases,
        ),
        testChecklist=test_checklist,
        risksAndOpen=DevPackRisksAndOpen(
            risks=risks,
            assumptions=assumptions,
            dependencies=dependencies,
            openQuestions=open_q_lines,
        ),
        traceability=traceability,
    )


def _sanitize_batch1(
    output: ProductAndFlowsLLMOutput, payload: DeveloperPackRequest
) -> ProductAndFlowsLLMOutput:
    by_key, valid_quotes = _build_quote_lookup(payload)
    valid_section_ids = set(ALL_SECTION_IDS)
    included = [s for s in output.includedSections if s in valid_section_ids]
    if not included:
        included = select_relevant_sections(payload)

    clean_stories: list[DevPackUserStory] = []
    for idx, story in enumerate(output.userStories, start=1):
        sid = _norm(story.id) or f"US-{idx}"
        quote = _verified_quote(story.clientQuote, story.requirementKey, by_key, valid_quotes)
        acs = [
            DevPackAcceptanceCriterion(
                given=_safe_text(ac.given, "the user starts the confirmed action"),
                when=_safe_text(ac.when, "the action is executed"),
                then=_safe_text(ac.then, "the confirmed result is displayed cleanly"),
            )
            for ac in story.acceptanceCriteria
        ] or [
            DevPackAcceptanceCriterion(
                given="confirmed inputs are provided",
                when="the user completes the workflow",
                then="the system saves and confirms the result",
            )
        ]
        clean_stories.append(
            DevPackUserStory(
                id=sid,
                story=_safe_text(story.story, f"Deliver {story.requirementKey or sid}."),
                priority=story.priority,
                requirementKey=_norm(story.requirementKey),
                clientQuote=quote,
                acceptanceCriteria=acs,
            )
        )

    clean_rules: list[DevPackBusinessRule] = []
    for rule in output.businessRules:
        quote = _verified_quote(rule.clientQuote, rule.requirementKey, by_key, valid_quotes)
        clean_rules.append(
            DevPackBusinessRule(
                rule=_safe_text(rule.rule, "Confirmed rule"),
                validation=_safe_text(rule.validation, "Validate before persisting record."),
                requirementKey=_norm(rule.requirementKey),
                clientQuote=quote,
            )
        )

    clean_screens = [
        DevPackScreen(
            name=_norm(s.name) or "Screen",
            purpose=_safe_text(s.purpose, "Serve confirmed user workflow."),
            content=[_norm(c) for c in s.content if _norm(c)],
            actions=[_norm(a) for a in s.actions if _norm(a)],
            emptyState=_safe_text(s.emptyState, "Show helpful empty-state guidance."),
            errorState=_safe_text(s.errorState, "Show clear error and retry option."),
        )
        for s in output.screens
    ]

    clean_flows = [
        DevPackUserFlow(
            name=_norm(f.name) or "User flow",
            trigger=_safe_text(f.trigger, "User initiates action"),
            steps=[_norm(s) for s in f.steps if _norm(s)],
            errorsAndEdgeCases=[_norm(e) for e in f.errorsAndEdgeCases if _norm(e)],
        )
        for f in output.userFlows
    ]

    return ProductAndFlowsLLMOutput(
        includedSections=included,
        userStories=clean_stories,
        priorities=output.priorities,
        userFlows=clean_flows,
        screens=clean_screens,
        businessRules=clean_rules,
    )


def _sanitize_batch2(
    output: ArchitectureAndDesignLLMOutput, payload: DeveloperPackRequest
) -> ArchitectureAndDesignLLMOutput:
    colors = list(output.designGuide.colors)
    if not colors and payload.palettes:
        roles = ["Primary", "Secondary", "Accent", "Neutral"]
        for pal in payload.palettes:
            for i, hex_code in enumerate(pal.hexCodes[:4]):
                name = pal.colorNames[i] if i < len(pal.colorNames) else hex_code
                colors.append(
                    DevPackDesignColor(
                        role=roles[i] if i < len(roles) else f"Color {i + 1}",
                        name=name,
                        hex=hex_code,
                    )
                )

    tech_stack = [
        DevPackTechChoice(
            layer=_norm(t.layer) or "Stack",
            choice=t.choice if "suggest" in t.choice.lower() else f"[Suggested] {_norm(t.choice)}",
            reason=_safe_text(t.reason, "Selected to fit confirmed project scope cleanly."),
        )
        for t in output.techStack
    ]

    return ArchitectureAndDesignLLMOutput(
        dataModel=output.dataModel,
        apiEndpoints=output.apiEndpoints,
        techStack=tech_stack,
        nonFunctional=output.nonFunctional,
        designGuide=DevPackDesignGuide(
            mood=_norm(output.designGuide.mood),
            fonts=output.designGuide.fonts,
            colors=colors,
            notes=output.designGuide.notes,
        ),
    )


def _sanitize_batch3(
    output: DeliveryAndTraceabilityLLMOutput, payload: DeveloperPackRequest
) -> DeliveryAndTraceabilityLLMOutput:
    by_key, valid_quotes = _build_quote_lookup(payload)
    has_deadline = bool(_norm(payload.constraints.deadlineText))

    phases = [
        DevPackPhase(
            phase=_norm(p.phase) or "Build Phase",
            goal=_safe_text(p.goal, "Deliver confirmed milestone scope."),
            effortDays=_safe_text(p.effortDays, "2-4 days"),
            targetWindow=_strip_fabricated_dates(p.targetWindow, has_deadline),
            tasks=[_norm(t) for t in p.tasks if _norm(t)],
        )
        for p in output.buildPlan.phases
    ]

    warning = _norm(output.buildPlan.feasibilityWarning) or _norm(
        payload.constraints.feasibilityWarning
    )
    deadline_note = _norm(output.buildPlan.deadlineNote)
    if not has_deadline and re.search(
        r"\b(20\d{2}-\d{2}-\d{2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b",
        deadline_note,
        re.IGNORECASE,
    ):
        deadline_note = "No calendar deadline confirmed; phases use relative week estimates."

    story_by_key = {s.requirementKey: s.id for s in payload.storyRefs if s.requirementKey}
    seen_keys: set[str] = set()
    clean_trace: list[DevPackTraceabilityRow] = []
    for row in output.traceability:
        key = _norm(row.requirementKey)
        quote = _verified_quote(row.clientQuote, key, by_key, valid_quotes)
        sid = _norm(row.storyId) or story_by_key.get(key, "—")
        seen_keys.add(key)
        clean_trace.append(
            DevPackTraceabilityRow(
                requirementKey=key,
                requirementLabel=_norm(row.requirementLabel) or key,
                status=_norm(row.status) or "Client confirmed",
                clientQuote=quote,
                storyId=sid,
                testSummary=_safe_text(row.testSummary, f"Verify {row.requirementLabel or key}."),
            )
        )

    for req in payload.confirmedRequirements:
        if req.key not in seen_keys:
            clean_trace.append(
                DevPackTraceabilityRow(
                    requirementKey=req.key,
                    requirementLabel=req.label,
                    status="Client confirmed",
                    clientQuote=_norm(req.quote),
                    storyId=story_by_key.get(req.key, "US-1"),
                    testSummary=f"Verify {req.label.lower()} ({req.value}).",
                )
            )

    return DeliveryAndTraceabilityLLMOutput(
        buildPlan=DevPackBuildPlan(
            totalEffortWeeks=_norm(output.buildPlan.totalEffortWeeks),
            deadlineNote=deadline_note,
            feasibilityWarning=warning,
            phases=phases,
        ),
        testChecklist=output.testChecklist,
        risksAndOpen=output.risksAndOpen,
        traceability=clean_trace,
    )


def generate_developer_pack_batch(
    payload: DeveloperPackRequest,
    settings: Settings,
    client_factory=None,
):
    if settings.llm_mode != "live":
        if payload.batch == "product_and_flows":
            return {"productAndFlows": _sanitize_batch1(_build_mock_batch1(payload), payload)}
        if payload.batch == "architecture_and_design":
            return {"architectureAndDesign": _sanitize_batch2(_build_mock_batch2(payload), payload)}
        return {"deliveryAndTraceability": _sanitize_batch3(_build_mock_batch3(payload), payload)}

    system_prompt = get_developer_pack_system_prompt()
    user_prompt = _format_batch_prompt(payload)

    if payload.batch == "product_and_flows":
        raw = _call_groq_structured(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            json_schema=build_dev_pack_batch1_json_schema(),
            response_model=ProductAndFlowsLLMOutput,
            settings=settings,
            client_factory=client_factory,
        )
        return {"productAndFlows": _sanitize_batch1(raw, payload)}

    if payload.batch == "architecture_and_design":
        raw = _call_groq_structured(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            json_schema=build_dev_pack_batch2_json_schema(),
            response_model=ArchitectureAndDesignLLMOutput,
            settings=settings,
            client_factory=client_factory,
        )
        return {"architectureAndDesign": _sanitize_batch2(raw, payload)}

    raw = _call_groq_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        json_schema=build_dev_pack_batch3_json_schema(),
        response_model=DeliveryAndTraceabilityLLMOutput,
        settings=settings,
        client_factory=client_factory,
    )
    return {"deliveryAndTraceability": _sanitize_batch3(raw, payload)}
