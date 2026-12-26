import { Activity, ChartColumn, FolderGit2, LogOut, Search, Settings } from "lucide-react";
import { msg } from "@/lib/i18n";
import { getT } from "@/lib/i18n/server";
import Link from "next/link";

import { T } from "@/lib/i18n/client";
import { Logo } from "@/components/logo";
import { StopAll, Stopped } from "@/components/stop-all";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { stopsFor } from "@/lib/stop/state";

const LINKS = [
  ["/", msg("Projects"), FolderGit2],
  ["/audit", msg("Activity"), Activity],
  ["/usage", msg("Usage"), ChartColumn],
  ["/settings", msg("Settings"), Settings],
] as const;

export async function AppHeader({ current, login }: { current?: (typeof LINKS)[number][0]; login: string }) {
  const tr = await getT();
  const user = await getCurrentUser();
  const stops = user ? await stopsFor(getDb(), user.id) : [];
  return (
    <>
      <header className="bg-background/85 sticky top-0 z-30 border-b backdrop-blur">
        <a href="#content" className="bg-popover sr-only rounded-md border px-3 py-2 text-sm focus:not-sr-only focus:absolute focus:top-2 focus:left-2">
          <T k="Skip to content" />
        </a>
        <div className="mx-auto flex w-full max-w-4xl items-center gap-4 px-4 py-2.5 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <Logo className="h-4" />
            <T k="Plenum" />
          </Link>
          <nav aria-label={tr("Main")} className="flex gap-1 max-sm:hidden"><Links current={current} /></nav>
          <div className="ml-auto flex items-center gap-1 text-sm">
            <span className="text-muted-foreground mr-2 hidden sm:inline">{login}</span>
            <Button asChild variant="ghost" size="sm">
              <Link href="/search" title={tr("Search all projects")}><Search aria-hidden /><span className="sr-only"><T k="Search all projects" /></span></Link>
            </Button>
            {user && <StopAll everyone={user.role === "owner"} />}
            <ThemeToggle />
            <form method="post" action="/api/auth/logout">
              <Button type="submit" variant="ghost" size="sm" title={tr("Sign out")}>
                <LogOut aria-hidden />
                <span className="sr-only"><T k="Sign out" /></span>
              </Button>
            </form>
          </div>
        </div>
      </header>
      {stops.length > 0 && <Stopped mine={stops.some((s) => s.id === user!.id)} />}
      {/* On phones: a bar at the bottom, within reach of a thumb. Outside the header, whose blur would hold it. */}
      <nav data-tabbar aria-label={tr("Main")} className="bg-card fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t px-2 py-1 sm:hidden">
        <Links current={current} />
      </nav>
    </>
  );
}

function Links({ current }: { current?: string }) {
  return LINKS.map(([href, label, Icon]) => (
    <Link
      key={href} href={href} aria-current={current === href ? "page" : undefined}
      className="text-muted-foreground aria-[current=page]:text-primary hover:text-foreground sm:aria-[current=page]:bg-accent flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium max-sm:flex-col! max-sm:gap-0.5 max-sm:text-xs"
    >
      <Icon aria-hidden className="size-4 max-sm:size-5" />
      <T k={label} />
    </Link>
  ));
}
