import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { getAllPlaygroundForUser } from "@/modules/dashboard/actions";
import { DashboardSidebar } from "@/modules/dashboard/components/dashboard-sidebar";
import { sortProjectsByUpdatedDesc } from "@/modules/dashboard/lib/dashboard-filters";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const playgroundData = await getAllPlaygroundForUser();
  const sortedPlaygrounds = sortProjectsByUpdatedDesc(playgroundData ?? []);

  const technologyIconMap: Record<string, string> = {
    REACT: "Zap",
    NEXTJS: "Lightbulb",
    EXPRESS: "Database",
    VUE: "Compass",
    HONO: "FlameIcon",
    ANGULAR: "Terminal",
  };

  const formattedPlaygroundData = sortedPlaygrounds.map((item) => ({
    id: item.id,
    name: item.title,
    starred: item.Starmark?.[0]?.isMarked || false,
    icon: technologyIconMap[item.template] || "Code2",
    template: item.template,
    updatedAt: item.updatedAt.toISOString(),
  }));

  return (
    <SidebarProvider>
      <div className="flex min-h-screen w-full overflow-x-hidden bg-background text-foreground">
        <DashboardSidebar initialPlaygroundData={formattedPlaygroundData} />
        <SidebarInset className="min-w-0 flex-1 bg-background">
          {children}
        </SidebarInset>
      </div>
    </SidebarProvider>
  );
}