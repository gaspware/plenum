"use client";

import { Command as CommandIcon } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { allCommands, type Command } from "@/lib/ui/commands";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";

import { QuickOpen } from "./quick-open";

/** A button and shortcut that list every command on screen. */
export function CommandPalette() {
  const tr = useT();
  /** The commands as they were when the palette opened. */
  const [commands, setCommands] = useState<Command[]>();
  const show = () => setCommands(allCommands().sort((a, b) => a.title.localeCompare(b.title)));
  useShortcut("commands", show);
  const find = (title: string) => commands?.find((command) => command.title === title);

  return (
    <>
      <Button type="button" variant="ghost" size="sm" title={tr("Commands ({label})", { label: SHORTCUTS.commands.label })} onClick={show}>
        <CommandIcon aria-hidden /><span className="lg:sr-only"><T k="Commands" /></span>
      </Button>
      {/* In the body: narrow screens hide the header menu that holds the button. */}
      {commands && createPortal(
        <QuickOpen
          label={tr("Commands")} placeholder={tr("Command")} empty={tr("No commands match.")}
          paths={commands.map((command) => command.title)} hint={(title) => find(title)?.keys}
          onClose={() => setCommands(undefined)}
          // After the dialog is gone, so that a command can move the focus.
          onOpen={(title) => requestAnimationFrame(() => find(title)?.run())}
        />,
        document.body,
      )}
    </>
  );
}
