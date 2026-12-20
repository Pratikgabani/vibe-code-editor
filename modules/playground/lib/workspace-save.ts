import { findFilePath, updateFileContentInTreeByPath } from "@/modules/playground/lib";
import { findFileByCanonicalPath, formatFileName } from "@/modules/playground/lib/path-utils";
import type { OpenFile } from "@/modules/playground/hooks/useFileExplorer";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";

export interface PreparedSaveBatch {
  updatedTree: TemplateFolder;
  filesToSync: Array<{ id: string; filePath: string; content: string; label: string }>;
  missingFiles: Array<{ id: string; label: string }>;
}

/**
 * Resolves exact canonical paths for target open files and applies all content snapshots
 * into a single cloned TemplateFolder so Save All performs one atomic database write.
 * Prefers canonical file.id first (supporting duplicate names in different folders), with
 * findFilePath fallback for backward compatibility.
 */
export function buildSaveBatchTree(
  templateData: TemplateFolder,
  targetFiles: OpenFile[]
): PreparedSaveBatch {
  let workingTree = templateData;
  const filesToSync: PreparedSaveBatch["filesToSync"] = [];
  const missingFiles: PreparedSaveBatch["missingFiles"] = [];

  for (const file of targetFiles) {
    const label = formatFileName(file.filename, file.fileExtension);
    let filePath: string | null = null;

    if (file.id && findFileByCanonicalPath(workingTree, file.id)) {
      filePath = file.id;
    } else {
      filePath = findFilePath(file, workingTree);
    }

    if (!filePath) {
      missingFiles.push({ id: file.id, label });
      continue;
    }

    const { updatedTree, updated } = updateFileContentInTreeByPath(
      workingTree,
      filePath,
      file.content
    );

    if (!updated) {
      missingFiles.push({ id: file.id, label });
      continue;
    }

    workingTree = updatedTree;
    filesToSync.push({
      id: file.id,
      filePath,
      content: file.content,
      label,
    });
  }

  return { updatedTree: workingTree, filesToSync, missingFiles };
}
