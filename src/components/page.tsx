import Link from "next/link";
import { msg } from "@/lib/i18n";
import type { ComponentProps, ReactNode } from "react";

import type { Translate } from "@/lib/i18n";
import { T } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

export const field = "mt-1.5 block w-full rounded-md border px-3 py-2 text-sm";

type PageProps = {
  title: string; intro?: string; children: ReactNode;
  /** The page this one belongs to, linked above the title. */
  back?: { href: string; label: string };
  /** The page's main button, beside the title. */
  action?: ReactNode;
};

export function Page({ title, intro, back, action, children }: PageProps) {
  return (
    <main id="content" className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <div className="space-y-1">
        {back && <Link className="text-muted-foreground hover:text-foreground block w-fit text-sm" href={back.href}>← {back.label}</Link>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words sm:text-3xl">{title}</h1>
          {action}
        </div>
        {intro && <p className="text-muted-foreground text-sm">{intro}</p>}
      </div>
      {children}
    </main>
  );
}

/** A row of links between related pages, or to the sections of one. */
export function Tabs({ label, current, links, sticky }: {
  label: string; current?: string; links: readonly (readonly [string, string])[];
  /** For the section menu of a long page: it stays below the header, in one row on a phone. */
  sticky?: boolean;
}) {
  return (
    <nav
      aria-label={label} data-sticky-sections={sticky || undefined}
      className={cn("bg-muted flex w-fit max-w-full flex-wrap gap-1 rounded-lg p-1 text-sm whitespace-nowrap",
        sticky && "sticky top-14 z-20 shadow-sm max-sm:flex-nowrap max-sm:overflow-x-auto")}
    >
      {links.map(([href, name]) => (
        <a
          key={href} href={href} aria-current={current === href ? "page" : undefined}
          className="text-muted-foreground hover:text-foreground aria-[current=page]:bg-card aria-[current=page]:text-foreground rounded-md px-3 py-1 font-medium aria-[current=page]:shadow-sm"
        >
          <T k={name} />
        </a>
      ))}
    </nav>
  );
}

/** The pages beside the project list. */
export const homeTabs = (tr: Translate, waiting = 0) => [
  ["/", tr("Projects")], ["/inbox", waiting ? tr("Inbox ({waiting})", { waiting }) : tr("Inbox")], ["/summary", tr("Summary")], ["/board", tr("Task board")], ["/chat", tr("Quick chat")], ["/apps", tr("Apps")],
] as const;

/** The owner's pages under Settings. */
export const OWNER_PAGES = [["/settings", msg("General")], ["/backups", msg("Backups")], ["/server", msg("Server")]] as const;

export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("bg-card rounded-xl border p-4 shadow-xs sm:p-5", className)} {...props} />;
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="border-destructive/50 bg-destructive/10 rounded-lg border p-4 text-sm">
      {children}
    </div>
  );
}
