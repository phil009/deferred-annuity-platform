import { expect, test } from "@playwright/test";

/**
 * The happy path a customer takes from a public quote to an active policy:
 * quote → sign up → application with KYC → accept the confirmed price → pay (with one decline first).
 */
test("a visitor gets a quote, signs up, buys a policy and pays for it", async ({ page }) => {
  const payoutYear = new Date().getUTCFullYear() + 20;

  // 1. Public quote: no account needed.
  await page.goto("/quote");
  await page.getByLabel("Your age").fill("45");
  await page.getByLabel("Lump sum (₦)").fill("5,000,000");
  await page.getByLabel("Monthly contribution (₦)").fill("50,000");
  await page.getByLabel("Income starts").fill(`${payoutYear}-01`);
  await page.getByRole("button", { name: "Calculate" }).click();
  await expect(page.getByText("Projected monthly income")).toBeVisible();
  await page.getByRole("link", { name: "Apply for this plan" }).click();

  // 2. Applying needs an account: sign in redirects, then on to sign-up, keeping the plan.
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(/\/signup\?next=/);
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
  const email = `e2e.buyer.${Date.now()}@mail.example`;
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Annuity2026x");
  await page.getByLabel("Confirm password").fill("Annuity2026x");
  await page.getByRole("button", { name: "Create account" }).click();

  // 3. The application arrives pre-filled from the quote.
  await expect(page).toHaveURL(/\/buy\?/);
  await expect(page.getByLabel("Lump sum (₦)")).toHaveValue("5,000,000");
  await page.getByLabel("Full name (as on your NIN record)").fill("Adaora Test-Buyer");
  await page.getByLabel("Date of birth").fill("1981-06-01");
  await page.getByLabel("Mobile number").fill("08031234567");
  // A fresh NIN per run: one NIN can only ever open one customer profile.
  await page.getByLabel("NIN", { exact: true }).fill(String(Date.now()).slice(-11).padStart(11, "1"));
  await page.getByLabel("Street address").fill("12 Admiralty Way");
  await page.getByLabel("City or town").fill("Lekki");
  await page.getByLabel("State", { exact: true }).selectOption("Lagos");
  await page.getByLabel("Full name", { exact: true }).fill("Chidi Test-Buyer");
  await page.locator("#beneficiary1Relationship").selectOption("Spouse");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "See my confirmed price" }).click();

  // 4. The confirmed price, re-calculated on the server from the verified date of birth.
  await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Quoted", { exact: true })).toBeVisible();
  await expect(page.getByText("Your confirmed price")).toBeVisible();
  await page.getByRole("button", { name: "Accept quote and continue to payment" }).click();

  // 5. Mock checkout: a declined card first, then a successful payment.
  await expect(page.getByText("Pending payment", { exact: true })).toBeVisible();
  await expect(page.getByText("Amount due today: ₦5,050,000.00")).toBeVisible();
  await page.getByRole("button", { name: "Simulate a declined payment" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "declined" })).toBeVisible();

  await page.getByRole("button", { name: "Pay ₦5,050,000.00" }).click();
  await expect(page.getByText("Active (accumulating)", { exact: true })).toBeVisible();
  await expect(page.getByText("Your policy is active.")).toBeVisible();

  // 6. The dashboard lists it.
  await page.goto("/dashboard");
  await expect(page.getByText("Active (accumulating)")).toBeVisible();
});

test("a customer cannot open another customer's policy", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("adaeze.nwosu@mail.example");
  await page.getByLabel("Password").fill(process.env.SEED_USER_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // A well-formed id that is not hers gets the same "not found" as one that does not exist.
  // (The page streams, so the HTTP status is already sent when the check runs; what matters
  // is that nothing about the policy is shown.)
  await page.goto("/policies/0190a0c0-0000-7000-8000-000000000000");
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.getByText(/Policy LCA-/)).toHaveCount(0);
});
