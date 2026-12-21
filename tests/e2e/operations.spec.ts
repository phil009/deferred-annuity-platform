import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

/**
 * An operations officer finds a policy, reports the customer's death and sees the claim and
 * the audit trail. A report cannot be undone, so each run creates its own customer and policy
 * instead of using up a seeded one.
 */
const suffix = randomUUID().slice(0, 8).toUpperCase();
const policyNumber = `LCA-E2E-${suffix}`;
const customerName = `Operations Example ${suffix}`;

async function signIn(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(process.env.SEED_USER_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const [userId, customerId, policyId] = [randomUUID(), randomUUID(), randomUUID()];
    await client.query("INSERT INTO users (id, email, updated_at) VALUES ($1, $2, now())", [
      userId,
      `e2e.ops.${suffix.toLowerCase()}@mail.example`,
    ]);
    await client.query(
      `INSERT INTO customers (id, user_id, full_name, date_of_birth, phone, address_line, city, state, nin_hash, nin_last4, kyc_status, updated_at)
       VALUES ($1, $2, $3, '1960-01-01', '08030000000', '1 Example Street', 'Ikeja', 'Lagos', $4, '0000', 'VERIFIED', now())`,
      [customerId, userId, customerName, createHash("sha256").update(suffix).digest("hex")],
    );
    await client.query(
      `INSERT INTO policies (id, policy_number, customer_id, status, lump_sum_minor, monthly_contribution_minor, guaranteed_rate_bps, payout_start_date, contribution_day, activated_at, updated_at)
       VALUES ($1, $2, $3, 'ACTIVE_ACCUMULATING', 500000000, 0, 800, '2045-01-01', 1, now() - interval '13 months', now())`,
      [policyId, policyNumber, customerId],
    );
    // Every real policy names someone. Without this, the Claims System refuses the claim.
    await client.query(
      `INSERT INTO beneficiaries (id, policy_id, full_name, relationship, share_bps)
       VALUES ($1, $2, $3, 'Spouse', 10000)`,
      [randomUUID(), policyId, `Beneficiary Example ${suffix}`],
    );
    await client.query(
      `INSERT INTO contributions (id, policy_id, type, amount_minor, due_date, status, idempotency_key, paid_at, updated_at)
       VALUES ($1, $2, 'LUMP_SUM', 500000000, now() - interval '13 months', 'PAID', $3, now() - interval '13 months', now())`,
      [randomUUID(), policyId, `contribution:${policyId}:initial`],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
});

test("an officer reports a death, and the claim and audit trail follow", async ({ page }) => {
  test.setTimeout(60_000);
  await signIn(page, "tunde.bakare@lifecore.example");
  await expect(page).toHaveURL(/\/ops$/);

  // Find the policy by the customer's name.
  await page.getByRole("link", { name: "Policies", exact: true }).click();
  await page.getByLabel("Policy number, name or email").fill(customerName.toLowerCase());
  await page.getByRole("button", { name: "Search" }).click();
  const rows = page.getByRole("table", { name: "Policies" }).getByRole("row");
  await expect(rows).toHaveCount(2); // the heading and the one match
  await page.getByRole("link", { name: policyNumber }).click();
  await expect(page.getByRole("region", { name: "Staff view" }).getByText(customerName)).toBeVisible();

  // The wrong number stops it. The right one ends the policy.
  const form = page.getByRole("form", { name: "Report a death" });
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await form.getByLabel("Date of death").fill(yesterday);
  await form.getByLabel(/to confirm/).fill("LCA-0000-0000");
  await form.getByRole("button", { name: "Report death and end policy" }).click();
  await expect(form.getByText("Type the policy number exactly as shown.")).toBeVisible();

  await form.getByLabel("Date of death").fill(yesterday);
  await form.getByLabel(/to confirm/).fill(policyNumber);
  await form.getByRole("button", { name: "Report death and end policy" }).click();
  await expect(page.getByRole("heading", { name: "Claim raised" })).toBeVisible();
  await expect(page.getByText(/This policy ended on/)).toBeVisible();
  await expect(page.getByText("₦5,400,000.00")).toBeVisible(); // ₦5m after 12 full months at 8%
  await expect(form).toHaveCount(0);

  // Everything is on record, under the officer's name.
  await page.getByRole("link", { name: "Audit trail for this policy" }).click();
  const entry = page.getByRole("row").filter({ hasText: "policy.terminated" });
  await expect(entry).toContainText("tunde.bakare@lifecore.example");
  await expect(page.getByRole("row").filter({ hasText: "policy.viewed" }).first()).toBeVisible();
  await page.getByLabel("Done by").selectOption("The system");
  await page.getByRole("button", { name: "Filter" }).click();
  await expect(page.getByText("No entries match.")).toBeVisible();
});

test("a customer cannot open the staff pages or see the staff view", async ({ page }) => {
  await signIn(page, "ibrahim.musa@mail.example");
  for (const path of ["/ops/policies", "/ops/audit"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/forbidden$/);
  }
  await page.goto("/dashboard");
  await page.getByRole("link", { name: /LCA-5FJT-W3VB/ }).click();
  await expect(page.getByRole("heading", { name: "Payments" })).toBeVisible();
  await expect(page.getByText("Staff view")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Report death/ })).toHaveCount(0);
});
