from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser
from langchain_text_splitters import RecursiveCharacterTextSplitter
from core.provider import cached_llm, invoke_with_retry
import json
import re


MAX_TRANSCRIPT_CHARS = 24000
CHUNK_SIZE = 6000
CHUNK_OVERLAP = 300
MAX_ITEMS = 12


def get_llm():
    return cached_llm(0.1)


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


def _clean_text(value, limit=300):
    value = re.sub(r"\s+", " ", str(value or "")).strip()
    value = re.sub(r"^\d+[\).\-:]\s*", "", value)
    return value[:limit]


def _clean_optional(value, limit=120):
    value = _clean_text(value, limit)
    if not value or value.lower() in {"not specified", "none", "null", "n/a", "unknown", "na"}:
        return None
    return value


def _segment_ids_for(text, segments):
    if not text or not isinstance(segments, list):
        return []
    words = {w for w in re.findall(r"[a-z0-9]{4,}", text.lower()) if w not in {"this", "that", "with", "from", "have", "will", "they", "their", "about", "there"}}
    if not words:
        return []
    scored = []
    for seg in segments:
        seg_text = str((seg or {}).get("text", "")).lower()
        if not seg_text:
            continue
        score = sum(1 for w in words if w in seg_text)
        if score >= min(2, max(1, len(words) // 3)):
            scored.append((score, str(seg.get("id", ""))))
    scored.sort(reverse=True)
    return [seg_id for _, seg_id in scored[:3] if seg_id]


def _norm_action(item, segments):
    if isinstance(item, str):
        item = {"text": item}
    if not isinstance(item, dict):
        return None
    text = _clean_text(item.get("text") or item.get("task") or item.get("description") or item.get("action"))
    if not text:
        return None
    owner = _clean_optional(item.get("owner"))
    deadline = _clean_optional(item.get("deadline"))
    evidence = item.get("evidenceSegmentIds") if isinstance(item.get("evidenceSegmentIds"), list) else []
    evidence = [str(x) for x in evidence if str(x)] or _segment_ids_for(text, segments)
    return {"text": text, "owner": owner, "deadline": deadline, "evidenceSegmentIds": evidence[:3]}


def _norm_text_item(item, segments, *keys):
    if isinstance(item, str):
        item = {"text": item}
    if not isinstance(item, dict):
        return None
    text = ""
    for key in keys:
        if item.get(key):
            text = _clean_text(item.get(key))
            break
    if not text:
        return None
    evidence = item.get("evidenceSegmentIds") if isinstance(item.get("evidenceSegmentIds"), list) else []
    evidence = [str(x) for x in evidence if str(x)] or _segment_ids_for(text, segments)
    return {"text": text, "evidenceSegmentIds": evidence[:3]}


def _dedupe(items, key_fn):
    out = []
    seen = set()
    for item in items:
        if not item:
            continue
        key = key_fn(item)
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(item)
        if len(out) >= MAX_ITEMS:
            break
    return out


def _validate_insights(value, segments):
    if not isinstance(value, dict):
        raise ValueError("insights must be an object")
    actions = _dedupe([_norm_action(item, segments) for item in (value.get("action_items") or [])], lambda x: x["text"].lower())
    decisions = _dedupe([_norm_text_item(item, segments, "text", "decision", "description") for item in (value.get("key_decisions") or [])], lambda x: x["text"].lower())
    questions = _dedupe([_norm_text_item(item, segments, "text", "question", "description") for item in (value.get("open_questions") or [])], lambda x: x["text"].lower())
    return {"action_items": actions, "key_decisions": decisions, "open_questions": questions}


def _empty_insights():
    return {"action_items": [], "key_decisions": [], "open_questions": []}


def extract_insights(transcript: str, segments=None) -> dict:
    chunks = _split(transcript)
    if not chunks:
        return _empty_insights()

    llm = get_llm()
    prompt = ChatPromptTemplate.from_messages([
        ("system",
         "You extract insights from transcript text. The primary use case is meeting analysis. "
         "For lectures, tutorials or podcasts, leave action_items and key_decisions empty unless commitments or decisions are explicitly stated. "
         "Return ONLY valid JSON with keys action_items, key_decisions, open_questions. "
         "action_items must be an array of objects: {{\"text\": string, \"owner\": string|null, \"deadline\": string|null}}. "
         "key_decisions must be an array of objects: {{\"text\": string}}. "
         "open_questions must be an array of objects: {{\"text\": string}}. "
         "Only include information explicitly supported by the transcript. "
         "Do not guess owners or deadlines; use null when not explicitly stated. "
         "If none are found for a category, return an empty array."),
        ("human", "{text}"),
    ])
    chain = prompt | llm | StrOutputParser()

    merged = _empty_insights()
    for chunk in chunks[:6]:
        parsed = None
        for _ in range(2):
            try:
                raw = invoke_with_retry(chain, {"text": chunk}, attempts=2)
                parsed = _validate_insights(_parse_json(raw), segments)
                break
            except Exception:
                parsed = None
        if not isinstance(parsed, dict):
            continue
        merged["action_items"].extend(parsed.get("action_items", []))
        merged["key_decisions"].extend(parsed.get("key_decisions", []))
        merged["open_questions"].extend(parsed.get("open_questions", []))

    return _validate_insights(merged, segments)


def _format_action(item, index):
    text = item.get("text", "")
    owner = item.get("owner")
    deadline = item.get("deadline")
    parts = [text]
    if owner:
        parts.append(f"Owner: {owner}")
    if deadline:
        parts.append(f"Deadline: {deadline}")
    suffix = f" ({'; '.join(parts[1:])})" if len(parts) > 1 else ""
    return f"{index}. {text}{suffix}"


def _format_text_item(item, index):
    return f"{index}. {item.get('text', '')}"


def format_insights(insights: dict) -> dict:
    insights = _validate_insights(insights or {}, None)
    actions = insights.get("action_items", [])
    decisions = insights.get("key_decisions", [])
    questions = insights.get("open_questions", [])
    return {
        "action_items": actions,
        "key_decisions": decisions,
        "open_questions": questions,
        "action_items_text": "\n".join(_format_action(item, i + 1) for i, item in enumerate(actions)) or "No action items found.",
        "key_decisions_text": "\n".join(_format_text_item(item, i + 1) for i, item in enumerate(decisions)) or "No key decisions found.",
        "open_questions_text": "\n".join(_format_text_item(item, i + 1) for i, item in enumerate(questions)) or "No open questions found.",
    }


def extract_action_items(transcript: str) -> str:
    return format_insights(extract_insights(transcript))["action_items_text"]


def extract_key_decisions(transcript: str) -> str:
    return format_insights(extract_insights(transcript))["key_decisions_text"]


def extract_questions(transcript: str) -> str:
    return format_insights(extract_insights(transcript))["open_questions_text"]
