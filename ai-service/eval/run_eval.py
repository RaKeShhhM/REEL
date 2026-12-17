import argparse
import json
import os
import statistics
import tempfile
import time
from pathlib import Path

os.environ.setdefault("INTERNAL_AI_SECRET", "eval-only-secret-0123456789abcdef")
os.environ.setdefault("CALLBACK_URL", "http://127.0.0.1:9/internal/progress")
os.environ.setdefault("MONGO_URI", "mongodb://127.0.0.1:27017/reel_eval")

from core.vector_store import build_vector_store, get_retriever


def overlaps(doc, gold_start, gold_end):
    meta = doc.metadata or {}
    start = meta.get("start")
    end = meta.get("end")
    if not isinstance(start, (int, float)) or not isinstance(end, (int, float)):
        return False
    return start < gold_end and end > gold_start


def evaluate_case(case, k, max_chars):
    job_id = ("0" * 24)
    root = Path(tempfile.mkdtemp(prefix="reel-eval-"))
    directory = str(root)
    os.environ["VECTOR_DB_DIR"] = directory
    from core import vector_store
    vector_store.CHROMA_BASE_DIR = directory
    docs = []
    ids = []
    grouped = []
    current = []
    size = 0
    for seg in case["segments"]:
        text = (seg.get("text") or "").strip()
        if not text:
            continue
        entry = {**seg, "text": text}
        extra = len(text) + 1
        if current and size + extra > max_chars:
            grouped.append(current)
            current = [entry]
            size = extra
        else:
            current.append(entry)
            size += extra
    if current:
        grouped.append(current)
    from langchain_core.documents import Document
    for i, group in enumerate(grouped):
        content = " ".join(item["text"] for item in group).strip()
        ids.append(f"chunk_{i}")
        docs.append(Document(page_content=content, metadata={
            "chunk_index": i,
            "start": float(group[0]["start"]),
            "end": float(group[-1]["end"]),
            "segment_ids": ",".join(str(item.get("id", "")) for item in group)[:1000],
        }))
    store = vector_store._write_chunks(job_id, "job_" + job_id + "_" + ("f" * 32), docs, ids)
    retriever = get_retriever(store, k=k)
    rows = []
    for item in case["questions"]:
        started = time.perf_counter()
        retrieved = retriever.invoke(item["question"])
        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        gold_start = item.get("gold_start")
        gold_end = item.get("gold_end")
        answerable = item["answerable"]
        hit = any(overlaps(doc, gold_start, gold_end) for doc in retrieved) if answerable else False
        citation_correct = overlaps(retrieved[0], gold_start, gold_end) if (answerable and retrieved) else False
        any_gold_overlap = any(
            overlaps(doc, q["gold_start"], q["gold_end"])
            for doc in retrieved
            for q in case["questions"] if q.get("answerable")
        )
        abstention_correct = (not answerable) and (not any_gold_overlap)
        rows.append({
            "case": case["id"],
            "question_id": item["id"],
            "category": case["category"],
            "answerable": answerable,
            "retrieval_hit_at_k": hit,
            "citation_correct_at_1": citation_correct,
            "abstention_correct": abstention_correct if not answerable else None,
            "retrieved_chunks": [
                {"start": d.metadata.get("start"), "end": d.metadata.get("end"), "quote": d.page_content[:160]}
                for d in retrieved
            ],
            "latency_ms": latency_ms,
        })
    # Best-effort cleanup; Chroma can keep handles open on Windows.
    try:
        import shutil
        shutil.rmtree(root, ignore_errors=True)
    except Exception:
        pass
    return rows


def summarize(rows):
    answerable = [r for r in rows if r["answerable"]]
    unanswerable = [r for r in rows if not r["answerable"]]
    return {
        "questions": len(rows),
        "answerable_questions": len(answerable),
        "unanswerable_questions": len(unanswerable),
        "retrieval_recall_at_k": round(sum(1 for r in answerable if r["retrieval_hit_at_k"]) / len(answerable), 3) if answerable else None,
        "citation_correct_at_1": round(sum(1 for r in answerable if r["citation_correct_at_1"]) / len(answerable), 3) if answerable else None,
        "abstention_correct_rate": round(sum(1 for r in unanswerable if r["abstention_correct"]) / len(unanswerable), 3) if unanswerable else None,
        "avg_retrieval_latency_ms": round(statistics.mean([r["latency_ms"] for r in rows]), 2) if rows else None,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", default=str(Path(__file__).with_name("dataset.v1.json")))
    parser.add_argument("--out", default=str(Path(__file__).with_name("results.v1.json")))
    args = parser.parse_args()

    dataset = json.loads(Path(args.dataset).read_text())
    configs = [
        {"name": "current", "k": 4, "max_chars": 900},
        {"name": "smaller_chunks", "k": 4, "max_chars": 500},
        {"name": "more_context", "k": 6, "max_chars": 900},
    ]
    report = {
        "dataset_version": dataset["version"],
        "dataset_description": dataset["description"],
        "dataset_size": {"cases": len(dataset["cases"]), "questions": sum(len(c["questions"]) for c in dataset["cases"])},
        "mode": "retrieval-only (no LLM calls)",
        "model_settings": {"embedding_model": "all-MiniLM-L6-v2", "vector_store": "Chroma local", "llm_evaluated": False},
        "limitations": [
            "Synthetic permission-safe dataset; not real user recordings.",
            "No long-audio transcription benchmark and no measured transcription WER in this run.",
            "No LLM answer-generation/cost measurement in retrieval-only mode.",
            "Small sample size; results are directional only.",
        ],
        "configs": [],
    }
    for config in configs:
        rows = []
        for case in dataset["cases"]:
            rows.extend(evaluate_case(case, k=config["k"], max_chars=config["max_chars"]))
        report["configs"].append({**config, "summary": summarize(rows), "rows": rows})

    Path(args.out).write_text(json.dumps(report, indent=2))
    print(json.dumps({"dataset": report["dataset_size"], "configs": [{k: v for k, v in c.items() if k != 'rows'} for c in report["configs"]]}, indent=2))


if __name__ == "__main__":
    main()
