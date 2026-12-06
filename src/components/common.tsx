"use client";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
export type User = { id: string; username: string };
export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  payload?: unknown,
): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers:
      payload === undefined ? {} : { "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new RequestError(
      "The service did not respond correctly. Try again.",
      response.status,
    );
  }
  if (!response.ok)
    throw new RequestError(data.error ?? "Request failed", response.status);
  return data;
}
export function Brand({ name }: { name: string }) {
  return (
    <div className="brand">
      <span className="product-mark">{name[0]}</span>
      <span>{name}</span>
    </div>
  );
}
export function Access({
  name,
  tagline,
  children,
}: {
  name: string;
  tagline: string;
  children: (user: User, logout: () => Promise<void>) => ReactNode;
}) {
  const [user, setUser] = useState<User | null>(null),
    [initial, setInitial] = useState(true),
    [mode, setMode] = useState("register"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<{ user: User | null }>("auth/session")
      .then((r) => {
        if (active) setUser(r.user);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setInitial(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const logout = async () => {
    await api("auth/logout", "POST", {});
    setUser(null);
  };
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    try {
      const result = await api<{ user: User }>(`auth/${mode}`, "POST", {
        username: form.get("username"),
        password: form.get("password"),
      });
      setUser(result.user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (initial)
    return (
      <main className="fatal" role="status">
        <Brand name={name} />
        <p>Opening your workspace…</p>
      </main>
    );
  if (user) return <>{children(user, logout)}</>;
  return (
    <main className="auth-shell">
      <section className="auth-story">
        <Brand name={name} />
        <div className="auth-copy">
          <span className="eyebrow light">SMALL STEPS. VISIBLE PROGRESS.</span>
          <h1>{tagline}</h1>
          <p>
            A focused space to do the work, keep the evidence, and move forward.
          </p>
        </div>
        <p className="auth-footer">Built for students who build.</p>
      </section>
      <section className="auth-form-panel">
        <div className="auth-form">
          <span className="eyebrow">YOUR PERSONAL ACCOUNT</span>
          <h2>
            {mode === "register" ? "Make room for progress." : "Welcome back."}
          </h2>
          <div className="auth-switch">
            <button
              className={mode === "register" ? "selected" : ""}
              onClick={() => setMode("register")}
            >
              Create account
            </button>
            <button
              className={mode === "login" ? "selected" : ""}
              onClick={() => setMode("login")}
            >
              Sign in
            </button>
          </div>
          <form onSubmit={login}>
            <label>
              Username
              <input
                name="username"
                autoComplete="username"
                pattern="[A-Za-z0-9_]{3,32}"
                minLength={3}
                maxLength={32}
                required
                disabled={busy}
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete={
                  mode === "register" ? "new-password" : "current-password"
                }
                minLength={12}
                maxLength={128}
                required
                disabled={busy}
              />
            </label>
            {error && (
              <p className="alert" role="alert">
                {error}
              </p>
            )}
            <button className="button primary full" disabled={busy}>
              {busy
                ? "One moment…"
                : mode === "register"
                  ? "Create account"
                  : "Sign in"}
            </button>
          </form>
          <p className="auth-note">
            Early-access release. No email is collected.
            <br />
            Save your password; password reset is not available yet.
          </p>
        </div>
      </section>
    </main>
  );
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-labelledby="modal-title"
    >
      <div className="modal-head">
        <h2 id="modal-title">{title}</h2>
        <button
          className="icon-button"
          onClick={onClose}
          aria-label="Close dialog"
        >
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
