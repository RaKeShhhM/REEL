import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";

export default function NavBar() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const items = menuRef.current?.querySelectorAll('[role="menuitem"], .nav-user');
    items?.[1]?.focus?.();
    function onPointerDown(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
    }
    function onKeyDown(e) {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuRef.current?.querySelector(".nav-user")?.focus?.();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const focusables = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') || []);
        if (!focusables.length) return;
        e.preventDefault();
        const idx = focusables.indexOf(document.activeElement);
        const next = e.key === "ArrowDown" ? (idx + 1) % focusables.length : (idx - 1 + focusables.length) % focusables.length;
        focusables[next].focus();
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className="nav-shell">
      <div className="container nav-inner">
        <Link to="/" className="brand-link" aria-label="Reel home">
          <span className="brand-mark" aria-hidden="true">R</span>
          <span className="brand-word">reel</span>
          <span className="brand-dot">.</span>
        </Link>

        <div className="nav-actions">
          <button
            className="btn nav-theme-btn"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            <span className="nav-theme-dot" aria-hidden="true" />
            <span className="nav-theme-label">{theme === "dark" ? "Light mode" : "Dark mode"}</span>
          </button>
          {user && (
            <div className="nav-user-wrap" ref={menuRef}>
              <button
                type="button"
                className={`nav-user ${menuOpen ? "open" : ""}`}
                title={user.name}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
              >
                <span className="nav-user-avatar" aria-hidden="true">
                  {(user.name || "U").charAt(0).toUpperCase()}
                </span>
                <span className="nav-user-name">{user.name}</span>
                <svg className="nav-user-caret" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {menuOpen && (
                <div className="nav-menu" role="menu">
                  <div className="nav-menu-head">
                    <div className="nav-menu-name">{user.name}</div>
                    <div className="nav-menu-email">{user.email}</div>
                  </div>
                  <button
                    type="button"
                    className="nav-menu-item nav-menu-item-danger"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      logout();
                    }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Log out
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
