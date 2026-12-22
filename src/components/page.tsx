import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

export const field = "mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm";

export function Page({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main id="content" className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {intro && <p className="text-muted-foreground text-sm">{intro}</p>}
      </div>
      {children}
    </main>
  );
}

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
