"use server";

import { db } from "@/lib/db";
import {
  createOwnedPlayground,
  deleteOwnedPlayground,
  duplicateOwnedPlayground,
  isAccessControlError,
  listOwnedPlaygrounds,
  requireAuthenticatedUser,
  requireOwnedPlayground,
  toggleOwnedPlaygroundStar,
  updateOwnedPlayground,
  validateTemplateFolderInput,
} from "@/lib/playground-access";
import { TemplateFolder } from "@/modules/playground/lib/path-to-json";
import { revalidatePath } from "next/cache";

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
    console.error("Error updating starmark:", error);
    return { success: false, error: "Failed to update starmark" };
  }
};

export const createPlayground = async (data: {
  title: string;
  template: "REACT" | "NEXTJS" | "EXPRESS" | "VUE" | "HONO" | "ANGULAR";
  description?: string;
}) => {
  const user = await requireAuthenticatedUser();

  try {
    return await createOwnedPlayground(user.id, data);
  } catch (error) {
    console.error("Error creating playground:", error);
    throw error;
  }
};

export const getAllPlaygroundForUser = async () => {
  const user = await requireAuthenticatedUser();

  try {
    return await listOwnedPlaygrounds(user.id);
  } catch (error) {
    console.error("Error fetching user playgrounds:", error);
    throw error;
  }
};

export const getPlaygroundById = async (id: string) => {
  const user = await requireAuthenticatedUser();
  const owned = await requireOwnedPlayground(id, user.id);

  try {
    const playground = await db.playground.findFirst({
      where: {
        id: owned.id,
        userId: user.id,
      },
      select: {
        title: true,
        templateFile: {
          select: {
            content: true,
          },
        },
      },
    });
    return playground;
  } catch (error) {
    console.error("Error fetching playground by id:", error);
    throw error;
  }
};

export const SaveUpdatedCode = async (playgroundId: string, data: TemplateFolder) => {
  const user = await requireAuthenticatedUser();
  const owned = await requireOwnedPlayground(playgroundId, user.id);
  const validatedFolder = validateTemplateFolderInput(data);

  try {
    const updatedPlayground = await db.templateFile.upsert({
      where: {
        playgroundId: owned.id,
      },
      update: {
        content: JSON.stringify(validatedFolder),
      },
      create: {
        playgroundId: owned.id,
        content: JSON.stringify(validatedFolder),
      },
    });

    return updatedPlayground;
  } catch (error) {
    console.error("SaveUpdatedCode error:", error);
    throw error;
  }
};

export const deleteProjectById = async (id: string) => {
  const user = await requireAuthenticatedUser();

  try {
    await deleteOwnedPlayground(id, user.id);
    revalidatePath("/dashboard");
  } catch (error) {
    console.error("Error deleting project:", error);
    throw error;
  }
};

export const editProjectById = async (
  id: string,
  data: { title: string; description: string }
) => {
  const user = await requireAuthenticatedUser();

  try {
    await updateOwnedPlayground(id, user.id, data);
    revalidatePath("/dashboard");
  } catch (error) {
    console.error("Error editing project:", error);
    throw error;
  }
};

export const duplicateProjectById = async (id: string) => {
  const user = await requireAuthenticatedUser();

  try {
    const duplicatedPlayground = await duplicateOwnedPlayground(id, user.id, " (Copy)");
    revalidatePath("/dashboard");

    return duplicatedPlayground;
  } catch (error) {
    console.error("Error duplicating project:", error);
    throw error;
  }
};
