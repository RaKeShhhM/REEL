import os


PROMPT_VERSION = "2026-12-19.a7"
VECTOR_SCHEMA_VERSION = "segment-v1"
PRIMARY_CONTENT_TYPE = "meeting"


def embedding_model():
    return os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2")


SUPPORTED_LANGUAGES = {
    "english": {
        "sourceLanguage": "English",
        "transcriptionEngine": "Whisper (local)",
        "outputLanguage": "English",
        "translatedToEnglish": False,
    },
    "hinglish": {
        "sourceLanguage": "Hinglish (Hindi-English mix)",
        "transcriptionEngine": "Sarvam speech-to-text translation",
        "outputLanguage": "English",
        "translatedToEnglish": True,
    },
}


def capabilities():
    provider = (os.getenv("LLM_PROVIDER") or ("gemini" if os.getenv("GEMINI_API_KEY") else "mistral")).strip().lower()
    models = {
        "whisper": os.getenv("WHISPER_MODEL", "small"),
        "sarvam": os.getenv("SARVAM_STT_MODEL", "saaras:v2.5"),
        "embedding": embedding_model(),
    }
    if provider == "gemini":
        models["gemini"] = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    else:
        models["mistral"] = os.getenv("MISTRAL_MODEL", "mistral-small-latest")
    return {
        "contentType": PRIMARY_CONTENT_TYPE,
        "llmProvider": provider,
        "languages": SUPPORTED_LANGUAGES,
        "models": models,
        "versions": {
            "prompt": PROMPT_VERSION,
            "vectorSchema": VECTOR_SCHEMA_VERSION,
        },
        "limits": {
            "localInferenceSlots": int(os.getenv("MAX_LOCAL_INFERENCE", "1")),
            "providerAttempts": int(os.getenv("PROVIDER_ATTEMPTS", "3")),
        },
    }
