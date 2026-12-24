import { SectionReveal } from "@/modules/home/section-reveal";

const STEPS = [
  {
    number: "01",
    title: "Create a workspace",
    description:
      "Start a fresh project from React, Next.js, Express, Vue.js, Hono, or Angular templates in seconds.",
  },
  {
    number: "02",
    title: "Write and improve code",
    description:
      "Build across multiple files with Monaco Editor while leaning on inline suggestions and AI chat.",
  },
  {
    number: "03",
    title: "Run and preview",
    description:
      "Install dependencies, run commands in the integrated terminal, and inspect live output side by side.",
  },
] as const;

export function WorkflowSection() {
  return (
    <section
      id="how-it-works"
      className="scroll-mt-20 border-y border-[var(--landing-border)] bg-[var(--landing-bg-secondary)]/60 py-20 sm:py-28"
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <SectionReveal>
          <div className="max-w-2xl">
            <p className="font-mono text-xs uppercase tracking-wider text-[var(--landing-teal)]">
              How It Works
            </p>
            <h2 className="mt-2.5 text-3xl font-semibold tracking-tight text-[var(--landing-text)] sm:text-4xl">
              From idea to running app in three steps.
            </h2>
          </div>
        </SectionReveal>

        <div className="mt-12 grid grid-cols-1 gap-4 md:grid-cols-3">
          {STEPS.map((step) => (
            <SectionReveal key={step.number}>
              <div className="flex h-full flex-col rounded-xl border border-[var(--landing-border)] bg-[var(--landing-card)] p-6">
                <span className="font-mono text-xs font-medium text-[var(--landing-teal)]">
                  {step.number}
                </span>
                <h3 className="mt-4 text-base font-semibold tracking-tight text-[var(--landing-text)]">
                  {step.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--landing-muted)]">
                  {step.description}
                </p>
              </div>
            </SectionReveal>
          ))}
        </div>
      </div>
    </section>
  );
}
