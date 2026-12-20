import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function Register() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { register } = useAuth();
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await register(name, email, password);
      navigate("/");
    } catch (err) {
      setError(err.response?.data?.message || "Registration failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="container auth-shell">
      <div className="auth-brand">
        <span className="brand-mark" aria-hidden="true">R</span>
        <span>Create your workspace</span>
      </div>
      <h2 className="page-title" style={{ marginBottom: 8 }}>Create your account</h2>
      <p className="page-subtitle" style={{ marginBottom: 24 }}>Turn long recordings into searchable notes and answers.</p>
      <form className="card auth-card" onSubmit={handleSubmit}>
        {error && <div className="error-banner">{error}</div>}
        <div className="field">
          <label htmlFor="name">Name</label>
          <input id="name" type="text" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button className="btn btn-primary" type="submit" disabled={submitting} style={{ width: "100%", marginTop: 6 }}>
          {submitting ? "Creating..." : "Create account"}
        </button>
      </form>
      <p className="dim" style={{ marginTop: 18, fontSize: 14 }}>
        Already have an account? <Link to="/login" style={{ color: "var(--accent)", fontWeight: 500 }}>Log in</Link>
      </p>
    </div>
  );
}
