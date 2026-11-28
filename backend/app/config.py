# """
# PatchPilot — Application Settings
# Loaded from environment variables / .env file via pydantic-settings.
# """
# from __future__ import annotations

# from functools import lru_cache
# from pathlib import Path

# from pydantic_settings import BaseSettings, SettingsConfigDict


# class Settings(BaseSettings):
#     # OpenAI
#     OPENAI_API_KEY: str
#     OPENAI_MODEL: str = "gpt-4o-mini"
#     OPENAI_EMBEDDING_MODEL: str = "text-embedding-3-small"

#     # Path to the sample_repo directory for auto-indexing on startup
#     SAMPLE_REPO_PATH: Path = Path(__file__).parent.parent / "sample_repo"

#     model_config = SettingsConfigDict(
#         env_file=".env",
#         env_file_encoding="utf-8",
#         extra="ignore",
#     )


# @lru_cache(maxsize=1)
# def get_settings() -> Settings:
#     """Singleton settings instance — cached after first call."""
#     return Settings()  # type: ignore[call-arg]


from __future__ import annotations
from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    GOOGLE_API_KEY: str
    GEMINI_MODEL: str = "gemini-2.5-flash"
    GEMINI_EMBEDDING_MODEL: str = "models/text-embedding-004"
    SAMPLE_REPO_PATH: Path = Path(__file__).parent.parent / "sample_repo"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]