import Image from "next/image";
import Link from "next/link";
import { FORGE_GITHUB_URL } from "@/modules/home/constants";

export function Footer() {
  return (
    <footer className="border-t border-[var(--landing-border)] bg-[var(--landing-bg)]">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 py-12 sm:px-6">
        <div className="flex flex-col gap-8 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-xs space-y-2.5">
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--landing-border)] bg-[var(--landing-card)]">
                <Image
                  src="/logo.png"
                  alt="Forge logo"
                  width={16}
                  height={16}
                  loading="eager"
                  className="h-4 w-4 object-contain"
                />
              </span>
              <span className="text-sm font-semibold tracking-tight text-[var(--landing-text)]">
                Forge
              </span>
            </Link>
            <p className="text-xs leading-relaxed text-[var(--landing-muted)]">
              AI-powered browser IDE with Monaco Editor, integrated terminal,
              and live preview.
            </p>
          </div>

          <nav
            aria-label="Footer"
            className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-sm text-[var(--landing-muted)]"
          >
            <a
              href="#features"
              className="transition-colors hover:text-[var(--landing-text)]"
            >
              Features
            </a>
            <a
              href="#how-it-works"
              className="transition-colors hover:text-[var(--landing-text)]"
            >
              How It Works
            </a>
            <a
              href="#editor"
              className="transition-colors hover:text-[var(--landing-text)]"
            >
              Editor
            </a>
            <Link
              href="/dashboard"
              className="transition-colors hover:text-[var(--landing-text)]"
            >
              Dashboard
            </Link>
            <a
              href={FORGE_GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[var(--landing-text)]"
            >
              GitHub
            </a>
          </nav>
        </div>

        <div className="flex flex-col items-start justify-between gap-2 border-t border-[var(--landing-border)]/70 pt-6 text-xs text-[var(--landing-muted)] sm:flex-row sm:items-center">
          <p>&copy; {new Date().getFullYear()} Forge. All rights reserved.</p>
          <p className="font-mono text-[11px]">Built for fast browser development</p>
        </div>
      </div>
    </footer>
  );
}
