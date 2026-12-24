"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowUpRight, Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  LandingThemeToggle,
  LandingUserMenu,
} from "@/modules/home/landing-controls";
import { FORGE_GITHUB_URL } from "@/modules/home/constants";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#how-it-works", label: "How It Works" },
  { href: "#editor", label: "Editor" },
] as const;

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 12);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-50 w-full border-b transition-colors duration-200 motion-reduce:transition-none",
        scrolled
          ? "border-[var(--landing-border)] bg-[var(--landing-bg)]/85 backdrop-blur-md"
          : "border-transparent bg-[var(--landing-bg)]/60 backdrop-blur-sm"
      )}
    >
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        {/* Left: Brand */}
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--landing-border)] bg-[var(--landing-card)]">
            <Image
              src="/logo.png"
              alt="Forge logo"
              width={18}
              height={18}
              loading="eager"
              className="h-4.5 w-4.5 object-contain"
            />
          </span>
          <span className="text-sm font-semibold tracking-tight text-[var(--landing-text)]">
            Forge
          </span>
        </Link>

        {/* Center: Section links (desktop) */}
        <nav
          aria-label="Primary"
          className="hidden items-center gap-6 md:flex"
        >
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-sm text-[var(--landing-muted)] transition-colors hover:text-[var(--landing-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
            >
              {item.label}
            </a>
          ))}
        </nav>

        {/* Right: Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <a
            href={FORGE_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Forge on GitHub"
            title="GitHub repository"
            className="hidden h-7 w-7 items-center justify-center rounded-md text-[var(--landing-muted)] transition-colors hover:bg-[var(--landing-elevated)] hover:text-[var(--landing-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
          >
            <Image
              src="/github.svg"
              alt="GitHub"
              width={16}
              height={16}
              className="h-4 w-4 opacity-80 dark:invert"
            />
          </a>

          <LandingThemeToggle />
          <LandingUserMenu />

          <Button
            nativeButton={false}
            size="sm"
            render={<Link href="/dashboard" />}
            className="ml-1 hidden h-8 gap-1 bg-[var(--landing-teal)] px-3 text-xs font-medium text-white hover:bg-[var(--landing-emerald)] dark:text-[#06211e] sm:inline-flex"
          >
            <>
              <span>Get Started</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </>
          </Button>

          {/* Mobile Menu */}
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Open navigation menu"
                  className="text-[var(--landing-muted)] hover:bg-[var(--landing-elevated)] hover:text-[var(--landing-text)] md:hidden"
                />
              }
            >
              <Menu className="h-4 w-4" />
            </SheetTrigger>
            <SheetContent
              side="right"
              className="forge-landing flex w-72 flex-col gap-0 border-l border-[var(--landing-border)] bg-[var(--landing-bg)] p-0 text-[var(--landing-text)]"
            >
              <SheetHeader className="border-b border-[var(--landing-border)] px-5 py-4 text-left">
                <SheetTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Image
                    src="/logo.png"
                    alt="Forge logo"
                    width={18}
                    height={18}
                    className="h-4.5 w-4.5 object-contain"
                  />
                  <span>Forge</span>
                </SheetTitle>
                <SheetDescription className="sr-only">
                  Landing page navigation links
                </SheetDescription>
              </SheetHeader>

              <nav aria-label="Mobile" className="flex flex-col gap-1 p-4">
                {NAV_LINKS.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className="rounded-md px-3 py-2 text-sm font-medium text-[var(--landing-muted)] transition-colors hover:bg-[var(--landing-elevated)] hover:text-[var(--landing-text)]"
                  >
                    {item.label}
                  </a>
                ))}
                <a
                  href={FORGE_GITHUB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setMobileOpen(false)}
                  className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-[var(--landing-muted)] transition-colors hover:bg-[var(--landing-elevated)] hover:text-[var(--landing-text)]"
                >
                  <Image
                    src="/github.svg"
                    alt=""
                    width={15}
                    height={15}
                    className="h-3.5 w-3.5 opacity-80 dark:invert"
                  />
                  <span>GitHub</span>
                </a>
              </nav>

              <div className="mt-auto border-t border-[var(--landing-border)] p-4">
                <Button
                  nativeButton={false}
                  size="lg"
                  render={<Link href="/dashboard" />}
                  onClick={() => setMobileOpen(false)}
                  className="w-full gap-1.5 bg-[var(--landing-teal)] text-xs font-medium text-white hover:bg-[var(--landing-emerald)] dark:text-[#06211e]"
                >
                  <>
                    <span>Get Started</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </>
                </Button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
