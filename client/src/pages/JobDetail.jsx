import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../lib/api";
import { getSocket } from "../lib/socket";
import VUProgress from "../components/VUProgress";
import ChatPanel from "../components/ChatPanel";
import ReactMarkdown from "react-markdown";
import { useToast } from "../context/ToastContext";
import { Skeleton } from "../components/AuthSkeleton";

const TABS = [
  "summary",
  "transcript",
  "action_items",
  "key_decisions",
  "open_questions",
];
const TAB_LABELS = {
  summary: "Summary",
  transcript: "Transcript",
  action_items: "Action items",
  key_decisions: "Key decisions",
  open_questions: "Open questions",
};

function languageLabel(language) {
  return language === "hinglish"
    ? "Source: Hinglish · Output: English · Sarvam translation"
    : "Source: English · Output: English · Whisper";
}

function ContentBlock({ title, content, isMono = false }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content || "");
      window.dispatchEvent(new CustomEvent("app:toast", { detail: { type: "success", message: "Copied to clipboard." } }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent("app:toast", { detail: { type: "error", message: "Failed to copy." } }));
    }
  };
  const download = () => {
    const blob = new Blob([content || ""], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="card" style={{ marginBottom: 24, position: "relative" }}>
      <div style={{ position: "absolute", top: 12, right: 12, display: "flex", gap: 8 }}>
        <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={copy}>Copy</button>
        <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={download}>Download</button>
      </div>
      <div
        style={{
          paddingRight: 60,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          fontFamily: isMono ? "var(--font-mono)" : "var(--font-body)",
          fontSize: 14,
          lineHeight: 1.6,
        }}
      >
        {isMono ? content : <ReactMarkdown>{content}</ReactMarkdown>}
      </div>
    </div>
  );
}

function youtubeId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be") return parsed.pathname.slice(1);
    return parsed.searchParams.get("v");
  } catch {
    return null;
  }
}

export default function JobDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const retryKey = useRef(null);
  const mediaRef = useRef(null);
  const toast = useToast();
  const [actionError, setActionError] = useState("");
  const [acting, setActing] = useState(false);
  const [job, setJob] = useState(null);
  const [mediaUrl, setMediaUrl] = useState("");
  const [seekSeconds, setSeekSeconds] = useState(0);
  const [tab, setTab] = useState("summary");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  async function remove() {
    if (acting) return;
    if (job.status !== "deleting") {
      setShowDeleteConfirm(true);
      return;
    }
    await confirmDelete();
  }

  async function confirmDelete() {
    if (acting) return;
    setShowDeleteConfirm(false);
    setActing(true);
    setActionError("");
    try {
      const { data } = await api.delete(`/videos/${id}`);
      toast.success("Deletion requested.");
      if (data.job) setJob(data.job);
      else navigate("/");
    } catch (error) {
      const msg = error.response?.data?.message || "Deletion could not be scheduled. Try again.";
      setActionError(msg);
      toast.error(msg);
    } finally {
      setActing(false);
    }
  }

  async function act(action) {
    if (acting) return;
    setActing(true);
    setActionError("");
    if (retryKey.current?.id !== id)
      retryKey.current = { id, key: crypto.randomUUID() };
    try {
      const { data } = await api.post(
        `/videos/${id}/${action}`,
        {},
        { headers: { "Idempotency-Key": retryKey.current.key } },
      );
      if (action === "retry") {
        toast.success("Retry submitted as a new job.");
        navigate(`/jobs/${data.job._id}`);
      } else {
        toast.info("Cancellation requested.");
        setJob(data.job);
      }
    } catch (error) {
      const msg = error.response?.data?.message || "Request interrupted. Try again.";
      setActionError(msg);
      toast.error(msg);
    } finally {
      setActing(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    let objectUrl = "";
    setLoading(true);
    setError(null);
    setJob(null);
    setMediaUrl("");
    setSeekSeconds(0);

    const load = async () => {
      try {
        const { data } = await api.get(`/videos/${id}`);
        if (!mounted) return;
        setJob((prev) =>
          !prev ||
          (data.job.progressVersion || 0) >= (prev.progressVersion || 0)
            ? data.job
            : prev,
        );
        setLoading(false);
        if (data.job.sourceType === "upload" && !objectUrl) {
          const media = await api.get(`/videos/${id}/media`, {
            responseType: "blob",
          });
          if (!mounted) return;
          objectUrl = URL.createObjectURL(media.data);
          setMediaUrl(objectUrl);
        }
      } catch (err) {
        if (mounted) {
          if (err.response?.status === 404) {
            navigate("/jobs/not-found", { replace: true });
          } else {
            setError(
              err.response?.data?.message ||
                "Failed to load video details. Please try again.",
            );
            setLoading(false);
          }
        }
      }
    };

    load();

    const refresh = setInterval(() => {
      api
        .get(`/videos/${id}`)
        .then(({ data }) => {
          if (mounted && data.job.status === "deleting") setJob(data.job);
        })
        .catch((error) => {
          if (mounted && error.response?.status === 404)
            navigate("/jobs/not-found", { replace: true });
        });
    }, 5000);

    const socket = getSocket();
    function onUpdate(updated) {
      const event = updated?.version === 1 ? updated.job : updated;
      if (event?._id === id) {
        setJob((prev) =>
          !prev || (event.progressVersion || 0) >= (prev.progressVersion || 0)
            ? { ...prev, ...event }
            : prev,
        );
        if (event.status === "completed") {
          api
            .get(`/videos/${id}`)
            .then(
              ({ data }) =>
                mounted &&
                setJob((prev) =>
                  !prev ||
                  (data.job.progressVersion || 0) >= (prev.progressVersion || 0)
                    ? data.job
                    : prev,
                ),
            );
        }
      }
    }
    socket?.on("job:update", onUpdate);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        load();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const handleReconnect = () => {
      load();
    };
    socket?.on("connect", handleReconnect);

    return () => {
      mounted = false;
      clearInterval(refresh);
      socket?.off("job:update", onUpdate);
      socket?.off("connect", handleReconnect);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, navigate]);

  if (loading) {
    return (
      <div className="container" style={{ paddingTop: 40, paddingBottom: 80 }}>
        <Skeleton width="45%" height={30} style={{ marginBottom: 10 }} />
        <Skeleton width="60%" height={14} style={{ marginBottom: 24 }} />
        <div className="card" style={{ marginBottom: 20 }}>
          <Skeleton width="100%" height={18} style={{ marginBottom: 12 }} />
          <Skeleton width="100%" height={12} style={{ marginBottom: 8 }} />
          <Skeleton width="85%" height={12} />
        </div>
        <div className="card">
          <Skeleton width="30%" height={18} style={{ marginBottom: 12 }} />
          <Skeleton width="100%" height={90} />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container" style={{ paddingTop: 60 }}>
        <div
          role="alert"
          className="card"
          style={{
            borderColor: "var(--error-color)",
            borderStyle: "solid",
            borderWidth: "1px",
          }}
        >
          <p style={{ color: "var(--danger)", marginBottom: 12 }}>
            {error}
          </p>
          <button className="btn" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!job) {
    return (
      <div className="container" style={{ paddingTop: 60 }}>
        <p className="dim">No video data available.</p>
      </div>
    );
  }

  const isProcessing = ["queued", "processing"].includes(job.status);
  const youtube =
    job.sourceType === "youtube" ? youtubeId(job.sourceValue) : null;

  function seekTo(seconds) {
    const value = Math.max(0, Math.floor(Number(seconds) || 0));
    setSeekSeconds(value);
    if (mediaRef.current) {
      mediaRef.current.currentTime = value;
      mediaRef.current.play?.().catch(() => {});
    }
  }

  const tabContent = {
    summary: job.summary,
    transcript: job.transcript,
    action_items: job.actionItems,
    key_decisions: job.keyDecisions,
    open_questions: job.openQuestions,
  };
  const structured = {
    action_items: job.actionItemsStructured,
    key_decisions: job.keyDecisionsStructured,
    open_questions: job.openQuestionsStructured,
  };

  return (
    <div className="container" style={{ paddingTop: 40, paddingBottom: 80 }}>
      {showDeleteConfirm && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="action-modal-title" onClick={() => !acting && setShowDeleteConfirm(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-icon" aria-hidden="true">!</div>
            <p className="modal-eyebrow">{showDeleteConfirm === "cancel" ? "Confirm action" : "Destructive action"}</p>
            <h3 id="action-modal-title" className="modal-title">{showDeleteConfirm === "cancel" ? "Cancel processing?" : "Delete this video?"}</h3>
            <p className="dim modal-body">{showDeleteConfirm === "cancel" ? "The current processing run will be stopped. You can retry later as a new job." : "This will permanently remove the video, transcript, chat history, and search index. This can’t be undone."}</p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setShowDeleteConfirm(false)} disabled={acting}>Keep as is</button>
              {showDeleteConfirm === "cancel" ? (
                <button className="btn btn-primary" onClick={() => { setShowDeleteConfirm(false); act("cancel"); }} disabled={acting}>{acting ? "Working..." : "Cancel processing"}</button>
              ) : (
                <button className="btn btn-danger" onClick={confirmDelete} disabled={acting}>{acting ? "Deleting..." : "Delete permanently"}</button>
              )}
            </div>
          </div>
        </div>
      )}
      <h2 style={{ fontSize: 24, marginBottom: 4, overflowWrap: "anywhere" }}>
        {job.title || "Deleting video"}
      </h2>
      <p
        className="dim mono"
        style={{ fontSize: 12, marginBottom: 28, overflowWrap: "anywhere" }}
      >
        {job.sourceType === "youtube" ? job.sourceValue : "Uploaded file"} ·{" "}
        {languageLabel(job.language)}
      </p>

      {isProcessing && (
        <div className="card" style={{ marginBottom: 28 }}>
          <VUProgress
            status={job.status}
            stage={job.stage}
            percent={job.percent}
          />
        </div>
      )}

      {actionError && <div className="error-banner">{actionError}</div>}
      <div className="detail-actions">
        {job.status !== "deleting" && <button className="btn" disabled={acting} onClick={remove}>Delete video</button>}
        {job.status === "deleting" && job.deletion?.state === "failed" && <button className="btn" disabled={acting} onClick={remove}>Retry deletion</button>}
        {isProcessing && job.stage !== "accepting" && <button className="btn" disabled={acting} onClick={() => setShowDeleteConfirm("cancel")}>Cancel processing</button>}
        {["failed", "cancelled"].includes(job.status) && <button className="btn btn-primary" disabled={acting} onClick={() => act("retry")}>{acting ? "Starting..." : "Retry as a new job"}</button>}
      </div>

      {job.status === "deleting" && <div className="card" style={{ marginBottom: 20 }}><p className="dim" style={{ margin: 0 }}>Deleting stored media, transcript and search index. This may take a moment.</p></div>}
      {job.status === "deleting" && job.deletion?.state === "failed" && <div className="error-banner">Cleanup needs another attempt ({job.deletion.lastError}).</div>}
      {job.status === "cancelled" && <div className="card" style={{ marginBottom: 20 }}><p style={{ margin: 0, fontWeight: 500 }}>Processing was cancelled.</p><p className="dim" style={{ margin: "6px 0 0", fontSize: 14 }}>You can retry this source as a new job.</p></div>}
      {job.status === "failed" && <div className="error-banner" style={{ marginBottom: 20 }}>{job.error || "This job failed to process."}</div>}

      {job.sourceType === "upload" && mediaUrl && (
        <div className="card" style={{ marginBottom: 24 }}>
          <h3 style={{ fontSize: 14, marginBottom: 10 }}>Source media</h3>
          <video
            ref={mediaRef}
            src={mediaUrl}
            controls
            style={{ width: "100%", borderRadius: 8 }}
          />
        </div>
      )}
      {job.sourceType === "youtube" && youtube && (
        <div className="card" style={{ marginBottom: 24 }}>
          <h3 style={{ fontSize: 14, marginBottom: 10 }}>Source media</h3>
          <iframe
            title="YouTube source"
            src={`https://www.youtube.com/embed/${youtube}?start=${seekSeconds}`}
            style={{
              width: "100%",
              aspectRatio: "16 / 9",
              border: 0,
              borderRadius: 8,
            }}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}

      {(job.status === "completed" || (isProcessing && tabContent[tab])) && (
        <>
          <div
            style={{
              display: "flex",
              gap: 6,
              marginBottom: 18,
              flexWrap: "wrap",
            }}
          >
            {TABS.map((t) => (
              <button
                key={t}
                className="btn"
                style={{
                  borderColor: tab === t ? "var(--accent)" : "var(--border)",
                }}
                onClick={() => setTab(t)}
              >
                {TAB_LABELS[t]}
              </button>
            ))}
          </div>

          {structured[tab]?.length ? (
            <div className="card" style={{ marginBottom: 24 }}>
              <h3 style={{ fontSize: 14, marginBottom: 10 }}>{TAB_LABELS[tab]}</h3>
              <div style={{ display: "grid", gap: 10 }}>
                {structured[tab].map((item, index) => (
                  <div key={`${tab}-${index}`} style={{ fontSize: 14, lineHeight: 1.6 }}>
                    <div>{index + 1}. {item.text}</div>
                    {(item.owner || item.deadline) && (
                      <div className="dim" style={{ fontSize: 12, marginTop: 2 }}>
                        {item.owner ? `Owner: ${item.owner}` : "Owner: not stated"}
                        {" · "}
                        {item.deadline ? `Deadline: ${item.deadline}` : "Deadline: not stated"}
                      </div>
                    )}
                    {Array.isArray(item.evidenceSegmentIds) && item.evidenceSegmentIds.length > 0 && (
                      <div className="dim mono" style={{ fontSize: 11, marginTop: 2 }}>
                        Evidence: {item.evidenceSegmentIds.join(", ")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <ContentBlock
              title={TAB_LABELS[tab]}
              content={tabContent[tab]}
              isMono={tab === "transcript"}
            />
          )}
          {tab === "transcript" &&
            Array.isArray(job.transcriptSegments) &&
            job.transcriptSegments.length > 0 && (
              <div className="card" style={{ marginBottom: 24 }}>
                <h3 style={{ fontSize: 14, marginBottom: 10 }}>
                  Timestamped segments
                </h3>
                <div
                  style={{
                    display: "grid",
                    gap: 8,
                    maxHeight: 260,
                    overflow: "auto",
                  }}
                >
                  {job.transcriptSegments.slice(0, 200).map((seg) => (
                    <button
                      key={seg.id || `${seg.start}-${seg.end}`}
                      type="button"
                      onClick={() => seekTo(seg.start)}
                      style={{
                        fontSize: 13,
                        textAlign: "left",
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        color: "inherit",
                        cursor: "pointer",
                      }}
                    >
                      <span className="mono dim">
                        {Math.floor(seg.start || 0)}s–{Math.floor(seg.end || 0)}
                        s
                      </span>{" "}
                      {seg.text}
                    </button>
                  ))}
                </div>
              </div>
            )}

          <ChatPanel
            jobId={job._id}
            initialChat={job.chat || []}
            onSeek={seekTo}
          />
        </>
      )}
    </div>
  );
}
