import Image from "next/image";
import { Code2, Play, Sparkles, TerminalSquare } from "lucide-react";
import { cn } from "@/lib/utils";

const CAPABILITIES = [
  { icon: Code2, label: "Browser-based development" },
  { icon: Sparkles, label: "AI-powered assistance" },
  { icon: TerminalSquare, label: "Integrated runtime" },
  { icon: Play, label: "Live preview" },
] as const;

const TEMPLATES = [
  { name: "React", src: "/react.svg", invertOnDark: false },
  { name: "Next.js", src: "/nextjs-icon.svg", invertOnDark: true },
  { name: "Express", src: "/expressjs-icon.svg", invertOnDark: true },
  { name: "Vue.js", src: "/vuejs-icon.svg", invertOnDark: false },
  { name: "Hono", src: "/hono.svg", invertOnDark: false },
  { name: "Angular", src: "/angular-2.svg", invertOnDark: false },
] as const;

export function CapabilitiesStrip() {
  return (
    <section
      aria-label="Core capabilities and supported templates"
      className="border-y border-[var(--landing-border)] bg-[var(--landing-bg-secondary)]/70"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {CAPABILITIES.map(({ icon: Icon, label }) => (
            <div
              key={label}
              className="flex items-center justify-center gap-2.5 text-center md:justify-start md:text-left"
            >
              <Icon className="h-4 w-4 shrink-0 text-[var(--landing-teal)]" />
              <span className="text-sm font-medium text-[var(--landing-text)]">
                {label}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-7 gap-y-3 border-t border-[var(--landing-border)]/70 pt-6 md:justify-between">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--landing-muted)]">
            Starter templates
          </span>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
            {TEMPLATES.map((template) => (
              <div
                key={template.name}
                className="flex items-center gap-2 text-xs text-[var(--landing-muted)]"
              >
                <Image
                  src={template.src}
                  alt={template.name}
                  width={16}
                  height={16}
                  className={cn(
                    "h-4 w-4 object-contain opacity-85",
                    template.invertOnDark && "dark:invert"
                  )}
                />
                <span>{template.name}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
