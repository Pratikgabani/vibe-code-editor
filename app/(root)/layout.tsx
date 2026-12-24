import type { Metadata } from "next";
import { Header } from "@/modules/home/header";
import { Footer } from "@/modules/home/footer";

export const metadata: Metadata = {
  title: {
    template: "%s | Forge",
    default: "Forge — AI-Powered Browser IDE",
  },
  description:
    "Write, run, and refine applications directly in your browser with Monaco Editor, AI coding assistance, an integrated terminal, and live preview.",
};

export default function HomeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="forge-landing relative flex min-h-screen flex-col overflow-x-clip bg-[var(--landing-bg)] text-[var(--landing-text)]">
      <Header />
      <main className="relative flex-1">{children}</main>
      <Footer />
    </div>
  );
}
