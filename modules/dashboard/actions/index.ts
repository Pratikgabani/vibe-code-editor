"use server";

import {
  createOwnedPlayground,
  deleteOwnedPlayground,
  duplicateOwnedPlayground,
  isAccessControlError,
  listOwnedPlaygrounds,
  requireAuthenticatedUser,
  toggleOwnedPlaygroundStar,
  updateOwnedPlayground,
} from "@/lib/playground-access";
import { revalidatePath } from "next/cache";

export const getAllPlaygroundForUser = async () => {
  const user = await requireAuthenticatedUser();

  try {
    return await listOwnedPlaygrounds(user.id);
  } catch (error) {
    console.error("Error fetching playgrounds for user:", error);
    throw error;
  }
};

export const createPlayground = async (data: {
  title: string;
  description?: string;
  template: "NEXTJS" | "REACT" | "EXPRESS" | "ANGULAR" | "VUE" | "HONO";
}) => {
  const user = await requireAuthenticatedUser();

  try {
    const playground = await createOwnedPlayground(user.id, data);
    revalidatePath("/dashboard");
    return playground;
  } catch (error) {
    console.error("Error creating playground:", error);
    throw error;
  }
};

export const deletePlaygroundById = async (id: string) => {
  const user = await requireAuthenticatedUser();

  try {
    const playground = await deleteOwnedPlayground(id, user.id);
    revalidatePath("/dashboard");
    return playground;
  } catch (error) {
    console.error("Error deleting playground:", error);
    throw error;
  }
};

export const editPlaygroundById = async (
  id: string,
  data: { title: string; description?: string }
) => {
  const user = await requireAuthenticatedUser();

  try {
    const playground = await updateOwnedPlayground(id, user.id, data);
    revalidatePath("/dashboard");
    return playground;
  } catch (error) {
    console.error("Error editing playground:", error);
    throw error;
  }
};

export const duplicatePlaygroundById = async (id: string) => {
  const user = await requireAuthenticatedUser();

  try {
    const duplicatedPlayground = await duplicateOwnedPlayground(id, user.id, " (copy)");
    revalidatePath("/dashboard");
    return duplicatedPlayground;
  } catch (error) {
    console.error("Error duplicating playground:", error);
    throw error;
  }
};

export const toggleStarMarked = async (
  playgroundId: string,
  isChecked: boolean
): Promise<{ success: boolean; isMarked?: boolean; error?: string }> => {
  const user = await requireAuthenticatedUser();

  try {
    const result = await toggleOwnedPlaygroundStar(playgroundId, user.id, isChecked);
    revalidatePath("/dashboard");
    return result;
  } catch (error) {
    if (isAccessControlError(error)) {
      throw error;
    }
    console.error("Error toggling star mark:", error);
    return { success: false, error: "Failed to toggle star mark" };
  }
};
