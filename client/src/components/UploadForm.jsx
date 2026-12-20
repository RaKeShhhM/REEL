import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../lib/api";
import { useToast } from "../context/ToastContext";

const SAMPLE_VIDEO_URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw";

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(mb >= 10 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function UploadForm() {
  const submission = useRef(null);
  const abortController = useRef(null);
  const fileInputRef = useRef(null);
  const [mode, setMode] = useState("youtube");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [file, setFile] = useState(null);
  const [language, setLanguage] = useState("english");
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const [policy, setPolicy] = useState(null);

  useEffect(() => {
    let active = true;
    api.get("/videos/limits").then(({ data }) => { if (active) setPolicy(data); }).catch(() => {});
    return () => { active = false; };
  }, []);

  function validate(nextMode = mode, nextUrl = youtubeUrl, nextFile = file) {
    if (nextMode === "youtube") {
      const v = nextUrl.trim();
      if (!v) return "Paste a YouTube URL first.";
      try {
        const u = new URL(v);
        if (!/^https?:$/.test(u.protocol)) return "Use a valid http/https YouTube URL.";
      } catch { return "Enter a valid YouTube URL."; }
      return "";
    }
    if (!nextFile) return "Choose a video or audio file first.";
    if (policy && nextFile.size > policy.maxUploadBytes) return `Choose a file smaller than ${formatBytes(policy.maxUploadBytes)}.`;
    const ext = `.${(nextFile.name.split(".").pop() || "").toLowerCase()}`;
    if (policy?.extensions?.length && !policy.extensions.includes(ext)) return `Unsupported file type. Allowed: ${policy.extensions.join(", ")}`;
    return "";
  }

  function pickFile(next) {
    setError("");
    if (!next) { setFile(null); return; }
    const msg = validate("upload", youtubeUrl, next);
    setFile(next);
    if (msg) setError(msg);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setUploadProgress(0);
    const msg = validate();
    if (msg) { setError(msg); return; }

    if (submitting) return;
    const previous = submission.current;
    if (!previous || previous.mode !== mode || previous.url !== youtubeUrl.trim() || previous.file !== file || previous.language !== language) {
      submission.current = { mode, url: youtubeUrl.trim(), file, language, key: crypto.randomUUID() };
    }
    setSubmitting(true);
    abortController.current = new AbortController();

    try {
      const form = new FormData();
      form.append("language", language);
      if (mode === "youtube") form.append("youtubeUrl", youtubeUrl.trim());
      else form.append("file", file);

      const { data } = await api.post("/videos", form, {
        headers: { "Content-Type": "multipart/form-data", "Idempotency-Key": submission.current.key },
        signal: abortController.current.signal,
        onUploadProgress: (progressEvent) => {
          if (!progressEvent.total) return;
          setUploadProgress(Math.round((progressEvent.loaded * 100) / progressEvent.total));
        },
      });
      toast.success("Video submitted for processing.");
      navigate(`/jobs/${data.job._id}`);
    } catch (err) {
      if (err.name === "CanceledError" || err.name === "AbortError") return;
      const m = err.response?.data?.message || "Something went wrong. Try again.";
      setError(m);
      toast.error(m);
    } finally {
      setSubmitting(false);
      setUploadProgress(0);
    }
  }

  function cancelUpload() {
    if (abortController.current) {
      abortController.current.abort();
      setSubmitting(false);
      setUploadProgress(0);
      setError("Upload cancelled.");
      toast.info("Upload cancelled.");
    }
  }

  const accept = policy?.extensions?.join(",") || ".mp4,.m4a,.mov,.mkv,.webm,.mp3,.wav,.ogg,.flac,.aac";

  return (
    <form className="card" onSubmit={handleSubmit}>
      <div className="mode-tabs" role="tablist" aria-label="Source type">
        <button type="button" role="tab" aria-selected={mode === "youtube"} className={`mode-tab ${mode === "youtube" ? "active" : ""}`} onClick={() => { setMode("youtube"); setError(""); }}>
          YouTube link
        </button>
        <button type="button" role="tab" aria-selected={mode === "upload"} className={`mode-tab ${mode === "upload" ? "active" : ""}`} onClick={() => { setMode("upload"); setError(""); }}>
          Upload file
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {mode === "youtube" ? (
        <div className="field">
          <label htmlFor="youtubeUrl">YouTube URL</label>
          <input id="youtubeUrl" type="url" placeholder="https://www.youtube.com/watch?v=..." value={youtubeUrl} onChange={(e) => { setYoutubeUrl(e.target.value); if (error) setError(""); }} />
          <div style={{ marginTop: 10, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => { setMode("youtube"); setYoutubeUrl(SAMPLE_VIDEO_URL); setError(""); }}>
              Use sample video
            </button>
            <span className="dim" style={{ fontSize: 12 }}>Short public demo link for a quick first run.</span>
          </div>
        </div>
      ) : (
        <div className="field">
          <label htmlFor="file">Video or audio file</label>
          <div
            className={`dropzone ${dragActive ? "active" : ""} ${file ? "has-file" : ""}`}
            onDragEnter={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
            onDragLeave={(e) => { e.preventDefault(); setDragActive(false); }}
            onDrop={(e) => { e.preventDefault(); setDragActive(false); pickFile(e.dataTransfer.files?.[0] || null); }}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInputRef.current?.click(); } }}
            role="button"
            tabIndex={0}
            aria-label="Choose or drop a media file"
          >
            <input ref={fileInputRef} id="file" type="file" accept={accept} style={{ display: "none" }} onChange={(e) => pickFile(e.target.files?.[0] || null)} />
            {!file ? (
              <>
                <div className="dropzone-title">Drop a file here, or click to browse</div>
                <div className="dim" style={{ fontSize: 12, marginTop: 6 }}>MP4, MOV, MKV, MP3, WAV and more</div>
              </>
            ) : (
              <div className="file-preview">
                <div style={{ minWidth: 0 }}>
                  <div className="file-preview-name">{file.name}</div>
                  <div className="dim" style={{ fontSize: 12, marginTop: 4 }}>{formatBytes(file.size)}</div>
                </div>
                <button type="button" className="btn" style={{ padding: "6px 10px", fontSize: 12 }} onClick={(e) => { e.stopPropagation(); setFile(null); setError(""); if (fileInputRef.current) fileInputRef.current.value = ""; }}>
                  Remove
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {policy && (
        <p className="dim" style={{ fontSize: 12, marginBottom: 16, lineHeight: 1.6 }}>
          Up to {formatBytes(policy.maxUploadBytes)} and {policy.maxMediaSeconds / 60} minutes per video. Daily limits: {policy.dailyMediaMinutes} processing minutes and {policy.dailyQuestions} questions. Recordings are private to your account and automatically deleted after {policy.retentionDays} days (or immediately when you delete a job).
        </p>
      )}

      <div className="field">
        <label htmlFor="language">Source language</label>
        <select id="language" value={language} onChange={(e) => setLanguage(e.target.value)}>
          <option value="english">English → English transcript (Whisper)</option>
          <option value="hinglish">Hinglish → English transcript (Sarvam translation)</option>
        </select>
        <p className="dim" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
          Optimized for meeting recordings. Lectures and podcasts get transcripts, summaries and cited chat; action items and decisions appear only when stated.
        </p>
        <p className="dim" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
          Privacy: {language === "hinglish" ? "Audio is sent to Sarvam for translation; " : "Audio is transcribed locally with Whisper; "}transcripts and questions are sent to Mistral to generate summaries, insights, and cited answers. Do not upload sensitive third-party recordings to shared demo environments.
        </p>
      </div>

      {submitting && mode === "upload" && uploadProgress > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
            <span className="dim">Uploading media...</span>
            <span className="mono">{uploadProgress}%</span>
          </div>
          <div style={{ height: 8, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 999, overflow: "hidden" }}>
            <div style={{ height: "100%", background: "linear-gradient(90deg, var(--accent), #ff8a66)", width: `${uploadProgress}%`, transition: "width 0.2s ease" }} />
          </div>
        </div>
      )}

      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ flex: 1 }}>
          {submitting ? (mode === "upload" && uploadProgress < 100 ? "Uploading..." : "Processing...") : "Process video"}
        </button>
        {submitting && (
          <button className="btn" type="button" onClick={cancelUpload}>Cancel</button>
        )}
      </div>
    </form>
  );
}
