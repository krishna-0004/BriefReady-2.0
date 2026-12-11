# BriefReady: agent rules

BriefReady is an agentic AI workspace that turns a vague client request into an evidence-backed, client-approved project brief.

Before any work, read `docs/SPEC.md` (what to build) and `docs/PROGRESS.md` (what is done). The spec is the source of truth. Do not add features it does not list.

## 1. Anti-loop rules (highest priority)

1. Work on ONE phase only, the one in the current prompt. Never start the next one.
2. For any single failing command, test or bug: at most 2 fix attempts. Each attempt needs a new hypothesis. Never rerun the same command unchanged.
3. If it still fails after attempt 2: stop working on that item, write it under "BLOCKED" in `docs/PROGRESS.md` (error, what you tried, what the user must do), then continue with items that do not depend on it.
4. Never start a long-running process in the foreground (`npm run dev`, `uvicorn`, `node server.mjs`, Telegram polling). Start it in the background, check it once with a request that has a 10 second timeout, then stop it.
5. No watch modes and no interactive prompts. Use `vitest run`, `node --test`, `pytest`, and `--yes` style flags. Every test and network call has a timeout.
6. If a command gives no result within 3 minutes (installs: 8 minutes), stop it and count it as one attempt.
7. Browser check: one pass per screen. If the browser tool fails twice, skip it and write a manual checklist.
8. When the phase's "Done when" list passes: run the full test set once, update `docs/PROGRESS.md`, give the report, and STOP. No extra refactor, polish or re-verification after that.
9. Never make a test pass by deleting it, skipping it, weakening its assertion or hardcoding the expected output. Report it as BLOCKED instead.

## 2. Safety

- Do NOT use Git or GitHub. No `git` command at all, no `git init`.
- Never delete or overwrite existing user files without reading them first. Extend what exists.
- Stay inside this project folder.
- Secrets live only in `.env` files. Never print them, hardcode them or put them in frontend code. Keep `.env.example` files up to date.
- If a key or credential is missing, build the feature to fail gracefully, test it with mocks, and list the missing value in the report.

## 3. Folder structure (follow exactly)

```
BriefReady/
├── ai/
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── schemas.py
│   │   ├── graph/        (state.py, build.py, nodes/)
│   │   ├── services/     (groq_client.py)
│   │   └── prompts/
│   ├── tests/
│   ├── pyproject.toml
│   └── .env.example
├── backend/
│   ├── configs/
│   ├── controllers/
│   ├── middlewares/
│   ├── models/
│   ├── routes/
│   ├── services/
│   ├── test/
│   ├── utils/
│   ├── validators/
│   ├── .env
│   ├── .env.example
│   ├── .gitignore
│   ├── app.mjs
│   ├── package.json
│   └── server.mjs
├── docs/                 (SPEC.md, PROGRESS.md, API.md, DEMO.md)
├── frontend/
│   ├── src/              (api/, components/, features/, pages/, hooks/, context/, lib/, styles/)
│   ├── index.html
│   ├── package.json
│   └── .env.example
├── tmp/                  (logs and scratch output only)
├── .gitignore
├── AGENTS.md
└── README.md
```

Add no other top-level folders or files.

## 4. Stack and code style

- Frontend: React + Vite, JavaScript/JSX, Tailwind CSS, Axios, Lucide React.
- Backend: Node.js + Express, ESM `.mjs` files, Mongoose, Zod. 
- AI: Python 3.12, uv, FastAPI, Uvicorn, LangGraph, Pydantic, Groq Python SDK.
- Connectors and PDF: Telegraf, googleapis, Nodemailer, PDFKit.
- NO TypeScript. No paid services. No vector database, no LangSmith.
- Use current stable package versions and follow each one's current setup docs.
- Layering: routes -> validators/middlewares -> controllers -> services -> models. Controllers stay thin.
- Small files, clear names, one error format: `{ "error": { "code", "message" } }`.
- Ports: frontend 5173, backend 5000, AI service 8000.

## 5. Report format at the end of a phase

1. Built (short bullets)
2. Test results (real command and real pass/fail counts)
3. BLOCKED or not verified (say "none" if none)
4. What the user must do now
Then stop.
