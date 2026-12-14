/**
 * Test tokens the mock checkout hands back, mirroring how real providers expose test cards.
 * Kept free of Node imports so the checkout page (a client component) can use them.
 */
export const MOCK_TOKENS = {
  success: "tok_mock_success",
  declined: "tok_mock_insufficient_funds",
} as const;
