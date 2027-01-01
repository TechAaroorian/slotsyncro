import "server-only";

import { db } from "@repo/db";

type EnsurePersonalWorkspaceInput = {
  userId: string;
  userName?: string | null;
};

export type PersonalWorkspaceReference = {
  id: string;
};

function personalWorkspaceName(userName?: string | null) {
  const normalizedName = userName?.trim();
  return normalizedName
    ? `${normalizedName}'s workspace`
    : "Personal workspace";
}

export async function ensurePersonalWorkspace({
  userId,
  userName,
}: EnsurePersonalWorkspaceInput): Promise<PersonalWorkspaceReference> {
  return db.$transaction(async (tx) => {
    const workspace = await tx.workspace.upsert({
      where: { personalOwnerUserId: userId },
      update: {},
      create: {
        name: personalWorkspaceName(userName),
        type: "PERSONAL",
        personalOwnerUserId: userId,
      },
      select: { id: true },
    });

    await tx.workspaceMembership.upsert({
      where: {
        workspaceId_userId: {
          workspaceId: workspace.id,
          userId,
        },
      },
      update: { role: "OWNER" },
      create: {
        workspaceId: workspace.id,
        userId,
        role: "OWNER",
      },
    });

    return workspace;
  });
}
