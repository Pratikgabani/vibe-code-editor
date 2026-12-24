"use client";

import { useState } from "react";
import Image from "next/image";
import {
  Code2,
  FolderTree,
  Play,
  Sparkles,
  TerminalSquare,
} from "lucide-react";
import { BrowserFrame } from "@/modules/home/browser-frame";
import { SectionReveal } from "@/modules/home/section-reveal";
import { cn } from "@/lib/utils";

type ShowcaseTab = "workspace" | "ai-chat";

const WORKSPACE_CALLOUTS = [
  {
    icon: FolderTree,
    title: "File Explorer",
    detail: "Organize nested folders and files",
  },
  {
    icon: Code2,
    title: "Code Editor",
    detail: "Multi-tab Monaco editing",
  },
  {
    icon: Sparkles,
    title: "AI Assistance",
    detail: "Inline suggestions and chat",
  },
  {
    icon: TerminalSquare,
    title: "Terminal",
    detail: "Connected runtime shell",
  },
  {
    icon: Play,
    title: "Live Preview",
    detail: "Side-by-side running app",
  },
] as const;

export function EditorShowcase() {
  const [activeTab, setActiveTab] = useState<ShowcaseTab>("workspace");

  return (
    <section
      id="editor"
      className="scroll-mt-20 py-20 sm:py-28"
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <SectionReveal>
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-wider text-[var(--landing-teal)]">
                Inside Forge
              </p>
              <h2 className="mt-2.5 text-3xl font-semibold tracking-tight text-[var(--landing-text)] sm:text-4xl">
                A complete IDE built for the browser.
              </h2>
              <p className="mt-3 text-base leading-relaxed text-[var(--landing-muted)]">
                Switch between your full editor workspace and the contextual AI
                assistant side panel—all inside one focused window.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Editor showcase views"
              className="inline-flex w-fit shrink-0 items-center rounded-lg border border-[var(--landing-border)] bg-[var(--landing-card)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "workspace"}
                onClick={() => setActiveTab("workspace")}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeTab === "workspace"
                    ? "bg-[var(--landing-elevated)] text-[var(--landing-text)]"
                    : "text-[var(--landing-muted)] hover:text-[var(--landing-text)]"
                )}
              >
                Workspace
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "ai-chat"}
                onClick={() => setActiveTab("ai-chat")}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  activeTab === "ai-chat"
                    ? "bg-[var(--landing-elevated)] text-[var(--landing-text)]"
                    : "text-[var(--landing-muted)] hover:text-[var(--landing-text)]"
                )}
              >
                AI Assistant
              </button>
            </div>
          </div>
        </SectionReveal>

        <SectionReveal className="mt-10">
          <BrowserFrame
            label={
              activeTab === "workspace"
                ? "forge / playground — editor & live preview"
                : "forge / playground — ai coding assistant"
            }
          >
            {activeTab === "workspace" ? (
              <Image
                src="/screenshots/forge-editor.png"
                alt="Full Forge workspace with file explorer, Monaco code editor, live preview, and integrated terminal"
                width={1917}
                height={910}
                sizes="(max-width: 768px) 100vw, (max-width: 1280px) 95vw, 1152px"
                className="block h-auto w-full"
              />
            ) : (
              <Image
                src="/screenshots/forge-ai-chat.png"
                alt="Forge workspace with the AI Coding Assistant side panel open beside Monaco Editor"
                width={1916}
                height={912}
                sizes="(max-width: 768px) 100vw, (max-width: 1280px) 95vw, 1152px"
                className="block h-auto w-full"
              />
            )}
          </BrowserFrame>

          {/* Clean external callouts so nothing obscures the real screenshot */}
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {WORKSPACE_CALLOUTS.map(({ icon: Icon, title, detail }) => (
              <div
                key={title}
                className="flex flex-col gap-1 rounded-lg border border-[var(--landing-border)] bg-[var(--landing-card)] p-3.5"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--landing-text)]">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--landing-teal)]" />
                  <span>{title}</span>
                </div>
                <p className="text-[11px] leading-snug text-[var(--landing-muted)]">
                  {detail}
                </p>
              </div>
            ))}
          </div>
        </SectionReveal>
      </div>
    </section>
  );
}
