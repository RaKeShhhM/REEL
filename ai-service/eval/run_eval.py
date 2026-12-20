import argparse
import json
import os
import shutil
import statistics
import tempfile
import time
from pathlib import Path

os.environ.setdefault("INTERNAL_AI_SECRET", "eval-only-secret-0123456789abcdef")
os.environ.setdefault("CALLBACK_URL", "http://127.0.0.1:9/internal/progress")
os.environ.setdefault("MONGO_URI", "mongodb://127.0.0.1:27017/reel_eval")

from langchain_core.documents import Document


def overlaps(doc, gold_start, gold_end):
    meta = doc.metadata or {}
    start = meta.get("start")
    end = meta.get("end")
    if not isinstance(start, (int, float)) or not isinstance(end, (int, float)):
        return False
    return start < gold_end and end > gold_start


def build_case_store(case, max_chars):
    from core import vector_store

    job_id = "0" * 24
    root = Path(tempfile.mkdtemp(prefix="reel-eval-"))
    directory = str(root)
    os.environ["VECTOR_DB_DIR"] = directory
    vector_store.CHROMA_BASE_DIR = directory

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

    docs = []
    ids = []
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
    return root, store, len(docs)


def evaluate_case(case, k, max_chars, max_distance=None):
    root, store, chunk_count = build_case_store(case, max_chars=max_chars)
    rows = []
    try:
        for item in case["questions"]:
            started = time.perf_counter()
            raw = store.similarity_search_with_score(item["question"], k=k)
            if max_distance is not None:
                kept = [(doc, float(score)) for doc, score in raw if float(score) <= max_distance]
            else:
                kept = [(doc, float(score)) for doc, score in raw]
            latency_ms = round((time.perf_counter() - started) * 1000, 2)

            retrieved = [doc for doc, _ in kept]
            top_distance = round(kept[0][1], 4) if kept else (round(float(raw[0][1]), 4) if raw else None)
            gold_start = item.get("gold_start")
            gold_end = item.get("gold_end")
            answerable = item["answerable"]

            hit = any(overlaps(doc, gold_start, gold_end) for doc in retrieved) if answerable else False
            citation_correct = overlaps(retrieved[0], gold_start, gold_end) if (answerable and retrieved) else False
            reciprocal_rank = 0.0
            if answerable:
                for rank, doc in enumerate(retrieved, start=1):
                    if overlaps(doc, gold_start, gold_end):
                        reciprocal_rank = round(1.0 / rank, 4)
                        break

            any_gold_overlap = any(
                overlaps(doc, q["gold_start"], q["gold_end"])
                for doc in retrieved
                for q in case["questions"] if q.get("answerable")
            )
            abstained_empty = (not answerable) and len(retrieved) == 0
            abstention_correct = (not answerable) and (not any_gold_overlap)

            rows.append({
                "case": case["id"],
                "question_id": item["id"],
                "category": case["category"],
                "chunk_count": chunk_count,
                "answerable": answerable,
                "retrieval_hit_at_k": hit,
                "citation_correct_at_1": citation_correct,
                "reciprocal_rank": reciprocal_rank if answerable else None,
                "abstained_empty": abstained_empty if not answerable else None,
                "abstention_correct": abstention_correct if not answerable else None,
                "top_distance": top_distance,
                "retrieved_count": len(retrieved),
                "retrieved_chunks": [
                    {
                        "start": d.metadata.get("start"),
                        "end": d.metadata.get("end"),
                        "distance": round(score, 4),
                        "quote": d.page_content[:140],
                    }
                    for d, score in kept
                ],
                "latency_ms": latency_ms,
            })
    finally:
        try:
            shutil.rmtree(root, ignore_errors=True)
        except Exception:
            pass
    return rows


def percentile(values, pct):
    if not values:
        return None
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, round((pct / 100) * (len(ordered) - 1))))
    return round(ordered[idx], 2)


def summarize(rows):
    answerable = [r for r in rows if r["answerable"]]
    unanswerable = [r for r in rows if not r["answerable"]]
    latencies = [r["latency_ms"] for r in rows]
    avg_chunks = round(statistics.mean([r["chunk_count"] for r in rows]), 2) if rows else None
    ans_distances = [r["top_distance"] for r in answerable if r["top_distance"] is not None]
    unans_distances = [r["top_distance"] for r in unanswerable if r["top_distance"] is not None]
    return {
        "questions": len(rows),
        "answerable_questions": len(answerable),
        "unanswerable_questions": len(unanswerable),
        "avg_chunks_per_case": avg_chunks,
        "retrieval_recall_at_k": round(sum(1 for r in answerable if r["retrieval_hit_at_k"]) / len(answerable), 3) if answerable else None,
        "citation_correct_at_1": round(sum(1 for r in answerable if r["citation_correct_at_1"]) / len(answerable), 3) if answerable else None,
        "mrr_at_k": round(statistics.mean([r["reciprocal_rank"] for r in answerable]), 3) if answerable else None,
        "abstention_empty_rate": round(sum(1 for r in unanswerable if r["abstained_empty"]) / len(unanswerable), 3) if unanswerable else None,
        "abstention_correct_rate": round(sum(1 for r in unanswerable if r["abstention_correct"]) / len(unanswerable), 3) if unanswerable else None,
        "avg_top_distance_answerable": round(statistics.mean(ans_distances), 4) if ans_distances else None,
        "avg_top_distance_unanswerable": round(statistics.mean(unans_distances), 4) if unans_distances else None,
        "avg_retrieval_latency_ms": round(statistics.mean(latencies), 2) if latencies else None,
        "p95_retrieval_latency_ms": percentile(latencies, 95),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", default=str(Path(__file__).with_name("dataset.v2.json")))
    parser.add_argument("--out", default=str(Path(__file__).with_name("results.v2.json")))
    args = parser.parse_args()

    dataset = json.loads(Path(args.dataset).read_text(encoding="utf-8"))
    configs = [
        {"name": "baseline_k4_900", "k": 4, "max_chars": 900, "max_distance": None},
        {"name": "smaller_chunks_k4_500", "k": 4, "max_chars": 500, "max_distance": None},
        {"name": "more_context_k6_900", "k": 6, "max_chars": 900, "max_distance": None},
        {"name": "threshold_k4_500_d1_1", "k": 4, "max_chars": 500, "max_distance": 1.1},
        {"name": "threshold_k4_500_d1_25", "k": 4, "max_chars": 500, "max_distance": 1.25},
        {"name": "threshold_k4_500_d1_4", "k": 4, "max_chars": 500, "max_distance": 1.4},
        {"name": "threshold_k4_900_d1_25", "k": 4, "max_chars": 900, "max_distance": 1.25},
        {"name": "threshold_k4_900_d1_4", "k": 4, "max_chars": 900, "max_distance": 1.4},
    ]
    report = {
        "dataset_version": dataset["version"],
        "dataset_description": dataset["description"],
        "dataset_size": {"cases": len(dataset["cases"]), "questions": sum(len(c["questions"]) for c in dataset["cases"])},
        "mode": "retrieval-only (no LLM calls)",
        "model_settings": {
            "embedding_model": "all-MiniLM-L6-v2",
            "vector_store": "Chroma local (L2 distance; lower is more similar)",
            "llm_evaluated": False,
        },
        "limitations": [
            "Synthetic permission-safe dataset; not real user recordings.",
            "No long-audio transcription benchmark and no measured transcription WER in this run.",
            "No LLM answer-generation/faithfulness/cost measurement in retrieval-only mode.",
            "Distance thresholds should be re-calibrated on real domain recordings before production use.",
        ],
        "configs": [],
    }
    for config in configs:
        rows = []
        for case in dataset["cases"]:
            rows.extend(evaluate_case(
                case,
                k=config["k"],
                max_chars=config["max_chars"],
                max_distance=config["max_distance"],
            ))
        report["configs"].append({**config, "summary": summarize(rows), "rows": rows})

    Path(args.out).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "dataset": report["dataset_size"],
        "configs": [{k: v for k, v in c.items() if k != "rows"} for c in report["configs"]],
    }, indent=2))


if __name__ == "__main__":
    main()
