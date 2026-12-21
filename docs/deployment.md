# Deployment

| Branch | GitHub environment | Vercel target | Database                    |
| ------ | ------------------ | ------------- | --------------------------- |
| `dev`  | `staging`          | Preview       | Staging Supabase project    |
| `main` | `production`       | Production    | Production Supabase project |

[deploy.yml](../.github/workflows/deploy.yml) does the deploying. Vercel's own Git deployments are turned off in [vercel.json](../vercel.json), so nothing goes live without passing CI.

## First-time setup

### 1. Supabase: one project per environment

In each project:

- Create a **private** storage bucket called `documents`, limited to 5 MB and the types `image/png`, `image/jpeg` and `application/pdf`.
- Under Auth, set the site URL to that environment's address, and match the local password rules: at least 10 characters, with upper case, lower case and a digit.
- Decide whether new accounts must confirm their email. Supabase's built-in mail service is for testing only, so either connect your own SMTP provider or turn confirmation off.
- Download the database certificate from Database Settings, SSL Configuration, and turn on "Enforce SSL on incoming connections".

### 2. Vercel: one project

Create a project for this repository with the Next.js preset, then set these variables for **Production** and **Preview**, with different values in each.

| Variable                               | Type   | Value                                                                                   |
| -------------------------------------- | ------ | --------------------------------------------------------------------------------------- |
| `APP_URL`                              | Config | The environment's `https://` address                                                    |
| `NEXT_PUBLIC_SUPABASE_URL`             | Config | From Supabase                                                                           |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Config | From Supabase                                                                           |
| `DATABASE_CA_CERT`                     | Config | The whole certificate file from step 1                                                  |
| `FEATURE_INCOME_ESCALATION`            | Config | `true` or `false`                                                                       |
| `DATABASE_URL`                         | Secret | Transaction pooler address, port 6543, with no `?sslmode=`                              |
| `SUPABASE_SECRET_KEY`                  | Secret | From Supabase                                                                           |
| `CRON_SECRET`                          | Secret | `openssl rand -hex 32`                                                                  |
| `NIN_HASH_SECRET`                      | Secret | `openssl rand -hex 32`. Never change it: stored hashes would stop matching              |
| `CLAIMS_WEBHOOK_URL`                   | Config | Optional. The Claims app's `/api/webhooks/annuity` address. Events wait until it is set |
| `ANNUITY_WEBHOOK_SECRET`               | Secret | Optional. The same value as in the Claims app                                           |
| `CLAIMS_API_SECRET`                    | Secret | Optional. The same value as in the Claims app, and different from the webhook secret    |

`APP_URL` and the two `NEXT_PUBLIC_` variables are read during the build, so they must be Config. Secrets can't be read back by the build.

Also create a Protection Bypass for Automation secret in the project's Deployment Protection settings. The smoke test uses it.

### 3. GitHub

Create the environments `staging` and `production`. On `production`, allow only the `main` branch and consider requiring a reviewer.

| Name                                 | Kind     | Where             | Value                                                                       |
| ------------------------------------ | -------- | ----------------- | --------------------------------------------------------------------------- |
| `VERCEL_TOKEN`                       | Secret   | Both environments | A Vercel access token                                                       |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Secret   | Both environments | From `.vercel/project.json` after `vercel link`                             |
| `VERCEL_AUTOMATION_BYPASS_SECRET`    | Secret   | Both environments | From step 2                                                                 |
| `MIGRATION_DATABASE_URL`             | Secret   | Each environment  | **Session** pooler address, port 5432, with nothing after the database name |
| `DATABASE_CA_CERT`                   | Variable | Each environment  | The certificate from step 1                                                 |
| `SITE_DOMAIN`                        | Variable | Each environment  | The domain without `https://`                                               |
| `DEPLOY_ENABLED`                     | Variable | **Repository**    | `true`, once everything else is ready                                       |

Migrations use the session pooler because GitHub's runners have no IPv6, which Supabase's direct address needs.

Finally, protect `main` and `dev`: require a pull request and both CI checks.

### 4. First deployments

Deploy `main` first, because Vercel makes a project's first deployment a production one. Then deploy `dev`.

**Staging** can use the demo data. With staging's values in your shell:

```bash
SEED_TARGET=staging pnpm db:seed
```

**Production** must not: the demo accounts share a password and include an admin. The script refuses any hosted database unless told it is staging. Instead, sign up in the app, then run this in the Supabase SQL editor with your own email and rate:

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

That admin can give everyone else their role in the app. Quotes don't work until the rate exists.

## Writing migrations

A migration runs while the previous version is still serving. Add first and remove later: to rename a column, add the new one, deploy code that uses it, and drop the old one in a later release.

## Turning the feature flag on or off

Change `FEATURE_INCOME_ESCALATION` in Vercel, then deploy again. Vercel applies variable changes to new deployments only. Policies already bought with a rising income keep it.

## Rolling back

Promote the last good deployment, from the Vercel dashboard or with `vercel rollback`. This changes the code only, not the database, which is the other reason migrations must suit both versions.

## The daily job

Vercel Cron calls `/api/cron/daily` at 06:00 UTC, 07:00 in Lagos. On the Hobby plan it can start at any time within that hour. Cron runs in production only: on staging, an admin starts the jobs from the Admin page.
