import whisper
import os
import requests
import threading
from pydub import AudioSegment

# Sarvam's sync STT-translate API rejects audio longer than 30s.
# We slice each chunk into 25s pieces (with a 5s safety margin) before sending.
SARVAM_PIECE_SECONDS = 25


WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small")
MAX_LOCAL_INFERENCE = int(os.getenv("MAX_LOCAL_INFERENCE", "1"))
_local_inference_slots = threading.BoundedSemaphore(MAX_LOCAL_INFERENCE)


SARVAM_API_KEY = os.getenv("SARVAM_API_KEY")
SARVAM_STT_TRANSLATE_URL = "https://api.sarvam.ai/speech-to-text-translate"
SARVAM_MODEL = os.getenv("SARVAM_STT_MODEL", "saaras:v2.5")

_model = None


def load_model():

    global _model  

    if _model is None: 
        print(f"Loading Whisper model: {WHISPER_MODEL} ...")
        _model = whisper.load_model(WHISPER_MODEL) 
        print("Whisper model loaded.")
    return _model 


def _segments(result, offset=0.0):
    segments = []
    for index, segment in enumerate(result.get("segments", []) or []):
        text = (segment.get("text") or "").strip()
        if not text:
            continue
        segments.append({
            "id": f"seg_{index}_{round(offset + float(segment.get('start', 0)), 3)}",
            "start": round(offset + float(segment.get("start", 0)), 3),
            "end": round(offset + float(segment.get("end", 0)), 3),
            "text": text,
        })
    return segments


def transcribe_chunk_whisper(chunk_path: str, offset: float = 0.0) -> dict:

    with _local_inference_slots:
        model = load_model()
        result = model.transcribe(chunk_path, task="transcribe")
    segments = _segments(result, offset)
    text = (result.get("text") or " ".join(segment["text"] for segment in segments)).strip()
    return {"text": text, "segments": segments}


def _send_to_sarvam(piece_path: str) -> str:
    """Send one ≤30s WAV file to Sarvam and return the English transcript."""
    headers = {"api-subscription-key": SARVAM_API_KEY}

    with open(piece_path, "rb") as f:
        files = {"file": (os.path.basename(piece_path), f, "audio/wav")}
        data = {"model": SARVAM_MODEL, "with_diarization": "false"}
        response = requests.post(
            SARVAM_STT_TRANSLATE_URL,
            headers=headers,
            files=files,
            data=data,
            timeout=120,
        )

    if not response.ok:
        print(f"\nSarvam returned {response.status_code}")
        print(f"Response body: {response.text}\n")
        response.raise_for_status()

    return response.json().get("transcript", "")


def transcribe_chunk_sarvam(chunk_path: str, offset: float = 0.0, ensure_active=None) -> dict:
    """
    Sarvam sync API only accepts ≤30s audio. We split this chunk into
    25-second pieces, send each separately, and join the transcripts.
    """
    if not SARVAM_API_KEY:
        raise RuntimeError("SARVAM_API_KEY is not set in environment / .env")

    audio = AudioSegment.from_wav(chunk_path)
    piece_ms = SARVAM_PIECE_SECONDS * 1000

    full_text = []
    segments = []
    total_pieces = (len(audio) + piece_ms - 1) // piece_ms

    for i, start in enumerate(range(0, len(audio), piece_ms)):
        if ensure_active:
            ensure_active()
        piece = audio[start: start + piece_ms]
        piece_path = f"{chunk_path}_sv_{i}.wav"
        piece.export(piece_path, format="wav")

        try:
            print(f"  Sarvam piece {i + 1}/{total_pieces} ...")
            text = _send_to_sarvam(piece_path).strip()
        finally:
            if os.path.exists(piece_path):
                os.remove(piece_path)
        if text:
            seg_start = round(offset + start / 1000, 3)
            seg_end = round(offset + min(start + len(piece), len(audio)) / 1000, 3)
            segments.append({"id": f"seg_{i}_{seg_start}", "start": seg_start, "end": seg_end, "text": text})
            full_text.append(text)

    return {"text": " ".join(full_text).strip(), "segments": segments}

   



def transcribe_chunk(chunk_path: str, language: str = "english", offset: float = 0.0, ensure_active=None) -> dict:
    """
    Route one chunk to Whisper or Sarvam depending on language choice.
    - english  → Whisper (local model)
    - hinglish → Sarvam (translates to English while transcribing)
    """
    if language.lower() == "hinglish":
        return transcribe_chunk_sarvam(chunk_path, offset=offset, ensure_active=ensure_active)
    return transcribe_chunk_whisper(chunk_path, offset=offset)


def transcribe_all(chunks: list, language: str = "english", ensure_active=None) -> dict:

    full_transcript = []
    all_segments = []

    engine = "Sarvam AI" if language.lower() == "hinglish" else "Whisper"
    print(f"Using {engine} for transcription.")

    for i, chunk in enumerate(chunks):
        path = chunk["path"] if isinstance(chunk, dict) else chunk
        offset = float(chunk.get("start", 0.0)) if isinstance(chunk, dict) else 0.0
        print(f"Transcribing chunk {i + 1}/{len(chunks)}...")

        if ensure_active:
            ensure_active()
        result = transcribe_chunk(path, language=language, offset=offset, ensure_active=ensure_active)
        if isinstance(result, str):
            result = {"text": result, "segments": []}
        if result.get("text"):
            full_transcript.append(result["text"])
        all_segments.extend(result.get("segments", []))

    print("Transcription complete.")

    return {"text": " ".join(full_transcript).strip(), "segments": all_segments}
