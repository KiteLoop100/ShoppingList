import { describe, expect, test, vi, beforeEach } from "vitest";
import { NextResponse } from "next/server";

const eq = vi.fn();
const single = vi.fn();
const select = vi.fn(() => ({ eq, single }));
const from = vi.fn(() => ({ select, update: vi.fn(() => ({ eq: vi.fn() })) }));

vi.mock("@/lib/api/rate-limit", () => ({
  generalRateLimit: {},
  checkRateLimit: vi.fn(async () => null),
  getIdentifier: vi.fn(() => "ip"),
}));

vi.mock("@/lib/api/guards", () => ({
  requireAuth: vi.fn(),
  requireSupabaseAdmin: vi.fn(() => ({ from })),
  isAdminRequest: vi.fn(() => false),
}));

vi.mock("@/lib/products/normalize", () => ({ normalizeName: (s: string) => s }));
vi.mock("@/lib/products/find-existing", () => ({ findExistingProduct: vi.fn() }));
vi.mock("@/lib/products/upsert-product", () => ({ upsertProduct: vi.fn() }));
vi.mock("@/lib/products/default-category", () => ({ getDefaultDemandGroupCode: () => "AK" }));

import { POST } from "../route";
import { requireAuth, isAdminRequest } from "@/lib/api/guards";

describe("confirm-photo ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eq.mockReturnValue({ eq, single });
    single.mockResolvedValue({ data: null, error: { message: "not found" } });
    vi.mocked(requireAuth).mockResolvedValue({
      user: { id: "user-1", email: "a@b.c", is_anonymous: false },
    } as never);
    vi.mocked(isAdminRequest).mockReturnValue(false);
  });

  test("scopes lookup by user_id for non-admin", async () => {
    const req = new Request("http://localhost/api/confirm-photo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        upload_id: "11111111-1111-1111-1111-111111111111",
        action: "discard",
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(404);
    expect(eq).toHaveBeenCalledWith("upload_id", "11111111-1111-1111-1111-111111111111");
    expect(eq).toHaveBeenCalledWith("user_id", "user-1");
  });

  test("skips user_id filter for admin", async () => {
    vi.mocked(isAdminRequest).mockReturnValue(true);
    const req = new Request("http://localhost/api/confirm-photo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        upload_id: "11111111-1111-1111-1111-111111111111",
        action: "discard",
      }),
    });
    await POST(req);
    const userIdCalls = eq.mock.calls.filter((c) => c[0] === "user_id");
    expect(userIdCalls).toHaveLength(0);
  });
});
