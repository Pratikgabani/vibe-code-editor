import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { currentUser } from "@/modules/auth/actions";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";

export const ALLOWED_TEMPLATES = [
  "REACT",
  "NEXTJS",
  "EXPRESS",
  "VUE",
  "HONO",
  "ANGULAR",
] as const;

export type AllowedTemplate = (typeof ALLOWED_TEMPLATES)[number];

export class AuthError extends Error {
  readonly status = 401;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "AuthError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends Error {
  readonly status = 404;
  constructor(message = "Playground not found") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends Error {
  readonly status = 400;
  constructor(message = "Invalid input") {
    super(message);
    this.name = "ValidationError";
  }
}

export function isAccessControlError(
  error: unknown
): error is AuthError | ForbiddenError | NotFoundError | ValidationError {
  return (
    error instanceof AuthError ||
    error instanceof ForbiddenError ||
    error instanceof NotFoundError ||
    error instanceof ValidationError
  );
}

/**
 * Ensures the caller has an authenticated session with a valid user ID.
 */
export async function requireAuthenticatedUser() {
  const user = await currentUser();
  if (!user || typeof user.id !== "string" || user.id.trim().length === 0) {
    throw new AuthError("Unauthorized");
  }
  return { ...user, id: user.id };
}

/**
 * Validates that an identifier is a non-empty trimmed string.
 */
export function requireNonEmptyId(value: unknown, label = "Playground ID"): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ValidationError(`${label} is required`);
  }
  return value.trim();
}

/**
 * Fetches a playground and verifies it exists and belongs to the given userId.
 */
export async function requireOwnedPlayground(playgroundId: unknown, userId: string) {
  const id = requireNonEmptyId(playgroundId, "Playground ID");

  const playground = await db.playground.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      title: true,
      description: true,
      template: true,
    },
  });

  if (!playground) {
    throw new NotFoundError("Playground not found");
  }

  if (playground.userId !== userId) {
    throw new ForbiddenError("Forbidden");
  }

  return playground;
}

/**
 * Validates and normalizes create-playground input without allowing extra fields.
 */
export function validateCreatePlaygroundInput(data: unknown): {
  title: string;
  description?: string;
  template: AllowedTemplate;
} {
  if (!data || typeof data !== "object") {
    throw new ValidationError("Invalid playground payload");
  }

  const record = data as Record<string, unknown>;
  if (typeof record.title !== "string" || record.title.trim().length === 0) {
    throw new ValidationError("Project title is required");
  }
  const title = record.title.trim();
  if (title.length > 200) {
    throw new ValidationError("Project title must be 200 characters or fewer");
  }

  if (
    typeof record.template !== "string" ||
    !ALLOWED_TEMPLATES.includes(record.template as AllowedTemplate)
  ) {
    throw new ValidationError("Invalid template type");
  }

  let description: string | undefined;
  if (record.description !== undefined && record.description !== null) {
    if (typeof record.description !== "string") {
      throw new ValidationError("Description must be a string");
    }
    const trimmed = record.description.trim();
    if (trimmed.length > 1000) {
      throw new ValidationError("Description must be 1000 characters or fewer");
    }
    description = trimmed;
  }

  return {
    title,
    description,
    template: record.template as AllowedTemplate,
  };
}

/**
 * Validates and normalizes edit-playground input to explicit allowlisted fields.
 */
export function validateEditPlaygroundInput(data: unknown): {
  title: string;
  description?: string;
} {
  if (!data || typeof data !== "object") {
    throw new ValidationError("Invalid edit payload");
  }

  const record = data as Record<string, unknown>;
  if (typeof record.title !== "string" || record.title.trim().length === 0) {
    throw new ValidationError("Project title is required");
  }
  const title = record.title.trim();
  if (title.length > 200) {
    throw new ValidationError("Project title must be 200 characters or fewer");
  }

  let description: string | undefined;
  if (record.description !== undefined && record.description !== null) {
    if (typeof record.description !== "string") {
      throw new ValidationError("Description must be a string");
    }
    const trimmed = record.description.trim();
    if (trimmed.length > 1000) {
      throw new ValidationError("Description must be 1000 characters or fewer");
    }
    description = trimmed;
  }

  return { title, description };
}

/**
 * Validates a serialized TemplateFolder tree before persisting it to MongoDB.
 */
export function validateTemplateFolderInput(data: unknown): TemplateFolder {
  if (!data || typeof data !== "object") {
    throw new ValidationError("Invalid template folder payload");
  }

  const record = data as Record<string, unknown>;
  if (typeof record.folderName !== "string" || !Array.isArray(record.items)) {
    throw new ValidationError("Template folder must include folderName and items");
  }

  return data as TemplateFolder;
}

async function fetchOwnedPlaygrounds(userId: string) {
  return db.playground.findMany({
    where: { userId },
    include: {
      user: true,
      Starmark: {
        where: { userId },
        select: { isMarked: true },
      },
    },
  });
}

export const listOwnedPlaygrounds =
  typeof cache === "function"
    ? cache(fetchOwnedPlaygrounds)
    : fetchOwnedPlaygrounds;

export async function createOwnedPlayground(userId: string, data: unknown) {
  const validated = validateCreatePlaygroundInput(data);
  return db.playground.create({
    data: {
      title: validated.title,
      description: validated.description,
      template: validated.template,
      userId,
    },
  });
}

export async function updateOwnedPlayground(
  playgroundId: string,
  userId: string,
  data: unknown
) {
  const owned = await requireOwnedPlayground(playgroundId, userId);
  const validated = validateEditPlaygroundInput(data);
  return db.playground.update({
    where: { id: owned.id },
    data: {
      title: validated.title,
      description: validated.description,
    },
  });
}

export async function deleteOwnedPlayground(playgroundId: string, userId: string) {
  const owned = await requireOwnedPlayground(playgroundId, userId);
  return db.playground.delete({
    where: { id: owned.id },
  });
}

function cloneTemplateContent(value: unknown): Prisma.InputJsonValue | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === "string") {
    if (value.trim().length === 0) {
      return null;
    }
    try {
      const parsed = JSON.parse(value);
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        Object.keys(parsed as Record<string, unknown>).length === 0
      ) {
        return null;
      }
      return JSON.stringify(parsed);
    } catch {
      return value;
    }
  }

  if (typeof value === "object") {
    const cloned = JSON.parse(JSON.stringify(value)) as unknown;
    if (
      cloned &&
      typeof cloned === "object" &&
      !Array.isArray(cloned) &&
      Object.keys(cloned as Record<string, unknown>).length === 0
    ) {
      return null;
    }
    return cloned as Prisma.InputJsonValue;
  }

  return value as Prisma.InputJsonValue;
}

/**
 * Duplicates a playground and its saved TemplateFile structure atomically inside a transaction.
 */
export async function duplicateOwnedPlayground(
  playgroundId: string,
  userId: string,
  titleSuffix = " (copy)"
) {
  const owned = await requireOwnedPlayground(playgroundId, userId);

  return db.$transaction(async (tx) => {
    const original = await tx.playground.findFirst({
      where: { id: owned.id, userId },
      include: { templateFile: true },
    });

    if (!original) {
      throw new NotFoundError("Playground not found");
    }

    const duplicatedPlayground = await tx.playground.create({
      data: {
        title: `${original.title}${titleSuffix}`,
        description: original.description,
        template: original.template,
        userId,
      },
    });

    const clonedContents = original.templateFile
      .map((file) => cloneTemplateContent(file.content))
      .filter((content): content is Prisma.InputJsonValue => content !== null);

    if (clonedContents.length > 0) {
      await tx.templateFile.create({
        data: {
          playgroundId: duplicatedPlayground.id,
          content: clonedContents[0],
        },
      });
    }

    return duplicatedPlayground;
  });
}

export async function toggleOwnedPlaygroundStar(
  playgroundId: string,
  userId: string,
  isChecked: boolean
): Promise<{ success: boolean; isMarked?: boolean; error?: string }> {
  if (typeof isChecked !== "boolean") {
    throw new ValidationError("isChecked must be a boolean");
  }
  const owned = await requireOwnedPlayground(playgroundId, userId);

  if (isChecked) {
    await db.starmark.upsert({
      where: {
        userId_playgroundId: {
          playgroundId: owned.id,
          userId,
        },
      },
      create: {
        playgroundId: owned.id,
        userId,
        isMarked: true,
      },
      update: {
        isMarked: true,
      },
    });
  } else {
    await db.starmark.deleteMany({
      where: {
        playgroundId: owned.id,
        userId,
      },
    });
  }

  return { success: true, isMarked: isChecked };
}
