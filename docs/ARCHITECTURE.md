# SprintDesk engineering notes

## Data flow

Next.js React interface → same-origin REST handlers → Zod validation + authorization → PostgreSQL transactions. Optional Ollama calls are outside issue-write transactions. AI output is stored as a proposal and applied in a later, authorized transaction.

| Table                          | Purpose                                                                      |
| ------------------------------ | ---------------------------------------------------------------------------- |
| users / sessions / auth_limits | Password hashes, hashed random session tokens, durable sign-in limits        |
| workspaces / members           | Workspace ownership and per-user roles                                       |
| issues                         | Issue state, category, priority, assignee, optimistic version                |
| suggestions                    | Validated proposal, provider/model, source issue revision, application state |
| audit_events                   | Actor, event, workspace/issue, timestamp and safe change details             |

The assignee composite foreign key requires membership in the same workspace. Issue queries require membership. A missing/inaccessible workspace or issue returns 404; a viewer attempting a write returns 403.

Writes recheck authorization inside the transaction while holding a shared membership-row lock. Membership role changes update that row and serialize with writes. An issue update locks the issue, compares the supplied version, enforces a transition, increments the version and records the audit event in one transaction. Suggestion application locks the suggestion and updates the issue only if its version still equals the proposal's source version.

| State       | Allowed next states |
| ----------- | ------------------- |
| todo        | in_progress         |
| in_progress | todo, review        |
| review      | in_progress, done   |
| done        | todo                |

## REST surface

| Endpoint                                                            | Behavior                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| POST `/api/auth/register`, `/login`; GET `/session`; POST `/logout` | Shared private account flow                                         |
| GET/POST `/api/workspaces`                                          | Own memberships / create a workspace with owner admin membership    |
| GET/POST `/api/workspaces/:id/members`                              | Read roster / owner sets member or viewer for an existing username  |
| GET/POST `/api/workspaces/:id/issues`                               | Scoped list / create issue                                          |
| PUT `/api/issues/:id`                                               | Full editable fields plus status and current version                |
| POST `/api/issues/:id/suggest`                                      | Generate/store a proposal against the issue revision                |
| POST `/api/suggestions/:id/apply`                                   | Explicit human approval, rejects stale/already-used proposals       |
| GET `/api/workspaces/:id/audit`                                     | Latest 100 events                                                   |
| GET `/api/workspaces/:id/summary`                                   | Open work plus issues updated in the previous seven days, up to 200 |
| GET `/api/health`                                                   | Required schema readiness                                           |

List filters: `priority`, `status`, `assignee` and `page`. Each page contains at most fifty issues. Sorting is priority, then last update and ID; concurrent changes can move rows between pages.

Issue body: `{title, description, priority, category, assigneeId}`; PUT also requires `{status, version}`. Priorities: P0–P3. Categories: bug, feature, documentation, improvement. Strict validation rejects extra fields and unknown values.

## Failure behavior

- Stale revision / invalid transition / duplicate: 409, no partial audit or issue write.
- Provider unavailable or invalid JSON/schema: labelled rules fallback; core CRUD continues.
- Cross-origin mutation: 403 before dispatch. JSON body capped at 16 KiB.
- Missing migration/database: deployment preflight fails; readiness does not claim success.
- Unexpected backend failure: safe message and request ID, no SQL URLs/passwords returned.

Password hashing uses scrypt. Session cookies are HttpOnly, Secure in production, SameSite=Strict; only SHA-256 token hashes are persisted. Sensitive responses are not publicly cached. Text is rendered through React without raw HTML insertion.

Actual throughput, model usefulness, recovery procedures and browser accessibility still require measurements on the intended host and pilot; local correctness checks do not establish them.
