import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionReveal } from "@/modules/home/section-reveal";

export function FinalCta() {
  return (
    <section className="relative overflow-hidden border-t border-[var(--landing-border)] bg-[var(--landing-bg-secondary)]/70 py-20 sm:py-28">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[320px] w-[640px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,var(--landing-glow)_0%,transparent_72%)] blur-2xl"
      />
      <SectionReveal className="relative mx-auto flex w-full max-w-3xl flex-col items-center px-4 text-center sm:px-6">
        <h2 className="text-3xl font-semibold tracking-tight text-[var(--landing-text)] sm:text-4xl">
          Your next project starts with an idea.
        </h2>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-[var(--landing-muted)]">
          Open Forge and turn that idea into working code.
        </p>
        <div className="mt-8">
          <Button
            nativeButton={false}
            size="lg"
            render={<Link href="/dashboard" />}
            className="h-10 gap-1.5 bg-[var(--landing-teal)] px-6 text-sm font-medium text-white transition-colors hover:bg-[var(--landing-emerald)] dark:text-[#06211e]"
          >
            <>
              <span>Start Building</span>
              <ArrowUpRight className="h-4 w-4" />
            </>
          </Button>
        </div>
      </SectionReveal>
    </section>
  );
}
