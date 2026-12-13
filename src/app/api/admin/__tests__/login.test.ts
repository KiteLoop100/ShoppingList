import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/api/rate-limit", () => ({
  loginRateLimit: { fake: true },
  checkRateLimit: vi.fn(),
  getIdentifier: vi.fn(() => "test-ip"),
}));

vi.mock("@/lib/api/admin-token", () => ({
  signAdminToken: vi.fn(() => "signed-token"),
}));

import { POST } from "../login/route";
import { checkRateLimit, loginRateLimit } from "@/lib/api/rate-limit";

describe("POST /api/admin/login", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(checkRateLimit).mockResolvedValue(null);
    process.env.ADMIN_SESSION_SECRET = "a".repeat(64);
    process.env.ADMIN_PASSWORD = "correct-horse";
    // Ensure the mocked limiter appears configured (non-null)
    Object.assign(loginRateLimit as object, { fake: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function req(password: string) {
    return new NextRequest("http://localhost/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
  }

  test("accepts the correct password", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const res = await POST(req("correct-horse"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  test("rejects wrong password with 401", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const res = await POST(req("wrong"));
    expect(res.status).toBe(401);
  });

  test("returns 429 when rate limited", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.mocked(checkRateLimit).mockResolvedValue(
      NextResponse.json({ error: "Rate limit exceeded. Try again later." }, { status: 429 }),
    );
    const res = await POST(req("correct-horse"));
    expect(res.status).toBe(429);
  });
});
