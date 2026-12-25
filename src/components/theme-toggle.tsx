"use client";

import { Moon, Sun } from "lucide-react";

import { useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { writeStored } from "@/lib/ui/stored";

export function ThemeToggle({ label }: { label?: string }) {
  const tr = useT();
  return (
    <Button
      type="button" variant="ghost" size="sm" aria-label={tr("Switch between light and dark theme")} title={tr("Switch between light and dark theme")}
      onClick={() => writeStored("plenum:theme", document.documentElement.classList.toggle("dark") ? "dark" : "light")}
    >
      <Moon aria-hidden className="dark:hidden" />
      <Sun aria-hidden className="hidden dark:block" />
      {label && <span className="lg:hidden">{label}</span>}
    </Button>
  );
}
