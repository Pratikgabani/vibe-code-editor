"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { LogOut, Moon, Sun, User } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import LogoutButton from "@/modules/auth/components/logout-button";
import { useCurrentUser } from "@/modules/auth/hooks/use-current-user";
import { cn } from "@/lib/utils";

const subscribeNoop = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function getInitials(name?: string | null, email?: string | null): string {
  const source = name?.trim() || email?.trim() || "";
  if (!source) return "";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function DashboardThemeToggle({
  showLabel = false,
  className,
}: {
  showLabel?: boolean;
  className?: string;
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot
  );

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <Button
      type="button"
      variant="ghost"
      size={showLabel ? "sm" : "icon-sm"}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Switch to light theme" : "Switch to dark theme"}
      className={cn(
        "text-muted-foreground hover:text-foreground",
        showLabel && "w-full justify-start gap-2 px-2",
        className
      )}
    >
      {mounted ? (
        isDark ? (
          <Sun className="h-4 w-4 shrink-0" />
        ) : (
          <Moon className="h-4 w-4 shrink-0" />
        )
      ) : (
        <span className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      {showLabel && (
        <span className="truncate text-xs group-data-[collapsible=icon]:hidden">
          {mounted ? (isDark ? "Light mode" : "Dark mode") : "Theme"}
        </span>
      )}
    </Button>
  );
}

export function DashboardUserMenu({
  compact = false,
}: {
  compact?: boolean;
}) {
  const user = useCurrentUser();
  const initials = getInitials(user?.name, user?.email);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          compact ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full p-0"
              aria-label="Open account menu"
            />
          ) : (
            <button
              type="button"
              className="flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:h-8 group-data-[collapsible=icon]:w-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:p-0"
              aria-label="Open account menu"
            />
          )
        }
      >
        <Avatar className="h-7 w-7 shrink-0 border border-border">
          {user?.image ? (
            <AvatarImage src={user.image} alt={user.name ?? "User avatar"} />
          ) : null}
          <AvatarFallback className="bg-primary/15 text-[11px] font-medium text-primary">
            {initials || <User className="h-3.5 w-3.5" />}
          </AvatarFallback>
        </Avatar>
        {!compact && (
          <div className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:hidden">
            <span className="truncate text-xs font-medium text-sidebar-foreground">
              {user?.name || "Developer"}
            </span>
            {user?.email && (
              <span className="truncate text-[11px] text-muted-foreground">
                {user.email}
              </span>
            )}
          </div>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col gap-0.5 py-2">
            <span className="truncate text-xs font-medium text-foreground">
              {user?.name || "Developer"}
            </span>
            {user?.email && (
              <span className="truncate text-[11px] font-normal text-muted-foreground">
                {user.email}
              </span>
            )}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <LogoutButton>
          <DropdownMenuItem className="cursor-pointer">
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
          </DropdownMenuItem>
        </LogoutButton>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
