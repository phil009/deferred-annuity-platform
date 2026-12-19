import { expect, test, type Page } from "@playwright/test";

const password = process.env.SEED_USER_PASSWORD!;

async function signIn(page: Page, email: string, pw = password) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(pw);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("authentication and role-based access", () => {
  test("a new visitor can sign up and lands on the customer dashboard", async ({ page }) => {
    const email = `e2e.${Date.now()}@mail.example`;
    await page.goto("/signup");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("Annuity2026x");
    await page.getByLabel("Confirm password").fill("Annuity2026x");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText("You have no policies yet.")).toBeVisible();
    await expect(page.getByText(email)).toBeVisible(); // shown in the header
  });

  test("a customer cannot open the operations or admin areas", async ({ page }) => {
    await signIn(page, "adaeze.nwosu@mail.example");
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto("/ops");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/forbidden$/);

    const res = await page.request.get("/api/me");
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ role: "CUSTOMER" });
  });

  test("an operations officer lands on operations and cannot open admin", async ({ page }) => {
    await signIn(page, "ngozi.okafor@lifecore.example");
    await expect(page).toHaveURL(/\/ops$/);

    await page.goto("/admin");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/forbidden$/);
  });

  test("an admin lands on the admin page and sees the user list", async ({ page }) => {
    await signIn(page, "admin@lifecore.example");
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("cell", { name: "ngozi.okafor@lifecore.example" })).toBeVisible();
  });

  test("wrong credentials show a generic error", async ({ page }) => {
    await signIn(page, "adaeze.nwosu@mail.example", "WrongPassword1");
    // Filter by text: Next.js's route announcer also has role="alert".
    await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password." })).toBeVisible();
  });

  test("sign-in ignores an external redirect target", async ({ page }) => {
    await page.goto("/login?next=https://evil.example/phish");
    await page.getByLabel("Email").fill("adaeze.nwosu@mail.example");
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/dashboard$/);
  });
});
