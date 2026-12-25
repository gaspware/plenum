"use client";

import { Keyboard } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { SHORTCUTS } from "@/lib/ui/shortcuts";

const ROWS = [
  ["All commands", SHORTCUTS.commands.label],
  ["Find a file", SHORTCUTS.quickOpen.label],
  ["Split the editor", SHORTCUTS.split.label],
  ["Format the file", SHORTCUTS.format.label],
  ["Search in files", SHORTCUTS.search.label],
  ["Search all projects", SHORTCUTS.searchAll.label],
  ["Save the file", SHORTCUTS.save.label],
  ["Close the file", SHORTCUTS.closeTab.label],
  ["Send the message", "Ctrl/⌘+Enter"],
  ["Stop the run", SHORTCUTS.stop.label],
  ["/plan on or off", SHORTCUTS.planMode.label],
  ["Go to the terminal", SHORTCUTS.terminal.label],
];

export function ShortcutsHelp() {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="max-sm:hidden" title="Keyboard shortcuts" onClick={() => dialog.current?.showModal()}>
        <Keyboard aria-hidden /><span className="lg:sr-only">Shortcuts</span>
      </Button>
      <dialog
        ref={dialog} aria-labelledby="shortcuts-title"
        className="bg-popover text-popover-foreground m-auto w-[min(24rem,92vw)] rounded-lg border p-4 backdrop:bg-black/40"
      >
        <h2 id="shortcuts-title" className="mb-3 font-semibold">Keyboard shortcuts</h2>
        <dl className="space-y-2 text-sm">
          {ROWS.map(([action, keys]) => (
            <div key={action} className="flex justify-between gap-4">
              <dt>{action}</dt>
              <dd><kbd className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">{keys}</kbd></dd>
            </div>
          ))}
        </dl>
        <form method="dialog" className="mt-4 text-right">
          <Button size="sm">Close</Button>
        </form>
      </dialog>
    </>
  );
}
