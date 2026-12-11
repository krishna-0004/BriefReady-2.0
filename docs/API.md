# BriefReady API Reference

## Express Backend (`http://localhost:5000/api`)

All error responses follow one format:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable explanation"
  }
}
```

### Health

#### `GET /api/health`
Returns service and MongoDB connection status.

Response `200`:
```json
{
  "status": "ok",
  "database": "connected",
  "timestamp": "2026-12-10T07:00:00.000Z"
}
```

### Authentication

JWT tokens are issued in an `httpOnly`, `SameSite=Lax` cookie (`briefready_token`).

#### `POST /api/auth/register`
Body:
```json
{
  "name": "Alex Rivera",
  "email": "alex@studio.dev",
  "password": "password123"
}
```
- Password must be at least 8 characters.
- Returns `201`: `{ "user": { "id", "name", "email", "createdAt" } }`.
- Returns `409` (`EMAIL_IN_USE`) if email is already registered.

#### `POST /api/auth/login`
Body:
```json
{
  "email": "alex@studio.dev",
  "password": "password123"
}
```
- Returns `200`: `{ "user": { "id", "name", "email", "createdAt" } }`.
- Returns `401` (`INVALID_CREDENTIALS`) for both unknown email and wrong password.

#### `POST /api/auth/logout`
Clears the auth cookie.
- Returns `200`: `{ "ok": true }`.

#### `GET /api/auth/me`
Requires authentication.
- Returns `200`: `{ "user": { "id", "name", "email" } }`.
- Returns `401` (`UNAUTHORIZED`) if unauthenticated.

### Projects (Owner-isolated)

All `/api/projects` endpoints require authentication and filter strictly by the authenticated owner. Accessing another user's project returns `404` (`PROJECT_NOT_FOUND`).

#### `GET /api/projects`
Returns `200`: `{ "projects": [...] }` sorted by `updatedAt` descending.

#### `POST /api/projects`
Body:
```json
{
  "title": "Bella Bistro Website",
  "clientName": "Marco Rossi",
  "channel": "manual",
  "aiConsent": true
}
```
- `channel`: `"manual"` | `"telegram"` | `"gmail"` (defaults to `"manual"`).
- `aiConsent`: optional boolean (defaults to `false`).
- Returns `201`: `{ "project": { "id", "title", "clientName", "channel", "stage", "paused", "aiConsent", "pendingQuestions", "conflicts", "lastAiError", "createdAt", "updatedAt" } }`.

#### `GET /api/projects/:id`
Returns `200`: `{ "project": { ... } }`, or `404` if not found / not owned.

#### `PATCH /api/projects/:id`
Body (at least one field required):
```json
{
  "title": "Updated title",
  "clientName": "Updated client",
  "paused": true,
  "aiConsent": true
}
```
Returns `200`: `{ "project": { ... } }`, or `404` if not found / not owned.

#### `POST /api/projects/:id/consent`
Records AI processing consent with timestamp. No project text is sent to the AI service without granted consent.
Body:
```json
{
  "granted": true
}
```
Returns `200`: `{ "project": { ..., "aiConsent": { "granted": true, "grantedAt": "2026-12-10T09:00:00.000Z" } } }`.

#### `DELETE /api/projects/:id`
Deletes the project and cascades deletion to all associated messages, requirements, brief versions, and approvals.
Returns `200`: `{ "deleted": true, "id": "..." }`, or `404` if not found / not owned.

### Messages & Analysis

#### `GET /api/projects/:id/messages`
Returns `200`: `{ "messages": [{ "id", "project", "sender", "channel", "text", "externalId", "sentAt", "createdAt" }] }`.

#### `POST /api/projects/:id/messages`
Saves the original message text character-for-character, deduplicates on `(project, channel, externalId)`, and triggers one analysis run when `sender === "client"`, `!paused`, and `aiConsent.granted === true`. If analysis fails, the saved message is preserved.
Body:
```json
{
  "sender": "client",
  "channel": "manual",
  "text": "I need a modern website for my restaurant with online booking. Finish it ASAP.",
  "externalId": "optional-source-id"
}
```
- Returns `201` on new message: `{ "message": { ... }, "duplicate": false, "analysis": { ... } }`.
- Returns `200` on duplicate `externalId`: `{ "message": { ... }, "duplicate": true, "analysis": { "skipped": true, "reason": "duplicate" } }`.

#### `POST /api/projects/:id/analyze`
Runs at most one analysis per project (`409 ANALYSIS_IN_PROGRESS` if concurrent). Requires AI consent (`403 AI_CONSENT_REQUIRED`). Re-checks every returned quote in Node against stored client messages, preserves developer edits, updates requirements/conflicts/questions/stage/brief version, or falls back to a rule-based gap checklist when AI is unavailable.

Response `200` (AI available):
```json
{
  "aiUnavailable": false,
  "fallback": false,
  "project": { "id": "...", "stage": "review" },
  "requirements": [ ... ],
  "conflicts": [ ... ],
  "questions": [ ... ],
  "action": "ask",
  "brief": { "version": 1, "approved": false },
  "meta": { "mode": "mock", "cached": false, "durationMs": 5 }
}
```

Response `200` (AI unavailable fallback):
```json
{
  "aiUnavailable": true,
  "fallback": true,
  "message": "AI analysis unavailable",
  "error": { "code": "AI_TIMEOUT", "message": "AI analysis timed out waiting for the AI service" },
  "project": { ... },
  "requirements": [ ... ],
  "brief": { ... },
  "fallbackChecklist": [
    {
      "slot": "core_flow",
      "label": "Core user flow",
      "status": "missing",
      "reason": "No confirmed evidence found yet.",
      "question": "What main steps should a user take from start to finish?",
      "priority": 95
    }
  ]
}
```

### Requirements & Questions

#### `GET /api/projects/:id/requirements`
Returns `200`: `{ "requirements": [...], "understanding": { ... } | null }` (dynamic checklist items grouped across the 12 groups with `itemKey`, `group`, `label`, `whyItMatters`, `importance`, `answerType`, `status`, `sources`, `answeredQuestion`, `options`, `palettes`, `conflictInfo`, `deferred`, and `editHistory`; legacy 11-slot projects are automatically mapped cleanly on read).

#### `POST /api/projects/:id/requirements`
Adds a custom checklist item to the project (`label`, `group`, `importance`, `answerType`, optional `whyItMatters`, `value`, `status`), creates a new brief version, and returns `201`: `{ "requirement": { ... }, "briefVersion": n }`.

#### `PATCH /api/projects/:id/requirements/:reqId`
Edits a requirement (`:reqId` may be the requirement ObjectId, `itemKey`, or legacy slot name), supports `confirmed | unclear | missing | delegated | not_relevant`, confirms delegated decisions, resolves conflicts, records an entry in `editHistory`, creates a new `BriefVersion`, and invalidates any earlier approval. Developer edits are never shown as client quotes or silently overwritten.
Body:
```json
{
  "value": "20 December 2026",
  "status": "confirmed",
  "importance": "must",
  "deferred": false,
  "resolveConflict": true,
  "changeNote": "Confirmed over kickoff call"
}
```
Returns `200`: `{ "requirement": { ... }, "briefVersion": 2 }`.

#### `DELETE /api/projects/:id/requirements/:reqId`
Removes a checklist item from the project, creates a new brief version, and returns `200`: `{ "deleted": true, "id": "..." }`.

#### `GET /api/projects/:id/questions`
Returns `200`: `{ "questions": [...] }`.

#### `PATCH /api/projects/:id/questions`
Edit, remove, reorder, approve, or mark questions as `copied` or `sent`. Marking questions `copied` or `sent` moves project `stage` to `"wait"`.
Body:
```json
{
  "questions": [
    {
      "id": "q-pages",
      "slot": "pages",
      "text": "Which exact pages do you want included?",
      "impact": 90
    }
  ],
  "action": "copy"
}
```
Returns `200`: `{ "questions": [...], "stage": "wait" }`.

### Brief, Versions, Approval & PDF

#### `GET /api/projects/:id/brief`
Returns `200`: `{ "brief": { "version", "title", "summary", "sections", "confirmedChecklist", "openQuestions", "approved", ... }, "approval": { ... } | null }`.

#### `PATCH /api/projects/:id/brief`
Creates a new numbered `BriefVersion` with a `changeNote` (leaving prior approved versions immutable and invalidating any active approval).
Body:
```json
{
  "summary": "Updated summary text",
  "sections": {
    "budget": "$4,500",
    "acceptance": "Client approves staging site"
  },
  "changeNote": "Added confirmed budget and acceptance"
}
```
Returns `200`: `{ "brief": { "version": 2, "approved": false, ... } }`.

#### `GET /api/projects/:id/brief/versions`
Returns `200`: `{ "versions": [...] }` ordered newest first, each with its latest `approval` record if any.

#### `GET /api/projects/:id/brief/pdf?version=n&part=client|full`
Generates and returns a PDF document (`Content-Type: application/pdf`) using embedded Noto Sans & Noto Sans Devanagari fonts.
- `part=client` (default, also used by Telegram & Gmail connectors): renders the Cover, Summary Strip, Label Guide, and Part A (Client Brief — strictly excluding unconfirmed suggestions).
- `part=full`: renders Cover + Part A + Part B (Developer Pack).
- Uses the latest live data unless pinned to an older or approved version, and displays an explicit warning if the requested version is out of date.

#### `GET /api/projects/:id/brief/developer-pack?version=n`
Returns cached Part B generation state (`idle`, `partial`, `completed`, `failed`), per-batch statuses, staleness against live checklist edits, and saved sections.

#### `POST /api/projects/:id/brief/developer-pack/generate`
Generates all remaining incomplete batches or a single named batch (`"product_and_flows"`, `"architecture_and_design"`, `"delivery_and_traceability"`) and caches results per `BriefVersion`. If a later batch fails, completed batches remain preserved for Retry.
Body:
```json
{
  "version": 2,
  "batch": "product_and_flows",
  "force": false
}
```

#### `POST /api/projects/:id/approve`
Records explicit client approval or change request for the latest brief version. Rejects approving an old version (`409 STALE_VERSION`). Requesting changes reopens clarification (`stage: "review"`).
Body:
```json
{
  "version": 2,
  "clientIdentifier": "Marco Rossi",
  "method": "manual",
  "status": "approved",
  "confirmationText": "Looks good, approved!"
}
```
Returns `200`: `{ "brief": { ..., "approved": true }, "approval": { "version": 2, "verified": false, ... } }`.

### Telegram Connector

#### `GET /api/projects/:id/connectors/telegram/status`
Returns `{ "telegram": { "configured", "botUsername", "connected", "chatId", "inviteExpiresAt", "lastDelivery" } }`.

#### `POST /api/projects/:id/connectors/telegram/invite`
Generates a random single-use invite token expiring in 30 minutes.
Returns `200`: `{ "configured", "inviteToken", "inviteUrl", "botCommand", "expiresAt" }`.

#### `POST /api/projects/:id/connectors/telegram/send`
Sends approved questions or a brief PDF (with `Approve brief` / `Request changes` inline buttons). Requires explicit recipient confirmation (`confirmRecipient` matching bound `chatId`).
Body:
```json
{
  "type": "questions",
  "confirmRecipient": "555111"
}
```
Returns `200`: `{ "sent": true, "delivery": { ... }, "project": { ... } }`, or `502` (`TELEGRAM_SEND_FAILED`) with `lastDelivery.status = "failed"` for manual retry.

#### `POST /api/projects/:id/connectors/telegram/disconnect`
Unbinds the project's Telegram chat ID and clears pending invites.

### Gmail Connector

#### `GET /api/connectors/gmail/auth-url?projectId=<id>`
Generates a CSRF-protected Google OAuth URL (`briefready_gmail_state` httpOnly cookie + signed JWT `state`).
Returns `200`: `{ "authUrl", "state" }`.

#### `GET /api/connectors/gmail/callback`
Validates OAuth `state`, exchanges code, encrypts access & refresh tokens with AES-256-GCM, and redirects to the frontend workspace.

#### `GET /api/connectors/gmail/status` and `GET /api/projects/:id/connectors/gmail/status`
Returns `{ "gmail": { "configured", "connected", "email", "needsReconnect", "connectedAt", "project" } }`.

#### `POST /api/connectors/gmail/disconnect`
Revokes stored tokens with Google and deletes encrypted credentials from the user record.

#### `GET /api/projects/:id/connectors/gmail/threads`
Lists up to 15 recent Gmail threads (`threadId`, `subject`, `snippet`, `fromEmail`, `fromName`, `date`).

#### `POST /api/projects/:id/connectors/gmail/select-thread`
Binds a single Gmail thread (`{ "threadId": "..." }`) and stores its client email address.

#### `POST /api/projects/:id/connectors/gmail/sync`
Reads ONLY the bound Gmail thread, skips developer/unauthorized senders, strips quoted reply history/signatures safely (keeping `rawText`), deduplicates, and feeds `createMessage`. Never creates automatic approvals.

#### `POST /api/projects/:id/connectors/gmail/send`
Sends approved questions or the brief PDF inside the bound thread to the confirmed client email only (`confirmRecipient`).
Body:
```json
{
  "type": "brief_pdf",
  "confirmRecipient": "marco@bistro.com",
  "version": 2
}
```

#### `POST /api/projects/:id/connectors/gmail/unlink`
Unlinks the bound Gmail thread from the project (automatically stops Auto Clarify if enabled).

#### `POST /api/projects/:id/connectors/gmail/auto-clarify/enable`
Enables opt-in Gmail **Auto Clarify** for the project's bound thread after explicit recipient and consent confirmation (`{ "confirmRecipient": "marco@bistro.com", "consentGranted": true }`). Analyses existing client messages, validates and sends at most ONE question inside the bound thread, or pauses/completes immediately.
Returns `200`: `{ "project": { ... }, "result": { "outcome": "sent | waiting | paused | complete", ... } }`.

#### `POST /api/projects/:id/connectors/gmail/auto-clarify/check`
Runs one immediate, locked poll of the bound Gmail thread (respecting "one unanswered question at a time" and all safety pause triggers).
Returns `200`: `{ "project": { ... }, "result": { ... } }`.

#### `POST /api/projects/:id/connectors/gmail/auto-clarify/stop`
Immediately disables Auto Clarify (`enabled: false, status: "paused", pauseCode: "STOPPED_BY_USER"`). Returns `200`: `{ "project": { ... } }`.

---

## AI Service (Private — `http://127.0.0.1:8000`)

The browser never calls the AI service directly. The Express backend calls it with header `X-AI-Secret: <AI_SHARED_SECRET>`.

### `GET /health`
Returns `200`:
```json
{
  "status": "ok",
  "environment": "development",
  "llm_mode": "mock"
}
```

### `POST /analyze`
Runs the single-turn LangGraph requirement analysis pipeline (`understand_plan -> fill -> quote_guard -> conflict_finder -> choose_and_write -> route -> end`). Supports `"mode": "manual"` (up to 3 questions) and `"mode": "auto_clarify"` (up to 1 question), accepts `currentRequirements`, `currentUnderstanding`, and `askedQuestions` (exact questions & options previously asked), and returns `understanding`, 12–25 checklist `requirements`, `conflicts`, validated `questions` (under 25 words, with 2–4 options + `"Something else"` and 3 colour palettes when eligible), `action`, and `meta`.

Required Header:
- `X-AI-Secret`: shared secret matching `AI_SHARED_SECRET`.

#### Request example
```json
{
  "projectId": "6758a1b2c3d4e5f60718293a",
  "messages": [
    {
      "id": "msg-1",
      "sender": "client",
      "text": "I need a modern website for my restaurant with online booking. Finish it ASAP.",
      "sentAt": "2026-12-10T09:00:00Z"
    }
  ],
  "currentRequirements": [
    {
      "id": "req-constraints",
      "slot": "constraints",
      "label": "Technical & scope constraints",
      "value": "",
      "status": "missing",
      "sources": [],
      "needsReview": false,
      "conflict": false,
      "deferred": true,
      "editedByDeveloper": true
    }
  ]
}
```

#### Response example (`200`)
```json
{
  "requirements": [
    {
      "id": "req-features",
      "slot": "features",
      "label": "Core features",
      "value": "online booking",
      "status": "confirmed",
      "sources": [{ "messageId": "msg-1", "quote": "online booking" }],
      "needsReview": false,
      "conflict": false,
      "deferred": false
    }
  ],
  "conflicts": [],
  "questions": [
    {
      "id": "q-core_flow",
      "slot": "core_flow",
      "text": "What type of online bookings do you need?",
      "reason": "Clarifies the exact core workflow before building.",
      "impact": 100
    }
  ],
  "action": "ask",
  "meta": {
    "mode": "mock",
    "cached": false,
    "durationMs": 4
  }
}
```

#### Error responses
| HTTP Status | `error.code` | When |
| --- | --- | --- |
| `401` | `UNAUTHORIZED` | Missing or invalid `X-AI-Secret` header |
| `400` | `VALIDATION_ERROR` | Malformed request body |
| `413` | `INPUT_TOO_LARGE` | Request or un-windowed new messages exceed prompt budget |
| `429` | `AI_RATE_LIMIT` | Groq rate limit reached (no retry performed) |
| `502` | `AI_BAD_OUTPUT` | Groq returned invalid JSON/schema after 1 retry |
| `503` | `AI_NOT_CONFIGURED` | `LLM_MODE=live` without valid `GROQ_API_KEY` |
| `504` | `AI_TIMEOUT` | Groq request timed out |

### `POST /developer-pack`
Generates one structured batch (`product_and_flows`, `architecture_and_design`, or `delivery_and_traceability`) of Part B technical specifications from confirmed requirements, exclusions, palettes, open questions, and constraints in strict JSON matching Groq's schema mode. Returns `{ "batch", "productAndFlows", "architectureAndDesign", "deliveryAndTraceability", "meta" }`.
