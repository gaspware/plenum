"use client";

import { Keyboard } from "lucide-react";
import { useRef } from "react";

import { msg } from "@/lib/i18n";
import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { SHORTCUTS } from "@/lib/ui/shortcuts";

const ROWS = [
  [msg("All commands"), SHORTCUTS.commands.label],
  [msg("Find a file"), SHORTCUTS.quickOpen.label],
  [msg("Split the editor"), SHORTCUTS.split.label],
  [msg("Format the file"), SHORTCUTS.format.label],
  [msg("Search in files"), SHORTCUTS.search.label],
  [msg("Search all projects"), SHORTCUTS.searchAll.label],
  [msg("Save the file"), SHORTCUTS.save.label],
  [msg("Close the file"), SHORTCUTS.closeTab.label],
  [msg("Send the message"), "Ctrl/⌘+Enter"],
  [msg("Stop the run"), SHORTCUTS.stop.label],
  ["/plan on or off", SHORTCUTS.planMode.label],
  [msg("Go to the terminal"), SHORTCUTS.terminal.label],
];

export function ShortcutsHelp() {
  const tr = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="max-sm:hidden" title={tr("Keyboard shortcuts")} onClick={() => dialog.current?.showModal()}>
        <Keyboard aria-hidden /><span className="lg:sr-only"><T k="Shortcuts" /></span>
      </Button>
      <dialog
        ref={dialog} aria-labelledby="shortcuts-title"
        className="bg-popover text-popover-foreground m-auto w-[min(24rem,92vw)] rounded-lg border p-4 backdrop:bg-black/40"
      >
        <h2 id="shortcuts-title" className="mb-3 font-semibold"><T k="Keyboard shortcuts" /></h2>
        <dl className="space-y-2 text-sm">
          {ROWS.map(([action, keys]) => (
            <div key={action} className="flex justify-between gap-4">
              <dt>{tr(action)}</dt>
              <dd><kbd className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">{keys}</kbd></dd>
            </div>
          ))}
        </dl>
        <form method="dialog" className="mt-4 text-right">
          <Button size="sm"><T k="Close" /></Button>
        </form>
      </dialog>
    </>
  );
}
