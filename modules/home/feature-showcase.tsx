import Image from "next/image";
import {
  Code2,
  FolderKanban,
  Play,
  Sparkles,
  TerminalSquare,
} from "lucide-react";
import { SectionReveal } from "@/modules/home/section-reveal";

export function FeatureShowcase() {
  return (
    <section
      id="features"
      className="scroll-mt-20 py-20 sm:py-28"
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <SectionReveal>
          <div className="max-w-2xl">
            <p className="font-mono text-xs uppercase tracking-wider text-[var(--landing-teal)]">
              Features
            </p>
            <h2 className="mt-2.5 text-3xl font-semibold tracking-tight text-[var(--landing-text)] sm:text-4xl">
              Everything you need to build in one workspace.
            </h2>
            <p className="mt-3 text-base leading-relaxed text-[var(--landing-muted)]">
              Write code, collaborate with AI, run commands, and preview live
              results without switching tools or setting up your machine.
            </p>
          </div>
        </SectionReveal>

        {/* Asymmetric Bento Grid */}
        <div className="mt-12 grid grid-cols-1 gap-4 lg:grid-cols-6">
          {/* Large 1: AI-Powered Coding Assistance */}
          <SectionReveal className="lg:col-span-3">
            <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-[var(--landing-border)] bg-[var(--landing-card)] transition-colors duration-200 hover:border-[var(--landing-teal)]/45 motion-reduce:transition-none">
              <div className="p-6">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--landing-border)] bg-[var(--landing-elevated)] text-[var(--landing-teal)]">
                  <Sparkles className="h-4 w-4" />
                </span>
                <h3 className="mt-4 text-lg font-semibold tracking-tight text-[var(--landing-text)]">
                  AI-Powered Coding Assistance
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--landing-muted)]">
                  Get context-aware inline suggestions as you type and chat with
                  an assistant that understands your open file—then insert or
                  replace generated code safely.
                </p>
              </div>
              <div className="mt-auto border-t border-[var(--landing-border)] bg-[#0d1117]">
                <Image
                  src="/screenshots/forge-ai-chat.png"
                  alt="Forge AI Coding Assistant side panel answering a question about app/page.tsx with code insert and replace controls"
                  width={1916}
                  height={912}
                  sizes="(max-width: 1024px) 100vw, 560px"
                  className="block h-auto w-full object-cover object-right-top"
                />
              </div>
            </article>
          </SectionReveal>

          {/* Large 2: Organized Project Workspaces */}
          <SectionReveal className="lg:col-span-3">
            <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-[var(--landing-border)] bg-[var(--landing-card)] transition-colors duration-200 hover:border-[var(--landing-teal)]/45 motion-reduce:transition-none">
              <div className="p-6">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--landing-border)] bg-[var(--landing-elevated)] text-[var(--landing-teal)]">
                  <FolderKanban className="h-4 w-4" />
                </span>
                <h3 className="mt-4 text-lg font-semibold tracking-tight text-[var(--landing-text)]">
                  Organized Project Workspaces
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--landing-muted)]">
                  Create projects from starter templates, search and filter your
                  workspaces, star favorites, duplicate setups, and pick up right
                  where you left off.
                </p>
              </div>
              <div className="mt-auto border-t border-[var(--landing-border)] bg-[#111312]">
                <Image
                  src="/screenshots/forge-dashboard.png"
                  alt="Forge dashboard showing project cards, workspace stats, filters, and sidebar navigation"
                  width={1911}
                  height={903}
                  sizes="(max-width: 1024px) 100vw, 560px"
                  className="block h-auto w-full object-cover object-top"
                />
              </div>
            </article>
          </SectionReveal>

          {/* Focused 3: Powerful Code Editor */}
          <SectionReveal className="lg:col-span-2">
            <article className="flex h-full flex-col rounded-xl border border-[var(--landing-border)] bg-[var(--landing-card)] p-6 transition-colors duration-200 hover:border-[var(--landing-teal)]/45 motion-reduce:transition-none">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--landing-border)] bg-[var(--landing-elevated)] text-[var(--landing-teal)]">
                <Code2 className="h-4 w-4" />
              </span>
              <h3 className="mt-4 text-base font-semibold tracking-tight text-[var(--landing-text)]">
                Powerful Code Editor
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--landing-muted)]">
                Edit across multiple files and nested folders with Monaco
                Editor, syntax highlighting, tabbed editing, and reliable cloud
                saving.
              </p>
            </article>
          </SectionReveal>

          {/* Focused 4: Integrated Development Terminal */}
          <SectionReveal className="lg:col-span-2">
            <article className="flex h-full flex-col rounded-xl border border-[var(--landing-border)] bg-[var(--landing-card)] p-6 transition-colors duration-200 hover:border-[var(--landing-teal)]/45 motion-reduce:transition-none">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--landing-border)] bg-[var(--landing-elevated)] text-[var(--landing-teal)]">
                <TerminalSquare className="h-4 w-4" />
              </span>
              <h3 className="mt-4 text-base font-semibold tracking-tight text-[var(--landing-text)]">
                Integrated Development Terminal
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--landing-muted)]">
                Run commands, navigate directories, search logs, and interact
                directly with your running project without leaving the editor.
              </p>
            </article>
          </SectionReveal>

          {/* Focused 5: Live Application Preview */}
          <SectionReveal className="lg:col-span-2">
            <article className="flex h-full flex-col rounded-xl border border-[var(--landing-border)] bg-[var(--landing-card)] p-6 transition-colors duration-200 hover:border-[var(--landing-teal)]/45 motion-reduce:transition-none">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--landing-border)] bg-[var(--landing-elevated)] text-[var(--landing-teal)]">
                <Play className="h-4 w-4" />
              </span>
              <h3 className="mt-4 text-base font-semibold tracking-tight text-[var(--landing-text)]">
                Live Application Preview
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--landing-muted)]">
                Boot your project in-browser with WebContainers, watch dev
                server output live, and restart or reinstall whenever you need.
              </p>
            </article>
          </SectionReveal>
        </div>
      </div>
    </section>
  );
}
