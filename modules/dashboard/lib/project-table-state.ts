import type { Project } from "../types";

export interface ProjectEditOverlay {
  title: string;
  description: string;
  settled: boolean;
}

export interface ProjectStarOverlay {
  isMarked: boolean;
  settled: boolean;
}

export interface ProjectDeleteOverlay {
  settled: boolean;
}

export interface ProjectDuplicateOverlay {
  project: Project;
  settled: boolean;
}

export interface ProjectTableOverlays {
  deletes: Record<string, ProjectDeleteOverlay>;
  edits: Record<string, ProjectEditOverlay>;
  stars: Record<string, ProjectStarOverlay>;
  duplicates: Record<string, ProjectDuplicateOverlay>;
}

export function createEmptyOverlays(): ProjectTableOverlays {
  return {
    deletes: {},
    edits: {},
    stars: {},
    duplicates: {},
  };
}

/**
 * Applies per-item optimistic overlays on top of authoritative server projects.
 * Deduplicates optimistic duplicates against server IDs so rows never double-render.
 */
export function applyProjectOverlays(
  serverProjects: Project[],
  overlays: ProjectTableOverlays
): Project[] {
  const serverIds = new Set(serverProjects.map((p) => p.id));

  const merged = serverProjects
    .filter((project) => !(project.id in overlays.deletes))
    .map((project) => {
      const edit = overlays.edits[project.id];
      const star = overlays.stars[project.id];

      if (!edit && !star) {
        return project;
      }

      return {
        ...project,
        ...(edit ? { title: edit.title, description: edit.description } : {}),
        ...(star ? { Starmark: [{ isMarked: star.isMarked }] } : {}),
      };
    });

  for (const [id, entry] of Object.entries(overlays.duplicates)) {
    if (serverIds.has(id) || id in overlays.deletes) {
      continue;
    }
    const edit = overlays.edits[id];
    const star = overlays.stars[id];
    merged.push({
      ...entry.project,
      ...(edit ? { title: edit.title, description: edit.description } : {}),
      ...(star ? { Starmark: [{ isMarked: star.isMarked }] } : {}),
    });
  }

  return merged;
}

/**
 * Prunes overlay entries that have settled once a fresh server snapshot arrives,
 * while preserving any overlays for mutations that are still in flight.
 */
export function pruneSettledOverlays(
  overlays: ProjectTableOverlays
): ProjectTableOverlays {
  const keepUnsettled = <T extends { settled: boolean }>(
    record: Record<string, T>
  ): Record<string, T> => {
    const next: Record<string, T> = {};
    for (const [key, value] of Object.entries(record)) {
      if (!value.settled) {
        next[key] = value;
      }
    }
    return next;
  };

  return {
    deletes: keepUnsettled(overlays.deletes),
    edits: keepUnsettled(overlays.edits),
    stars: keepUnsettled(overlays.stars),
    duplicates: keepUnsettled(overlays.duplicates),
  };
}

export function removeOverlayKey<K extends keyof ProjectTableOverlays>(
  overlays: ProjectTableOverlays,
  bucket: K,
  id: string
): ProjectTableOverlays {
  if (!(id in overlays[bucket])) {
    return overlays;
  }
  const nextBucket = { ...overlays[bucket] };
  delete nextBucket[id];
  return {
    ...overlays,
    [bucket]: nextBucket,
  };
}
