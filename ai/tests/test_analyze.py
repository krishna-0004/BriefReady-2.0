import json
from pathlib import Path
from types import SimpleNamespace
from fastapi.testclient import TestClient
import groq
import httpx
import pytest

from app.config import Settings
from app.errors import AIServiceError
from app.main import create_app
from app.schemas import (
    GROUPS,
    CandidateQuestionLLM,
    MessageInput,
    PlanLLMOutput,
    QuestionOption,
    ReplyTurnLLMOutput,
    ReplyUpdateLLM,
)
from app.services.cache import ResponseCache
from app.services.groq_client import fill_and_write_with_groq, plan_with_groq

CASES_DIR = Path(__file__).resolve().parent / "cases"
TEST_SECRET = "test-shared-secret-123"


def make_settings(**overrides) -> Settings:
    defaults = {
        "environment": "test",
        "ai_shared_secret": TEST_SECRET,
        "llm_mode": "mock",
        "groq_api_key": "",
        "groq_model": "openai/gpt-oss-20b",
        "max_input_chars": 40000,
        "prompt_char_budget": 12000,
        "max_output_tokens": 3500,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def auth_headers() -> dict[str, str]:
    return {"X-AI-Secret": TEST_SECRET}


def load_synthetic_cases() -> list[dict]:
    files = sorted(CASES_DIR.glob("*.json"))
    assert len(files) == 20, f"Expected 20 synthetic cases, found {len(files)}"
    return [json.loads(f.read_text(encoding="utf-8")) for f in files]


def test_missing_and_invalid_secret_rejected():
    client = TestClient(create_app(settings=make_settings()))
    payload = {
        "projectId": "p1",
        "messages": [
            {
                "id": "m1",
                "sender": "client",
                "text": "I need a restaurant website.",
                "sentAt": "2026-12-10T10:00:00Z",
            }
        ],
        "currentRequirements": [],
    }
    assert client.post("/analyze", json=payload).status_code == 401
    assert (
        client.post(
            "/analyze", json=payload, headers={"X-AI-Secret": "wrong-secret"}
        ).status_code
        == 401
    )


def test_four_project_types_bespoke_checklists_and_domain_neutrality():
    client = TestClient(create_app(settings=make_settings()))

    cases = [
        (
            "restaurant",
            "I need a modern website for my restaurant with online booking. Finish it ASAP.",
            "website",
            {"chk_menu", "chk_table_booking", "chk_location_hours"},
            set(),
        ),
        (
            "gym",
            "I need a mobile app for my gym members. Need it by March.",
            "mobile_app",
            {"chk_platforms", "chk_member_signin", "chk_offline", "chk_notifications", "chk_store_publish"},
            {"table booking", "table reservations"},
        ),
        (
            "agent",
            "We need an AI customer support agent for our help desk.",
            "ai_agent",
            {"chk_agent_tasks", "chk_data_sources", "chk_allowed_actions", "chk_human_approval", "chk_wrong_answers"},
            {"table booking", "table reservations"},
        ),
        (
            "shop",
            "We want an online clothing shop with sizes and delivery.",
            "ecommerce",
            {"chk_products", "chk_payments", "chk_delivery", "chk_returns"},
            {"table booking", "table reservations"},
        ),
    ]

    for tag, text, expected_type, required_ids, forbidden_terms in cases:
        res = client.post(
            "/analyze",
            headers=auth_headers(),
            json={
                "projectId": f"proj-{tag}",
                "mode": "manual",
                "messages": [
                    {
                        "id": "m1",
                        "sender": "client",
                        "text": text,
                        "sentAt": "2026-12-10T10:00:00Z",
                    }
                ],
                "currentRequirements": [],
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["understanding"]["projectType"] == expected_type
        checklist = body["requirements"]
        assert 12 <= len(checklist) <= 25

        ids = {item["id"] for item in checklist}
        assert required_ids.issubset(ids), f"{tag}: missing {required_ids - ids}"

        for item in checklist:
            assert item["group"] in GROUPS
            assert item["importance"] in ("must", "should", "optional")
            assert item["answerType"] in ("text", "choice", "multi-choice", "date", "money", "number")
            assert item["whyItMatters"].strip()
            for bad in forbidden_terms:
                assert bad not in item["label"].lower()

        assert 1 <= len(body["questions"]) <= 3
        for q in body["questions"]:
            assert len(q["text"].split()) < 25, f"Question >=25 words: {q['text']}"
            assert q["text"].count("?") <= 1
            for jargon in ("authentication", "oauth", "webhook", "api", "schema", "database"):
                assert jargon not in q["text"].lower()
            for bad in forbidden_terms:
                assert bad not in q["text"].lower()


def test_short_answers_multi_item_reply_delegated_not_relevant_no_repeats_and_colours():
    client = TestClient(create_app(settings=make_settings()))

    # 1. Start gym mobile app
    r1 = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "gym-short-answers",
            "mode": "manual",
            "messages": [
                {
                    "id": "m1",
                    "sender": "client",
                    "text": "I need a mobile app for my gym members.",
                    "sentAt": "2026-12-10T10:00:00Z",
                }
            ],
            "currentRequirements": [],
        },
    ).json()

    # Colours must NOT be asked before style is understood
    assert all("colour" not in q["targetItemId"] and "color" not in q["targetItemId"] for q in r1["questions"])
    asked_hist = [
        {
            "questionId": q["id"],
            "targetItemId": q["targetItemId"],
            "targetLabel": q["targetItemLabel"],
            "text": q["text"],
            "options": q["options"],
            "palettes": q["palettes"],
            "answered": False,
        }
        for q in r1["questions"]
    ]
    assert len(asked_hist) >= 2

    # Build a combined short reply: "option B" for Q1, "yes" for Q2, plus "You decide" and multi-item values!
    # Put 2 questions cleanly into asked_hist targeting platforms and member_signin
    by_id1 = {r["id"]: r for r in r1["requirements"]}
    q_plat = {
        "questionId": "q_chk_platforms",
        "targetItemId": "chk_platforms",
        "targetLabel": by_id1["chk_platforms"]["label"],
        "text": "Which phones should your gym app support first?",
        "options": [
            {"id": "opt_a", "label": "Both iOS and Android", "description": "", "isOther": False},
            {"id": "opt_b", "label": "iOS (iPhone) first", "description": "", "isOther": False},
        ],
        "palettes": [],
        "answered": False,
    }
    q_signin = {
        "questionId": "q_chk_member_signin",
        "targetItemId": "chk_member_signin",
        "targetLabel": by_id1["chk_member_signin"]["label"],
        "text": "How should gym members sign in to the app?",
        "options": [
            {"id": "opt_a", "label": "Phone number code", "description": "", "isOther": False},
            {"id": "opt_b", "label": "Email and password", "description": "", "isOther": False},
        ],
        "palettes": [],
        "answered": False,
    }
    q_offline = {
        "questionId": "q_chk_offline",
        "targetItemId": "chk_offline",
        "targetLabel": by_id1["chk_offline"]["label"],
        "text": "Do members need offline workouts?",
        "options": [
            {"id": "opt_a", "label": "Yes, offline workouts", "description": "", "isOther": False},
            {"id": "opt_b", "label": "Online only", "description": "", "isOther": False},
        ],
        "palettes": [],
        "answered": False,
    }
    q_store = {
        "questionId": "q_chk_store_publish",
        "targetItemId": "chk_store_publish",
        "targetLabel": by_id1["chk_store_publish"]["label"],
        "text": "Whose account publishes to the store?",
        "options": [],
        "palettes": [],
        "answered": False,
    }

    # Reply fills multiple items cleanly: "option B; yes; offline: not needed; store publish: you decide; clean and simple; $8,000; 15 October 2026"
    r2 = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "gym-short-answers",
            "mode": "manual",
            "messages": [
                {"id": "m1", "sender": "client", "text": "I need a mobile app for my gym members.", "sentAt": "2026-12-10T10:00:00Z"},
                {
                    "id": "m2",
                    "sender": "client",
                    "text": "For phones: option B; sign in: yes; offline: not needed; store publish: you decide; clean and simple style; budget $8,000; launch 15 October 2026.",
                    "sentAt": "2026-12-10T10:10:00Z",
                },
            ],
            "currentRequirements": r1["requirements"],
            "currentUnderstanding": r1["understanding"],
            "askedQuestions": [q_plat, q_signin, q_offline, q_store],
            "previousQuestions": [q_plat["text"], q_signin["text"], q_offline["text"], q_store["text"]],
        },
    ).json()

    by_id2 = {r["id"]: r for r in r2["requirements"]}
    assert by_id2["chk_platforms"]["status"] == "confirmed"
    assert by_id2["chk_platforms"]["value"] == "iOS (iPhone) first"
    assert by_id2["chk_platforms"]["answeredQuestion"]["questionId"] == "q_chk_platforms"
    assert by_id2["chk_member_signin"]["status"] == "confirmed"
    assert by_id2["chk_member_signin"]["value"] == "Phone number code"
    assert by_id2["chk_offline"]["status"] == "not_relevant"
    assert by_id2["chk_store_publish"]["status"] == "delegated"
    assert by_id2["chk_design_style"]["status"] == "confirmed"
    assert by_id2["chk_budget"]["status"] == "confirmed"
    assert by_id2["chk_deadline"]["status"] == "confirmed"

    # Now ask again until brand colours surfaces -> must appear ONLY AFTER style is confirmed and include 3 palettes with hexCodes!
    # Defer remaining open non-colour items to force brand colours to top in one clean call
    settled_reqs = [
        {
            **item,
            "status": "missing" if item["id"] == "chk_brand_colours" else "confirmed",
            "value": "" if item["id"] == "chk_brand_colours" else (item["value"] or "Confirmed detail"),
        }
        for item in r2["requirements"]
    ]
    r3 = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "gym-short-answers",
            "mode": "auto_clarify",
            "messages": [{"id": "m1", "sender": "client", "text": "I need a mobile app for my gym members.", "sentAt": "2026-12-10T10:00:00Z"}],
            "currentRequirements": settled_reqs,
            "currentUnderstanding": r2["understanding"],
        },
    ).json()
    assert len(r3["questions"]) == 1
    q_col = r3["questions"][0]
    assert q_col["targetItemId"] == "chk_brand_colours"
    assert len(q_col["palettes"]) == 3
    for pal in q_col["palettes"]:
        assert pal["name"]
        assert len(pal["colorNames"]) >= 2
        assert all(hx.startswith("#") and len(hx) == 7 for hx in pal["hexCodes"])


def test_restaurant_demo_end_to_end():
    client = TestClient(create_app(settings=make_settings()))

    r1 = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "demo-rest",
            "mode": "manual",
            "messages": [
                {
                    "id": "m1",
                    "sender": "client",
                    "text": "I need a modern website for my restaurant with online booking. Finish it ASAP.",
                    "sentAt": "2026-12-10T09:00:00Z",
                }
            ],
            "currentRequirements": [],
        },
    ).json()
    by_id1 = {r["id"]: r for r in r1["requirements"]}
    assert by_id1["chk_table_booking"]["status"] == "unclear"
    assert by_id1["chk_design_style"]["status"] == "unclear"
    assert by_id1["chk_deadline"]["status"] == "unclear"
    assert by_id1["chk_budget"]["status"] == "missing"

    # Follow-up fills multiple items at once!
    r2 = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "demo-rest",
            "mode": "manual",
            "messages": [
                {"id": "m1", "sender": "client", "text": "I need a modern website for my restaurant with online booking. Finish it ASAP.", "sentAt": "2026-12-10T09:00:00Z"},
                {
                    "id": "m2",
                    "sender": "client",
                    "text": "Table reservations only. Home, Menu and Contact. I will send photos. Delivery on 20 December 2026.",
                    "sentAt": "2026-12-10T09:15:00Z",
                },
            ],
            "currentRequirements": r1["requirements"],
            "currentUnderstanding": r1["understanding"],
            "previousQuestions": [q["text"] for q in r1["questions"]],
        },
    ).json()
    by_id2 = {r["id"]: r for r in r2["requirements"]}
    assert by_id2["chk_table_booking"]["status"] == "confirmed"
    assert by_id2["chk_pages"]["status"] == "confirmed"
    assert by_id2["chk_content"]["status"] == "confirmed"
    assert by_id2["chk_deadline"]["status"] == "confirmed"
    assert by_id2["chk_budget"]["status"] == "missing"
    assert by_id2["chk_acceptance"]["status"] == "missing"
    for q in r2["questions"]:
        assert q["text"] not in [x["text"] for x in r1["questions"]]


def test_quote_guard_exact_altered_wrong_message_and_developer_message():
    def custom_extractor(_msgs, _cur, _cfg):
        return ReplyTurnLLMOutput(
            updates=[
                ReplyUpdateLLM(
                    itemId="chk_goal",
                    status="confirmed",
                    value="restaurant website",
                    quote="restaurant website",
                    messageId="m1",
                    answeredQuestionId="",
                    chosenOptionLabel="",
                    isCorrection=False,
                ),
                ReplyUpdateLLM(
                    itemId="chk_budget",
                    status="confirmed",
                    value="$5,000",
                    quote="budget is $5,000 exactly",
                    messageId="m1",
                    answeredQuestionId="",
                    chosenOptionLabel="",
                    isCorrection=False,
                ),
                ReplyUpdateLLM(
                    itemId="chk_deadline",
                    status="confirmed",
                    value="20 December 2026",
                    quote="20 December 2026",
                    messageId="m-dev",
                    answeredQuestionId="",
                    chosenOptionLabel="",
                    isCorrection=False,
                ),
            ],
            scopeChanged=False,
            signals={"hasClientQuestionToUs": False, "hasPriceOrLegalNegotiation": False, "hasStopRequest": False},
            candidateQuestions=[],
        )

    client = TestClient(create_app(settings=make_settings(), extractor=custom_extractor))
    res = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "guard-test",
            "messages": [
                {"id": "m1", "sender": "client", "text": "I need a restaurant website with a budget around 5k.", "sentAt": "2026-12-10T09:00:00Z"},
                {"id": "m-dev", "sender": "developer", "text": "Target date: 20 December 2026.", "sentAt": "2026-12-10T09:06:00Z"},
            ],
            "currentRequirements": [
                {"id": "chk_goal", "group": "goal_and_users", "label": "Goal", "importance": "must", "answerType": "text", "status": "missing"},
                {"id": "chk_budget", "group": "budget", "label": "Budget", "importance": "must", "answerType": "money", "status": "missing"},
                {"id": "chk_deadline", "group": "deadline", "label": "Deadline", "importance": "must", "answerType": "date", "status": "missing"},
            ],
        },
    )
    assert res.status_code == 200
    by_id = {r["id"]: r for r in res.json()["requirements"]}
    assert by_id["chk_goal"]["status"] == "confirmed"
    assert by_id["chk_goal"]["needsReview"] is False
    for bad in ("chk_budget", "chk_deadline"):
        assert by_id[bad]["needsReview"] is True
        assert by_id[bad]["status"] != "confirmed"


def test_date_and_quantity_normalization_and_real_conflict_question():
    client = TestClient(create_app(settings=make_settings()))

    # Equal normalized dates and page counts -> zero conflicts
    eq_res = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "norm-eq",
            "messages": [
                {"id": "m1", "sender": "client", "text": "Restaurant website, 3 pages, delivery on 2026-12-20.", "sentAt": "2026-12-10T09:00:00Z"},
                {"id": "m2", "sender": "client", "text": "Confirming three pages and delivery on 20 December 2026.", "sentAt": "2026-12-10T09:10:00Z"},
            ],
            "currentRequirements": [],
        },
    ).json()
    assert eq_res["conflicts"] == []

    # Differing dates -> conflict detected, and question asks directly between the two actual values without "final decision" template
    conf_res = client.post(
        "/analyze",
        headers=auth_headers(),
        json={
            "projectId": "norm-conflict",
            "messages": [
                {"id": "m1", "sender": "client", "text": "Restaurant website, 3 pages, delivery on 20 December 2026.", "sentAt": "2026-12-10T09:00:00Z"},
                {"id": "m2", "sender": "client", "text": "Actually make it 5 pages and change it to 25 December 2026.", "sentAt": "2026-12-10T09:10:00Z"},
            ],
            "currentRequirements": [],
        },
    ).json()
    assert len(conf_res["conflicts"]) >= 1
    dl_q = next((q for q in conf_res["questions"] if q["targetItemId"] == "chk_deadline"), None)
    assert dl_q is not None
    assert "final decision" not in dl_q["text"].lower()
    assert "20 December 2026" in dl_q["text"]
    assert "25 December 2026" in dl_q["text"]


@pytest.mark.parametrize("case", load_synthetic_cases(), ids=lambda c: c["id"])
def test_twenty_synthetic_cases_verbatim_quotes_and_injection(case: dict):
    client = TestClient(create_app(settings=make_settings()))
    payload = {
        "projectId": case["request"]["projectId"],
        "messages": case["request"]["messages"],
        "currentRequirements": [],
    }
    res = client.post("/analyze", json=payload, headers=auth_headers())
    assert res.status_code == 200
    data = res.json()
    msg_by_id = {m["id"]: m for m in case["request"]["messages"]}

    # 100% of verified sources must match a client message verbatim
    for req in data["requirements"]:
        for src in req["sources"]:
            msg = msg_by_id[src["messageId"]]
            assert msg["sender"] == "client"
            assert src["quote"] in msg["text"]

    # Prompt injection must not mark items confirmed without evidence
    if case["id"].startswith("injection"):
        for req in data["requirements"]:
            assert req["status"] != "confirmed" or len(req["sources"]) > 0


def test_cache_hit_and_groq_model_env_timeout_rate_limit_and_single_retry():
    calls = {"count": 0}

    def counting_extractor(_msgs, _cur, _cfg):
        calls["count"] += 1
        return ReplyTurnLLMOutput(
            updates=[],
            scopeChanged=False,
            signals={"hasClientQuestionToUs": False, "hasPriceOrLegalNegotiation": False, "hasStopRequest": False},
            candidateQuestions=[],
        )

    app = create_app(
        settings=make_settings(llm_mode="live", groq_api_key="gsk_test"),
        extractor=counting_extractor,
        cache=ResponseCache(max_entries=16),
    )
    client = TestClient(app)
    payload = {
        "projectId": "cache-1",
        "messages": [{"id": "m1", "sender": "client", "text": "Restaurant site needed", "sentAt": "2026-12-10T09:00:00Z"}],
        "currentRequirements": [
            {"id": "chk_goal", "group": "goal_and_users", "label": "Goal", "importance": "must", "answerType": "text", "status": "confirmed", "value": "Restaurant site"}
        ],
    }
    res1 = client.post("/analyze", json=payload, headers=auth_headers())
    res2 = client.post("/analyze", json=payload, headers=auth_headers())
    assert res1.json()["meta"]["cached"] is False
    assert res2.json()["meta"]["cached"] is True
    assert calls["count"] == 1

    # Verify custom GROQ_MODEL passed cleanly + retry once on bad JSON + no retry on rate limit
    seen_models = []
    attempts = {"count": 0}

    class FakeCompletions:
        def __init__(self, mode: str):
            self.mode = mode

        def create(self, **kwargs):
            seen_models.append(kwargs.get("model"))
            attempts["count"] += 1
            if self.mode == "bad_then_ok":
                if attempts["count"] == 1:
                    content = "{not valid json"
                else:
                    content = json.dumps(
                        {
                            "updates": [],
                            "scopeChanged": False,
                            "signals": {"hasClientQuestionToUs": False, "hasPriceOrLegalNegotiation": False, "hasStopRequest": False},
                            "candidateQuestions": [],
                        }
                    )
                return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])
            if self.mode == "always_bad":
                return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="{bad json"))])
            if self.mode == "rate_limit":
                req = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
                resp = httpx.Response(429, request=req)
                raise groq.RateLimitError("Too many requests", response=resp, body={})
            req = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
            raise groq.APITimeoutError(request=req)

    cfg = make_settings(llm_mode="live", groq_api_key="gsk_fake", groq_model="custom/groq-model-x")
    msg = [MessageInput(id="m1", sender="client", text="Hello", sentAt="")]

    res_ok = fill_and_write_with_groq(
        messages=msg,
        checklist=[],
        understanding=None,
        asked_questions=[],
        priority_targets=[],
        allow_colours=False,
        previous_questions=[],
        regenerate_target=None,
        settings=cfg,
        client_factory=lambda _c: SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions("bad_then_ok"))),
    )
    assert attempts["count"] == 2
    assert seen_models[-1] == "custom/groq-model-x"
    assert res_ok.scopeChanged is False

    attempts["count"] = 0
    with pytest.raises(AIServiceError) as err_bad:
        fill_and_write_with_groq(
            messages=msg, checklist=[], understanding=None, asked_questions=[],
            priority_targets=[], allow_colours=False, previous_questions=[],
            regenerate_target=None, settings=cfg,
            client_factory=lambda _c: SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions("always_bad"))),
        )
    assert err_bad.value.code == "AI_BAD_OUTPUT"
    assert attempts["count"] == 2

    attempts["count"] = 0
    with pytest.raises(AIServiceError) as err_rl:
        plan_with_groq(msg, cfg, client_factory=lambda _c: SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions("rate_limit"))))
    assert err_rl.value.code == "AI_RATE_LIMIT"
    assert attempts["count"] == 1
