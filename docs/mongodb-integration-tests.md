# MongoDB Integration Verification

## Reproduce

Install a local MongoDB server (`mongod`) and the backend/shared dependencies
using the README setup steps, then run from the repository root:

```bash
npm --prefix backend run test:integration
```

If `mongod` is not on PATH:

```bash
MONGOD_BINARY=/absolute/path/to/mongod npm --prefix backend run test:integration
```

The command typechecks the integration suite, starts a temporary single-node
replica set bound only to `127.0.0.1` on a dynamically selected port, creates
indexes, and tests the real application models and repositories. It does not
accept an external database URI. The runner supplies a local-only URI and removes
its temporary database directory after stopping its child processes. No seed,
production configuration, Stripe API, email provider or OpenAI API is needed.

Tests live outside Jest's `src/**/*.test.ts` pattern, so the existing unit-suite
count is unchanged.

## Continuous Integration

The `MongoDB integration` job in [CI](../.github/workflows/ci.yml) runs this suite
on pull requests and pushes to `main`, independently of the unit/build jobs.
It uses Node.js 22, Ubuntu 22.04 and a pinned MongoDB 7.0.11 server binary.
The existing runner starts its own temporary replica set; no production URI
or Stripe, AWS, email or AI secrets are supplied. The job has a 15-minute timeout
and retains the test failure log for seven days.

The [18 December 2026 run on main](https://github.com/xiudou401/burger/actions/runs/50288992003)
passed all four CI jobs, including all nine MongoDB integration tests.
`MongoDB integration` can be selected as a required status check in the
repository's branch rules. Browser E2E runs
in its own CI job; Stripe API checks remain a separate local suite.

## Verified on 14 December 2026

- Environment: macOS ARM64, Node.js 22.6.0, npm 10.8.2, MongoDB 7.0.11.
- Result: **9 tests passed, 0 failed**, in two successive complete runs.
- `typecheck:integration`, normal backend typecheck, lint and format checks passed.
- A missing `mongod` executable was also checked: the runner failed with an
  explicit prerequisite error instead of connecting to another database.

Local recheck on 17 December 2026: all nine tests and integration typechecking
passed again; the runner stopped MongoDB and removed its temporary directory.
The Linux CI job subsequently passed in the linked 18 December hosted run.

| Real database scenario                        | Observed assertion                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 12 concurrent inserts for one user/attempt    | One order inserted; the other 11 receive duplicate-key code 11000                                 |
| 12 concurrent Session creation claims         | Exactly one claim succeeds                                                                        |
| Expired claim takeover                        | New token attaches the Session; old token updates no record                                       |
| Failed payment with a known Session           | Creation claim cannot overwrite its Session ID                                                    |
| 12 concurrent paid conditional updates        | Exactly one update changes the pending order                                                      |
| Paid-order transaction commit                 | Paid order, pickup number 101 and one Outbox task persist; repeated enqueue creates no extra task |
| Injected failure after all transaction writes | Order remains pending, pickup counter remains 100 and Outbox is empty; retry commits number 101   |
| Webhook lease takeover                        | One initial claim wins; old completion/failure tokens cannot update the reclaimed event           |
| Outbox deduplication and lease takeover       | One task and one initial claim; old tokens cannot complete/fail the reclaimed task                |

## Evidence Boundaries

These are real MongoDB model/repository integration tests, not mocked query
assertions. The transaction test explicitly composes the production repository
methods in a real transaction; it does not invoke the complete payment service
or prove that Stripe-to-service wiring is correct. Lease expiry is simulated by
dating the relevant stored timestamp into the past, not by waiting five minutes.

This suite does not prove replica-set failover, multi-node resilience, external
exactly-once delivery, latency/load guarantees, real Stripe Session counts,
signed Webhook HTTP handling, or browser E2E flows. Separate
[Browser and Stripe checks](browser-stripe-integration-tests.md) were added on
15 December 2026; their evidence boundaries still exclude hosted payment and
Stripe-originated delivery. No production data was
read or changed by these tests.
