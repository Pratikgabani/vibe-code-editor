import type { Project } from "../types";

export type DashboardSortOption = "updated" | "created" | "name";
export type DashboardViewMode = "grid" | "list";

export interface DashboardFilterOptions {
  searchQuery: string;
  template: string; // "ALL" or template key
  starredOnly: boolean;
  sortBy: DashboardSortOption;
}

export interface DashboardStatsSummary {
  total: number;
  starred: number;
  modifiedLast7Days: number;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function toTimestamp(value: Date | string | number): number {
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Sorts projects newest-modified first without mutating the input array.
 * Dashboard-local helper so shared listOwnedPlaygrounds behavior remains unchanged.
 */
export function sortProjectsByUpdatedDesc<T extends { updatedAt: Date | string }>(
  projects: readonly T[]
): T[] {
  return [...projects].sort((a, b) => toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt));
}

export function getAvailableTemplates(projects: readonly Project[]): string[] {
  const templates = new Set<string>();
  for (const project of projects) {
    if (project.template) {
      templates.add(project.template);
    }
  }
  return Array.from(templates).sort((a, b) => a.localeCompare(b));
}

export function computeDashboardStats(
  projects: readonly Project[],
  nowMs: number = Date.now()
): DashboardStatsSummary {
  const cutoff = nowMs - SEVEN_DAYS_MS;
  let starred = 0;
  let modifiedLast7Days = 0;

  for (const project of projects) {
    if (project.Starmark?.[0]?.isMarked) {
      starred += 1;
    }
    if (toTimestamp(project.updatedAt) >= cutoff) {
      modifiedLast7Days += 1;
    }
  }

  return {
    total: projects.length,
    starred,
    modifiedLast7Days,
  };
}

export function filterAndSortProjects(
  projects: readonly Project[],
  options: DashboardFilterOptions
): Project[] {
  const query = options.searchQuery.trim().toLowerCase();
  const templateFilter = options.template.toUpperCase();

  const filtered = projects.filter((project) => {
    if (options.starredOnly && !project.Starmark?.[0]?.isMarked) {
      return false;
    }
    if (templateFilter !== "ALL" && project.template.toUpperCase() !== templateFilter) {
      return false;
    }
    if (query) {
      const titleMatch = project.title.toLowerCase().includes(query);
      const descMatch = (project.description ?? "").toLowerCase().includes(query);
      const templateMatch = project.template.toLowerCase().includes(query);
      if (!titleMatch && !descMatch && !templateMatch) {
        return false;
      }
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (options.sortBy === "name") {
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    }
    if (options.sortBy === "created") {
      return toTimestamp(b.createdAt) - toTimestamp(a.createdAt);
    }
    return toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt);
  });
}

export function isDashboardSortOption(value: string | null): value is DashboardSortOption {
  return value === "updated" || value === "created" || value === "name";
}
