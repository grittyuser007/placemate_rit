import { afterEach, describe, expect, test, vi } from "vitest";
import { apiFetch } from "./api";

describe("apiFetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("returns parsed data on success", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true, message: "success" }),
      })
    );

    const out = await apiFetch("/health");
    expect(out).toEqual({ ok: true, message: "success" });
  });

  test("throws backend message on failed response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ message: "Invalid credentials" }),
      })
    );

    await expect(apiFetch("/auth/login", { method: "POST", body: {} })).rejects.toThrow(
      "Invalid credentials"
    );
  });

  test("throws connection error when backend is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    await expect(apiFetch("/health")).rejects.toThrow(
      "Cannot connect to backend. Start backend server on port 5000."
    );
  });
});
