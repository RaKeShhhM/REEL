import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../lib/api";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      const { data } = await api.post("/auth/forgot-password", { email });
      setMessage(data.message || "If an account with that email exists, a password reset link has been sent.");
    } catch (err) {
      setError(err.response?.data?.message || "Could not request a password reset.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="container auth-shell">
      <div className="auth-brand">
        <span className="brand-mark" aria-hidden="true">R</span>
        <span>Account recovery</span>
      </div>
      <h2 className="page-title" style={{ marginBottom: 8 }}>Forgot password</h2>
      <p className="page-subtitle" style={{ marginBottom: 24 }}>Enter your email to receive a password reset link.</p>
      <form className="card auth-card" onSubmit={handleSubmit}>
        {error && <div className="error-banner">{error}</div>}
        {message && (
          <div style={{ padding: "10px 12px", borderRadius: 8, marginBottom: 14, background: "rgba(34, 197, 94, 0.12)", color: "#15803d", fontSize: 14 }}>
            {message}
          </div>
        )}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: "100%", marginTop: 6 }}>
          {submitting ? "Sending..." : "Send reset link"}
        </button>
      </form>
      <p className="dim" style={{ marginTop: 18, fontSize: 14 }}>
        Remembered your password? <Link to="/login" style={{ color: "var(--accent)", fontWeight: 500 }}>Log in</Link>
      </p>
    </div>
  );
}
