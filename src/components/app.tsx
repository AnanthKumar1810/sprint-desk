"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Access, Brand, Modal, api, type User } from "./common";
type Workspace = { id: string; name: string; role: string };
type Member = { id: string; username: string; role: string };
type Issue = {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  category: string;
  assigneeId: string | null;
  version: number;
};
type Event = {
  id: string;
  event: string;
  username: string;
  created_at: string;
  details: Record<string, unknown>;
};
type Suggestion = {
  id: string;
  payload: { category: string; priority: string; reason: string };
  provider: string;
  source_version: number;
};
type Summary = {
  note: string;
  counts: { open: number; done: number; urgent: number };
  issues: Issue[];
};
const labels: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "In review",
  done: "Done",
};
const nextStates: Record<string, string[]> = {
  todo: ["in_progress"],
  in_progress: ["todo", "review"],
  review: ["in_progress", "done"],
  done: ["todo"],
};
export default function App() {
  return (
    <Access name="SprintDesk" tagline="Good teams make progress visible.">
      {(user, logout) => <Board user={user} logout={logout} />}
    </Access>
  );
}
function Board({ user, logout }: { user: User; logout: () => Promise<void> }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]),
    [wid, setWid] = useState(""),
    [issues, setIssues] = useState<Issue[]>([]),
    [members, setMembers] = useState<Member[]>([]),
    [events, setEvents] = useState<Event[]>([]);
  const [tab, setTab] = useState("board"),
    [priority, setPriority] = useState(""),
    [assignee, setAssignee] = useState(""),
    [page, setPage] = useState(1),
    [total, setTotal] = useState(0),
    [counts, setCounts] = useState<{ status: string; count: number }[]>([]);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [notice, setNotice] = useState("");
  const [modal, setModal] = useState<
      "workspace" | "member" | "issue" | "suggestion" | null
    >(null),
    [editing, setEditing] = useState<Issue | null>(null),
    [suggestion, setSuggestion] = useState<Suggestion | null>(null),
    [warning, setWarning] = useState<string | null>(null),
    [summary, setSummary] = useState<Summary | null>(null);
  const generation = useRef(0),
    workspace = workspaces.find((w) => w.id === wid),
    canWrite = workspace?.role !== "viewer";
  const refreshWorkspaces = useCallback(async () => {
    const r = await api<{ workspaces: Workspace[] }>("workspaces");
    setWorkspaces(r.workspaces);
    setWid((current) => current || r.workspaces[0]?.id || "");
  }, []);
  useEffect(() => {
    void refreshWorkspaces().catch((e) => setError(e.message));
  }, [refreshWorkspaces]);
  const load = useCallback(async () => {
    if (!wid) return;
    const current = ++generation.current;
    setLoading(true);
    setError("");
    try {
      const [i, m, a] = await Promise.all([
        api<{
          issues: Issue[];
          total: number;
          counts: { status: string; count: number }[];
        }>(
          `workspaces/${wid}/issues?page=${page}${priority ? `&priority=${priority}` : ""}${assignee ? `&assignee=${assignee}` : ""}`,
        ),
        api<{ members: Member[] }>(`workspaces/${wid}/members`),
        api<{ events: Event[] }>(`workspaces/${wid}/audit`),
      ]);
      if (current !== generation.current) return;
      setIssues(i.issues);
      setTotal(i.total);
      setCounts(i.counts);
      setMembers(m.members);
      setEvents(a.events);
    } catch (e) {
      if (current === generation.current) setError((e as Error).message);
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [wid, page, priority, assignee]);
  useEffect(() => {
    setSummary(null);
    void load();
    return () => {
      generation.current++;
    };
  }, [load]);
  function openIssue(issue: Issue | null) {
    setEditing(issue);
    setModal("issue");
    setError("");
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    try {
      if (modal === "workspace") {
        const r = await api<{ workspace: Workspace }>("workspaces", "POST", {
          name: form.get("name"),
        });
        await refreshWorkspaces();
        setWid(r.workspace.id);
        setPage(1);
      }
      if (modal === "member")
        await api(`workspaces/${wid}/members`, "POST", {
          username: form.get("username"),
          role: form.get("role"),
        });
      if (modal === "issue") {
        const payload = {
          title: form.get("title"),
          description: form.get("description"),
          priority: form.get("priority"),
          category: form.get("category"),
          assigneeId: form.get("assigneeId") || null,
          ...(editing
            ? { version: editing.version, status: editing.status }
            : {}),
        };
        await api(
          editing ? `issues/${editing.id}` : `workspaces/${wid}/issues`,
          editing ? "PUT" : "POST",
          payload,
        );
      }
      setModal(null);
      setNotice("Saved. The audit trail has been updated.");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function move(issue: Issue, status: string) {
    setBusy(true);
    setError("");
    try {
      await api(`issues/${issue.id}`, "PUT", {
        title: issue.title,
        description: issue.description,
        priority: issue.priority,
        category: issue.category,
        assigneeId: issue.assigneeId,
        status,
        version: issue.version,
      });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function suggest(issue: Issue) {
    setEditing(issue);
    setSuggestion(null);
    setModal("suggestion");
    setBusy(true);
    setError("");
    try {
      const result = await api<{
        suggestion: Suggestion;
        warning: string | null;
      }>(`issues/${issue.id}/suggest`, "POST", {});
      setSuggestion(result.suggestion);
      setWarning(result.warning);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!suggestion) return;
    setBusy(true);
    setError("");
    try {
      await api(`suggestions/${suggestion.id}/apply`, "POST", {});
      setModal(null);
      setNotice("Suggestion accepted and recorded.");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function showSummary() {
    setTab("summary");
    try {
      setSummary(await api<Summary>(`workspaces/${wid}/summary`));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand name="SprintDesk" />
        <div className="nav-label">WORKSPACE</div>
        <label className="workspace-label">
          Current team
          <select
            value={wid}
            onChange={(e) => {
              setWid(e.target.value);
              setPage(1);
              setPriority("");
              setAssignee("");
              setIssues([]);
            }}
            aria-label="Current workspace"
          >
            <option value="" disabled>
              Select a workspace
            </option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <nav aria-label="Workspace navigation">
          {[
            ["board", "Issue board"],
            ["members", "Team members"],
            ["activity", "Activity log"],
            ["summary", "Weekly overview"],
          ].map(([key, label]) => (
            <button
              disabled={!wid}
              key={key}
              className={`nav-item ${tab === key ? "active" : ""}`}
              onClick={() =>
                key === "summary" ? void showSummary() : setTab(key)
              }
            >
              {label}
            </button>
          ))}
        </nav>
        <button
          className="button secondary small"
          onClick={() => setModal("workspace")}
        >
          New workspace
        </button>
        <div className="sidebar-note">
          <h3>Decisions you can trace.</h3>
          <p>Every change has a person, a reason, and a place in the log.</p>
        </div>
        <div className="account">
          <span className="avatar">{user.username[0].toUpperCase()}</span>
          <div>
            <strong>{user.username}</strong>
            <small>{workspace?.role ?? "Personal account"}</small>
          </div>
          <button
            className="icon-button"
            aria-label="Sign out"
            onClick={() => void logout().catch((e) => setError(e.message))}
          >
            ↪
          </button>
        </div>
      </aside>
      <main className="workspace">
        <header className="topbar">
          <span>
            {workspace?.name ?? "Your workspace"}{" "}
            <span className="muted">
              / {tab === "board" ? "Issue board" : tab}
            </span>
          </span>
          <span className="private-label">Team access controlled</span>
        </header>
        <div className="content">
          <div className="page-heading">
            <div>
              <span className="eyebrow">KEEP THE WORK MOVING</span>
              <h1>
                {tab === "board"
                  ? "A clear path to done."
                  : tab === "members"
                    ? "The people behind the work."
                    : tab === "activity"
                      ? "Every change, accounted for."
                      : "Your week, grounded in the work."}
              </h1>
              <p>Small team. Shared context. Fewer things falling through.</p>
            </div>
            {wid && tab === "board" && canWrite && (
              <button
                className="button primary"
                disabled={busy}
                onClick={() => openIssue(null)}
              >
                + New issue
              </button>
            )}
            {wid && tab === "members" && workspace?.role === "admin" && (
              <button
                className="button primary"
                onClick={() => setModal("member")}
              >
                Add member
              </button>
            )}
          </div>
          {error && !modal && (
            <div className="alert" role="alert">
              {error}
              <button className="text-button" onClick={() => void load()}>
                Refresh
              </button>
            </div>
          )}
          {notice && (
            <div className="toast" role="status">
              {notice}
              <button className="text-button" onClick={() => setNotice("")}>
                Dismiss
              </button>
            </div>
          )}
          {!wid ? (
            <section className="card empty-state">
              <h2>Start with your team’s workspace.</h2>
              <p>
                Create a space for the bugs, improvements, and decisions you’ll
                work through together.
              </p>
              <button
                className="button primary"
                onClick={() => setModal("workspace")}
              >
                Create workspace
              </button>
            </section>
          ) : (
            <>
              {tab === "board" && (
                <>
                  <div className="board-toolbar">
                    <label>
                      Priority
                      <select
                        value={priority}
                        onChange={(e) => {
                          setPriority(e.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="">All priorities</option>
                        {["P0", "P1", "P2", "P3"].map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Assignee
                      <select
                        value={assignee}
                        onChange={(e) => {
                          setAssignee(e.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="">Everyone</option>
                        {members.map((m) => (
                          <option value={m.id} key={m.id}>
                            {m.username}
                          </option>
                        ))}
                      </select>
                    </label>
                    <span className="muted">
                      {loading ? "Refreshing…" : `${total} matching issues`}
                    </span>
                  </div>
                  <section
                    className="kanban"
                    aria-label="Issue board"
                    aria-busy={loading}
                  >
                    {Object.entries(labels).map(([state, label]) => (
                      <div className="kanban-column" key={state}>
                        <h2>
                          <span className={`state-dot ${state}`} />
                          {label}
                          <span className="column-count">
                            {counts.find((c) => c.status === state)?.count ?? 0}
                          </span>
                        </h2>
                        <div className="issue-stack">
                          {issues
                            .filter((i) => i.status === state)
                            .map((issue) => (
                              <article className="issue-card" key={issue.id}>
                                <div className="issue-meta">
                                  <span
                                    className={`priority ${issue.priority}`}
                                  >
                                    {issue.priority}
                                  </span>
                                  <span>{issue.category}</span>
                                  <span className="revision">
                                    v{issue.version}
                                  </span>
                                </div>
                                <h3>{issue.title}</h3>
                                {issue.description && (
                                  <p>{issue.description}</p>
                                )}
                                <div className="assignee">
                                  {members.find(
                                    (m) => m.id === issue.assigneeId,
                                  )?.username ?? "Unassigned"}
                                </div>
                                {canWrite && (
                                  <>
                                    <div className="issue-tools">
                                      <button
                                        className="text-button"
                                        disabled={busy}
                                        onClick={() => openIssue(issue)}
                                      >
                                        Edit
                                      </button>
                                      <button
                                        className="text-button"
                                        disabled={busy}
                                        onClick={() => void suggest(issue)}
                                      >
                                        Triage suggestion
                                      </button>
                                    </div>
                                    <label
                                      className="sr-only"
                                      htmlFor={`move-${issue.id}`}
                                    >
                                      Move {issue.title}
                                    </label>
                                    <select
                                      id={`move-${issue.id}`}
                                      value=""
                                      disabled={busy}
                                      onChange={(e) => {
                                        if (e.target.value)
                                          void move(issue, e.target.value);
                                      }}
                                    >
                                      <option value="">Move to…</option>
                                      {nextStates[state].map((next) => (
                                        <option key={next} value={next}>
                                          {labels[next]}
                                        </option>
                                      ))}
                                    </select>
                                  </>
                                )}
                              </article>
                            ))}
                          {!issues.some((i) => i.status === state) && (
                            <div className="column-empty">
                              No matching issues on this page.
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </section>
                  {total > 50 && (
                    <div className="pagination">
                      <button
                        className="button secondary"
                        disabled={page === 1 || loading}
                        onClick={() => setPage((p) => p - 1)}
                      >
                        Previous
                      </button>
                      <span>
                        Page {page} of {Math.ceil(total / 50)}
                      </span>
                      <button
                        className="button secondary"
                        disabled={page * 50 >= total || loading}
                        onClick={() => setPage((p) => p + 1)}
                      >
                        Next
                      </button>
                    </div>
                  )}
                </>
              )}
              {tab === "members" && (
                <section className="card table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Username</th>
                        <th>Role</th>
                        <th>Can do</th>
                      </tr>
                    </thead>
                    <tbody>
                      {members.map((m) => (
                        <tr key={m.id}>
                          <td>{m.username}</td>
                          <td className="capitalize">{m.role}</td>
                          <td>
                            {m.role === "admin"
                              ? "Manage team and issues"
                              : m.role === "member"
                                ? "Create and update issues"
                                : "Read issues and audit history"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="panel-note">
                    Members create their own accounts first. The owner adds them
                    by username.
                  </p>
                </section>
              )}
              {tab === "activity" && (
                <section className="card activity-list">
                  {events.map((e) => (
                    <article key={e.id}>
                      <span className="avatar">
                        {e.username[0].toUpperCase()}
                      </span>
                      <div>
                        <strong>{e.username}</strong>{" "}
                        <span>{e.event.replaceAll(".", " ")}</span>
                        <small>
                          {new Date(e.created_at).toLocaleString()} ·{" "}
                          {JSON.stringify(e.details)}
                        </small>
                      </div>
                    </article>
                  ))}
                </section>
              )}
              {tab === "summary" && (
                <section className="card summary-panel">
                  <span className="eyebrow">CALCULATED FROM SAVED ISSUES</span>
                  <h2>Current backlog & recent changes</h2>
                  <p>{summary?.note ?? "Loading overview…"}</p>
                  {summary && (
                    <>
                      <div className="summary-numbers">
                        <div>
                          <strong>{summary.counts.open}</strong>
                          <span>Open in this selection</span>
                        </div>
                        <div>
                          <strong>{summary.counts.urgent}</strong>
                          <span>P0 / P1 open</span>
                        </div>
                        <div>
                          <strong>{summary.counts.done}</strong>
                          <span>Recently updated done</span>
                        </div>
                      </div>
                      {summary.issues.map((i) => (
                        <div className="summary-issue" key={i.id}>
                          <span className={`priority ${i.priority}`}>
                            {i.priority}
                          </span>
                          <strong>{i.title}</strong>
                          <span>{labels[i.status]}</span>
                        </div>
                      ))}
                    </>
                  )}
                </section>
              )}
            </>
          )}
          <footer className="page-footer">
            <span>Make progress visible.</span>
            <span>SprintDesk · Early access</span>
          </footer>
        </div>
      </main>
      {modal && (
        <Modal
          title={
            modal === "workspace"
              ? "Create a workspace"
              : modal === "member"
                ? "Add a teammate"
                : modal === "suggestion"
                  ? "Review the suggestion"
                  : editing
                    ? "Edit issue"
                    : "Create an issue"
          }
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          {modal === "suggestion" ? (
            <>
              <p className="form-intro">{editing?.title}</p>
              {busy && !suggestion && <p role="status">Reading the report…</p>}
              {suggestion && (
                <>
                  <span className="provider-label">
                    {suggestion.provider === "ollama"
                      ? "AI suggestion"
                      : "Keyword rules"}{" "}
                    · issue version {suggestion.source_version}
                  </span>
                  <div className="suggestion-result">
                    <span className={`priority ${suggestion.payload.priority}`}>
                      {suggestion.payload.priority}
                    </span>
                    <strong>{suggestion.payload.category}</strong>
                    <p>{suggestion.payload.reason}</p>
                  </div>
                  {warning && <p className="form-hint">{warning}</p>}
                  <p className="form-hint">
                    Review the impact yourself. Accepting changes only category
                    and priority, and records your decision.
                  </p>
                  <button
                    className="button primary full"
                    disabled={busy}
                    onClick={() => void apply()}
                  >
                    Accept suggestion
                  </button>
                </>
              )}
              {error && (
                <p className="alert" role="alert">
                  {error}
                </p>
              )}
            </>
          ) : (
            <form onSubmit={save}>
              <fieldset disabled={busy}>
                {modal === "workspace" && (
                  <label>
                    Team or project name
                    <input
                      name="name"
                      autoFocus
                      maxLength={80}
                      required
                      placeholder="Campus platform team"
                    />
                  </label>
                )}
                {modal === "member" && (
                  <>
                    <label>
                      Existing username
                      <input
                        name="username"
                        required
                        minLength={3}
                        maxLength={32}
                      />
                    </label>
                    <label>
                      Role
                      <select name="role">
                        <option value="member">
                          Member — create and update issues
                        </option>
                        <option value="viewer">Viewer — read only</option>
                      </select>
                    </label>
                    <p className="form-hint">
                      Adding an existing member updates their role. The owner
                      always remains an admin.
                    </p>
                  </>
                )}
                {modal === "issue" && (
                  <>
                    <label>
                      Title
                      <input
                        name="title"
                        autoFocus
                        required
                        maxLength={120}
                        defaultValue={editing?.title}
                        placeholder="What needs to change?"
                      />
                    </label>
                    <label>
                      Description
                      <textarea
                        name="description"
                        rows={5}
                        maxLength={4000}
                        defaultValue={editing?.description}
                        placeholder="Observed behavior, expected behavior, reproduction steps…"
                      />
                    </label>
                    <div className="form-row">
                      <label>
                        Priority
                        <select
                          name="priority"
                          defaultValue={editing?.priority ?? "P2"}
                        >
                          {["P0", "P1", "P2", "P3"].map((p) => (
                            <option key={p}>{p}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Category
                        <select
                          name="category"
                          defaultValue={editing?.category ?? "improvement"}
                        >
                          {[
                            "bug",
                            "feature",
                            "documentation",
                            "improvement",
                          ].map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label>
                      Assignee
                      <select
                        name="assigneeId"
                        defaultValue={editing?.assigneeId ?? ""}
                      >
                        <option value="">Unassigned</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.username}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {error && (
                  <p className="alert" role="alert">
                    {error}
                  </p>
                )}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button className="button primary">
                    {busy ? "Saving…" : "Save"}
                  </button>
                </div>
              </fieldset>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
