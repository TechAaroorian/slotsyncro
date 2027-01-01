import { describe, it, expect, vi, beforeEach } from "vitest";
import { db } from "@repo/db";
import { GET } from "./route";

vi.mock("@repo/db", () => ({
  db: {
    $queryRaw: vi.fn(),
  },
}));

describe("GET /api/health", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 when the database is reachable", async () => {
    vi.mocked(db.$queryRaw).mockResolvedValue([{ "?column?": 1 }]);

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.database).toBe("connected");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 503 without leaking error details when the database fails", async () => {
    vi.mocked(db.$queryRaw).mockRejectedValue(
      new Error("postgresql://secret-user:secret-pass@db.internal/prod"),
    );
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.status).toBe("error");
    expect(body.database).toBe("unreachable");
    expect(JSON.stringify(body)).not.toContain("secret-pass");
    consoleSpy.mockRestore();
  });
});
