/**
 * Test tokens the mock checkout hands back, mirroring how real providers expose test cards.
 * Kept free of Node imports so the checkout page (a client component) can use them.
 */
export const MOCK_TOKENS = {
  success: "tok_mock_success",
  declined: "tok_mock_insufficient_funds",
} as const;

/** What the customer sees for their stored payment method. A real provider returns brand and last 4 digits. */
export function describePaymentMethod(token: string | null): string {
  if (!token) return "None on file";
  if (token === MOCK_TOKENS.success) return "Test card ending 4242";
  if (token === MOCK_TOKENS.declined) return "Test card ending 0002 (always declined)";
  return "Card on file";
}

/** Test bank accounts, as a provider's account-linking page would hand back. */
export const MOCK_PAYOUT_ACCOUNTS = {
  valid: "acct_mock_valid",
  closed: "acct_mock_closed",
} as const;

export function describePayoutAccount(token: string | null): string {
  if (!token) return "None on file";
  if (token === MOCK_PAYOUT_ACCOUNTS.valid) return "Test bank account ending 6789";
  if (token === MOCK_PAYOUT_ACCOUNTS.closed) return "Test bank account ending 0000 (closed)";
  return "Bank account on file";
}
