# LifeCore Annuities

[![CI](https://github.com/phil009/deferred-annuity-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/phil009/deferred-annuity-platform/actions/workflows/ci.yml)

A deferred annuity platform. Customers save now, at a guaranteed rate, and receive a monthly income for life from a date they choose.

LifeCore is a fictional company and this is a portfolio project. Payments, bank transfers and identity checks use mock providers, so no real money or identity data is involved.

**Design:** [architecture, customer journey and data model on FigJam](https://www.figma.com/board/duCre2mhKLOcKywLQ63lld)

## What it does

| Who                | Can                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| Visitor            | Get a quote without an account                                                                   |
| Customer           | Buy a policy, follow its growth, pay a failed contribution, upload proof of life, receive income |
| Operations officer | Find policies, review proof of life, report a death, read the audit trail                        |
| Admin              | Manage roles and run the daily jobs by hand                                                      |

A daily job collects contributions, starts and pays incomes, asks for proof of life every six months, and pauses income when none arrives.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Quoted
    Quoted --> PendingPayment
    PendingPayment --> Accumulating: first payment
    Accumulating --> PayoutActive: income date
    PayoutActive --> PayoutSuspended: no proof of life
    PayoutSuspended --> PayoutActive: proof approved
    PayoutActive --> Terminated: death reported
```

A policy can be terminated from any earlier state, not only the one drawn.

## Architecture

Next.js 16 (App Router) and strict TypeScript, PostgreSQL with Prisma, Supabase Auth and Storage, Tailwind, hosted on Vercel.

```mermaid
flowchart TD
    ui["Pages, forms and API routes<br/>src/app, src/server/actions"] --> services
    cron["Vercel Cron, daily"] --> services
    services["Services: permissions, steps, transactions<br/>src/server/services"] --> domain["Domain: rules and arithmetic, no I/O<br/>src/domain"]
    services --> adapters["Repositories and gateways<br/>src/server/repositories, payments, documents, kyc"]
    adapters --> db[("PostgreSQL")]
    adapters --> storage[("Private file storage")]
    adapters --> mocks["Mock payment, bank and identity providers"]
```

- **The domain is pure.** Pricing, schedules and status rules take dates and amounts and return results, so they are tested without a database.
- **Services receive their dependencies.** [container.ts](src/server/container.ts) is the only file that chooses real implementations. Replacing a mock provider means changing that file and adding an adapter.
- **Money is integer kobo, rates are basis points**, and calendar dates are worked out in Lagos time.
- **Work is queued in Postgres.** Workers claim jobs with `FOR UPDATE SKIP LOCKED`, so runs can overlap safely.
- **Claims belong to another system.** Reporting a death saves a `ClaimRaised` event in the same transaction (a transactional outbox). A sender then delivers it to the separate LifeCore Claims app, and keeps retrying with growing waits until it is accepted. Claims calls back for the names on the policy. Contract tests check our events against the validator Claims runs.

### Never paying twice

A payout may be retried after a crash, a lost reply or a duplicate cron call. Four independent guards keep it to one transfer:

1. A unique constraint allows one payout per policy and month.
2. A job's dedupe key stops the same payout being queued twice.
3. Only one worker can move a payout from `PENDING` to `PROCESSING`.
4. The bank receives an idempotency key. If the outcome is unknown, the retry reuses the same key; only a definite failure gets a new one.

[jobs.test.ts](tests/integration/jobs.test.ts) proves this against real Postgres, with overlapping runs and ten workers competing for one payout.

## Run it locally

You need Node.js 22 or later, pnpm and Docker.

```bash
pnpm install
pnpm supabase:start   # Postgres, Auth and Storage in Docker
pnpm env:local        # creates .env with local keys and generated secrets
pnpm db:deploy        # applies the migrations
pnpm db:seed          # adds demo customers and staff
pnpm dev              # http://127.0.0.1:3000
```

Every demo account uses the password in `SEED_USER_PASSWORD` in your `.env`.

| Account                         | Shows                                               |
| ------------------------------- | --------------------------------------------------- |
| `adaeze.nwosu@mail.example`     | A new customer, ready to buy                        |
| `emeka.adeyemi@mail.example`    | Saving, with one missed and one failed contribution |
| `ibrahim.musa@mail.example`     | Receiving income, with proof of life due            |
| `grace.etim@mail.example`       | Income paused for missing proof of life             |
| `ngozi.okafor@lifecore.example` | Operations officer                                  |
| `admin@lifecore.example`        | Admin                                               |

**To see the main flow:** upload a photo as Grace, approve it as Ngozi, then run the daily jobs as the admin. Grace is paid every month that was held.

## Tests

| Kind        | Runs against                   | Covers                                                       | Command                       |
| ----------- | ------------------------------ | ------------------------------------------------------------ | ----------------------------- |
| Unit        | Nothing external               | Pricing, schedules, status rules, permissions, every service | `pnpm test`                   |
| Integration | Postgres and Supabase          | Locking, constraints, row-level security, signed URLs        | `pnpm test:integration`       |
| End-to-end  | A production build in Chromium | Buying, income, proof of life, operations, access control    | `pnpm build && pnpm test:e2e` |

- Most tests are unit tests, because most of the risk is in the rules. Services run against an in-memory repository that rolls back like a real transaction.
- Anything that depends on concurrency or on the database refusing something is tested on real Postgres. A fake can't prove it.
- The pricing engine is checked against textbook values and separately derived formulas, not its own earlier output.

Integration and end-to-end tests need the local setup above and write to that database.

## CI/CD

| Event                    | What happens                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Pull request             | Lint, formatting, types, unit tests, dependency audit and build; then integration and end-to-end tests on a fresh database |
| Merge to `main`          | Vercel builds and deploys it to production                                                                                 |
| Push to any other branch | Nothing is deployed                                                                                                        |

Branch protection requires both CI checks before a pull request can merge, so only code that passed them reaches
`main`. Vercel does not migrate the database: a change that adds a migration is applied with
`pnpm db:deploy:hosted` before it is merged, so each migration must also work with the code already live.

Third-party actions are pinned to a commit. Setup, rollback and first-time steps are in [docs/deployment.md](docs/deployment.md).

### Feature flag

`FEATURE_INCOME_ESCALATION` adds an income that rises 3% or 5% a year to quotes and purchases. It is off by default and read by the server at runtime. The server enforces it as well as hiding the option.

## Security decisions

| Decision                                                                                             | Why                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Services check permission and ownership on every call                                                | Hiding a page or button is not access control. The redirect in `proxy.ts` is only a convenience.                                                                    |
| Roles live in our `users` table, not the login token                                                 | Users can edit part of their own token's profile data.                                                                                                              |
| Row-level security is on for every table, with no policies                                           | Supabase exposes tables over HTTP. The browser's key can read nothing; all access goes through the server.                                                          |
| The audit log and status history are append-only, enforced by database triggers                      | Application code can't quietly rewrite history. Audit entries hold no names or contact details, since they can't be erased.                                         |
| The national ID number is stored as a keyed hash plus its last four digits                           | Matching still works, and a leaked table doesn't reveal the numbers.                                                                                                |
| Only payment tokens are stored                                                                       | Card and account numbers never reach our database.                                                                                                                  |
| Evidence files are private, opened by links that last 60 seconds                                     | Uploads are limited to 4 MB and identified by content, not by file name.                                                                                            |
| Database connections off the local machine need a verified certificate                               | The Postgres driver otherwise connects unencrypted without warning.                                                                                                 |
| Events sent to the Claims System are signed with a timestamp, and its lookup uses a different secret | Claims can tell our events from forgeries and refuses old ones. The lookup answers only for policies that raised a claim, leaves out phone numbers, and is audited. |
| The cron route needs a secret, compared in constant time                                             | With no secret configured it refuses everyone.                                                                                                                      |
| Security headers include a Content-Security-Policy                                                   | It allows inline scripts, which Next.js needs for prerendered pages. Third-party scripts and framing are blocked.                                                   |

## Known limits

- The income calculation uses a published illustrative mortality table and is not actuarial advice.
- Notifications appear in the app only; no email is sent.
- One officer can end a policy alone. A real insurer would probably require a second approval.
- The daily run handles up to 200 jobs in 60 seconds. The rest wait for the next run.
