import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(email, password);
      navigate("/");
    } catch (err) {
      setError(err.response?.data?.message || "Login failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="container auth-shell">
      <div className="auth-brand">
        <span className="brand-mark" aria-hidden="true">R</span>
        <span>Sign in to your workspace</span>
      </div>
      <h2 className="page-title" style={{ marginBottom: 8 }}>Welcome back</h2>
      <p className="page-subtitle" style={{ marginBottom: 24 }}>Pick up where you left off with your videos and chats.</p>
      <form className="card auth-card" onSubmit={handleSubmit}>
        {error && <div className="error-banner">{error}</div>}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <label htmlFor="password">Password</label>
            <Link to="/forgot-password" style={{ color: "var(--accent)", fontSize: 13, fontWeight: 500 }}>
              Forgot password?
            </Link>
          </div>
          <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: "100%", marginTop: 6 }}>
          {submitting ? "Logging in..." : "Log in"}
        </button>
      </form>
      <p className="dim" style={{ marginTop: 18, fontSize: 14 }}>
        No account yet? <Link to="/register" style={{ color: "var(--accent)", fontWeight: 500 }}>Create one</Link>
      </p>
    </div>
  );
}
