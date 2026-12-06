# Deployment runbook — SprintDesk

No deployment has been performed for this package. These are instructions for a later owner-authorized release.

## Required configuration

Use Node.js 24 and a dedicated PostgreSQL database for this application. Do not share its schema with another portfolio app: their account/migration table names intentionally overlap. Vercel can host the Next.js web app; Neon can host the database.

| Variable     | Local                             | Hosted                                                     |
| ------------ | --------------------------------- | ---------------------------------------------------------- |
| DATABASE_URL | The included local example        | Your own project's pooled PostgreSQL URL, server-only      |
| DATABASE_SSL | disable for loopback only         | verify-full; remote TLS certificate checking stays enabled |
| APP_ORIGIN   | http://localhost:3000             | Exact HTTPS application origin, no trailing slash/path     |
| OLLAMA_URL   | Empty, or local provider URL      | Empty, or a reachable operator-controlled HTTPS service    |
| OLLAMA_MODEL | Empty, or an installed model name | Required if OLLAMA_URL is set                              |

Never put secrets in NEXT_PUBLIC variables, source, screenshots, commit messages or chat. Set the hosting region near the database when practical. Use a separate preview branch/database from production; never attach pull-request previews to the live user database.

## Prepare locally

```bash
npm ci
npm test
npm run build
npm run test:production
```

Tests use disposable real PostgreSQL and remove it. The smoke suite also runs the real migration script twice, validates the environment, and tests a compiled Next.js server over HTTP. It does not contact your hosted database or deploy anything.

## Provision and migrate

1. Complete account sign-in and provider terms acceptance yourself. Review the current plan/quotas before choosing resources. No paid resource or add-on is required by these instructions.
2. Create an isolated database/project for SprintDesk. Keep production and preview separate.
3. Put its direct PostgreSQL URL into a private operator environment or private `.env.local`, set DATABASE_SSL=verify-full, set APP_ORIGIN to the intended exact HTTPS origin, and run `npm run db:migrate`.
4. The runner uses a transaction-scoped advisory lock and a `schema_migrations` table. Add new numbered SQL migrations for changes; do not edit a file already applied to a live database.
5. For web runtime traffic use the provider's pooled URL; keep direct connections for migrations/administration when recommended by the provider.
6. Run `npm run deployment:check` against the intended database. It verifies configuration/connectivity and required migrations without printing secrets. This is a read-only check.

## Configure hosting

Import a future owner-controlled source repository into a new Vercel project. Root is the application folder, framework Next.js, install command `npm ci`. The included `vercel.json` sets the build to `npm run deployment:check && npm run build`. Do not use static export or replace the output directory with `out/`.

Set server-only production variables above before building. Determine the actual assigned production domain in project/domain settings and make APP_ORIGIN match it. A custom domain requires updating APP_ORIGIN and rebuilding; do not relax the origin check to accept arbitrary Host headers. Preview deployments require their own exact origin and separate database. If an initial import cannot assign the intended domain before a build, configure the project/domain first; do not interpret a failed preflight as a working release.

Vercel supplies NODE_ENV=production. Keep system environment variables available so the runtime can use its trusted IP header for sign-in throttling. The code permits five database connections per runtime process; that is not a measured concurrent-user capacity or a cap across all instances.

Do not push this source into a repository already connected to automatic deployment until publication is authorized. Creating a branch can also trigger a preview depending on the host configuration.

## Hosted verification before users

- GET /api/health returns 200 only after required schema/data are available.
- Register with a disposable tester account; verify the real primary task described below.
- Refresh and sign out/back in; saved records remain.
- A second account cannot read or mutate the first account's private domain records.
- Inspect production cookies: Secure, HttpOnly, SameSite=Strict.
- Test on a real phone or 390 px viewport, at desktop width and using only a keyboard. Dialog focus, readable errors and horizontal scrolling must work.
- Test a conflicting save from two tabs; stale state receives 409 and remains recoverable.
- Exercise unavailable optional services. Do not present unavailable AI/execution as a success.
- Record the deployed commit, environment and actual results. Local HTTP tests are not a substitute for hosted/browser checks.

## Operate

Monitor app errors by request ID, database connections and provider usage. Run `node --import tsx scripts/maintenance.ts` from a trusted operator environment to clean expired sessions and auth buckets. No schedule has been created for you. Do not log passwords, session tokens, SQL URLs, issue text or interview code.

Before a schema change, verify a backup/restore or provider branch recovery on a separate database. Hosting rollback restores application code only; it does not undo migrations or data changes. Revert to the last verified app version for a code regression, preserving schema compatibility. Never drop/recreate a user database as a quick fix.

Pilot accounts currently have no password reset or self-service deletion. Disclose those limits to invited users; implement retention, deletion and recovery before a broad public launch.

## References

- https://vercel.com/docs/frameworks/full-stack/nextjs
- https://neon.com/docs/connect/connection-pooling
- https://docs.ollama.com/api/chat

## SprintDesk primary-task smoke test

Create owner/member/viewer accounts. Owner creates a workspace and adds the other two usernames with the intended roles. Create an issue, assign it, move it through In progress → Review → Done, and reopen to Todo. Verify viewer reads but cannot change it, and an unrelated account sees no workspace.

Generate a triage suggestion, inspect its provider label and reason, and explicitly accept. Check the audit log. Edit an issue after generating another suggestion; accepting that old suggestion must return 409. Disconnect the configured model service and verify ordinary issue creation still works with labelled rules fallback. Review the database-derived overview; it is not an AI summary.
