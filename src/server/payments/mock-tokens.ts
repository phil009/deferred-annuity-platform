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
