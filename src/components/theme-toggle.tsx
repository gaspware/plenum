"use client";

import { Button } from "@/components/ui/button";
import { writeStored } from "@/lib/ui/stored";

export function ThemeToggle() {
  return (
    <Button
      type="button" variant="ghost" size="sm" aria-label="Switch between light and dark theme"
      onClick={() => writeStored("plenum:theme", document.documentElement.classList.toggle("dark") ? "dark" : "light")}
    >
      <span className="dark:hidden">Dark</span>
      <span className="hidden dark:inline">Light</span>
    </Button>
  );
}
