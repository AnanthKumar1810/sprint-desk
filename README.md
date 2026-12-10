# SprintDesk

## Review the project

**Review a small sprint from intake to completion.** Follow the app and database setup. Create a local account, add a work item and move it between statuses to inspect the board and saved workflow.

[Run the app](#run) · [Verification](VERIFICATION.md)

A focused issue board for small student software teams. Create a workspace, add existing users as teammates or viewers, triage reports, and move work through an explicit review process.

**Implemented, locally verified, and packaged for configuration/deployment. No deployment or GitHub push has been performed for this project.**

## Version 1

- Username/password accounts and revocable fourteen-day server sessions.
- Team workspaces with owner/admin, member and viewer roles.
- Issue creation, editing, assignment, four priorities and four categories.
- Explicit workflow: Todo → In progress → Review → Done, with controlled returns/reopening.
- Optimistic issue versions and transaction-bound authorization checks.
- Optional Ollama classification; otherwise explicitly labelled keyword-rule suggestions.
- Human approval before a suggestion changes category/priority. Stale or already-applied suggestions are rejected.
- Audit history covering membership, issue changes and suggestion decisions.
- Filters, fifty-issue pages, and a database-derived weekly/current-backlog overview.

The overview is computed from saved records. It is not presented as an AI-written report. An AI outage does not affect ordinary issue management.

## Run

Use Node.js 24. Install from the lockfile:

```bash
npm ci
```

Copy `.env.example` to `.env.local`. Keep the sample values for local use only. Start the database with **one** option:

```bash
docker compose up -d
# OR, without Docker: keep this development database terminal open
npm run db:local
```

In another terminal:

```bash
npm run db:migrate
npm run dev
```

Open http://localhost:3000, create an account, create a workspace, and create an issue. A teammate creates their own account first; the owner adds that username in Team members. Adding an existing member updates their member/viewer role. The owner always remains an admin.

The supplied local database uses port 55432 and database `sprint_desk`. When running other portfolio apps concurrently, use separate databases and ports; do not point different apps at the same schema.

## Verify

```bash
npm test
npm run build
npm run test:production
```

The suite uses disposable **real PostgreSQL**, not mocked SQL. The production smoke suite runs the actual migration command twice, checks deployment configuration, starts the compiled Next.js server, and exercises it over HTTP. See `VERIFICATION.md` for observed results and limits.

## Optional AI

Set server-only `OLLAMA_URL` and `OLLAMA_MODEL` for an Ollama server and an installed model. For a local server, `OLLAMA_URL=http://127.0.0.1:11434` is supported. A model name is required when a URL is configured. HTTPS is required for other remote hosts; private deployments can use the explicitly supported local container hostname `ollama`.

The provider uses `/api/chat`, structured JSON, temperature 0, schema validation and a five-second timeout. Inputs are treated as untrusted issue data. Generated suggestions do not execute tools or modify issues; a user must approve. A failed or malformed response falls back to keyword rules and is labelled as such. A Vercel function cannot reach a model running at localhost on your laptop; host a reachable service before enabling this in a remote deployment.

With AI enabled, issue titles/descriptions are sent to the operator-configured model server. Explain that data flow to pilot users. No paid model API is required by the application.

## Deployment readiness

`vercel.json` runs `npm run deployment:check && npm run build`. The preflight requires a configured exact `APP_ORIGIN`, a working PostgreSQL connection and applied migrations. It prevents a missing database from appearing to be a successful application release.

Follow `docs/DEPLOYMENT.md`. Deployment requires owner-controlled hosting/database accounts and server-only environment variables; the archive contains no hosted credentials.

## Design and scope

See `docs/ARCHITECTURE.md` for schema, API, transactions and failure behavior. This is independently implemented from the user’s original Meal Ledger foundation, with a new product schema, API and interface. It is informed by BLEN's publicly available AI task-tracker brief: https://github.com/blencorp/blen-fullstack-engineer-ii-take-home. It is not their provided assessment scaffold/solution and is not submitted to them.

## Known limits

Invited pilot scope: no email verification/password reset, self-service account deletion, membership removal, ownership transfer, attachments, notifications, issue deletion, offline changes or GitHub write integration. Account credentials should be saved in a password manager. Auth throttling is IP-based on Vercel; outside Vercel it uses a conservative shared bucket until a trusted ingress is integrated. The overview includes at most 200 issues; activity shows the latest 100 events. Broader public use requires retention/deletion policy, quotas and hosted/browser verification.
