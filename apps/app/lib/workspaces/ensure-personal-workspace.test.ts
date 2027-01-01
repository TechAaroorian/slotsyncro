import { beforeEach, describe, expect, it, vi } from "vitest";

const workspaceUpsert = vi.fn();
const membershipUpsert = vi.fn();

vi.mock("@repo/db", () => ({
  db: {
    $transaction: vi.fn(
      async (
        callback: (tx: {
          workspace: { upsert: typeof workspaceUpsert };
          workspaceMembership: { upsert: typeof membershipUpsert };
        }) => Promise<unknown>,
      ) =>
        callback({
          workspace: { upsert: workspaceUpsert },
          workspaceMembership: { upsert: membershipUpsert },
        }),
    ),
  },
}));

import { ensurePersonalWorkspace } from "./ensure-personal-workspace";

describe("ensurePersonalWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    workspaceUpsert.mockResolvedValue({ id: "workspace-123" });
    membershipUpsert.mockResolvedValue({
      workspaceId: "workspace-123",
      userId: "user-123",
      role: "OWNER",
    });
  });

  it("creates or reuses the user's personal workspace and owner membership", async () => {
    const result = await ensurePersonalWorkspace({
      userId: "user-123",
      userName: "  Alex Host  ",
    });

    expect(workspaceUpsert).toHaveBeenCalledWith({
      where: { personalOwnerUserId: "user-123" },
      update: {},
      create: {
        name: "Alex Host's workspace",
        type: "PERSONAL",
        personalOwnerUserId: "user-123",
      },
      select: { id: true },
    });
    expect(membershipUpsert).toHaveBeenCalledWith({
      where: {
        workspaceId_userId: {
          workspaceId: "workspace-123",
          userId: "user-123",
        },
      },
      update: { role: "OWNER" },
      create: {
        workspaceId: "workspace-123",
        userId: "user-123",
        role: "OWNER",
      },
    });
    expect(result).toEqual({ id: "workspace-123" });
  });

  it("uses a neutral name when the user has no display name", async () => {
    await ensurePersonalWorkspace({
      userId: "user-123",
      userName: "   ",
    });

    expect(workspaceUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ name: "Personal workspace" }),
      }),
    );
  });
});
