# BriefReady: 3-Minute Live Demo Script & Verification Guide

## Pre-Flight (30 seconds before presenting)
1. Start AI (`cd ai && uv run uvicorn app.main:app --host 127.0.0.1 --port 8000`), Backend (`cd backend && npm start`), and Frontend (`cd frontend && npm run dev`).
2. Confirm `http://localhost:5000/api/health` (`database: "connected"`) and `http://127.0.0.1:8000/health` (`status: "ok"`).
3. Open `http://localhost:5173` in a fresh browser tab and register/sign in.

---

## 3-Minute Judge Demo Script

### 0:00 – 0:45 | Landing & Restaurant Example Setup
1. Show the **Landing Page** (`http://localhost:5173`): point out the "evidence desk" preview showing how `"online booking"` and `"ASAP"` stay marked **Unclear** until clarified.
2. Sign in and click **Load restaurant demo** on the Dashboard -> creates a real project (`Bella Bistro Website`) with the client message:
   > *"I need a modern website for my restaurant with online booking. Finish it ASAP."*
3. Point out the **Consent Notice** blocking AI calls until the developer clicks **I consent — Analyse messages**.
4. Click **I consent — Analyse messages** -> point out the 4 real pipeline steps (`Reading`, `Checking quotes`, `Finding conflicts`, `Ranking questions`), **Confirmed** (`website for my restaurant`, `online booking`), **Unclear** (`booking type`, `modern`, `ASAP`), **Missing** (`pages`, `content`, `budget`, `acceptance`), and the top 3 ranked questions.
5. **Signature interaction**: Click the `“online booking”` quote pill -> Conversation scrolls into view and sweeps highlighter-yellow across the exact client words.

### 0:45 – 1:40 | Clarification Reply & What Changed
1. In **Questions**, click **Copy all (WhatsApp)** -> copies formatted questions and moves the workflow stage tracker to **Wait**.
2. In **Conversation** (`Sender: Client`), paste the follow-up reply and click **Save & analyse**:
   > `Table reservations only. Home, Menu and Contact. I will send photos. Delivery on 20 December 2026.`
3. Show the **Updated** badges and readiness meter jump: `Booking flow`, `Pages`, `Content`, and `Deadline` are now **Confirmed** with exact quotes; `Budget` and `Acceptance` stay **Missing** (no hallucinated defaults).

### 1:40 – 2:20 | Conflict Detection Example
1. Paste a conflicting reply (`Sender: Client`) and click **Save & analyse**:
   > `Actually change it to 25 December 2026.`
2. Show the **Conflict Card** on `Deadline & timeline`:
   - Both values (`20 December 2026` and `25 December 2026`) appear side by side with clickable source quotes (`m2` and `m3`).
   - Status automatically switches to **Conflict / Unclear** — never silently overwritten.
3. Click **Choose this** on `25 December 2026` -> conflict resolves cleanly with full `editHistory`.

### 2:20 – 3:00 | Editable Brief, Approval & PDF Invalidation
1. Open the **Brief** tab: show confirmed checklist (confirmed items only) and `"To be confirmed"` for unresolved fields (`Budget`, `Acceptance`).
2. Edit `Budget` to `$4,500` and `Acceptance Criteria` to `Client approves staging site`, enter change note `Confirmed scope and budget`, and save as a new numbered version.
3. Click **Record approval**, confirm `Marco Rossi`, submit -> green **Approved** stamp appears.
4. Click **Download PDF** -> open the downloaded PDF showing header, status (`Approved`), sections, confirmed checklist, approval record, and page numbers.
5. Make one small brief edit -> show the **"Approval no longer valid"** banner proving scope changes automatically invalidate prior sign-off.

---

## Fallback Plan If Groq or the Internet Fails Live
1. **Option A — Switch to deterministic offline fixtures (`LLM_MODE=mock`)**:
   - In `ai\.env`, set `LLM_MODE=mock` and restart Uvicorn (`uv run uvicorn app.main:app --host 127.0.0.1 --port 8000`). The full LangGraph pipeline, QuoteGuard+, Conflict Finder, Question Ranker, and Restaurant Demo run 100% locally with zero internet.
2. **Option B — Demonstrate graceful AI-outage degradation**:
   - Stop the AI service (`Ctrl+C` in the AI terminal) and paste a message or click **Run analysis**.
   - Show judges: the message is STILL saved verbatim, the last valid brief remains intact, the UI displays **"AI analysis unavailable"** with the backend's rule-based gap checklist and **Retry** button, and manual editing + PDF export continue working uninterrupted.

---

## Optional Live Connector Verification
- **Telegram** (if `TELEGRAM_BOT_TOKEN` set): open **Connector** tab -> **Create 30m invite** -> open link in Telegram -> check consent message, send reply, send approved questions, send PDF with `Approve brief` / `Request changes` buttons, verify unbound chat rejection.
- **Gmail** (if `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` / `TOKEN_ENCRYPTION_KEY` set): **Connect Gmail** -> **Choose thread** -> **Sync replies** (verify quoted text stripped, `rawText` preserved) -> send approved questions & PDF inside same thread -> **Disconnect** to revoke tokens.
