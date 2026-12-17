from langchain_mistralai import ChatMistralAI
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser
from langchain_text_splitters import RecursiveCharacterTextSplitter
import json
import os
import re


MAX_TRANSCRIPT_CHARS = 24000
CHUNK_SIZE = 6000
CHUNK_OVERLAP = 300


def get_llm():
    return ChatMistralAI(model="mistral-small-latest", mistral_api_key=os.getenv("MISTRAL_API_KEY"), temperature=0.1)


def _bounded(text: str) -> str:
    text = (text or "").strip()
    if len(text) <= MAX_TRANSCRIPT_CHARS:
        return text
    head = text[: MAX_TRANSCRIPT_CHARS - 1200]
    tail = text[-1200:]
    return head + "\n\n[Transcript truncated for processing]\n\n" + tail


def _split(text: str) -> list[str]:
    text = _bounded(text)
    if len(text) <= CHUNK_SIZE:
        return [text] if text else []
    splitter = RecursiveCharacterTextSplitter(chunk_size=CHUNK_SIZE, chunk_overlap=CHUNK_OVERLAP)
    return [chunk for chunk in splitter.split_text(text) if chunk.strip()]


def _parse_json(text: str) -> dict:
    text = (text or "").strip()
    if not text:
        return {}
    try:
        return json.loads(text)
    except Exception:
        match = re.search(r"\{.*\}", text, re.DOTALL)
        if not match:
            return {}
        try:
            return json.loads(match.group(0))
        except Exception:
            return {}


def _norm_items(value, limit=12):
    items = []
    if isinstance(value, str):
        value = [line.strip("-* \t") for line in value.splitlines() if line.strip()]
    if not isinstance(value, list):
        return items
    seen = set()
    for item in value:
        if isinstance(item, dict):
            text = " ".join(str(item.get(k, "")).strip() for k in ("task", "decision", "question", "text", "description") if item.get(k))
            owner = str(item.get("owner", "")).strip()
            deadline = str(item.get("deadline", "")).strip()
            if owner and owner.lower() not in ("not specified", "none", "null"):
                text = f"{text} (Owner: {owner})" if text else f"Owner: {owner}"
            if deadline and deadline.lower() not in ("not specified", "none", "null"):
                text = f"{text} (Deadline: {deadline})" if text else f"Deadline: {deadline}"
            item = text
        item = re.sub(r"\s+", " ", str(item or "")).strip()
        item = re.sub(r"^\d+[\).\-:]\s*", "", item)
        if not item:
            continue
        key = item.lower()
        if key in seen:
            continue
        seen.add(key)
        items.append(item[:300])
        if len(items) >= limit:
            break
    return items


def _format(items, empty_message):
    if not items:
        return empty_message
    return "\n".join(f"{i + 1}. {item}" for i, item in enumerate(items))


def extract_insights(transcript: str) -> dict:
    chunks = _split(transcript)
    if not chunks:
        return {
            "action_items": [],
            "key_decisions": [],
            "open_questions": [],
        }

    llm = get_llm()
    prompt = ChatPromptTemplate.from_messages([
        ("system",
         "You extract meeting/video insights from transcript text. "
         "Return ONLY valid JSON with keys action_items, key_decisions, open_questions. "
         "Each value must be an array of short strings. "
         "Only include information explicitly supported by the transcript. "
         "Do not guess owners or deadlines; omit unknown details. "
         "If none are found for a category, return an empty array."),
        ("human", "{text}"),
    ])
    chain = prompt | llm | StrOutputParser()

    merged = {"action_items": [], "key_decisions": [], "open_questions": []}
    for chunk in chunks[:6]:
        raw = chain.invoke({"text": chunk})
        parsed = _parse_json(raw)
        merged["action_items"].extend(_norm_items(parsed.get("action_items")))
        merged["key_decisions"].extend(_norm_items(parsed.get("key_decisions")))
        merged["open_questions"].extend(_norm_items(parsed.get("open_questions")))

    return {
        "action_items": _norm_items(merged["action_items"]),
        "key_decisions": _norm_items(merged["key_decisions"]),
        "open_questions": _norm_items(merged["open_questions"]),
    }


def extract_action_items(transcript: str) -> str:
    return _format(extract_insights(transcript)["action_items"], "No action items found.")


def extract_key_decisions(transcript: str) -> str:
    return _format(extract_insights(transcript)["key_decisions"], "No key decisions found.")


def extract_questions(transcript: str) -> str:
    return _format(extract_insights(transcript)["open_questions"], "No open questions found.")
