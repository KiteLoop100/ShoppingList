import { describe, expect, test } from "vitest";
import { validateExternalUrl, isValidExternalUrl } from "@/lib/api/validate-url";

describe("validateExternalUrl", () => {
  test("allows public HTTPS hosts including fc*/fd* domains", () => {
    expect(validateExternalUrl("https://fcbayern.de/path").hostname).toBe("fcbayern.de");
    expect(validateExternalUrl("https://fdp.de").hostname).toBe("fdp.de");
    expect(isValidExternalUrl("https://example.com")).toBe(true);
  });

  test("rejects non-https and localhost", () => {
    expect(() => validateExternalUrl("http://example.com")).toThrow(/https/);
    expect(() => validateExternalUrl("https://localhost/x")).toThrow(/not allowed/);
    expect(() => validateExternalUrl("https://127.0.0.1/x")).toThrow();
  });

  test("rejects private IPv4 ranges including CGNAT and benchmark", () => {
    expect(() => validateExternalUrl("https://10.0.0.1/")).toThrow();
    expect(() => validateExternalUrl("https://192.168.1.1/")).toThrow();
    expect(() => validateExternalUrl("https://100.64.0.1/")).toThrow();
    expect(() => validateExternalUrl("https://198.18.0.1/")).toThrow();
  });

  test("rejects IPv4-mapped IPv6 loopback", () => {
    expect(() => validateExternalUrl("https://[::ffff:127.0.0.1]/")).toThrow();
    expect(() => validateExternalUrl("https://[::ffff:7f00:1]/")).toThrow();
  });

  test("rejects IPv6 ULA literals but not domain names", () => {
    expect(() => validateExternalUrl("https://[fd12::1]/")).toThrow();
    expect(isValidExternalUrl("https://fd-example.example.com")).toBe(true);
  });
});
