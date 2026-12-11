# BriefReady: product specification

Agentic AI for project requirement clarification. One web workspace, three channels (manual paste, Telegram, Gmail), one shared AI agent.

Users: freelancers, small software teams, project leads (the developer side) and their clients.

## 1. Workflow

1. Connect / input: create a project; paste a request, or link a Telegram bot chat or a selected Gmail thread. Save original messages with source IDs.
2. Analyse: the agent extracts requirements, checks evidence, detects conflicts, then chooses to ask questions or draft.
3. Review / send: developer reviews and edits items and questions, then copies them, or approves sending by Telegram or Gmail. Nothing is sent without approval (except during explicit Gmail **Auto Clarify** mode enabled by the developer with recipient confirmation).
4. Wait / resume: a new client reply starts a new agent run from saved state. Each run ends. No background agent loop (except opt-in Gmail **Auto Clarify** polling ONLY the bound Gmail thread every 60 seconds, with one unanswered question at a time, max 10 automatic questions, and automatic pause/notification on safety triggers).
5. Approve: editable brief and PDF; the client approves that exact version or requests changes. The agent never approves.

## 2. Features

Core: paste a request; view original text; extract features, deliverables, dates, constraints, responsibilities; classify; show exact source quotes; editable brief; checklist from confirmed items only; copy prioritised questions.

Also required: clarification loop, conflict detection, version history, PDF export, explicit client approval, Telegram connector, Gmail connector, opt-in Gmail Auto Clarify mode, project deletion, pause control.

Out of scope: WhatsApp API, attachments other than the final PDF, image understanding, billing, hosting, model training.

## 3. Requirement model (Project-specific checklist)

Replaces the fixed 11-slot taxonomy with a bespoke per-project understanding and checklist planned cleanly for each project. Old projects with previously saved 11-slot records remain readable and editable seamlessly.

1. **Project Understanding** (`website | mobile_app | web_app | ai_agent | ecommerce | api | other | mixed`): records `projectType`, `industry`, `goal`, `users`, `clientLanguage`, and a one-line `understoodSummary`. Runs once per project and again only if core scope fundamentally changes.
2. **Checklist Items (12 to 25 tailored items)** across **12 groups**:
   `goal_and_users`, `features`, `user_flow`, `pages_or_screens`, `design`, `content_and_data`, `integrations`, `technical_and_platform`, `budget`, `deadline`, `acceptance`, `support_and_maintenance`.
   - Domain-specific items are planned for each project type (e.g., restaurant website: menu, table booking, opening hours & location; mobile app: Android or iOS, sign in, offline use, notifications, store publishing; AI agent: tasks, knowledge data sources, allowed actions, human approval, wrong answers; e-commerce: products, payment, delivery, returns). Never include irrelevant items.
   - Each item: `{ id, itemKey, group, label, whyItMatters, importance (must | should | optional), answerType (text | choice | multi-choice | date | money | number), value, status (missing | unclear | confirmed | delegated | not_relevant | suggested), sources: [{ messageId, quote }], answeredQuestion, options, palettes, needsReview, conflict, deferred }`.
   - Values are always plain descriptive phrases or sentences, never bare `"Yes"` or `"No"`. Unsupported ideas or recommendations are marked `suggested` (never `confirmed`) and never appear as agreed client scope.
   - Distinct rules, exclusions, acceptance criteria, and support expectations inside a client reply become separate requirement items with their own verified quotes.
   - Short replies (`"yes"`, `"the second one"`, `"option B"`) resolve using the exact asked question and options into descriptive sentences. `"You decide"` sets `status: delegated` for developer confirmation. `"Not needed"` marks `status: not_relevant` (and appears under Not Included / exclusions).

## 4. Agent (LangGraph, one graph)

understand_plan -> fill -> quote_guard -> conflict_finder -> choose_and_write -> route -> end

- **Understand & Plan**: identifies project type, industry, goal, users, and plans 12–25 tailored checklist items once per project (re-run only on major scope change).
- **Fill**: sends open and answered checklist items, the exact last asked questions with their options, and new client replies; fills multiple items per reply, creates separate requirement items for rules/exclusions inside replies, and flags real conflicts or scope shifts.
- **QuoteGuard+ (code)**: every `confirmed`, `unclear`, `delegated`, or `not_relevant` item needs a verified quote from a stored client message AND topical support for that specific item (or verified `answeredQuestion` context). Generic intro or unrelated aesthetic phrases never confirm pages, mobile design, budget, or dates; unsupported items are downgraded to `suggested` without misattributed quotes. Never trusts developer messages as client quotes.
- **Conflict Finder (code)**: normalises dates, money, and counts; flags conflicts only on genuinely differing values; preserves developer edits cleanly.
- **Choose & Write**: code picks highest-priority open items (`goal_and_users -> features -> user_flow -> technical_and_platform & integrations -> deadline -> budget -> content_and_data -> design -> acceptance -> pages_or_screens & support_and_maintenance`), blocking colour questions until project type and style are understood. Questions use simple everyday English, no jargon (`"sign in"` not `"authentication"`), strictly `<25` words, one topic, 2–4 project-fit options + `"Something else"` (or open/non-pushy ranges for budget and dates), simple style options, and 3 tailored colour palettes with plain colour names and hex codes (UI renders swatches; emails show colour names only). Never repeats answered questions or uses a `"final decision"` template; conflicts ask between the two actual values. Manual mode returns up to 3 questions; Auto Clarify returns 1.
- **Route**: if open `must`/`should` gaps or conflicts remain, action `ask`; otherwise `draft`. Unresolved fields in brief read `"To be confirmed"`. Answered questions and settled items are never listed as open points.

### Brief, Client Brief (Part A) & Developer Pack (Part B)

- **Cover & Label Guide**: plain-words project title, project, client, version, date, approval status, summary strip (budget, go-live date, key exclusions, support), out-of-date warning when viewing a superseded or stale version, and label guide (`"Client confirmed"`, `"Suggested"`, `"To be confirmed"`).
- **Part A — Client Brief (2–4 pages, deterministic, zero AI dependency)**: built strictly from saved project/requirement/message/approval data so it works even if AI is unavailable. Covers summary and problem, goals, users, included scope with verified client quotes (never `Suggested` items), not included / exclusions, pages or screens, design with colour swatches, budget and timeline (plus clear feasibility warning if budget or time looks too small), how work is accepted & support, open points with why each matters (unanswered only), and explicit versioned approval box.
- **Part B — Developer Pack (team only, on-demand)**: generated ONLY on `"Generate Developer Pack"` via 3 small strict-JSON + Pydantic calls within Groq limits (`product_and_flows`, `architecture_and_design`, `delivery_and_traceability`), cached per brief version, saving completed batches immediately so finished sections are preserved and retryable if any batch fails. Covers up to 14 tailored sections (including only sections relevant to the project type): 1 user stories with Given/When/Then tests, 2 must/should/optional priorities, 3 user flows with errors & edge cases, 4 screen list with content/actions/empty/error states, 5 business rules & validations, 6 data model, 7 API endpoints, 8 suggested tech stack with short reasons, 9 security/privacy/performance/accessibility/devices, 10 design guide with hex codes & fonts, 11 build plan up to deadline, 12 test checklist, 13 risks/assumptions/dependencies/open questions, and 14 traceability (`requirement -> client quote -> story -> test`). Never invents budgets, dates, names, features, or quotes.
- **PDF Design & Typography (PDFKit)**: A4 layout matching BriefReady's editorial brief style (dark cover block, summary table, blue section headings, dark repeating table headers, light alternate rows, coloured status words, callout boxes, colour swatches, flow diagrams, footers with project/version/page count, zero blank or footer-only pages, headings never orphaned). Embeds `Noto Sans` and `Noto Sans Devanagari` so rupee (`₹`) and Hindi/Marathi Devanagari text render cleanly across all pages.
- **Delivery**: UI provides preview, `"Download Client Brief"`, `"Generate Developer Pack"` / `"Download Developer Pack"`, and controls to edit, confirm, or remove suggestions before download. Telegram and Gmail connectors ALWAYS send only the Client Brief (Part A).

### Groq usage
- Model loaded from `GROQ_MODEL` env var (default `openai/gpt-oss-20b`), JSON Schema output with `strict: true` (all fields required, `additionalProperties: false`), validated again by Pydantic.
- At most one planning call per project (re-run only on scope change) and one call per new client reply.
- Free plan limits: 10 requests/minute, 100/day, 8,000 tokens/minute, 200,000/day; low reasoning effort, capped prompt & output size, SDK automatic retries off, at most 1 retry for invalid JSON, none for rate limits. On failure, return structured error and preserve prior data.
- Cache results by hash of the input so an unchanged project makes no new call.
- `LLM_MODE=mock` gives deterministic domain-tailored fixtures. All automated tests use mock mode.
- On timeout, quota or model error: keep last valid requirements & brief untouched, show `"AI analysis unavailable"` with Retry, and display a readable checklist.

## 5. Data (MongoDB)

users, projects (owner, channel links, agent stage, paused, pending questions), messages (sender, channel, original text, externalId, time; unique on project+channel+externalId), requirements, briefVersions, approvals (client name or channel ID, version, time, confirmation text, method).

## 6. API

Auth (email + password, hashed; JWT in httpOnly cookie): POST /api/auth/register, /login, /logout; GET /api/auth/me.

Projects (owner only): GET/POST /api/projects; GET/DELETE /api/projects/:id.

- POST /api/projects/:id/messages: save or import a reply, deduplicate, trigger a new agent turn (skip if paused)
- POST /api/projects/:id/analyze: load state, call private FastAPI POST /analyze, validate and save the result
- PATCH /api/projects/:id/requirements/:reqId
- PATCH /api/projects/:id/questions (edit, approve, send)
- GET and PATCH /api/projects/:id/brief; GET /api/projects/:id/brief/versions
- GET /api/projects/:id/brief/pdf?version=n&part=client|full (default `client`; connectors send `client` only)
- GET /api/projects/:id/brief/developer-pack?version=n
- POST /api/projects/:id/brief/developer-pack/generate (runs/retries cached per-version Part B batches via FastAPI `POST /developer-pack`)
- POST /api/projects/:id/approve

Express calls FastAPI with a shared secret header. The browser never calls FastAPI.

Versioning: approval belongs to one version. Any scope change creates a new version and invalidates the earlier approval.

## 7. Connectors

Telegram (Telegraf, long polling): short-lived invitation link bound to one project; bind the client chat ID; reject other chats; send approved questions; collect text and button replies; send the draft PDF with Approve / Request changes buttons; pause control.

Gmail (OAuth with test account, googleapis, Nodemailer for MIME): developer selects one thread; read and process only that thread; "Sync replies" button (default manual mode with no background polling); send approved questions and the PDF inside that thread; encrypt tokens at rest; allow disconnect and revoke. Test refresh tokens can expire after 7 days: show "Reconnect".
- **Opt-in Gmail Auto Clarify** (explicit exception, **off by default** with a visible Stop button): once the developer enables Auto Clarify and confirms the bound client email and AI/auto-send consent, the backend analyses existing client messages in the bound thread, sends at most ONE validated, plain-language (<35 words) follow-up question in that thread, and checks ONLY that thread every 60 seconds (non-overlapping, persisted in MongoDB). It processes each Gmail message ID once (ignoring own emails, auto-replies, bounces, and other senders), calls AI only when a new client message arrives, sends up to 10 automatic questions total (never >1 unanswered question at once), pauses and notifies the developer on conflicts, client questions to us, price/legal negotiation, stop requests, twice-unclear items, validation failures, or AI/quota/Gmail errors (no auto-retry on send), and on completion creates an unapproved draft brief only.

Manual: paste requests and replies, copy questions, download the PDF; the developer records the client's pasted confirmation, labelled as not a verified signature.

## 8. Privacy and security

Notice and consent before text goes to the AI provider; server-side secrets only; owner access checks; Zod validation; rate limits; safe text rendering (no raw HTML); logs never contain message text or credentials.

## 9. Demo example (must work end to end)

Request: "I need a modern website for my restaurant with online booking. Finish it ASAP."

- **Understanding**: `website` (`Restaurant`) — goal: attract diners and handle restaurant info + booking.
- **Planned Checklist**: tailored 12–25 items across restaurant groups (menu, table booking, opening hours & location, photos, pages, style, colours, budget, deadline, acceptance, support).
- **Confirmed from msg 1**: website goal (`"website for my restaurant"`), online booking feature (`"online booking"`).
- **Unclear from msg 1**: booking workflow (`"online booking"`), design style (`"modern"`), deadline (`"ASAP"`).
- **Missing**: menu details, hours/location, pages, photos/content, colours (asked after design style), budget, acceptance, support.
- **Questions (<= 3, <25 words, 2–4 options + Something else)**: focused on booking workflow, menu details, and target deadline.

Reply: "Table reservations only. Home, Menu and Contact. I will send photos. Delivery on 20 December 2026."

- fills multiple items in one run (booking flow, pages, content, deadline) with exact quotes; keeps budget, colours (after style), and acceptance open; generates next tailored questions.

## 10. UI direction: "evidence desk"

- Feel: a calm, sharp editorial workspace. Warm off-white background, deep ink text, one vivid cobalt accent, a highlighter-yellow used only for quoted evidence. No generic purple gradient template.
- Type: Bricolage Grotesque for headings, Instrument Sans for body (via @fontsource).
- Signature interaction: click a requirement and its exact quote is highlighted and scrolled into view in the original message.
- Workspace: three columns: Conversation | Requirements | Brief and Questions. On mobile they become tabs.
- A readiness meter (confirmed / unclear / missing), a stage tracker (Input, Analyse, Review, Wait, Approve), a channel badge.
- Status always uses icon + word + colour, never colour alone.
- Loading skeletons, helpful empty states, error states with a next action, toasts, confirm dialog for delete and send.
- Keyboard access, labelled controls, readable contrast, subtle motion that respects reduced-motion.
- A "Load restaurant demo" button on the empty dashboard.

## 11. Acceptance targets

- 100% of displayed confirmed/unclear quotes match the stored source exactly.
- At least 90% of confirmed items supported by client text (judged by hand on 20 synthetic cases).
- All deliberate date and quantity conflicts flagged.
- Edit and copy work in all core cases; manual mode always works.
- No automatic approval; scope edit invalidates approval.
- Tests cover: exact and wrong quotes, AI timeout, quota error, duplicate replies, unauthorised recipients, connector reply routing, paused automation, approval invalidation.
