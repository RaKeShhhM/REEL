import { Link } from "react-router-dom";
import VUProgress from "./VUProgress";
import api from "../lib/api";

export default function JobCard({ job, onChanged }) {
  async function runAction(action, message, headers) {
    try {
      if (action === "delete") await api.delete(`/videos/${job._id}`);
      else
        await api.post(
          `/videos/${job._id}/${action}`,
          {},
          headers ? { headers } : undefined,
        );
      onChanged?.();
      alert(message);
    } catch (err) {
      alert(err.response?.data?.message || "Request failed. Try again.");
    }
  }

  async function handleDelete() {
    if (!confirm("Are you sure you want to delete this video?")) return;
    await runAction("delete", "Deletion requested.");
  }

  async function handleRetry() {
    await runAction("retry", "Retry submitted.", {
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
  }

  async function handleCancel() {
    await runAction("cancel", "Cancellation requested.");
  }

  const actionStyle = {
    padding: "2px 6px",
    fontSize: 10,
    height: "auto",
    minWidth: "auto",
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div
        style={{ display: "flex", justifyContent: "space-between", gap: 12 }}
      >
        <div style={{ overflow: "hidden" }}>
          <Link
            to={`/jobs/${job._id}`}
            style={{ color: "inherit", textDecoration: "none" }}
          >
            <h3
              style={{
                fontSize: 16,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {job.title || "Untitled video"}
            </h3>
          </Link>
          <p className="dim mono" style={{ fontSize: 12, marginTop: 4 }}>
            {job.sourceType === "youtube" ? "YouTube" : "Upload"} ·{" "}
            {job.language}
          </p>
          <p className="dim mono" style={{ fontSize: 11, marginTop: 4 }}>
            {job.createdAt
              ? new Date(job.createdAt).toLocaleString()
              : "Date unavailable"}
            {Number.isFinite(job.durationSeconds)
              ? ` · ${Math.round(job.durationSeconds)}s`
              : ""}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            className="mono"
            style={{
              fontSize: 11,
              padding: "3px 8px",
              borderRadius: 999,
              border: "1px solid var(--border)",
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
              <button className="btn" style={actionStyle} onClick={handleRetry}>
                Retry
              </button>
            )}
            {["queued", "processing"].includes(job.status) && (
              <button
                className="btn"
                style={actionStyle}
                onClick={handleCancel}
              >
                Cancel
              </button>
            )}
            <button
              className="btn"
              style={{ ...actionStyle, color: "var(--danger)" }}
              onClick={handleDelete}
              disabled={job.status === "deleting"}
            >
              Delete
            </button>
          </div>
        </div>
      </div>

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
