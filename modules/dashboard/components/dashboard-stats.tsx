"use client";

import { Clock, FolderGit2, Star } from "lucide-react";
import type { DashboardStatsSummary } from "@/modules/dashboard/lib/dashboard-filters";
import { cn } from "@/lib/utils";

interface DashboardStatsProps {
  stats: DashboardStatsSummary;
  starredOnly: boolean;
  onSelectAll: () => void;
  onToggleStarred: () => void;
}

export function DashboardStats({
  stats,
  starredOnly,
  onSelectAll,
  onToggleStarred,
}: DashboardStatsProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <button
        type="button"
        onClick={onSelectAll}
        className={cn(
          "group flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3 text-left transition-colors duration-150 hover:border-primary/40 hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
          !starredOnly && "border-primary/30"
        )}
      >
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-muted-foreground">Total Projects</p>
          <p className="font-mono text-2xl font-semibold tracking-tight text-foreground">
            {stats.total}
          </p>
        </div>
        <span className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground transition-colors group-hover:text-primary">
          <FolderGit2 className="h-4 w-4" />
        </span>
      </button>

      <button
        type="button"
        onClick={onToggleStarred}
        className={cn(
          "group flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3 text-left transition-colors duration-150 hover:border-primary/40 hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
          starredOnly && "border-primary/60 bg-primary/5"
        )}
      >
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-muted-foreground">Starred</p>
          <p className="font-mono text-2xl font-semibold tracking-tight text-foreground">
            {stats.starred}
          </p>
        </div>
        <span
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground transition-colors",
            starredOnly
              ? "border-primary/40 bg-primary/15 text-primary"
              : "group-hover:text-primary"
          )}
        >
          <Star className={cn("h-4 w-4", starredOnly && "fill-current")} />
        </span>
      </button>

      <div className="flex items-center justify-between rounded-lg border border-border bg-card px-4 py-3">
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-muted-foreground">Modified (7d)</p>
          <p className="font-mono text-2xl font-semibold tracking-tight text-foreground">
            {stats.modifiedLast7Days}
          </p>
        </div>
        <span className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
          <Clock className="h-4 w-4" />
        </span>
      </div>
    </div>
  );
}
