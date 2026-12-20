import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import VUProgress from "./VUProgress";
import api from "../lib/api";
import { useToast } from "../context/ToastContext";

export default function JobCard({ job, onChanged }) {
  const toast = useToast();
  const [confirmAction, setConfirmAction] = useState(null);
  const [closing, setClosing] = useState(false);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    if (!confirmAction) return;
    const prev = document.activeElement;
    const dialog = document.querySelector(".modal-overlay .modal-card");
    const focusables = () => Array.from(dialog?.querySelectorAll("button:not([disabled])") || []);
    focusables()[0]?.focus?.();
    function onKeyDown(e) {
      if (e.key === "Escape") requestClose();
      if (e.key === "Tab") {
        const items = focusables();
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (prev?.focus) prev.focus();
    };
  }, [confirmAction, acting, closing]);

  function requestClose() {
    if (acting || closing) return;
    setClosing(true);
    setTimeout(() => {
      setConfirmAction(null);
      setClosing(false);
      setActionError("");
    }, 180);
  }

  async function runConfirmedAction() {
    if (!confirmAction || acting) return;
    setActing(true);
    setActionError("");
    try {
      if (confirmAction === "delete") {
        await api.delete(`/videos/${job._id}`);
        toast.success("Deletion requested.");
      } else {
        await api.post(
          `/videos/${job._id}/retry`,
          {},
          { headers: { "Idempotency-Key": crypto.randomUUID() } },
        );
        toast.success("Retry submitted as a new job.");
      }
      onChanged?.();
      setClosing(true);
      setTimeout(() => {
        setConfirmAction(null);
        setClosing(false);
        setActing(false);
      }, 180);
    } catch (err) {
      const msg = err.response?.data?.message || "Request failed. Try again.";
      setActionError(msg);
      toast.error(msg);
      setActing(false);
    }
  }

  async function handleCancel() {
    if (acting) return;
    setActing(true);
    setActionError("");
    try {
      await api.post(`/videos/${job._id}/cancel`, {});
      toast.info("Cancellation requested.");
      onChanged?.();
    } catch (err) {
      const msg = err.response?.data?.message || "Request failed. Try again.";
      setActionError(msg);
      toast.error(msg);
    } finally {
      setActing(false);
    }
  }

  const actionStyle = {
    padding: "2px 6px",
    fontSize: 10,
    height: "auto",
    minWidth: "auto",
  };

  const dialog =
    confirmAction === "delete"
      ? {
          eyebrow: "Destructive action",
          title: "Delete this video?",
          body: "This will permanently remove the video, transcript, chat history, and search index.",
          confirm: "Delete permanently",
          confirmClass: "btn-danger",
        }
      : {
          eyebrow: "Run again",
          title: "Retry this job?",
          body: "This will create a new processing attempt for the same source.",
          confirm: "Retry job",
          confirmClass: "btn-primary",
        };

  return (
    <div className="card job-card">
      {confirmAction && (
        <div
          className={`modal-overlay ${closing ? "closing" : ""}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`job-action-title-${job._id}`}
          onClick={requestClose}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-icon" aria-hidden="true">!</div>
            <p className="modal-eyebrow">{dialog.eyebrow}</p>
            <h3 id={`job-action-title-${job._id}`} className="modal-title">{dialog.title}</h3>
            <p className="dim modal-body">{dialog.body}</p>
            {actionError && <div className="error-banner" style={{ marginTop: 14, marginBottom: 0 }}>{actionError}</div>}
            <div className="modal-actions">
              <button className="btn" onClick={requestClose} disabled={acting}>Keep as is</button>
              <button className={`btn ${dialog.confirmClass}`} onClick={runConfirmedAction} disabled={acting}>
                {acting ? "Working..." : dialog.confirm}
              </button>
            </div>
          </div>
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
        <div style={{ overflow: "hidden", minWidth: 0 }}>
          <Link to={`/jobs/${job._id}`} className="job-card-link">
            <h3
              style={{
                fontSize: 17,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                marginBottom: 6,
                transition: "color 0.15s ease",
              }}
            >
              {job.title || "Untitled video"}
            </h3>
          </Link>
          <p className="dim mono" style={{ fontSize: 12, margin: 0 }}>
            {job.sourceType === "youtube" ? "YouTube" : "Upload"} · {job.language}
          </p>
          <p className="dim mono" style={{ fontSize: 11, marginTop: 6, marginBottom: 0 }}>
            {job.createdAt ? new Date(job.createdAt).toLocaleString() : "Date unavailable"}
            {Number.isFinite(job.durationSeconds) ? ` · ${Math.round(job.durationSeconds)}s` : ""}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flexShrink: 0 }}>
          <span
            className="mono job-status"
            style={{
              color:
                job.status === "completed"
                  ? "var(--accent-2)"
                  : ["failed", "cancelled", "deleting"].includes(job.status)
                    ? "var(--danger)"
                    : "var(--accent)",
            }}
          >
            {job.status}
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            {["failed", "cancelled"].includes(job.status) && (
              <button className="btn" style={actionStyle} onClick={() => { setActionError(""); setConfirmAction("retry"); }}>
                Retry
              </button>
            )}
            {["queued", "processing"].includes(job.status) && job.stage !== "accepting" && (
              <button className="btn" style={actionStyle} onClick={handleCancel} disabled={acting}>
                Cancel
              </button>
            )}
            <button
              className="btn"
              style={{ ...actionStyle, color: "var(--danger)" }}
              onClick={() => { setActionError(""); setConfirmAction("delete"); }}
              disabled={job.status === "deleting"}
            >
              Delete
            </button>
          </div>
        </div>
      </div>
      {actionError && !confirmAction && <div className="error-banner" style={{ marginTop: 12, marginBottom: 0 }}>{actionError}</div>}

      {job.status === "deleting" && (
        <p className="dim" style={{ marginTop: 12 }}>
          {job.deletion?.state === "failed"
            ? "Cleanup needs a retry. Open this job."
            : "Deleting stored data..."}
        </p>
      )}
      {["queued", "processing"].includes(job.status) && (
        <div style={{ marginTop: 14 }}>
          <VUProgress
            status={job.status}
            stage={job.stage}
            percent={job.percent}
            segments={28}
          />
        </div>
      )}
    </div>
  );
}
