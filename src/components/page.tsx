import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

export const field = "mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm";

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
          <h1 className="min-w-0 text-2xl font-semibold break-words">{title}</h1>
          {action}
        </div>
        {intro && <p className="text-muted-foreground text-sm">{intro}</p>}
      </div>
      {children}
    </main>
  );
}

/** A row of links between related pages, or to the sections of one. */
export function Tabs({ label, current, links }: { label: string; current?: string; links: readonly (readonly [string, string])[] }) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto border-b pb-2 text-sm whitespace-nowrap">
      {links.map(([href, name]) => (
        <a
          key={href} href={href} aria-current={current === href ? "page" : undefined}
          className="text-muted-foreground hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-foreground rounded-md px-2 py-1"
        >
          {name}
        </a>
      ))}
    </nav>
  );
}

/** The owner's pages under Settings. */
export const OWNER_PAGES = [["/settings", "General"], ["/backups", "Backups"], ["/server", "Server"]] as const;

export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("bg-card rounded-lg border p-4 sm:p-5", className)} {...props} />;
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="border-destructive/50 bg-destructive/10 rounded-lg border p-4 text-sm">
      {children}
    </div>
  );
}
