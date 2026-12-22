import Link from "next/link";

import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

const LINKS = [
  ["/", "Projects"],
  ["/usage", "Usage"],
  ["/settings", "Settings"],
  ["/audit", "Activity"],
] as const;

export function AppHeader({ current, login }: { current?: (typeof LINKS)[number][0]; login: string }) {
  return (
    <header className="border-b">
      <a href="#content" className="bg-popover sr-only rounded-md border px-3 py-2 text-sm focus:not-sr-only focus:absolute focus:top-2 focus:left-2">
        Skip to content
      </a>
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold">
          <Logo className="h-4" />
          Plenum
        </Link>
        <nav className="order-last flex w-full gap-1 text-sm sm:order-none sm:w-auto">
          {LINKS.map(([href, label]) => (
            <Link
              key={href} href={href} aria-current={current === href ? "page" : undefined}
              className="text-muted-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-foreground hover:text-foreground rounded-md px-2 py-1"
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-sm">
          <span className="text-muted-foreground hidden sm:inline">{login}</span>
          <ThemeToggle />
          <form method="post" action="/api/auth/logout">
            <Button type="submit" variant="outline" size="sm">Sign out</Button>
          </form>
        </div>
      </div>
    </header>
  );
}
