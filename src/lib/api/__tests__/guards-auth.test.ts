import { describe, expect, test, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

const getUser = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerFromRequest: vi.fn(() => ({
    auth: { getUser },
  })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => null),
}));

import { requireAuth } from "@/lib/api/guards";

describe("requireAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("returns 401 when there is no user", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const result = await requireAuth(new Request("http://localhost"));
    expect(result).toBeInstanceOf(NextResponse);
    expect((result as NextResponse).status).toBe(401);
  });

  test("returns 401 for anonymous users", async () => {
    getUser.mockResolvedValue({
      data: { user: { id: "a", is_anonymous: true } },
      error: null,
    });
    const result = await requireAuth(new Request("http://localhost"));
    expect(result).toBeInstanceOf(NextResponse);
    expect((result as NextResponse).status).toBe(401);
  });

  test("returns the user for registered sessions", async () => {
    const user = { id: "u1", email: "a@b.c", is_anonymous: false };
    getUser.mockResolvedValue({ data: { user }, error: null });
    const result = await requireAuth(new Request("http://localhost"));
    expect(result).toEqual({ user });
  });
});
