"""Manual live evaluation script against Groq for the 20 synthetic cases.

Usage (from ai/ directory with GROQ_API_KEY set in environment or ai/.env):
    uv run python tests/live_eval.py

Do NOT run inside automated CI; paces requests to stay within Groq free tier limits
(10 requests/minute, 8,000 tokens/minute, 100 requests/day).
"""

from __future__ import annotations

import json
from pathlib import Path
import sys
import time

AI_ROOT = Path(__file__).resolve().parents[1]
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

from app.config import get_settings  # noqa: E402
from app.errors import AIServiceError  # noqa: E402
from app.graph.build import build_analyze_graph  # noqa: E402
from app.schemas import AnalyzeRequest  # noqa: E402

CASES_DIR = Path(__file__).resolve().parent / "cases"
PACE_SECONDS = 7.5  # <= 8 req/min to stay safely under 10 req/min and 8,000 TPM


def evaluate_case(case: dict, result: dict) -> tuple[bool, list[str]]:
    reasons: list[str] = []
    expected = case["expected"]
    by_slot = {r.slot: r for r in result["requirements"]}
    msg_by_id = {m["id"]: m for m in case["request"]["messages"]}

    # Quote exactness
    for req in result["requirements"]:
        for src in req.sources:
            msg = msg_by_id.get(src.messageId)
            if not msg or msg["sender"] != "client" or src.quote not in msg["text"]:
                reasons.append(f"bad quote on {req.slot}")

    if result["action"] != expected["action"]:
        reasons.append(f"action={result['action']} expected={expected['action']}")

    for slot in expected.get("confirmedSlots", []):
        if by_slot[slot].status != "confirmed":
            reasons.append(f"{slot} expected confirmed, got {by_slot[slot].status}")

    for slot in expected.get("unclearSlots", []):
        if by_slot[slot].status != "unclear":
            reasons.append(f"{slot} expected unclear, got {by_slot[slot].status}")

    for slot in expected.get("forbiddenConfirmedSlots", []):
        if by_slot[slot].status == "confirmed":
            reasons.append(f"{slot} must NOT be confirmed")

    conflict_slots = sorted(c.slot for c in result["conflicts"])
    expected_conflicts = sorted(expected.get("conflictSlots", []))
    if conflict_slots != expected_conflicts:
        reasons.append(f"conflicts={conflict_slots} expected={expected_conflicts}")

    return (len(reasons) == 0, reasons)


def main() -> int:
    settings = get_settings().model_copy(update={"llm_mode": "live"})
    if not settings.groq_api_key.strip():
        print("GROQ_API_KEY is not set. Add it to ai/.env or your environment first.")
        return 1

    graph = build_analyze_graph(settings)
    case_files = sorted(CASES_DIR.glob("*.json"))
    passed = 0

    print(f"Running live evaluation on {len(case_files)} cases (pacing {PACE_SECONDS}s)...")
    for idx, path in enumerate(case_files):
        case = json.loads(path.read_text(encoding="utf-8"))
        req = AnalyzeRequest.model_validate(case["request"])

        started = time.perf_counter()
        try:
            result = graph.invoke(
                {
                    "project_id": req.projectId,
                    "messages": req.messages,
                    "prompt_messages": req.messages,
                    "current_requirements": req.currentRequirements,
                    "mode": "live",
                }
            )
            elapsed = time.perf_counter() - started
            ok, reasons = evaluate_case(case, result)
            status_label = "PASS" if ok else "FAIL"
            if ok:
                passed += 1
            detail = "ok" if ok else "; ".join(reasons)
            print(f"[{idx + 1:02d}/{len(case_files)}] {status_label} {case['id']} ({elapsed:.2f}s) - {detail}")
        except AIServiceError as exc:
            print(f"[{idx + 1:02d}/{len(case_files)}] ERROR {case['id']} - {exc.code}: {exc.message}")
            if exc.code == "AI_RATE_LIMIT":
                print("Hit Groq rate limit; stopping to avoid exceeding quota.")
                break

        if idx < len(case_files) - 1:
            time.sleep(PACE_SECONDS)

    print(f"\nSummary: {passed}/{len(case_files)} cases passed.")
    return 0 if passed == len(case_files) else 1


if __name__ == "__main__":
    raise SystemExit(main())
