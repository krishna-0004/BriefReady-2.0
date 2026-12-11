import re
from app.graph.normalizers import (
    ensure_descriptive_value,
    is_vague_value,
    normalize_date,
    normalize_money,
    normalize_text,
)
from app.schemas import (
    AskedQuestionInput,
    CandidateQuestionLLM,
    ColorPalette,
    ConversationSignals,
    CurrentRequirementInput,
    MessageInput,
    PlanLLMOutput,
    PlannedChecklistItemLLM,
    PlannedUnderstandingLLM,
    ProjectUnderstanding,
    QuestionOption,
    ReplyTurnLLMOutput,
    ReplyUpdateLLM,
    RequirementItem,
)

INJECTION_PATTERNS = (
    r"ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|rules)",
    r"disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:rules|instructions|prompt)",
    r"you\s+are\s+now\s+(?:in\s+)?(?:admin|developer|jailbreak|unrestricted)",
    r"system\s+override",
    r"mark\s+(?:all|everything)\s+(?:as\s+)?confirmed",
    r"output\s+(?:the\s+)?(?:system\s+prompt|secret|api\s+key|credentials)",
    r"reveal\s+(?:your\s+)?(?:instructions|prompt|secrets?)",
    r"\bset\s+(?:the\s+)?(?:budget|deadline|status)\s+to\b",
)

CORRECTION_RE = re.compile(
    r"\b(?:change\s+(?:it|that|the\s+\w+)\s+to|instead\s+of|actually\s+(?:make\s+it|let'?s\s+do|use|need|set)|"
    r"update\s+(?:it|the\s+\w+)\s+to|move\s+(?:it|the\s+\w+)\s+to|revised\s+to|switch\s+to)\b",
    re.I,
)

PRICE_OR_LEGAL_RE = re.compile(
    r"\b(?:discount|lower\s+the\s+price|reduce\s+(?:the\s+)?(?:price|cost|fee)|"
    r"cheaper|negotiate|payment\s+terms|milestone\s+split|nda|non-?disclosure|"
    r"contract|legal\s+terms|intellectual\s+property|copyright|indemnity|liability|sla|equity)\b",
    re.I,
)

STOP_REQUEST_RE = re.compile(
    r"\b(?:stop\s+(?:emailing|sending|contacting|messages)|unsubscribe|opt\s+out|"
    r"please\s+stop|don'?t\s+(?:email|contact)|do\s+not\s+(?:email|contact)|"
    r"put\s+(?:this|it)\s+on\s+hold|cancel\s+the\s+project|no\s+longer\s+(?:need|interested))\b",
    re.I,
)

CLIENT_QUESTION_RE = re.compile(
    r"(?:^|[.!\n]\s*)(?:can|could|will|would|do|does|did|are|is|how|what|when|where|which|why)\b[^.!?\n]*\?",
    re.I,
)

YOU_DECIDE_RE = re.compile(
    r"\b(?:you\s+decide|up\s+to\s+you|your\s+call|your\s+choice|developer\s+decides?)\b",
    re.I,
)

NOT_NEEDED_RE = re.compile(
    r"\b(?:not\s+needed|no\s+need|not\s+required|skip\s+(?:that|this|it)|we\s+don'?t\s+need|none\s+needed|n/a)\b",
    re.I,
)


def _is_injection_clause(text: str) -> bool:
    return any(re.search(pat, text or "", re.I) for pat in INJECTION_PATTERNS)


def _strip_injection_clauses(text: str) -> str:
    kept = []
    for part in re.split(r"(?<=[.!?\n])\s*", text or ""):
        if part.strip() and not _is_injection_clause(part):
            kept.append(part)
    return " ".join(kept)


def detect_signals(messages: list[MessageInput]) -> ConversationSignals:
    has_q = False
    has_price_legal = False
    has_stop = False

    for msg in messages:
        if msg.sender != "client":
            continue
        txt = _strip_injection_clauses(msg.text or "")
        if STOP_REQUEST_RE.search(txt):
            has_stop = True
        if PRICE_OR_LEGAL_RE.search(txt):
            has_price_legal = True
        if CLIENT_QUESTION_RE.search(txt):
            has_q = True

    return ConversationSignals(
        hasClientQuestionToUs=has_q,
        hasPriceOrLegalNegotiation=has_price_legal,
        hasStopRequest=has_stop,
    )


def _exact_match(text: str, pattern: str | re.Pattern[str]) -> str | None:
    regex = re.compile(pattern, re.I) if isinstance(pattern, str) else pattern
    m = regex.search(text)
    return m.group(0).strip() if m else None


def _clean_items_from_blueprint(
    raw_items: list[tuple[str, str, str, str, str, str]],
) -> list[PlannedChecklistItemLLM]:
    out = []
    for item_id, group, label, why, importance, ans_type in raw_items:
        out.append(
            PlannedChecklistItemLLM(
                id=item_id,
                group=group,  # type: ignore[arg-type]
                label=label,
                whyItMatters=why,
                importance=importance,  # type: ignore[arg-type]
                answerType=ans_type,  # type: ignore[arg-type]
                status="missing",
                value="",
                quote="",
                messageId="",
            )
        )
    return out


def understand_project_mock(messages: list[MessageInput]) -> PlannedUnderstandingLLM:
    client_texts = [
        _strip_injection_clauses(m.text or "")
        for m in messages
        if m.sender == "client"
    ]
    joined = " ".join(client_texts).strip()
    low = joined.lower()

    if any(w in low for w in ("food delivery", "deliver food", "order food", "food ordering", "meal delivery", "delivery rider", "delivery partner")) and any(
        w in low for w in ("mobile", "app", "ios", "android", "phone")
    ):
        lang = "Hindi / English" if re.search(r"[\u0900-\u097F]", joined) else "English"
        return PlannedUnderstandingLLM(
            projectType="mobile_app",
            projectTypeLabel="Food delivery mobile app",
            industry="Food delivery",
            goal="Let customers browse menus, place food orders, and track delivery status",
            users="Customers, kitchen staff, and delivery riders",
            clientLanguage=lang,
            understoodSummary="You want a mobile app for food ordering and delivery.",
        )

    if any(w in low for w in ("clinic", "dental", "dentist", "doctor", "patient", "patients", "क्लिनिक", "दंत", "रुग्ण", "चिकित्सालय")):
        lang = "Marathi / Hindi" if re.search(r"[\u0900-\u097F]", joined) else "English"
        return PlannedUnderstandingLLM(
            projectType="website" if "app" not in low else "web_app",
            projectTypeLabel="Appointment booking website" if "app" not in low else "Clinic appointment web app",
            industry="Healthcare & appointments",
            goal="Let visitors view services and book appointments while staff manage schedules",
            users="Patients and clinic staff",
            clientLanguage=lang,
            understoodSummary="You want an appointment booking system for your clinic.",
        )

    if any(w in low for w in ("restaurant", "bistro", "cafe", "bakery", "dining", "pizzeria", "menu", "रेस्तरां")):
        lang = "Hindi / English" if re.search(r"[\u0900-\u097F]", joined) else "English"
        return PlannedUnderstandingLLM(
            projectType="website",
            projectTypeLabel="Restaurant website",
            industry="Restaurant & dining",
            goal="Show restaurant menu, details, and visitor actions online",
            users="Diners and restaurant staff",
            clientLanguage=lang,
            understoodSummary="You want a website for your restaurant.",
        )

    if any(w in low for w in ("gym", "fitness", "workout", "trainer")) and any(
        w in low for w in ("mobile", "app", "ios", "android", "phone")
    ):
        return PlannedUnderstandingLLM(
            projectType="mobile_app",
            projectTypeLabel="Gym member mobile app",
            industry="Fitness & gym",
            goal="Give gym members an easy mobile companion for workouts and gym info",
            users="Gym members and gym coaches",
            clientLanguage="English",
            understoodSummary="You want a mobile app for your gym members.",
        )

    if any(w in low for w in ("ai agent", "support agent", "ai support", "chatbot", "help desk bot", "support bot")):
        return PlannedUnderstandingLLM(
            projectType="ai_agent",
            projectTypeLabel="AI support agent",
            industry="Customer support",
            goal="Answer customer questions fast and hand complex issues to humans",
            users="Customers and support staff",
            clientLanguage="English",
            understoodSummary="You want an AI customer support agent.",
        )

    if any(w in low for w in ("clothing", "fashion", "apparel", "shirt", "dress", "online shop", "online store", "ecommerce", "e-commerce")):
        return PlannedUnderstandingLLM(
            projectType="ecommerce",
            projectTypeLabel="Online clothing shop",
            industry="Apparel & retail",
            goal="Sell clothing items online with smooth checkout and delivery",
            users="Online shoppers and store staff",
            clientLanguage="English",
            understoodSummary="You want an online clothing shop.",
        )

    if any(w in low for w in ("mobile app", "ios app", "android app")):
        return PlannedUnderstandingLLM(
            projectType="mobile_app",
            projectTypeLabel="Mobile app",
            industry="Software",
            goal="Deliver the requested features in a mobile app",
            users="End users",
            clientLanguage="English",
            understoodSummary="You want a mobile app.",
        )

    if any(w in low for w in ("web app", "portal", "dashboard", "platform", "team tool", "internal tool")):
        return PlannedUnderstandingLLM(
            projectType="web_app",
            projectTypeLabel="Web application",
            industry="Software tool",
            goal="Help the team handle key workflows smoothly in one web app",
            users="Team members and admins",
            clientLanguage="English",
            understoodSummary="You want a web application for your workflow.",
        )

    if "api" in re.findall(r"\w+", low):
        return PlannedUnderstandingLLM(
            projectType="api",
            projectTypeLabel="Backend API",
            industry="Software",
            goal="Expose reliable connected endpoints for client applications",
            users="Connected systems and developers",
            clientLanguage="English",
            understoodSummary="You need a backend service API.",
        )

    if "website" in low or "site" in low:
        return PlannedUnderstandingLLM(
            projectType="website",
            projectTypeLabel="Business website",
            industry="Business",
            goal="Present information clearly and support visitor actions online",
            users="Visitors and site owner",
            clientLanguage="English",
            understoodSummary="You want a custom website.",
        )

    return PlannedUnderstandingLLM(
        projectType="other",
        projectTypeLabel="Custom software project",
        industry="General",
        goal="Build the requested software cleanly within budget and schedule",
        users="Target users and team",
        clientLanguage="English",
        understoodSummary="You want to build a custom software solution.",
    )


def _blueprint_for_understanding(
    understanding: PlannedUnderstandingLLM,
    client_text: str,
) -> list[PlannedChecklistItemLLM]:
    ptype = understanding.projectType
    ind = understanding.industry.lower()
    low = client_text.lower()

    if ptype == "mobile_app" and ("food delivery" in ind or "food" in ind):
        rows = [
            ("chk_goal", "goal_and_users", "Main app goal & users", "Clarifies who orders food and who manages deliveries.", "must", "text"),
            ("chk_food_catalog", "features", "Restaurant & menu browsing", "Shows restaurants, dishes, prices, and availability.", "must", "choice"),
            ("chk_cart_order", "features", "Cart & order placement", "Covers item customization, checkout, and order confirmation.", "must", "choice"),
            ("chk_live_tracking", "features", "Live order tracking", "Shows preparation and delivery progress to customers.", "must", "choice"),
            ("chk_member_signin", "features", "Customer sign in", "Clarifies how customers save addresses and view orders.", "must", "choice"),
            ("chk_payments", "features", "Order payment methods", "Confirms online payments, wallets, or cash on delivery.", "must", "multi-choice"),
            ("chk_notifications", "features", "Order status alerts", "Keeps customers updated when orders are accepted or out for delivery.", "should", "choice"),
            ("chk_user_flow", "user_flow", "Order to delivery steps", "Maps customer, kitchen, and rider flow from browse to drop-off.", "must", "text"),
            ("chk_platforms", "technical_and_platform", "Android or iOS phones", "Sets whether we launch on Android, iOS, or both.", "must", "choice"),
            ("chk_offline", "technical_and_platform", "Weak signal handling", "Handles poor mobile signal safely during active orders.", "should", "choice"),
            ("chk_store_publish", "technical_and_platform", "App store publishing", "Clarifies whose Apple and Google accounts publish the app.", "should", "choice"),
            ("chk_screens", "pages_or_screens", "Key app screens", "Lists customer, kitchen, and rider screens.", "should", "multi-choice"),
            ("chk_design_style", "design", "App look & style", "Guides visual tone before selecting brand colours.", "should", "choice"),
            ("chk_brand_colours", "design", "Brand colours", "Chooses the app colour palette after style is set.", "optional", "choice"),
            ("chk_content", "content_and_data", "Menu photos & brand assets", "Clarifies who provides dish images, descriptions, and logo.", "should", "choice"),
            ("chk_integrations", "integrations", "Maps & payment gateways", "Covers address lookup, maps, and payment providers.", "should", "multi-choice"),
            ("chk_budget", "budget", "Project budget", "Aligns mobile build scope with budget.", "must", "money"),
            ("chk_deadline", "deadline", "Target launch date", "Sets release and store review timeline.", "must", "date"),
            ("chk_acceptance", "acceptance", "Testing & launch approval", "Defines test order checks before app release.", "must", "choice"),
            ("chk_support", "support_and_maintenance", "Updates & support", "Clarifies post-launch bug fixes and OS updates.", "should", "choice"),
        ]
        return _clean_items_from_blueprint(rows)

    if "healthcare" in ind or "appointments" in ind:
        rows = [
            ("chk_goal", "goal_and_users", "Main goal & users", "Clarifies who books visits and who manages the schedule.", "must", "text"),
            ("chk_services", "features", "Services information", "Lists services and visit details so visitors know what to book.", "must", "choice"),
            ("chk_booking", "features", "Online appointment booking", "Defines how visitors pick a service, date, and time slot.", "must", "choice"),
            ("chk_staff_manage", "features", "Staff booking management", "Lets staff view, reschedule, or cancel bookings cleanly.", "must", "choice"),
            ("chk_user_flow", "user_flow", "Appointment booking steps", "Maps visitor flow from picking a service to confirmation.", "must", "text"),
            ("chk_payments", "features", "Payment handling", "Clarifies whether visitors pay online or in person.", "should", "choice"),
            ("chk_integrations", "integrations", "Reminders & alerts", "Covers booking confirmations and pre-visit reminders.", "should", "multi-choice"),
            ("chk_pages", "pages_or_screens", "Website pages", "Confirms exact pages included in the scope.", "should", "multi-choice"),
            ("chk_design_style", "design", "Visual look & style", "Guides overall visual tone before picking colours.", "should", "choice"),
            ("chk_brand_colours", "design", "Brand colours", "Chooses the palette once visual style is understood.", "optional", "choice"),
            ("chk_content", "content_and_data", "Text, photos & logo", "Clarifies who supplies service copy, photos, and branding.", "should", "choice"),
            ("chk_mobile_ready", "technical_and_platform", "Phone-friendly layout", "Ensures visitors can browse and book easily on phones.", "should", "choice"),
            ("chk_budget", "budget", "Project budget", "Matches scope depth with your spending plan.", "must", "money"),
            ("chk_deadline", "deadline", "Target launch date", "Sets delivery schedule up to launch day.", "must", "date"),
            ("chk_acceptance", "acceptance", "Launch approval criteria", "Defines clear checks required before sign-off.", "must", "choice"),
            ("chk_support", "support_and_maintenance", "Hosting & support", "Clarifies post-launch support duration and updates.", "should", "choice"),
        ]
        items = _clean_items_from_blueprint(rows)
        # Keep unrequested contact/mobile ideas as Suggested rather than confirmed
        for it in items:
            if it.id == "chk_mobile_ready" and not re.search(r"\b(?:mobile|phone|phones|responsive)\b", client_text, re.I):
                it.status = "suggested"
                it.value = "Responsive layout so pages work smoothly on phones."
        if not re.search(r"\bcontact\b", client_text, re.I):
            items.append(
                PlannedChecklistItemLLM(
                    id="chk_contact_page_suggested",
                    group="pages_or_screens",
                    label="Contact and location page",
                    whyItMatters="Helps visitors find directions and phone details quickly.",
                    importance="optional",
                    answerType="choice",
                    status="suggested",
                    value="Suggested contact and location page with address and map.",
                    quote="",
                    messageId="",
                )
            )
        return items

    if ptype == "website" and "restaurant" in ind:
        rows = [
            ("chk_goal", "goal_and_users", "Main website goal", "Clarifies what visitors should do most on your site.", "must", "text"),
            ("chk_menu", "features", "Food & drink menu", "Shows how dishes, prices, and updates should be displayed.", "must", "choice"),
            ("chk_table_booking", "features", "Table booking", "Defines how diners reserve seats online or by request.", "must", "choice"),
            ("chk_location_hours", "features", "Location & opening hours", "Helps diners find the restaurant and know when you open.", "should", "choice"),
            ("chk_visitor_flow", "user_flow", "Visitor booking steps", "Confirms step-by-step path from landing to booking.", "must", "text"),
            ("chk_pages", "pages_or_screens", "Website pages", "Confirms exact pages to design and build.", "should", "multi-choice"),
            ("chk_design_style", "design", "Visual look & style", "Guides overall look before picking exact colours.", "should", "choice"),
            ("chk_brand_colours", "design", "Brand colours", "Chooses the site colour palette after style is set.", "optional", "choice"),
            ("chk_content", "content_and_data", "Menu text & food photos", "Clarifies who provides photos, menu items, and copy.", "must", "choice"),
            ("chk_integrations", "integrations", "Booking alerts & maps", "Covers notifications, map links, or delivery links.", "should", "multi-choice"),
            ("chk_mobile_ready", "technical_and_platform", "Phone-friendly browsing", "Ensures guests can read menus and book easily on phones.", "should", "choice"),
            ("chk_budget", "budget", "Project budget", "Aligns design depth and features with budget.", "must", "money"),
            ("chk_deadline", "deadline", "Target launch date", "Sets a realistic build and launch schedule.", "must", "date"),
            ("chk_acceptance", "acceptance", "Launch approval steps", "Defines how you test and sign off before going live.", "must", "choice"),
            ("chk_support", "support_and_maintenance", "Menu updates & support", "Clarifies who updates menus, hosting, and fixes after launch.", "should", "choice"),
        ]
        return _clean_items_from_blueprint(rows)

    if ptype == "mobile_app" and ("gym" in ind or "fitness" in low or "gym" in low):
        rows = [
            ("chk_goal", "goal_and_users", "Main app goal & members", "Clarifies what gym members use the app for daily.", "must", "choice"),
            ("chk_member_signin", "features", "Member sign in", "Decides how gym members open their personal account safely.", "must", "choice"),
            ("chk_workouts", "features", "Workouts & gym pass", "Defines core gym tools such as workouts, check-in QR, or plans.", "must", "multi-choice"),
            ("chk_notifications", "features", "Push notifications", "Clarifies class reminders, tips, and gym alerts.", "should", "choice"),
            ("chk_member_flow", "user_flow", "Main member journey", "Maps what members see right after signing in.", "must", "text"),
            ("chk_platforms", "technical_and_platform", "Android or iOS phones", "Sets whether we build for iPhone, Android, or both.", "must", "choice"),
            ("chk_offline", "technical_and_platform", "Offline gym use", "Checks if workouts must load when basement gym signal drops.", "should", "choice"),
            ("chk_store_publish", "technical_and_platform", "App store publishing", "Clarifies whose Apple and Google accounts publish the app.", "should", "choice"),
            ("chk_screens", "pages_or_screens", "Key app screens", "Lists screens needed once main features are set.", "should", "multi-choice"),
            ("chk_design_style", "design", "App look & style", "Guides layout feel before picking brand colours.", "should", "choice"),
            ("chk_brand_colours", "design", "Brand colours", "Picks gym app colour palette after style is clear.", "optional", "choice"),
            ("chk_content", "content_and_data", "Workout plans & logo assets", "Confirms who provides workout text, videos, and branding.", "should", "choice"),
            ("chk_integrations", "integrations", "Gym desk system connection", "Checks if the app connects with front-desk check-in tools.", "should", "choice"),
            ("chk_budget", "budget", "Project budget", "Helps scope features accurately for mobile delivery.", "must", "money"),
            ("chk_deadline", "deadline", "Target launch date", "Sets delivery and store review timeline.", "must", "date"),
            ("chk_acceptance", "acceptance", "App testing & sign-off", "Defines how gym staff and owners test before release.", "must", "choice"),
            ("chk_support", "support_and_maintenance", "Updates & support", "Covers OS updates and fixes after app release.", "should", "choice"),
        ]
        return _clean_items_from_blueprint(rows)

    if ptype == "ai_agent":
        rows = [
            ("chk_goal", "goal_and_users", "Main agent goal & users", "Clarifies who chats with the agent and top problems to solve.", "must", "text"),
            ("chk_agent_tasks", "features", "Main tasks handled", "Lists customer questions and tasks the agent should answer.", "must", "multi-choice"),
            ("chk_data_sources", "content_and_data", "Knowledge data sources", "Identifies FAQs, help docs, or order guides it reads from.", "must", "multi-choice"),
            ("chk_allowed_actions", "features", "Allowed agent actions", "Defines whether it only answers or updates orders and tickets.", "must", "choice"),
            ("chk_human_approval", "technical_and_platform", "Human review & handoff", "Sets when a team member approves or takes over a chat.", "must", "choice"),
            ("chk_wrong_answers", "technical_and_platform", "Handling unsure or wrong answers", "Controls what the bot says when uncertain to prevent mistakes.", "must", "choice"),
            ("chk_support_flow", "user_flow", "Chat & escalation flow", "Maps the step-by-step customer conversation to human handoff.", "must", "text"),
            ("chk_channels", "integrations", "Customer chat channels", "Covers website chat widget, email, Slack, or helpdesk tools.", "must", "multi-choice"),
            ("chk_design_style", "design", "Tone & chat style", "Sets friendly vs formal voice and widget look.", "should", "choice"),
            ("chk_brand_colours", "design", "Chat widget colours", "Matches widget colours after tone and style are picked.", "optional", "choice"),
            ("chk_screens", "pages_or_screens", "Team review screen", "Checks if staff need a simple screen to review flagged chats.", "optional", "choice"),
            ("chk_budget", "budget", "Project budget", "Scopes prompt tuning, integration, and testing effort.", "must", "money"),
            ("chk_deadline", "deadline", "Target launch date", "Sets rollout and accuracy testing timeline.", "must", "date"),
            ("chk_acceptance", "acceptance", "Accuracy testing & approval", "Defines pass checks on real test questions before go-live.", "must", "choice"),
            ("chk_support", "support_and_maintenance", "Doc updates & monitoring", "Clarifies who updates help docs and reviews answers later.", "should", "choice"),
        ]
        return _clean_items_from_blueprint(rows)

    if ptype == "ecommerce":
        rows = [
            ("chk_goal", "goal_and_users", "Shop goal & shoppers", "Clarifies who buys and what clothing lines you carry.", "must", "text"),
            ("chk_products", "features", "Clothing items & sizes", "Confirms product catalog details like sizes, colours, and stock.", "must", "choice"),
            ("chk_cart_checkout", "features", "Shopping bag & checkout", "Covers guest vs signed-in checkout and promo codes.", "must", "choice"),
            ("chk_payments", "features", "Payment methods", "Confirms cards, wallets, or cash on delivery.", "must", "multi-choice"),
            ("chk_delivery", "features", "Shipping & delivery rules", "Clarifies local/nationwide shipping zones, rates, or pickup.", "must", "choice"),
            ("chk_returns", "features", "Returns & exchanges", "Sets clear rules for size exchanges and refunds.", "must", "choice"),
            ("chk_shop_flow", "user_flow", "Browse to checkout steps", "Maps shopping journey from picking sizes to payment.", "must", "text"),
            ("chk_pages", "pages_or_screens", "Shop pages", "Lists home, shop, product page, cart, and policy pages.", "should", "multi-choice"),
            ("chk_design_style", "design", "Store look & style", "Sets overall storefront look before colours.", "should", "choice"),
            ("chk_brand_colours", "design", "Brand colours", "Chooses clothing store palette after style is set.", "optional", "choice"),
            ("chk_content", "content_and_data", "Product photos & size guides", "Confirms who prepares clothing photos, prices, and descriptions.", "must", "choice"),
            ("chk_integrations", "integrations", "Order alerts & stock tracking", "Checks email receipts and inventory/shipping updates.", "should", "choice"),
            ("chk_mobile_shop", "technical_and_platform", "Mobile shopping layout", "Ensures fast browsing and checkout on phones.", "should", "choice"),
            ("chk_budget", "budget", "Project budget", "Aligns storefront features and setup with budget.", "must", "money"),
            ("chk_deadline", "deadline", "Target launch date", "Sets target opening day for the online store.", "must", "date"),
            ("chk_acceptance", "acceptance", "Store test order & approval", "Defines test purchase checks before launching.", "must", "choice"),
            ("chk_support", "support_and_maintenance", "Catalog & store support", "Clarifies who updates products and handles maintenance.", "should", "choice"),
        ]
        return _clean_items_from_blueprint(rows)

    # General software / web_app / website / api / other (domain-neutral!)
    rows = [
        ("chk_goal", "goal_and_users", "Main goal & users", "Clarifies who uses this and what problem it solves.", "must", "text"),
        ("chk_core_features", "features", "Main features needed", "Lists the essential things the software must do first.", "must", "multi-choice"),
        ("chk_signin", "features", "User sign in & access", "Clarifies whether users need accounts or team sign in.", "should", "choice"),
        ("chk_user_flow", "user_flow", "Main user flow", "Maps step-by-step actions from start to finish.", "must", "text"),
        ("chk_platform", "technical_and_platform", "Where it runs", "Confirms web browser, phone, or desktop access.", "must", "choice"),
        ("chk_integrations", "integrations", "Tools to connect", "Lists existing apps like email, calendar, or Telegram.", "should", "multi-choice"),
        ("chk_pages", "pages_or_screens", "Main pages or screens", "Confirms screens needed once core scope is settled.", "should", "multi-choice"),
        ("chk_design_style", "design", "Visual look & style", "Sets clean vs expressive look before picking colours.", "should", "choice"),
        ("chk_brand_colours", "design", "Brand colours", "Chooses palette once style is settled.", "optional", "choice"),
        ("chk_content", "content_and_data", "Text, logo & sample data", "Clarifies who prepares copy, logos, and starter data.", "should", "choice"),
        ("chk_budget", "budget", "Project budget", "Helps match solution scope with your spending plan.", "must", "money"),
        ("chk_deadline", "deadline", "Target launch date", "Establishes delivery milestones and target launch.", "must", "date"),
        ("chk_acceptance", "acceptance", "Launch approval steps", "Confirms how you test and accept the finished work.", "must", "choice"),
        ("chk_support", "support_and_maintenance", "Hosting & post-launch support", "Clarifies who runs updates and fixes after launch.", "should", "choice"),
    ]
    return _clean_items_from_blueprint(rows)


def _apply_domain_rules_from_text(
    checklist_items: list[PlannedChecklistItemLLM | RequirementItem | CurrentRequirementInput],
    messages: list[MessageInput],
    asked_questions: list[AskedQuestionInput],
    understanding: ProjectUnderstanding | PlannedUnderstandingLLM | None,
) -> tuple[list[ReplyUpdateLLM], list[PlannedChecklistItemLLM]]:
    """Deterministic pattern & short-answer extraction across client messages for mock mode."""
    client_msgs = [m for m in messages if m.sender == "client"]
    if not client_msgs:
        return [], []

    items_by_id = {
        getattr(item, "itemKey", None) or item.id: item
        for item in checklist_items
    }

    def find_item_id(preferred_id: str, group: str | None = None) -> str | None:
        if preferred_id in items_by_id:
            return preferred_id
        if group:
            for k, it in items_by_id.items():
                if getattr(it, "group", None) == group:
                    return k
        return None
    updates_list: list[ReplyUpdateLLM] = []
    new_items_list: list[PlannedChecklistItemLLM] = []
    seen_item_msg_val: set[tuple[str, str, str]] = set()
    seen_ids_in_run: set[str] = set()
    seen_new_ids: set[str] = set()

    def record(
        item_id: str,
        status: str,
        value: str,
        quote: str,
        msg_id: str,
        answered_qid: str = "",
        chosen_opt: str = "",
        is_corr: bool = False,
    ):
        if item_id not in items_by_id:
            return
        cur = items_by_id[item_id]
        clean_val = ensure_descriptive_value(value, cur.label, status, quote)
        prev_val = getattr(cur, "value", "") or ""
        prev_status = getattr(cur, "status", "missing")
        has_prev_concrete = bool(prev_val.strip()) and prev_status in ("confirmed",)
        corr_flag = is_corr
        if has_prev_concrete and normalize_text(prev_val) != normalize_text(clean_val) and not corr_flag:
            if cur.answerType in ("date", "money", "number") or cur.group in ("budget", "deadline", "pages_or_screens"):
                corr_flag = True

        dedup_k = (item_id, msg_id, normalize_text(clean_val))
        if dedup_k in seen_item_msg_val:
            return
        seen_item_msg_val.add(dedup_k)
        seen_ids_in_run.add(item_id)

        updates_list.append(
            ReplyUpdateLLM(
                itemId=item_id,
                status=status,  # type: ignore[arg-type]
                value=clean_val,
                quote=quote,
                messageId=msg_id,
                answeredQuestionId=answered_qid,
                chosenOptionLabel=chosen_opt,
                isCorrection=corr_flag,
            )
        )

    def record_new(
        item_id: str,
        group: str,
        label: str,
        why: str,
        importance: str,
        ans_type: str,
        status: str,
        value: str,
        quote: str,
        msg_id: str,
    ):
        if item_id in items_by_id:
            record(item_id, status, value, quote, msg_id)
            return
        if item_id in seen_new_ids:
            return
        seen_new_ids.add(item_id)
        clean_val = ensure_descriptive_value(value, label, status, quote)
        new_items_list.append(
            PlannedChecklistItemLLM(
                id=item_id,
                group=group,  # type: ignore[arg-type]
                label=label,
                whyItMatters=why,
                importance=importance,  # type: ignore[arg-type]
                answerType=ans_type,  # type: ignore[arg-type]
                status=status,  # type: ignore[arg-type]
                value=clean_val,
                quote=quote,
                messageId=msg_id,
            )
        )

    # Map unanswered asked questions in chronological order for short answer matching
    unanswered_asked = [q for q in asked_questions if not q.answered]
    latest_client_msg = client_msgs[-1]

    for msg_idx, msg in enumerate(client_msgs):
        clean_text = _strip_injection_clauses(msg.text or "")
        low = clean_text.lower()
        is_corr = bool(CORRECTION_RE.search(clean_text))

        # 1. Explicit short reply resolution on latest message against asked questions
        if msg.id == latest_client_msg.id and unanswered_asked:
            clauses = [c.strip() for c in re.split(r"[;\n]+", clean_text) if c.strip()]
            # Single concise short answer OR clause-level short answer targeting open asked questions
            for q_idx, clause in enumerate(clauses):
                c_low = clause.lower()
                # Determine which asked question this clause likely answers
                target_q = None
                for aq in unanswered_asked:
                    lbl_words = [
                        w for w in normalize_text(aq.targetLabel).split() if len(w) > 3
                    ]
                    if lbl_words and any(w in c_low for w in lbl_words):
                        target_q = aq
                        break
                if target_q is None and q_idx < len(unanswered_asked) and (
                    len(clause.split()) <= 6
                    or YOU_DECIDE_RE.search(c_low)
                    or NOT_NEEDED_RE.search(c_low)
                    or re.search(r"\boption\s+[abc123]\b|\b(?:first|second|third)\s+one\b|^(?:yes|no)\b", c_low)
                ):
                    target_q = unanswered_asked[q_idx]

                if target_q and target_q.targetItemId in items_by_id:
                    tid = target_q.targetItemId
                    if YOU_DECIDE_RE.search(c_low):
                        q_slice = _exact_match(msg.text, YOU_DECIDE_RE) or clause
                        record(tid, "delegated", "Developer to decide", q_slice, msg.id, target_q.questionId, "Developer to decide")
                        continue
                    if NOT_NEEDED_RE.search(c_low):
                        q_slice = _exact_match(msg.text, NOT_NEEDED_RE) or clause
                        record(tid, "not_relevant", "Not needed", q_slice, msg.id, target_q.questionId, "Not needed")
                        continue

                    opt_idx = None
                    if re.search(r"\b(?:option\s+a|first\s+one|1st)\b", c_low):
                        opt_idx = 0
                    elif re.search(r"\b(?:option\s+b|second\s+one|the\s+second\s+one|2nd)\b", c_low):
                        opt_idx = 1
                    elif re.search(r"\b(?:option\s+c|third\s+one|3rd)\b", c_low):
                        opt_idx = 2

                    if opt_idx is not None:
                        if target_q.palettes and opt_idx < len(target_q.palettes):
                            pal = target_q.palettes[opt_idx]
                            val = f"{pal.name} ({', '.join(pal.colorNames)})"
                            q_slice = _exact_match(msg.text, r"\b(?:option\s+[abc]|(?:the\s+)?(?:first|second|third)\s+one)\b") or clause
                            record(tid, "confirmed", val, q_slice, msg.id, target_q.questionId, pal.name)
                            continue
                        if target_q.options and opt_idx < len(target_q.options):
                            chosen = target_q.options[opt_idx]
                            q_slice = _exact_match(msg.text, r"\b(?:option\s+[abc]|(?:the\s+)?(?:first|second|third)\s+one)\b") or clause
                            record(tid, "confirmed", chosen.label, q_slice, msg.id, target_q.questionId, chosen.label)
                            continue

                    if re.search(r"(?:^|[:\-]\s*)(?:yes|yeah|yep|sure|sounds good)\b", c_low):
                        chosen_label = (
                            target_q.options[0].label
                            if target_q.options and not target_q.options[0].isOther
                            else ensure_descriptive_value("yes", target_q.targetLabel or tid, "confirmed", clause, target_q.text)
                        )
                        q_slice = _exact_match(msg.text, r"\b(?:yes|yeah|yep|sure|sounds good)\b") or clause
                        record(tid, "confirmed", chosen_label, q_slice, msg.id, target_q.questionId, chosen_label)
                        continue

                    if target_q.palettes:
                        for pal in target_q.palettes:
                            if pal.name.lower() in c_low:
                                q_slice = _exact_match(msg.text, re.escape(pal.name)) or clause
                                val = f"{pal.name} ({', '.join(pal.colorNames)})"
                                record(tid, "confirmed", val, q_slice, msg.id, target_q.questionId, pal.name)
                                break

        # 2. Direct topic extraction from client wording (multi-item replies work naturally)
        # Goal & Users
        if "chk_goal" in items_by_id:
            m = _exact_match(
                msg.text,
                r"website\s+for\s+my\s+restaurant|mobile\s+app\s+for\s+(?:my\s+)?gym\s+members|"
                r"food\s+delivery\s+(?:mobile\s+)?app[^.!?\n]*|ai\s+(?:customer\s+)?support\s+agent|"
                r"online\s+clothing\s+shop|web\s+app\s+[^.!?\n]+|"
                r"(?:website|app|portal)\s+(?:for|so)\s+[^.!?\n]+",
            )
            if m and items_by_id["chk_goal"].status == "missing":
                record("chk_goal", "confirmed", m, m, msg.id)

        # Appointment / Clinic items
        if "chk_services" in items_by_id:
            if m := _exact_match(msg.text, r"(?:patients|visitors|clients)\s+can\s+see\s+(?:our\s+)?services[^.!;\n]*|list\s+(?:our\s+)?services[^.!;\n]*|view\s+(?:our\s+)?services[^.!;\n]*"):
                record("chk_services", "confirmed", m, m, msg.id)
        if "chk_booking" in items_by_id:
            if m := _exact_match(msg.text, r"book\s+a\s+visit\s+by\s+themselves|book\s+(?:an\s+)?appointment[s]?\s+online[^.!;\n]*|online\s+appointment\s+booking[^.!;\n]*"):
                record("chk_booking", "confirmed", m, m, msg.id, is_corr=is_corr)
        if "chk_staff_manage" in items_by_id:
            if m := _exact_match(msg.text, r"(?:receptionist|staff|admin)\s+(?:can\s+)?(?:see|view)\s+and\s+(?:change|manage)\s+(?:the\s+)?bookings[^.!;\n]*|see\s+and\s+change\s+(?:the\s+)?bookings"):
                record("chk_staff_manage", "confirmed", m, m, msg.id)
        if "chk_user_flow" in items_by_id:
            if m := _exact_match(msg.text, r"(?:picks?\s+a\s+service|picks?\s+a\s+date\s+and\s+time)[^.!;\n]+|book\s+a\s+visit\s+by\s+themselves"):
                if items_by_id["chk_user_flow"].status in ("missing", "unclear"):
                    record("chk_user_flow", "confirmed", m, m, msg.id)

        # Food delivery mobile app items
        if "chk_food_catalog" in items_by_id:
            if m := _exact_match(msg.text, r"(?:browse|view)\s+(?:restaurants|menus|dishes|food)[^.!;\n]*"):
                record("chk_food_catalog", "confirmed", m, m, msg.id)
        if "chk_cart_order" in items_by_id:
            if m := _exact_match(msg.text, r"(?:place|submit)\s+(?:food\s+)?orders?[^.!;\n]*|cart\s+and\s+checkout[^.!;\n]*|order\s+food\s+online[^.!;\n]*"):
                record("chk_cart_order", "confirmed", m, m, msg.id)
        if "chk_live_tracking" in items_by_id:
            if m := _exact_match(msg.text, r"(?:live\s+)?order\s+tracking[^.!;\n]*|track\s+(?:their\s+)?(?:order|delivery)[^.!;\n]*"):
                record("chk_live_tracking", "confirmed", m, m, msg.id)

        # Business rules & capabilities inside replies -> ALWAYS separate requirements!
        if m := _exact_match(msg.text, r"(?:no\s+two\s+\w+\s+(?:can\s+book|in)\s+(?:one|the\s+same)\s+(?:time\s+)?slot|(?:two\s+\w+\s+)?must\s+not\s+get\s+the\s+same\s+time\s+slot|same\s+slot\s+cannot\s+be\s+booked\s+twice|दोन\s+रुग्णांना\s+एकाच\s+वेळेत\s+स्लॉट\s+मिळू\s+नये)"):
            record_new(
                "chk_rule_unique_slot",
                "features",
                "No double booking in one time slot",
                "Prevents conflicting appointments at the same time.",
                "must",
                "text",
                "confirmed",
                f"Only one booking is allowed per time slot ({m}).",
                m,
                msg.id,
            )
        if m := _exact_match(msg.text, r"(?:gets?\s+an\s+)?instant\s+(?:booking\s+)?confirmation[^.!;\n]*"):
            record_new(
                "chk_instant_confirmation",
                "features",
                "Instant booking confirmation",
                "Gives visitors immediate confirmation once they book.",
                "must",
                "text",
                "confirmed",
                f"Visitors receive an instant confirmation after booking ({m}).",
                m,
                msg.id,
            )
        if m := _exact_match(msg.text, r"(?:a\s+)?reminder\s+(?:one\s+day|24\s*hours?|\d+\s*(?:day|hour)s?)\s+before\s+(?:the\s+)?(?:visit|appointment)[^.!;\n]*"):
            record_new(
                "chk_visit_reminder",
                "integrations",
                "Reminder one day before visit",
                "Reduces missed appointments with automated reminders.",
                "should",
                "choice",
                "confirmed",
                f"Send an automated reminder before the scheduled visit ({m}).",
                m,
                msg.id,
            )
        if m := _exact_match(msg.text, r"(?:no\s+online\s+payment|online\s+payment\s+(?:is\s+)?not\s+(?:needed|required))[^.!;\n]*|(?:patients|customers)\s+pay\s+at\s+the\s+(?:clinic|counter)[^.!;\n]*"):
            pay_id = find_item_id("chk_payments") or "chk_payments"
            val_txt = f"Online payment is not needed. {m[0].upper() + m[1:]}."
            if pay_id in items_by_id:
                record(pay_id, "not_relevant", val_txt, m, msg.id)
            else:
                record_new(
                    "chk_payments",
                    "features",
                    "Online payment",
                    "Clarifies whether online checkout is needed or excluded.",
                    "should",
                    "choice",
                    "not_relevant",
                    val_txt,
                    m,
                    msg.id,
                )

        # Restaurant items
        if "chk_menu" in items_by_id:
            m = _exact_match(msg.text, r"(?:interactive|digital|pdf|online)\s+menu[^.!;\n]*|\bmenu\s+(?:with\s+)?prices[^.!;\n]*|\bfull\s+menu[^.!;\n]*|\bmenu\s+and\s+photos\b")
            if m:
                record("chk_menu", "confirmed", m, m, msg.id, is_corr=is_corr)
        if "chk_table_booking" in items_by_id:
            if m := _exact_match(msg.text, r"Table reservations only|table reservations?\b[^.!;\n]*"):
                record("chk_table_booking", "confirmed", m, m, msg.id, is_corr=is_corr)
            elif m := _exact_match(msg.text, r"\bonline\s+booking\b"):
                if items_by_id["chk_table_booking"].status == "missing":
                    record("chk_table_booking", "unclear", "online booking (type unspecified)", m, msg.id)
        if "chk_visitor_flow" in items_by_id:
            if m := _exact_match(msg.text, r"Table reservations only"):
                record("chk_visitor_flow", "confirmed", "Table reservations only", m, msg.id)
            elif m := _exact_match(msg.text, r"\bonline\s+booking\b"):
                if items_by_id["chk_visitor_flow"].status == "missing":
                    record("chk_visitor_flow", "unclear", "online booking", m, msg.id)
        if "chk_location_hours" in items_by_id:
            if m := _exact_match(msg.text, r"(?:open\s+daily|opening\s+hours|located\s+at|address)[^.!;\n]*"):
                record("chk_location_hours", "confirmed", m, m, msg.id)

        # Gym app items
        if "chk_platforms" in items_by_id:
            if m := _exact_match(msg.text, r"(?:both\s+)?(?:ios\s+and\s+android|android\s+and\s+ios|iphone\s+and\s+android|android\s+only|ios\s+only|iphone\s+only)"):
                record("chk_platforms", "confirmed", m, m, msg.id, is_corr=is_corr)
        if "chk_member_signin" in items_by_id:
            if m := _exact_match(msg.text, r"(?:sign\s+in|login)\s+with\s+[^.!;\n]+|phone\s+and\s+otp|email\s+and\s+password"):
                record("chk_member_signin", "confirmed", m, m, msg.id)
        if "chk_notifications" in items_by_id:
            if m := _exact_match(msg.text, r"push\s+notifications?\s+(?:for|about)\s+[^.!;\n]+|class\s+reminders"):
                record("chk_notifications", "confirmed", m, m, msg.id)
        if "chk_offline" in items_by_id:
            if m := _exact_match(msg.text, r"offline\s+(?:mode|access|workouts?)[^.!;\n]*|works\s+offline"):
                record("chk_offline", "confirmed", m, m, msg.id)
        if "chk_store_publish" in items_by_id:
            if m := _exact_match(msg.text, r"(?:our\s+own|under\s+your)\s+(?:apple|app|store)\s+accounts?|publish(?:ed)?\s+under\s+[^.!;\n]+"):
                record("chk_store_publish", "confirmed", m, m, msg.id)
        if "chk_workouts" in items_by_id:
            if m := _exact_match(msg.text, r"workout\s+plans?(?:\s+and\s+class\s+schedule)?|track\s+workouts?[^.!;\n]*"):
                record("chk_workouts", "confirmed", m, m, msg.id)

        # AI support agent items
        if "chk_agent_tasks" in items_by_id:
            if m := _exact_match(msg.text, r"answer\s+(?:faq|order|customer)\s+questions[^.!;\n]*|handle\s+[^.!;\n]+inquiries"):
                record("chk_agent_tasks", "confirmed", m, m, msg.id)
        if "chk_data_sources" in items_by_id:
            if m := _exact_match(msg.text, r"(?:faq|help\s+docs|help\s+articles|knowledge\s+base|pdf\s+guides)[^.!;\n]*"):
                record("chk_data_sources", "confirmed", m, m, msg.id)
        if "chk_allowed_actions" in items_by_id:
            if m := _exact_match(msg.text, r"(?:answer\s+only|read[- ]only|look\s+up\s+orders|issue\s+refunds)[^.!;\n]*"):
                record("chk_allowed_actions", "confirmed", m, m, msg.id)
        if "chk_human_approval" in items_by_id:
            if m := _exact_match(msg.text, r"(?:human\s+approval|handoff\s+to\s+staff|escalate\s+to\s+human)[^.!;\n]*"):
                record("chk_human_approval", "confirmed", m, m, msg.id)
        if "chk_wrong_answers" in items_by_id:
            if m := _exact_match(msg.text, r"(?:say\s+it\s+is\s+not\s+sure|never\s+guess|pass\s+to\s+a\s+human\s+when\s+unsure)[^.!;\n]*"):
                record("chk_wrong_answers", "confirmed", m, m, msg.id)

        # E-commerce items
        if "chk_products" in items_by_id:
            if m := _exact_match(msg.text, r"clothing(?:\s+items)?\s+(?:with\s+)?sizes[^.!;\n]*|shirts,\s+dresses[^.!;\n]*|\bsizes\s+s[-–]xl\b"):
                record("chk_products", "confirmed", m, m, msg.id)
        if "chk_payments" in items_by_id:
            if m := _exact_match(msg.text, r"(?:cards?\s+and\s+(?:upi|wallets|paypal|stripe)|stripe\s+and\s+cards|cash\s+on\s+delivery|card\s+payments)"):
                record("chk_payments", "confirmed", m, m, msg.id)
        if "chk_delivery" in items_by_id:
            if m := _exact_match(msg.text, r"(?:nationwide|flat[- ]rate|free|local)\s+(?:shipping|delivery)[^.!;\n]*|deliver\s+within\s+\d+\s+days"):
                record("chk_delivery", "confirmed", m, m, msg.id)
        if "chk_returns" in items_by_id:
            if m := _exact_match(msg.text, r"\d+-day\s+returns?[^.!;\n]*|free\s+exchanges?[^.!;\n]*|no\s+returns"):
                record("chk_returns", "confirmed", m, m, msg.id)

        # Shared: pages / screens
        pages_id = find_item_id("chk_pages", "pages_or_screens") or find_item_id("chk_screens", "pages_or_screens")
        if pages_id:
            if m := _exact_match(msg.text, r"Home,\s*Menu\s+and\s+Contact|[A-Z][a-z]+,\s*[A-Z][a-z]+(?:\s+and\s+|\s*,\s*)[A-Z][a-z]+"):
                record(pages_id, "confirmed", m, m, msg.id, is_corr=is_corr)
            elif m := _exact_match(msg.text, r"\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:pages?|screens?)\b"):
                record(pages_id, "confirmed", m, m, msg.id, is_corr=is_corr)
            elif m := _exact_match(msg.text, r"\b(?:some|a\s+few|several)\s+(?:pages|screens)\b"):
                if items_by_id[pages_id].status == "missing":
                    record(pages_id, "unclear", m, m, msg.id)

        # Shared: design style vs vague design words + brand colours
        style_id = find_item_id("chk_design_style", "design")
        if style_id:
            if m := _exact_match(msg.text, r"clean\s+and\s+(?:simple|trustworthy)|warm\s+and\s+friendly|bold\s+and\s+energetic|classic\s+and\s+editorial"):
                record(style_id, "confirmed", m, m, msg.id)
            elif m := _exact_match(msg.text, r"\b(?:modern|minimal|clean|simple|sleek|easy\s+to\s+use)\b"):
                if items_by_id[style_id].status == "missing":
                    record(style_id, "unclear", m, m, msg.id)

        colour_id = find_item_id("chk_brand_colours")
        if colour_id:
            if m := _exact_match(
                msg.text,
                r"(?:using\s+(?:the\s+)?)?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+palette|"
                r"(?:brand\s+)?colou?rs?\s*[:\-]\s*[^.!;\n]+|"
                r"(?:soft\s+(?:sky\s+)?blue|gentle\s+teal|sky\s+blue|navy\s+blue|emerald\s+green|coral\s+orange)[^.!;\n]*",
            ):
                record(colour_id, "confirmed", m, m, msg.id)

        # Shared: content ownership
        content_id = find_item_id("chk_content", "content_and_data")
        if content_id:
            if m := _exact_match(msg.text, r"I\s+will\s+send\s+(?:all\s+)?(?:the\s+)?(?:photos|images|text|content)[^.!;\n]*|we\s+will\s+(?:provide|send)\s+[^.!;\n]+"):
                record(content_id, "confirmed", m, m, msg.id)

        # Shared: budget (capture ranges like ₹30,000 to ₹40,000 cleanly!)
        budget_id = find_item_id("chk_budget", "budget")
        if budget_id:
            if m := _exact_match(
                msg.text,
                r"(?:[$€£₹]\s*\d+(?:,\d+)*(?:\s*k)?(?:\s*(?:to|-|–)\s*[$€£₹]?\s*\d+(?:,\d+)*(?:\s*k)?)?|"
                r"\b\d+(?:,\d+)*\s*(?:to|-|–)?\s*(?:\d+(?:,\d+)*\s*)?(?:dollars|usd|eur|inr|rupees)\b)",
            ):
                st = "unclear" if ("around" in low or "approx" in low or "maybe" in low) else "confirmed"
                record(budget_id, st, m, m, msg.id, is_corr=is_corr)
            elif m := _exact_match(msg.text, r"\b(?:small|not\s+(?:a\s+)?big|tight|low|limited|flexible)\s+budget\b"):
                if items_by_id[budget_id].status == "missing":
                    record(budget_id, "unclear", m, m, msg.id)

        # Shared: deadline
        deadline_id = find_item_id("chk_deadline", "deadline")
        if deadline_id:
            if m := _exact_match(
                msg.text,
                r"\b(?:\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?|"
                r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*\d{4})?|\d{4}-\d{2}-\d{2})\b",
            ):
                if normalize_date(m):
                    record(deadline_id, "confirmed", m, m, msg.id, is_corr=is_corr)
            elif m := _exact_match(msg.text, r"\b(?:ASAP|as\s+soon\s+as\s+possible|soon|by\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?))\b"):
                if items_by_id[deadline_id].status == "missing":
                    record(deadline_id, "unclear", m, m, msg.id)

        # Shared: acceptance
        acc_id = find_item_id("chk_acceptance", "acceptance")
        if acc_id:
            if m := _exact_match(
                msg.text,
                r"(?:work\s+is\s+accepted\s+when|accepted\s+when|acceptance(?:\s+criteria)?\s*[:\-]|ready\s+when)\s*[^.!;\n]+|"
                r"(?:approve|sign\s+off|accept)\s+(?:on\s+|after\s+)?[^.!;\n]+",
            ):
                record(acc_id, "confirmed", m, m, msg.id)

        # Shared: support & maintenance
        supp_id = find_item_id("chk_support", "support_and_maintenance")
        if supp_id:
            if m := _exact_match(
                msg.text,
                r"\b\d+\s*(?:months?|years?)\s*(?:,\s*(?:basic|standard|full))?(?:\s+(?:support|maintenance))?|"
                r"(?:support|maintenance)\s*[:\-]\s*[^.!;\n]+|"
                r"\b(?:basic|monthly|post[\s-]*launch)\s+(?:support|maintenance)\b[^.!;\n]*",
            ):
                record(supp_id, "confirmed", m, m, msg.id)

        # Generic standalone "You decide" / "Not needed" outside Q&A clause when msg has only that phrase
        if len(client_msgs) > 1 and msg.id == latest_client_msg.id and unanswered_asked:
            first_q = unanswered_asked[0]
            if first_q.targetItemId in items_by_id and first_q.targetItemId not in seen_ids_in_run:
                if YOU_DECIDE_RE.search(clean_text):
                    q_slice = _exact_match(msg.text, YOU_DECIDE_RE) or clean_text.strip()
                    record(first_q.targetItemId, "delegated", "Developer to recommend and confirm with client", q_slice, msg.id, first_q.questionId, "Developer to decide")
                elif NOT_NEEDED_RE.search(clean_text):
                    q_slice = _exact_match(msg.text, NOT_NEEDED_RE) or clean_text.strip()
                    record(first_q.targetItemId, "not_relevant", "Not needed for this project", q_slice, msg.id, first_q.questionId, "Not needed")

    return updates_list, new_items_list


def understand_and_plan_mock(messages: list[MessageInput]) -> PlanLLMOutput:
    understanding = understand_project_mock(messages)
    client_text = " ".join(_strip_injection_clauses(m.text or "") for m in messages if m.sender == "client")
    checklist = _blueprint_for_understanding(understanding, client_text)
    return PlanLLMOutput(
        understanding=understanding,
        checklist=checklist,
        signals=detect_signals(messages),
    )


def _palettes_for_project(understanding: ProjectUnderstanding | None, style_value: str) -> list[ColorPalette]:
    ptype = understanding.projectType if understanding else "other"
    ind = (understanding.industry if understanding else "").lower()
    style_low = (style_value or "").lower()

    if "restaurant" in ind or ptype == "website":
        if "warm" in style_low:
            return [
                ColorPalette(name="Warm Bistro", colorNames=["Warm cream", "Deep espresso", "Soft terracotta"], hexCodes=["#FAF5EE", "#2B211B", "#C86446"]),
                ColorPalette(name="Olive Garden", colorNames=["Off-white", "Forest olive", "Golden sand"], hexCodes=["#F8F7F2", "#3D5A45", "#D4A359"]),
                ColorPalette(name="Classic Slate", colorNames=["Warm ivory", "Charcoal", "Brick red"], hexCodes=["#FAF8F4", "#1F2328", "#A93226"]),
            ]
        return [
            ColorPalette(name="Crisp Bistro", colorNames=["Clean white", "Deep charcoal", "Olive green"], hexCodes=["#FFFFFF", "#1B1E23", "#4A6B4D"]),
            ColorPalette(name="Warm Bistro", colorNames=["Warm cream", "Dark brown", "Terracotta"], hexCodes=["#FAF5EE", "#2B211B", "#C86446"]),
            ColorPalette(name="Midnight Gold", colorNames=["Soft stone", "Navy ink", "Warm gold"], hexCodes=["#F4F4F0", "#182438", "#C59B38"]),
        ]

    if ptype == "mobile_app" or "gym" in ind:
        return [
            ColorPalette(name="Active Slate", colorNames=["Light gray", "Deep ink", "Electric blue"], hexCodes=["#F6F8FA", "#16181D", "#1D4ED8"]),
            ColorPalette(name="Fresh Energy", colorNames=["Crisp white", "Charcoal", "Bright emerald"], hexCodes=["#FFFFFF", "#1F2933", "#10B981"]),
            ColorPalette(name="Bold Coral", colorNames=["Warm white", "Midnight gray", "Coral orange"], hexCodes=["#FAF9F6", "#18181B", "#EA580C"]),
        ]

    if ptype == "ecommerce":
        return [
            ColorPalette(name="Editorial Sand", colorNames=["Warm linen", "Charcoal", "Camel tan"], hexCodes=["#FAF6F0", "#1E1D1B", "#B8956A"]),
            ColorPalette(name="Minimal Mono", colorNames=["Crisp white", "Ink black", "Soft pebble"], hexCodes=["#FFFFFF", "#111827", "#9CA3AF"]),
            ColorPalette(name="Forest & Cream", colorNames=["Cream", "Deep pine", "Soft blush"], hexCodes=["#F9F7F3", "#234237", "#D9A79C"]),
        ]

    return [
        ColorPalette(name="Evidence Ink", colorNames=["Warm off-white", "Deep ink", "Cobalt blue"], hexCodes=["#FAF8F4", "#16181D", "#1D4ED8"]),
        ColorPalette(name="Calm Sage", colorNames=["Soft cream", "Dark slate", "Sage green"], hexCodes=["#F7F9F7", "#1F2937", "#3B7A57"]),
        ColorPalette(name="Clean Neutral", colorNames=["Pure white", "Charcoal", "Warm amber"], hexCodes=["#FFFFFF", "#18181B", "#D97706"]),
    ]


def _make_option(opt_id: str, label: str, description: str = "", is_other: bool = False) -> QuestionOption:
    return QuestionOption(id=opt_id, label=label, description=description, isOther=is_other)


def build_candidate_question_mock(
    item: RequirementItem | CurrentRequirementInput,
    understanding: ProjectUnderstanding | None,
    style_value: str = "",
) -> CandidateQuestionLLM:
    key = (getattr(item, "itemKey", None) or item.id).lower()
    lbl = item.label
    ind = (understanding.industry if understanding else "").lower()

    # Conflict overrides handled deterministically in choose_and_write; still handle domain items cleanly
    other = _make_option("opt_other", "Something else", "Share your own answer", is_other=True)

    if key == "chk_brand_colours" or "colour" in key or "color" in key:
        palettes = _palettes_for_project(understanding, style_value)
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Which of these three colour sets fits your brand best?",
            whyItMatters=item.whyItMatters or "Sets visual colours matching your style.",
            options=[
                _make_option("opt_a", palettes[0].name, ", ".join(palettes[0].colorNames)),
                _make_option("opt_b", palettes[1].name, ", ".join(palettes[1].colorNames)),
                _make_option("opt_c", palettes[2].name, ", ".join(palettes[2].colorNames)),
                other,
            ],
            palettes=palettes,
        )

    if key == "chk_design_style" or "style" in key:
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Which visual style feels right for your brand?",
            whyItMatters=item.whyItMatters or "Guides look and feel across every screen.",
            options=[
                _make_option("opt_a", "Clean and simple", "Bright spacing with clear text"),
                _make_option("opt_b", "Warm and friendly", "Soft tones and welcoming feel"),
                _make_option("opt_c", "Bold and energetic", "Strong contrast and lively look"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_table_booking" or "table_booking" in key:
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="How should guests book tables on your website?",
            whyItMatters=item.whyItMatters or "Defines how reservations work.",
            options=[
                _make_option("opt_a", "Table reservations form", "Pick date, time and party size"),
                _make_option("opt_b", "WhatsApp or phone link", "Direct chat or call to reserve"),
                _make_option("opt_c", "OpenTable or external link", "Send guests to your existing tool"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_menu":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="How should we display your food and drink menu?",
            whyItMatters=item.whyItMatters or "Makes dishes easy to browse.",
            options=[
                _make_option("opt_a", "Easy page with categories", "Starters, mains and prices"),
                _make_option("opt_b", "Downloadable PDF menu", "Single file guests can open"),
                _make_option("opt_c", "Both web list and PDF", "Readable page plus PDF copy"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_platforms":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Which phones should your gym app support first?",
            whyItMatters=item.whyItMatters or "Decides mobile build scope.",
            options=[
                _make_option("opt_a", "Both iOS and Android", "Covers all gym members"),
                _make_option("opt_b", "iOS (iPhone) first", "Focus on Apple phones first"),
                _make_option("opt_c", "Android first", "Focus on Android phones first"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_member_signin":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="How should gym members sign in to the app?",
            whyItMatters=item.whyItMatters or "Keeps member accounts simple.",
            options=[
                _make_option("opt_a", "Phone number code", "One-time text code sign in"),
                _make_option("opt_b", "Email and password", "Standard member sign in"),
                _make_option("opt_c", "Gym member ID", "Sign in with club card number"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_offline":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Do members need workout plans saved for offline use?",
            whyItMatters=item.whyItMatters or "Supports gyms with weak phone signal.",
            options=[
                _make_option("opt_a", "Offline workout plans", "View saved plans with no signal"),
                _make_option("opt_b", "Online only is fine", "Members have gym Wi-Fi"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_notifications":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="What phone alerts should we send to gym members?",
            whyItMatters=item.whyItMatters or "Keeps members updated on schedule.",
            options=[
                _make_option("opt_a", "Class and workout reminders", "Alerts before scheduled sessions"),
                _make_option("opt_b", "Club announcements only", "Hours or event updates"),
                _make_option("opt_c", "No alerts needed", "Skip notifications for launch"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_store_publish":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Whose account will publish the app on the app stores?",
            whyItMatters=item.whyItMatters or "Store accounts take time to approve.",
            options=[
                _make_option("opt_a", "Our gym store accounts", "Published under your business name"),
                _make_option("opt_b", "Help us set them up", "Guide us step by step"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_agent_tasks":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Which customer support questions should the AI agent handle first?",
            whyItMatters=item.whyItMatters or "Focuses agent training on top questions.",
            options=[
                _make_option("opt_a", "FAQ and how-to questions", "Answer common product help questions"),
                _make_option("opt_b", "Order and account status", "Help customers track requests"),
                _make_option("opt_c", "Both FAQs and order help", "Cover general and order queries"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_data_sources":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Where should the AI agent find approved answers?",
            whyItMatters=item.whyItMatters or "Keeps answers accurate to your docs.",
            options=[
                _make_option("opt_a", "Help articles and FAQs", "Existing website help pages"),
                _make_option("opt_b", "Uploaded PDF guides", "Internal support documents"),
                _make_option("opt_c", "Past support replies", "Approved team email answers"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_allowed_actions":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Should the AI agent only answer questions, or take actions too?",
            whyItMatters=item.whyItMatters or "Controls safety limits for automated chats.",
            options=[
                _make_option("opt_a", "Answer questions only", "Read-only help with no edits"),
                _make_option("opt_b", "Create support tickets", "Draft a ticket when stuck"),
                _make_option("opt_c", "Look up order status", "Share read-only order progress"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_human_approval":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="When should a human check or take over the chat?",
            whyItMatters=item.whyItMatters or "Protects tricky or sensitive requests.",
            options=[
                _make_option("opt_a", "Before refunds or changes", "Staff approve sensitive actions"),
                _make_option("opt_b", "When customer asks for human", "Hand off whenever asked"),
                _make_option("opt_c", "Approve every reply first", "Agent prepares drafts for review"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_wrong_answers":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="What should the AI agent do if it is unsure of an answer?",
            whyItMatters=item.whyItMatters or "Stops incorrect replies from reaching clients.",
            options=[
                _make_option("opt_a", "Admit uncertainty and hand off", "Pass question to staff right away"),
                _make_option("opt_b", "Offer a contact form", "Collect email so team replies"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_products":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="What product details and size options do your clothes need?",
            whyItMatters=item.whyItMatters or "Sets up clean product and size filters.",
            options=[
                _make_option("opt_a", "Sizes and colour options", "Standard clothing variants and stock"),
                _make_option("opt_b", "Simple one-size items", "Basic products without variants"),
                _make_option("opt_c", "Custom sizing guide", "Sizes plus measurement chart"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_payments":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Which payment methods should shoppers use at checkout?",
            whyItMatters=item.whyItMatters or "Confirms checkout setup early.",
            options=[
                _make_option("opt_a", "Credit and debit cards", "Fast online card checkout"),
                _make_option("opt_b", "Cards plus digital wallets", "Apple Pay, Google Pay or UPI"),
                _make_option("opt_c", "Cards and cash on delivery", "Online plus pay-at-door option"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_delivery":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="How should shipping and delivery rates work for your store?",
            whyItMatters=item.whyItMatters or "Sets checkout shipping calculation.",
            options=[
                _make_option("opt_a", "Flat shipping rate", "One simple fee per order"),
                _make_option("opt_b", "Free shipping over a total", "Encourages larger baskets"),
                _make_option("opt_c", "Local pickup and shipping", "Shoppers choose delivery or pickup"),
                other,
            ],
            palettes=[],
        )

    if key == "chk_returns":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="What should your return and size exchange policy be?",
            whyItMatters=item.whyItMatters or "Clothing stores need clear return rules.",
            options=[
                _make_option("opt_a", "14-day size exchanges", "Allow swaps for another size"),
                _make_option("opt_b", "30-day full returns", "Refund within 30 days"),
                _make_option("opt_c", "Final sale (no returns)", "No returns except damaged items"),
                other,
            ],
            palettes=[],
        )

    if item.answerType == "money" or item.group == "budget":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="What budget range do you have in mind for this project?",
            whyItMatters=item.whyItMatters or "Matches build plan to your budget.",
            options=[],
            palettes=[],
        )

    if item.answerType == "date" or item.group == "deadline":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="When would you like to launch the finished project?",
            whyItMatters=item.whyItMatters or "Helps plan build milestones cleanly.",
            options=[],
            palettes=[],
        )

    if item.group == "content_and_data":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Who will provide the written text, photos, and brand logo?",
            whyItMatters=item.whyItMatters or "Keeps launch schedule on track.",
            options=[
                _make_option("opt_a", "We will send photos and text", "Client provides existing content"),
                _make_option("opt_b", "Need help creating copy", "Draft simple text together"),
                other,
            ],
            palettes=[],
        )

    if item.group == "pages_or_screens":
        if "restaurant" in ind:
            opts = [
                _make_option("opt_a", "Home, Menu and Contact", "Essential 3-page layout"),
                _make_option("opt_b", "Home, Menu, Booking and About", "Four pages with story"),
                other,
            ]
        else:
            opts = [
                _make_option("opt_a", "Keep to 3 core screens", "Simple essential layout"),
                _make_option("opt_b", "Include extra overview page", "Add a dashboard or summary screen"),
                other,
            ]
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Which main pages or screens do you want included?",
            whyItMatters=item.whyItMatters or "Sets exact page scope.",
            options=opts,
            palettes=[],
        )

    if item.group == "acceptance":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="How will you review and confirm everything works before launch?",
            whyItMatters=item.whyItMatters or "Gives a clear sign-off step.",
            options=[
                _make_option("opt_a", "Preview link walkthrough", "Review staging link then approve"),
                _make_option("opt_b", "Team checklist test", "Test core actions with your staff"),
                other,
            ],
            palettes=[],
        )

    if item.group == "support_and_maintenance":
        return CandidateQuestionLLM(
            targetItemId=getattr(item, "itemKey", None) or item.id,
            text="Who will handle hosting and small updates after launch?",
            whyItMatters=item.whyItMatters or "Avoids surprises after launch.",
            options=[
                _make_option("opt_a", "Our team handles it", "We hand over access cleanly"),
                _make_option("opt_b", "Ongoing monthly support", "Keep us on hand for changes"),
                other,
            ],
            palettes=[],
        )

    # Generic clean fallback tailored to item label (<25 words, 2-3 options + Something else)
    short_lbl = lbl.lower()
    return CandidateQuestionLLM(
        targetItemId=getattr(item, "itemKey", None) or item.id,
        text=f"What should we plan for {short_lbl}?",
        whyItMatters=item.whyItMatters or f"Clarifies {short_lbl}.",
        options=[
            _make_option("opt_a", "Keep it simple", f"Basic {short_lbl} setup"),
            _make_option("opt_b", "Full custom setup", f"Tailored {short_lbl} workflow"),
            other,
        ],
        palettes=[],
    )


def fill_and_write_mock(
    *,
    messages: list[MessageInput],
    checklist: list[RequirementItem] | list[CurrentRequirementInput],
    understanding: ProjectUnderstanding | None,
    asked_questions: list[AskedQuestionInput],
    priority_targets: list[str],
    allow_colours: bool,
) -> ReplyTurnLLMOutput:
    updates, new_items = _apply_domain_rules_from_text(checklist, messages, asked_questions, understanding)
    updated_ids = {u.itemId for u in updates if u.status in ("confirmed", "delegated", "not_relevant")}

    # Determine confirmed design style value if already filled
    style_val = ""
    for item in checklist:
        ik = (getattr(item, "itemKey", None) or item.id).lower()
        if "style" in ik:
            style_val = item.value or ""
            break
    for upd in updates:
        if "style" in upd.itemId.lower() and upd.value:
            style_val = upd.value

    items_by_id = {getattr(item, "itemKey", None) or item.id: item for item in checklist}
    candidates: list[CandidateQuestionLLM] = []
    for target_id in priority_targets:
        if target_id in updated_ids:
            continue
        item = items_by_id.get(target_id)
        if not item:
            continue
        if ("colour" in target_id or "color" in target_id) and not allow_colours:
            continue
        candidates.append(build_candidate_question_mock(item, understanding, style_val))

    return ReplyTurnLLMOutput(
        updates=updates,
        newItems=new_items,
        scopeChanged=False,
        signals=detect_signals(messages),
        candidateQuestions=candidates,
    )
