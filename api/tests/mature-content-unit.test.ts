import { describe, expect, it } from "vitest";
import { dateOfBirthSchema, isAdult } from "@bluelearn/schemas";

const today = new Date("2026-09-17T00:00:00Z");
describe("age validation", () => {
  it.each([
    ["2008-09-17", true],
    ["2008-09-18", false],
    ["2008-09-16", true],
    ["2009-01-01", false],
    ["2000-01-01", true],
    ["2027-01-01", false],
    ["2000-02-30", false],
    ["bad-date", false],
  ])("checks %s at the birthday boundary", (birthDate, expected) => {
    expect(isAdult(birthDate, today)).toBe(expected);
  });
  it("handles leap-day birthdays without rolling February 29 into February 28", () => {
    expect(isAdult("2008-02-29", new Date("2026-02-28T23:59:59Z"))).toBe(false);
    expect(isAdult("2008-02-29", new Date("2026-03-01T00:00:00Z"))).toBe(true);
  });
  it("rejects invalid and future dates", () => {
    for (const date of ["9999-01-01", "2001-02-29", "", "2000-13-01"]) {
      expect(dateOfBirthSchema.safeParse(date).success).toBe(false);
    }
  });
});
