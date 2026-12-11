from functools import lru_cache
from pathlib import Path

_PROMPTS_DIR = Path(__file__).resolve().parent


@lru_cache
def get_plan_system_prompt() -> str:
    return (_PROMPTS_DIR / "plan_system.txt").read_text(encoding="utf-8").strip()


@lru_cache
def get_fill_write_system_prompt() -> str:
    return (_PROMPTS_DIR / "fill_write_system.txt").read_text(encoding="utf-8").strip()


@lru_cache
def get_extract_system_prompt() -> str:
    path = _PROMPTS_DIR / "extract_system.txt"
    if path.exists():
        return path.read_text(encoding="utf-8").strip()
    return get_fill_write_system_prompt()


@lru_cache
def get_developer_pack_system_prompt() -> str:
    return (_PROMPTS_DIR / "developer_pack_system.txt").read_text(encoding="utf-8").strip()
