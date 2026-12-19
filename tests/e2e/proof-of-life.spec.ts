import "dotenv/config";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { MOCK_PAYOUT_ACCOUNTS } from "../../src/server/payments/mock-tokens";

/**
 * A suspended income comes back: the customer sends a proof of life, an operations officer
 * opens it and approves it, and the next daily run pays every month that was held.
 */
const POLICY_NUMBER = "LCA-9XRC-4KDM";
// A real 1×1 PNG.
const SELFIE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function signIn(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(process.env.SEED_USER_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

// Put the seeded policy back to "suspended, months held", so the test can run any number of times.
test.beforeAll(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string }>(
      `UPDATE policies SET status = 'PAYOUT_SUSPENDED', payout_account_token = $2, version = version + 1, updated_at = now()
        WHERE policy_number = $1 RETURNING id`,
      [POLICY_NUMBER, MOCK_PAYOUT_ACCOUNTS.valid],
    );
    if (rows.length !== 1) throw new Error(`Seed the database first (pnpm db:seed): ${POLICY_NUMBER} not found.`);
    const check = await client.query<{ id: string; grace_ends_on: string }>(
      `UPDATE proof_of_life_checks
          SET status = 'MISSED', submitted_at = NULL, reviewed_at = NULL, reviewed_by_id = NULL, review_note = NULL,
              updated_at = now()
        WHERE id = (SELECT id FROM proof_of_life_checks WHERE policy_id = $1 ORDER BY due_date DESC LIMIT 1)
        RETURNING id, grace_ends_on::text`,
      [rows[0]!.id],
    );
    const { id: checkId, grace_ends_on: graceEndsOn } = check.rows[0]!;
    await client.query("DELETE FROM documents WHERE proof_of_life_check_id = $1", [checkId]);
    await client.query("DELETE FROM payouts WHERE policy_id = $1 AND period_start > $2::date", [
      rows[0]!.id,
      graceEndsOn,
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
});

test("a suspended customer proves they are alive and is paid what was held", async ({ page }) => {
  test.setTimeout(90_000); // three people, one after the other

  // 1. The customer sees why nothing arrives. A text file is refused, whatever it is called.
  await signIn(page, "grace.etim@mail.example");
  await page.getByRole("link", { name: new RegExp(POLICY_NUMBER) }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Your income is paused" })).toBeVisible();
  const payments = page.getByRole("list", { name: "Income payments" });
  const paidBefore = await payments.getByText("Paid", { exact: true }).count();
  const policyUrl = page.url();

  const file = page.getByLabel("File", { exact: true });
  await file.setInputFiles({ name: "selfie.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await page.getByRole("button", { name: "Send proof of life" }).click();
  await expect(page.getByText("Upload a JPEG or PNG photo, or a PDF.")).toBeVisible();

  await file.setInputFiles({ name: "selfie.png", mimeType: "image/png", buffer: SELFIE });
  await page.getByRole("button", { name: "Send proof of life" }).click();
  await expect(page.getByText(/We received your proof of life/)).toBeVisible();

  // 2. The officer opens the file through its short-lived link, must explain a rejection, then approves.
  await signIn(page, "ngozi.okafor@lifecore.example");
  await expect(page).toHaveURL(/\/ops$/);
  const item = page.getByRole("listitem").filter({ hasText: POLICY_NUMBER });
  const href = await item.getByRole("link", { name: "Open selfie" }).getAttribute("href");
  const opened = await page.request.get(href!);
  expect(opened.status()).toBe(200);
  expect(await opened.body()).toEqual(SELFIE);

  await item.getByRole("button", { name: "Reject" }).click();
  await expect(item.getByText("Tell the customer what to fix.")).toBeVisible();
  await item.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: POLICY_NUMBER })).toHaveCount(0);

  // 3. Another customer cannot open that file.
  await signIn(page, "ibrahim.musa@mail.example");
  expect((await page.request.get(href!)).status()).toBe(404);

  // 4. The daily run pays the held months.
  await signIn(page, "admin@lifecore.example");
  await page.getByRole("button", { name: "Run daily jobs now" }).click();
  await expect(page.getByRole("status").filter({ hasText: /payouts/ })).toBeVisible({ timeout: 45_000 });

  await signIn(page, "grace.etim@mail.example");
  await page.goto(policyUrl);
  await expect(page.getByRole("alert").filter({ hasText: "Your income is paused" })).toHaveCount(0);
  await expect(page.getByText("Nothing outstanding")).toBeVisible();
  expect(await payments.getByText("Paid", { exact: true }).count()).toBeGreaterThan(paidBefore);
});
