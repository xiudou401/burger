# Local Automated Verification - 2026-12-14

## Scope and Environment

- Date: 14 December 2026, Australia/Sydney.
- Source baseline: `d54a8f43390c03de04c0f6ca91526270c1ba1244` on `codex/order-dates`.
- The working tree also contained documentation-only changes, including this record.
- Runtime: Node.js `v22.6.0`, npm `10.8.2`, macOS.
- Existing local dependencies were used; this was not a clean-install CI run.
- Both build scripts ran their shared-package prebuild (`npm ci` and TypeScript build).

No production database migration/seed, deployment, Stripe payment or test email
was initiated. Backend test setup disables the real OpenAI key. Provider,
repository and transaction mocks in unit tests are not live integration evidence.

## Results

| Check                                  | Result                                       |
| -------------------------------------- | -------------------------------------------- |
| Backend Jest                           | 55 suites, 343 tests passed; none failed     |
| Frontend Vitest                        | 40 test files, 220 tests passed; none failed |
| Deployment target planner              | 10 tests passed; none failed                 |
| Backend typecheck, lint, format check  | Passed                                       |
| Frontend typecheck, lint, format check | Passed                                       |
| Backend production build               | Passed                                       |
| Frontend production build              | Passed; 277 modules transformed              |

These counts describe this run, not code coverage or a performance benchmark.
The Vite production build does not prove that the deployed API or browser flows work.

## Reproduce

From the repository root, install dependencies if needed:

```bash
npm --prefix shared ci
npm --prefix shared run build
npm --prefix backend ci
npm --prefix frontend ci
```

Run the checks:

```bash
npm --prefix backend run typecheck
npm --prefix backend run lint
npm --prefix backend run format:check
npm --prefix backend test -- --json --outputFile=/private/tmp/burger-backend-verification.json
npm --prefix backend run build

npm --prefix frontend run typecheck
npm --prefix frontend run lint
npm --prefix frontend run format:check
npm --prefix frontend test -- --reporter=json --outputFile=/private/tmp/burger-frontend-verification.json
npm --prefix frontend run build

node --test .github/scripts/deployment-targets.test.mjs
```

Use disposable local test configuration, not production credentials. JSON reports
are local artifacts; no credentials or provider responses are committed here.

## Reliability Evidence in the Existing Suite

| Scenario                                        | Test source and evidence boundary                                                                                                                                      |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate Webhook claims and expired leases     | `backend/src/repositories/stripe-webhook-event.repository.test.ts`: asserts claim queries and token-scoped completion/failure updates using model mocks                |
| Unknown Session creation outcomes               | `backend/src/services/order.service.test.ts`: asserts claim/key preservation after provider or persistence failures using mocks                                        |
| Concurrent paid notifications and missing tasks | `backend/src/services/order.service.test.ts`: exercises service race/re-enqueue paths with mocked repositories and transaction callback                                |
| Transactional Outbox writes                     | `backend/src/repositories/outbox-event.repository.test.ts`: asserts session propagation, non-resetting upsert and error propagation; not a real database rollback test |
| Stale staff actions                             | `backend/src/services/order.service.test.ts`: checks version-conflict handling and permitted transitions                                                               |
| Search debounce and infinite menu loading       | `frontend/src/hooks/useInfiniteMenuItems.test.tsx`: checks latest keyword, retry, reload result and item deduplication with mocked requests                            |
| Concurrent authentication refresh               | `frontend/src/api/request.test.ts`: checks one shared refresh across simultaneous 401 responses using mocked fetch                                                     |
| Menu quote conflicts                            | `frontend/src/store/cart/hooks/useQuoteValidationRequest.test.tsx`: checks version-conflict retry and distinguishes local cart changes                                 |
| Independent service deployment selection        | `.github/scripts/deployment-targets.test.mjs`: checks baselines, conservative fallbacks and a temporary Git/fake GitHub CLI fixture; does not deploy AWS resources     |

Focused reruns can use the normal runners, for example:

```bash
npm --prefix backend test -- --runTestsByPath src/services/order.service.test.ts src/repositories/outbox-event.repository.test.ts src/repositories/stripe-webhook-event.repository.test.ts
npm --prefix frontend test -- src/hooks/useInfiniteMenuItems.test.tsx src/api/request.test.ts src/store/cart/hooks/useQuoteValidationRequest.test.tsx
```

## Not Reverified in This Run

- Real MongoDB replica-set transactions, unique-index races and crash recovery.
- Real Stripe concurrent Session creation, signed delivery retries and reconciliation.
- Resend delivery or a crash after email acceptance but before task completion.
- Authenticated browser login, kitchen/customer Socket.IO disconnect/reconnect flows.
- Load, latency, recovery-time guarantees or a 50-request concurrency benchmark.
- Current GitHub CI status or production deployment health.

Prior manual checks are separate dated evidence. Do not promote this unit-test
run into claims of exactly-once notification delivery or end-to-end payment success.
