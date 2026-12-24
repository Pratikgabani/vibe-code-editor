"use client";

import { Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Clock,
  FolderPlus,
  History,
  Home,
  LayoutDashboard,
  Settings,
  Star,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { getFrameworkMeta } from "@/modules/dashboard/lib/framework-meta";
import {
  DashboardThemeToggle,
  DashboardUserMenu,
} from "@/modules/dashboard/components/dashboard-user-controls";
import { cn } from "@/lib/utils";

export interface SidebarPlaygroundItem {
  id: string;
  name: string;
  icon: string;
  starred: boolean;
  template?: string;
  updatedAt?: string;
}

const MAX_RECENT_SIDEBAR_ITEMS = 5;

function FrameworkMiniIcon({ template, fallbackAlt }: { template?: string; fallbackAlt: string }) {
  const meta = getFrameworkMeta(template ?? "");
  return (
    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
      <Image
        src={meta.iconSrc}
        alt={fallbackAlt}
        width={14}
        height={14}
        loading="eager"
        className={cn("h-3.5 w-3.5 object-contain", meta.invertOnDark && "dark:invert")}
      />
    </span>
  );
}

function DashboardSidebarInner({
  initialPlaygroundData,
}: {
  initialPlaygroundData: SidebarPlaygroundItem[];
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeFilter = searchParams.get("filter");
  const activeSort = searchParams.get("sort");

  const starredPlaygrounds = initialPlaygroundData.filter((p) => p.starred);
  const recentPlaygrounds = initialPlaygroundData.slice(0, MAX_RECENT_SIDEBAR_ITEMS);

  const isDashboardAll =
    pathname === "/dashboard" && activeFilter !== "starred" && activeSort !== "updated";
  const isStarredView = pathname === "/dashboard" && activeFilter === "starred";
  const isRecentView = pathname === "/dashboard" && activeSort === "updated";

  return (
    <Sidebar
      collapsible="icon"
      className="border-r border-sidebar-border bg-sidebar"
    >
      <SidebarHeader className="px-3 py-3">
        <Link
          href="/dashboard"
          className="flex items-center gap-2.5 rounded-md px-1 py-1 transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-sidebar-border bg-card">
            <Image
              src="/logo.png"
              alt="Forge"
              width={20}
              height={20}
              loading="eager"
              className="h-5 w-5 object-contain"
            />
          </div>
          <div className="flex min-w-0 flex-col group-data-[collapsible=icon]:hidden">
            <span className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
              Forge
            </span>
            <span className="truncate text-[10px] text-muted-foreground">
              Cloud IDE
            </span>
          </div>
        </Link>
      </SidebarHeader>

      <SidebarContent className="px-2">
        <SidebarGroup className="py-1.5">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                render={<Link href="/" />}
                isActive={pathname === "/"}
                tooltip="Home"
                className="data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-foreground"
              >
                <>
                  <Home className="h-4 w-4" />
                  <span>Home</span>
                </>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                render={<Link href="/dashboard" />}
                isActive={isDashboardAll}
                tooltip="Dashboard"
                className="data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-foreground data-[active=true]:before:absolute data-[active=true]:before:left-0 data-[active=true]:before:top-1.5 data-[active=true]:before:bottom-1.5 data-[active=true]:before:w-0.5 data-[active=true]:before:rounded-full data-[active=true]:before:bg-primary"
              >
                <>
                  <LayoutDashboard className="h-4 w-4" />
                  <span>Dashboard</span>
                </>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup className="py-1.5">
          <SidebarGroupLabel className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Workspace
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  render={<Link href="/dashboard?filter=starred" />}
                  isActive={isStarredView}
                  tooltip="Starred"
                  className="data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-foreground data-[active=true]:before:absolute data-[active=true]:before:left-0 data-[active=true]:before:top-1.5 data-[active=true]:before:bottom-1.5 data-[active=true]:before:w-0.5 data-[active=true]:before:rounded-full data-[active=true]:before:bg-primary"
                >
                  <>
                    <Star className="h-4 w-4" />
                    <span>Starred</span>
                    {starredPlaygrounds.length > 0 && (
                      <span className="ml-auto font-mono text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden">
                        {starredPlaygrounds.length}
                      </span>
                    )}
                  </>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  render={<Link href="/dashboard?sort=updated" />}
                  isActive={isRecentView}
                  tooltip="Recently Modified"
                  className="data-[active=true]:bg-sidebar-accent data-[active=true]:font-medium data-[active=true]:text-sidebar-foreground data-[active=true]:before:absolute data-[active=true]:before:left-0 data-[active=true]:before:top-1.5 data-[active=true]:before:bottom-1.5 data-[active=true]:before:w-0.5 data-[active=true]:before:rounded-full data-[active=true]:before:bg-primary"
                >
                  <>
                    <Clock className="h-4 w-4" />
                    <span>Recent</span>
                  </>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {starredPlaygrounds.length > 0 && (
          <SidebarGroup className="py-1.5">
            <SidebarGroupLabel className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Star className="mr-1.5 h-3 w-3 text-primary" />
              Starred Projects
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {starredPlaygrounds.slice(0, MAX_RECENT_SIDEBAR_ITEMS).map((playground) => (
                  <SidebarMenuItem key={`starred-${playground.id}`}>
                    <SidebarMenuButton
                      render={<Link href={`/playground/${playground.id}`} />}
                      isActive={pathname === `/playground/${playground.id}`}
                      tooltip={playground.name}
                    >
                      <>
                        <FrameworkMiniIcon
                          template={playground.template}
                          fallbackAlt={`${playground.name} template`}
                        />
                        <span className="truncate">{playground.name}</span>
                      </>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        <SidebarGroup className="py-1.5">
          <SidebarGroupLabel className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            <History className="mr-1.5 h-3 w-3" />
            Recent
          </SidebarGroupLabel>
          <SidebarGroupAction
            render={<Link href="/dashboard" />}
            title="Go to dashboard to create a project"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </SidebarGroupAction>
          <SidebarGroupContent>
            <SidebarMenu>
              {recentPlaygrounds.length === 0 ? (
                <p className="px-2 py-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
                  No projects yet
                </p>
              ) : (
                recentPlaygrounds.map((playground) => (
                  <SidebarMenuItem key={`recent-${playground.id}`}>
                    <SidebarMenuButton
                      render={<Link href={`/playground/${playground.id}`} />}
                      isActive={pathname === `/playground/${playground.id}`}
                      tooltip={playground.name}
                    >
                      <>
                        <FrameworkMiniIcon
                          template={playground.template}
                          fallbackAlt={`${playground.name} template`}
                        />
                        <span className="truncate">{playground.name}</span>
                      </>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))
              )}
              {initialPlaygroundData.length > 0 && (
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href="/dashboard" />}
                    tooltip="View all projects"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <>
                      <ArrowRight className="h-3.5 w-3.5" />
                      <span className="text-xs">View all projects</span>
                    </>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarSeparator className="mx-2" />

      <SidebarFooter className="gap-1.5 p-2 group-data-[collapsible=icon]:items-center">
        <DashboardUserMenu />
        <div className="flex items-center gap-1 group-data-[collapsible=icon]:w-full group-data-[collapsible=icon]:justify-center">
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:flex-none">
            <DashboardThemeToggle
              showLabel
              className="group-data-[collapsible=icon]:w-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0"
            />
          </div>
        </div>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              disabled
              aria-disabled="true"
              tooltip="Settings (Coming soon)"
            >
              <>
                <Settings className="h-4 w-4" />
                <span>Settings (Soon)</span>
              </>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export function DashboardSidebar({
  initialPlaygroundData,
}: {
  initialPlaygroundData: SidebarPlaygroundItem[];
}) {
  return (
    <Suspense
      fallback={
        <Sidebar collapsible="icon" className="border-r border-sidebar-border bg-sidebar" />
      }
    >
      <DashboardSidebarInner initialPlaygroundData={initialPlaygroundData} />
    </Suspense>
  );
}
