import { describe, expect, test } from "vitest";
import de from "../de.json";
import en from "../en.json";

describe("auth.inviteOnlyHint", () => {
  test("is present in DE and EN", () => {
    expect(de.auth.inviteOnlyHint).toMatch(/\S/);
    expect(en.auth.inviteOnlyHint).toMatch(/\S/);
  });
});
