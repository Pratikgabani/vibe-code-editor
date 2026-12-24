"use client";

import { Suspense, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { format, formatDistanceToNow } from "date-fns";
import {
  ArrowDown,
  ArrowUpDown,
  LayoutGrid,
  List,
  Search,
  Star,
  X,
} from "lucide-react";
import type { Project } from "../types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SidebarTrigger } from "@/components/ui/sidebar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { toggleStarMarked } from "@/modules/dashboard/actions";
import AddNewButton from "@/modules/dashboard/components/add-new";
import AddRepo from "@/modules/dashboard/components/add-repo";
import EmptyState from "@/modules/dashboard/components/empty-state";
import { DashboardStats } from "@/modules/dashboard/components/dashboard-stats";
import {
  DashboardThemeToggle,
  DashboardUserMenu,
} from "@/modules/dashboard/components/dashboard-user-controls";
import {
  ProjectActionsMenu,
  ProjectCard,
} from "@/modules/dashboard/components/project-card";
import {
  computeDashboardStats,
  filterAndSortProjects,
  getAvailableTemplates,
  isDashboardSortOption,
  type DashboardSortOption,
  type DashboardViewMode,
} from "@/modules/dashboard/lib/dashboard-filters";
import { getFrameworkMeta } from "@/modules/dashboard/lib/framework-meta";
import {
  applyProjectOverlays,
  createEmptyOverlays,
  pruneSettledOverlays,
  removeOverlayKey,
  type ProjectTableOverlays,
} from "../lib/project-table-state";
import { cn } from "@/lib/utils";

interface ProjectTableProps {
  projects: Project[];
  userName?: string | null;
  onUpdateProject?: (
    id: string,
    data: { title: string; description: string }
  ) => Promise<unknown> | void;
  onDeleteProject?: (id: string) => Promise<unknown> | void;
  onDuplicateProject?: (id: string) => Promise<unknown> | void;
  onMarkasFavorite?: (id: string) => Promise<unknown> | void;
}

interface EditProjectData {
  title: string;
  description: string;
}

const SORT_LABELS: Record<DashboardSortOption, string> = {
  updated: "Recently Modified",
  created: "Recently Created",
  name: "Name (A–Z)",
};

function getFirstName(name?: string | null): string | null {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function DashboardWorkspaceInner({
  projects,
  userName,
  onUpdateProject,
  onDeleteProject,
  onDuplicateProject,
}: ProjectTableProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryFilter = searchParams.get("filter");
  const querySort = searchParams.get("sort");

  const [projectListVersion, setProjectListVersion] = useState(projects);
  const [overlays, setOverlays] = useState<ProjectTableOverlays>(createEmptyOverlays);

  // Prune settled optimistic entries whenever a fresh authoritative server snapshot arrives
  if (projectListVersion !== projects) {
    setProjectListVersion(projects);
    setOverlays((current) => pruneSettledOverlays(current));
  }

  // Track URL filter/sort updates so sidebar links drive the toolbar state
  const [lastQueryKey, setLastQueryKey] = useState(`${queryFilter ?? ""}|${querySort ?? ""}`);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState<string>("ALL");
  const [starredOnly, setStarredOnly] = useState<boolean>(queryFilter === "starred");
  const [sortBy, setSortBy] = useState<DashboardSortOption>(
    isDashboardSortOption(querySort) ? querySort : "updated"
  );
  const [viewMode, setViewMode] = useState<DashboardViewMode>("grid");

  const currentQueryKey = `${queryFilter ?? ""}|${querySort ?? ""}`;
  if (lastQueryKey !== currentQueryKey) {
    setLastQueryKey(currentQueryKey);
    setStarredOnly(queryFilter === "starred");
    setSortBy(isDashboardSortOption(querySort) ? querySort : "updated");
  }

  const projectList = useMemo(
    () => applyProjectOverlays(projects, overlays),
    [projects, overlays]
  );

  const stats = useMemo(() => computeDashboardStats(projectList), [projectList]);
  const availableTemplates = useMemo(
    () => getAvailableTemplates(projectList),
    [projectList]
  );

  const visibleProjects = useMemo(
    () =>
      filterAndSortProjects(projectList, {
        searchQuery,
        template: selectedTemplate,
        starredOnly,
        sortBy,
      }),
    [projectList, searchQuery, selectedTemplate, starredOnly, sortBy]
  );

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [editData, setEditData] = useState<EditProjectData>({
    title: "",
    description: "",
  });
  const [isLoading, setIsLoading] = useState(false);
  const [favoriteLoadingIds, setFavoriteLoadingIds] = useState<Set<string>>(
    new Set()
  );

  const firstName = getFirstName(userName);
  const hasActiveFilters =
    Boolean(searchQuery.trim()) || selectedTemplate !== "ALL" || starredOnly;

  const resetFilters = () => {
    setSearchQuery("");
    setSelectedTemplate("ALL");
    setStarredOnly(false);
    setSortBy("updated");
    if (queryFilter || querySort) {
      router.replace("/dashboard", { scroll: false });
    }
  };

  const handleEditClick = (project: Project) => {
    setSelectedProject(project);
    setEditData({
      title: project.title,
      description: project.description || "",
    });
    setEditDialogOpen(true);
  };

  const handleDeleteClick = (project: Project) => {
    setSelectedProject(project);
    setDeleteDialogOpen(true);
  };

  const handleUpdateProject = async () => {
    if (!selectedProject || !onUpdateProject) return;
    const targetId = selectedProject.id;
    const nextEdit = { title: editData.title, description: editData.description };
    setIsLoading(true);
    setOverlays((current) => ({
      ...current,
      edits: {
        ...current.edits,
        [targetId]: { ...nextEdit, settled: false },
      },
    }));

    try {
      await onUpdateProject(targetId, nextEdit);
      setOverlays((current) => {
        const entry = current.edits[targetId];
        if (!entry) return current;
        return {
          ...current,
          edits: {
            ...current.edits,
            [targetId]: { ...entry, settled: true },
          },
        };
      });
      setEditDialogOpen(false);
      router.refresh();
      toast.add({
        title: "Project updated successfully",
        type: "success",
      });
    } catch (error) {
      setOverlays((current) => removeOverlayKey(current, "edits", targetId));
      toast.add({
        title: "Error updating project",
        type: "error",
      });
      console.error("Error updating project:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleMarkasFavorite = async (project: Project) => {
    const targetId = project.id;
    const nextValue = !(project.Starmark?.[0]?.isMarked ?? false);

    setOverlays((current) => ({
      ...current,
      stars: {
        ...current.stars,
        [targetId]: { isMarked: nextValue, settled: false },
      },
    }));
    setFavoriteLoadingIds((prev) => new Set(prev).add(targetId));

    try {
      const result = await toggleStarMarked(targetId, nextValue);
      if (!result.success) {
        throw new Error(result.error ?? "Failed to update favorite");
      }

      setOverlays((current) => {
        const entry = current.stars[targetId];
        if (!entry) return current;
        return {
          ...current,
          stars: {
            ...current.stars,
            [targetId]: { ...entry, settled: true },
          },
        };
      });
      router.refresh();
      toast.add({
        title: nextValue ? "Added to favorites" : "Removed from favorites",
        type: "success",
      });
    } catch (error) {
      setOverlays((current) => removeOverlayKey(current, "stars", targetId));
      console.error("Error toggling favorite:", error);
      toast.add({
        title: "Error updating favorite",
        type: "error",
      });
    } finally {
      setFavoriteLoadingIds((prev) => {
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
    }
  };

  const handleDeleteProject = async () => {
    if (!selectedProject || !onDeleteProject) return;
    const targetId = selectedProject.id;
    setOverlays((current) => ({
      ...current,
      deletes: {
        ...current.deletes,
        [targetId]: { settled: false },
      },
    }));
    setDeleteDialogOpen(false);
    setSelectedProject(null);
    setIsLoading(true);

    try {
      await onDeleteProject(targetId);
      setOverlays((current) => {
        const entry = current.deletes[targetId];
        if (!entry) return current;
        return {
          ...current,
          deletes: {
            ...current.deletes,
            [targetId]: { settled: true },
          },
        };
      });
      router.refresh();
      toast.add({
        title: "Project deleted successfully",
        type: "success",
      });
    } catch (error) {
      setOverlays((current) => removeOverlayKey(current, "deletes", targetId));
      toast.add({
        title: "Error deleting project",
        type: "error",
      });
      console.error("Error deleting project:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDuplicateProject = async (project: Project) => {
    if (!onDuplicateProject) return;
    setIsLoading(true);
    try {
      const result = (await onDuplicateProject(project.id)) as Project | undefined;
      if (result) {
        setOverlays((current) => ({
          ...current,
          duplicates: {
            ...current.duplicates,
            [result.id]: {
              project: { ...result, user: project.user, Starmark: [] } as Project,
              settled: true,
            },
          },
        }));
      }
      router.refresh();
      toast.add({
        title: "Project duplicated successfully",
        type: "success",
      });
    } catch (error) {
      toast.add({
        title: "Error duplicating project",
        type: "error",
      });
      console.error("Error duplicating project:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const copyProjectUrl = async (projectId: string) => {
    try {
      const url = `${window.location.origin}/playground/${projectId}`;
      await navigator.clipboard.writeText(url);
      toast.add({
        title: "Project URL copied to clipboard",
        type: "success",
      });
    } catch {
      toast.add({
        title: "Failed to copy URL",
        type: "error",
      });
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col">
      {/* Top Workspace Header */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border bg-background/95 px-4 backdrop-blur-sm sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <SidebarTrigger aria-label="Toggle sidebar" />
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Forge</span>
            <span aria-hidden="true">/</span>
            <span className="truncate">
              {starredOnly ? "Starred" : sortBy === "updated" && querySort === "updated" ? "Recent" : "Dashboard"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative hidden w-56 sm:block lg:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects..."
              aria-label="Search projects"
              className="h-8 bg-card pl-8 pr-7 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <DashboardThemeToggle />
          <DashboardUserMenu compact />
        </div>
      </header>

      {/* Main Content */}
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8">
        {/* Greeting + Primary Actions */}
        <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {firstName ? `Welcome back, ${firstName}` : "Your Forge Workspace"}
            </h1>
            <p className="text-sm text-muted-foreground">
              Manage your browser workspaces, jump into code, and organize templates.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AddNewButton />
            {projectList.length > 0 && (
              <Button
                variant="outline"
                size="default"
                nativeButton={false}
                render={<a href="#projects" />}
                className="gap-1.5"
              >
                <>
                  <span>Browse Projects</span>
                  <ArrowDown className="h-3.5 w-3.5 text-muted-foreground" />
                </>
              </Button>
            )}
            <AddRepo />
          </div>
        </section>

        {/* Compact Real-Data Overview Stats */}
        <section aria-label="Workspace overview">
          <DashboardStats
            stats={stats}
            starredOnly={starredOnly}
            onSelectAll={resetFilters}
            onToggleStarred={() => setStarredOnly((prev) => !prev)}
          />
        </section>

        {/* Projects Section + Toolbar */}
        <section id="projects" className="flex flex-col gap-4 scroll-mt-20">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-foreground">
                Your Projects
              </h2>
              <Badge
                variant="secondary"
                className="h-5 border border-border bg-muted px-1.5 font-mono text-[11px] font-normal text-muted-foreground"
              >
                {visibleProjects.length}
                {visibleProjects.length !== projectList.length ? ` / ${projectList.length}` : ""}
              </Badge>
            </div>

            {projectList.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {/* Mobile search input */}
                <div className="relative w-full sm:hidden">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search projects..."
                    aria-label="Search projects"
                    className="h-8 bg-card pl-8 pr-7 text-xs"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {/* Template Filter */}
                {availableTemplates.length > 1 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 gap-1.5 text-xs"
                        />
                      }
                    >
                      <span>
                        {selectedTemplate === "ALL"
                          ? "All Templates"
                          : getFrameworkMeta(selectedTemplate).label}
                      </span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem onClick={() => setSelectedTemplate("ALL")}>
                        All Templates
                      </DropdownMenuItem>
                      {availableTemplates.map((tpl) => (
                        <DropdownMenuItem
                          key={tpl}
                          onClick={() => setSelectedTemplate(tpl)}
                        >
                          {getFrameworkMeta(tpl).label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}

                {/* Sort Select */}
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1.5 text-xs"
                      />
                    }
                  >
                    <>
                      <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>{SORT_LABELS[sortBy]}</span>
                    </>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    {(Object.keys(SORT_LABELS) as DashboardSortOption[]).map(
                      (option) => (
                        <DropdownMenuItem
                          key={option}
                          onClick={() => setSortBy(option)}
                        >
                          {SORT_LABELS[option]}
                        </DropdownMenuItem>
                      )
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* Starred-Only Filter */}
                <Button
                  type="button"
                  variant={starredOnly ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => setStarredOnly((prev) => !prev)}
                  aria-pressed={starredOnly}
                  className={cn(
                    "h-8 gap-1.5 text-xs",
                    starredOnly && "border-primary/50 bg-primary/10 text-primary"
                  )}
                >
                  <Star className={cn("h-3.5 w-3.5", starredOnly && "fill-current")} />
                  <span>Starred</span>
                </Button>

                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={resetFilters}
                    className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    Reset
                  </Button>
                )}

                {/* Grid / List View Switch */}
                <div
                  className="inline-flex h-8 items-center rounded-md border border-border bg-card p-0.5"
                  role="group"
                  aria-label="Project view layout"
                >
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    aria-pressed={viewMode === "grid"}
                    aria-label="Grid view"
                    className={cn(
                      "flex h-6.5 w-7 items-center justify-center rounded-sm transition-colors",
                      viewMode === "grid"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("list")}
                    aria-pressed={viewMode === "list"}
                    aria-label="List view"
                    className={cn(
                      "flex h-6.5 w-7 items-center justify-center rounded-sm transition-colors",
                      viewMode === "list"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Content: Empty States / Grid / List */}
          {projectList.length === 0 ? (
            <EmptyState variant="no-projects" />
          ) : visibleProjects.length === 0 ? (
            <EmptyState
              variant={starredOnly && !searchQuery.trim() && selectedTemplate === "ALL" ? "no-starred" : "no-matches"}
              onResetFilters={resetFilters}
            />
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
              {visibleProjects.map((project) => {
                const isFavorite = project.Starmark?.[0]?.isMarked ?? false;
                const isFavoriteLoading = favoriteLoadingIds.has(project.id);
                return (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    isFavorite={isFavorite}
                    isFavoriteLoading={isFavoriteLoading}
                    onToggleFavorite={handleMarkasFavorite}
                    onEdit={handleEditClick}
                    onDuplicate={handleDuplicateProject}
                    onCopyUrl={(pid) => {
                      void copyProjectUrl(pid);
                    }}
                    onDelete={handleDeleteClick}
                  />
                );
              })}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead>Project</TableHead>
                    <TableHead className="hidden sm:table-cell">Template</TableHead>
                    <TableHead className="hidden md:table-cell">Modified</TableHead>
                    <TableHead className="hidden lg:table-cell">Created</TableHead>
                    <TableHead className="w-20 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleProjects.map((project) => {
                    const isFavorite = project.Starmark?.[0]?.isMarked ?? false;
                    const isFavoriteLoading = favoriteLoadingIds.has(project.id);
                    const framework = getFrameworkMeta(project.template);
                    const updatedDate = new Date(project.updatedAt);
                    const createdDate = new Date(project.createdAt);

                    return (
                      <TableRow
                        key={project.id}
                        className="border-border transition-colors hover:bg-elevated"
                      >
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/80">
                              <Image
                                src={framework.iconSrc}
                                alt={framework.label}
                                width={16}
                                height={16}
                                className={cn(
                                  "h-4 w-4 object-contain",
                                  framework.invertOnDark && "dark:invert"
                                )}
                              />
                            </div>
                            <div className="flex min-w-0 flex-col">
                              <Link
                                href={`/playground/${project.id}`}
                                className="truncate text-sm font-medium text-foreground hover:text-primary hover:underline"
                              >
                                {project.title}
                              </Link>
                              <span className="line-clamp-1 text-xs text-muted-foreground">
                                {project.description?.trim() || "No description"}
                              </span>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          <Badge
                            variant="outline"
                            className="border-border bg-muted/60 text-[11px] font-medium text-muted-foreground"
                          >
                            {framework.label}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden text-xs tabular-nums text-muted-foreground md:table-cell">
                          {Number.isNaN(updatedDate.getTime())
                            ? "—"
                            : formatDistanceToNow(updatedDate, { addSuffix: true })}
                        </TableCell>
                        <TableCell className="hidden text-xs tabular-nums text-muted-foreground lg:table-cell">
                          {Number.isNaN(createdDate.getTime())
                            ? "—"
                            : format(createdDate, "MMM d, yyyy")}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center justify-end gap-0.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              disabled={isFavoriteLoading}
                              onClick={() => handleMarkasFavorite(project)}
                              aria-label={isFavorite ? `Unstar ${project.title}` : `Star ${project.title}`}
                              className={cn(
                                "h-7 w-7",
                                isFavorite
                                  ? "text-primary hover:text-primary/80"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              <Star className={cn("h-3.5 w-3.5", isFavorite && "fill-current")} />
                            </Button>
                            <ProjectActionsMenu
                              project={project}
                              isFavorite={isFavorite}
                              isFavoriteLoading={isFavoriteLoading}
                              onToggleFavorite={handleMarkasFavorite}
                              onEdit={handleEditClick}
                              onDuplicate={handleDuplicateProject}
                              onCopyUrl={(pid) => {
                                void copyProjectUrl(pid);
                              }}
                              onDelete={handleDeleteClick}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      </div>

      {/* Edit Project Dialog */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="sm:max-w-106.25">
          <DialogHeader>
            <DialogTitle>Edit Project</DialogTitle>
            <DialogDescription>
              Make changes to your project details here. Click save when you&apos;re done.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-project-title">Project Title</Label>
              <Input
                id="edit-project-title"
                value={editData.title}
                onChange={(e) =>
                  setEditData((prev) => ({ ...prev, title: e.target.value }))
                }
                placeholder="Enter project title"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-project-description">Description</Label>
              <Textarea
                id="edit-project-description"
                value={editData.description}
                onChange={(e) =>
                  setEditData((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder="Enter project description"
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditDialogOpen(false)}
              disabled={isLoading}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleUpdateProject}
              disabled={isLoading || !editData.title.trim()}
            >
              {isLoading ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Project</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete &quot;{selectedProject?.title}&quot;?
              This action cannot be undone. All files and data associated with this
              project will be permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isLoading}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteProject}
              disabled={isLoading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isLoading ? "Deleting..." : "Delete Project"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function ProjectTable(props: ProjectTableProps) {
  return (
    <Suspense fallback={<div className="min-h-screen w-full bg-background" />}>
      <DashboardWorkspaceInner {...props} />
    </Suspense>
  );
}
