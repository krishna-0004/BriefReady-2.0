# BriefReady

Agentic AI workspace that turns vague client requests into an evidence-backed, client-approved project brief across manual paste, Telegram, and Gmail.

## Architecture

- `frontend/` — React + Vite + Tailwind CSS + Axios + Lucide React (port `5173`)
- `backend/` — Node.js + Express + Mongoose + Zod + Telegraf + googleapis + Nodemailer + PDFKit (port `5000`)
- `ai/` — Python 3.12 + uv + FastAPI + Uvicorn + LangGraph + Groq Python SDK (port `8000`)

## Clean Windows Laptop Setup

### 1. Install Prerequisites
1. **Node.js 22 LTS** (`node -v` >= 22) and **npm** (`npm -v` >= 10)
2. **Python 3.12+** and **`uv`** (`winget install astral-sh.uv`)
3. **MongoDB Community Server** running locally on `127.0.0.1:27017` (or a free MongoDB Atlas URI)

### 2. Configure & Install Backend
```powershell
cd backend
copy .env.example .env
npm install
```
Generate a strong `JWT_SECRET` in PowerShell and paste it into `backend\.env`:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Ensure `AI_SHARED_SECRET` in `backend\.env` matches `AI_SHARED_SECRET` in `ai\.env`.

#### Backend Environment Variables (`backend\.env`)
| Variable | Purpose |
| --- | --- |
| `PORT` | Backend HTTP port (`5000`) |
| `NODE_ENV` | `development`, `test`, or `production` |
| `MONGODB_URI` | MongoDB connection URI (`mongodb://127.0.0.1:27017/briefready`) |
| `JWT_SECRET` | Random secret (`16+` chars) for signing auth cookies & OAuth state |
| `JWT_EXPIRES_IN` | JWT session expiry (e.g. `7d`) |
| `FRONTEND_URL` | Allowed CORS origin (`http://localhost:5173`) |
| `AI_SERVICE_URL` | Private FastAPI URL (`http://127.0.0.1:8000`) |
| `AI_SHARED_SECRET` | Shared secret sent in `X-AI-Secret` header |
| `AI_TIMEOUT_MS` | AI HTTP timeout in ms (`25000`) |
| `TELEGRAM_BOT_TOKEN` | Optional BotFather token; leave blank if unused |
| `TELEGRAM_BOT_USERNAME` | Optional bot username without `@` for `t.me` invite links |
| `GMAIL_CLIENT_ID` | Optional Google OAuth 2.0 Client ID |
| `GMAIL_CLIENT_SECRET` | Optional Google OAuth 2.0 Client Secret |
| `GMAIL_REDIRECT_URI` | Google OAuth redirect URI (`http://localhost:5000/api/connectors/gmail/callback`) |
| `TOKEN_ENCRYPTION_KEY` | 32-byte key (64 hex chars) for AES-256-GCM Gmail token storage |

### 3. Configure & Install AI Service
```powershell
cd ai
copy .env.example .env
uv sync --python 3.12
```
For offline/deterministic demo without hitting Groq quota, keep `LLM_MODE=mock`. For live Groq extraction, set `LLM_MODE=live` and add `GROQ_API_KEY=...`.

#### AI Environment Variables (`ai\.env`)
| Variable | Purpose |
| --- | --- |
| `PORT` | AI service port (`8000`) |
| `ENVIRONMENT` | `development`, `test`, or `production` |
| `AI_SHARED_SECRET` | Must match `backend\.env` `AI_SHARED_SECRET` |
| `LLM_MODE` | `mock` (deterministic fixtures) or `live` (Groq API) |
| `GROQ_API_KEY` | Groq API key (only needed when `LLM_MODE=live`) |
| `GROQ_MODEL` | Model ID (`openai/gpt-oss-20b`) |
| `GROQ_TIMEOUT_SECONDS` | Request timeout in seconds (`20`) |
| `MAX_INPUT_CHARS` | Hard input payload cap (`40000`) |
| `PROMPT_CHAR_BUDGET` | Windowed prompt budget (`10000`) |
| `MAX_OUTPUT_TOKENS` | Max model completion tokens (`2048`) |

### 4. Configure & Install Frontend
```powershell
cd frontend
copy .env.example .env
npm install
```

#### Frontend Environment Variables (`frontend\.env`)
| Variable | Purpose |
| --- | --- |
| `VITE_API_URL` | Backend base URL (`http://localhost:5000/api`) |

---

## Connector Setup (Optional)

Without Telegram or Gmail credentials, BriefReady starts normally and displays **"Not configured"** in the Connector tab while Manual mode works completely.

### Telegram (BotFather)
1. Open `@BotFather` in Telegram and send `/newbot`.
2. Choose a display name (e.g. `BriefReady Assistant`) and a username ending in `bot` (e.g. `my_briefready_bot`).
3. Copy the HTTP API token into `backend\.env` as `TELEGRAM_BOT_TOKEN=...`.
4. Copy the username (without `@`) into `backend\.env` as `TELEGRAM_BOT_USERNAME=...`.
5. Restart the backend; long polling starts automatically without blocking startup.

### Gmail (Google Cloud OAuth Test Mode)
1. Open Google Cloud Console and create (or select) a project.
2. Enable the **Gmail API** under **APIs & Services -> Library**.
3. Go to **APIs & Services -> OAuth consent screen**:
   - Choose **External**, fill in app name (`BriefReady`) and developer contact email.
   - Add scopes: `https://www.googleapis.com/auth/gmail.readonly` and `https://www.googleapis.com/auth/gmail.send`.
   - Under **Test users**, add your developer Gmail address (and any test account you will sign in with; keep Publishing Status as **Testing**).
4. Go to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**:
   - Application type: **Web application**.
   - Authorized redirect URI: `http://localhost:5000/api/connectors/gmail/callback`.
5. Copy the Client ID and Client Secret into `backend\.env` (`GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI`).
6. Generate a 64-character hex encryption key in PowerShell:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Paste the output into `backend\.env` as `TOKEN_ENCRYPTION_KEY=...`.
   *(Note: Google OAuth test-mode refresh tokens expire after 7 days; if expired, the UI displays **Reconnect**.)*

---

## Running All Services (Windows PowerShell)

Open three separate PowerShell terminals:

**Terminal 1 — AI Service (port 8000):**
```powershell
cd ai
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
```

**Terminal 2 — Backend (port 5000):**
```powershell
cd backend
npm start
```

**Terminal 3 — Frontend (port 5173):**
```powershell
cd frontend
npm run dev
```

Verify before opening the browser:
- `http://127.0.0.1:8000/health` returns `{"status":"ok",...}`
- `http://localhost:5000/api/health` returns `{"status":"ok","database":"connected",...}`
- Open `http://localhost:5173` in Chrome or Edge.

## Running Tests & Build

**Backend tests (uses `mongodb-memory-server`):**
```powershell
cd backend
npm test
```

**AI service tests:**
```powershell
cd ai
uv run pytest -v
```

**Frontend tests & production build:**
```powershell
cd frontend
npm test
npm run build
```
