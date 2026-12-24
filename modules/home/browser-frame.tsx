import { cn } from "@/lib/utils";

interface BrowserFrameProps {
  label: string;
  children: React.ReactNode;
  className?: string;
}

export function BrowserFrame({ label, children, className }: BrowserFrameProps) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-[var(--landing-border)] bg-[var(--landing-card)] shadow-[0_24px_80px_-24px_rgba(0,0,0,0.45)] dark:shadow-[0_28px_90px_-20px_rgba(0,0,0,0.75)]",
        className
      )}
    >
      <div className="flex h-9 items-center justify-between gap-3 border-b border-[var(--landing-border)] bg-[var(--landing-bg-secondary)] px-3.5">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#ef4444]/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#f59e0b]/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#10b981]/70" />
        </div>
        <div className="flex min-w-0 flex-1 justify-center">
          <span className="max-w-xs truncate rounded-md border border-[var(--landing-border)] bg-[var(--landing-bg)] px-3 py-0.5 font-mono text-[11px] text-[var(--landing-muted)]">
            {label}
          </span>
        </div>
        <div className="w-10 shrink-0" aria-hidden="true" />
      </div>
      <div className="relative bg-[#0d1117]">{children}</div>
    </div>
  );
}
