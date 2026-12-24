"use client";

import Image from "next/image";
import { FolderOpen, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import AddNewButton from "@/modules/dashboard/components/add-new";

interface EmptyStateProps {
  variant?: "no-projects" | "no-matches" | "no-starred";
  onResetFilters?: () => void;
}

const EmptyState = ({ variant = "no-projects", onResetFilters }: EmptyStateProps) => {
  if (variant === "no-matches") {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card/50 px-6 py-14 text-center">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
          <Search className="h-4 w-4" />
        </div>
        <h3 className="text-sm font-semibold text-foreground">No matching projects</h3>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          Try adjusting your search query, template filter, or starred filter.
        </p>
        {onResetFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResetFilters}
            className="mt-4"
          >
            Clear filters
          </Button>
        )}
      </div>
    );
  }

  if (variant === "no-starred") {
    return (
      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card/50 px-6 py-14 text-center">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
          <Star className="h-4 w-4" />
        </div>
        <h3 className="text-sm font-semibold text-foreground">No starred projects yet</h3>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          Click the star icon on any project card to pin it here and in your sidebar.
        </p>
        {onResetFilters && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResetFilters}
            className="mt-4"
          >
            View all projects
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card/50 px-6 py-16 text-center">
      <Image
        src="/empty-state.svg"
        alt="No projects yet"
        width={140}
        height={140}
        className="mb-4 h-32 w-32 opacity-90"
      />
      <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <FolderOpen className="h-4 w-4 text-primary" />
        <span>No projects yet</span>
      </div>
      <p className="max-w-sm text-xs text-muted-foreground">
        Create your first Forge workspace from a starter template to start coding in the browser.
      </p>
      <div className="mt-5">
        <AddNewButton label="Create your first project" />
      </div>
    </div>
  );
};

export default EmptyState;
