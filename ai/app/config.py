from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    port: int = 8000
    environment: str = "development"
    ai_shared_secret: str = "briefready-local-ai-secret"
    llm_mode: str = "mock"
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"
    groq_timeout_seconds: float = 25.0
    max_input_chars: int = 40000
    prompt_char_budget: int = 12000
    max_output_tokens: int = 3500
    cache_max_entries: int = 256


@lru_cache
def get_settings() -> Settings:
    return Settings()
