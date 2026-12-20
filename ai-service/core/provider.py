import os
import time
from functools import lru_cache

from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_mistralai import ChatMistralAI


TRANSIENT_STATUSES = {408, 429, 500, 502, 503, 504}
TRANSIENT_NAMES = ("timeout", "timedout", "connection", "ratelimit", "rate_limit", "resourceexhausted", "servererror", "unavailable")


def active_provider() -> str:
    configured = (os.getenv("LLM_PROVIDER") or "").strip().lower()
    if configured in {"gemini", "mistral"}:
        return configured
    return "gemini" if os.getenv("GEMINI_API_KEY") else "mistral"


@lru_cache(maxsize=4)
def cached_llm(temperature: float):
    if active_provider() == "gemini":
        return ChatGoogleGenerativeAI(
            model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
            google_api_key=os.getenv("GEMINI_API_KEY"),
            temperature=temperature,
        )
    return ChatMistralAI(
        model=os.getenv("MISTRAL_MODEL", "mistral-small-latest"),
        mistral_api_key=os.getenv("MISTRAL_API_KEY"),
        temperature=temperature,
    )


def _status_of(exc):
    status = getattr(exc, "status_code", None)
    response = getattr(exc, "response", None)
    if response is not None:
        status = status or getattr(response, "status_code", None)
    return status if isinstance(status, int) else None


def is_transient(exc) -> bool:
    if _status_of(exc) in TRANSIENT_STATUSES:
        return True
    name = type(exc).__name__.lower()
    return any(marker in name for marker in TRANSIENT_NAMES)


def invoke_with_retry(chain, payload, attempts=None, base_delay=0.25, sleep_fn=time.sleep):
    limit = attempts or int(os.getenv("PROVIDER_ATTEMPTS", "3"))
    for attempt in range(1, limit + 1):
        try:
            return chain.invoke(payload)
        except Exception as exc:
            if not is_transient(exc) or attempt == limit:
                raise
            print(f"[provider] transient {type(exc).__name__}; retry {attempt}/{limit}")
            sleep_fn(base_delay * (2 ** (attempt - 1)))
