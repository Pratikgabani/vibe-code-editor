"use client";

import Image from "next/image";
import { format, formatDistanceToNow } from "date-fns";
import {
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  Link2,
  MoreHorizontal,
  Star,
  StarOff,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getFrameworkMeta } from "@/modules/dashboard/lib/framework-meta";
import type { Project } from "@/modules/dashboard/types";
import { cn } from "@/lib/utils";

export interface ProjectItemActionsProps {
  project: Project;
  isFavorite: boolean;
  isFavoriteLoading: boolean;
  onToggleFavorite: (project: Project) => void;
  onEdit: (project: Project) => void;
  onDuplicate: (project: Project) => void;
  onCopyUrl: (projectId: string) => void;
  onDelete: (project: Project) => void;
}

export function ProjectActionsMenu({
  project,
  isFavorite,
  isFavoriteLoading,
  onToggleFavorite,
  onEdit,
  onDuplicate,
  onCopyUrl,
  onDelete,
}: ProjectItemActionsProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={(e) => e.stopPropagation()}
            className="h-7 w-7 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={`Actions for ${project.title}`}
          />
        }
      >
        <MoreHorizontal className="h-4 w-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-48"
        onClick={(e) => e.stopPropagation()}
      >
        <DropdownMenuItem
          onClick={() => onToggleFavorite(project)}
          disabled={isFavoriteLoading}
        >
          {isFavorite ? (
            <>
              <StarOff className="mr-2 h-4 w-4 text-primary" />
              Remove from Favorites
            </>
          ) : (
            <>
              <Star className="mr-2 h-4 w-4" />
              Add to Favorites
            </>
          )}
        </DropdownMenuItem>
        <DropdownMenuItem
          render={
            <a
              href={`/playground/${project.id}`}
              className="flex items-center"
            />
          }
        >
          <>
            <Eye className="mr-2 h-4 w-4" />
            Open Project
          </>
        </DropdownMenuItem>
        <DropdownMenuItem
          render={
            <a
              href={`/playground/${project.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center"
            />
          }
        >
          <>
            <ExternalLink className="mr-2 h-4 w-4" />
            Open in New Tab
          </>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onEdit(project)}>
          <Edit3 className="mr-2 h-4 w-4" />
          Edit Project
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onDuplicate(project)}>
          <Copy className="mr-2 h-4 w-4" />
          Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCopyUrl(project.id)}>
          <Link2 className="mr-2 h-4 w-4" />
          Copy URL
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => onDelete(project)}
          className="text-destructive focus:text-destructive"
        >
          <Trash2 className="mr-2 h-4 w-4" />
          Delete Project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ProjectCard(props: ProjectItemActionsProps) {
  const { project, isFavorite, isFavoriteLoading, onToggleFavorite } = props;
  const framework = getFrameworkMeta(project.template);
  const updatedDate = new Date(project.updatedAt);
  const createdDate = new Date(project.createdAt);
  const modifiedLabel = Number.isNaN(updatedDate.getTime())
    ? "Recently modified"
    : `Modified ${formatDistanceToNow(updatedDate, { addSuffix: true })}`;
  const createdLabel = Number.isNaN(createdDate.getTime())
    ? ""
    : `Created ${format(createdDate, "MMM d, yyyy")}`;

  return (
    <article className="group relative flex min-h-[164px] flex-col rounded-lg border border-border bg-card p-4 transition-colors duration-150 hover:border-primary/45 hover:bg-elevated motion-reduce:transition-none">
      {/* Full-document navigation ensures /playground/[id] receives COOP/COEP headers for WebContainer boot */}
      <a
        href={`/playground/${project.id}`}
        className="absolute inset-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Open ${project.title}`}
      />

      <div className="relative z-10 flex items-start justify-between gap-2 pointer-events-none">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-background/80">
            <Image
              src={framework.iconSrc}
              alt={framework.label}
              width={20}
              height={20}
              className={cn(
                "h-5 w-5 object-contain",
                framework.invertOnDark && "dark:invert"
              )}
            />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold tracking-tight text-foreground group-hover:text-primary transition-colors">
              {project.title}
            </h3>
            <Badge
              variant="outline"
              className="mt-1 h-5 border-border bg-muted/60 px-1.5 py-0 text-[10px] font-medium text-muted-foreground"
            >
              {framework.label}
            </Badge>
          </div>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={isFavoriteLoading}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(project);
            }}
            aria-label={isFavorite ? `Unstar ${project.title}` : `Star ${project.title}`}
            title={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
            className={cn(
              "h-7 w-7",
              isFavorite
                ? "text-primary hover:text-primary/80"
                : "text-muted-foreground opacity-70 hover:text-foreground hover:opacity-100"
            )}
          >
            <Star className={cn("h-3.5 w-3.5", isFavorite && "fill-current")} />
          </Button>

          <ProjectActionsMenu {...props} />
        </div>
      </div>

      <p className="relative z-10 pointer-events-none mt-3 line-clamp-2 flex-1 text-xs leading-relaxed text-muted-foreground">
        {project.description?.trim() || "No description provided."}
      </p>

      <div className="relative z-10 pointer-events-none mt-4 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-[11px] text-muted-foreground">
        <span className="truncate tabular-nums" title={createdLabel}>
          {modifiedLabel}
        </span>
        {createdLabel && (
          <span className="hidden shrink-0 tabular-nums sm:inline">{createdLabel}</span>
        )}
      </div>
    </article>
  );
}
