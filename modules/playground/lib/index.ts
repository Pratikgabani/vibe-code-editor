import { TemplateFile, TemplateFolder } from "./path-to-json";
import {
  formatFileName,
  getFolderByPath,
  parseProjectPathSegments,
} from "./path-utils";

export function findFilePath(
  file: TemplateFile,
  folder: TemplateFolder,
  pathSoFar: string[] = []
): string | null {
  const targetName = formatFileName(file.filename, file.fileExtension);
  for (const item of folder.items) {
    if ("folderName" in item) {
      const res = findFilePath(file, item, [...pathSoFar, item.folderName]);
      if (res) return res;
    } else {
      if (formatFileName(item.filename, item.fileExtension) === targetName) {
        return [...pathSoFar, targetName].join("/");
      }
    }
  }
  return null;
}


export async function longPoll<T>(
  url: string,
  options: RequestInit,
  checkCondition: (response: T) => boolean,
  interval: number = 1000, // Poll every 1 second
  timeout: number = 10000 // Timeout after 10 seconds
): Promise<T> {
  const startTime = Date.now();

  while (true) {
    try {
      const response = await fetch(url, options);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data: T = await response.json();

      // Check if the condition is met
      if (checkCondition(data)) {
        return data;
      }

      // Check if the timeout has been reached
      if (Date.now() - startTime >= timeout) {
        throw new Error("Long polling timed out");
      }

      // Wait for the specified interval before the next poll
      await new Promise((resolve) => setTimeout(resolve, interval));
    } catch (error) {
      console.error("Error during long polling:", error);
      throw error;
    }
  }
}

/**
 * Generates a canonical relative file ID (e.g. "src/components/App.tsx" or "Dockerfile")
 * from an explicit parent/file path or by locating the file in rootFolder.
 */
export const generateFileId = (
  file: TemplateFile,
  rootFolder: TemplateFolder,
  explicitPath?: string
): string => {
  if (explicitPath) {
    return parseProjectPathSegments(explicitPath, { allowEmpty: false }).join("/");
  }
  const found = findFilePath(file, rootFolder);
  if (found) {
    return parseProjectPathSegments(found, { allowEmpty: false }).join("/");
  }
  return formatFileName(file.filename, file.fileExtension);
};

/**
 * Updates a file's content inside a cloned TemplateFolder using its exact canonical relative path.
 * Matches along folder segments so same-named files in other directories are untouched.
 */
export function updateFileContentInTreeByPath(
  rootFolder: TemplateFolder,
  filePath: string,
  content: string
): { updatedTree: TemplateFolder; updated: boolean } {
  let normalizedParts: string[];
  try {
    normalizedParts = parseProjectPathSegments(filePath, { allowEmpty: false });
  } catch {
    return { updatedTree: rootFolder, updated: false };
  }

  const clonedRoot = JSON.parse(JSON.stringify(rootFolder)) as TemplateFolder;
  const folderPath = normalizedParts.slice(0, -1).join("/");
  const targetLeafName = normalizedParts[normalizedParts.length - 1];

  let currentFolder: TemplateFolder;
  try {
    currentFolder = getFolderByPath(clonedRoot, folderPath);
  } catch {
    return { updatedTree: rootFolder, updated: false };
  }

  let matched = false;
  currentFolder.items = currentFolder.items.map((item) => {
    if ("filename" in item) {
      const itemFullName = formatFileName(item.filename, item.fileExtension);
      if (itemFullName === targetLeafName) {
        matched = true;
        return { ...item, content };
      }
    }
    return item;
  });

  return {
    updatedTree: matched ? clonedRoot : rootFolder,
    updated: matched,
  };
}