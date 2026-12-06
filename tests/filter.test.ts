import { describe, expect, it } from "vitest";
import { checkText } from "../src/lib/filter";

describe("contact filter", () => {
  it("blocks phone-shaped numbers", () => {
    for (const t of ["call me 555-123-4567", "(555) 123-4567", "+1 555 123 4567", "555.123.4567", "text me 5551234567", "my number is 15551234567", "5551234567 text me"])
      expect(checkText(t), t).toMatchObject({ ok: false, category: "contact" });
  });
  it("lets other 10-digit numbers through", () => {
    for (const t of ["the answer is 1234567890", "order id 9876543210", "2^31 = 2147483648", "timestamp 1733400000", "isbn 0306406152"])
      expect(checkText(t).ok, t).toBe(true);
  });
});
