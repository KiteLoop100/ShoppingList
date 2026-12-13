import { describe, expect, test } from "vitest";
import {
  decideRoute,
  isPublicPath,
  sanitizeNextPath,
} from "@/lib/auth/route-gate";

describe("isPublicPath", () => {
  test("allows locale login and privacy", () => {
    expect(isPublicPath("/de/login")).toBe(true);
    expect(isPublicPath("/en/privacy")).toBe(true);
    expect(isPublicPath("/de/login/")).toBe(true);
  });

  test("rejects app pages", () => {
    expect(isPublicPath("/de")).toBe(false);
    expect(isPublicPath("/de/settings")).toBe(false);
    expect(isPublicPath("/login")).toBe(false);
  });
});

describe("sanitizeNextPath", () => {
  test("keeps relative paths", () => {
    expect(sanitizeNextPath("/de/settings")).toBe("/de/settings");
  });

  test("rejects open redirects", () => {
    expect(sanitizeNextPath("//evil.com")).toBe("/");
    expect(sanitizeNextPath("https://evil.com")).toBe("/");
    expect(sanitizeNextPath("")).toBe("/");
    expect(sanitizeNextPath(null)).toBe("/");
  });
});

describe("decideRoute", () => {
  const registered = { email: "a@b.c", is_anonymous: false };
  const anonymous = { email: null, is_anonymous: true };

  test("allows public paths without a user", () => {
    expect(decideRoute({ pathname: "/de/login", user: null })).toEqual({
      action: "allow",
    });
    expect(decideRoute({ pathname: "/en/privacy", user: null })).toEqual({
      action: "allow",
    });
  });

  test("redirects unauthenticated users to login with next", () => {
    expect(decideRoute({ pathname: "/de/settings", user: null })).toEqual({
      action: "redirectToLogin",
      next: "/de/settings",
    });
  });

  test("treats anonymous users like logged-out", () => {
    expect(decideRoute({ pathname: "/de", user: anonymous })).toEqual({
      action: "redirectToLogin",
      next: "/de",
    });
  });

  test("allows registered users on app pages", () => {
    expect(decideRoute({ pathname: "/de", user: registered })).toEqual({
      action: "allow",
    });
  });

  test("sends registered users away from login", () => {
    expect(decideRoute({ pathname: "/de/login", user: registered })).toEqual({
      action: "redirectHome",
    });
  });

  test("allows through on transient auth errors", () => {
    expect(
      decideRoute({
        pathname: "/de",
        user: null,
        authError: { name: "AuthRetryableFetchError" },
      }),
    ).toEqual({ action: "allow" });

    expect(
      decideRoute({
        pathname: "/de",
        user: null,
        authError: { status: 503, message: "unavailable" },
      }),
    ).toEqual({ action: "allow" });
  });
});
