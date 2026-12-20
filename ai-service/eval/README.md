# Reel RAG Evaluation

Permission-safe synthetic evaluation benchmarks for retrieval, timestamp citation accuracy, and thresholded abstention (no real user recordings, no paid LLM calls).

## Datasets
- `dataset.v1.json` — Legacy baseline: 3 short single-chunk cases / 9 questions (retained for comparison in `results.v1.json`).
- `dataset.v2.json` — Multi-chunk benchmark: **6 diverse transcripts / 36 labeled questions** (24 answerable across distinct timestamp spans, 12 unanswerable out-of-scope questions): English launch meeting, Hinglish sprint planning, noisy client support (names/numbers), backend architecture review, ML lecture, and onboarding policy.

## Metrics
- `retrieval_recall_at_k`: share of answerable questions where any kept top-`k` chunk overlaps the labeled evidence span.
- `citation_correct_at_1`: share of answerable questions where the rank-1 chunk overlaps the labeled evidence span.
- `mrr_at_k`: Mean Reciprocal Rank of the first overlapping chunk for answerable questions.
- `abstention_empty_rate`: share of unanswerable questions where threshold filtering returned zero chunks.
- `abstention_correct_rate`: share of unanswerable questions that returned zero chunks or avoided all labeled gold spans.
- `avg_top_distance_answerable` / `avg_top_distance_unanswerable`: mean Chroma L2 distance of the rank-1 chunk (lower = more similar).
- `avg_retrieval_latency_ms` / `p95_retrieval_latency_ms`: local retrieval latency only (embedding + Chroma search).

## Run
```bash
cd ai-service
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 PYTHONPATH=. .venv/Scripts/python.exe eval/run_eval.py \
  --dataset eval/dataset.v2.json --out eval/results.v2.json
```

Outputs `eval/results.v2.json`.

## Measured Results (`results.v2.json` — `all-MiniLM-L6-v2`, local Chroma L2)

| Config | Chunks / Case | Recall@k | Citation@1 | MRR@k | Abstention (empty) | Avg L2 (Ans / Unans) | Avg / p95 Latency |
| --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: |
| `baseline_k4_900` | 2.17 | 1.000 (24/24) | 0.917 (22/24) | 0.958 | 0.000 (0/12) | 1.1775 / 1.5972 | 12.24 / 15.01 ms |
| `smaller_chunks_k4_500` | 4.00 | 1.000 (24/24) | 0.875 (21/24) | 0.920 | 0.000 (0/12) | 1.0281 / 1.5840 | 11.45 / 13.18 ms |
| `more_context_k6_900` | 2.17 | 1.000 (24/24) | 0.917 (22/24) | 0.958 | 0.000 (0/12) | 1.1775 / 1.5972 | 11.33 / 12.79 ms |
| `threshold_k4_500_d1_1` | 4.00 | 0.708 (17/24) | 0.708 (17/24) | 0.708 | 1.000 (12/12) | 1.0281 / 1.5840 | 17.52 / 18.80 ms |
| `threshold_k4_500_d1_25` | 4.00 | 0.792 (19/24) | 0.792 (19/24) | 0.792 | 1.000 (12/12) | 1.0281 / 1.5840 | 11.53 / 12.82 ms |
| `threshold_k4_500_d1_4` | 4.00 | 0.875 (21/24) | 0.792 (19/24) | 0.826 | 0.750 (9/12) | 1.0281 / 1.5840 | 11.68 / 12.84 ms |
| `threshold_k4_900_d1_25` | 2.17 | 0.667 (16/24) | 0.667 (16/24) | 0.667 | 1.000 (12/12) | 1.1775 / 1.5972 | 11.47 / 12.93 ms |
| `threshold_k4_900_d1_4` | 2.17 | 0.750 (18/24) | 0.708 (17/24) | 0.729 | 0.833 (10/12) | 1.1775 / 1.5972 | 11.84 / 13.23 ms |

### Key Takeaways
- Smaller `500`-char chunks widened the mean L2 distance margin between answerable and unanswerable queries from **0.42** (`1.18` vs `1.60`) to **0.56** (`1.03` vs `1.58`).
- Without a distance threshold, Chroma returns chunks for every unanswerable question (`0%` abstention).
- Adding an L2 threshold of `1.40` on `500`-char chunks lifted unanswerable abstention from **0% to 75% (9/12)** while maintaining **87.5% (21/24) Recall@4** at **11.68 ms avg / 12.84 ms p95** latency. Tightening to `1.25` reached **100% abstention (12/12)** at **79.2% (19/24) Recall@4**.

## Limitations
- Synthetic permission-safe transcripts; not real user recordings.
- Retrieval-only benchmark (no LLM generation, faithfulness judge, API cost, or audio WER).
- Production `rag_engine.py` does not yet apply the evaluated `max_distance` filter; calibrate thresholds on real domain recordings before enabling it.
