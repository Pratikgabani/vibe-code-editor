import type { TemplateFile, TemplateFolder } from "./path-to-json";

const UNSAFE_CHAR_RE = /[\\/\0:]/;

/**
 * Formats a TemplateFile name consistently across root, nested folders, tabs, and WebContainer FS.
 * Supports normal files ("App.tsx"), multi-dot files ("app.config.ts"), extensionless files ("Dockerfile"),
 * and dotfiles stored either as { filename: ".env", fileExtension: "" } or { filename: "", fileExtension: "env" }.
 */
export function formatFileName(filename: string, fileExtension?: string): string {
  const cleanName = (filename ?? "").trim();
  const cleanExt = (fileExtension ?? "").trim().replace(/^\.+/, "");

  if (cleanName && cleanExt) {
    return `${cleanName}.${cleanExt}`;
  }
  if (cleanName) {
    return cleanName;
  }
  if (cleanExt) {
    return `.${cleanExt}`;
  }
  return "";
}

/**
 * Validates that a single file or folder name is safe and cannot traverse outside its parent directory.
 */
export function assertSafeSegment(segment: string, label = "Name"): string {
  if (typeof segment !== "string") {
    throw new Error(`${label} must be a string`);
  }
  const trimmed = segment.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    UNSAFE_CHAR_RE.test(trimmed)
  ) {
    throw new Error(`Invalid ${label.toLowerCase()}: "${segment}"`);
  }
  return trimmed;
}

/**
 * Validates file name + extension parts and returns normalized parts and full name.
 */
export function validateFileNameParts(
  filename: string,
  fileExtension: string
): { filename: string; fileExtension: string; fullName: string } {
  if (typeof filename !== "string" || typeof fileExtension !== "string") {
    throw new Error("Filename and extension must be strings");
  }

  const rawName = filename.trim();
  const rawExt = fileExtension.trim().replace(/^\.+/, "");

  if (
    (rawName && (UNSAFE_CHAR_RE.test(rawName) || rawName === "..")) ||
    (rawExt && (UNSAFE_CHAR_RE.test(rawExt) || rawExt === ".."))
  ) {
    throw new Error("Filename contains invalid path characters");
  }

  const fullName = formatFileName(rawName, rawExt);
  assertSafeSegment(fullName, "File name");

  return {
    filename: rawName,
    fileExtension: rawExt,
    fullName,
  };
}

/**
 * Parses and validates a logical project-relative path (forward-slash separated).
 * Rejects leading/trailing slashes, empty/duplicate slashes, backslashes, drive colons, "." and "..".
 */
export function parseProjectPathSegments(
  rawPath: string,
  options: { allowEmpty?: boolean } = {}
): string[] {
  if (typeof rawPath !== "string") {
    throw new Error("Project path must be a string");
  }

  const trimmed = rawPath.trim();
  if (!trimmed) {
    if (options.allowEmpty) return [];
    throw new Error("Project path cannot be empty");
  }

  if (
    trimmed.startsWith("/") ||
    trimmed.endsWith("/") ||
    trimmed.includes("//") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.includes(":")
  ) {
    throw new Error(`Invalid project path: "${rawPath}"`);
  }

  const segments = trimmed.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") {
      throw new Error(`Unsafe project path segment in: "${rawPath}"`);
    }
  }

  return segments;
}

/**
 * Joins validated path segments into a canonical logical path (e.g., "src/components/App.tsx").
 */
export function joinProjectPath(...parts: Array<string | undefined | null>): string {
  const collected: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    const segments = parseProjectPathSegments(part, { allowEmpty: true });
    collected.push(...segments);
  }
  return collected.join("/");
}

/**
 * Computes canonical relative path for a file inside a given parent folder path.
 */
export function buildCanonicalFilePath(
  parentPath: string,
  filename: string,
  fileExtension?: string
): string {
  const parentSegments = parseProjectPathSegments(parentPath, { allowEmpty: true });
  const fileFullName = formatFileName(filename, fileExtension);
  assertSafeSegment(fileFullName, "File name");
  return [...parentSegments, fileFullName].join("/");
}

/**
 * Traverses rootFolder strictly along parentPath segments; throws if any folder is missing.
 */
export function getFolderByPath(
  rootFolder: TemplateFolder,
  parentPath: string
): TemplateFolder {
  const segments = parseProjectPathSegments(parentPath, { allowEmpty: true });
  let currentFolder = rootFolder;

  for (const segment of segments) {
    const nextFolder = currentFolder.items.find(
      (item): item is TemplateFolder =>
        "folderName" in item && item.folderName === segment
    );
    if (!nextFolder) {
      throw new Error(`Folder not found at path: "${parentPath}"`);
    }
    currentFolder = nextFolder;
  }

  return currentFolder;
}

/**
 * Finds a file strictly by its canonical relative path inside a TemplateFolder.
 */
export function findFileByCanonicalPath(
  rootFolder: TemplateFolder,
  canonicalPath: string
): TemplateFile | null {
  let segments: string[];
  try {
    segments = parseProjectPathSegments(canonicalPath, { allowEmpty: false });
  } catch {
    return null;
  }

  const folderPath = segments.slice(0, -1).join("/");
  const leafName = segments[segments.length - 1];

  let folder: TemplateFolder;
  try {
    folder = getFolderByPath(rootFolder, folderPath);
  } catch {
    return null;
  }

  const match = folder.items.find(
    (item): item is TemplateFile =>
      "filename" in item &&
      formatFileName(item.filename, item.fileExtension) === leafName
  );
  return match ?? null;
}

/**
 * Checks whether a sibling entry (file or folder) with targetName already exists inside parentFolder.
 */
export function hasSiblingNameConflict(
  parentFolder: TemplateFolder,
  targetName: string,
  ignoreEntry?: { type: "file"; filename: string; fileExtension: string } | { type: "folder"; folderName: string }
): boolean {
  return parentFolder.items.some((item) => {
    if ("folderName" in item) {
      if (
        ignoreEntry?.type === "folder" &&
        item.folderName === ignoreEntry.folderName
      ) {
        return false;
      }
      return item.folderName === targetName;
    }

    const itemFullName = formatFileName(item.filename, item.fileExtension);
    if (
      ignoreEntry?.type === "file" &&
      item.filename === ignoreEntry.filename &&
      item.fileExtension === ignoreEntry.fileExtension
    ) {
      return false;
    }
    return itemFullName === targetName;
  });
}

export function isPathWithinFolder(filePath: string, folderPath: string): boolean {
  return filePath === folderPath || filePath.startsWith(`${folderPath}/`);
}

export function rewritePathPrefix(
  filePath: string,
  oldFolderPath: string,
  newFolderPath: string
): string {
  if (filePath === oldFolderPath) {
    return newFolderPath;
  }
  if (filePath.startsWith(`${oldFolderPath}/`)) {
    return `${newFolderPath}${filePath.slice(oldFolderPath.length)}`;
  }
  return filePath;
}

/**
 * Creates a non-reentrant FIFO async operation queue where failures never block subsequent tasks.
 */
export function createAsyncOperationQueue() {
  let tail: Promise<void> = Promise.resolve();

  return {
    enqueue<T>(operation: () => Promise<T>): Promise<T> {
      const next = tail.then(operation, operation);
      tail = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };
}
