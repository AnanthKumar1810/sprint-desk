# SprintDesk verification

Prepared 6 December 2026. No deployment was performed for this project.

| Check                                        | Result                                                              |
| -------------------------------------------- | ------------------------------------------------------------------- |
| Real PostgreSQL/API tests                    | 17 passed, 0 failed                                                 |
| Next.js 16.5.0 production build / TypeScript | Passed                                                              |
| Compiled-server production HTTP checks       | 16 passed                                                           |
| Real migration runner, first run and repeat  | Passed; repeat was a no-op                                          |
| Read-only deployment preflight               | Passed against disposable local database                            |
| Browser/mobile/keyboard interaction QA       | Pending                                                             |
| Hosted database / hosted application         | Not tested; deployment paused                                       |
| Real Ollama model                            | Not tested; provider behavior tested with controlled HTTP responses |

The production HTTP suite starts a compiled server and real disposable PostgreSQL. It does not publish or use a hosted service. The raw receipt is `production-smoke-results.json`. Test counts are checks, not user counts or performance measurements.

Tests cover membership isolation, viewer/admin permissions, cross-workspace IDs, foreign-key ownership, workflow rules, concurrent stale writes, explicit suggestion approval, stale/double application, audit history and model-service failure fallback. Authorization is rechecked within mutation transactions to serialize role changes against writes.

Production dependency audit: `npm audit --omit=dev` reported **0 vulnerabilities** at preparation time. This is not a security certification.
