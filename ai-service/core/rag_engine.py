import os
from langchain_mistralai import ChatMistralAI
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.output_parsers import StrOutputParser
from langchain_core.runnables import RunnablePassthrough, RunnableLambda
from core.vector_store import build_vector_store, load_vector_store, get_retriever

def get_llm():
    return ChatMistralAI(
        model="mistral-small-latest",
        mistral_api_key=os.getenv("MISTRAL_API_KEY"),
        temperature=0.3,
    )

def format_docs(docs):
    return "\n\n".join([doc.page_content for doc in docs])

def _prompt():
    return ChatPromptTemplate.from_messages([
        ("system", """You are an expert meeting assistant. Answer the user's question
based ONLY on the meeting transcript context provided below.

If the answer is not found in the context, say exactly:
"I could not find this information in the meeting transcript."

When the answer is supported, be concise and include the supporting timestamp range in parentheses when available.
Do not invent facts or citations.

Context from meeting transcript:
{context}"""),
        ("human", "{question}"),
    ])


def build_rag_chain(transcript: str, job_id: str, index_attempt: str | None = None, ensure_active=None, segments=None):

    vector_store = build_vector_store(transcript, job_id, index_attempt, ensure_active=ensure_active, segments=segments)

    retriever = get_retriever(vector_store, k = 4)

    llm = get_llm()
    answer_chain = _prompt() | llm | StrOutputParser()
    return {"retriever": retriever, "answer_chain": answer_chain}


def load_rag_chain(job_id: str, index_attempt: str | None = None):
    vector_store = load_vector_store(job_id, index_attempt)
    retriever = get_retriever(vector_store)
    llm = get_llm()
    answer_chain = _prompt() | llm | StrOutputParser()
    return {"retriever": retriever, "answer_chain": answer_chain}


UNSUPPORTED_ANSWER = "I could not find this information in the meeting transcript."


def _citations(docs):
    citations = []
    for doc in docs[:4]:
        meta = doc.metadata or {}
        start = meta.get("start")
        end = meta.get("end")
        quote = (doc.page_content or "").strip()[:280]
        if start is None and end is None and not quote:
            continue
        citations.append({
            "chunkIndex": meta.get("chunk_index"),
            "start": start,
            "end": end,
            "segmentIds": [s for s in str(meta.get("segment_ids", "")).split(",") if s],
            "quote": quote,
        })
    return citations


def ask_question(rag_chain, question:str):
    docs = rag_chain["retriever"].invoke(question)
    context = format_docs(docs)
    answer = (rag_chain["answer_chain"].invoke({"context": context, "question": question}) or "").strip()
    citations = [] if answer == UNSUPPORTED_ANSWER else _citations(docs)
    return {"answer": answer, "citations": citations}
