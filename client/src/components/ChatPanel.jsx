import { useEffect, useState, useRef } from "react";
import api from "../lib/api";
import ReactMarkdown from "react-markdown";
import { Skeleton } from "./AuthSkeleton";

const STARTER_QUESTIONS = [
  "What are the key takeaways?",
  "List action items with owners.",
  "What decisions were made?",
  "What was discussed about deadlines?",
];

export default function ChatPanel({
  jobId,
  initialChat = [],
  onAnswered,
  onSeek,
}) {
  const [chat, setChat] = useState(initialChat);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const textareaRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => {
    let mounted = true;
    setChat([]);
    setNextCursor(null);
    setLoading(true);
    api
      .get(`/videos/${jobId}/chat?limit=20`)
      .then(({ data }) => {
        if (mounted) {
          setChat(data.messages);
          setNextCursor(data.nextCursor);
        }
      })
      .catch(
        (err) =>
          mounted &&
          setError(
            err.response?.data?.message || "Could not load chat history.",
          ),
      )
      .finally(() => mounted && setLoading(false));
    return () => {
      mounted = false;
    };
  }, [jobId]);

  useEffect(() => {
    if (initialChat && initialChat.length > 0) {
      setChat((prev) => {
        const currentIds = new Set(prev.map((m) => m.messageId || m._id));
        const newMessages = initialChat.filter(
          (m) => !currentIds.has(m.messageId || m._id),
        );
        return [...prev, ...newMessages];
      });
    }
  }, [initialChat]);

  useEffect(() => {
    if (!loading && !loadingOlder) endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chat.length, asking, loading, loadingOlder]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
    }
  }, [question]);

  async function loadOlder() {
    if (!nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const { data } = await api.get(
        `/videos/${jobId}/chat?limit=20&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setChat((prev) => [...data.messages, ...prev]);
      setNextCursor(data.nextCursor);
    } catch (err) {
      setError(
        err.response?.data?.message || "Could not load older chat messages.",
      );
    } finally {
      setLoadingOlder(false);
    }
  }

  async function submitQuestion(raw) {
    const q = (raw ?? question).trim();
    if (!q || asking) return;
    setError("");
    setAsking(true);
    setQuestion("");
    try {
      const { data } = await api.post(`/videos/${jobId}/ask`, { question: q });
      setChat((prev) => [...prev, data.message]);
      onAnswered?.(data.message);
    } catch (err) {
      setError(err.response?.data?.message || "Could not get an answer. Try again.");
      setQuestion(q);
    } finally {
      setAsking(false);
    }
  }

  async function handleAsk(e) {
    e.preventDefault();
    await submitQuestion();
  }

  return (
    <div className="card" role="region" aria-label="Video Chat">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", marginBottom: 10, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ fontSize: 16, marginBottom: 4 }}>Chat with this video</h3>
          <p className="dim" style={{ margin: 0, fontSize: 12 }}>Answers are grounded in this transcript and include citations when available.</p>
        </div>
      </div>

      {!loading && chat.length === 0 && (
        <div className="starter-questions">
          {STARTER_QUESTIONS.map((q) => (
            <button key={q} type="button" className="starter-chip" onClick={() => submitQuestion(q)} disabled={asking}>{q}</button>
          ))}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 16, maxHeight: 420, overflowY: "auto", paddingRight: 4 }} role="log" aria-live="polite">
        {nextCursor && (
          <button className="btn" disabled={loadingOlder} onClick={loadOlder}>
            {loadingOlder ? "Loading..." : "Load older messages"}
          </button>
        )}
        {loading && (
          <div aria-label="Loading chat">
            <Skeleton width="40%" height={14} style={{ marginBottom: 10 }} />
            <Skeleton width="90%" height={12} style={{ marginBottom: 8 }} />
            <Skeleton width="75%" height={12} />
          </div>
        )}
        {!loading && chat.length === 0 && (
          <p className="dim" style={{ fontSize: 14 }}>
            Ask anything about the video — the answer is grounded only in its
            transcript.
          </p>
        )}
        {chat.map((c) => (
          <div key={c.messageId || c._id} className="chat-turn">
            <p style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>You: {c.question}</p>
            <div className="dim" style={{ fontSize: 14, marginTop: 6, lineHeight: 1.65 }}>
              <ReactMarkdown>{c.answer}</ReactMarkdown>
            </div>
            {Array.isArray(c.citations) && c.citations.length > 0 ? (
              <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
                {c.citations
                  .filter((cite) => cite?.quote || Number.isFinite(cite?.start))
                  .map((cite, index) => (
                    <button
                      key={`${c.messageId || c._id}-cite-${index}`}
                      type="button"
                      className="mono citation-btn"
                      style={{ cursor: Number.isFinite(cite.start) && onSeek ? "pointer" : "default" }}
                      onClick={() => Number.isFinite(cite.start) && onSeek?.(cite.start)}
                      aria-label={Number.isFinite(cite.start) ? `Jump to ${Math.floor(cite.start)} seconds` : "Citation"}
                    >
                      <div className="dim">
                        {Number.isFinite(cite.start)
                          ? `${Math.floor(cite.start)}s–${Math.floor(cite.end || cite.start)}s`
                          : "Evidence"}
                        {Number.isFinite(cite.start) && onSeek ? " · Jump" : ""}
                      </div>
                      {cite.quote && (
                        <div style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>
                          {cite.quote}
                        </div>
                      )}
                    </button>
                  ))}
              </div>
            ) : c.answer ===
              "I could not find this information in the meeting transcript." ? (
              <p className="dim" style={{ fontSize: 12, marginTop: 6 }}>
                No supporting transcript evidence found.
              </p>
            ) : null}
          </div>
        ))}
        {asking && (
          <div className="chat-turn">
            <p style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>Thinking...</p>
            <div className="dim" style={{ fontSize: 14, marginTop: 6, fontStyle: "italic" }}>Looking through the transcript.</div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <form
        onSubmit={handleAsk}
        style={{ display: "flex", gap: 8, alignItems: "flex-end" }}
      >
        <div className="field" style={{ flex: 1, marginBottom: 0 }}>
          <label
            htmlFor="chat-input"
            className="sr-only"
            style={{
              position: "absolute",
              width: 1,
              height: 1,
              padding: 0,
              margin: -1,
              overflow: "hidden",
              clip: "rect(0,0,0,0)",
              border: 0,
            }}
          >
            Ask a question about this video
          </label>
          <textarea
            ref={textareaRef}
            id="chat-input"
            placeholder="Ask a question..."
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleAsk(e);
              }
            }}
            style={{
              width: "100%",
              background: "var(--input-bg)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              color: "var(--text)",
              padding: "10px 12px",
              fontSize: 14,
              resize: "none",
              minHeight: 40,
              maxHeight: 150,
              fontFamily: "inherit",
            }}
          />
        </div>
        <button
          className="btn btn-primary"
          type="submit"
          disabled={asking}
          style={{ height: 40 }}
        >
          {asking ? "..." : "Ask"}
        </button>
      </form>
    </div>
  );
}
