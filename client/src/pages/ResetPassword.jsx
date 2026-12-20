import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api from "../lib/api";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get("token") || "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const { data } = await api.post("/auth/reset-password", { token: token.trim(), password });
      setMessage(data.message || "Password has been reset. Please log in with your new password.");
      setPassword("");
      setConfirm("");
    } catch (err) {
      setError(err.response?.data?.message || "Could not reset password.");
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
      <h2 className="page-title" style={{ marginBottom: 8 }}>Reset password</h2>
      <p className="page-subtitle" style={{ marginBottom: 24 }}>Choose a new password for your account.</p>
      <form className="card auth-card" onSubmit={handleSubmit}>
        {error && <div className="error-banner">{error}</div>}
        {message && (
          <div style={{ padding: "10px 12px", borderRadius: 8, marginBottom: 14, background: "rgba(34, 197, 94, 0.12)", color: "#15803d", fontSize: 14 }}>
            {message}
          </div>
        )}
        {!params.get("token") && (
          <div className="field">
            <label htmlFor="token">Reset token</label>
            <input id="token" type="text" required value={token} onChange={(e) => setToken(e.target.value)} />
          </div>
        )}
        <div className="field">
          <label htmlFor="password">New password</label>
          <input id="password" type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="confirm">Confirm new password</label>
          <input id="confirm" type="password" required minLength={6} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: "100%", marginTop: 6 }}>
          {submitting ? "Resetting..." : "Reset password"}
        </button>
      </form>
      <p className="dim" style={{ marginTop: 18, fontSize: 14 }}>
        <Link to="/login" style={{ color: "var(--accent)", fontWeight: 500 }}>Back to log in</Link>
      </p>
    </div>
  );
}
