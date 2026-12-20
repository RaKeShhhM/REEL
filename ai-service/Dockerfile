FROM node:22-bookworm-slim AS js-runtime
FROM python:3.11-slim-bookworm

# YouTube extraction requires a supported JS runtime plus yt-dlp-ejs.
COPY --from=js-runtime /usr/local/bin/node /usr/local/bin/node

# ffmpeg is required by pydub/yt-dlp/whisper for audio extraction & conversion
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system appuser && useradd --system --gid appuser --create-home appuser

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=appuser:appuser . .

RUN mkdir -p storage/uploads storage/downloads storage/vector_db /var/data/vector_db \
    && chown -R appuser:appuser storage /var/data

ENV WHISPER_MODEL=small
ENV PORT=8000

EXPOSE 8000

USER appuser

CMD ["sh", "-c", "python worker.py & worker=$!; trap 'kill $worker 2>/dev/null; wait $worker 2>/dev/null' TERM INT; uvicorn main:app --host 0.0.0.0 --port ${PORT}; status=$?; kill $worker 2>/dev/null; wait $worker 2>/dev/null; exit $status"]
