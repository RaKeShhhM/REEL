import { useEffect, useRef, useState } from "react";
import api from "../lib/api";
import { getSocket } from "../lib/socket";
import JobCard from "../components/JobCard";
import UploadForm from "../components/UploadForm";
import { Skeleton } from "../components/AuthSkeleton";

export default function Dashboard() {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sort, setSort] = useState("newest");
  const [refreshKey, setRefreshKey] = useState(0);
  const requestNumber = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      const request = ++requestNumber.current;
      setLoading(true);
      setError(null);
      try {
        const { data } = await api.get(`/videos?limit=20&search=${encodeURIComponent(query)}&status=${statusFilter}&sort=${sort}`);
        if (mounted && request === requestNumber.current) {
          setJobs((previous) => {
            const currentById = new Map(previous.map(job => [job._id, job]));
            return data.jobs.map(job => {
              const current = currentById.get(job._id);
              return current && (current.progressVersion || 0) >= (job.progressVersion || 0)
                ? { ...job, ...current } : job;
            });
          });
          setNextCursor(data.nextCursor);
          setLoading(false);
        }
      } catch (err) {
        if (mounted && request === requestNumber.current) {
          setError(err.response?.data?.message || "Failed to load your videos. Please try again.");
          setLoading(false);
        }
      }
    };

    load();
    const refresh = setInterval(load, 10000);

    const socket = getSocket();
    function onUpdate(updated) {
      const event = updated?.version === 1 ? updated.job : updated;
      const matchesFilter =
        event?._id &&
        event.status !== "deleted" &&
        (statusFilter === "all" || event.status === statusFilter) &&
        (!query || event.title?.toLowerCase().includes(query.toLowerCase()));
      setJobs((prev) => {
        const exists = prev.some((j) => j._id === event._id);
        if (exists) {
          if (!matchesFilter) return prev.filter((j) => j._id !== event._id);
          return prev.map((j) => (j._id === event._id && (event.progressVersion || 0) >= (j.progressVersion || 0)
            ? { ...j, ...event } : j));
        }
        return matchesFilter ? [event, ...prev] : prev;
      });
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
    };
  }, [query, statusFilter, sort, refreshKey]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const { data } = await api.get(`/videos?limit=20&cursor=${encodeURIComponent(nextCursor)}&search=${encodeURIComponent(query)}&status=${statusFilter}&sort=${sort}`);
      setJobs((prev) => [...prev, ...data.jobs.filter(job => !prev.some(existing => existing._id === job._id))]);
      setNextCursor(data.nextCursor);
    } catch (err) {
      alert(err.response?.data?.message || "Failed to load more videos.");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="container" style={{ paddingTop: 36, paddingBottom: 72 }}>
      <div className="page-head">
        <div>
          <p className="modal-eyebrow" style={{ color: "var(--accent)" }}>Workspace</p>
          <h2 className="page-title">Your videos</h2>
          <p className="page-subtitle">Upload a recording, track processing, and chat with the transcript.</p>
        </div>
      </div>

      <div className="dashboard-grid">
        <div style={{ minWidth: 0 }}>
          <div className="card" style={{ marginBottom: 18, padding: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <div>
                <h3 className="section-title" style={{ marginBottom: 4 }}>Library</h3>
                <p className="dim" style={{ margin: 0, fontSize: 13 }}>{jobs.length} shown</p>
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <input className="filter-input" placeholder="Search titles..." value={search} onChange={(e) => setSearch(e.target.value)} />
                <select className="filter-input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="queued">Queued</option>
                  <option value="processing">Processing</option>
                  <option value="completed">Completed</option>
                  <option value="failed">Failed</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="deleting">Deleting</option>
                </select>
                <select className="filter-input" value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </div>
            </div>
          </div>
          {loading && (
            <div aria-label="Loading videos">
              {[1, 2, 3].map((i) => (
                <div key={i} className="card" style={{ marginBottom: 14 }}>
                  <Skeleton width="50%" height={18} style={{ marginBottom: 10 }} />
                  <Skeleton width="32%" height={12} style={{ marginBottom: 8 }} />
                  <Skeleton width="42%" height={12} />
                </div>
              ))}
            </div>
          )}
          {error && (
            <div role="alert" className="card" style={{ marginBottom: 16, borderColor: "var(--danger)", borderStyle: "solid", borderWidth: "1px" }}>
              <p style={{ color: "var(--danger-text)", marginBottom: 12 }}>{error}</p>
              <button className="btn" onClick={() => setRefreshKey((value) => value + 1)}>Retry</button>
            </div>
          )}
          {!loading && !error && jobs.length === 0 && (
            <div className="card">
              <p style={{ marginBottom: 8, fontWeight: 600, fontSize: 16 }}>Start with your first video</p>
              <p className="dim" style={{ marginBottom: 12 }}>Pick a source, process it, then open the result to read the transcript, summary, and chat.</p>
              <ol className="dim" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
                <li>Use the sample video or paste a YouTube link/upload a file.</li>
                <li>Wait for processing to finish on this page.</li>
                <li>Open the video to view outputs and ask questions.</li>
              </ol>
            </div>
          )}
          {!loading && jobs.map((job) => (
            <JobCard key={job._id} job={job} onChanged={() => setRefreshKey((value) => value + 1)} />
          ))}
          {nextCursor && <button className="btn" disabled={loadingMore} onClick={loadMore}>{loadingMore ? "Loading..." : "Load older videos"}</button>}
        </div>

        <div>
          <div className="panel-sticky">
            <h3 className="section-title">New video</h3>
            <UploadForm />
          </div>
        </div>
      </div>
    </div>
  );
}
