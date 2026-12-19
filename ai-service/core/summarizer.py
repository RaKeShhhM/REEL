from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser
from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_core.runnables import RunnablePassthrough, RunnableLambda
from core.provider import cached_llm, invoke_with_retry

MAX_TRANSCRIPT_CHARS = 24000
CHUNK_SIZE = 3000
CHUNK_OVERLAP = 200
MAX_CHUNKS = 8
MAX_REDUCE_INPUT_CHARS = 12000


def get_llm():
    return cached_llm(0.3)


def _bounded(text: str) -> str:
    text = (text or "").strip()
    if len(text) <= MAX_TRANSCRIPT_CHARS:
        return text
    head = text[: MAX_TRANSCRIPT_CHARS - 1500]
    tail = text[-1500:]
    return head + "\n\n[Transcript truncated for processing]\n\n" + tail


def split_transcript(transcript: str) -> list:
    text = _bounded(transcript)
    if not text:
        return []
    splitter = RecursiveCharacterTextSplitter(chunk_size=CHUNK_SIZE, chunk_overlap=CHUNK_OVERLAP)
    return [c for c in splitter.split_text(text) if c.strip()][:MAX_CHUNKS]


def _join_bounded(parts: list[str], max_chars: int) -> str:
    out = []
    total = 0
    for part in parts:
        part = (part or "").strip()
        if not part:
            continue
        if total + len(part) + 2 > max_chars and out:
            break
        out.append(part)
        total += len(part) + 2
    return "\n\n".join(out)


def summarize(transcript: str) -> str:
    transcript = (transcript or "").strip()
    if not transcript:
        return "No transcript available to summarize."

    llm = get_llm()
    map_prompt = ChatPromptTemplate.from_messages([
        ("system", "Summarize this portion of a video/meeting transcript concisely. Keep only facts stated in the transcript."),
        ("human", "{text}"),
    ])
    map_chain = map_prompt | llm | StrOutputParser()
    chunks = split_transcript(transcript)
    if not chunks:
        return "No transcript available to summarize."

    chunk_summaries = [invoke_with_retry(map_chain, {"text": chunk}) for chunk in chunks]
    combined = _join_bounded(chunk_summaries, MAX_REDUCE_INPUT_CHARS)

    reduce_prompt = ChatPromptTemplate.from_messages([
        ("system",
         "You are an expert summarizer. Combine these partial summaries into one final professional summary in bullet points. "
         "Do not invent facts not present in the summaries."),
        ("human", "{text}"),
    ])
    reduce_chain = RunnablePassthrough() | RunnableLambda(lambda x: {"text": x}) | reduce_prompt | llm | StrOutputParser()
    return invoke_with_retry(reduce_chain, combined)


def generate_title(transcript: str) -> str:
    transcript = (transcript or "").strip()
    if not transcript:
        return "Untitled video"
    llm = get_llm()
    title_chain = (
        RunnablePassthrough() | RunnableLambda(lambda x: {"text": x})
        | ChatPromptTemplate.from_messages([
            ("system", "Based on the transcript, generate a short professional title (max 8 words). Only return the title, nothing else."),
            ("human", "{text}"),
        ])
        | llm
        | StrOutputParser()
    )
    title = invoke_with_retry(title_chain, transcript[:2000]).strip().strip('"')
    return title[:120] or "Untitled video"
