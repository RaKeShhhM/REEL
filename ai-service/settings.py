"""Load and validate service configuration before model/storage imports.

Injected environment variables take precedence over the service-local .env.
Consumers may retain their module constants: startup populates and validates the
complete environment before importing them. No model is loaded here.
"""
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from dotenv import load_dotenv
from utils.internal_security import InternalSettings, load_internal_settings

SERVICE_DIR = Path(__file__).resolve().parent


def bounded_integer(name, default, maximum):
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        raise RuntimeError(f"Invalid {name}: expected an integer from 1 to {maximum}.") from None
    if not 1 <= value <= maximum:
        raise RuntimeError(f"Invalid {name}: expected an integer from 1 to {maximum}.")
    return value


def text_setting(name, default=None, *, optional=False):
    value = os.getenv(name, default)
    if optional and not value:
        return None
    if (not value or len(value) > 512 or value != value.strip()
            or any(ord(char) < 33 for char in value)
            or any(marker in value.lower() for marker in ("your_", "change_this", "replace_me", "changeme"))):
        raise RuntimeError(f"{name} must be a non-placeholder value without whitespace.")
    return value


@dataclass(frozen=True)
class Settings:
    internal: InternalSettings
    llm_provider: str
    mistral_api_key: str | None = field(repr=False)
    gemini_api_key: str | None = field(repr=False)
    sarvam_api_key: str | None = field(repr=False)
    whisper_model: str
    sarvam_model: str
    mistral_model: str
    gemini_model: str
    embedding_model: str
    upload_dir: Path
    download_dir: Path
    vector_db_dir: Path
    max_upload_mb: int
    max_media_seconds: int
    max_ai_jobs: int
    max_ai_asks: int
    max_local_inference: int
    provider_attempts: int



def load_settings():
    configured_file = os.getenv("AI_ENV_FILE")
    env_file = Path(configured_file) if configured_file else SERVICE_DIR / ".env"
    if configured_file and (not env_file.is_absolute() or not env_file.is_file()):
        raise RuntimeError("AI_ENV_FILE must name an existing absolute file path.")
    load_dotenv(env_file, override=False)
    internal = load_internal_settings()
    raw_provider = os.getenv("LLM_PROVIDER")
    if raw_provider:
        llm_provider = text_setting("LLM_PROVIDER").lower()
    else:
        llm_provider = "gemini" if os.getenv("GEMINI_API_KEY") else "mistral"
    if llm_provider not in {"gemini", "mistral"}:
        raise RuntimeError("LLM_PROVIDER must be gemini or mistral.")
    mistral = text_setting("MISTRAL_API_KEY", optional=(llm_provider != "mistral"))
    gemini = text_setting("GEMINI_API_KEY", optional=(llm_provider != "gemini"))
    sarvam = text_setting("SARVAM_API_KEY", optional=True)
    whisper = text_setting("WHISPER_MODEL", "small")
    if whisper not in {"tiny", "tiny.en", "base", "base.en", "small", "small.en", "medium", "medium.en", "large", "large-v1", "large-v2", "large-v3", "large-v3-turbo", "turbo"}:
        raise RuntimeError("WHISPER_MODEL must be a supported Whisper model name.")
    sarvam_model = text_setting("SARVAM_STT_MODEL", "saaras:v2.5")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}", sarvam_model):
        raise RuntimeError("Invalid SARVAM_STT_MODEL.")
    mistral_model = text_setting("MISTRAL_MODEL", "mistral-small-latest")
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,99}", mistral_model):
        raise RuntimeError("MISTRAL_MODEL must be a bounded provider model name.")
    gemini_model = text_setting("GEMINI_MODEL", "gemini-3.5-flash-lite")
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,99}", gemini_model):
        raise RuntimeError("GEMINI_MODEL must be a bounded provider model name.")
    embedding_model = text_setting("EMBEDDING_MODEL", "all-MiniLM-L6-v2")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,127}", embedding_model):
        raise RuntimeError("Invalid EMBEDDING_MODEL.")
    paths = []
    for name, default in [("UPLOAD_DIR", "storage/uploads"), ("DOWNLOAD_DIR", "storage/downloads"), ("VECTOR_DB_DIR", "storage/vector_db")]:
        value = os.getenv(name, default)
        if not value or value != value.strip() or any(ord(char) < 32 for char in value):
            raise RuntimeError(f"Invalid {name}.")
        path = Path(value).expanduser()
        path = (SERVICE_DIR / path).resolve() if not path.is_absolute() else path.resolve()
        if path.exists() and not path.is_dir():
            raise RuntimeError(f"{name} must name a directory.")
        paths.append(path)
    for index, path in enumerate(paths):
        if any(path == other or path in other.parents or other in path.parents for other in paths[index + 1:]):
            raise RuntimeError("UPLOAD_DIR, DOWNLOAD_DIR and VECTOR_DB_DIR must be separate non-nested directories.")
    limits = [bounded_integer(*args) for args in [("MAX_UPLOAD_MB", 100, 500), ("MAX_MEDIA_SECONDS", 1800, 7200), ("MAX_AI_JOBS", 1, 4), ("MAX_AI_ASKS", 2, 8)]]
    local_inference = bounded_integer("MAX_LOCAL_INFERENCE", 1, 4)
    provider_attempts = bounded_integer("PROVIDER_ATTEMPTS", 3, 3)
    # Publish normalized values only after validation succeeds. No directories
    # are created here; invalid configuration stops before filesystem side effects.
    for name, path in zip(["UPLOAD_DIR", "DOWNLOAD_DIR", "VECTOR_DB_DIR"], paths):
        os.environ[name] = str(path)
    for name, value in [("LLM_PROVIDER", llm_provider), ("MISTRAL_MODEL", mistral_model), ("GEMINI_MODEL", gemini_model), ("EMBEDDING_MODEL", embedding_model),
                        ("MAX_LOCAL_INFERENCE", str(local_inference)), ("PROVIDER_ATTEMPTS", str(provider_attempts))]:
        os.environ[name] = value
    return Settings(internal, llm_provider, mistral, gemini, sarvam, whisper, sarvam_model, mistral_model, gemini_model, embedding_model,
                    *paths, *limits, local_inference, provider_attempts)
