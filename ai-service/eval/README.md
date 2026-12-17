# Reel RAG Eval (A2)

Small, permission-safe evaluation for retrieval/citation behavior. The dataset is synthetic (no real user recordings).

## What it measures
- `retrieval_recall_at_k`: for answerable questions, did any top-k chunk overlap the labeled evidence span?
- `citation_correct_at_1`: for answerable questions, did the top chunk overlap the labeled evidence span?
- `abstention_correct_rate`: for unanswerable questions, did top-k retrieval avoid chunks that overlap any labeled answer span in the case?
- `avg_retrieval_latency_ms`: local retrieval latency only.

## Run
```bash
cd ai-service
PYTHONPATH=. .venv/Scripts/python.exe eval/run_eval.py
```

Outputs `eval/results.v1.json`.

## Notes / limitations
- Retrieval-only (no LLM generation, no answer-faithfulness judge, no cost measurement).
- No long-audio transcription WER benchmark.
- Small sample (3 cases / 9 questions: English, Hinglish, names/numbers/noisy). Use as a regression signal, not a quality claim.
