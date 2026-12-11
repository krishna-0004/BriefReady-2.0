import time
from fastapi import FastAPI, Header
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from app.config import Settings, get_settings
from app.errors import AIServiceError
from app.graph.build import build_analyze_graph
from app.schemas import (
    AnalyzeMeta,
    AnalyzeRequest,
    AnalyzeResponse,
    DeveloperPackRequest,
    DeveloperPackResponse,
)
from app.services.cache import ResponseCache
from app.services.developer_pack import generate_developer_pack_batch
from app.services.input_window import prepare_prompt_messages

PROMPT_VERSION = "v5"


def create_app(
    settings: Settings | None = None,
    extractor=None,
    cache: ResponseCache | None = None,
) -> FastAPI:
    cfg = settings or get_settings()
    response_cache = cache or ResponseCache(max_entries=cfg.cache_max_entries)
    graph = build_analyze_graph(cfg, extractor=extractor)

    application = FastAPI(
        title="BriefReady AI Service",
        version="0.3.0",
    )
    application.state.cache = response_cache

    @application.exception_handler(AIServiceError)
    async def ai_error_handler(_request, exc: AIServiceError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @application.exception_handler(RequestValidationError)
    async def validation_error_handler(
        _request, exc: RequestValidationError
    ) -> JSONResponse:
        details = "; ".join(
            f"{'.'.join(str(x) for x in err['loc'])}: {err['msg']}"
            for err in exc.errors()
        )
        return JSONResponse(
            status_code=400,
            content={"error": {"code": "VALIDATION_ERROR", "message": details}},
        )

    @application.exception_handler(Exception)
    async def unhandled_error_handler(_request, _exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "An unexpected AI service error occurred.",
                }
            },
        )

    @application.get("/health")
    def health() -> dict[str, str]:
        return {
            "status": "ok",
            "environment": cfg.environment,
            "llm_mode": cfg.llm_mode,
            "groq_model": cfg.groq_model,
        }

    @application.post("/analyze", response_model=AnalyzeResponse)
    def analyze(
        payload: AnalyzeRequest,
        x_ai_secret: str | None = Header(default=None, alias="X-AI-Secret"),
    ) -> AnalyzeResponse:
        if not x_ai_secret or x_ai_secret != cfg.ai_shared_secret:
            raise AIServiceError(
                401,
                "UNAUTHORIZED",
                "Missing or invalid shared secret.",
            )

        started = time.perf_counter()
        llm_mode = "live" if cfg.llm_mode == "live" else "mock"

        cache_key = response_cache.build_key(
            {
                "projectId": payload.projectId,
                "mode": payload.mode,
                "messages": [m.model_dump(mode="json") for m in payload.messages],
                "currentRequirements": [
                    r.model_dump(mode="json") for r in payload.currentRequirements
                ],
                "currentUnderstanding": (
                    payload.currentUnderstanding.model_dump(mode="json")
                    if payload.currentUnderstanding
                    else None
                ),
                "askedQuestions": [
                    q.model_dump(mode="json") for q in payload.askedQuestions
                ],
                "previousQuestions": payload.previousQuestions,
                "regenerateTarget": payload.regenerateTarget,
                "llmMode": llm_mode,
                "groqModel": cfg.groq_model,
                "promptVersion": PROMPT_VERSION,
            }
        )

        cached_data = response_cache.get(cache_key)
        if cached_data is not None:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            cached_resp = AnalyzeResponse.model_validate(cached_data)
            cached_resp.meta = AnalyzeMeta(
                mode=llm_mode,
                cached=True,
                durationMs=elapsed_ms,
            )
            return cached_resp

        prompt_messages = prepare_prompt_messages(
            messages=payload.messages,
            current_requirements=payload.currentRequirements,
            max_input_chars=cfg.max_input_chars,
            prompt_char_budget=cfg.prompt_char_budget,
        )

        final_state = graph.invoke(
            {
                "project_id": payload.projectId,
                "analyze_mode": payload.mode,
                "llm_mode": llm_mode,
                "messages": payload.messages,
                "prompt_messages": prompt_messages,
                "current_requirements": payload.currentRequirements,
                "current_understanding": payload.currentUnderstanding,
                "asked_questions": payload.askedQuestions,
                "previous_questions": payload.previousQuestions,
                "regenerate_target": payload.regenerateTarget,
            }
        )

        elapsed_ms = int((time.perf_counter() - started) * 1000)
        response = AnalyzeResponse(
            requirements=final_state["requirements"],
            conflicts=final_state["conflicts"],
            questions=final_state["questions"],
            action=final_state["action"],
            understanding=final_state.get("understanding"),
            signals=final_state.get("signals"),
            meta=AnalyzeMeta(
                mode=llm_mode,
                cached=False,
                durationMs=elapsed_ms,
            ),
        )

        response_cache.set(cache_key, response.model_dump(mode="json"))
        return response

    @application.post("/developer-pack", response_model=DeveloperPackResponse)
    def developer_pack(
        payload: DeveloperPackRequest,
        x_ai_secret: str | None = Header(default=None, alias="X-AI-Secret"),
    ) -> DeveloperPackResponse:
        if not x_ai_secret or x_ai_secret != cfg.ai_shared_secret:
            raise AIServiceError(
                401,
                "UNAUTHORIZED",
                "Missing or invalid shared secret.",
            )

        started = time.perf_counter()
        llm_mode = "live" if cfg.llm_mode == "live" else "mock"

        cache_key = response_cache.build_key(
            {
                "endpoint": "developer_pack",
                "payload": payload.model_dump(mode="json"),
                "llmMode": llm_mode,
                "groqModel": cfg.groq_model,
                "promptVersion": PROMPT_VERSION,
            }
        )

        cached_data = response_cache.get(cache_key)
        if cached_data is not None:
            elapsed_ms = int((time.perf_counter() - started) * 1000)
            cached_resp = DeveloperPackResponse.model_validate(cached_data)
            cached_resp.meta = AnalyzeMeta(
                mode=llm_mode,
                cached=True,
                durationMs=elapsed_ms,
            )
            return cached_resp

        result = generate_developer_pack_batch(payload, cfg)
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        response = DeveloperPackResponse(
            batch=payload.batch,
            productAndFlows=result.get("productAndFlows"),
            architectureAndDesign=result.get("architectureAndDesign"),
            deliveryAndTraceability=result.get("deliveryAndTraceability"),
            meta=AnalyzeMeta(
                mode=llm_mode,
                cached=False,
                durationMs=elapsed_ms,
            ),
        )
        response_cache.set(cache_key, response.model_dump(mode="json"))
        return response

    return application


app = create_app()
