import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowUpRight, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BrowserFrame } from "@/modules/home/browser-frame";

export function HeroSection() {
  return (
    <section className="relative overflow-hidden pb-16 pt-14 sm:pb-24 sm:pt-20 lg:pt-24">
      {/* Subtle grid + radial teal/emerald ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,var(--landing-grid)_1px,transparent_1px),linear-gradient(to_bottom,var(--landing-grid)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_75%_65%_at_50%_20%,black_30%,transparent_100%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-24 h-[460px] w-[820px] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,var(--landing-glow)_0%,transparent_70%)] blur-2xl"
      />

      <div className="relative mx-auto flex w-full max-w-6xl flex-col items-center px-4 sm:px-6">
        {/* Eyebrow */}
        <div className="forge-animate-fade-up inline-flex items-center gap-2 rounded-full border border-[var(--landing-border)] bg-[var(--landing-card)]/85 px-3 py-1 text-xs font-medium text-[var(--landing-muted)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--landing-teal)]" />
          <span>AI-powered browser workspace</span>
        </div>

        {/* Headline */}
        <h1 className="forge-animate-fade-up forge-animate-delay-1 mt-6 max-w-3xl text-center text-4xl font-semibold tracking-tight text-[var(--landing-text)] sm:text-5xl lg:text-6xl lg:leading-[1.08]">
          Your ideas. Your code.{" "}
          <span className="text-[var(--landing-teal)]">One intelligent workspace.</span>
        </h1>

        {/* Supporting copy */}
        <p className="forge-animate-fade-up forge-animate-delay-2 mt-5 max-w-2xl text-center text-base leading-relaxed text-[var(--landing-muted)] sm:text-lg">
          Write, run, and refine applications directly in your browser with an
          integrated code editor, AI-powered coding assistance, terminal, and
          live preview.
        </p>

        {/* CTAs */}
        <div className="forge-animate-fade-up forge-animate-delay-3 mt-8 flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:items-center">
          <Button
            nativeButton={false}
            size="lg"
            render={<Link href="/dashboard" />}
            className="h-10 gap-1.5 bg-[var(--landing-teal)] px-5 text-sm font-medium text-white transition-colors hover:bg-[var(--landing-emerald)] dark:text-[#06211e]"
          >
            <>
              <span>Get Started</span>
              <ArrowUpRight className="h-4 w-4" />
            </>
          </Button>
          <Button
            nativeButton={false}
            variant="outline"
            size="lg"
            render={<a href="#features" />}
            className="h-10 gap-1.5 border-[var(--landing-border)] bg-[var(--landing-card)] px-5 text-sm font-medium text-[var(--landing-text)] hover:bg-[var(--landing-elevated)]"
          >
            <>
              <span>Explore Features</span>
              <ArrowDown className="h-4 w-4 text-[var(--landing-muted)]" />
            </>
          </Button>
        </div>

        {/* Authentic Forge Editor Screenshot in Browser Frame */}
        <div className="forge-animate-fade-up forge-animate-delay-3 relative mt-12 w-full sm:mt-16">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-6 -top-6 bottom-8 rounded-full bg-[radial-gradient(ellipse_at_center,var(--landing-glow)_0%,transparent_72%)] opacity-80 blur-2xl"
          />
          <BrowserFrame label="forge / playground" className="relative">
            <Image
              src="/screenshots/forge-editor.png"
              alt="Forge browser IDE showing the file explorer, Monaco code editor, live Next.js preview, and connected WebContainer terminal"
              width={1917}
              height={910}
              priority
              sizes="(max-width: 768px) 100vw, (max-width: 1280px) 95vw, 1152px"
              className="block h-auto w-full"
            />
          </BrowserFrame>
        </div>
      </div>
    </section>
  );
}
