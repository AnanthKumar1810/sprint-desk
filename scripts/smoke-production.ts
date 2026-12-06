import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
const directory = await mkdtemp(join(tmpdir(), "meal-production-smoke-"));
const dbPort = await freePort(),
  appPort = await freePort();
const origin = `http://127.0.0.1:${appPort}`;
const db = new EmbeddedPostgres({
  databaseDir: join(directory, "db"),
  user: "meal",
  password: "disposable-smoke-only",
  port: dbPort,
  persistent: false,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  postgresFlags: ["-c", "unix_socket_directories="],
  onLog: () => {},
  onError: () => {},
});
const env: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL: `postgresql://meal:disposable-smoke-only@127.0.0.1:${dbPort}/meal_smoke`,
  DATABASE_SSL: "disable",
  APP_ORIGIN: origin,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  RUNNER_ENABLED: "false",
  OLLAMA_URL: "",
  OLLAMA_MODEL: "",
};
let app: ChildProcess | undefined;
let cookie = "";
let checks = 0;
function check(condition: unknown, label: string) {
  assert.ok(condition, label);
  checks++;
  console.log(`PASS ${label}`);
}
async function command(args: string[]) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`Command exited ${code}`)),
    );
  });
}
async function call(path: string, method = "GET", body?: unknown) {
  return fetch(`${origin}/api/${path}`, {
    method,
    headers: {
      Origin: origin,
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
}
try {
  await db.initialise();
  await db.start();
  await db.createDatabase("meal_smoke");
  await command(["--import", "tsx", "scripts/migrate.ts"]);
  await command(["--import", "tsx", "scripts/migrate.ts"]);
  await command(["--import", "tsx", "scripts/deployment-check.ts"]);
  const server = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(appPort),
    ],
    { env, stdio: ["ignore", "pipe", "pipe"] },
  );
  app = server;
  server.stdout?.on("data", () => {});
  server.stderr?.on("data", (data) => process.stderr.write(data));
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      ready = (await call("health")).ok;
      if (ready) break;
    } catch {}
    if (server.exitCode !== null) throw Error("Server exited");
    await new Promise((r) => setTimeout(r, 100));
  }
  check(ready, "production HTTP server and migrated database are ready");
  check(
    (await (await fetch(origin)).text()).includes("SprintDesk"),
    "production page is served",
  );
  const password = "production-smoke-password-123";
  const signup = await call("auth/register", "POST", {
    username: "smoke_alice",
    password,
  });
  check(signup.status === 201, "production registration works");
  const header = signup.headers.get("set-cookie")!;
  check(
    header.includes("HttpOnly") &&
      header.includes("Secure") &&
      header.includes("SameSite=Strict"),
    "production cookie flags are set",
  );
  cookie = header.split(";")[0];
  const workspaceResponse = await call("workspaces", "POST", {
    name: "Pilot team",
  });
  check(workspaceResponse.status === 201, "workspace creation works");
  const workspace = (await workspaceResponse.json()).workspace;
  const created = await call(`workspaces/${workspace.id}/issues`, "POST", {
    title: "Crash on login",
    description: "Reproducible report",
    priority: "P2",
    category: "bug",
    assigneeId: null,
  });
  check(created.status === 201, "issue creation works");
  let issue = (await created.json()).issue;
  const patch = {
    title: issue.title,
    description: issue.description,
    priority: issue.priority,
    category: issue.category,
    assigneeId: null,
    status: "in_progress",
    version: issue.version,
  };
  const moved = await call(`issues/${issue.id}`, "PUT", patch);
  check(moved.status === 200, "valid workflow transition works");
  issue = (await moved.json()).issue;
  check(
    (
      await call(`issues/${issue.id}`, "PUT", {
        ...patch,
        status: "done",
        version: issue.version,
      })
    ).status === 409,
    "invalid workflow skip is rejected",
  );
  const suggested = await call(`issues/${issue.id}/suggest`, "POST", {});
  check(suggested.status === 200, "triage suggestions work");
  const suggestion = (await suggested.json()).suggestion;
  check(
    suggestion.provider === "rules",
    "default provider is honestly labelled",
  );
  check(
    (await call(`suggestions/${suggestion.id}/apply`, "POST", {})).ok,
    "human approval applies a suggestion",
  );
  const audit = await (await call(`workspaces/${workspace.id}/audit`)).json();
  check(
    audit.events.some((e: any) => e.event === "suggestion.applied"),
    "audit history records the approval",
  );
  const summary = await (
    await call(`workspaces/${workspace.id}/summary`)
  ).json();
  check(
    summary.issues.some((i: any) => i.id === issue.id),
    "overview cites saved issues",
  );
  await call("auth/logout", "POST", {});
  check(
    (await call("workspaces")).status === 401,
    "logout revokes the session",
  );
  const login = await call("auth/login", "POST", {
    username: "smoke_alice",
    password,
  });
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  check(
    (await (await call("workspaces")).json()).workspaces.length === 1,
    "workspace persists across login",
  );
  const bob = await call("auth/register", "POST", {
    username: "smoke_bob",
    password,
  });
  cookie = bob.headers.get("set-cookie")!.split(";")[0];
  check(
    (await call(`workspaces/${workspace.id}/issues`)).status === 404,
    "another account cannot view the workspace",
  );
  await writeFile(
    "production-smoke-results.json",
    JSON.stringify(
      {
        date: new Date().toISOString(),
        scope:
          "Local compiled Next.js HTTP server and disposable PostgreSQL; no hosted deployment or Docker execution",
        passed: checks,
      },
      null,
      2,
    ),
  );
  console.log(`${checks} production HTTP checks passed.`);
} finally {
  if (app && app.exitCode === null) {
    const stopped = new Promise<void>((r) => app!.once("exit", () => r()));
    app.kill("SIGTERM");
    await stopped;
  }
  await db.stop();
  await rm(directory, { recursive: true, force: true });
}
