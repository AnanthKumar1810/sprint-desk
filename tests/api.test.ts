import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as netServer } from "node:net";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import { database, query } from "../src/lib/db";
import { handleApi } from "../src/lib/api";
Object.assign(process.env, {
  NODE_ENV: "test",
  APP_ORIGIN: "http://localhost:3000",
  DATABASE_SSL: "disable",
});
delete process.env.OLLAMA_URL;
let db: EmbeddedPostgres,
  dir: string,
  owner = "",
  member = "",
  viewer = "",
  outsider = "",
  wid = "",
  memberId = "";
const password = "test-password-at-least-twelve";
async function call(
  path: string,
  method = "GET",
  payload?: unknown,
  cookie = owner,
  origin = "http://localhost:3000",
) {
  return handleApi(
    new Request(`http://localhost:3000/api/${path}`, {
      method,
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }),
    path.split("?")[0].split("/"),
  );
}
async function register(username: string) {
  const r = await call("auth/register", "POST", { username, password }, "");
  assert.equal(r.status, 201, await r.clone().text());
  return {
    cookie: r.headers.get("set-cookie")!.split(";")[0],
    user: (await r.json()).user,
  };
}
async function create(title = "Improve empty-state guidance") {
  const r = await call(`workspaces/${wid}/issues`, "POST", {
    title,
    description: "Describe the exact expected behavior",
    priority: "P2",
    category: "improvement",
    assigneeId: memberId,
  });
  assert.equal(r.status, 201, await r.clone().text());
  return (await r.json()).issue;
}
function edit(issue: Record<string, any>, extra: Record<string, unknown> = {}) {
  return {
    title: issue.title,
    description: issue.description,
    priority: issue.priority,
    category: issue.category,
    assigneeId: issue.assigneeId,
    status: issue.status,
    version: issue.version,
    ...extra,
  };
}
before(
  async () => {
    const port = await new Promise<number>((r) => {
      const s = netServer();
      s.listen(0, "127.0.0.1", () => {
        const p = (s.address() as { port: number }).port;
        s.close(() => r(p));
      });
    });
    dir = await mkdtemp(join(tmpdir(), "sprint-test-"));
    db = new EmbeddedPostgres({
      databaseDir: join(dir, "db"),
      user: "meal",
      password: "test",
      port,
      persistent: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
      postgresFlags: ["-c", "unix_socket_directories="],
      onLog: () => {},
      onError: () => {},
    });
    await db.initialise();
    await db.start();
    await db.createDatabase("sprint_test");
    process.env.DATABASE_URL = `postgresql://meal:test@127.0.0.1:${port}/sprint_test`;
    await query(await readFile("db/001_initial.sql", "utf8"));
    const a = await register("owner"),
      b = await register("teammate"),
      c = await register("viewer"),
      d = await register("outsider");
    owner = a.cookie;
    member = b.cookie;
    memberId = b.user.id;
    viewer = c.cookie;
    outsider = d.cookie;
    const w = await call("workspaces", "POST", { name: "Student platform" });
    assert.equal(w.status, 201);
    wid = (await w.json()).workspace.id;
    assert.equal(
      (
        await call(`workspaces/${wid}/members`, "POST", {
          username: "teammate",
          role: "member",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await call(`workspaces/${wid}/members`, "POST", {
          username: "viewer",
          role: "viewer",
        })
      ).status,
      200,
    );
  },
  { timeout: 60000 },
);
after(async () => {
  await database().end();
  await db.stop();
  await rm(dir, { recursive: true, force: true });
});
test("unauthenticated and cross-origin actions fail", async () => {
  assert.equal((await call("workspaces", "GET", undefined, "")).status, 401);
  assert.equal(
    (
      await call(
        "workspaces",
        "POST",
        { name: "Bad" },
        owner,
        "https://evil.example",
      )
    ).status,
    403,
  );
});
test("workspace lists are scoped to membership", async () => {
  assert.equal(
    (await (await call("workspaces", "GET", undefined, outsider)).json())
      .workspaces.length,
    0,
  );
  assert.equal(
    (await call(`workspaces/${wid}/issues`, "GET", undefined, outsider)).status,
    404,
  );
});
test("only the owner administers membership", async () => {
  assert.equal(
    (
      await call(
        `workspaces/${wid}/members`,
        "POST",
        { username: "outsider", role: "member" },
        member,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call(`workspaces/${wid}/members`, "POST", {
        username: "owner",
        role: "viewer",
      })
    ).status,
    409,
  );
});
test("viewer can read but cannot create issues", async () => {
  assert.equal(
    (await call(`workspaces/${wid}/issues`, "GET", undefined, viewer)).status,
    200,
  );
  assert.equal(
    (
      await call(
        `workspaces/${wid}/issues`,
        "POST",
        { title: "Unauthorized" },
        viewer,
      )
    ).status,
    403,
  );
});
test("nonmember assignee violates database relationship", async () => {
  assert.equal(
    (
      await call(`workspaces/${wid}/issues`, "POST", {
        title: "Bad assignee",
        assigneeId: randomUUID(),
      })
    ).status,
    400,
  );
});
test("invalid inputs are rejected", async () => {
  assert.equal(
    (
      await call(`workspaces/${wid}/issues`, "POST", {
        title: "",
        priority: "URGENT",
      })
    ).status,
    400,
  );
});
test("workflow cannot skip directly to done", async () => {
  const issue = await create();
  assert.equal(
    (await call(`issues/${issue.id}`, "PUT", edit(issue, { status: "done" })))
      .status,
    409,
  );
});
test("full workflow and reopening work", async () => {
  let issue = await create();
  for (const status of ["in_progress", "review", "done", "todo"]) {
    const r = await call(`issues/${issue.id}`, "PUT", edit(issue, { status }));
    assert.equal(r.status, 200, await r.clone().text());
    issue = (await r.json()).issue;
    assert.equal(issue.status, status);
  }
  assert.equal(issue.version, 5);
});
test("concurrent edits cannot overwrite each other", async () => {
  const issue = await create();
  const results = await Promise.all([
    call(`issues/${issue.id}`, "PUT", edit(issue, { title: "One" })),
    call(`issues/${issue.id}`, "PUT", edit(issue, { title: "Two" })),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});
test("cross-workspace issue IDs are hidden", async () => {
  const issue = await create();
  assert.equal(
    (await call(`issues/${issue.id}`, "PUT", edit(issue), outsider)).status,
    404,
  );
  assert.equal(
    (await call(`issues/${issue.id}/suggest`, "POST", {}, outsider)).status,
    404,
  );
});
test("viewer cannot update or request triage", async () => {
  const issue = await create();
  assert.equal(
    (await call(`issues/${issue.id}`, "PUT", edit(issue), viewer)).status,
    403,
  );
  assert.equal(
    (await call(`issues/${issue.id}/suggest`, "POST", {}, viewer)).status,
    403,
  );
});
test("default triage is honestly labelled rules and does not auto-apply", async () => {
  const issue = await create("Production down: crash on sign in");
  const r = await call(`issues/${issue.id}/suggest`, "POST", {});
  assert.equal(r.status, 200);
  const { suggestion } = await r.json();
  assert.equal(suggestion.provider, "rules");
  assert.equal(suggestion.payload.priority, "P0");
  const [persisted] = await query("SELECT priority FROM issues WHERE id=$1", [
    issue.id,
  ]);
  assert.equal(persisted.priority, "P2");
});
test("stale suggestion is rejected", async () => {
  const issue = await create("Crash on upload");
  const { suggestion } = await (
    await call(`issues/${issue.id}/suggest`, "POST", {})
  ).json();
  await call(
    `issues/${issue.id}`,
    "PUT",
    edit(issue, { title: "Updated scope" }),
  );
  assert.equal(
    (await call(`suggestions/${suggestion.id}/apply`, "POST", {})).status,
    409,
  );
});
test("applying a suggestion is atomic and audited", async () => {
  const issue = await create("Crash on upload");
  const { suggestion } = await (
    await call(`issues/${issue.id}/suggest`, "POST", {})
  ).json();
  const responses = await Promise.all([
    call(`suggestions/${suggestion.id}/apply`, "POST", {}),
    call(`suggestions/${suggestion.id}/apply`, "POST", {}),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const events = await query(
    "SELECT event FROM audit_events WHERE issue_id=$1 AND event='suggestion.applied'",
    [issue.id],
  );
  assert.equal(events.length, 1);
});
test("filters and weekly overview reflect persisted issues", async () => {
  const issue = await create("Crash in tests");
  const data = await (
    await call(`workspaces/${wid}/issues?priority=P2&assignee=${memberId}`)
  ).json();
  assert.ok(data.issues.some((i: any) => i.id === issue.id));
  const summary = await (await call(`workspaces/${wid}/summary`)).json();
  assert.equal(summary.kind, "database_summary");
  assert.ok(summary.issues.some((i: any) => i.id === issue.id));
});
test("provider response is validated; outages use labelled fallback", async () => {
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        message: {
          content:
            '{"category":"bug","priority":"P1","reason":"Reported crash"}',
        },
      }),
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  process.env.OLLAMA_URL = `http://127.0.0.1:${port}`;
  process.env.OLLAMA_MODEL = "test-model";
  try {
    const issue = await create();
    const good = await (
      await call(`issues/${issue.id}/suggest`, "POST", {})
    ).json();
    assert.equal(good.suggestion.provider, "ollama");
    await new Promise<void>((r) => server.close(() => r()));
    const fallback = await (
      await call(`issues/${issue.id}/suggest`, "POST", {})
    ).json();
    assert.equal(fallback.suggestion.provider, "rules");
    assert.ok(fallback.warning);
    assert.equal((await call(`workspaces/${wid}/issues`, "GET")).status, 200);
  } finally {
    server.close();
    delete process.env.OLLAMA_URL;
    delete process.env.OLLAMA_MODEL;
  }
});
test("logout revokes the session", async () => {
  const temp = await register("logout_user");
  await call("auth/logout", "POST", {}, temp.cookie);
  assert.equal(
    (await call("workspaces", "GET", undefined, temp.cookie)).status,
    401,
  );
});
