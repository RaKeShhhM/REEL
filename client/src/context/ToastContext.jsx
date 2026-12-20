import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const remove = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback((toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const next = { id, type: "info", duration: 3200, ...toast };
    setToasts((prev) => [...prev, next].slice(-4));
    if (next.duration > 0) setTimeout(() => remove(id), next.duration);
    return id;
  }, [remove]);

  const value = useMemo(() => ({
    push,
    success: (message, opts = {}) => push({ type: "success", message, ...opts }),
    error: (message, opts = {}) => push({ type: "error", message, duration: 4200, ...opts }),
    info: (message, opts = {}) => push({ type: "info", message, ...opts }),
  }), [push]);

  useEffect(() => {
    function onToast(e) {
      const detail = e.detail || {};
      if (detail.message) push(detail);
    }
    window.addEventListener("app:toast", onToast);
    return () => window.removeEventListener("app:toast", onToast);
  }, [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" aria-live="polite" aria-label="Notifications">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`} role={t.type === "error" ? "alert" : "status"}>
            <div className="toast-message">{t.message}</div>
            <button className="toast-close" onClick={() => remove(t.id)} aria-label="Dismiss notification">×</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
