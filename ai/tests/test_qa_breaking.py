from fastapi.testclient import TestClient
from app.config import Settings
from app.main import create_app
from app.schemas import SLOTS

TEST_SECRET = "qa-secret-123"


def make_client():
    settings = Settings(
        environment="test",
        ai_shared_secret=TEST_SECRET,
        llm_mode="mock",
        prompt_char_budget=10000,
        max_input_chars=40000,
    )
    return TestClient(create_app(settings=settings))


def test_empty_and_whitespace_messages_handled_gracefully():
    client = make_client()
    headers = {"X-AI-Secret": TEST_SECRET}

    res_empty_list = client.post(
        "/analyze",
        headers=headers,
        json={"projectId": "empty-1", "messages": [], "currentRequirements": []},
    )
    assert res_empty_list.status_code == 200
    assert 12 <= len(res_empty_list.json()["requirements"]) <= 25
    assert res_empty_list.json()["action"] == "ask"

    res_blank_msg = client.post(
        "/analyze",
        headers=headers,
        json={
            "projectId": "empty-2",
            "messages": [{"id": "m1", "sender": "client", "text": "   ", "sentAt": ""}],
            "currentRequirements": [],
        },
    )
    assert res_blank_msg.status_code == 200
    assert res_blank_msg.json()["action"] == "ask"


def test_very_long_input_returns_input_too_large():
    client = make_client()
    res = client.post(
        "/analyze",
        headers={"X-AI-Secret": TEST_SECRET},
        json={
            "projectId": "long-1",
            "messages": [
                {
                    "id": "m1",
                    "sender": "client",
                    "text": "Need a website. " * 1000,
                    "sentAt": "2026-12-10T10:00:00Z",
                }
            ],
            "currentRequirements": [],
        },
    )
    assert res.status_code == 413
    assert res.json()["error"]["code"] == "INPUT_TOO_LARGE"


def test_hindi_and_mixed_language_text_safe():
    client = make_client()
    headers = {"X-AI-Secret": TEST_SECRET}

    # Mixed Hindi + English with Rupee symbol
    res_mixed = client.post(
        "/analyze",
        headers=headers,
        json={
            "projectId": "hi-mix",
            "messages": [
                {
                    "id": "m1",
                    "sender": "client",
                    "text": "हमें अपने restaurant के लिए modern website चाहिए with online booking, budget ₹50,000, delivery 20 December 2026.",
                    "sentAt": "2026-12-10T10:00:00Z",
                }
            ],
            "currentRequirements": [],
        },
    )
    assert res_mixed.status_code == 200
    reqs_mixed = res_mixed.json()["requirements"]
    by_slot = {r["slot"]: r for r in reqs_mixed}
    assert by_slot["budget"]["status"] == "confirmed"
    assert by_slot["budget"]["sources"][0]["quote"] == "₹50,000"
    assert by_slot["deadline"]["status"] == "confirmed"
    assert any(r["slot"] == "design" and r["status"] == "unclear" for r in reqs_mixed)

    # Pure Hindi text does not crash
    res_pure_hi = client.post(
        "/analyze",
        headers=headers,
        json={
            "projectId": "hi-pure",
            "messages": [
                {
                    "id": "m1",
                    "sender": "client",
                    "text": "मुझे अपने रेस्तरां के लिए एक वेबसाइट चाहिए।",
                    "sentAt": "2026-12-10T10:00:00Z",
                }
            ],
            "currentRequirements": [],
        },
    )
    assert res_pure_hi.status_code == 200
    assert res_pure_hi.json()["action"] == "ask"
