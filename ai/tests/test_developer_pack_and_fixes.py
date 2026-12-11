from fastapi.testclient import TestClient
from app.config import Settings
from app.main import create_app


def _make_client():
    settings = Settings(
        ai_shared_secret="test-secret",
        llm_mode="mock",
        environment="test",
    )
    app = create_app(settings=settings)
    return TestClient(app), {"X-AI-Secret": "test-secret"}


def test_dental_website_mock_mode_rules_exclusions_rupee_and_dev_pack():
    client, headers = _make_client()

    # 1. Vague initial dental clinic message: unsupported mobile/contact page cannot be confirmed
    res1 = client.post(
        "/analyze",
        headers=headers,
        json={
            "projectId": "dental-1",
            "mode": "manual",
            "messages": [
                {
                    "id": "m1",
                    "sender": "client",
                    "sentAt": "2026-12-01T10:00:00Z",
                    "text": "I run a small dental clinic and want a clean and trustworthy website. We need online appointment booking.",
                }
            ],
            "currentRequirements": [],
            "askedQuestions": [],
        },
    )
    assert res1.status_code == 200
    body1 = res1.json()
    reqs1 = {r["itemKey"]: r for r in body1["requirements"]}

    # No item may ever have bare Yes or No value
    for r in body1["requirements"]:
        val = (r.get("value") or "").strip().lower()
        assert val not in ("yes", "no", "true", "false", "ok")

    # Vague initial prompt should NOT confirm contact page or mobile platform
    for r in body1["requirements"]:
        lbl = f"{r['itemKey']} {r['label']} {r['value']}".lower()
        if "contact" in lbl or "mobile" in lbl:
            assert r["status"] != "confirmed"

    # 2. Client reply with rule, exclusion, rupee budget, colours, acceptance, support, Hindi/Marathi note
    msgs2 = [
        {
            "id": "m1",
            "sender": "client",
            "sentAt": "2026-12-01T10:00:00Z",
            "text": "I run a small dental clinic and want a clean and trustworthy website. We need online appointment booking.",
        },
        {
            "id": "m2",
            "sender": "client",
            "sentAt": "2026-12-01T10:05:00Z",
            "text": (
                "No online payments or patient logins needed. Make sure no two patients can book the same time slot. "
                "Pages: Home, Treatments, Appointment Booking, Contact and Location. Blue and teal colours #0F766E #2563EB. "
                "Budget is ₹30,000 to ₹40,000. Go live in 3 weeks. Accepted when test bookings appear immediately "
                "and clinic gets email alerts. After launch, 2 months support for small fixes. कृपया मोबाइल पर भी अच्छा दिखे."
            ),
        },
    ]
    res2 = client.post(
        "/analyze",
        headers=headers,
        json={
            "projectId": "dental-1",
            "mode": "manual",
            "messages": msgs2,
            "currentRequirements": [
                {
                    "id": r["id"],
                    "itemKey": r["itemKey"],
                    "group": r["group"],
                    "slot": r["slot"],
                    "label": r["label"],
                    "value": r["value"],
                    "status": r["status"],
                }
                for r in body1["requirements"]
            ],
            "askedQuestions": [],
        },
    )
    assert res2.status_code == 200
    body2 = res2.json()
    all_reqs2 = body2["requirements"]

    # Check rupee range preserved, no bare yes/no, and rule split out
    all_values = " | ".join(r["value"] for r in all_reqs2 if r.get("value"))
    assert "₹30,000" in all_values or "30,000" in all_values
    assert any(
        "slot" in (r["value"] or "").lower() or "two" in (r["value"] or "").lower()
        for r in all_reqs2
    )
    assert any(r["status"] == "not_relevant" for r in all_reqs2)

    confirmed = [
        {
            "key": r["itemKey"],
            "label": r["label"],
            "group": r["group"],
            "status": "confirmed",
            "value": r["value"] or r["label"],
            "quote": r["sources"][0]["quote"] if r.get("sources") else "",
        }
        for r in all_reqs2
        if r["status"] == "confirmed" and r.get("value")
    ]
    exclusions = [
        {
            "key": r["itemKey"],
            "label": r["label"],
            "group": r["group"],
            "status": "not_relevant",
            "value": r["value"] or "Not included",
            "quote": r["sources"][0]["quote"] if r.get("sources") else "",
        }
        for r in all_reqs2
        if r["status"] == "not_relevant"
    ]

    # 3. Generate Developer Pack across all 3 batches
    b1 = client.post(
        "/developer-pack",
        headers=headers,
        json={
            "projectId": "dental-1",
            "projectName": "SmileCare Dental Clinic Website",
            "clientName": "Dr. Sharma",
            "projectType": "website",
            "summary": "Clinic website with appointment booking.",
            "briefVersion": 1,
            "batch": "product_and_flows",
            "confirmedRequirements": confirmed,
            "suggestedRequirements": [
                {
                    "key": "sug_seo",
                    "label": "SEO schema markup",
                    "group": "features",
                    "status": "suggested",
                    "value": "Local clinic schema metadata [Suggested]",
                    "quote": "",
                }
            ],
            "exclusions": exclusions,
            "openQuestions": [],
            "palettes": [
                {
                    "name": "Clinic Teal",
                    "colorNames": ["Teal", "Blue"],
                    "hexCodes": ["#0F766E", "#2563EB"],
                }
            ],
            "constraints": {
                "budget": "₹30,000 to ₹40,000",
                "timeline": "3 weeks",
                "deadlineText": "3 weeks",
                "support": "2 months bug fixes",
                "acceptance": "Test bookings appear immediately and email alerts fire.",
                "platforms": ["Responsive desktop & mobile"],
                "feasibilityWarning": "",
            },
            "storyRefs": [],
        },
    )
    assert b1.status_code == 200
    paf = b1.json()["productAndFlows"]
    assert len(paf["userStories"]) >= 1
    assert paf["userStories"][0]["acceptanceCriteria"][0]["given"]
    assert any("suggested" in item.lower() for item in paf["priorities"]["optional"])

    b2 = client.post(
        "/developer-pack",
        headers=headers,
        json={
            "projectId": "dental-1",
            "projectName": "SmileCare Dental Clinic Website",
            "projectType": "website",
            "briefVersion": 1,
            "batch": "architecture_and_design",
            "confirmedRequirements": confirmed,
            "exclusions": exclusions,
            "palettes": [
                {
                    "name": "Clinic Teal",
                    "colorNames": ["Teal", "Blue"],
                    "hexCodes": ["#0F766E", "#2563EB"],
                }
            ],
            "constraints": {"budget": "₹30,000 to ₹40,000", "deadlineText": "3 weeks"},
        },
    )
    assert b2.status_code == 200
    aad = b2.json()["architectureAndDesign"]
    assert any(c["hex"] == "#0F766E" for c in aad["designGuide"]["colors"])

    b3 = client.post(
        "/developer-pack",
        headers=headers,
        json={
            "projectId": "dental-1",
            "projectName": "SmileCare Dental Clinic Website",
            "projectType": "website",
            "briefVersion": 1,
            "batch": "delivery_and_traceability",
            "confirmedRequirements": confirmed,
            "exclusions": exclusions,
            "constraints": {"budget": "₹30,000 to ₹40,000", "deadlineText": "3 weeks"},
            "storyRefs": [
                {"id": s["id"], "story": s["story"], "requirementKey": s["requirementKey"]}
                for s in paf["userStories"]
            ],
        },
    )
    assert b3.status_code == 200
    dat = b3.json()["deliveryAndTraceability"]
    assert len(dat["traceability"]) >= len(confirmed)
    # Every quote in traceability must match one of our verified quotes (never fabricated)
    allowed_quotes = {c["quote"] for c in confirmed if c["quote"]} | {e["quote"] for e in exclusions if e["quote"]}
    for row in dat["traceability"]:
        if row["clientQuote"]:
            assert row["clientQuote"] in allowed_quotes


def test_food_delivery_mobile_app_and_marathi_rupee_non_dental_isolation():
    client, headers = _make_client()

    res = client.post(
        "/analyze",
        headers=headers,
        json={
            "projectId": "food-app-1",
            "mode": "manual",
            "messages": [
                {
                    "id": "m1",
                    "sender": "client",
                    "sentAt": "2026-12-01T11:00:00Z",
                    "text": (
                        "We want a food delivery mobile app for Android and iOS. Customers browse nearby restaurants, "
                        "add meals to cart, pay via UPI, and see live order tracking. Admin dashboard not needed yet. "
                        "Budget ₹45,000. Marathi support: ग्राहकांना घरपोच जेवण ऑर्डर करता आले पाहिजे."
                    ),
                }
            ],
            "currentRequirements": [],
            "askedQuestions": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    reqs = body["requirements"]
    assert len(reqs) >= 4
    # Must NEVER contain dental copy from any sample
    serialized = str(body).lower()
    assert "dental" not in serialized
    assert "dentist" not in serialized

    confirmed = [
        {
            "key": r["itemKey"],
            "label": r["label"],
            "group": r["group"],
            "status": "confirmed",
            "value": r["value"],
            "quote": r["sources"][0]["quote"] if r.get("sources") else "",
        }
        for r in reqs
        if r["status"] == "confirmed" and r.get("value")
    ]

    pack_res = client.post(
        "/developer-pack",
        headers=headers,
        json={
            "projectId": "food-app-1",
            "projectName": "SwiftMeal Mobile App",
            "projectType": "mobile_app",
            "briefVersion": 1,
            "batch": "product_and_flows",
            "confirmedRequirements": confirmed,
            "constraints": {
                "budget": "₹45,000",
                "deadlineText": "",
                "feasibilityWarning": "Full Android + iOS food delivery app with live tracking and UPI may exceed a ₹45,000 budget unless scoped to MVP.",
            },
        },
    )
    assert pack_res.status_code == 200
    paf = pack_res.json()["productAndFlows"]
    assert "data_model" in paf["includedSections"]
    assert "api_endpoints" in paf["includedSections"]
    assert "screens" in paf["includedSections"]

    pack_b3 = client.post(
        "/developer-pack",
        headers=headers,
        json={
            "projectId": "food-app-1",
            "projectName": "SwiftMeal Mobile App",
            "projectType": "mobile_app",
            "briefVersion": 1,
            "batch": "delivery_and_traceability",
            "confirmedRequirements": confirmed,
            "constraints": {
                "budget": "₹45,000",
                "deadlineText": "",
                "feasibilityWarning": "Budget is tight for full two-platform delivery app.",
            },
        },
    )
    assert pack_b3.status_code == 200
    bp = pack_b3.json()["deliveryAndTraceability"]["buildPlan"]
    # Tight budget feasibility warning must surface clearly
    assert "tight" in bp["feasibilityWarning"].lower() or "budget" in bp["feasibilityWarning"].lower()
    # Unconfirmed deadline must NOT fabricate calendar dates like "2026-"
    for phase in bp["phases"]:
        assert "2026-" not in phase["targetWindow"]
