import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { addDays, todayInLagos } from "../../src/domain/calendar";
import { MOCK_TOKENS } from "../../src/server/payments/mock-tokens";

/**
 * A seeded customer with two years of history: the dashboard figures and chart, then
 * recovering a failed contribution with "Pay now" (declined card first, then a good one).
 */
const POLICY_NUMBER = "LCA-7K3M-Q9PX";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(process.env.SEED_USER_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
}

// "Pay now" changes the seeded data, so put the latest due contribution back into its failed
// state first. Plain SQL: Playwright loads specs as CommonJS, and the generated Prisma client is ESM.
test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const today = todayInLagos(new Date());
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string }>(
      "UPDATE policies SET payment_method_token = $2 WHERE policy_number = $1 RETURNING id",
      [POLICY_NUMBER, MOCK_TOKENS.success],
    );
    if (rows.length !== 1) throw new Error(`Seed the database first (pnpm db:seed): ${POLICY_NUMBER} not found.`);
    const updated = await client.query(
      `UPDATE contributions
          SET status = 'FAILED', attempt_count = 1, failure_reason = 'Insufficient funds',
              next_attempt_at = $3::date, paid_at = NULL, provider_reference = NULL, updated_at = now()
        WHERE id = (SELECT id FROM contributions
                     WHERE policy_id = $1 AND type = 'MONTHLY' AND due_date <= $2::date
                     ORDER BY due_date DESC LIMIT 1)`,
      [rows[0]!.id, today, addDays(today, 1)],
    );
    if (updated.rowCount !== 1) throw new Error("No due monthly contribution to reset.");
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
});

test("a customer reads their dashboard and pays a failed contribution", async ({ page }) => {
  test.setTimeout(60_000); // many steps, each a server round trip
  await signIn(page, "emeka.adeyemi@mail.example");
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("link", { name: new RegExp(POLICY_NUMBER) }).click();
  await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);

  // Figures, chart and income preview.
  for (const label of ["Paid in so far", "Fund value today", "Projected fund at payout", "Projected monthly income"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  const chart = page.getByRole("img", { name: /fund/i });
  await expect(chart).toBeVisible();
  await page.getByText("Show the figures as a table").click();
  await expect(page.getByRole("table").first()).toBeVisible();
  await chart.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("status").filter({ hasText: "₦" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Projected income for the first twelve months" })).toBeVisible();

  // The failed contribution, and what last year's missed one did to the projected income.
  const contributions = page.getByRole("list", { name: "Recent and upcoming contributions" });
  await expect(page.getByRole("alert").filter({ hasText: "could not be collected" })).toBeVisible();
  await expect(contributions.getByText("Failed, will retry")).toHaveCount(1);
  await expect(
    page.getByText(/a month lower than when you bought the policy because one contribution was missed/),
  ).toBeVisible();

  // The always-declined card: "Pay now" fails and the contribution stays failed.
  await page.getByRole("button", { name: "Use test card 0002 (always declined)" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Payment method updated." })).toBeVisible();
  await expect(page.getByText("Payment method: Test card ending 0002 (always declined)")).toBeVisible();
  await contributions.getByRole("button", { name: "Pay now" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "declined" })).toBeVisible();
  await expect(contributions.getByText("Failed, will retry")).toHaveCount(1);

  // A good card: "Pay now" succeeds.
  await page.getByRole("button", { name: "Use test card 4242" }).click();
  await expect(page.getByText("Payment method: Test card ending 4242")).toBeVisible();
  await contributions.getByRole("button", { name: "Pay now" }).click();
  await expect(contributions.getByText("Failed, will retry")).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "could not be collected" })).toHaveCount(0);
  await expect(contributions.getByRole("button", { name: "Pay now" })).toHaveCount(0);
});

test("an admin runs the daily jobs by hand", async ({ page }) => {
  await signIn(page, "admin@lifecore.example");
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("button", { name: "Run daily jobs now" }).click();
  await expect(page.getByRole("status").filter({ hasText: /reminder/i })).toBeVisible();
});
