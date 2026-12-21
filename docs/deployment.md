# Deployment

There is one hosted environment, production, at <https://deferred-annuity-platform.vercel.app>.

| Branch        | Deployed?                                       | Database                       |
| ------------- | ----------------------------------------------- | ------------------------------ |
| `main`        | Yes: Vercel deploys every merge                 | The annuities Supabase project |
| anything else | No ([vercel.json](../vercel.json) turns it off) | Local Supabase only            |

Every pull request runs [CI](../.github/workflows/ci.yml). Branch protection requires it to pass before merging, so
`main` only ever holds code that passed.

## First-time setup

### 1. Supabase

- Create a **private** storage bucket called `documents`, limited to 5 MB and the types `image/png`, `image/jpeg`
  and `application/pdf`.
- Under Auth:
  - Set the site URL, and a redirect URL of the same address followed by `/**`.
  - Match the local password rules: at least 10 characters, with upper case, lower case and a digit.
  - Turn email confirmation off, or connect your own SMTP provider. Supabase's built-in mail is for testing only.
- Download the database certificate from Database Settings, SSL Configuration, and turn on "Enforce SSL on incoming
  connections".

### 2. Vercel

Import the repository with the Next.js preset and set these variables for **Production**:

| Variable                               | Value                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------- |
| `APP_URL`                              | The site's `https://` address. Read during the build                                    |
| `NEXT_PUBLIC_SUPABASE_URL`             | From Supabase. Read during the build                                                    |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | From Supabase. Read during the build                                                    |
| `DATABASE_CA_CERT`                     | The whole certificate file from step 1: its contents, not its path                      |
| `FEATURE_INCOME_ESCALATION`            | `true` or `false`                                                                       |
| `DATABASE_URL`                         | Transaction pooler address, port 6543, with nothing after the database name             |
| `SUPABASE_SECRET_KEY`                  | From Supabase. Sensitive                                                                |
| `CRON_SECRET`                          | `openssl rand -hex 32`. Sensitive                                                       |
| `NIN_HASH_SECRET`                      | `openssl rand -hex 32`. Sensitive. Never change it: stored hashes would stop matching   |
| `CLAIMS_WEBHOOK_URL`                   | Optional. The Claims app's `/api/webhooks/annuity` address. Events wait until it is set |
| `ANNUITY_WEBHOOK_SECRET`               | Optional. The same value as in the Claims app. Sensitive                                |
| `CLAIMS_API_SECRET`                    | Optional. The same value as in the Claims app, different from the webhook secret        |

Use new secrets here, not your local ones. Vercel applies variable changes to new deployments only, so redeploy after
changing one.

### 3. GitHub

Protect `main`: require a pull request, and require both CI checks to pass before merging:
`Lint, types, unit tests, build` and `Integration and end-to-end tests`.

### 4. The database

Create `.env.hosted` in the project folder (git ignores every `.env*` file). It is only for commands run from your
machine:

```dotenv
DATABASE_URL=<session pooler address, port 5432, with your password and nothing after /postgres>
DATABASE_CA_CERT=<path to the downloaded certificate>
NEXT_PUBLIC_SUPABASE_URL=<as in Vercel>
SUPABASE_SECRET_KEY=<as in Vercel>
NIN_HASH_SECRET=<exactly as in Vercel>
SEED_USER_PASSWORD=<a strong password for the demo accounts>
```

The session pooler is used here because Supabase's direct address needs IPv6, which many networks lack.

Create the tables:

```bash
pnpm db:deploy:hosted
```

The site is a portfolio demo, so it holds the demo data. The seed refuses any hosted database unless the run says
otherwise, because the demo accounts share one password and include an admin:

```bash
SEED_TARGET=staging pnpm db:seed   # with the values from .env.hosted in your shell
```

Share the demo password only with the people trying the site. For a real launch, skip the seed: sign up in the app,
then make yourself an admin and set the first rate in the Supabase SQL editor:

```sql
INSERT INTO rates (id, product_code, guaranteed_rate_bps, effective_from)
VALUES (gen_random_uuid(), 'DEFERRED_ANNUITY', 800, now());

WITH promoted AS (
  UPDATE users SET role = 'ADMIN', updated_at = now() WHERE email = 'you@example.com' RETURNING id
)
INSERT INTO audit_log (id, action, entity_type, entity_id, metadata)
SELECT gen_random_uuid(), 'user.role_changed', 'user', id,
       '{"from": "CUSTOMER", "to": "ADMIN", "bootstrap": true}'
FROM promoted;
```

Quotes don't work until a rate exists.

## Releasing a change with a migration

Vercel deploys code, not the database. For a pull request that adds a migration:

1. Run `pnpm db:deploy:hosted` before merging. The live code keeps running against the new tables.
2. Merge. Vercel deploys the code that uses them.

That order means each migration must work with both versions. Add first and remove later: to rename a column, add
the new one, deploy code that uses it, and drop the old one in a later release.

## Checking a deployment

```bash
scripts/smoke-test.sh https://deferred-annuity-platform.vercel.app
```

It checks that the site reaches its database and sends its security headers.

## Turning the feature flag on or off

Change `FEATURE_INCOME_ESCALATION` in Vercel, then redeploy. Policies already bought with a rising income keep it.

## Rolling back

Promote the last good deployment from the Vercel dashboard. This changes the code only, not the database, which is the
other reason migrations must suit both versions.

## The daily job

Vercel Cron calls `/api/cron/daily` at 06:00 UTC, 07:00 in Lagos. On the Hobby plan it can start at any time within
that hour. An admin can also start the jobs from the Admin page.
