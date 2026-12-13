import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/utils/logger", () => ({
  log: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import { serverError } from "@/lib/api/server-error";
import { log } from "@/lib/utils/logger";

describe("serverError", () => {
  test("returns generic body and logs detail", async () => {
    const res = serverError("test-route", new Error("secret db detail"), 502);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ error: "Internal error" });
    expect(log.error).toHaveBeenCalledWith("[test-route]", "secret db detail");
  });
});
