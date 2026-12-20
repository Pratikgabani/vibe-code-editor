import { formatFileName } from "@/modules/playground/lib/path-utils";

interface TemplateItem {
  filename?: string;
  fileExtension?: string;
  content?: string;
  folderName?: string;
  items?: TemplateItem[];
}

interface WebContainerFile {
  file: {
    contents: string;
  };
}

interface WebContainerDirectory {
  directory: {
    [key: string]: WebContainerFile | WebContainerDirectory;
  };
}

type WebContainerFileSystem = Record<string, WebContainerFile | WebContainerDirectory>;

export function transformToWebContainerFormat(template: {
  folderName: string;
  items: TemplateItem[];
}): WebContainerFileSystem {
  function resolveKey(item: TemplateItem): string | null {
    if ("folderName" in item && typeof item.folderName === "string" && item.folderName.trim()) {
      return item.folderName.trim();
    }
    const fileName = formatFileName(item.filename ?? "", item.fileExtension ?? "");
    return fileName || null;
  }

  function processItem(item: TemplateItem): WebContainerFile | WebContainerDirectory {
    if (item.folderName && Array.isArray(item.items)) {
      const directoryContents: WebContainerFileSystem = {};

      for (const subItem of item.items) {
        const key = resolveKey(subItem);
        if (key) {
          directoryContents[key] = processItem(subItem);
        }
      }

      return {
        directory: directoryContents,
      };
    }

    return {
      file: {
        contents: item.content ?? "",
      },
    };
  }

  const result: WebContainerFileSystem = {};

  for (const item of template.items) {
    const key = resolveKey(item);
    if (key) {
      result[key] = processItem(item);
    }
  }

  return result;
}
