"use client";

import { useEffect } from "react";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Dashboard load error:", error);
  }, [error]);

  return (
    <div className="flex min-h-[70vh] w-full flex-col items-center justify-center px-4 text-center">
      <div className="flex max-w-md flex-col items-center rounded-lg border border-border bg-card p-6">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-destructive/30 bg-destructive/10 text-destructive">
          <AlertCircle className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-foreground">
          Unable to load your dashboard
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          We couldn&apos;t fetch your Forge workspaces right now. Please try again.
        </p>
        <Button type="button" size="sm" onClick={reset} className="mt-5 gap-1.5">
          <RotateCcw className="h-3.5 w-3.5" />
          Try again
        </Button>
      </div>
    </div>
  );
}
