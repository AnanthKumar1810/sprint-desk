import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PoolClient } from "pg";
import { query, transaction } from "./db";
import { currentUser } from "./auth";
import { account } from "./account";
import { ApiError, body, endpoint, json } from "./http";
import { triage, suggestionSchema } from "./inference";
const id = z.uuid();
const states = z.enum(["todo", "in_progress", "review", "done"]);
const issueFields = {
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(4000).default(""),
  priority: z.enum(["P0", "P1", "P2", "P3"]).default("P2"),
  category: z
    .enum(["bug", "feature", "documentation", "improvement"])
    .default("improvement"),
  assigneeId: id.nullable().default(null),
};
export const transitions: Record<string, string[]> = {
  todo: ["in_progress"],
  in_progress: ["todo", "review"],
  review: ["in_progress", "done"],
  done: ["todo"],
};
async function member(
  workspaceId: string,
  userId: string,
  write = false,
  admin = false,
  client?: PoolClient,
) {
  const sql =
    "SELECT role FROM members WHERE workspace_id=$1 AND user_id=$2" +
    (client ? " FOR SHARE" : "");
  const rows = client
    ? (await client.query(sql, [workspaceId, userId])).rows
    : await query(sql, [workspaceId, userId]);
  const [row] = rows;
  if (!row) throw new ApiError(404, "Workspace not found");
  if ((write && row.role === "viewer") || (admin && row.role !== "admin"))
    throw new ApiError(403, "Your role cannot perform this action");
  return row.role as string;
}
async function audit(
  client: PoolClient,
  workspaceId: string,
  actor: string,
  event: string,
  issueId: string | null,
  details: unknown = {},
) {
  await client.query(
    "INSERT INTO audit_events(workspace_id,actor_id,event,issue_id,details) VALUES($1,$2,$3,$4,$5)",
    [workspaceId, actor, event, issueId, JSON.stringify(details)],
  );
}
function issueRow(row: Record<string, unknown>) {
  return { ...row, assigneeId: row.assignee_id, workspaceId: row.workspace_id };
}
export const handleApi = endpoint(async (request, path) => {
  const method = request.method,
    route = path.join("/"),
    url = new URL(request.url);
  if (route === "health" && method === "GET") {
    try {
      await query("SELECT 1 FROM issues LIMIT 0");
      return json({ status: "ok" });
    } catch {
      throw new ApiError(503, "Database is not ready");
    }
  }
  const auth = await account(request, path);
  if (auth) return auth;
  const user = await currentUser(request);
  if (!user) throw new ApiError(401, "Please sign in");
  if (route === "workspaces" && method === "GET")
    return json({
      workspaces: await query(
        "SELECT w.id,w.name,m.role FROM workspaces w JOIN members m ON w.id=m.workspace_id WHERE m.user_id=$1 ORDER BY w.created_at,w.id",
        [user.id],
      ),
    });
  if (route === "workspaces" && method === "POST") {
    const input = z
      .strictObject({ name: z.string().trim().min(1).max(80) })
      .parse(await body(request));
    const workspace = await transaction(async (c) => {
      const { rows } = await c.query(
        "INSERT INTO workspaces(id,name,created_by) VALUES($1,$2,$3) RETURNING id,name",
        [randomUUID(), input.name, user.id],
      );
      await c.query(
        "INSERT INTO members(workspace_id,user_id,role) VALUES($1,$2,'admin')",
        [rows[0].id, user.id],
      );
      await audit(c, rows[0].id, user.id, "workspace.created", null);
      return { ...rows[0], role: "admin" };
    });
    return json({ workspace }, 201);
  }
  if (path[0] === "workspaces" && path.length >= 2) {
    const wid = id.parse(path[1]);
    if (path.length === 3 && path[2] === "members") {
      if (method === "GET") {
        await member(wid, user.id);
        return json({
          members: await query(
            "SELECT u.id,u.username,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.username",
            [wid],
          ),
        });
      }
      if (method === "POST") {
        await member(wid, user.id, true, true);
        const input = z
          .strictObject({
            username: z.string().trim().toLowerCase().min(3).max(32),
            role: z.enum(["member", "viewer"]),
          })
          .parse(await body(request));
        const [target] = await query("SELECT id FROM users WHERE username=$1", [
          input.username,
        ]);
        if (!target)
          throw new ApiError(404, "Ask this person to create an account first");
        const [workspace] = await query(
          "SELECT created_by FROM workspaces WHERE id=$1",
          [wid],
        );
        if (workspace.created_by === target.id)
          throw new ApiError(409, "The workspace owner remains an admin");
        await transaction(async (c) => {
          await member(wid, user.id, true, true, c);
          await c.query(
            "INSERT INTO members(workspace_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=excluded.role",
            [wid, target.id, input.role],
          );
          await audit(c, wid, user.id, "membership.updated", null, {
            username: input.username,
            role: input.role,
          });
        });
        return json({ ok: true });
      }
    }
    if (path.length === 3 && path[2] === "issues") {
      if (method === "GET") {
        const role = await member(wid, user.id);
        const status = url.searchParams.get("status"),
          priority = url.searchParams.get("priority"),
          assignee = url.searchParams.get("assignee");
        if (status) states.parse(status);
        if (priority) z.enum(["P0", "P1", "P2", "P3"]).parse(priority);
        if (assignee) id.parse(assignee);
        const page = z.coerce
          .number()
          .int()
          .min(1)
          .max(10000)
          .parse(url.searchParams.get("page") ?? 1);
        const values = [wid, status, priority, assignee];
        const result = await transaction(async (c) => {
          const filter =
            "workspace_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR priority=$3) AND ($4::uuid IS NULL OR assignee_id=$4)";
          const rows = await c.query(
            `SELECT * FROM issues WHERE ${filter} ORDER BY priority,updated_at DESC,id LIMIT 50 OFFSET $5`,
            [...values, (page - 1) * 50],
          );
          const count = await c.query(
            `SELECT count(*)::integer AS n FROM issues WHERE ${filter}`,
            values,
          );
          const counts = await c.query(
            "SELECT status,count(*)::integer AS count FROM issues WHERE workspace_id=$1 GROUP BY status",
            [wid],
          );
          return {
            issues: rows.rows.map(issueRow),
            total: count.rows[0].n,
            counts: counts.rows,
            role,
            page,
          };
        }, true);
        return json(result);
      }
      if (method === "POST") {
        await member(wid, user.id, true);
        const input = z.strictObject(issueFields).parse(await body(request));
        const issue = await transaction(async (c) => {
          await member(wid, user.id, true, false, c);
          const { rows } = await c.query(
            "INSERT INTO issues(id,workspace_id,title,description,priority,category,assignee_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
            [
              randomUUID(),
              wid,
              input.title,
              input.description,
              input.priority,
              input.category,
              input.assigneeId,
              user.id,
            ],
          );
          await audit(c, wid, user.id, "issue.created", rows[0].id, {
            title: input.title,
          });
          return rows[0];
        });
        return json({ issue: issueRow(issue) }, 201);
      }
    }
    if (path.length === 3 && path[2] === "audit" && method === "GET") {
      await member(wid, user.id);
      return json({
        events: await query(
          "SELECT a.id,a.issue_id,a.event,a.details,a.created_at,u.username FROM audit_events a JOIN users u ON u.id=a.actor_id WHERE a.workspace_id=$1 ORDER BY a.id DESC LIMIT 100",
          [wid],
        ),
      });
    }
    if (path.length === 3 && path[2] === "summary" && method === "GET") {
      await member(wid, user.id);
      const rows = await query(
        "SELECT id,title,status,priority FROM issues WHERE workspace_id=$1 AND (updated_at>=now()-interval '7 days' OR status<>'done') ORDER BY priority,updated_at DESC,id LIMIT 200",
        [wid],
      );
      return json({
        generatedAt: new Date().toISOString(),
        kind: "database_summary",
        note: "Current open backlog plus issues changed in the past seven days; up to 200 issues.",
        counts: {
          open: rows.filter((r) => r.status !== "done").length,
          done: rows.filter((r) => r.status === "done").length,
          urgent: rows.filter(
            (r) => ["P0", "P1"].includes(r.priority) && r.status !== "done",
          ).length,
        },
        issues: rows,
      });
    }
  }
  if (path[0] === "issues" && path.length >= 2) {
    const issueId = id.parse(path[1]);
    const [issue] = await query(
      "SELECT * FROM issues WHERE id=$1 AND workspace_id IN (SELECT workspace_id FROM members WHERE user_id=$2)",
      [issueId, user.id],
    );
    if (!issue) throw new ApiError(404, "Issue not found");
    if (path.length === 2 && method === "PUT") {
      await member(issue.workspace_id, user.id, true);
      const input = z
        .strictObject({
          ...issueFields,
          status: states,
          version: z.number().int().positive(),
        })
        .parse(await body(request));
      const updated = await transaction(async (c) => {
        await member(issue.workspace_id, user.id, true, false, c);
        const current = (
          await c.query("SELECT * FROM issues WHERE id=$1 FOR UPDATE", [
            issueId,
          ])
        ).rows[0];
        if (current.version !== input.version)
          throw new ApiError(409, "This issue changed. Refresh before saving.");
        if (
          current.status !== input.status &&
          !transitions[current.status].includes(input.status)
        )
          throw new ApiError(409, "That workflow transition is not allowed");
        const { rows } = await c.query(
          "UPDATE issues SET title=$1,description=$2,status=$3,priority=$4,category=$5,assignee_id=$6,version=version+1,updated_at=now() WHERE id=$7 RETURNING *",
          [
            input.title,
            input.description,
            input.status,
            input.priority,
            input.category,
            input.assigneeId,
            issueId,
          ],
        );
        await audit(
          c,
          current.workspace_id,
          user.id,
          "issue.updated",
          issueId,
          { from: current.status, to: input.status, version: rows[0].version },
        );
        return rows[0];
      });
      return json({ issue: issueRow(updated) });
    }
    if (path.length === 3 && path[2] === "suggest" && method === "POST") {
      await member(issue.workspace_id, user.id, true);
      const result = await triage(issue.title, issue.description);
      const suggestion = await transaction(async (c) => {
        await member(issue.workspace_id, user.id, true, false, c);
        const { rows } = await c.query(
          "INSERT INTO suggestions(id,issue_id,source_version,payload,provider,model) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
          [
            randomUUID(),
            issueId,
            issue.version,
            JSON.stringify(result.suggestion),
            result.provider,
            result.model,
          ],
        );
        await audit(
          c,
          issue.workspace_id,
          user.id,
          "suggestion.created",
          issueId,
          { provider: result.provider, sourceVersion: issue.version },
        );
        return rows[0];
      });
      return json({ suggestion, warning: result.warning });
    }
  }
  if (
    path[0] === "suggestions" &&
    path.length === 3 &&
    path[2] === "apply" &&
    method === "POST"
  ) {
    const suggestionId = id.parse(path[1]);
    const [found] = await query(
      "SELECT s.*,i.workspace_id FROM suggestions s JOIN issues i ON i.id=s.issue_id WHERE s.id=$1 AND i.workspace_id IN (SELECT workspace_id FROM members WHERE user_id=$2)",
      [suggestionId, user.id],
    );
    if (!found) throw new ApiError(404, "Suggestion not found");
    await member(found.workspace_id, user.id, true);
    const issue = await transaction(async (c) => {
      await member(found.workspace_id, user.id, true, false, c);
      const suggestion = (
        await c.query("SELECT * FROM suggestions WHERE id=$1 FOR UPDATE", [
          suggestionId,
        ])
      ).rows[0];
      if (suggestion.status !== "pending")
        throw new ApiError(409, "Suggestion already applied");
      const payload = suggestionSchema.parse(suggestion.payload);
      const { rows } = await c.query(
        "UPDATE issues SET priority=$1,category=$2,version=version+1,updated_at=now() WHERE id=$3 AND version=$4 RETURNING *",
        [
          payload.priority,
          payload.category,
          suggestion.issue_id,
          suggestion.source_version,
        ],
      );
      if (!rows.length)
        throw new ApiError(
          409,
          "The issue changed after this suggestion. Generate a new one.",
        );
      await c.query("UPDATE suggestions SET status='applied' WHERE id=$1", [
        suggestionId,
      ]);
      await audit(
        c,
        found.workspace_id,
        user.id,
        "suggestion.applied",
        suggestion.issue_id,
        { suggestionId, provider: suggestion.provider },
      );
      return rows[0];
    });
    return json({ issue: issueRow(issue) });
  }
  throw new ApiError(404, "Endpoint not found");
});
